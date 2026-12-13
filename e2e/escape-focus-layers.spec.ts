import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { openPanelDetails } from './support/panel'

// #881 — one Escape closes the top-most screen only, and focus lands on a control after each close
// or delete, with real keys:
// - PN2: below 900 px a confirm opened from an overlay panel (left: the step length; right: a unit
//   that is not exact) takes the first Escape itself; the next one closes the panel. The panel's
//   Escape handler takes only an Escape from its own DOM now (the confirm is portaled out of it).
// - SH4: in the Observation view the Share result panel takes the first Escape; the view the next.
//   A dialog above the panel still comes first (#413).
// - SH5: the URL field takes focus once the panel shows; closed by Escape or its Close button, focus
//   goes back to the Share control that is real (its own button, or ⋯ when collapsed); closed by a
//   click elsewhere, focus stays where the click put it.
// - CV6: deleting the last bend moves focus to the connection, still selected, and the next canvas
//   key acts on it.

type AnyLoop = { graph: { getState: () => any } }
const gs = (page: Page) => page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState())
const isFocused = (page: Page, selector: string) =>
  page.evaluate((s) => { const el = document.querySelector(s); return !!el && document.activeElement === el }, selector)
const focusInside = (page: Page, selector: string) =>
  page.evaluate((s) => !!document.querySelector(s)?.contains(document.activeElement), selector)

/** the Share flow writes the link to the clipboard; a stub keeps the copy step from throwing */
async function stubClipboard(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } })
  })
}

// ---------- PN2 ----------

/** sea (water, 2000 L) → RO → perm (as e2e/units.spec.ts): with `1 L/min` a step change moves the RO
 *  verdict; `7 L/d` is not exact in m³ per 1 h step, so a unit change asks to round */
function plant(feedFlow: string, feedUnit: string): string {
  const pool = (id: string, x: number, extra: Record<string, unknown> = {}) => ({
    id, type: 'pool', position: { x, y: 0 },
    data: { kind: 'pool', label: id, activation: 'passive', initial: 0, capacity: null, mode: 'pullAny', resourceType: 'water', ...extra },
  })
  return JSON.stringify({
    schema: 'loop-studio/graph/4', version: 1,
    nodes: [
      pool('sea', 0, { initial: 2000, unit: 'L' }),
      { id: 'ro', type: 'converter', position: { x: 256, y: 0 }, data: { kind: 'converter', label: 'RO', activation: 'automatic', mode: 'pullAll' } },
      pool('perm', 512),
    ],
    edges: [
      { id: 'feed', source: 'sea', target: 'ro', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: feedFlow, unit: feedUnit } },
      { id: 'out', source: 'ro', target: 'perm', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '0.06' } },
    ],
    kinds: [{ name: 'water', conserved: true, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }], rateUnits: [{ name: 'MLD', factor: '1000', per: 'd' }] }],
    time: { step: { value: 1, unit: 'h' } },
  })
}
const stepUnit = (page: Page) => page.locator('.mpanel--kinds .mp-row--time select')
const unitSelect = (page: Page) =>
  page.locator('.inspector .field').filter({ has: page.locator('.field__label', { hasText: /^Unit$/ }) }).locator('select')

async function openLeftStepSheet(page: Page) {
  await importGraph(page, plant('1', 'L/min'))
  const left = page.locator('#wb-panel-left')
  if (!(await left.isVisible())) await page.locator('#wb-toggle-left').click()
  await expect(left).toBeVisible()
  await page.locator('.wb-left [role="tab"]', { hasText: 'Inputs' }).click()
  await stepUnit(page).focus()
  await stepUnit(page).selectOption('min')
  const sheet = page.getByRole('dialog', { name: 'Change the step length?' })
  await expect(sheet).toBeVisible()
  return { left, sheet }
}

