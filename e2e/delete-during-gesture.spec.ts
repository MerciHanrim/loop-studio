import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// issue #905 — Delete and Backspace wait while a gesture is open (Lumi, 2026-12-14, D1–D4), with the #862 gesture
// state that already holds Undo and Redo. Until this fix Delete mid-drag removed the dragged node: the drop recorded
// nothing, Ctrl+Z brought the node back at the release point, and from then on it followed the pointer with no
// button down, each move a new history entry and a new autosave (the redo list gone). Now the key does nothing
// until the gesture ends (a drop, a key-up, an Escape that cancels), then deletes as before. The bend and the frame
// gestures did nothing on Delete before and still do nothing. No new text (D3).

type Rect = { x: number; y: number; w: number; h: number }
type Bridge = {
  __loop: {
    graph: { getState: () => any }
    frame: { getState: () => { frames: { id: string; rect: Rect }[]; addFrame: (r: Rect) => string; selectFrame: (id: string | null) => void } }
    rf: { setViewport: (v: { x: number; y: number; zoom: number }) => void }
    autosave: { flush: () => void }
  }
}

const node = (id: string, kind: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type: kind, position: { x, y }, data: { kind, label: id, activation: kind === 'source' ? 'automatic' : 'passive', mode: kind === 'source' ? 'pushAny' : 'pullAny', ...extra } })
const DOC = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [node('S', 'source', 0, 0), node('P', 'pool', 480, 192, { initial: 0, capacity: null })],
  edges: [{ id: 'e', type: 'loop', source: 'S', target: 'P', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '2', route: 'orthogonal', waypoints: [{ x: 384, y: 32 }] } }],
})

/** the nodes, P's position, the bend, the frames, the history and the autosave record's P */
const state = (page: Page) =>
  page.evaluate(() => {
    const L = (window as unknown as Bridge).__loop
    L.autosave.flush()
    const g = L.graph.getState()
    const p = g.nodes.find((n: any) => n.id === 'P')
    const raw = localStorage.getItem('loop-studio:graph:v1')
    const rec = raw ? (JSON.parse(raw).nodes as any[]).find((n) => n.id === 'P') : null
    return {
      nodes: g.nodes.map((n: any) => n.id).join('+') as string,
      p: p ? { x: p.position.x, y: p.position.y } : null,
      bend: JSON.stringify(g.edges.find((e: any) => e.id === 'e')?.data.waypoints ?? null),
      frames: JSON.stringify(L.frame.getState().frames.map((f) => f.rect)),
      past: g.past.length as number,
      future: g.future.length as number,
      gestureOpen: g.gestureOpen as boolean,
      saved: rec ? { x: rec.position.x, y: rec.position.y } : null,
    }
  })
const center = async (page: Page, sel: string) => {
  const b = (await page.locator(sel).first().boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const P = '.react-flow__node[data-id="P"]'

async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, DOC)
  await page.evaluate(() => (window as unknown as Bridge).__loop.rf.setViewport({ x: 80, y: 60, zoom: 1 }))
  await page.evaluate(() => (window as unknown as Bridge).__loop.frame.getState().addFrame({ x: 0, y: 200, w: 160, h: 96 }))
  await expect.poll(async () => (await state(page)).frames).not.toBe('[]')
}

/** press on `sel` and move, so the gesture is open; returns the pointer */
async function open(page: Page, sel: string, alt = false) {
  const c = await center(page, sel)
  await page.mouse.move(c.x, c.y)
  if (alt) await page.keyboard.down('Alt')
  await page.mouse.down()
  await page.mouse.move(c.x + 48, c.y + 32, { steps: 6 })
  await expect.poll(async () => (await state(page)).gestureOpen).toBe(true)
  return c
}

test('a node drag: Delete and Backspace mid-drag remove nothing and record nothing; the drop is one entry, and then Delete deletes', async ({ page }) => {
  await load(page)
  const before = await state(page)
  const c = await open(page, P)
  // what the key could change; P's position itself can still settle a frame behind the pointer
  const held = async () => {
    const s = await state(page)
    return { nodes: s.nodes, past: s.past, future: s.future, gestureOpen: s.gestureOpen }
  }
  const mid = await held()
  expect(mid).toEqual({ nodes: 'S+P', past: before.past, future: before.future, gestureOpen: true })
  for (const key of ['Delete', 'Backspace']) {
    await page.keyboard.press(key)
    expect(await held(), key).toEqual(mid)
  }
  await page.mouse.move(c.x + 128, c.y + 64, { steps: 6 })
  await page.mouse.up()
  const dropped = await state(page)
  expect(dropped.nodes).toBe('S+P')
  expect(dropped.gestureOpen).toBe(false)
  expect(dropped.past).toBe(before.past + 1)
  expect(dropped.p).not.toEqual(before.p)
  expect(dropped.saved).toEqual(dropped.p)
  // after the drop the key works again: P is still selected from the drag
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await state(page)).nodes).toBe('S')
})

