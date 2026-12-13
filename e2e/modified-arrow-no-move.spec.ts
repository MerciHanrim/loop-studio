import type { Locator, Page } from '@playwright/test'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'
import { openPanelDetails } from './support/panel'

// #885 (Lumi, 2026-12-13) — an arrow with Alt, Ctrl or ⌘ held is not a move or a resize, on a bend point, a
// frame and a frame's resize handle, as on a node (#612 item 5): no change, no undo entry, and the key's
// default not prevented (Alt+Left stays the browser's Back). The plain arrow and Shift+arrow still move. A
// modifier pressed while an arrow move is held leaves no gesture open, and letting the event through moves
// nothing else (the nodes, the frame around a handle, the viewport).

type Pt = { x: number; y: number }
type Rect = { x: number; y: number; w: number; h: number }
type Bridge = {
  __loop: {
    graph: { getState: () => { past: unknown[]; nodes: { id: string; position: Pt }[]; edges: { id: string; data?: { waypoints?: Pt[] } }[] } }
    frame: { getState: () => { frames: { id: string; rect: Rect }[]; addFrame: (r: Rect) => string } }
  }
}

const MODIFIED = ['Alt+ArrowRight', 'Control+ArrowRight', 'Meta+ArrowRight', 'Alt+ArrowLeft'] as const

const undoDepth = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().past.length)
const nodePositions = (page: Page) =>
  page.evaluate(() => JSON.stringify((window as unknown as Bridge).__loop.graph.getState().nodes.map((n) => [n.id, n.position.x, n.position.y])))
const viewport = (page: Page) => page.locator('.react-flow__viewport').evaluate((v) => (v as HTMLElement).style.transform)
const waypoint = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().edges.find((e) => e.id === 'e')!.data?.waypoints?.[0] ?? null)
const frameRect = (page: Page) => page.evaluate(() => ({ ...(window as unknown as Bridge).__loop.frame.getState().frames[0].rect }))

/** counts preventDefault() calls on arrow keydowns — the handlers stop the event, so a window listener would see nothing */
async function countArrowDefaults(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __arrowDefaults: number }
    w.__arrowDefaults = 0
    const orig = Event.prototype.preventDefault
    Event.prototype.preventDefault = function (this: Event) {
      if (this.type === 'keydown' && (this as KeyboardEvent).key.startsWith('Arrow')) w.__arrowDefaults += 1
      return orig.call(this)
    }
  })
}
const takeArrowDefaults = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __arrowDefaults: number }
    const n = w.__arrowDefaults
    w.__arrowDefaults = 0
    return n
  })

/** every modified arrow on the focused target: the target, the undo stack, the nodes and the viewport stay */
async function expectModifiedArrowsInert(page: Page, target: Locator, read: () => Promise<unknown>) {
  for (const key of MODIFIED) {
    await target.focus()
    const before = { value: await read(), undo: await undoDepth(page), nodes: await nodePositions(page), view: await viewport(page) }
    await takeArrowDefaults(page)
    await page.keyboard.press(key)
    await page.waitForTimeout(200)
    expect(await read(), `${key} changes nothing`).toEqual(before.value)
    expect(await undoDepth(page), `${key} records no undo entry`).toBe(before.undo)
    expect(await nodePositions(page), `${key} moves no node in its place`).toBe(before.nodes)
    expect(await viewport(page), `${key} does not move the view`).toBe(before.view)
    expect(await takeArrowDefaults(page), `${key} keeps its default`).toBe(0)
  }
}

/** the plain arrow and Shift+arrow still act: one undo entry each, the default prevented */
async function expectPlainArrowsAct(page: Page, target: Locator, read: () => Promise<unknown>) {
  for (const key of ['ArrowRight', 'Shift+ArrowRight']) {
    await target.focus()
    const before = { value: await read(), undo: await undoDepth(page) }
    await takeArrowDefaults(page)
    await page.keyboard.press(key)
    await expect.poll(() => undoDepth(page), `${key} records one undo entry`).toBe(before.undo + 1)
    expect(await read(), `${key} still acts`).not.toEqual(before.value)
    expect(await takeArrowDefaults(page), `${key} prevents its default`).toBeGreaterThan(0)
  }
}

/** an arrow held, a modifier pressed during it (its repeats and another modified arrow), all released:
 *  one step, one undo entry — the gesture closed with the arrow's keyup, nothing left open */