test.describe('#881 PN2 — a confirm opened from an overlay panel takes the first Escape', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
  })

  test('left panel at 860 px: the first Escape closes the step-length confirm alone, the next one the panel', async ({ page }) => {
    await page.setViewportSize({ width: 860, height: 800 })
    const { left, sheet } = await openLeftStepSheet(page)

    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(left).toBeVisible()
    await expect.poll(() => isFocused(page, '.mpanel--kinds .mp-row--time select')).toBe(true)
    expect((await gs(page)).time.step.unit).toBe('h') // Escape is the confirm's Cancel

    await page.keyboard.press('Escape')
    await expect(left).toBeHidden()
    await expect.poll(() => isFocused(page, '#wb-toggle-left')).toBe(true)
  })

  test('right panel at 860 px: the first Escape closes the rounding confirm alone, the next one the panel', async ({ page }) => {
    await page.setViewportSize({ width: 860, height: 800 })
    await importGraph(page, plant('7', 'L/d'))
    await page.evaluate(() => (window as unknown as { __loop: { graph: { setState: (s: object) => void } } }).__loop.graph.setState({ selectedEdgeId: 'feed', selectedNodeId: null }))
    const right = page.locator('#wb-panel-right')
    if (!(await right.isVisible())) await page.locator('#wb-toggle-right').click()
    await expect(right).toBeVisible()
    await unitSelect(page).focus()
    await unitSelect(page).selectOption('')
    const sheet = page.getByRole('dialog', { name: 'Round the value?' })
    await expect(sheet).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(right).toBeVisible()
    await expect.poll(() => focusInside(page, '#wb-panel-right')).toBe(true)
    const feed = (await gs(page)).edges.find((e: { id: string }) => e.id === 'feed').data
    expect(feed).toMatchObject({ flow: '7', unit: 'L/d' }) // nothing stored

    await page.keyboard.press('Escape')
    await expect(right).toBeHidden()
    await expect.poll(() => isFocused(page, '#wb-toggle-right')).toBe(true)
  })

  test('control — at 1280 px the panel is no overlay: Escape closes the confirm and the panel stays', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const { left, sheet } = await openLeftStepSheet(page)
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(left).toBeVisible()
    await expect.poll(() => isFocused(page, '.mpanel--kinds .mp-row--time select')).toBe(true)
  })
})

// ---------- SH4 / SH5 ----------

const shareBtn = (page: Page) => page.locator('.toolbar__actions button', { hasText: /^Share$/ })
const sharePanel = (page: Page) => page.locator('.share-pop')
const confirmDlg = (page: Page) => page.locator('.mcdlg--confirm')
/** the Observation view hides the tool row (as e2e/observe-view.spec.ts reads it) */
const observing = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('.wb-toolrow') as HTMLElement | null
    return !(el && !el.hidden && el.getBoundingClientRect().width > 0)
  })
async function enterObservation(page: Page) {
  await page.locator('.toolbar__actions .wb-viewmenu > .wb-mb').click()
  await page.locator('.wb-viewmenu__pop [data-view-row="observe"]').click()
  await expect.poll(() => observing(page)).toBe(true)
}
async function openSharePanel(page: Page) {
  await shareBtn(page).click()
  await confirmDlg(page).getByRole('button', { name: /create link/i }).click()
  await expect(sharePanel(page)).toBeVisible()
}
/** the URL field has focus and all of its text selected */
const urlFocusedAndSelected = (page: Page) =>
  page.evaluate(() => {
    const u = document.querySelector('.share-pop__url') as HTMLInputElement | null
    return !!u && document.activeElement === u && u.selectionStart === 0 && u.selectionEnd === u.value.length && u.value.length > 0
  })

