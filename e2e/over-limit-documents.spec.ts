import { readFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { overLimitDocText, parameterId, parameterName, referenceColumnId, tableId, tableName } from '../test/over-limit.fixture'
import { expect, openApp, resetAll, seedPersonalBrowser, test } from './support/loop'

// issue #823 (read side) — a diagram that holds more imported tables than a
// document keeps (64). No version makes one any more: the import refuses the
// 65th table. A version before that did, so a saved diagram, a file or a share
// link with more can still arrive. Before: it opened with the first 64 as if it
// were whole, nothing said so, and the next save removed the rest from the
// browser. The Parameters made from the tables left out stayed, with nothing
// to say where they came from.
//
// Rule (Lumi, 2026-12-08): every way in says it first and keeps the original.
// A saved diagram gets the recovery screen, with Download and the temporary
// session kept and one more choice, "open without the last tables", behind its
// own confirmation that names the tables and the Parameters. A file and a link
// ask before anything is opened. The Parameters keep their value and their
// fields; the Manage dialog lists them as referring to a table that is not in
// the document. Nothing clears the fields or links them to another table.

const WORK_KEY = 'loop-studio:graph:v1'
const OVER = overLimitDocText(65) // T01 ... T65; Parameters from T01, T64 and T65
const CHANGED_NOTE = 'The saved diagram changed while this page was open, perhaps saved by another tab. Nothing was deleted. Check what is shown now.'
const T65 = tableName(65)
const P65 = parameterName(65)

type Bridge = {
  __loop: {
    graph: { getState: () => { nodes: { id: string; data?: Record<string, unknown> }[] } }
    dataImport: { getState: () => { tables: { sourceTableId: string; label: string }[] } }
  }
}

/** put `text` into the work record once, before the first load of this page */
async function seedRecord(page: Page, text: string): Promise<void> {
  await page.addInitScript(
    ([k, v]) => {
      try {
        if (sessionStorage.getItem('__record_seeded')) return
        sessionStorage.setItem('__record_seeded', '1')
        localStorage.setItem(k, v)
      } catch {
        /* ignore */
      }
    },
    [WORK_KEY, text] as const,
  )
}
const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const storedTables = (page: Page) =>
  page.evaluate((k) => {
    const raw = localStorage.getItem(k)
    return raw === null ? null : ((JSON.parse(raw) as { dataImports?: unknown[] }).dataImports ?? []).length
  }, WORK_KEY)
const appReady = async (page: Page) => {
  await expect(page.locator('.react-flow')).toBeVisible()
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
}
const tableNames = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.dataImport.getState().tables.map((t) => t.label))
const nodeData = (page: Page, id: string) =>
  page.evaluate((nodeId) => (window as unknown as Bridge).__loop.graph.getState().nodes.find((n) => n.id === nodeId)?.data ?? null, id)
const nodeIds = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.map((n) => n.id).sort())

const screen = (page: Page) => page.locator('[data-recovery="over-limit"]')
const confirmDialog = (page: Page) => page.getByRole('dialog', { name: 'Open without these tables?' })
const manageDialog = (page: Page) => page.getByRole('dialog', { name: 'Manage spreadsheet bindings' })
async function openManage(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).click()
  await expect(manageDialog(page)).toBeVisible()
}
/** the Manage dialog's list of Parameters whose table is not in the document */
const orphans = (page: Page) => manageDialog(page).locator('[data-import-orphans]')

/** what the opened document must hold: the first 64 tables, and the Parameter
 *  of the 65th as it was, value and fields */
async function expectOpenedWithout65(page: Page): Promise<void> {
  const names = await tableNames(page)
  expect(names).toHaveLength(64)
  expect(names.at(-1)).toBe(tableName(64))
  expect(names).not.toContain(T65)
  expect(await nodeData(page, parameterId(65))).toMatchObject({ label: P65, value: 65, sourceTableId: tableId(65), sourceKey: 'a', sourceColumnId: 'srccol_n' })
}
/** the Manage dialog names that Parameter, and no Parameter of a table that is held */
async function expectManageNamesIt(page: Page): Promise<void> {
  await openManage(page)
  await expect(orphans(page)).toBeVisible()
  await expect(orphans(page).locator('[data-name-list-count="orphans"]')).toHaveText('Parameters that refer to a table not in this document: 1')
  await expect(orphans(page).locator('[data-name-list="orphans"] li')).toHaveText([P65])
  await expect(orphans(page)).toContainText('Nothing links them to a table imported later, even one with the same name.')
  await page.keyboard.press('Escape')
  await expect(manageDialog(page)).toBeHidden()
}

