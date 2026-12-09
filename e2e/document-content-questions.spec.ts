import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, test } from './support/loop'
import { openTemplateRow } from './support/workbenchMenus'

// #833 — the questions before work is lost ask on what the document holds (`documentHasContent`: anything a saved
// file would carry), not on its nodes and connections alone. A document holding only an imported table, or only a
// saved frame, was dropped with no question: a temporary session's tab closed, its update applied, a file or a
// Template replaced it, in a personal browser too. The untouched starting sample is still not asked about, except
// by the desktop Templates, which ask over it as before. The phone's Templates are the control in
// replace-question.spec.ts.

type Bridge = {
  __loop: {
    graph: { getState: () => { nodes: unknown[]; pristineSample: boolean } }
    frame: { getState: () => { frames: unknown[] } }
    dataImport: { getState: () => { tables: unknown[] } }
    pwa: { setState: (s: object) => void }
  }
}
const content = (page: Page) =>
  page.evaluate(() => {
    const L = (window as unknown as Bridge).__loop
    return { nodes: L.graph.getState().nodes.length, frames: L.frame.getState().frames.length, tables: L.dataImport.getState().tables.length, sample: L.graph.getState().pristineSample }
  })
const dlg = (page: Page) => page.locator('.mcdlg--confirm')

// the tour's Welcome card came up in this spec's temporary sessions and took the clicks; it is put away whenever
// it shows, in every page this spec opens (it is not what this spec is about)
const skipWelcome = (p: Page) => p.addLocatorHandler(p.getByRole('dialog', { name: 'Welcome to Loop Studio' }), (d) => d.getByRole('button', { name: 'Skip' }).click())
test.beforeEach(async ({ page, context }) => {
  await skipWelcome(page)
  context.on('page', (p) => void skipWelcome(p))
})
/** a graph file of two pools: what File > Import opens over the document */
const TWO_POOLS = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [1, 2].map((i) => ({ id: `p${i}`, type: 'pool', position: { x: i * 160, y: 0 }, data: { kind: 'pool', label: `File ${i}`, initial: 0 } })),
  edges: [],
})

/** the starting nodes deleted one by one, then a table with a Key and a Label column (no Parameter is placed) */
async function onlyATable(page: Page) {
  for (let n = await page.locator('.react-flow__node').count(); n > 0; n--) {
    await expect(async () => {
      await page.locator('.react-flow__node').first().click()
      await page.keyboard.press('Delete')
      await expect(page.locator('.react-flow__node')).toHaveCount(n - 1, { timeout: 1000 })
    }).toPass({ timeout: 10000 })
  }
  const wizard = page.getByRole('dialog', { name: 'Import spreadsheet data' })
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await wizard.getByLabel('Table name').fill('Items')
  await wizard.getByPlaceholder('Paste CSV or TSV text here').fill('item_key,display_name\nitm_a,Ember Blade\nitm_b,Iron Charm')
  const headerRow = wizard.locator('.import__preview thead tr').first()
  await headerRow.locator('select').nth(0).selectOption('key')
  await headerRow.locator('select').nth(1).selectOption('label')
  await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  expect(await content(page)).toEqual({ nodes: 0, frames: 0, tables: 1, sample: false })
}
/** a file holding one saved frame and nothing else, opened */
async function onlyAFrame(page: Page) {
  await importGraph(page, JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [], edges: [], frames: [{ id: 'frame_1', label: 'Zone', rect: { x: 0, y: 0, w: 320, h: 200 } }] }))
  expect(await content(page)).toEqual({ nodes: 0, frames: 1, tables: 0, sample: false })
}
const STATES = [
  ['only an imported table', onlyATable],
  ['only a saved frame', onlyAFrame],
] as const

/** what closing the tab brings: the browser's leave question, or nothing */
async function closeTab(page: Page): Promise<string> {
  let kind = 'none'
  page.once('dialog', (d) => {
    kind = d.type()
    void d.dismiss()
  })
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => page.isClosed() || kind !== 'none', { timeout: 5000 }).toBe(true)
  return kind
}
/** the update bar up (this dev build has no worker: the store is set, and the update itself only counted) and
 *  Update pressed: the in-app question, or the update applied with none */
async function pressUpdate(page: Page): Promise<string> {
  await page.evaluate(() => {
    const w = window as unknown as { __applied: number }
    w.__applied = 0
    ;(window as unknown as Bridge).__loop.pwa.setState({ waitingWorker: {}, dismissedWorker: null, applyFn: () => void (w.__applied += 1) })
  })
  await page.locator('.pwa-update button', { hasText: 'Update' }).click()
  await page.waitForTimeout(300)
  if ((await dlg(page).count()) > 0) return 'question'
  return (await page.evaluate(() => (window as unknown as { __applied: number }).__applied)) > 0 ? 'applied' : 'nothing'
}
async function openFile(page: Page): Promise<string> {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name: 'two.json', mimeType: 'application/json', buffer: Buffer.from(TWO_POOLS) })
  await page.waitForTimeout(400)
  return (await page.getByRole('dialog', { name: 'Replace the current diagram?' }).count()) > 0 ? 'question' : 'replaced'
}
async function pickTemplate(page: Page): Promise<string> {
  await (await openTemplateRow(page, 'desalination')).click()
  await page.waitForTimeout(400)
  return (await dlg(page).filter({ hasText: 'Your current work will be replaced with:' }).count()) > 0 ? 'question' : 'replaced'
}

test.describe('a temporary session', () => {
  test.use({ storageMode: 'temporary' })
  for (const [what, make] of STATES) {
    test(`holding ${what}: closing the tab asks`, async ({ page }) => {
      await openApp(page)
      await make(page)
      expect(await closeTab(page)).toBe('beforeunload')
    })
    test(`holding ${what}: Update asks in the app first`, async ({ page }) => {
      await openApp(page)
      await make(page)
      expect(await pressUpdate(page)).toBe('question')
    })
    test(`holding ${what}: a file asks before it replaces it`, async ({ page }) => {
      await openApp(page)
      await make(page)
      expect(await openFile(page)).toBe('question')
    })
    test(`holding ${what}: a Template asks before it replaces it`, async ({ page }) => {
      await openApp(page)
      await make(page)
      expect(await pickTemplate(page)).toBe('question')
    })
  }

  test('the control, the untouched starting sample: no update or leave question; the desktop Templates still ask', async ({ page }) => {
    await openApp(page)
    expect((await content(page)).sample).toBe(true)
    expect(await pressUpdate(page)).toBe('applied') // the update itself is only counted: the page stays
    expect(await pickTemplate(page)).toBe('question')
    await dlg(page).getByRole('button', { name: 'Cancel' }).click()
    expect((await content(page)).sample).toBe(true)
    expect(await closeTab(page)).toBe('none')
  })

  test('the control, the untouched starting sample: a file replaces it with no question', async ({ page }) => {
    await openApp(page)
    expect((await content(page)).sample).toBe(true)
    expect(await openFile(page)).toBe('replaced')
  })
})

test.describe('a personal browser', () => {
  for (const [what, make] of STATES) {
    test(`holding ${what}: a file and a Template ask before they replace it`, async ({ page }) => {
      await openApp(page)
      await make(page)
      expect(await openFile(page)).toBe('question')
      await dlg(page).getByRole('button', { name: 'Cancel' }).click()
      expect(await pickTemplate(page)).toBe('question')
    })
  }
})
