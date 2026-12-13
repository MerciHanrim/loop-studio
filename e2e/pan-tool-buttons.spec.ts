import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { toolButton } from './support/workbenchMenus'

// #886 (Lumi, 2026-12-13) — with the Pan tool, only a primary press (the left mouse button, a touch, a pen
// tip) can be a tap that selects. The middle button pans and never selects; the right button and any button
// above it are not the pan surface's: no pan, no tap, no pointer capture, and the browser keeps its context
// menu. Lumi's extra checks: a middle drag changes no selection when it ends; after a chord or a cancelled
// press the next left action works; a pinch's second finger (button 0, not primary) still reaches the pinch.
// Before #886 a right or middle click selected or cleared like a left one, and a right drag panned.

const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'a', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Source A', activation: 'automatic', mode: 'pushAny' } },
    { id: 'b', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'Pool B', resources: 0 } },
  ],
  edges: [{ id: 'e_ab', type: 'loop', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }],
})

type Vp = { x: number; y: number; zoom: number }
type Bridge = {
  __loop: {
    graph: { getState: () => { selectedNodeId: string | null; selectedEdgeId: string | null; past: unknown[] } }
    rf: { getViewport: () => Vp; setViewport: (v: Vp, o: object) => void }
  }
}
const selection = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return `${g.selectedNodeId ?? '-'}/${g.selectedEdgeId ?? '-'}`
  })
const viewport = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.rf.getViewport())
const takeCounters = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __captures: number; __menus: string[] }
    const r = { captures: w.__captures, menus: w.__menus.join(',') || 'none' }
    w.__captures = 0
    w.__menus = []
    return r
  })

/** Source A selected, then the Pan tool on; counts pointer captures and records the context-menu events */
async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, GRAPH)
  await expect(page.locator('.react-flow__node[data-id="b"]')).toBeVisible()
  await page.evaluate(() => (window as unknown as Bridge).__loop.rf.setViewport({ x: 200, y: 200, zoom: 1 }, { duration: 0 }))
  await page.locator('.react-flow__node[data-id="a"]').click()
  await expect.poll(() => selection(page)).toBe('a/-')
  await toolButton(page, 'pan').click()
  await expect(page.locator('.pan-surface')).toHaveClass(/pan-surface--active/)
  await page.evaluate(() => {
    const w = window as unknown as { __captures: number; __menus: string[] }
    w.__captures = 0
    w.__menus = []
    const orig = Element.prototype.setPointerCapture
    Element.prototype.setPointerCapture = function (this: Element, id: number) {
      w.__captures += 1
      return orig.call(this, id)
    }
    window.addEventListener('contextmenu', (e) => setTimeout(() => w.__menus.push(e.defaultPrevented ? 'prevented' : 'shown'), 0))
  })
}

const emptyPoint = async (page: Page) => {
  const b = (await page.locator('.pan-surface').boundingBox())!
  return { x: Math.round(b.x + b.width * 0.5), y: Math.round(b.y + b.height * 0.85) }
}
const nodeCentre = async (page: Page, id: string) => {
  const b = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }
}

async function drag(page: Page, button: 'left' | 'middle' | 'right') {
  const p = await emptyPoint(page)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down({ button })
  await page.mouse.move(p.x + 60, p.y - 40, { steps: 6 })
  await page.mouse.up({ button })
  await page.waitForTimeout(200)
}