test.describe('#823 — a saved diagram with more imported tables than a document keeps', () => {
  test('the recovery screen says it and names what would be left out; the app does not start and the record stays', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    await expect(screen(page)).toBeVisible()
    await expect(page.locator('.react-flow')).toHaveCount(0) // the app did not start
    await expect(screen(page).getByRole('heading', { level: 1 })).toHaveText('The saved diagram holds more imported tables than can be opened')
    await expect(screen(page).locator('.gate__lead')).toContainText('holds 65 imported tables, and this version opens at most 64 in one diagram')
    await expect(screen(page).locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 1')
    await expect(screen(page).locator('[data-name-list="tables"] li')).toHaveText([T65])
    await expect(screen(page).locator('[data-name-list-count="parameters"]')).toHaveText('Parameters made from those tables: 1')
    await expect(screen(page).locator('[data-name-list="parameters"] li')).toHaveText([P65])
    await expect(screen(page)).toContainText('They keep referring to a table that is not in the diagram')
    // the choices: the two kept ones, the new one and Discard; nothing to try again
    await expect(screen(page).getByRole('button', { name: 'Download the saved diagram' })).toBeVisible()
    await expect(screen(page).getByRole('button', { name: 'Open without the last tables (1)…' })).toBeVisible()
    await expect(screen(page).getByRole('button', { name: 'Continue in a temporary session' })).toBeVisible()
    await expect(screen(page).getByRole('button', { name: 'Discard the saved diagram…' })).toBeVisible()
    await expect(screen(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
    // #424 — a deliberate time wait: what is checked is that NOTHING writes
    // while time passes (there is no state to wait for); 1 s is more than twice
    // the 400 ms autosave debounce
    await page.waitForTimeout(1000)
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    expect(await record(page)).toBe(OVER)
  })

  test('Download gives the record byte for byte, and the record stays', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    const download = page.waitForEvent('download')
    await screen(page).getByRole('button', { name: 'Download the saved diagram' }).click()
    expect(readFileSync(await (await download).path(), 'utf8')).toBe(OVER)
    expect(await record(page)).toBe(OVER)
    await expect(screen(page)).toBeVisible()
  })

  test('open without the last tables asks first, with the names; Cancel keeps the screen and the record', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    const dialog = confirmDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('The diagram opens with its first 64 imported tables.')
    await expect(dialog.locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 1')
    await expect(dialog.locator('[data-name-list="tables"] li')).toHaveText([T65])
    await expect(dialog.locator('[data-name-list-count="parameters"]')).toHaveText('Parameters made from those tables: 1')
    await expect(dialog.locator('[data-name-list="parameters"] li')).toHaveText([P65])
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    // the diagram as it is stored now can be taken from here too
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download the saved diagram' }).click()
    expect(readFileSync(await (await download).path(), 'utf8')).toBe(OVER)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(screen(page)).toBeVisible()
    await expect(page.locator('.react-flow')).toHaveCount(0)
    expect(await record(page)).toBe(OVER)
  })

  test('confirmed, the app starts with the first 64 tables; the Parameter of the 65th keeps its value and fields, and Manage names it, also after a reload', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    await confirmDialog(page).getByRole('button', { name: 'Open without them' }).click()
    await expect(screen(page)).toHaveCount(0)
    await appReady(page)
    await expectOpenedWithout65(page)
    await expectManageNamesIt(page)
    // the saved diagram is now the one without the 65th table, as the confirmation said
    await expect.poll(() => storedTables(page)).toBe(64)
    await page.reload()
    await appReady(page)
    await expect(page.locator('[data-recovery]')).toHaveCount(0) // 64 tables: nothing to ask
    await expectOpenedWithout65(page)
    await expectManageNamesIt(page)
  })

  // #891 — the confirmation accepts the record text and writes nothing itself; the app writes it once it has
  // started from it. Before, the first save did, and a diagram with no nodes had none until an edit (the save
  // above came from the canvas measuring its nodes): a reload showed the recovery screen again.
  test('a diagram with no nodes, confirmed: the saved diagram is replaced with no edit, holds the first 64 tables, and a reload opens it', async ({ page }) => {
    const noNodes = JSON.stringify({ ...JSON.parse(OVER), nodes: [] })
    await seedRecord(page, noNodes)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    await confirmDialog(page).getByRole('button', { name: 'Open without them' }).click()
    await appReady(page)
    expect(await nodeIds(page)).toEqual([])
    // no edit and no flush: the write the app makes at start-up
    await expect.poll(() => storedTables(page)).toBe(64)
    const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!) as { dataImports: { label: string }[]; nodes: unknown[] }, WORK_KEY)
    expect(stored.dataImports.at(-1)!.label).toBe(tableName(64))
    expect(stored.dataImports.map((t) => t.label)).not.toContain(T65)
    expect(stored.nodes).toEqual([])
    // nothing in Undo
    expect(await page.evaluate(() => (window as unknown as { __loop: { graph: { getState: () => { canUndo: boolean } } } }).__loop.graph.getState().canUndo)).toBe(false)
    await page.reload()
    await appReady(page)
    await expect(page.locator('[data-recovery]')).toHaveCount(0)
    expect(await tableNames(page)).toHaveLength(64)
  })

  test('the record changed after the screen read it: the confirmation opens nothing and the screen shows what is there now', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    await expect(confirmDialog(page)).toBeVisible()
    // another over-limit record, written without an event this page hears
    const other = overLimitDocText(66)
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [WORK_KEY, other] as const)
    await confirmDialog(page).getByRole('button', { name: 'Open without them' }).click()
    await expect(confirmDialog(page)).toBeHidden()
    await expect(page.locator('.react-flow')).toHaveCount(0)
    await expect(screen(page).locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 2')
    await expect(screen(page).locator('[data-recovery-note="changed"]')).toHaveText(CHANGED_NOTE)
    expect(await record(page)).toBe(other)
  })

  // review (Lumi, 2026-12-08) — this screen has no Try again, so the note about
  // a record that changed must not name one; the unreadable screen, which has
  // the button, keeps its own note
  test('another tab writing another over-limit record: the screen follows it, and its note names no Try again', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    await expect(screen(page)).toBeVisible()
    const other = await page.context().newPage()
    await other.goto('about:blank')
    await other.goto(page.url())
    const more = overLimitDocText(66)
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), [WORK_KEY, more] as const)
    await expect(screen(page).locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 2')
    const note = screen(page).locator('[data-recovery-note="changed"]')
    await expect(note).toHaveText(CHANGED_NOTE)
    expect((await note.innerText()).toLowerCase()).not.toContain('try again')
    await expect(screen(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)

    // the other way round: a record that cannot be read at all gets the screen
    // with Try again, and there the note may name it
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), [WORK_KEY, '{ "nodes": [ this is not JSON'] as const)
    const unreadable = page.locator('[data-recovery="unreadable"]')
    await expect(unreadable).toBeVisible()
    await expect(unreadable.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(unreadable.locator('[data-recovery-note="changed"]')).toContainText('or try again to open it')

    // and back to an over-limit record: the note without it again
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), [WORK_KEY, OVER] as const)
    await expect(screen(page)).toBeVisible()
    await expect(screen(page).locator('[data-recovery-note="changed"]')).toHaveText(CHANGED_NOTE)
    await other.close()
  })

  test('Continue in a temporary session: the app works in memory and the record never changes', async ({ page }) => {
    await seedRecord(page, OVER)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Continue in a temporary session' }).click()
    await expect(screen(page)).toHaveCount(0)
    await appReady(page)
    await page.evaluate(() => (window as unknown as { __loop: { graph: { getState: () => { addNodeAt: (k: string, p: object) => void } } } }).__loop.graph.getState().addNodeAt('source', { x: 300, y: 0 }))
    await page.evaluate(() => (window as unknown as { __loop: { autosave: { flush: () => void } } }).__loop.autosave.flush())
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    expect(await record(page)).toBe(OVER)
  })

  test('a saved diagram with exactly 64 tables opens as always: no screen, no list in Manage', async ({ page }) => {
    await seedRecord(page, overLimitDocText(64))
    await page.goto('/')
    await appReady(page)
    await expect(page.locator('[data-recovery]')).toHaveCount(0)
    expect(await tableNames(page)).toHaveLength(64)
    await openManage(page)
    await expect(orphans(page)).toHaveCount(0)
    await expect(manageDialog(page).locator('[data-import-missing-refs]')).toHaveCount(0)
  })
})

