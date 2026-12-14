import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// issue #862 — Ctrl+Z and Ctrl+Y are held while a gesture is open (Lumi, 2026-12-11, D1–D3): a node drag, a
// bend-point drag, a frame move, a keyboard move. The request changes nothing and leaves the history alone; the
// toolbar's Undo and Redo are off for the gesture; after the drop one Ctrl+Z takes back the gesture only and the
// next one the edit before it. A cancelled gesture records nothing and keeps the earlier Redo. Until this fix
// Ctrl+Z mid-drag undid the last edit, the drop then pushed the pre-drag snapshot over the Redo, and the next
// Ctrl+Z brought the undone edit back (the autosave saved it). No new text: the key is taken silently (D3).

type Rect = { x: number; y: number; w: number; h: number }
type Bridge = {
  __loop: {
    graph: { getState: () => any }
    frame: { getState: () => { frames: { id: string; rect: Rect }[]; addFrame: (r: Rect) => string } }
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

/** what a step can change: P's label and position, the bend, the frame, the history, and the autosave record */
const state = (page: Page) =>
  page.evaluate(() => {
    const L = (window as unknown as Bridge).__loop
    L.autosave.flush()
    const g = L.graph.getState()
    const p = g.nodes.find((n: any) => n.id === 'P')
    const raw = localStorage.getItem('loop-studio:graph:v1')
    const rec = raw ? (JSON.parse(raw).nodes as any[]).find((n) => n.id === 'P') : null
    const f = L.frame.getState().frames[0]
    return {
      label: p.data.label as string,
      p: { x: p.position.x, y: p.position.y },
      bend: JSON.stringify(g.edges.find((e: any) => e.id === 'e').data.waypoints),
      frame: f ? { ...f.rect } : null,
      past: g.past.length as number,
      future: g.future.length as number,
      saved: rec?.data.label as string,
    }
  })
const undoButton = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true })
const redoButton = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true })
const center = async (page: Page, sel: string) => {
  const b = (await page.locator(sel).first().boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

/** the document, a frame below the nodes, then P renamed in the Inspector: the last history entry */
async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, DOC)
  await page.evaluate(() => (window as unknown as Bridge).__loop.rf.setViewport({ x: 80, y: 60, zoom: 1 }))
  await page.evaluate(() => (window as unknown as Bridge).__loop.frame.getState().addFrame({ x: 0, y: 200, w: 160, h: 96 }))
  await page.locator('.react-flow__node[data-id="P"]').click()
  await page.getByLabel('Label').fill('Renamed')
  await page.keyboard.press('Escape')
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect.poll(async () => (await state(page)).saved).toBe('Renamed')
}

/** press on `sel`, move, and while the button is down press Ctrl+Z and Ctrl+Y: nothing may change */
async function holdDuringPointerGesture(page: Page, sel: string, alt: boolean) {
  const c = await center(page, sel)
  await page.mouse.move(c.x, c.y)
  if (alt) await page.keyboard.down('Alt')
  await page.mouse.down()
  await page.mouse.move(c.x + 48, c.y + 32, { steps: 6 })
  const mid = await state(page)
  await expect(undoButton(page), 'the toolbar Undo is off for the gesture').toBeDisabled()
  // each key checked on its own: a Ctrl+Y right after a Ctrl+Z would give back what the Ctrl+Z took
  for (const key of ['Control+z', 'Control+y']) {
    await page.keyboard.press(key)
    // P's position is left out: React Flow applies the last pointer move a frame later, so a dragged P can still
    // settle a grid step on. An undo would have put it back at its origin, which is checked instead.
    const after = await state(page)
    expect({ ...after, p: null }, `${key} mid-gesture changes nothing, the history included`).toEqual({ ...mid, p: null })
    expect(after.p.x, 'P is not put back to its origin').toBeGreaterThanOrEqual(mid.p.x)
  }
  expect(mid.label).toBe('Renamed')
  await page.mouse.move(c.x + 128, c.y + 64, { steps: 6 })
  await page.mouse.up()
  if (alt) await page.keyboard.up('Alt')
  await expect(undoButton(page)).toBeEnabled()
}

