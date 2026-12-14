import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// issue #853 — a refresh carried every missing row left undecided over from the
// stored table, on top of the new data, and nothing counted the sum: a table of
// 20,000 rows refreshed with one new row ticked was stored with 20,001. A read
// keeps the first 20,000 rows of a table, in file order, and the rows a refresh
// adds come last: the next load dropped the new row without a word.
//
// Now the review says when the table would pass the limit, and what can bring it
// down (untick an added row; Unlink or Delete a missing row, never offered for a
// row another table refers to), and Commit refresh stays disabled until it would
// not. A file, or a saved diagram, that already holds more rows than a read keeps
// says so before it opens, as one with too many tables does (#823).
//
// At the real limit: the table is opened from a file (Key + Label only, so no
// Parameters to place), and the refresh's new data is one row, which leaves all
// 20,000 stored rows missing and undecided in the review.

const MAX = 20_000
const WORK_KEY = 'loop-studio:graph:v1'
const t0 = Date.now()
const log = (what: string) => console.log(`[#853 +${((Date.now() - t0) / 1000).toFixed(1)}s] ${what}`)

type Bridge = { __loop: { dataImport: { getState: () => { tables: { label: string; rows: { sourceKey: string }[] }[] } }; autosave: { flush: () => void } } }

/** a Graph JSON with a Key + Label table of `n` rows (`k0`…, then `extra`), a table whose one row refers to
 *  `k0`, and the Parameters in `parameters` (each bound to a row of the big table) */
function docText(n: number, extra: string[] = [], parameters: { id: string; key: string }[] = []): string {
  const big = {
    sourceTableId: 'srctable_big',
    label: 'Big',
    columns: [
      { sourceColumnId: 'col_key', role: 'key', header: 'k' },
      { sourceColumnId: 'col_name', role: 'label', header: 'name' },
      { sourceColumnId: 'col_n', role: 'number', header: 'n' },
    ],
    rows: [...Array.from({ length: n }, (_, i) => `k${i}`), ...extra].map((sourceKey) => ({ sourceKey, number: {}, label: { col_name: `Name ${sourceKey}` }, foreignKey: {} })),
  }
  const refers = {
    sourceTableId: 'srctable_ref',
    label: 'Refers',
    columns: [
      { sourceColumnId: 'col_rkey', role: 'key', header: 'ref_key' },
      { sourceColumnId: 'col_fk', role: 'foreignKey', header: 'k', refTableId: 'srctable_big' },
    ],
    rows: [{ sourceKey: 'r0', number: {}, label: {}, foreignKey: { col_fk: 'k0' } }],
  }
  const nodes = parameters.map((p, i) => ({
    id: p.id,
    type: 'parameter',
    position: { x: i * 200, y: 0 },
    data: { kind: 'parameter', label: `Big · ${p.key} · n`, value: 1, sourceTableId: 'srctable_big', sourceKey: p.key, sourceColumnId: 'col_n', labelAutoComposed: true },
  }))
  return JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes, edges: [], dataImports: [big, refers] })
}

/** review of #890 — over both limits: the 20,001-row table and the table Refers, then 63 small tables, so
 *  65 in all; the big table is one of the 64 that open, and the last small table is the one left out */
function bothText(): string {
  const doc = JSON.parse(docText(MAX, ['x1'])) as { dataImports: unknown[] }
  for (let i = 0; i < 63; i++) {
    doc.dataImports.push({
      sourceTableId: `srctable_small${i}`,
      label: `Small ${i}`,
      columns: [{ sourceColumnId: 'col_skey', role: 'key', header: 'key' }],
      rows: [{ sourceKey: 'a', number: {}, label: {}, foreignKey: {} }],
    })
  }
  return JSON.stringify(doc)
}
const storedShape = (page: Page) =>
  page.evaluate((k) => {
    const raw = localStorage.getItem(k)
    if (raw === null) return null
    const tables = (JSON.parse(raw) as { dataImports?: { label: string; rows: unknown[] }[] }).dataImports ?? []
    return { tables: tables.length, bigRows: tables.find((d) => d.label === 'Big')?.rows.length ?? null, last: tables.at(-1)?.label ?? null }
  }, WORK_KEY)

const chooseFile = (page: Page, text: string) =>
  page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'rows.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