// Review (Lumi, 2026-12-08) — a table that STAYS can refer to one that is left
// out: a foreign-key column holds its target table's id. Seen on the real
// screens with product-made files: the table stays as it is, a refresh of it is
// refused while a row still holds a reference, and a refresh that changes those
// references re-makes the labels that took a name from the missing table. So
// each such column is named, with its table and the table left out, on the
// recovery screen, in the confirmation, in the question a file or a link asks,
// and after the open in Manage (there without the missing table's name: the
// document does not hold it). The refresh's refusal says the table is not in
// the document. Nothing changes a column or a row.
test.describe('#823, review — a table that stays and refers to a table left out', () => {
  // T64 refers to T65 in two columns, one with a value in its row and one
  // empty; T02 refers to T01 (both stay), which is never said
  const REFS = [
    { from: 64, header: 'customer', to: 65, value: 'a' },
    { from: 64, header: 'payer', to: 65 },
    { from: 2, header: 'parent', to: 1, value: 'a' },
  ]
  const OVER_REFS = overLimitDocText(65, [1, 64, 65], REFS)
  // a line holds names of the person's own inside one sentence, each isolated
  const iso = (s: string) => `⁨${s}⁩`
  const LINES = [
    `${iso(tableName(64))}, column ${iso('customer')}: refers to ${iso(T65)}`,
    `${iso(tableName(64))}, column ${iso('payer')}: refers to ${iso(T65)}`,
  ]
  const NOTE =
    'These tables stay as they are. While a row still refers to the missing table, a refresh of the table is refused. A refresh that changes those references can change the labels that were made automatically.'
  const missingRefs = (page: Page) => manageDialog(page).locator('[data-import-missing-refs]')
  const refreshDialog = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
  type Tables = { __loop: { dataImport: { getState: () => { tables: { sourceTableId: string; columns: unknown[]; rows: unknown[] }[] } } } }
  const table64 = (page: Page) =>
    page.evaluate((id) => {
      const held = (window as unknown as Tables).__loop.dataImport.getState().tables.find((t) => t.sourceTableId === id)
      return held ? { columns: held.columns, rows: held.rows } : null
    }, tableId(64))
  /** T64 as it was read: both columns still refer to T65, the row keeps its reference */
  const T64_AS_READ = {
    columns: [
      { sourceColumnId: 'srccol_k', role: 'key', header: 'k' },
      { sourceColumnId: 'srccol_n', role: 'number', header: 'n' },
      { sourceColumnId: referenceColumnId('customer'), role: 'foreignKey', header: 'customer', refTableId: tableId(65) },
      { sourceColumnId: referenceColumnId('payer'), role: 'foreignKey', header: 'payer', refTableId: tableId(65) },
    ],
    rows: [{ sourceKey: 'a', number: { srccol_n: 64 }, label: {}, foreignKey: { [referenceColumnId('customer')]: 'a' } }],
  }
  /** Manage names the two columns of T64, each on its own line, and what follows */
  async function expectManageNamesTheColumns(page: Page): Promise<void> {
    await openManage(page)
    await expect(missingRefs(page).locator('[data-name-list-count="missing-refs"]')).toHaveText('References to a table not in this document: 2')
    await expect(missingRefs(page).locator('[data-name-list="missing-refs"] li')).toHaveText([
      `${iso(tableName(64))}, column ${iso('customer')}`,
      `${iso(tableName(64))}, column ${iso('payer')}`,
    ])
    await expect(missingRefs(page)).toContainText(NOTE)
    await page.keyboard.press('Escape')
    await expect(manageDialog(page)).toBeHidden()
  }

  test('the recovery screen and its confirmation name each column: the table that stays, the column and the table left out', async ({ page }) => {
    await seedRecord(page, OVER_REFS)
    await page.goto('/')
    await expect(screen(page)).toBeVisible()
    await expect(screen(page).locator('[data-name-list-count="references"]')).toHaveText('References from tables that stay to a table left out: 2')
    await expect(screen(page).locator('[data-name-list="references"] li')).toHaveText(LINES)
    await expect(screen(page).locator('[data-over-limit-note="references"]')).toHaveText(NOTE)
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    const dialog = confirmDialog(page)
    await expect(dialog.locator('[data-name-list-count="references"]')).toHaveText('References from tables that stay to a table left out: 2')
    await expect(dialog.locator('[data-name-list="references"] li')).toHaveText(LINES)
    await expect(dialog.locator('[data-over-limit-note="references"]')).toHaveText(NOTE)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await record(page)).toBe(OVER_REFS)
  })

  test('a diagram with no such column says nothing about references, on the screen and in the confirmation', async ({ page }) => {
    await seedRecord(page, overLimitDocText(65, [1, 64, 65], [{ from: 2, header: 'parent', to: 1, value: 'a' }]))
    await page.goto('/')
    await expect(screen(page).locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 1')
    await expect(screen(page).locator('[data-name-list-count="references"]')).toHaveCount(0)
    await expect(screen(page).locator('[data-over-limit-note="references"]')).toHaveCount(0)
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    await expect(confirmDialog(page).locator('[data-name-list-count="tables"]')).toBeVisible()
    await expect(confirmDialog(page).locator('[data-name-list-count="references"]')).toHaveCount(0)
  })

  test('opened: the table and its references are as they were, and Manage names each column, also after a reload', async ({ page }) => {
    await seedRecord(page, OVER_REFS)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    await confirmDialog(page).getByRole('button', { name: 'Open without them' }).click()
    await appReady(page)
    await expectOpenedWithout65(page)
    expect(await table64(page)).toEqual(T64_AS_READ)
    await expectManageNamesTheColumns(page)
    await expectManageNamesIt(page) // the Parameters' list is still its own block
    await expect.poll(() => storedTables(page)).toBe(64)
    await page.reload()
    await appReady(page)
    await expect(page.locator('[data-recovery]')).toHaveCount(0)
    expect(await table64(page)).toEqual(T64_AS_READ)
    await expectManageNamesTheColumns(page)
  })

  // Lumi, 2026-12-08 — the refusal names the way through without promising what
  // it does to the reference: with the cell empty the refresh goes on, and the
  // reference STAYS unless the person accepts the empty one before the commit
  // (the choice offered first is to keep it). Both choices are followed here.
  test('a refresh of that table: refused while a row refers to the missing table, in words that say so; with the cell empty it goes on, the reference kept by the choice offered first and removed only by accepting the empty one', async ({ page }) => {
    await seedRecord(page, OVER_REFS)
    await page.goto('/')
    await screen(page).getByRole('button', { name: 'Open without the last tables (1)…' }).click()
    await confirmDialog(page).getByRole('button', { name: 'Open without them' }).click()
    await appReady(page)
    const REFUSAL = `The table this column refers to is not in this document, so the key "${iso('a')}" cannot be checked. The refresh can go on with this cell left empty. A reference the row already holds is then kept, unless you choose to accept the new, empty reference before you commit the refresh.`
    const SAME_SHEET = 'k,n,customer,payer\na,64,a,'
    const CELL_EMPTY = 'k,n,customer,payer\na,64,,'
    const errors = refreshDialog(page).locator('ul.import__error li')
    const commit = refreshDialog(page).getByRole('button', { name: 'Commit refresh' })
    const keep = refreshDialog(page).getByLabel(`Keep the old reference (${iso('a')})`)
    const accept = refreshDialog(page).getByLabel('Accept the new reference ()') // the new reference is empty
    const closeDialogs = async () => {
      for (const dialog of [refreshDialog(page), manageDialog(page)]) {
        if (await dialog.isVisible()) await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      }
    }
    const refresh64 = async (text: string) => {
      await closeDialogs()
      await openManage(page)
      // a table's name sits in an input, so its row is taken by place: T64 is the 64th
      await manageDialog(page).locator('.import__binding').nth(63).getByRole('button', { name: 'Refresh…' }).click()
      await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill(text)
      await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
    }
    const reference64 = async () => ((await table64(page))!.rows as { foreignKey: Record<string, string> }[])[0].foreignKey

    // the same sheet: the row still refers to T65
    await refresh64(SAME_SHEET)
    await expect(errors).toHaveCount(1)
    await expect(errors).toContainText(REFUSAL)
    await expect(errors).not.toContainText('No row in the target table')
    await expect(commit).toHaveCount(0)
    expect(await table64(page)).toEqual(T64_AS_READ) // nothing was changed by the refusal

    // the cell empty: nothing is refused, and the reference is asked about, with Keep offered
    await refresh64(CELL_EMPTY)
    await expect(errors).toHaveCount(0)
    await expect(refreshDialog(page)).toContainText('1 foreign key changed')
    await expect(keep).toBeChecked()
    await expect(accept).not.toBeChecked()
    await commit.click()
    await expect(refreshDialog(page)).toBeHidden()
    // committed as offered: the row still holds its reference, and the columns are as they were
    expect(await table64(page)).toEqual(T64_AS_READ)
    await closeDialogs()
    await expectManageNamesTheColumns(page)

    // the same sheet again, now accepting the empty reference: only this removes it
    await refresh64(CELL_EMPTY)
    await expect(keep).toBeChecked()
    await accept.check()
    await commit.click()
    await expect(refreshDialog(page)).toBeHidden()
    expect(await reference64()).toEqual({})
    expect((await table64(page))!.columns).toEqual(T64_AS_READ.columns) // the columns still refer to T65
    await closeDialogs()
    await expectManageNamesTheColumns(page) // so Manage still names them

    // with the reference gone, the empty cell changes nothing and nothing is asked
    await refresh64(CELL_EMPTY)
    await expect(errors).toHaveCount(0)
    await expect(refreshDialog(page).locator('input[type=radio]')).toHaveCount(0)
    // and a sheet that names the key again is refused again, in the same words
    await refresh64(SAME_SHEET)
    await expect(errors).toHaveCount(1)
    await expect(errors).toContainText(REFUSAL)
    expect(await reference64()).toEqual({})
  })

  test('a file: the question names each column too, and after OK Manage names them', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    const asked = page.waitForEvent('dialog')
    await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'over.json', mimeType: 'application/json', buffer: Buffer.from(OVER_REFS, 'utf8') })
    const dialog = await asked
    const lines = dialog.message().split('\n')
    await dialog.accept()
    const head = lines.indexOf('References from tables that stay to a table left out: 2')
    expect(head).toBeGreaterThan(-1)
    expect(lines.slice(head + 1, head + 3)).toEqual(LINES.map((l) => `- ${l}`))
    expect(lines.at(-1)).toBe(NOTE)
    await expect.poll(() => tableNames(page).then((n) => n.length)).toBe(64)
    expect(await table64(page)).toEqual(T64_AS_READ)
    await expectManageNamesTheColumns(page)
  })
})

