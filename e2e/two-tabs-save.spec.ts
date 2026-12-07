import type { BrowserContext, Page } from '@playwright/test'
import { expect, openApp, test, waitForAppReady } from './support/loop'

// Issue #818 — two tabs of one personal browser and the one work record they share.
//
// Tab A is the tab the person works in. Tab B was opened earlier and still shows an older
// document. Every action here is the real one: nodes come from the palette, the two deletions
// are confirmed in File > Storage and privacy, the gate is answered with its own button. The
// browser's storage is only READ, to say what an action did to the record.
//
// THIS FILE PINS WHAT MAIN DOES TODAY (c7855930), before the fix: each assertion marked TODAY
// is the defect, held still so that the change that follows shows exactly what it moved.

const WORK = 'loop-studio:graph:v1'
type Bridge = { __loop: { graph: { getState: () => { nodes: unknown[] } } } }

/** the stored record's node count; null = no record */
const storedNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw).nodes as unknown[]).length
  }, WORK)
const shown = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)
/** one node from the palette, and the autosave that follows it (400 ms debounce) */
async function addNode(page: Page): Promise<void> {
  const before = await shown(page)
  await page.locator('.toolbar__palette .palette-item').first().click()
  await expect.poll(() => shown(page)).toBe(before + 1)
}
/** longer than the autosave debounce: what was going to be written has been written */
const settle = (page: Page) => page.waitForTimeout(900)
const autosaveNotice = (page: Page) => page.locator('.boot-notice--autosave')

/** tab A with one palette node on the sample, saved; tab B opened on that record; then two
 *  more nodes in A. Returns B and the two counts: `older` (what B shows) and `newer` (saved). */
async function staleTab(page: Page, context: BrowserContext): Promise<{ b: Page; older: number; newer: number }> {
  await addNode(page)
  const older = await shown(page)
  await expect.poll(() => storedNodes(page)).toBe(older)
  const b = await context.newPage()
  await openApp(b)
  await settle(b)
  expect(await shown(b)).toBe(older)
  await addNode(page)
  await addNode(page)
  await expect.poll(() => storedNodes(page)).toBe(older + 2)
  return { b, older, newer: older + 2 }
}

const storageDialog = (page: Page) => page.locator('.mcdlg--storage')
async function confirmStorageAction(page: Page, action: 'delete-work' | 'reset-all'): Promise<void> {
  await page.locator('.toolbar__filemenu > .wb-mb').click()
  await page.locator('[data-settings-row="storage-privacy"]').click()
  await expect(storageDialog(page)).toHaveAttribute('data-storage-step', 'menu')
  await storageDialog(page).locator(`[data-storage-action="${action}"]`).click()
  await storageDialog(page).locator('[data-storage-confirm]').click()
}