async function expectHeldGestureCloses(page: Page, target: Locator, read: () => Promise<unknown>, oneStep: (v: unknown) => unknown) {
  await target.focus()
  const v0 = await read()
  const u0 = await undoDepth(page)
  await page.keyboard.down('ArrowRight')
  await page.keyboard.down('Control')
  await page.keyboard.down('ArrowRight') // a repeat with Ctrl held
  await page.keyboard.down('ArrowRight')
  await page.keyboard.up('Control')
  await page.keyboard.down('Alt')
  await page.keyboard.press('ArrowLeft') // another arrow, modified, during the held one
  await page.keyboard.up('Alt')
  await page.keyboard.up('ArrowRight')
  await expect.poll(() => undoDepth(page), 'the held move is committed as one entry').toBe(u0 + 1)
  expect(await read(), 'only the plain press moved it').toEqual(oneStep(v0))
  // a fresh plain press opens a NEW gesture (the old one is not still open): one more entry
  await target.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => undoDepth(page)).toBe(u0 + 2)
}

const bendDoc = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'a', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'a', activation: 'automatic', mode: 'pushAny' } },
    { id: 'b', type: 'drain', position: { x: 480, y: 192 }, data: { kind: 'drain', label: 'b', activation: 'automatic', mode: 'pullAny' } },
  ],
  edges: [{ id: 'e', type: 'loop', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1', route: 'orthogonal', waypoints: [{ x: 240, y: 96 }] } }],
})

async function openBend(page: Page): Promise<Locator> {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, bendDoc)
  const c = await page.evaluate(() => {
    const p = document.querySelector('.react-flow__edge[data-id="e"] path.react-flow__edge-path') as SVGPathElement
    const pt = p.getPointAtLength(p.getTotalLength() * 0.5)
    const m = p.getScreenCTM()!
    return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f }
  })
  await page.mouse.click(c.x, c.y)
  await openPanelDetails(page)
  const bend = page.locator('.route-bend[data-edge-id="e"][data-bend="0"]')
  await expect(bend).toBeVisible()
  await bend.click()
  await expect.poll(() => bend.evaluate((b) => b === document.activeElement)).toBe(true)
  await countArrowDefaults(page)
  return bend
}

// clear of every node footprint for one step right (frame-a11y's FRAME)
const FRAME: Rect = { x: -64, y: -64, w: 576, h: 336 }

async function openFrame(page: Page): Promise<Locator> {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, readRiskyFactory())
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await page.evaluate((r) => (window as unknown as Bridge).__loop.frame.getState().addFrame(r), FRAME)
  const frame = page.locator('.lgr-frame').first()
  await frame.focus()
  await page.keyboard.press('Enter') // select it, so it takes arrows
  await expect(page.locator('.lgr-frame__resize').first()).toBeVisible()
  await countArrowDefaults(page)
  return frame
}

test.describe('#885 — Alt, Ctrl or ⌘ with an arrow moves nothing on a bend point or a frame', () => {
  test('bend point: modified arrows change nothing; the plain arrow and Shift+arrow still move it', async ({ page }) => {
    const bend = await openBend(page)
    await expectModifiedArrowsInert(page, bend, () => waypoint(page))
    await expectPlainArrowsAct(page, bend, () => waypoint(page))
  })

  test('bend point: a modifier pressed during a held arrow move leaves no gesture open', async ({ page }) => {
    const bend = await openBend(page)
    await expectHeldGestureCloses(page, bend, () => waypoint(page), (v) => ({ ...(v as Pt), x: (v as Pt).x + 16 }))
  })

  test('frame: modified arrows change nothing, and its member nodes stay; the plain arrow and Shift+arrow still move it', async ({ page }) => {
    const frame = await openFrame(page)
    await expectModifiedArrowsInert(page, frame, () => frameRect(page))
    await expectPlainArrowsAct(page, frame, () => frameRect(page))
  })

  test('frame: a modifier pressed during a held arrow move leaves no gesture open', async ({ page }) => {
    const frame = await openFrame(page)
    await expectHeldGestureCloses(page, frame, () => frameRect(page), (v) => ({ ...(v as Rect), x: (v as Rect).x + 16 }))
  })

  test('resize handle: modified arrows change nothing, and the frame around it does not move instead; the plain arrow and Shift+arrow still resize', async ({ page }) => {
    await openFrame(page)
    const handle = page.locator('.lgr-frame__resize').first()
    await expectModifiedArrowsInert(page, handle, () => frameRect(page))
    await expectPlainArrowsAct(page, handle, () => frameRect(page))
  })

  test('control: the node rule is unchanged — a modified arrow leaves a node and its default alone, a plain arrow moves it', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, bendDoc)
    const node = page.locator('.react-flow__node[data-id="a"]')
    await node.click()
    await countArrowDefaults(page)
    const pos = () => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.find((n) => n.id === 'a')!.position)
    await expectModifiedArrowsInert(page, node, pos)
    await expectPlainArrowsAct(page, node, pos)
  })
})