const bigRows = (page: Page) =>
  page.evaluate(() => (window as unknown as Bridge).__loop.dataImport.getState().tables.find((t) => t.label === 'Big')?.rows.map((r) => r.sourceKey) ?? null)
const storedBigRows = (page: Page) =>
  page.evaluate((k) => {
    const raw = localStorage.getItem(k)
    const t = raw === null ? undefined : (JSON.parse(raw) as { dataImports?: { label: string; rows: unknown[] }[] }).dataImports?.find((d) => d.label === 'Big')
    return t ? t.rows.length : null
  }, WORK_KEY)
const appReady = async (page: Page) => {
  await expect(page.locator('.react-flow')).toBeVisible()
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
}
const refreshDialog = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
const manageDialog = (page: Page) => page.getByRole('dialog', { name: 'Manage spreadsheet bindings' })
const plain = (s: string) => s.replace(/[⁦-⁩]/g, '')

test.describe('#853 — a refresh never leaves a table over 20,000 rows', () => {
  test('the review says so, with what can bring it down, and Commit refresh stays disabled until it would not; the new row survives a reload', async ({ page }) => {
    test.setTimeout(900_000)
    await openApp(page)
    await resetAll(page)
    await chooseFile(page, docText(MAX))
    await expect.poll(() => bigRows(page).then((r) => r?.length ?? 0), { timeout: 120_000 }).toBe(MAX)
    log('20,000-row table opened')

    await page.getByRole('button', { name: 'Data' }).click()
    await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).click()
    const names = await manageDialog(page).getByLabel('Table name').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
    await manageDialog(page).getByRole('button', { name: 'Refresh…' }).nth(names.indexOf('Big')).click()
    await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('k,name,n\nkNEW,Name new,5')
    const next = Date.now()
    await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
    const commit = refreshDialog(page).getByRole('button', { name: 'Commit refresh' })
    await expect(commit).toBeVisible({ timeout: 300_000 })
    await expect(refreshDialog(page).locator('.import__issues > li')).toHaveCount(MAX + 1, { timeout: 300_000 })
    log(`review shown with ${MAX} missing rows and 1 added row: ${Date.now() - next} ms from Next`)

    // nothing ticked: the 20,000 stored rows stay and nothing is added, so the table stays at the limit
    const limit = refreshDialog(page).locator('[data-refresh-row-limit]')
    await expect(limit).toHaveCount(0)
    await expect(commit).toBeEnabled()

    // the new row ticked: 20,001 — said, with each way down, and Commit refresh disabled
    const tick = Date.now()
    await refreshDialog(page).locator('.import__issues > li', { hasText: 'kNEW' }).getByRole('checkbox').check()
    await expect(limit).toBeVisible({ timeout: 120_000 })
    log(`row-limit line shown after the tick: ${Date.now() - tick} ms`)
    expect(plain(await limit.locator('p').first().innerText())).toBe(
      'After this refresh the table would hold 20001 rows, and a table holds at most 20000. Commit refresh stays unavailable until it would hold 20000 or fewer.',
    )
    await expect(limit.locator('[data-refresh-row-limit-way="adds"]')).toHaveText('Rows ticked to be added: 1. Untick a row to leave it out.')
    // k0 is referred to by the table Refers: counted as staying, and not among the rows Unlink or Delete can take out
    await expect(limit.locator('[data-refresh-row-limit-way="missing"]')).toHaveText('Missing rows with no choice yet: 19999. Unlink or Delete takes a row out of the table.')
    await expect(limit.locator('[data-refresh-row-limit-way="referenced"]')).toHaveText(
      'Missing rows another table still refers to: 1. They stay in the table; Unlink and Delete are not available for them.',
    )
    const k0 = refreshDialog(page).locator('.import__issues > li').filter({ has: page.locator('p', { hasText: /^k0$/ }) })
    await expect(k0.locator('select')).toHaveCount(0)
    await expect(commit).toBeDisabled()

    // Unlink on one missing row: back to 20,000, the line goes and Commit refresh is enabled
    const k5 = refreshDialog(page).locator('.import__issues > li').filter({ has: page.locator('p', { hasText: /^k5$/ }) })
    const choose = Date.now()
    await k5.locator('select').selectOption('unlink')
    await expect(limit).toHaveCount(0, { timeout: 120_000 })
    log(`row-limit line gone after Unlink on one row: ${Date.now() - choose} ms`)
    await expect(commit).toBeEnabled()
    await commit.click()
    await expect(refreshDialog(page)).toBeHidden({ timeout: 300_000 })

    const after = await bigRows(page)
    expect(after).toHaveLength(MAX)
    expect(after).toContain('kNEW')
    expect(after).not.toContain('k5')
    await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.flush())
    await expect.poll(() => storedBigRows(page), { timeout: 60_000 }).toBe(MAX)

    // the load that used to drop the new row: it is there, and nothing is asked
    await page.reload()
    await appReady(page)
    await expect(page.locator('[data-recovery]')).toHaveCount(0)
    const reloaded = await bigRows(page)
    expect(reloaded).toHaveLength(MAX)
    expect(reloaded!.at(-1)).toBe('kNEW')
  })
})

