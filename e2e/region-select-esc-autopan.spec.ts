import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { toolButton } from './support/workbenchMenus'

// #865 (Lumi, 2026-12-12, D1–D3) — Escape during a Region box held near the canvas edge. React Flow pans the canvas
// on its own while a box is held near an edge, and that loop stops only in the pane's own `pointerup` /
// `pointercancel` handlers. Escape turned the tool off first, so neither reached that cleanup and the canvas kept
// panning after the release until a later box ended normally (measured on main fae5ad6c: x -27 at Escape, -1096
// 90 frames after the release). Escape now restores the selection, ends React Flow's side with a `pointercancel` for
// the box's pointer, then turns the tool off. The held button starts nothing until it is released.
// Real mouse input throughout; frames are counted with requestAnimationFrame.

const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'A', activation: 'passive', initial: 0, mode: 'pullAny' } },
    { id: 'b', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'B', activation: 'passive', initial: 0, mode: 'pullAny' } },
    { id: 'c', type: 'pool', position: { x: 160, y: 220 }, data: { kind: 'pool', label: 'C', activation: 'passive', initial: 0, mode: 'pullAny' } },
  ],
  edges: [],
})

type Bridge = { __loop: { rf: { getViewport(): { x: number; y: number; zoom: number } }; graph: { getState(): any } } }
type Box = { x: number; y: number; width: number; height: number }

const viewport = (page: Page) =>
  page.evaluate(() => {
    const v = (window as unknown as Bridge).__loop.rf.getViewport()
    return `${v.x.toFixed(2)},${v.y.toFixed(2)},${v.zoom.toFixed(4)}`
  })
const frames = (page: Page, n: number) =>
  page.evaluate(
    (count) =>
      new Promise<void>((res) => {
        let i = 0
        const tick = () => (++i >= count ? res() : requestAnimationFrame(tick))
        requestAnimationFrame(tick)
      }),
    n,
  )
const selected = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return { nodes: g.nodes.filter((n: any) => n.selected).map((n: any) => n.id).sort(), past: g.past.length }
  })
const rect = (page: Page) => page.locator('.react-flow__selection')

async function load(page: Page): Promise<Box> {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, GRAPH)
  return (await page.locator('.react-flow__pane').boundingBox())!
}

/** select A with a click, arm Region, press on the empty pane's lower left and hold 10 px inside the right edge */
async function holdBoxAtRightEdge(page: Page, pane: Box) {
  await page.locator('.react-flow__node[data-id="a"]').click()
  await expect.poll(() => selected(page).then((s) => s.nodes)).toEqual(['a'])
  await toolButton(page, 'region').click()
  await expect(toolButton(page, 'region')).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.move(pane.x + 40, pane.y + pane.height - 40)
  await page.mouse.down()
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2, { steps: 5 })
  await page.mouse.move(pane.x + pane.width - 10, pane.y + pane.height / 2, { steps: 10 })
  await frames(page, 5)
}

test.describe('#865 Escape during a Region box near the canvas edge', () => {
  test('Escape stops the auto-pan, puts the selection back, and the held button does nothing until released', async ({ page }) => {
    const pane = await load(page)
    const start = await viewport(page)
    await holdBoxAtRightEdge(page, pane)
    // the precondition: the box is live and React Flow is panning the canvas toward the edge
    await expect(rect(page)).toHaveCount(1)
    expect(await viewport(page)).not.toBe(start)
    expect((await selected(page)).nodes).not.toEqual(['a'])

    await page.keyboard.press('Escape')
    const atEsc = await viewport(page)
    await expect(rect(page)).toHaveCount(0)
    await expect(toolButton(page, 'region')).toHaveAttribute('aria-pressed', 'false')
    expect(await selected(page)).toEqual({ nodes: ['a'], past: 0 })

    // still held, at the edge and then nearer to it: no pan
    await frames(page, 30)
    expect(await viewport(page)).toBe(atEsc)
    await page.mouse.move(pane.x + pane.width - 4, pane.y + pane.height / 2, { steps: 3 })
    await frames(page, 30)
    expect(await viewport(page)).toBe(atEsc)
    // still held, dragged back across the pane: no new box, no pan, no selection change
    await page.mouse.move(pane.x + pane.width / 3, pane.y + pane.height / 3, { steps: 8 })
    await frames(page, 10)
    await expect(rect(page)).toHaveCount(0)
    expect(await viewport(page)).toBe(atEsc)
    expect(await selected(page)).toEqual({ nodes: ['a'], past: 0 })

    // the release commits nothing, and nothing pans afterwards
    await page.mouse.up()
    await frames(page, 30)
    expect(await viewport(page)).toBe(atEsc)
    await frames(page, 60)
    expect(await viewport(page)).toBe(atEsc)
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2, { steps: 5 })
    await frames(page, 30)
    expect(await viewport(page)).toBe(atEsc)
    expect(await selected(page)).toEqual({ nodes: ['a'], past: 0 })
    await expect(toolButton(page, 'region')).toHaveAttribute('aria-pressed', 'false')
  })

  test('after Escape, a new Region box selects and ends normally, and a pan drag still pans', async ({ page }) => {
    const pane = await load(page)
    await holdBoxAtRightEdge(page, pane)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await frames(page, 5)

    // a new box around B only, away from every edge
    const b = (await page.locator('.react-flow__node[data-id="b"]').boundingBox())!
    await toolButton(page, 'region').click()
    await expect(toolButton(page, 'region')).toHaveAttribute('aria-pressed', 'true')
    await page.mouse.move(b.x - 20, b.y - 20)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
    await page.mouse.move(b.x + b.width + 20, b.y + b.height + 20, { steps: 4 })
    await expect(rect(page)).toHaveCount(1)
    await page.mouse.up()
    await expect(rect(page)).toHaveCount(0)
    await expect(toolButton(page, 'region')).toHaveAttribute('aria-pressed', 'false')
    expect((await selected(page)).nodes).toEqual(['b'])
    const after = await viewport(page)
    await frames(page, 30)
    expect(await viewport(page)).toBe(after)

    // a plain pan drag on the empty pane moves the view and then stays put
    await page.mouse.move(pane.x + 40, pane.y + 40)
    await page.mouse.down()
    await page.mouse.move(pane.x + 100, pane.y + 70, { steps: 5 })
    await page.mouse.up()
    const panned = await viewport(page)
    expect(panned).not.toBe(after)
    await frames(page, 30)
    expect(await viewport(page)).toBe(panned)
  })

  test('the same box released without Escape stops where it is released (unchanged)', async ({ page }) => {
    const pane = await load(page)
    await holdBoxAtRightEdge(page, pane)
    await page.mouse.up()
    const released = await viewport(page)
    await expect(toolButton(page, 'region')).toHaveAttribute('aria-pressed', 'false')
    await frames(page, 30)
    expect(await viewport(page)).toBe(released)
    await frames(page, 60)
    expect(await viewport(page)).toBe(released)
  })
})
