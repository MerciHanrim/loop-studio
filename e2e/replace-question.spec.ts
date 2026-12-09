// #834 — the question before a document replaces the open diagram, on the desktop and the phone.
// Opening a file used to replace the diagram on the desktop with no question and no Undo, even while the
// autosave was refused and the canvas held the only copy (D1–D3 of the issue). Now a file that would replace a
// diagram holding the person's work is asked about on both surfaces, with the same question; while the autosave
// is refused, that question and New's and a Template's say the canvas may be the only copy, offer Export Graph
// JSON, and their confirm says it replaces without exporting until an export has been made. The file is read
// first: one that cannot be opened says why with no question and changes nothing. The autosave is judged again
// when the confirm is pressed. The storage is filled by the test's own filler keys (`fillToTheLimit`); the
// refused write and its notice are the product's own.
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { FILL, fillToTheLimit } from './support/storageRoom'
import { openFileMenu, openTemplateRow } from './support/workbenchMenus'

const WORK = 'loop-studio:graph:v1'
const NOTE = /may be the only copy/
type W = { __loop: { graph: { getState: () => { addNodeAt: (k: string, p: { x: number; y: number }) => void; nodes: { data: { label?: string } }[]; canUndo: boolean } } } }

function graphFile(name: string, n: number) {
  const nodes = Array.from({ length: n }, (_, i) => ({ id: `${name.toLowerCase()}-${i + 1}`, type: 'pool', position: { x: (i % 20) * 160, y: Math.floor(i / 20) * 120 }, data: { kind: 'pool', label: `${name} ${i + 1}`, initial: 0 } }))
  return { name: `${name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schema: 'loop-studio/graph', version: 1, layoutVersion: 1, nodes, edges: [] })) }
}
const labels = (page: Page) => page.evaluate(() => (window as unknown as W).__loop.graph.getState().nodes.map((n) => n.data.label ?? ''))
const storedCount = (page: Page) => page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '{"nodes":[]}').nodes as unknown[]).length, WORK)
const addPools = async (page: Page, from: number, to: number) => {
  for (let i = from; i <= to; i++) await page.evaluate((x) => (window as unknown as W).__loop.graph.getState().addNodeAt('pool', { x: x * 160, y: 40 }), i)
}
/** #833 — a document's only content, as a file holds it */
const ONLY_TABLE = { sourceTableId: 'tbl_1', label: 'Items', columns: [{ sourceColumnId: 'col_k', role: 'key', header: 'item_key' }, { sourceColumnId: 'col_l', role: 'label', header: 'display_name' }], rows: [{ sourceKey: 'itm_a', number: {}, label: { col_l: 'Ember Blade' }, foreignKey: {} }] }
const ONLY_FRAME = { id: 'frame_1', label: 'Zone', rect: { x: 0, y: 0, w: 320, h: 200 } }
const dlg = (page: Page) => page.locator('.mcdlg--confirm')
const confirmBtn = (page: Page) => dlg(page).locator('.btn--primary')
const exportBtn = (page: Page) => dlg(page).locator('[data-confirm-extra]')
const note = (page: Page) => dlg(page).locator('[data-confirm-note]')

/** five pools, saved */
async function savedFive(page: Page) {
  await openApp(page)
  await resetAll(page)
  await addPools(page, 1, 5)
  await expect.poll(() => storedCount(page)).toBe(5)
}
/** then the storage full and three more: eight on the canvas, five stored, the autosave refused */
async function refusedEight(page: Page) {
  await savedFive(page)
  expect(await fillToTheLimit(page)).toBe(true)
  await addPools(page, 6, 8)
  await expect(page.locator('.boot-notice--autosave')).toBeVisible()
  expect(await labels(page)).toHaveLength(8)
  expect(await storedCount(page)).toBe(5)
}
/** the refused question's Export: a download of the eight-pool diagram; the confirm then says the plain action */
async function exportFromQuestion(page: Page, after: string) {
  const download = page.waitForEvent('download')
  await exportBtn(page).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('loop-studio-graph.json')
  expect((JSON.parse(readFileSync(await file.path(), 'utf8')).nodes as unknown[]).length).toBe(8)
  await expect(confirmBtn(page)).toHaveText(after)
  await expect(dlg(page)).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop toolbar')
  const fileInput = (page: Page) => page.locator('header.toolbar:not(.toolbar--mobile) input[type="file"][accept=".json"]')

  test('D1 autosave working: a file asks first; Cancel keeps the diagram, Replace opens the file', async ({ page }) => {
    await savedFive(page)
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(dlg(page)).toContainText('Replace the current diagram?')
    await expect(dlg(page)).toContainText('The imported file will replace what is on the canvas now.')
    await expect(note(page)).toHaveCount(0)
    await expect(exportBtn(page)).toHaveCount(0)
    await expect(confirmBtn(page)).toHaveText('Replace')
    await dlg(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(dlg(page)).toHaveCount(0)
    expect(await labels(page)).toHaveLength(5)
    expect(await storedCount(page)).toBe(5)

    await fileInput(page).setInputFiles(graphFile('File', 2))
    await confirmBtn(page).click()
    await expect.poll(() => labels(page)).toEqual(['File 1', 'File 2'])
    await expect.poll(() => storedCount(page)).toBe(2)
  })

  test('D2 autosave refused, a file that fits: the question says the canvas may be the only copy, and Export changes the confirm', async ({ page }) => {
    await refusedEight(page)
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(dlg(page)).toContainText('Replace the current diagram?')
    await expect(note(page)).toHaveText(NOTE)
    await expect(exportBtn(page)).toHaveText('Export Graph JSON')
    await expect(confirmBtn(page)).toHaveText('Replace without exporting')
    await exportFromQuestion(page, 'Replace')
    await dlg(page).getByRole('button', { name: 'Cancel' }).click()
    expect(await labels(page)).toHaveLength(8)

    // a new question starts before an export again
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(confirmBtn(page)).toHaveText('Replace without exporting')
    await confirmBtn(page).click()
    await expect.poll(() => labels(page)).toEqual(['File 1', 'File 2'])
    await expect.poll(() => storedCount(page)).toBe(2)
  })

  test('D3 autosave refused, a file that does not fit either: asked the same; confirmed, the file is shown and the record keeps the five', async ({ page }) => {
    await refusedEight(page)
    await fileInput(page).setInputFiles(graphFile('Big', 400))
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('Replace without exporting')
    await confirmBtn(page).click()
    await expect.poll(async () => (await labels(page)).length).toBe(400)
    await expect(page.locator('.boot-notice--autosave')).toBeVisible()
    expect(await storedCount(page)).toBe(5)
  })

  test('a file that cannot be opened says why, with no question, and changes nothing', async ({ page }) => {
    await refusedEight(page)
    const alerts: string[] = []
    page.on('dialog', (d) => {
      alerts.push(d.type())
      void d.dismiss()
    })
    await fileInput(page).setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{not json') })
    await expect.poll(() => alerts).toEqual(['alert'])
    await expect(dlg(page)).toHaveCount(0)
    expect(await labels(page)).toHaveLength(8)
    expect(await storedCount(page)).toBe(5)
  })

  test('the autosave is judged again when the confirm is pressed: a refusal that began meanwhile asks again instead of replacing', async ({ page }) => {
    await savedFive(page)
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(confirmBtn(page)).toHaveText('Replace')
    await expect(note(page)).toHaveCount(0)
    // while the question is open, the storage fills and one more pool is added (not saved yet)
    expect(await fillToTheLimit(page)).toBe(true)
    await addPools(page, 6, 6)
    await confirmBtn(page).click()
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('Replace without exporting')
    expect(await labels(page)).toHaveLength(6)
    await confirmBtn(page).click()
    await expect.poll(() => labels(page)).toEqual(['File 1', 'File 2'])
  })

  test('judged again the other way: room made while the refused question is open, the confirm saves the work and then replaces', async ({ page }) => {
    await refusedEight(page)
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('Replace without exporting')
    // while the question is open, the filler keys go and every write of the work is recorded from here on
    await page.evaluate((prefix) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k)
      const writes: number[] = []
      ;(window as unknown as { __workWrites: number[] }).__workWrites = writes
      const put = Storage.prototype.setItem
      Storage.prototype.setItem = function (key: string, value: string) {
        put.call(this, key, value)
        if (key === 'loop-studio:graph:v1') writes.push((JSON.parse(value).nodes as unknown[]).length)
      }
    }, FILL)
    expect(await storedCount(page)).toBe(5)
    await confirmBtn(page).click()
    await expect(dlg(page)).toHaveCount(0)
    await expect.poll(() => labels(page)).toEqual(['File 1', 'File 2'])
    await expect.poll(() => storedCount(page)).toBe(2)
    // the confirm found the write kept again: the eight pools were saved before the file replaced them
    const writes = await page.evaluate(() => (window as unknown as { __workWrites: number[] }).__workWrites)
    expect(writes[0]).toBe(8)
    expect(writes.at(-1)).toBe(2)
    await expect(page.locator('.boot-notice--autosave')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { __loop: { autosave: { store: { getState: () => { failed: boolean } } } } }).__loop.autosave.store.getState().failed)).toBe(false)
  })

  test('New: the question is unchanged while the autosave works, and says the canvas may be the only copy while it is refused', async ({ page }) => {
    await savedFive(page)
    const newItem = async () => {
      await openFileMenu(page)
      await page.locator('.toolbar__filemenu-pop').getByRole('menuitem', { name: 'New', exact: true }).click()
    }
    await newItem()
    await expect(dlg(page)).toContainText('Start a new graph?Your current graph will be replaced.')
    await expect(note(page)).toHaveCount(0)
    await expect(exportBtn(page)).toHaveCount(0)
    await expect(confirmBtn(page)).toHaveText('New graph')
    await dlg(page).getByRole('button', { name: 'Cancel' }).click()

    expect(await fillToTheLimit(page)).toBe(true)
    await addPools(page, 6, 8)
    await expect(page.locator('.boot-notice--autosave')).toBeVisible()
    await newItem()
    await expect(dlg(page)).toContainText('Your current graph will be replaced.')
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('New graph without exporting')
    await exportFromQuestion(page, 'New graph')
    await confirmBtn(page).click()
    await expect.poll(() => labels(page)).toEqual([])
  })

  test('Templates: the question is unchanged while the autosave works, and says the canvas may be the only copy while it is refused', async ({ page }) => {
    await savedFive(page)
    await (await openTemplateRow(page, 'desalination')).click()
    await expect(dlg(page)).toContainText('Load this template?Your current work will be replaced with:')
    await expect(note(page)).toHaveCount(0)
    await expect(confirmBtn(page)).toHaveText('Load template')
    await dlg(page).getByRole('button', { name: 'Cancel' }).click()

    expect(await fillToTheLimit(page)).toBe(true)
    await addPools(page, 6, 8)
    await expect(page.locator('.boot-notice--autosave')).toBeVisible()
    await (await openTemplateRow(page, 'desalination')).click()
    await expect(dlg(page)).toContainText('Your current work will be replaced with:')
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('Load template without exporting')
    await exportFromQuestion(page, 'Load template')
    await confirmBtn(page).click()
    await expect(dlg(page)).toHaveCount(0)
    await expect.poll(async () => (await labels(page)).some((l) => /^Pool \d$/.test(l))).toBe(false)
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'the phone top bar')
  const fileInput = (page: Page) => page.locator('header.toolbar--mobile input[type="file"][accept=".json"]')
  const openTemplates = async (page: Page) => {
    await page.locator('.mob-more').click()
    await page.locator('.sheet[aria-label="More"] .sheet__row', { hasText: 'Templates' }).click()
    await expect(page.locator('.sheet[aria-label="Templates"]')).toBeVisible()
  }

  test('a file asks the same question as the desktop, and the refused one offers Export', async ({ page }) => {
    await savedFive(page)
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(dlg(page)).toContainText('Replace the current diagram?')
    await expect(note(page)).toHaveCount(0)
    await expect(confirmBtn(page)).toHaveText('Replace')
    await dlg(page).getByRole('button', { name: 'Cancel' }).click()

    expect(await fillToTheLimit(page)).toBe(true)
    await addPools(page, 6, 8)
    await fileInput(page).setInputFiles(graphFile('File', 2))
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('Replace without exporting')
    await exportFromQuestion(page, 'Replace')
    await confirmBtn(page).click()
    await expect.poll(() => labels(page)).toEqual(['File 1', 'File 2'])
  })

  test('a Template asks the refused question while the autosave is refused', async ({ page }) => {
    await refusedEight(page)
    await openTemplates(page)
    await page.locator('.sheet[aria-label="Templates"] [data-template="desalination"]').click()
    await expect(dlg(page)).toContainText('Your current work will be replaced with:')
    await expect(note(page)).toHaveText(NOTE)
    await expect(confirmBtn(page)).toHaveText('Load template without exporting')
    await exportFromQuestion(page, 'Load template')
    await confirmBtn(page).click()
    await expect(dlg(page)).toHaveCount(0)
    await expect.poll(async () => (await labels(page)).some((l) => /^Pool \d$/.test(l))).toBe(false)
  })

  // #833, the control on the phone: its Templates ask whenever the session is not the untouched sample, so a
  // document holding only a table or only a frame was already asked about there. Opened as a file holding only that.
  for (const [what, extra] of [
    ['only an imported table', { dataImports: [ONLY_TABLE] }],
    ['only a saved frame', { frames: [ONLY_FRAME] }],
  ] as const) {
    test(`a Template asks over a document holding ${what} (#833)`, async ({ page }) => {
      await openApp(page)
      await resetAll(page)
      await importGraph(page, JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [], edges: [], ...extra }))
      expect(await page.locator('.react-flow__node').count()).toBe(0)
      await openTemplates(page)
      await page.locator('.sheet[aria-label="Templates"] [data-template="desalination"]').click()
      await expect(dlg(page)).toContainText('Your current work will be replaced with:')
      await dlg(page).getByRole('button', { name: 'Cancel' }).click()
      await expect(dlg(page)).toHaveCount(0)
    })
  }
})