test.describe('a stale tab and a newer record', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('left alone, panned or closed, the stale tab writes nothing', async ({ page, context }) => {
    const { b, newer } = await staleTab(page, context)
    await b.waitForTimeout(1500)
    await b.locator('.react-flow__pane').click({ position: { x: 30, y: 300 } })
    await b.mouse.move(40, 320)
    await b.mouse.down()
    await b.mouse.move(140, 380, { steps: 5 })
    await b.mouse.up()
    await settle(b)
    expect(await storedNodes(page)).toBe(newer)
    await b.close()
    await settle(page)
    expect(await storedNodes(page)).toBe(newer)
  })

  test('a node selected in the stale tab', async ({ page, context }) => {
    const { b, older, newer } = await staleTab(page, context)
    await b.locator('.react-flow__node').first().click()
    await settle(b)
    // TODAY: the selection alone writes the stale tab's older document over the newer record
    expect(await storedNodes(page)).toBe(older)
    // and neither tab says anything; tab A still shows its own document
    await expect(autosaveNotice(page)).toHaveCount(0)
    await expect(autosaveNotice(b)).toHaveCount(0)
    expect(await shown(page)).toBe(newer)
    // TODAY: tab A reloaded shows the older document; the two nodes added in A are gone
    await page.reload()
    await waitForAppReady(page)
    await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
    expect(await shown(page)).toBe(older)
  })

  test('a line selected in the stale tab', async ({ page, context }) => {
    const { b, older } = await staleTab(page, context)
    await b.locator('.react-flow__edge').first().click({ force: true })
    await expect(b.locator('.react-flow__edge.selected')).toHaveCount(1)
    await settle(b)
    // TODAY: replaced, as for a node
    expect(await storedNodes(page)).toBe(older)
  })

  test('a real edit in the stale tab', async ({ page, context }) => {
    const { b, older } = await staleTab(page, context)
    await addNode(b)
    await settle(b)
    // TODAY: the stale tab's document (its older one and the new node) replaces the newer record, unasked
    expect(await storedNodes(page)).toBe(older + 1)
    await expect(autosaveNotice(b)).toHaveCount(0)
    await expect(autosaveNotice(page)).toHaveCount(0)
  })

  test('"Delete work data" in tab A, then the other tab', async ({ page, context }) => {
    await addNode(page)
    const older = await shown(page)
    await expect.poll(() => storedNodes(page)).toBe(older)
    const b = await context.newPage()
    await openApp(b)
    await settle(b)
    await confirmStorageAction(page, 'delete-work')
    await expect(storageDialog(page).locator('[data-storage-notice="done"]')).toBeVisible()
    await expect.poll(() => storedNodes(page)).toBe(0) // the emptied canvas, autosaved
    await b.locator('.react-flow__node').first().click()
    await settle(b)
    // TODAY: one click in the other tab stores the deleted diagram again
    expect(await storedNodes(page)).toBe(older)
  })
})

test.describe('"Reset all Loop Studio data" in tab A, with another tab open', () => {
  // the real gate: after the reset, tab A's reload must land on it (the fixture would
  // otherwise answer it again on that reload)
  test.use({ storageMode: 'gate' })

  async function startBehindTheGate(page: Page): Promise<number> {
    await page.goto('/')
    await expect(page.locator('.gate')).toBeVisible()
    await page.locator('.gate [data-gate-choice="personal"] input[type="checkbox"]').check()
    await page.locator('.gate [data-gate-choice="personal"] button').click()
    await waitForAppReady(page)
    await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
    await addNode(page)
    const n = await shown(page)
    await expect.poll(() => storedNodes(page)).toBe(n)
    return n
  }

  test('a node selected in the other tab afterwards', async ({ page, context }) => {
    const n = await startBehindTheGate(page)
    const b = await context.newPage()
    await openApp(b)
    await settle(b)
    await confirmStorageAction(page, 'reset-all')
    await expect(page.locator('.gate')).toBeVisible()
    expect(await storedNodes(page)).toBeNull()
    await b.locator('.react-flow__node').first().click()
    await settle(b)
    // TODAY: the reset diagram is in the browser's storage again
    expect(await storedNodes(page)).toBe(n)
  })

  test('an edit pending in the other tab at the moment of the reset', async ({ page, context }) => {
    const n = await startBehindTheGate(page)
    const b = await context.newPage()
    await openApp(b)
    await settle(b)
    await page.locator('.toolbar__filemenu > .wb-mb').click()
    await page.locator('[data-settings-row="storage-privacy"]').click()
    await storageDialog(page).locator('[data-storage-action="reset-all"]').click()
    await expect(storageDialog(page).locator('[data-storage-confirm]')).toBeVisible()
    // the edit in B schedules its save 400 ms later; Confirm in A falls inside that window
    const t0 = Date.now()
    await b.locator('.toolbar__palette .palette-item').first().click()
    await storageDialog(page).locator('[data-storage-confirm]').click()
    expect(Date.now() - t0).toBeLessThan(400)
    await expect(page.locator('.gate')).toBeVisible()
    await settle(b)
    // TODAY: B's pending save ran after the reset, and stored the diagram again
    expect(await storedNodes(page)).toBe(n + 1)
  })
})
