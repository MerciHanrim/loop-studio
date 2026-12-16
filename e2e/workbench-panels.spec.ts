import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, routesSettled, test } from './support/loop'
import { TEMPLATE_LOCALES } from './support/templateFrames'
import { pickLocale } from './support/workbenchMenus'

// docs/workbench.md §WB1a — the side panels at the window's width (Lumi,
// 2026-10-20), checked by operating them:
//   ≥ 1280 px    the list and the properties both open; each folds
//   900–1279 px  the list folded, the properties open
//   below 900 px both folded; each opens as an overlay, one at a time
// A selection never opens a panel (an open properties panel shows the new
// selection), and a fold or an open never moves or zooms the canvas.

const G = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Supply', activation: 'automatic', mode: 'pushAny' } },
    { id: 'pool', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Stock', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    { id: 'out', type: 'drain', position: { x: 400, y: 0 }, data: { kind: 'drain', label: 'Sales', activation: 'automatic', mode: 'pullAny' } },
  ],
  edges: [
    { id: 'e1', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } },
    { id: 'e2', source: 'pool', target: 'out', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } },
  ],
})

const left = (page: Page) => page.locator('#wb-panel-left')
const right = (page: Page) => page.locator('#wb-panel-right')
const toggle = (page: Page, side: 'left' | 'right') => page.locator(`[data-panel-toggle="${side}"]`)
const viewport = (page: Page) => page.evaluate(() => (window as any).__loop.rf.getViewport() as { x: number; y: number; zoom: number })
const positions = (page: Page) => page.evaluate(() => (window as any).__loop.graph.getState().nodes.map((n: any) => [n.id, n.position.x, n.position.y]))
const state = (page: Page) =>
  page.evaluate(() => {
    const at = (id: string) => {
      const el = document.getElementById(id) as HTMLElement
      return el.hidden ? 'folded' : el.classList.contains('is-overlay') ? 'overlay' : 'open'
    }
    return { left: at('wb-panel-left'), right: at('wb-panel-right') }
  })

