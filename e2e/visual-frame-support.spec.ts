import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'
import { frameInPane } from './support/visualFrame'

// #888 (TL4) — the visual specs' `frameInPane` (support/visualFrame.ts) checks what it was given before it pans:
// nothing with a box to frame fails with its own message, an id that is not on the canvas is named, and either way
// the viewport is left as it was (it used to pan to NaN and pass, or fail with a TypeError that named nothing). A
// scene that fits is framed and passes; one that does not fit still fails its whole-in-the-pane check.

type V = { x: number; y: number; zoom: number }
const viewport = (page: Page): Promise<V> =>
  page.evaluate(() => (window as unknown as { __loop: { rf: { getViewport: () => V } } }).__loop.rf.getViewport())

/** frameInPane's error message (null when it passed), with the viewport before and after */
async function attempt(page: Page, opts?: Parameters<typeof frameInPane>[1]): Promise<{ error: string | null; before: V; after: V }> {
  const before = await viewport(page)
  let error: string | null = null
  try {
    await frameInPane(page, opts)
  } catch (e) {
    error = String((e as Error).message)
  }
  return { error, before, after: await viewport(page) }
}

async function riskyFactory(page: Page): Promise<void> {
  await importGraph(page, readRiskyFactory())
  await expect(page.locator('.react-flow__node')).toHaveCount(18)
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test('an empty canvas: "nothing to frame", the viewport unchanged', async ({ page }) => {
  await expect(page.locator('.react-flow__node')).toHaveCount(0)
  const r = await attempt(page)
  expect(r.error).toBe('frameInPane: nothing to frame (no node with a box)')
  expect(r.after).toEqual(r.before)
})

test('ids: [] on a document, and with an extra selector that matches nothing: "nothing to frame", the viewport unchanged', async ({ page }) => {
  await riskyFactory(page)
  const a = await attempt(page, { ids: [] })
  expect(a.error).toBe('frameInPane: nothing to frame (no node with a box)')
  expect(a.after).toEqual(a.before)
  const b = await attempt(page, { ids: [], extra: '.no-such-element' })
  expect(b.error).toBe('frameInPane: nothing to frame (no node and no ".no-such-element" with a box)')
  expect(b.after).toEqual(b.before)
})

test('an id that is not on the canvas is named, even beside one that is; the viewport unchanged', async ({ page }) => {
  await riskyFactory(page)
  const r = await attempt(page, { ids: ['ore_source', 'no_such_node', 'also_missing'] })
  expect(r.error).toBe('frameInPane: not on the canvas: no_such_node, also_missing')
  expect(r.after).toEqual(r.before)
})

test('control: two nodes that fit are framed whole in the pane; the whole document, which does not fit, still fails', async ({ page }) => {
  await riskyFactory(page)
  const fit = await attempt(page, { ids: ['ore_source', 'ore_stock'] })
  expect(fit.error).toBeNull()
  expect(Number.isFinite(fit.after.x) && Number.isFinite(fit.after.y)).toBe(true)
  const pane = await page.locator('.react-flow').boundingBox()
  for (const id of ['ore_source', 'ore_stock']) {
    const b = await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox()
    expect(b && pane && b.x >= pane.x && b.y >= pane.y && b.x + b.width <= pane.x + pane.width && b.y + b.height <= pane.y + pane.height, `${id} inside the pane`).toBe(true)
  }
  const all = await attempt(page)
  expect(all.error).toMatch(/^the framed scene \(\d+ x \d+\) is whole in the pane \(\d+ x \d+\)/)
})