test.describe('Ctrl+Z / Ctrl+Y held while a gesture is open (#862)', () => {
  test('a node drag: nothing changes mid-drag; after the drop one Ctrl+Z puts P back, the next undoes the rename, Ctrl+Y redoes both', async ({ page }) => {
    await load(page)
    const before = await state(page)
    await holdDuringPointerGesture(page, '.react-flow__node[data-id="P"]', false)
    const dropped = await state(page)
    expect(dropped.past).toBe(before.past + 1)
    expect(dropped.p).not.toEqual(before.p)
    await page.keyboard.press('Control+z')
    expect(await state(page), 'one Ctrl+Z: the drag only').toEqual({ ...before, future: 1 })
    await page.keyboard.press('Control+z')
    const undone = await state(page)
    expect(undone.label).toBe('P')
    expect(undone.saved, 'the undone rename is what the autosave holds').toBe('P')
    await page.keyboard.press('Control+y')
    expect((await state(page)).label).toBe('Renamed')
    await page.keyboard.press('Control+y')
    expect(await state(page)).toEqual(dropped)
  })

  test('a bend-point drag: nothing changes mid-drag (the bend is not committed by the undo); after the drop one Ctrl+Z puts the bend back only', async ({ page }) => {
    await load(page)
    // select the line so its bend shows
    const c = await page.evaluate(() => {
      const p = document.querySelector('.react-flow__edge[data-id="e"] path.react-flow__edge-path') as SVGPathElement
      const pt = p.getPointAtLength(p.getTotalLength() * 0.2)
      const m = p.getScreenCTM()!
      return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f }
    })
    await page.mouse.click(c.x, c.y)
    await expect(page.locator('.route-bend[data-edge-id="e"]').first()).toBeVisible()
    const before = await state(page)
    await holdDuringPointerGesture(page, '.route-bend[data-edge-id="e"]', true)
    const dropped = await state(page)
    expect(dropped.bend).not.toBe(before.bend)
    expect(dropped.past).toBe(before.past + 1)
    await page.keyboard.press('Control+z')
    expect(await state(page), 'one Ctrl+Z: the bend only').toEqual({ ...before, future: 1 })
  })

  test('a frame move: nothing changes mid-move; after the drop one Ctrl+Z puts the frame back only', async ({ page }) => {
    await load(page)
    const before = await state(page)
    await holdDuringPointerGesture(page, '.lgr-frame__edge-hit--top', true)
    const dropped = await state(page)
    expect(dropped.frame).not.toEqual(before.frame)
    await page.keyboard.press('Control+z')
    expect(await state(page), 'one Ctrl+Z: the move only').toEqual({ ...before, future: 1 })
  })

  test('a cancelled gesture records nothing and keeps the earlier Redo: a frame move with Escape, a keyboard move with Escape', async ({ page }) => {
    await load(page)
    await page.keyboard.press('Control+z') // the rename undone: Redo waits
    const before = await state(page)
    expect(before.label).toBe('P')
    expect(before.future).toBe(1)

    // a frame move, Ctrl+Z mid-move, then Escape
    const c = await center(page, '.lgr-frame__edge-hit--top')
    await page.keyboard.down('Alt')
    await page.mouse.move(c.x, c.y)
    await page.mouse.down()
    await page.mouse.move(c.x + 48, c.y + 32, { steps: 6 })
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.keyboard.up('Alt')
    expect(await state(page), 'cancelled: origin back, nothing recorded, the Redo kept').toEqual(before)
    await expect(redoButton(page)).toBeEnabled()

    // a keyboard move of P, Ctrl+Z with the arrow held, then Escape
    await page.locator('.react-flow__node[data-id="P"]').click()
    await page.locator('.react-flow__node[data-id="P"]').focus()
    await page.keyboard.down('ArrowRight')
    expect((await state(page)).p.x).toBeGreaterThan(before.p.x)
    await expect(undoButton(page)).toBeDisabled()
    await page.keyboard.press('Control+z')
    expect((await state(page)).future).toBe(1)
    await page.keyboard.press('Escape')
    await page.keyboard.up('ArrowRight')
    expect(await state(page)).toEqual(before)

    await page.keyboard.press('Control+y')
    expect((await state(page)).label, 'the earlier Redo still gives the rename back').toBe('Renamed')
  })

  // (#905, 2026-12-14) this case deleted P mid-drag and checked that the release still ended the drag. Since #905 a
  // removal waits while a gesture is open, so the Delete leaves P; the release still ends the drag, Undo is free,
  // and one Ctrl+Z takes back the drag alone (e2e/delete-during-gesture.spec.ts has the delete itself)
  test('Delete mid-drag of a two-node selection (the study\'s D1): nothing removed; the release ends the drag, and Undo is free again', async ({ page }) => {
    await load(page)
    // the study's case D1: S and P selected, P dragged, Delete mid-drag, the pointer moves on, then the release
    await page.locator('.react-flow__node[data-id="S"]').click()
    await page.keyboard.down('Shift')
    await page.locator('.react-flow__node[data-id="P"]').click()
    await page.keyboard.up('Shift')
    const before = await state(page)
    const c = await center(page, '.react-flow__node[data-id="P"]')
    await page.mouse.move(c.x, c.y)
    await page.mouse.down()
    await page.mouse.move(c.x + 48, c.y + 32, { steps: 6 })
    await expect(undoButton(page)).toBeDisabled()
    await page.keyboard.press('Delete')
    await expect(page.locator('.react-flow__node[data-id="P"]')).toHaveCount(1)
    await expect(page.locator('.react-flow__node[data-id="S"]')).toHaveCount(1)
    await page.mouse.move(c.x + 128, c.y + 64, { steps: 6 })
    await page.mouse.up()
    await expect(undoButton(page), 'the drag is over: Undo is free').toBeEnabled()
    expect((await state(page)).past).toBe(before.past + 1)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await state(page)).p).toEqual(before.p)
    expect((await state(page)).label, 'one Ctrl+Z takes back the drag alone').toBe('Renamed')
  })

  test('a node drag whose window loses focus, the release never seen, is cancelled: P back, nothing recorded, Undo free at once', async ({ page }) => {
    await load(page)
    const before = await state(page)
    // the release happens elsewhere: the real one never reaches the page (the app's own events still do)
    await page.evaluate(() => {
      const eat = (e: Event) => {
        if (e.isTrusted) e.stopImmediatePropagation()
      }
      for (const type of ['pointerup', 'mouseup']) window.addEventListener(type, eat, true)
      ;(window as unknown as { __uneat: () => void }).__uneat = () => {
        for (const type of ['pointerup', 'mouseup']) window.removeEventListener(type, eat, true)
      }
    })
    const c = await center(page, '.react-flow__node[data-id="P"]')
    await page.mouse.move(c.x, c.y)
    await page.mouse.down()
    await page.mouse.move(c.x + 48, c.y + 32, { steps: 6 })
    await expect(undoButton(page)).toBeDisabled()
    await page.evaluate(() => void window.dispatchEvent(new Event('blur')))
    await expect(undoButton(page), 'the drag is cancelled at the focus loss').toBeEnabled()
    expect(await state(page), 'P back where it started, nothing recorded').toEqual(before)
    await page.mouse.up() // not seen by the page
    await page.mouse.move(c.x + 160, c.y + 96, { steps: 6 })
    expect((await state(page)).p, 'React Flow no longer drags P with no button held').toEqual(before.p)
    await page.evaluate(() => (window as unknown as { __uneat: () => void }).__uneat())
    await page.keyboard.press('Control+z')
    expect((await state(page)).label, 'Ctrl+Z works at once: the rename').toBe('P')
  })

  test('a frame move whose window loses focus is cancelled and frees Undo at once', async ({ page }) => {
    await load(page)
    const before = await state(page)
    const c = await center(page, '.lgr-frame__edge-hit--top')
    await page.keyboard.down('Alt')
    await page.mouse.move(c.x, c.y)
    await page.mouse.down()
    await page.mouse.move(c.x + 48, c.y + 32, { steps: 6 })
    await expect(undoButton(page)).toBeDisabled()
    await page.evaluate(() => void window.dispatchEvent(new Event('blur')))
    await page.keyboard.up('Alt')
    // the release after the focus loss is the runner's own; the gesture is already over
    await page.evaluate(() => {
      const eat = (e: Event) => {
        e.stopImmediatePropagation()
        window.removeEventListener('pointerup', eat, true)
      }
      window.addEventListener('pointerup', eat, true)
    })
    await page.mouse.up()
    expect(await state(page)).toEqual(before)
    await expect(undoButton(page)).toBeEnabled()
    await page.keyboard.press('Control+z')
    expect((await state(page)).label).toBe('P')
  })
})