async function load(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await openApp(page)
  await resetAll(page)
  await importGraph(page, G)
  await routesSettled(page)
  await page.evaluate(() => (window as any).__loop.rf.setViewport({ x: 40, y: 120, zoom: 1 }, { duration: 0 }))
}
const clickNode = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`).click()

test.describe('the side panels by width (§WB1a)', () => {
  test('1280: both open; each folds and opens again, and the canvas does not move or zoom', async ({ page }) => {
    await load(page, 1280)
    expect(await state(page)).toEqual({ left: 'open', right: 'open' })
    await expect(toggle(page, 'left')).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle(page, 'left')).toHaveAttribute('aria-controls', 'wb-panel-left')
    const vp = await viewport(page)
    const pos = await positions(page)
    const paneW = () => page.evaluate(() => Math.round(document.querySelector('.react-flow')!.getBoundingClientRect().width))
    const w0 = await paneW()
    await toggle(page, 'left').click()
    expect(await state(page)).toEqual({ left: 'folded', right: 'open' })
    expect(await paneW(), 'the canvas takes the list\'s room').toBe(w0 + 272)
    await toggle(page, 'right').click()
    expect(await state(page)).toEqual({ left: 'folded', right: 'folded' })
    expect(await viewport(page), 'no fit, no zoom').toEqual(vp)
    await toggle(page, 'left').click()
    await toggle(page, 'right').click()
    expect(await state(page)).toEqual({ left: 'open', right: 'open' })
    expect(await viewport(page)).toEqual(vp)
    expect(await positions(page), 'no node moved').toEqual(pos)
  })

  test('1024: the list folded, the properties open; a selection does not open the list', async ({ page }) => {
    await load(page, 1024)
    expect(await state(page)).toEqual({ left: 'folded', right: 'open' })
    await clickNode(page, 'pool')
    await expect(right(page).locator('.wb-panel__name')).toHaveText('Stock')
    expect(await state(page)).toEqual({ left: 'folded', right: 'open' })
    // opened, the list is in the layout (not over the canvas)
    await toggle(page, 'left').click()
    expect(await state(page)).toEqual({ left: 'open', right: 'open' })
    await expect(left(page).locator('.wb-row[data-node="pool"]')).toBeVisible()
  })

  test('800: both folded; a selection opens nothing; opened, the properties are an overlay that follows the selection; one overlay at a time; Escape returns to the button', async ({ page }) => {
    await load(page, 800)
    expect(await state(page)).toEqual({ left: 'folded', right: 'folded' })
    const vp = await viewport(page)
    const pos = await positions(page)
    const paneW0 = await page.evaluate(() => Math.round(document.querySelector('.react-flow')!.getBoundingClientRect().width))
    expect(paneW0, 'the canvas has the window').toBe(800)

    await clickNode(page, 'pool')
    expect(await state(page), 'a selection never opens a panel').toEqual({ left: 'folded', right: 'folded' })

    await toggle(page, 'right').click()
    expect(await state(page)).toEqual({ left: 'folded', right: 'overlay' })
    await expect(right(page).locator('.wb-panel__name')).toHaveText('Stock')
    // the focus went into it
    expect(await right(page).evaluate((el) => el.contains(document.activeElement))).toBe(true)
    // over the canvas: the canvas keeps its width and its view
    expect(await page.evaluate(() => Math.round(document.querySelector('.react-flow')!.getBoundingClientRect().width))).toBe(paneW0)
    // the selection changes on the canvas: the open panel shows it
    await clickNode(page, 'src')
    await expect(right(page).locator('.wb-panel__name')).toHaveText('Supply')
    expect(await state(page)).toEqual({ left: 'folded', right: 'overlay' })

    // one overlay at a time
    await toggle(page, 'left').click()
    expect(await state(page)).toEqual({ left: 'overlay', right: 'folded' })
    // the focus goes into it a frame after the click (`focusInto`); an Escape
    // pressed before that lands on the toggle, outside the overlay (2026-10-20:
    // it did, and the overlay stayed open)
    await expect.poll(() => left(page).evaluate((el) => el.contains(document.activeElement))).toBe(true)
    // Escape closes it and gives the focus back to its button
    await page.keyboard.press('Escape')
    expect(await state(page)).toEqual({ left: 'folded', right: 'folded' })
    await expect(toggle(page, 'left')).toBeFocused()

    expect(await viewport(page), 'no fit, no zoom').toEqual(vp)
    expect(await positions(page), 'no node moved').toEqual(pos)
  })

  test('a choice is kept for its width band; another band shows its own defaults', async ({ page }) => {
    await load(page, 1280)
    await toggle(page, 'right').click()
    expect(await state(page)).toEqual({ left: 'open', right: 'folded' })
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(() => state(page)).toEqual({ left: 'folded', right: 'open' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => state(page), 'back in its band, the choice holds').toEqual({ left: 'open', right: 'folded' })
  })
})

// A panel's own fold, inside the open panel (Lumi, 2026-12-16): Lumi looked at the
// app and did not see that the status bar's List / Properties toggles fold the
// panels. The fold sits next to what it folds; folding puts the focus on the
// status-bar toggle, the way back. Same band rules as the toggles.
const fold = (page: Page, side: 'left' | 'right') => page.locator(`[data-panel-fold="${side}"]`)
const sideState = async (page: Page, side: 'left' | 'right') => (await state(page))[side]
/** which fold, if any, is the topmost element at the centre of its own box */
const foldOnTop = (page: Page, side: 'left' | 'right') =>
  fold(page, side).evaluate((el) => {
    const b = el.getBoundingClientRect()
    return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('[data-panel-fold]') === el
  })

test.describe("a panel's own fold (the panel's own button)", () => {
  test('1280: each panel folds from its own button, the focus goes to its status-bar toggle, Enter opens it again; the canvas does not move or zoom', async ({ page }) => {
    await load(page, 1280)
    await expect(fold(page, 'left')).toHaveAccessibleName('Hide the model list')
    await expect(fold(page, 'left')).toHaveAttribute('title', 'Hide the model list')
    await expect(fold(page, 'right')).toHaveAccessibleName('Hide the properties')
    await expect(fold(page, 'right')).toHaveAttribute('title', 'Hide the properties')
    // the list's fold is at the end of its tab row, beside the tablist and not in it
    expect(await page.locator('[role="tablist"] [data-panel-fold]').count(), 'a tablist holds only tabs').toBe(0)
    const tabs = (await left(page).locator('.wb-tabs').boundingBox())!
    const lf = (await fold(page, 'left').boundingBox())!
    expect(Math.round(lf.y), 'on the tab row').toBe(Math.round(tabs.y))
    expect(lf.x, 'after the tabs').toBeGreaterThanOrEqual(tabs.x + tabs.width - 0.5)
    // at the row's end: the panel's inner edge, inside its 1 px inline-end border
    const inner = await left(page).evaluate((el) => {
      const b = el.getBoundingClientRect()
      return Math.round(b.left + el.clientLeft + el.clientWidth)
    })
    expect(Math.round(lf.x + lf.width), "at the row's end").toBe(inner)

    const vp = await viewport(page)
    const pos = await positions(page)
    for (const side of ['right', 'left'] as const) {
      await fold(page, side).click()
      await expect.poll(() => sideState(page, side)).toBe('folded')
      await expect(toggle(page, side), 'the focus goes to the way back').toBeFocused()
      await expect(toggle(page, side)).toHaveAttribute('aria-expanded', 'false')
      await page.keyboard.press('Enter')
      await expect.poll(() => sideState(page, side)).toBe('open')
      await expect(fold(page, side)).toBeVisible()
    }
    expect(await viewport(page), 'no fit, no zoom').toEqual(vp)
    expect(await positions(page), 'no node moved').toEqual(pos)
  })

  test("1280: the properties' fold is on top at the canvas side, with and without a selection, away from Delete", async ({ page }) => {
    await load(page, 1280)
    const atCanvasSide = async (what: string) => {
      expect(await foldOnTop(page, 'right'), what).toBe(true)
      const f = (await fold(page, 'right').boundingBox())!
      const p = (await right(page).boundingBox())!
      expect(Math.round(f.x), `${what}: at the panel's canvas side`).toBe(Math.round(p.x))
      expect(Math.round(f.y), `${what}: at the panel's top`).toBe(Math.round(p.y))
      return f
    }
    await atCanvasSide('nothing selected')
    await clickNode(page, 'pool')
    await expect(right(page).locator('.wb-panel__name')).toHaveText('Stock')
    const f = await atCanvasSide('a node selected')
    const del = (await right(page).locator('.inspector__head').getByRole('button', { name: 'Delete', exact: true }).boundingBox())!
    expect(del.y, 'Delete is below the fold\'s row').toBeGreaterThanOrEqual(f.y + f.height)
    expect(del.x - (f.x + f.width), 'and at the far side of the panel').toBeGreaterThanOrEqual(150)
    // folding with a selection keeps the selection
    await fold(page, 'right').click()
    await expect.poll(() => sideState(page, 'right')).toBe('folded')
    expect(await page.evaluate(() => (window as any).__loop.graph.getState().selectedNodeId)).toBe('pool')
  })

  test('800: the overlay closes from its own button and the focus goes back to its toggle, for each side', async ({ page }) => {
    await load(page, 800)
    for (const side of ['right', 'left'] as const) {
      await toggle(page, side).click()
      await expect.poll(() => sideState(page, side)).toBe('overlay')
      await expect.poll(() => (side === 'left' ? left(page) : right(page)).evaluate((el) => el.contains(document.activeElement))).toBe(true)
      expect(await foldOnTop(page, side), 'the close is visible over the canvas').toBe(true)
      await fold(page, side).click()
      expect(await state(page)).toEqual({ left: 'folded', right: 'folded' })
      await expect(toggle(page, side)).toBeFocused()
      // the keyboard opens it again from there; the focus goes in a frame later
      // (`focusInto`), and only then does Escape belong to the overlay
      await page.keyboard.press('Enter')
      await expect.poll(() => sideState(page, side)).toBe('overlay')
      await expect.poll(() => (side === 'left' ? left(page) : right(page)).evaluate((el) => el.contains(document.activeElement))).toBe(true)
      await page.keyboard.press('Escape')
      expect(await state(page)).toEqual({ left: 'folded', right: 'folded' })
    }
  })

  test('a fold made from the panel is kept for its band, like the toggle\'s', async ({ page }) => {
    await load(page, 1280)
    await fold(page, 'left').click()
    expect(await state(page)).toEqual({ left: 'folded', right: 'open' })
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(() => state(page)).toEqual({ left: 'folded', right: 'open' })
    await fold(page, 'right').click()
    await expect.poll(() => state(page)).toEqual({ left: 'folded', right: 'folded' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => state(page), 'back at 1280, the list stays folded and the properties are open').toEqual({ left: 'folded', right: 'open' })
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(() => state(page), 'back at 1024, the properties stay folded').toEqual({ left: 'folded', right: 'folded' })
  })
})