test.describe('#886 — the Pan tool reads the mouse buttons as the Select tool does', () => {
  test('a right click on empty canvas or on a node changes nothing, takes no capture and keeps the context menu', async ({ page }) => {
    await load(page)
    for (const target of ['empty', 'node']) {
      const p = target === 'empty' ? await emptyPoint(page) : await nodeCentre(page, 'b')
      await takeCounters(page)
      await page.mouse.click(p.x, p.y, { button: 'right' })
      await page.waitForTimeout(200)
      expect(await selection(page), `right click on ${target}`).toBe('a/-')
      const c = await takeCounters(page)
      expect(c.captures, `right click on ${target}: no pointer capture`).toBe(0)
      expect(c.menus, `right click on ${target}: the browser's context menu is left alone`).toBe('shown')
    }
  })

  test('a middle click on empty canvas or on a node changes nothing', async ({ page }) => {
    await load(page)
    const e = await emptyPoint(page)
    await page.mouse.click(e.x, e.y, { button: 'middle' })
    await page.waitForTimeout(200)
    expect(await selection(page), 'middle click on empty').toBe('a/-')
    const n = await nodeCentre(page, 'b')
    await page.mouse.click(n.x, n.y, { button: 'middle' })
    await page.waitForTimeout(200)
    expect(await selection(page), 'middle click on a node').toBe('a/-')
  })

  test('a right drag does not pan; a middle drag pans and leaves the selection when it ends', async ({ page }) => {
    await load(page)
    const v0 = await viewport(page)
    await drag(page, 'right')
    expect(await viewport(page), 'right drag').toEqual(v0)
    expect(await selection(page)).toBe('a/-')
    await drag(page, 'middle')
    const v1 = await viewport(page)
    expect(v1.x - v0.x, 'middle drag pans').toBeCloseTo(60, 0)
    expect(v1.y - v0.y).toBeCloseTo(-40, 0)
    expect(await selection(page), 'the middle drag ended with no selection change').toBe('a/-')
  })

  test('a chord is never a tap, and the next left click and left drag work', async ({ page }) => {
    await load(page)
    const n = await nodeCentre(page, 'b')
    // left held, right joins and leaves, left lifts — no movement, but not a tap
    await page.mouse.move(n.x, n.y)
    await page.mouse.down({ button: 'left' })
    await page.mouse.down({ button: 'right' })
    await page.mouse.up({ button: 'right' })
    await page.mouse.up({ button: 'left' })
    await page.waitForTimeout(200)
    expect(await selection(page), 'left + right on a node').toBe('a/-')
    // middle held, left joins and leaves, middle lifts
    await page.mouse.down({ button: 'middle' })
    await page.mouse.down({ button: 'left' })
    await page.mouse.up({ button: 'left' })
    await page.mouse.up({ button: 'middle' })
    await page.waitForTimeout(200)
    expect(await selection(page), 'middle + left on a node').toBe('a/-')
    // the next left click selects, the next left drag pans
    await page.mouse.click(n.x, n.y)
    await expect.poll(() => selection(page), 'the next left click selects').toBe('b/-')
    const v0 = await viewport(page)
    await drag(page, 'left')
    expect((await viewport(page)).x - v0.x, 'the next left drag pans').toBeCloseTo(60, 0)
  })

  test('after a cancelled middle press and a cancelled touch, the next left click works', async ({ page }) => {
    await load(page)
    const e = await emptyPoint(page)
    await page.evaluate(({ x, y }) => {
      const el = document.querySelector('.pan-surface') as HTMLElement
      const ev = (t: string, o: PointerEventInit) => new PointerEvent(t, { clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, ...o })
      el.dispatchEvent(ev('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 1, buttons: 4 }))
      el.dispatchEvent(ev('pointercancel', { pointerId: 1, pointerType: 'mouse', button: 1 }))
      el.dispatchEvent(ev('pointerdown', { pointerId: 21, pointerType: 'touch', button: 0, buttons: 1 }))
      el.dispatchEvent(ev('pointercancel', { pointerId: 21, pointerType: 'touch', button: 0 }))
    }, e)
    expect(await selection(page)).toBe('a/-')
    const n = await nodeCentre(page, 'b')
    await page.mouse.click(n.x, n.y)
    await expect.poll(() => selection(page), 'the next left click selects').toBe('b/-')
  })

  test("a pinch's second finger (button 0, not primary) still drives the pinch", async ({ page }) => {
    await load(page)
    const e = await emptyPoint(page)
    const z0 = (await viewport(page)).zoom
    await page.evaluate(({ x, y }) => {
      const el = document.querySelector('.pan-surface') as HTMLElement
      const ev = (t: string, id: number, primary: boolean, px: number) =>
        new PointerEvent(t, { pointerId: id, pointerType: 'touch', isPrimary: primary, button: t === 'pointermove' ? -1 : 0, buttons: t === 'pointerup' ? 0 : 1, clientX: px, clientY: y, bubbles: true, cancelable: true })
      el.dispatchEvent(ev('pointerdown', 31, true, x - 40))
      el.dispatchEvent(ev('pointerdown', 32, false, x + 40))
      for (let i = 1; i <= 6; i++) {
        el.dispatchEvent(ev('pointermove', 31, true, x - 40 - i * 10))
        el.dispatchEvent(ev('pointermove', 32, false, x + 40 + i * 10))
      }
      el.dispatchEvent(ev('pointerup', 32, false, x + 100))
      el.dispatchEvent(ev('pointerup', 31, true, x - 100))
    }, e)
    expect((await viewport(page)).zoom, 'the pinch zoomed in').toBeGreaterThan(z0 * 1.5)
    expect(await selection(page), 'a pinch is never a tap').toBe('a/-')
  })

  test('controls: a left click on empty canvas clears, on a node selects, and a left drag pans with no selection change', async ({ page }) => {
    await load(page)
    const v0 = await viewport(page)
    await drag(page, 'left')
    expect((await viewport(page)).x - v0.x).toBeCloseTo(60, 0)
    expect(await selection(page)).toBe('a/-')
    const n = await nodeCentre(page, 'b')
    await page.mouse.click(n.x, n.y)
    await expect.poll(() => selection(page)).toBe('b/-')
    const e = await emptyPoint(page)
    await takeCounters(page)
    await page.mouse.click(e.x, e.y)
    await expect.poll(() => selection(page)).toBe('-/-')
    expect((await takeCounters(page)).captures, 'a left press is captured').toBeGreaterThan(0)
  })
})
