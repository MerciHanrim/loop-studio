import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { openTemplateRow } from './support/workbenchMenus'

// #633 — a frame drag and a node React Flow has never measured. The view filter hides a node kind; a
// node of that kind added while it is hidden is never drawn, so never measured, and the frame drag
// decides whether it is inside the frame by the shared node box's size for an unmeasured node: the
// 56 x 56 symbol cell in the default node structure, the node's canonical box (the widest box its
// content can take) in the `?nodes=inside` structure. The canonical box is never smaller than the
// drawn node, so a hidden node that would cross the frame's edge when drawn is never carried along;
// the known limit is the other way: a hidden node that fits when drawn, but not by its canonical box,
// stays behind too (inside structure only). Measured: coffee-roastery's `zone_supply` frame, a Source
// put `offset` px left of the frame's right edge (drawn 167 px wide inside, canonical 211 px).

type Rect = { x: number; y: number; w: number; h: number }
type Pt = { x: number; y: number }
type Bridge = {
  __loop: {
    frame: { getState: () => { frames: { id: string; rect: Rect }[] } }
    graph: { getState: () => { nodes: { id: string; position: Pt; measured?: { width?: number } }[]; addNodeAt: (k: string, p: Pt, o: { free: boolean }) => void } }
    filter: { getState: () => { toggleNodeKind: (k: string) => void } }
  }
}

const nextFrames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const supplyRect = (page: Page) => page.evaluate(() => ({ ...(window as unknown as Bridge).__loop.frame.getState().frames.find((f) => f.id === 'zone_supply')!.rect }))
const nodeOf = (page: Page, id: string) =>
  page.evaluate((nid) => {
    const n = (window as unknown as Bridge).__loop.graph.getState().nodes.find((x) => x.id === nid)!
    return { position: { ...n.position }, width: n.measured?.width ?? null }
  }, id)

/** coffee-roastery open, a Source added `offset` px left of `zone_supply`'s right edge — while the
 *  Source kind is hidden when `hidden` — and the frame dragged by its top strip; the Source's id,
 *  where it was, and the frame's rect before and after */
async function addSourceAndDragFrame(page: Page, structure: 'inside' | 'outside', offset: number, hidden: boolean) {
  await openApp(page, { structure })
  await resetAll(page)
  await (await openTemplateRow(page, 'coffee-roastery')).click()
  await expect(page.locator('.lgr-frame')).toHaveCount(3)
  await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.every((n) => n.measured?.width))).toBe(true)
  const id = await page.evaluate(
    ({ off, hide }) => {
      const L = (window as unknown as Bridge).__loop
      const f = L.frame.getState().frames.find((x) => x.id === 'zone_supply')!
      if (hide) L.filter.getState().toggleNodeKind('source')
      L.graph.getState().addNodeAt('source', { x: f.rect.x + f.rect.w - off, y: f.rect.y + 8 }, { free: true })
      return L.graph.getState().nodes.at(-1)!.id
    },
    { off: offset, hide: hidden },
  )
  if (hidden) {
    await nextFrames(page)
    expect((await nodeOf(page, id)).width).toBeNull() // never drawn, never measured
  } else {
    await expect.poll(async () => (await nodeOf(page, id)).width).not.toBeNull()
  }
  const before = await nodeOf(page, id)
  const rect0 = await supplyRect(page)
  const strip = page.locator('.lgr-frame[data-frame-id="zone_supply"] .lgr-frame__edge-hit--top')
  await expect(strip).toBeVisible()
  const b = (await strip.boundingBox())!
  await page.mouse.move(b.x + 40, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 40 + 64, b.y + b.height / 2 + 32, { steps: 4 })
  await page.mouse.up()
  await nextFrames(page)
  const rect1 = await supplyRect(page)
  expect(rect1).not.toEqual(rect0) // the frame did move
  if (hidden) await page.evaluate(() => (window as unknown as Bridge).__loop.filter.getState().toggleNodeKind('source'))
  await expect.poll(async () => (await nodeOf(page, id)).width).not.toBeNull()
  const after = await nodeOf(page, id)
  return { before, after, moved: { x: rect1.x - rect0.x, y: rect1.y - rect0.y }, rect0 }
}

test.describe('#633 — a frame drag and a node never measured', () => {
  test('inside, 160 px from the right edge, hidden: crosses the edge when drawn, so it stays behind', async ({ page }) => {
    const r = await addSourceAndDragFrame(page, 'inside', 160, true)
    expect(r.after.position).toEqual(r.before.position)
    // drawn, it does cross the frame's right edge: staying behind is right
    expect(r.after.position.x + r.after.width! > r.rect0.x + r.rect0.w).toBe(true)
  })

  test('inside, 180 px from the right edge, hidden: fits when drawn but not by its canonical box, so it stays behind (the known limit)', async ({ page }) => {
    const r = await addSourceAndDragFrame(page, 'inside', 180, true)
    expect(r.after.position).toEqual(r.before.position)
    // drawn, it would have fitted: the limit of judging an unmeasured node by its canonical box
    expect(r.after.position.x + r.after.width! <= r.rect0.x + r.rect0.w).toBe(true)
  })

  test('inside, 180 px from the right edge, shown (measured): it moves with the frame', async ({ page }) => {
    const r = await addSourceAndDragFrame(page, 'inside', 180, false)
    expect(r.after.position).toEqual({ x: r.before.position.x + r.moved.x, y: r.before.position.y + r.moved.y })
  })

  test('default structure, 180 px from the right edge, hidden: the 56 x 56 cell fits, it moves with the frame', async ({ page }) => {
    const r = await addSourceAndDragFrame(page, 'outside', 180, true)
    expect(r.after.position).toEqual({ x: r.before.position.x + r.moved.x, y: r.before.position.y + r.moved.y })
  })
})