test.describe('#823 — a file with more imported tables than a document keeps', () => {
  const chooseFile = (page: Page, text: string) =>
    page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'over.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })

  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
  })

  test('it is asked about first, with the count and the names; Cancel opens nothing', async ({ page }) => {
    const before = await nodeIds(page)
    const asked = page.waitForEvent('dialog')
    await chooseFile(page, OVER)
    const dialog = await asked
    expect(dialog.type()).toBe('confirm')
    const message = dialog.message()
    await dialog.dismiss()
    expect(message).toContain('This file holds 65 imported tables, and this version opens at most 64 in one diagram.')
    expect(message).toContain('The file itself will not be changed.')
    expect(message).toContain('Tables that would be left out: 1')
    expect(message).toContain(T65)
    expect(message).toContain('Parameters made from those tables: 1')
    expect(message).toContain(P65)
    // #424 — a deliberate time wait: nothing is supposed to happen after Cancel
    await page.waitForTimeout(500)
    expect(await nodeIds(page)).toEqual(before)
    expect(await tableNames(page)).toEqual([])
  })

  test('OK opens it with the first 64 tables; the Parameter of the 65th keeps its value and fields, and Manage names it', async ({ page }) => {
    page.once('dialog', (d) => void d.accept())
    await chooseFile(page, OVER)
    await expect.poll(() => tableNames(page).then((n) => n.length)).toBe(64)
    await expectOpenedWithout65(page)
    await expectManageNamesIt(page)
  })

  test('a file with exactly 64 tables opens with no question', async ({ page }) => {
    let asked = 0
    page.on('dialog', (d) => {
      asked++
      void d.dismiss()
    })
    await chooseFile(page, overLimitDocText(64))
    await expect.poll(() => tableNames(page).then((n) => n.length)).toBe(64)
    expect(asked).toBe(0)
  })
})