test.describe('#853 — a document over 20,000 rows in a table says so before it opens', () => {
  const OVER = docText(MAX, ['x1'], [{ id: 'par_kept', key: 'k7' }, { id: 'par_cut', key: 'x1' }])

  test('a file: asked about first, with the table, the count left out and the Parameters of those rows; Cancel opens nothing, OK opens the first 20,000', async ({ page }) => {
    test.setTimeout(300_000)
    await openApp(page)
    await resetAll(page)
    const asked = page.waitForEvent('dialog')
    await chooseFile(page, OVER)
    const dialog = await asked
    expect(dialog.type()).toBe('confirm')
    const message = plain(dialog.message())
    await dialog.dismiss()
    expect(message).toContain('This file holds imported tables with more rows than this version reads: at most 20000 rows in one table. The file itself will not be changed. Open it without the rows past the limit?')
    expect(message).toContain('Tables that would open without their last rows: 1')
    expect(message).toContain('- Big: 1 of 20001 rows left out')
    expect(message).toContain('Parameters made from those rows: 1')
    expect(message).toContain('- Big · x1 · n')
    expect(message).not.toContain('Big · k7 · n')
    expect(message).not.toContain('Tables that would be left out')
    // #424 — a deliberate time wait: nothing is supposed to happen after Cancel
    await page.waitForTimeout(500)
    expect(await bigRows(page)).toBeNull()

    page.once('dialog', (d) => void d.accept())
    await chooseFile(page, OVER)
    await expect.poll(() => bigRows(page).then((r) => r?.length ?? 0), { timeout: 120_000 }).toBe(MAX)
    expect((await bigRows(page))!.at(-1)).toBe(`k${MAX - 1}`)
  })

  test('a saved diagram: the recovery screen says it and names what would be left out; confirmed, the app opens with the first 20,000 rows and saves that', async ({ page }) => {
    test.setTimeout(300_000)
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
      [WORK_KEY, OVER] as const,
    )
    await page.goto('/')
    const screen = page.locator('[data-recovery="over-limit"]')
    await expect(screen).toBeVisible({ timeout: 120_000 })
    await expect(page.locator('.react-flow')).toHaveCount(0)
    await expect(screen.getByRole('heading', { level: 1 })).toHaveText('The saved diagram holds an imported table with more rows than can be opened')
    await expect(screen.locator('.gate__lead')).toContainText('at most 20000 rows in one table')
    await expect(screen.locator('[data-name-list-count="tables"]')).toHaveCount(0)
    await expect(screen.locator('[data-name-list-count="rows"]')).toHaveText('Tables that would open without their last rows: 1')
    expect((await screen.locator('[data-name-list="rows"] li').allInnerTexts()).map(plain)).toEqual(['Big: 1 of 20001 rows left out'])
    await expect(screen.locator('[data-name-list-count="row-parameters"]')).toHaveText('Parameters made from those rows: 1')
    expect((await screen.locator('[data-name-list="row-parameters"] li').allInnerTexts()).map(plain)).toEqual(['Big · x1 · n'])
    await expect(screen).toContainText('These Parameters stay, with their values, but the table no longer holds their rows.')

    await screen.getByRole('button', { name: 'Open without the rows past the limit…' }).click()
    const confirm = page.getByRole('dialog', { name: 'Open without these rows?' })
    await expect(confirm).toContainText('Each table opens with its first 20000 rows.')
    await confirm.getByRole('button', { name: 'Open without them' }).click()
    await appReady(page)
    const opened = await bigRows(page)
    expect(opened).toHaveLength(MAX)
    expect(opened).not.toContain('x1')
    await expect.poll(() => storedBigRows(page), { timeout: 60_000 }).toBe(MAX)
  })
})