test('drop → Delete → Ctrl+Z: P comes back where it was dropped, and moving the pointer with no button changes nothing', async ({ page }) => {
  await load(page)
  const c = await open(page, P)
  await page.keyboard.press('Delete') // held: the drag goes on
  await page.mouse.move(c.x + 128, c.y + 64, { steps: 6 })
  await page.mouse.up()
  const dropped = await state(page)
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await state(page)).nodes).toBe('S')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await state(page)).nodes).toBe('S+P')
  const restored = await state(page)
  expect(restored.p).toEqual(dropped.p)
  expect(restored.saved).toEqual(dropped.p)
  expect(restored.future).toBe(1)
  // the #905 ghost: before the fix P followed these moves, each one recorded and saved
  await page.mouse.move(c.x + 260, c.y + 120, { steps: 8 })
  await page.mouse.move(c.x + 300, c.y + 180, { steps: 4 })
  await page.waitForTimeout(500)
  expect(await state(page)).toEqual(restored)
  // Redo is still there and takes the delete back again
  await page.keyboard.press('Control+y')
  await expect.poll(async () => (await state(page)).nodes).toBe('S')
})

// Escape cancels an arrow-key move (a pointer node drag has no Escape cancel: it ends at the release)
test('an Escape that cancels an arrow-key move ends the hold: P goes back, nothing is recorded, and Delete then deletes', async ({ page }) => {
  await load(page)
  await page.locator(P).click()
  await page.locator(P).focus()
  const before = await state(page)
  await page.keyboard.down('ArrowRight')
  await expect.poll(async () => (await state(page)).gestureOpen).toBe(true)
  await page.keyboard.press('Delete')
  expect((await state(page)).nodes).toBe('S+P')
  await page.keyboard.press('Escape')
  await page.keyboard.up('ArrowRight')
  await expect.poll(async () => (await state(page)).gestureOpen).toBe(false)
  const cancelled = await state(page)
  expect(cancelled.p).toEqual(before.p)
  expect(cancelled.past).toBe(before.past)
  await page.locator(P).focus()
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await state(page)).nodes).toBe('S')
})

test('an arrow-key move: Delete with the arrow held removes nothing; after the key-up it deletes', async ({ page }) => {
  await load(page)
  await page.locator(P).click()
  await page.locator(P).focus()
  await page.keyboard.down('ArrowRight')
  await expect.poll(async () => (await state(page)).gestureOpen).toBe(true)
  const mid = await state(page)
  await page.keyboard.press('Delete')
  expect((await state(page)).nodes).toBe('S+P')
  expect((await state(page)).past).toBe(mid.past)
  await page.keyboard.up('ArrowRight')
  await expect.poll(async () => (await state(page)).gestureOpen).toBe(false)
  const moved = await state(page)
  expect(moved.past).toBe(mid.past + 1)
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await state(page)).nodes).toBe('S')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await state(page)).nodes).toBe('S+P')
  expect((await state(page)).p).toEqual(moved.p)
})

test('the controls: a bend drag and a frame move did nothing on Delete before and still do nothing; each records one entry', async ({ page }) => {
  await load(page)
  // the bend: select the line, by a point on its path, so its bend shows
  const onPath = await page.evaluate(() => {
    const p = document.querySelector('.react-flow__edge[data-id="e"] path.react-flow__edge-path') as SVGPathElement
    const pt = p.getPointAtLength(p.getTotalLength() * 0.2)
    const m = p.getScreenCTM()!
    return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f }
  })
  await page.mouse.click(onPath.x, onPath.y)
  await expect(page.locator('.route-bend[data-edge-id="e"]').first()).toBeVisible()
  let before = await state(page)
  let c = await open(page, '.route-bend[data-edge-id="e"]', true)
  await page.keyboard.press('Delete')
  await page.mouse.move(c.x + 96, c.y + 48, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  let after = await state(page)
  expect(after.nodes).toBe('S+P')
  expect(after.bend).not.toBe(before.bend)
  expect(after.past).toBe(before.past + 1)
  // the frame: moved by its top edge
  before = after
  c = await open(page, '.lgr-frame__edge-hit--top', true)
  await page.keyboard.press('Delete')
  await page.mouse.move(c.x + 96, c.y + 48, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  after = await state(page)
  expect(JSON.parse(after.frames)).toHaveLength(1)
  expect(after.frames).not.toBe(before.frames)
  expect(after.past).toBe(before.past + 1)
})
