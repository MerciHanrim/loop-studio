import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// #625 item 5 — what the Register expression field's status region says while a reference insert is
// armed (docs/register-expression-authoring.md §RXA8), read as OBSERVED TEXT STATES in order: a
// MutationObserver on the page samples the region's text in its callback and records a state when it
// changes (the region added, removed, or a new text), not speech. Four paths the existing §RXA8 tests
// do not order: the same blocked reason twice, a language switch while armed, presses in a row, and
// another Register while armed.

const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'wallet', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Wallet', activation: 'passive', initial: 3, capacity: null, mode: 'pullAny' } },
    { id: 'src', type: 'source', position: { x: 0, y: 600 }, data: { kind: 'source', label: 'Income', activation: 'automatic', mode: 'pushAny' } },
    // a Register that references `net` — so `net` may not reference it (cycle)
    { id: 'dep_reg', type: 'register', position: { x: 360, y: 200 }, data: { kind: 'register', label: 'Doubled', expr: '@net + 1', format: 'integer' } },
    { id: 'net', type: 'register', position: { x: 360, y: 0 }, data: { kind: 'register', label: 'Net worth', expr: '0', format: 'integer' } },
  ],
  edges: [],
})

const ARMED_EN = 'Reference insert armed. Click a node on the canvas, or press Escape to cancel.'
const ARMED_DE = 'Einfügen einer Referenz vorbereitet. Auf einen Knoten auf der Arbeitsfläche klicken oder mit Esc abbrechen.'
const CANCELLED_EN = 'Reference insert cancelled.'
const SELF_EN = 'cannot reference itself'

const expr = (page: Page) => page.locator('.regexpr input[role="combobox"]')
const pickBtn = (page: Page) => page.locator('.regexpr__pick')
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
const armedFor = (page: Page) =>
  page.evaluate(() => (window as any).__loop.ui.getState().refInsert?.editingId ?? null)
const select = (page: Page, id: string) =>
  page.evaluate((n) => (window as any).__loop.graph.getState().setSelection(n, null), id)
const setLocale = (page: Page, code: string) =>
  page.evaluate((c) => (window as any).__loop.i18n.getState().setLocale(c), code)
const frames = (page: Page, n: number) =>
  page.evaluate(async (k) => {
    for (let i = 0; i < k; i++) await new Promise((r) => requestAnimationFrame(r))
  }, n)

/** start recording the region's states from now: `added:<text>`, `removed`, or the new text */
const watch = (page: Page) =>
  page.evaluate(() => {
    const SEL = '.regexpr .sr-only[role="status"]'
    const w = window as unknown as { __srStates: string[] }
    w.__srStates = []
    let last: string | null = document.querySelector(SEL)?.textContent ?? null
    new MutationObserver(() => {
      const el = document.querySelector(SEL)
      const now = el ? (el.textContent ?? '') : null
      if (now === last) return
      w.__srStates.push(last === null ? `added:${now}` : now === null ? 'removed' : now)
      last = now
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
const states = (page: Page) => page.evaluate(() => [...(window as unknown as { __srStates: string[] }).__srStates])

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, GRAPH)
  await select(page, 'net')
  await expect(expr(page)).toBeVisible()
})

test.describe('the Register expression field: what its status region says, in order (#625 item 5)', () => {
  test('the same blocked reason twice: the second adds no state', async ({ page }) => {
    await pickBtn(page).click()
    await expect.poll(() => armedFor(page)).toBe('net')
    await watch(page)
    await node(page, 'net').click() // itself: blocked
    await expect.poll(() => states(page)).toEqual([SELF_EN])
    // the second click is a blocked pick of its own: the store holds a new reason for it
    await page.evaluate(() => {
      ;(window as any).__hintBefore = (window as any).__loop.ui.getState().refInsert.hint
    })
    await node(page, 'net').click()
    await expect
      .poll(() => page.evaluate(() => (window as any).__loop.ui.getState().refInsert?.hint !== (window as any).__hintBefore))
      .toBe(true)
    expect(await armedFor(page)).toBe('net')
    await frames(page, 30)
    expect(await states(page)).toEqual([SELF_EN])
  })

  test('armed, then a language switch: armed is said again, in the new language, once', async ({ page }) => {
    await watch(page)
    await pickBtn(page).click()
    await expect.poll(() => states(page)).toEqual([ARMED_EN])
    await setLocale(page, 'de')
    await expect(pickBtn(page)).toHaveText('Referenz wird ausgewählt') // the switch is taken
    await expect.poll(() => states(page)).toEqual([ARMED_EN, ARMED_DE])
    await frames(page, 30)
    expect(await states(page)).toEqual([ARMED_EN, ARMED_DE])
    expect(await armedFor(page)).toBe('net')
    await setLocale(page, 'en')
  })

  test('four presses in a row while armed: cancelled and armed alternate, one state each', async ({ page }) => {
    await pickBtn(page).click()
    await expect.poll(() => armedFor(page)).toBe('net')
    await watch(page)
    for (let i = 0; i < 4; i++) await pickBtn(page).click() // off, on, off, on
    await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => states(page)).toEqual([CANCELLED_EN, ARMED_EN, CANCELLED_EN, ARMED_EN])
    await frames(page, 30)
    expect(await states(page)).toEqual([CANCELLED_EN, ARMED_EN, CANCELLED_EN, ARMED_EN])
  })

  test('another Register while armed: cancelled, once', async ({ page }) => {
    await pickBtn(page).click()
    await expect.poll(() => armedFor(page)).toBe('net')
    await watch(page)
    await select(page, 'dep_reg')
    await expect(expr(page)).toHaveValue('@net + 1') // the field is the other Register's now
    expect(await armedFor(page)).toBeNull()
    await expect.poll(() => states(page)).toEqual([CANCELLED_EN])
    await frames(page, 30)
    expect(await states(page)).toEqual([CANCELLED_EN])
  })
})