// review of #890 — over both limits, the lists named the tables and the rows, but the question and the
// final confirmation said only that the tables were left out; confirmed, the saved diagram lost the rows too.
test.describe('#853, review of #890 — a document over both limits says the tables AND the rows are left out before it is confirmed', () => {
  const BOTH = bothText()

  test('a file: the question names both and both lists; Cancel opens nothing', async ({ page }) => {
    test.setTimeout(300_000)
    await openApp(page)
    await resetAll(page)
    const asked = page.waitForEvent('dialog')
    await chooseFile(page, BOTH)
    const dialog = await asked
    const message = plain(dialog.message())
    await dialog.dismiss()
    expect(message.split('\n')[0]).toBe(
      'This file holds 65 imported tables, and this version opens at most 64 in one diagram. Some of the tables that would open also hold more rows than this version reads: at most 20000 rows in one table. The file itself will not be changed. Open it without the tables and the rows listed below?',
    )
    expect(message).toContain('Tables that would be left out: 1')
    expect(message).toContain('- Small 62')
    expect(message).toContain('Tables that would open without their last rows: 1')
    expect(message).toContain('- Big: 1 of 20001 rows left out')
    // #424 — a deliberate time wait: nothing is supposed to happen after Cancel
    await page.waitForTimeout(500)
    expect(await bigRows(page)).toBeNull()
  })

  test('a saved diagram: the screen, its button and the confirmation say both; confirmed, the saved diagram is the one without the last table and the rows past the limit', async ({ page }) => {
    test.setTimeout(300_000)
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
      [WORK_KEY, BOTH] as const,
    )
    await page.goto('/')
    const screen = page.locator('[data-recovery="over-limit"]')
    await expect(screen).toBeVisible({ timeout: 120_000 })
    await expect(screen.locator('.gate__lead')).toHaveText(
      'The diagram saved in this browser holds 65 imported tables, and this version opens at most 64 in one diagram. Some of the tables that would open also hold more rows than this version reads: at most 20000 rows in one table. Nothing has been changed, and nothing will be saved until you choose what to do with it.',
    )
    await expect(screen.locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 1')
    await expect(screen.locator('[data-name-list-count="rows"]')).toHaveText('Tables that would open without their last rows: 1')

    await screen.getByRole('button', { name: 'Open without the last tables (1) and the rows past the limit…' }).click()
    const confirm = page.getByRole('dialog', { name: 'Open without these tables and rows?' })
    await expect(confirm).toContainText(
      'The diagram opens with its first 64 imported tables, and each of them with its first 20000 rows. The diagram saved in this browser is then replaced by the one without the tables and the rows listed below.',
    )
    await expect(confirm.locator('[data-name-list-count="tables"]')).toHaveText('Tables that would be left out: 1')
    await expect(confirm.locator('[data-name-list-count="rows"]')).toHaveText('Tables that would open without their last rows: 1')
    // still nothing written before the choice
    expect(await storedShape(page)).toEqual({ tables: 65, bigRows: MAX + 1, last: 'Small 62' })

    await confirm.getByRole('button', { name: 'Open without them' }).click()
    await appReady(page)
    expect(await page.evaluate(() => (window as unknown as Bridge).__loop.dataImport.getState().tables.length)).toBe(64)
    expect(await bigRows(page)).toHaveLength(MAX)
    // #891 — this document has no node. The record used to be replaced only by the next save, and nothing here
    // made one until an edit (the test added a node for it). The app now writes the accepted record once it has
    // started from it: no edit and no flush here.
    // what the confirmation said: the last table and the row past the limit are gone from the saved diagram
    await expect.poll(() => storedShape(page), { timeout: 60_000 }).toEqual({ tables: 64, bigRows: MAX, last: 'Small 61' })
    const graph = await page.evaluate(() => {
      const g = (window as unknown as { __loop: { graph: { getState: () => { nodes: unknown[]; canUndo: boolean } } } }).__loop.graph.getState()
      return { nodes: g.nodes.length, canUndo: g.canUndo }
    })
    expect(graph).toEqual({ nodes: 0, canUndo: false }) // nothing in Undo
    // and a reload opens it, with nothing to ask
    await page.reload()
    await appReady(page)
    await expect(page.locator('[data-recovery]')).toHaveCount(0)
    expect(await bigRows(page)).toHaveLength(MAX)
  })
})