// §WB1a — both states of a status-bar toggle read as a button (Lumi,
// 2026-12-16, after Hanrim could not find how to reopen a folded panel).
// Folded: a control's edge in --line-control and the open icon; open: the
// pressed tint, no edge, and the fold icon. The icon sits on the panel's side
// of the word; the word stays, the name and tooltip say what a press does.
const look = (page: Page, side: 'left' | 'right') =>
  toggle(page, side).evaluate((b) => {
    const cs = getComputedStyle(b)
    const probe = document.createElement('span')
    probe.style.color = 'var(--line-control)'
    b.parentElement!.appendChild(probe)
    const lineControl = getComputedStyle(probe).color
    probe.remove()
    const r = b.getBoundingClientRect()
    const icon = b.querySelector('svg[data-icon]') as SVGElement | null
    const word = b.querySelector('.wb-zb__word') as HTMLElement
    const ir = icon?.getBoundingClientRect()
    const wr = word.getBoundingClientRect()
    return {
      expanded: b.getAttribute('aria-expanded'),
      edge: cs.borderTopWidth === '1px' && cs.borderTopStyle === 'solid' && cs.borderTopColor === lineControl,
      noEdge: cs.borderTopWidth === '0px',
      icon: icon?.dataset.icon ?? null,
      iconSide: ir ? (ir.right <= wr.left ? 'before' : ir.left >= wr.right ? 'after' : 'overlap') : null,
      word: word.textContent,
      label: b.getAttribute('aria-label'),
      title: b.getAttribute('title'),
      w: Math.round(r.width * 10) / 10,
      h: Math.round(r.height * 10) / 10,
    }
  })