test.describe('#823 — a share link with more imported tables than a document keeps', () => {
  /** the link's fragment for `text`, made by the product's own encoder */
  async function shareHash(page: Page, text: string): Promise<string> {
    await openApp(page)
    const payload = await page.evaluate(async (t) => {
      const M = (await import(/* @vite-ignore */ `${location.origin}/src/model/share.ts`)) as { encodeShareText: (s: string) => Promise<{ payload: string }> }
      return (await M.encodeShareText(t)).payload
    }, text)
    return `#g1=${payload}`
  }
  /** a browser that has never opened the app: the link is its first visit, so
   *  the untouched sample is what the link would replace */
  async function firstVisitPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: test.info().project.use.baseURL })
    await seedPersonalBrowser(context)
    return context.newPage()
  }

  test('a first visit: it is asked about, also over the untouched sample; Cancel opens nothing', async ({ page, browser }) => {
    const hash = await shareHash(page, OVER)
    const visitor = await firstVisitPage(browser)
    const asked = visitor.waitForEvent('dialog')
    await visitor.goto(`/${hash}`)
    const dialog = await asked
    const message = dialog.message()
    await dialog.dismiss()
    expect(message).toContain('This shared diagram holds 65 imported tables, and this version opens at most 64 in one diagram.')
    expect(message).toContain('The link itself will not be changed.')
    expect(message).toContain('Tables that would be left out: 1')
    expect(message).toContain(T65)
    expect(message).toContain('Parameters made from those tables: 1')
    expect(message).toContain(P65)
    await appReady(visitor)
    expect(await tableNames(visitor)).toEqual([])
    expect(await nodeData(visitor, parameterId(65))).toBeNull()
    await visitor.context().close()
  })

  test('a first visit, OK: one question, then the first 64 tables; the Parameter of the 65th keeps its value and fields, and Manage names it', async ({ page, browser }) => {
    const hash = await shareHash(page, OVER)
    const visitor = await firstVisitPage(browser)
    const messages: string[] = []
    visitor.on('dialog', (d) => {
      messages.push(d.message())
      void d.accept()
    })
    await visitor.goto(`/${hash}`)
    await appReady(visitor)
    await expect.poll(() => tableNames(visitor).then((n) => n.length)).toBe(64)
    expect(messages).toHaveLength(1) // over the untouched sample there is no replace question
    await expectOpenedWithout65(visitor)
    await expectManageNamesIt(visitor)
    await visitor.context().close()
  })

  test('over a diagram of the person’s own: asked about first, then the replace question; No to the first opens nothing', async ({ page }) => {
    const hash = await shareHash(page, OVER) // this page has opened the app: a diagram is saved here
    const before = await nodeIds(page)
    const messages: string[] = []
    page.on('dialog', (d) => {
      messages.push(d.message())
      void (messages.length === 1 ? d.dismiss() : d.accept())
    })
    await page.goto('about:blank')
    await page.goto(`/${hash}`)
    await appReady(page)
    expect(messages).toHaveLength(1) // No to the first: the replace question is not asked
    expect(messages[0]).toContain('This shared diagram holds 65 imported tables')
    expect(await nodeIds(page)).toEqual(before)
    expect(await tableNames(page)).toEqual([])
  })
})