test.describe('#881 SH4 / SH5 — the Share result panel: its own Escape, and focus in and out', () => {
  test.beforeEach(async ({ page }) => {
    await stubClipboard(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await resetAll(page)
  })

  test('SH4 in the Observation view: the first Escape closes the panel alone, the next one leaves the view', async ({ page }) => {
    await enterObservation(page)
    await openSharePanel(page)
    await page.keyboard.press('Escape')
    await expect(sharePanel(page)).toBeHidden()
    expect(await observing(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => observing(page)).toBe(false)
  })

  test('SH4 in the Observation view with a dialog over the panel: the dialog, then the panel, then the view', async ({ page }) => {
    await enterObservation(page)
    await openSharePanel(page)
    await page.getByRole('button', { name: 'File', exact: true }).focus()
    await page.keyboard.press('Enter')
    const item = page.getByRole('menuitem', { name: /^New$/ })
    await expect(item).toBeVisible()
    await item.focus()
    await page.keyboard.press('Enter')
    await expect(confirmDlg(page)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(confirmDlg(page)).toBeHidden()
    expect(await sharePanel(page).isVisible()).toBe(true)
    expect(await observing(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(sharePanel(page)).toBeHidden()
    expect(await observing(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => observing(page)).toBe(false)
  })

  test('SH5 the URL field takes focus with its text selected; Escape returns focus to Share', async ({ page }) => {
    await openSharePanel(page)
    await expect.poll(() => urlFocusedAndSelected(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(sharePanel(page)).toBeHidden()
    await expect.poll(() => shareBtn(page).evaluate((b) => b === document.activeElement)).toBe(true)
  })

  test('SH5 the Close button returns focus to Share', async ({ page }) => {
    await openSharePanel(page)
    await sharePanel(page).getByRole('button', { name: 'Close' }).click()
    await expect(sharePanel(page)).toBeHidden()
    await expect.poll(() => shareBtn(page).evaluate((b) => b === document.activeElement)).toBe(true)
  })

  test('SH5 a click elsewhere closes the panel and leaves focus where the click put it', async ({ page }) => {
    await openSharePanel(page)
    const tab = page.locator('.wb-left [role="tab"]', { hasText: 'Model' })
    await tab.click()
    await expect(sharePanel(page)).toBeHidden()
    await page.waitForTimeout(100) // past the frame a keyboard close would move focus in
    expect(await tab.evaluate((t) => t === document.activeElement)).toBe(true)
  })

  test('SH5 collapsed toolbar: Escape returns focus to ⋯', async ({ page }) => {
    // Share is the last group to collapse: inline at 300 px, in ⋯ at 260 px (as e2e/toolbar-responsive.spec.ts)
    await page.addStyleTag({ content: '.toolbar { max-width: 260px !important; }' })
    await page.waitForTimeout(150)
    await page.locator('.toolbar__overflow-btn').click()
    await page.locator('.toolbar__overflow-pop button', { hasText: /^Share$/ }).click()
    await confirmDlg(page).getByRole('button', { name: /create link/i }).click()
    await expect(sharePanel(page)).toBeVisible()
    await expect.poll(() => urlFocusedAndSelected(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(sharePanel(page)).toBeHidden()
    await expect.poll(() => isFocused(page, '.toolbar__overflow-btn')).toBe(true)
  })
})

// ---------- CV6 ----------

const cvNode = (id: string, type: string, x: number, y: number) => ({
  id, type, position: { x, y },
  data: type === 'source' ? { kind: 'source', label: id, activation: 'automatic', mode: 'pushAny' } : { kind: 'drain', label: id, activation: 'automatic', mode: 'pullAny' },
})
const bendDoc = (waypoints: { x: number; y: number }[]) =>
  JSON.stringify({
    schema: 'loop-studio/graph', version: 1,
    nodes: [cvNode('a', 'source', 0, 0), cvNode('b', 'drain', 480, 192)],
    edges: [{ id: 'e', type: 'loop', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1', route: 'orthogonal', waypoints } }],
  })
async function focusFirstBend(page: Page, waypoints: { x: number; y: number }[]) {
  await importGraph(page, bendDoc(waypoints))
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
}

test.describe('#881 CV6 — focus after a bend is deleted', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await resetAll(page)
  })

  test('the last bend: focus goes to the connection, still selected, and the next Delete removes it (Undo brings it back)', async ({ page }) => {
    await focusFirstBend(page, [{ x: 304, y: 96 }])
    await page.keyboard.press('Delete')
    await expect(page.locator('.route-bend')).toHaveCount(0)
    await expect.poll(() => isFocused(page, '.react-flow__edge[data-id="e"]')).toBe(true)
    let g = await gs(page)
    expect(g.selectedEdgeId).toBe('e')
    expect(g.edges.find((e: { id: string }) => e.id === 'e').data.waypoints ?? []).toHaveLength(0)

    // the next key is a canvas key again: Delete removes the selected connection, Undo restores it
    await page.keyboard.press('Delete')
    await expect.poll(async () => (await gs(page)).edges.length).toBe(0)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await gs(page)).edges.length).toBe(1)
    g = await gs(page)
    expect(g.edges[0].id).toBe('e')
  })

  test('control — with a bend left, focus goes to that bend as before', async ({ page }) => {
    await focusFirstBend(page, [{ x: 240, y: 96 }, { x: 368, y: 96 }])
    await page.keyboard.press('Delete')
    const left = page.locator('.route-bend[data-edge-id="e"][data-bend="0"]')
    await expect(page.locator('.route-bend')).toHaveCount(1)
    await expect.poll(() => left.evaluate((b) => b === document.activeElement)).toBe(true)
  })
})