test.describe("a status-bar toggle reads as a button in both states (§WB1a)", () => {
  test('1024: the folded list shows an edge and the open icon, the open properties the tint and the fold icon; a press swaps them, the size stays', async ({ page }) => {
    await load(page, 1024)
    const l0 = await look(page, 'left')
    const r0 = await look(page, 'right')
    expect(l0).toMatchObject({ expanded: 'false', edge: true, icon: 'open-start', iconSide: 'before', word: 'List', label: 'Show the model list', title: 'Show the model list' })
    expect(r0).toMatchObject({ expanded: 'true', noEdge: true, icon: 'fold-end', iconSide: 'after', word: 'Properties', label: 'Hide the properties', title: 'Hide the properties' })
    await expect(page.getByRole('button', { name: 'Show the model list', exact: true })).toHaveCount(1)
    await toggle(page, 'left').click()
    await toggle(page, 'right').click()
    await expect(toggle(page, 'left')).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle(page, 'right')).toHaveAttribute('aria-expanded', 'false')
    // off the button: hovered, the edge darkens to --line-control-hover
    await page.mouse.move(450, 300)
    const l1 = await look(page, 'left')
    const r1 = await look(page, 'right')
    expect(l1).toMatchObject({ noEdge: true, icon: 'fold-start', iconSide: 'before', label: 'Hide the model list', title: 'Hide the model list' })
    expect(r1).toMatchObject({ edge: true, icon: 'open-end', iconSide: 'after', label: 'Show the properties', title: 'Show the properties' })
    expect([l1.w, l1.h, r1.w, r1.h], 'each toggle keeps its size in both states').toEqual([l0.w, l0.h, r0.w, r0.h])
  })

  test('900, every language: the status bar fits, a toggle at each end, the icon on the panel side; Arabic keeps the left-to-right layout', async ({ page }) => {
    await load(page, 900)
    for (const locale of TEMPLATE_LOCALES) {
      if (locale !== 'en') await pickLocale(page, locale)
      const bar = await page.locator('.wb-status').evaluate((s) => {
        const b = s.getBoundingClientRect()
        const l = document.getElementById('wb-toggle-left')!.getBoundingClientRect()
        const r = document.getElementById('wb-toggle-right')!.getBoundingClientRect()
        const counts = s.querySelector('.wb-status__counts')!.getBoundingClientRect()
        const end = s.querySelector('.wb-status__end')!.getBoundingClientRect()
        return {
          fits: s.scrollWidth <= s.clientWidth,
          leftAtStart: l.left - b.left < 16,
          rightAtEnd: b.right - r.right < 16,
          countsClear: counts.right <= end.left,
        }
      })
      expect(bar, `${locale}: the status bar at 900 px`).toEqual({ fits: true, leftAtStart: true, rightAtEnd: true, countsClear: true })
      const l = await look(page, 'left')
      const r = await look(page, 'right')
      expect([l.expanded, l.edge, l.icon, l.iconSide, l.label === l.title, l.label !== l.word], `${locale}: the folded list's toggle`).toEqual(['false', true, 'open-start', 'before', true, true])
      expect([r.expanded, r.noEdge, r.icon, r.iconSide, r.label === r.title, r.label !== r.word], `${locale}: the open properties' toggle`).toEqual(['true', true, 'fold-end', 'after', true, true])
      // WCAG 2.5.3: the name holds the visible word, in both states (Lumi,
      // 2026-12-16: Arabic's list toggle had lost it, so its name now starts
      // with the word)
      const holds = (x: { label: string | null; word: string | null }) => x.label!.toLocaleLowerCase().includes(x.word!.toLocaleLowerCase())
      expect([holds(l), holds(r)], `${locale}: the visible word in the name, list folded and properties open`).toEqual([true, true])
      await toggle(page, 'left').click()
      await toggle(page, 'right').click()
      await expect(toggle(page, 'left')).toHaveAttribute('aria-expanded', 'true')
      await expect(toggle(page, 'right')).toHaveAttribute('aria-expanded', 'false')
      const [l2, r2] = [await look(page, 'left'), await look(page, 'right')]
      expect([holds(l2), holds(r2), l2.label !== l.label, r2.label !== r.label], `${locale}: the visible word in the name, list open and properties folded`).toEqual([true, true, true, true])
      if (locale === 'ar') expect([l.label!.startsWith(l.word!), l2.label!.startsWith(l2.word!)], 'ar: the list toggle\'s name starts with its word').toEqual([true, true])
      await toggle(page, 'left').click()
      await toggle(page, 'right').click()
      await expect(toggle(page, 'left')).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle(page, 'right')).toHaveAttribute('aria-expanded', 'true')
    }
  })
})
