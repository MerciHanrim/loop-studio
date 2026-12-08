import { readFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { overLimitDocText, parameterId, parameterName, tableId, tableName } from '../test/over-limit.fixture'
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
