import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'
import { keepPanelDetailsOpen } from './support/panel'
import { openInputsTab, openMonteCarloDialog, openRunSettings } from './support/workbenchMenus'

// #631 step 1 — what `DraftNumberInput` does today on the four events no test pinned:
// Escape, a selection change, its parent going away, and the stored value changing
// from outside the field. Pinned BEFORE the field's rule moved into `ui/draftField.ts`,
// so the move is shown to change none of them. Some of these are not the rule the
// later steps of #631 aim for; a step that changes one changes its test here, on
// purpose (step 2: the Parameter and Delay sections keyed, so a draft no longer
// carries over to the next node or edge; the Escape step: Escape cancels the draft,
// and closing on Escape no longer sets the typed value).

type AnyLoop = Record<string, any>

const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'p', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'P', value: 4 } },
    { id: 'q', type: 'parameter', position: { x: 0, y: 200 }, data: { kind: 'parameter', label: 'Q', value: 9 } },
    { id: 'a', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'A', activation: 'passive', initial: 7, capacity: null, mode: 'pullAny' } },
    { id: 'b', type: 'pool', position: { x: 320, y: 200 }, data: { kind: 'pool', label: 'B', activation: 'passive', initial: 3, capacity: null, mode: 'pullAny' } },
  ],
  edges: [],
})

async function scene(page: Page, id: string) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, GRAPH)
  await keepPanelDetailsOpen(page)
  await page.locator(`.react-flow__node[data-id="${id}"]`).click()
}
// the Inspector's field; its name gains the hint while it shows, so match the start
const VALUE = /^Value/
const START = /^Starting amount/
const input = (page: Page, name: RegExp) => page.locator('.inspector').getByRole('spinbutton', { name })
const stored = (page: Page, id: string, key: string) =>
  page.evaluate(([i, k]) => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().nodes.find((n: { id: string }) => n.id === i).data[k] ?? null, [id, key] as const)
const focused = (page: Page, name: RegExp) => input(page, name).evaluate((el) => el === document.activeElement)
/** selects one node through the store alone: the focus stays where it is (as a Shift+click keeps it) */
const storeSelect = (page: Page, id: string) =>
  page.evaluate((i) => {
    const g = (window as unknown as { __loop: AnyLoop }).__loop.graph
    const s = g.getState()
    g.setState({
      nodes: s.nodes.map((n: { id: string; selected?: boolean }) => (!!n.selected === (n.id === i) ? n : { ...n, selected: n.id === i })),
      edges: s.edges.map((e: { selected?: boolean }) => (e.selected ? { ...e, selected: false } : e)),
      selectedNodeId: i,
      selectedEdgeId: null,
    })
  }, id)
const updateNodeData = (page: Page, id: string, patch: Record<string, unknown>) =>
  page.evaluate(([i, p]) => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().updateNodeData(i, p), [id, patch] as const)
/** select all in the field, then type `-`: a half-typed number, so a draft that stores nothing */
async function minusOver(page: Page, name: RegExp) {
  await input(page, name).click()
  await input(page, name).press('Control+a')
  await input(page, name).press('Minus')
  await expect(input(page, name)).toHaveAttribute('aria-invalid', 'true')
}
const sim = (page: Page) => page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.sim.getState().seed as number)
const runs = (page: Page) => page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.mc.getState().config.runs as number)

test.describe('DraftNumberInput today: Escape, a selection change, its parent going away, an outside change (#631)', () => {
  // #631 Escape step (Lumi) — Escape cancels the draft. Until then a live field kept the draft and its
  // mark, and wherever Escape closed what the field sits in (the folded Run settings, the Monte Carlo
  // dialog, an overlay panel) the blur that caused set the typed value.
  test('Escape in a live field (Parameter Value): the half-typed draft and its mark go, the focus stays, nothing is stored, the stored value shows', async ({ page }) => {
    await scene(page, 'p')
    await minusOver(page, VALUE)
    await input(page, VALUE).press('Escape')
    await expect.soft(input(page, VALUE)).toHaveValue('4')
    await expect.soft(input(page, VALUE)).not.toHaveAttribute('aria-invalid', 'true')
    expect(await focused(page, VALUE)).toBe(true)
    expect(await stored(page, 'p', 'value')).toBe(4)
  })

  test('Escape in a live field after valid keys: the value stored while typing stays; only the half-typed rest goes', async ({ page }) => {
    await scene(page, 'p')
    const field = input(page, VALUE)
    await field.click()
    await field.press('Control+a')
    await field.press('1')
    await field.press('2')
    await expect.poll(() => stored(page, 'p', 'value')).toBe(12)
    await field.press('e') // `12e`: half-typed, so invalid and not stored
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await field.press('Escape')
    await expect.soft(field).toHaveValue('12')
    await expect.soft(field).not.toHaveAttribute('aria-invalid', 'true')
    expect(await focused(page, VALUE)).toBe(true)
    expect(await stored(page, 'p', 'value')).toBe(12)
  })

  test('Escape in the Seed field (folded Run settings): the settings close as before, and the typed seed is not set', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    await openRunSettings(page)
    const field = page.locator('.pstrip__seed')
    const before = await sim(page)
    await field.fill('77')
    expect(await sim(page)).toBe(before) // typing alone sets nothing
    await field.press('Escape')
    await expect(field).toBeHidden()
    expect(await sim(page)).toBe(before)
    await openRunSettings(page)
    await expect(field).toHaveValue(String(before))
  })

  test('Escape in the Seed field in the run row (wide, no Run settings popover): the draft goes and the focus stays; leaving sets nothing', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    await expect(page.locator('.pstrip:not(.pstrip--mobile) .pstrip__settings-btn')).toBeHidden()
    const field = page.locator('.pstrip__seed')
    const before = await sim(page)
    await field.fill('77')
    await field.press('Escape')
    await expect.soft(field).toHaveValue(String(before))
    expect(await field.evaluate((el) => el === document.activeElement)).toBe(true)
    await field.press('Tab')
    expect(await sim(page)).toBe(before)
  })

  test('Escape in each Monte Carlo field (Runs, Steps, Base seed): the dialog closes as before, and the typed value is not set', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    const config = () => page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.mc.getState().config as Record<string, unknown>)
    const before = await config()
    const dlg = page.locator('.mcdlg[aria-labelledby="mcdlg-title"]')
    for (const [i, name] of ['Runs', 'Steps', 'Base seed'].entries()) {
      await openMonteCarloDialog(page)
      const field = dlg.locator('input[type="number"]').nth(i)
      await field.fill(String(Number(await field.inputValue()) + 3))
      await field.press('Escape')
      await expect(dlg).toBeHidden()
      expect.soft(await config(), `${name}: not set`).toEqual(before)
    }
  })

  test('the Monte Carlo dialog closed by its ✕ after typing Runs: the click leaves the field first, so the runs are set', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    await openMonteCarloDialog(page)
    const dlg = page.locator('.mcdlg[aria-labelledby="mcdlg-title"]')
    const field = dlg.locator('input[type="number"]').first()
    const next = (await runs(page)) + 7
    await field.fill(String(next))
    await dlg.locator('.mcdlg__x').click()
    await expect(dlg).toBeHidden()
    expect(await runs(page)).toBe(next)
  })

  test('selection change in a KEYED section (Pool Starting amount): the field is new, unmarked and unfocused; the next key reaches nothing', async ({ page }) => {
    await scene(page, 'a')
    await minusOver(page, START)
    await storeSelect(page, 'b')
    await expect(input(page, START)).toHaveValue('3')
    await expect(input(page, START)).not.toHaveAttribute('aria-invalid', 'true')
    expect(await focused(page, START)).toBe(false)
    await page.keyboard.press('5')
    expect(await stored(page, 'b', 'initial')).toBe(3)
    expect(await stored(page, 'a', 'initial')).toBe(7)
  })

  // #631 step 2 — until then this section was not keyed: the draft and its mark carried over and the next key
  // stored -5 into Q. Keyed per node now, as the Pool fields are.
  test('selection change in the Parameter section (keyed per node since #631 step 2): the field is new, unmarked and unfocused; the next key reaches nothing', async ({ page }) => {
    await scene(page, 'p')
    await minusOver(page, VALUE)
    await storeSelect(page, 'q')
    await expect(page.locator('.wb-panel__name').first()).toHaveText(/Q/)
    await expect(input(page, VALUE)).toHaveValue('9')
    await expect(input(page, VALUE)).not.toHaveAttribute('aria-invalid', 'true')
    expect(await focused(page, VALUE)).toBe(false)
    await page.keyboard.press('5')
    expect(await stored(page, 'q', 'value')).toBe(9)
    expect(await stored(page, 'p', 'value')).toBe(4)
  })

  test('its parent goes away (Parameter → Pool → Parameter): the draft is dropped, nothing stored, the stored value shows', async ({ page }) => {
    await scene(page, 'p')
    await minusOver(page, VALUE)
    await storeSelect(page, 'a')
    await expect(input(page, START)).toHaveValue('7')
    await storeSelect(page, 'p')
    await expect(input(page, VALUE)).toHaveValue('4')
    await expect(input(page, VALUE)).not.toHaveAttribute('aria-invalid', 'true')
    expect(await stored(page, 'p', 'value')).toBe(4)
  })

  test('the stored value changes from outside during a live draft: leaving shows the new value; typing on stores the draft over it', async ({ page }) => {
    await scene(page, 'p')
    await minusOver(page, VALUE)
    await updateNodeData(page, 'p', { value: 7 })
    await expect(input(page, VALUE)).toHaveAttribute('aria-invalid', 'true') // the draft still shows
    await input(page, VALUE).press('Tab')
    await expect(input(page, VALUE)).toHaveValue('7')
    expect(await stored(page, 'p', 'value')).toBe(7)

    await minusOver(page, VALUE)
    await updateNodeData(page, 'p', { value: 8 })
    await input(page, VALUE).press('5')
    await expect.poll(() => stored(page, 'p', 'value')).toBe(-5)
  })

  test('the stored seed changes from outside during a confirm-mode draft: the draft still shows, and Enter sets it over the change', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    await openRunSettings(page)
    const field = page.locator('.pstrip__seed')
    await field.fill('77')
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.sim.getState().setSeed(9))
    expect(await sim(page)).toBe(9)
    await expect(field).toHaveValue('77')
    await field.press('Enter')
    expect(await sim(page)).toBe(77)
  })
})

// #631 step 2 — a Shift+click on the canvas changes the selection and keeps the focus in the Inspector
// field (a user's own path, no store call). Before this step the Parameter and Delay sections were not
// keyed: the draft typed for one node or edge stayed in the field and the next keys stored it into the
// newly selected one (measured on main: Q's value became -5; another edge's delay became 3). Each
// section is keyed now, as the Pool fields were: the field starts fresh for the new node or edge.
test.describe('a Shift+click to another node or edge: the draft typed for the old one reaches neither (#631)', () => {
  const selected = (page: Page) =>
    page.evaluate(() => {
      const s = (window as unknown as { __loop: AnyLoop }).__loop.graph.getState()
      return { node: s.selectedNodeId as string | null, edge: s.selectedEdgeId as string | null }
    })

  test('Parameter Value: `-` on P, Shift+click Q, then 5 — Q and P keep their values', async ({ page }) => {
    await scene(page, 'p')
    await minusOver(page, VALUE)
    await page.locator('.react-flow__node[data-id="q"]').click({ modifiers: ['Shift'] })
    await expect.poll(() => selected(page)).toEqual({ node: 'q', edge: null })
    // soft: a failure here still goes on to show what the next key stores, and where
    await expect.soft(input(page, VALUE)).toHaveValue('9')
    await expect.soft(input(page, VALUE)).not.toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('5')
    expect(await stored(page, 'q', 'value')).toBe(9)
    expect(await stored(page, 'p', 'value')).toBe(4)
  })

  test('Pool Starting amount (keyed before this step, the control): `-` on A, Shift+click B, then 5 — both keep their values', async ({ page }) => {
    await scene(page, 'a')
    await minusOver(page, START)
    await page.locator('.react-flow__node[data-id="b"]').click({ modifiers: ['Shift'] })
    await expect.poll(() => selected(page)).toEqual({ node: 'b', edge: null })
    await expect(input(page, START)).toHaveValue('3')
    await page.keyboard.press('5')
    expect(await stored(page, 'b', 'initial')).toBe(3)
    expect(await stored(page, 'a', 'initial')).toBe(7)
  })

  // `1` is a valid delay, stored on the edge it is typed for, as a live field does. No Backspace after the
  // Shift+click: once the field has gone, a Backspace on the canvas deletes the selected edge (Canvas.tsx).
  test('state-edge Delay: 1 typed on one edge, Shift+click another, then 3 — the first edge has 1, the other keeps its delay', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readFileSync(new URL('../examples/state-verification.json', import.meta.url), 'utf8'))
    const delays = () =>
      page.evaluate(() =>
        Object.fromEntries(
          (window as unknown as { __loop: AnyLoop }).__loop.graph
            .getState()
            .edges.filter((e: { data?: { mode?: string } }) => e.data?.mode === 'trigger')
            .map((e: { id: string; data: { delay?: number } }) => [e.id, e.data.delay ?? null]),
        ),
      )
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.graph.setState({ selectedEdgeId: 't_id_delayed', selectedNodeId: null }))
    const delay = page.getByRole('spinbutton', { name: /^Delay — steps before the pulse is delivered/ })
    await expect(delay).toHaveValue('2')
    const before = await delays()
    await delay.click()
    await delay.press('Control+a')
    await delay.press('1')
    await expect.poll(async () => (await delays()).t_id_delayed).toBe(1)
    // the two pulse_src → passive_drain edges lie on top of each other: the click lands on one of them
    await page.locator('.react-flow__edge[data-id="t_pd_a"] .react-flow__edge-interaction').click({ modifiers: ['Shift'], force: true })
    await expect.poll(async () => (await selected(page)).edge).toMatch(/^t_pd_[ab]$/)
    await expect.soft(delay).toHaveValue('0')
    await page.keyboard.press('3')
    expect(await delays()).toEqual({ ...before, t_id_delayed: 1 })
  })
})

// #631 step 3a — the activator's Offset (the `+ n` after `@parameter`) is a live number field on the shared
// rule now. Its text rule is its own and unchanged: only `-?digits` is stored, so `1e2` and `1.0` store
// nothing, as before. Before this step the field was hand-rolled: an invalid draft had no mark, and the
// section was not keyed, so a Shift+click to another activator kept the draft and the next key stored it
// there (measured on main: another activator's expression became `>= @hard_pity - 2`).
test.describe('the activator Offset: its own text rule, the invalid mark, and no draft carried to the next activator (#631)', () => {
  const ACT = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'pity', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Pity', activation: 'passive', initial: 2, capacity: null, mode: 'pullAny' } },
      { id: 'forced', type: 'gate', position: { x: 360, y: 0 }, data: { kind: 'gate', label: 'Forced', activation: 'automatic', distribution: 'deterministic' } },
      { id: 'other', type: 'pool', position: { x: 0, y: 300 }, data: { kind: 'pool', label: 'Other', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
      { id: 'forced2', type: 'gate', position: { x: 360, y: 300 }, data: { kind: 'gate', label: 'Forced 2', activation: 'automatic', distribution: 'deterministic' } },
      { id: 'hard_pity', type: 'parameter', position: { x: 0, y: 520 }, data: { kind: 'parameter', label: 'Hard pity', value: 3 } },
    ],
    edges: [
      { id: 'act1', source: 'pity', target: 'forced', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: '>= 5' } },
      { id: 'act2', source: 'other', target: 'forced2', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: '>= 6' } },
    ],
  })
  const offset = (page: Page) => page.locator('.activatorfield__offset')
  const exprs = (page: Page) =>
    page.evaluate(() => Object.fromEntries((window as unknown as { __loop: AnyLoop }).__loop.graph.getState().edges.map((e: { id: string; data: { expr?: string } }) => [e.id, e.data.expr])))
  const selectEdge = (page: Page, id: string) =>
    page.evaluate((e) => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().setSelection(null, e), id)
  /** act1 = `>= @hard_pity + 1`, act2 = `>= @hard_pity + 4`, made through the picker as a user makes them; act1 selected */
  async function activators(page: Page) {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, ACT)
    for (const [id, n] of [['act2', '4'], ['act1', '1']] as const) {
      await selectEdge(page, id)
      await page.locator('.activatorfield__param').selectOption('hard_pity')
      await offset(page).fill(n)
      await offset(page).blur()
    }
    expect(await exprs(page)).toEqual({ act1: '>= @hard_pity + 1', act2: '>= @hard_pity + 4' })
  }
  async function typeOver(page: Page, keys: string[]) {
    await offset(page).click()
    await offset(page).press('Control+a')
    for (const k of keys) await offset(page).press(k)
  }

  test('`-`, `1e2`, `1.0` and a blank store nothing and mark the field; leaving shows the stored offset; `-3` is stored as typed', async ({ page }) => {
    await activators(page)
    for (const [label, keys] of [['-', ['Minus']], ['1e2', ['1', 'e', '2']], ['1.0', ['1', 'Period', '0']], ['blank', ['Backspace']]] as const) {
      await typeOver(page, [...keys])
      // `1e2` and `1.0` pass through `1`, a whole number stored as typed (a live field), which is the offset
      // already stored; what follows it stores nothing
      expect.soft((await exprs(page)).act1, `${label}: stored`).toBe('>= @hard_pity + 1')
      await expect.soft(offset(page), `${label}: marked`).toHaveAttribute('aria-invalid', 'true')
      await offset(page).press('Tab')
      await expect.soft(offset(page), `${label}: on leaving, the stored offset`).toHaveValue('1')
      await expect.soft(offset(page), `${label}: on leaving, no mark`).not.toHaveAttribute('aria-invalid', 'true')
    }
    await typeOver(page, ['Minus', '3'])
    await expect.poll(async () => (await exprs(page)).act1).toBe('>= @hard_pity - 3')
    await expect(offset(page)).not.toHaveAttribute('aria-invalid', 'true')
  })

  test('`-` on act1, Shift+click act2, then 2 — act2 keeps `+ 4` and act1 keeps `+ 1`', async ({ page }) => {
    await activators(page)
    await typeOver(page, ['Minus'])
    await page.locator('.react-flow__edge[data-id="act2"] .react-flow__edge-interaction').click({ modifiers: ['Shift'], force: true })
    await expect.poll(() => page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().selectedEdgeId)).toBe('act2')
    // soft: a failure here still goes on to show what the next key stores, and where
    await expect.soft(offset(page)).toHaveValue('4')
    await expect.soft(offset(page)).not.toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('2')
    expect(await exprs(page)).toEqual({ act1: '>= @hard_pity + 1', act2: '>= @hard_pity + 4' })
  })
})

// #631 step 3b — the run rule's decimals (Target level, Band, Lowest run %) and the step length move onto
// the shared rule. The decimals keep every event: pinned here on main's code before the move, for the
// events no test pinned (a blank, Enter, Escape). The step length gains one: a count it cannot use is
// marked while it is typed (before: no mark); what it stores, and its Enter, are unchanged.
test.describe('the run rule decimals and the step length on the shared rule (#631)', () => {
  type Bridge = { __loop: Record<string, { getState: () => any }> }
  const pool = (id: string, x: number, initial: number) => ({ id, type: 'pool', position: { x, y: 0 }, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity: null, mode: 'pullAny', resourceType: 'water' } })
  const line = (id: string, source: string, target: string, flow: string, unit?: string) => ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow, ...(unit ? { unit } : {}) } })
  // a plant with a rule on RO: fill `store` to 150 with a band of 150 (the run-panels.spec plant)
  const PLANT = JSON.stringify({
    schema: 'loop-studio/graph/5',
    version: 1,
    nodes: [
      pool('feed', 0, 100000),
      { id: 'ro', type: 'converter', position: { x: 260, y: 0 }, data: { kind: 'converter', label: 'RO', activation: 'automatic', mode: 'pullAny' } },
      pool('store', 520, 0),
      { id: 'out', type: 'drain', position: { x: 780, y: 0 }, data: { kind: 'drain', label: 'Out', activation: 'automatic', mode: 'pullAny' } },
    ],
    edges: [line('in', 'feed', 'ro', '100', 'CMH'), line('made', 'ro', 'store', '100', 'CMH'), line('use', 'store', 'out', '~demand')],
    kinds: [{ name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }],
    time: { step: { value: 1, unit: 'h' } },
    timetables: [{ id: 'demand', label: 'Demand', source: 'test', unit: 'CMH', timeUnit: 'h', read: 'hold', after: 'hold', end: '10', points: [['0', '25']] }],
  })
  const run = (page: Page) =>
    page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.find((n: { id: string }) => n.id === 'ro').data.run as Record<string, string> | undefined)
  const section = (page: Page) => page.locator('[data-run-rule="ro"]')
  const focusedIn = (page: Page, name: string) => section(page).getByLabel(name).evaluate((el) => el === document.activeElement)
  /** a folded panel opened as a user opens it, from its toggle (the narrow band: one overlay at a time) */
  async function overlay(page: Page, side: 'left' | 'right') {
    const panel = page.locator(`#wb-panel-${side}`)
    if (!(await panel.isVisible())) await page.locator(`#wb-toggle-${side}`).click()
    await expect(panel).toBeVisible()
  }
  async function ruled(page: Page, narrow = false) {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, PLANT)
    await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().setSelection('ro', null))
    if (narrow) await overlay(page, 'right')
    await section(page).getByLabel('Runs at').selectOption('rule')
    await section(page).locator('label.field').filter({ has: page.locator('.field__label', { hasText: /^Tank$/ }) }).locator('select').selectOption('store')
    for (const name of ['Target level', 'Band']) {
      await section(page).getByLabel(name).fill('150')
      await section(page).getByLabel(name).press('Tab')
    }
    await expect.poll(() => run(page)).toEqual({ tank: 'store', level: '150', band: '150', side: 'fill' })
  }

  test('Target level: a blank left stores nothing, says nothing, and shows the stored level', async ({ page }) => {
    await ruled(page)
    const level = section(page).getByLabel('Target level')
    await level.fill('')
    await expect(level).not.toHaveAttribute('aria-invalid', 'true')
    await level.press('Tab')
    await expect(level).toHaveValue('150')
    expect(await run(page)).toEqual({ tank: 'store', level: '150', band: '150', side: 'fill' })
  })

  // #631 Escape step — until then Escape kept the draft, and leaving stored it
  test('Target level: Enter stores the typed level and the focus stays; Escape drops the draft and leaving stores nothing', async ({ page }) => {
    await ruled(page)
    const level = section(page).getByLabel('Target level')
    await level.fill('200')
    await level.press('Enter')
    await expect.poll(async () => (await run(page))?.level).toBe('200')
    expect(await focusedIn(page, 'Target level')).toBe(true)
    await level.fill('300')
    await level.press('Escape')
    await expect.soft(level).toHaveValue('200')
    expect(await focusedIn(page, 'Target level')).toBe(true)
    await level.press('Tab')
    expect((await run(page))?.level).toBe('200')
  })

  test('step length: Escape drops the typed count; leaving stores nothing and opens no dialog', async ({ page }) => {
    await ruled(page)
    await openInputsTab(page)
    const count = page.getByRole('spinbutton', { name: 'Step length value' })
    await count.fill('3')
    await count.press('Escape')
    await expect.soft(count).toHaveValue('1')
    await count.press('Tab')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().time)).toEqual({ step: { value: 1, unit: 'h' } })
  })

  // #631 Escape step — below 900 px a panel opens as an overlay, and Escape inside it closes it and
  // moves the focus to its toggle. Until then the blur that caused stored the typed value.
  test.describe('in an overlay panel (narrow band, 860 px)', () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 860, height: 800 })
    })

    test('Target level: Escape closes the Inspector as before, and the typed level is not stored', async ({ page }) => {
      await ruled(page, true)
      const level = section(page).getByLabel('Target level')
      await level.fill('300')
      await level.press('Escape')
      await expect(page.locator('#wb-panel-right')).toBeHidden()
      expect(await run(page)).toEqual({ tank: 'store', level: '150', band: '150', side: 'fill' })
    })

    test('step length: Escape closes the Model panel as before, and the typed count is not stored', async ({ page }) => {
      await ruled(page, true)
      await overlay(page, 'left')
      await openInputsTab(page)
      const count = page.getByRole('spinbutton', { name: 'Step length value' })
      await count.fill('3')
      await count.press('Escape')
      await expect(page.locator('#wb-panel-left')).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().time)).toEqual({ step: { value: 1, unit: 'h' } })
    })

    test('a live field (Parameter Value): Escape closes the Inspector; the value stored while typing stays and the half-typed rest is not stored (as before)', async ({ page }) => {
      await openApp(page)
      await resetAll(page)
      await importGraph(page, GRAPH)
      await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().setSelection('p', null))
      await overlay(page, 'right')
      const field = input(page, VALUE)
      await field.click()
      await field.press('Control+a')
      await field.press('1')
      await field.press('2')
      await expect.poll(() => stored(page, 'p', 'value')).toBe(12)
      await field.press('e')
      await field.press('Escape')
      await expect(page.locator('#wb-panel-right')).toBeHidden()
      expect(await stored(page, 'p', 'value')).toBe(12)
      await overlay(page, 'right')
      await expect(field).toHaveValue('12')
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    })
  })

  test('Lowest run %: a number is stored as a fraction; a blank left removes it; a blank over no value stores nothing', async ({ page }) => {
    await ruled(page)
    const lowest = section(page).getByLabel('Lowest run, %')
    await lowest.fill('40')
    await lowest.press('Tab')
    await expect.poll(async () => (await run(page))?.lowest).toBe('0.4')
    await lowest.fill('')
    await lowest.press('Tab')
    await expect.poll(async () => (await run(page))?.lowest).toBeUndefined()
    await expect(lowest).toHaveValue('')
    const past = await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().past.length as number)
    await lowest.fill('')
    await lowest.press('Tab')
    expect(await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().past.length as number)).toBe(past)
  })

  test('step length: 0, 1.5 and 1000001 (over STEP_VALUE_MAX) are marked while typed and store nothing; leaving shows the stored count and opens no dialog', async ({ page }) => {
    await ruled(page)
    await openInputsTab(page)
    const count = page.getByRole('spinbutton', { name: 'Step length value' })
    for (const text of ['0', '1.5', '1000001']) {
      await count.fill(text)
      await expect.soft(count, `${text}: marked`).toHaveAttribute('aria-invalid', 'true')
      await count.press('Tab')
      await expect.soft(count, `${text}: on leaving, the stored count`).toHaveValue('1')
      await expect.soft(count, `${text}: on leaving, no mark`).not.toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().time)).toEqual({ step: { value: 1, unit: 'h' } })
    }
  })
})

// #631 text fields, step 1 — the Kinds panel's unit fields (Base unit, Units) move onto the shared rule:
// confirm, a blank clears, nothing is invalid (the Units' unreadable entries: #782, in units-unreadable-entries.spec.ts). Their Enter
// still leaves the field. What changes is Escape (DF2 item 4): until then it did nothing, leaving stored
// the draft, and in an overlay panel the close stored it.
test.describe('the unit fields on the shared rule (#631)', () => {
  type Bridge = { __loop: Record<string, { getState: () => any }> }
  const KINDS = JSON.stringify({
    schema: 'loop-studio/graph/5',
    version: 1,
    nodes: [{ id: 'tank', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny', resourceType: 'water' } }],
    edges: [],
    kinds: [{ name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }],
    time: { step: { value: 1, unit: 'h' } },
  })
  const water = (page: Page) =>
    page.evaluate(() => {
      const k = (window as unknown as Bridge).__loop.graph.getState().kinds.find((x: { name: string }) => x.name === 'water')
      return { baseUnit: k?.baseUnit ?? '', rateUnits: k?.rateUnits ?? [] } as { baseUnit: string; rateUnits: unknown[] }
    })
  const base = (page: Page) => page.getByLabel('Base unit of water')
  const units = (page: Page) => page.getByLabel('Units of water')
  const isFocused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null)
  async function kinds(page: Page) {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, KINDS)
    const panel = page.locator('#wb-panel-left')
    if (!(await panel.isVisible())) await page.locator('#wb-toggle-left').click()
    await expect(panel).toBeVisible()
    await openInputsTab(page)
    if (!(await base(page).isVisible())) await page.getByRole('button', { name: /^Kinds/ }).click()
    await expect(base(page)).toHaveValue('m³')
  }

  test('Base unit: Enter stores the typed unit and leaves the field (as before)', async ({ page }) => {
    await kinds(page)
    await base(page).fill('L')
    await base(page).press('Enter')
    await expect.poll(async () => (await water(page)).baseUnit).toBe('L')
    expect(await isFocused(page)).not.toBe('Base unit of water')
  })

  test('Base unit: a blank left clears it (as before)', async ({ page }) => {
    await kinds(page)
    await base(page).fill('')
    await base(page).press('Tab')
    await expect.poll(async () => (await water(page)).baseUnit).toBe('')
    await expect(base(page)).toHaveValue('')
  })

  test('Base unit: Escape drops the draft and the focus stays; leaving stores nothing', async ({ page }) => {
    await kinds(page)
    const before = await water(page)
    await base(page).fill('L')
    await base(page).press('Escape')
    await expect.soft(base(page)).toHaveValue('m³')
    expect(await isFocused(page)).toBe('Base unit of water')
    await base(page).press('Tab')
    expect(await water(page)).toEqual(before)
  })

  test('Units: Escape drops the draft; leaving stores nothing', async ({ page }) => {
    await kinds(page)
    const before = await water(page)
    const shown = await units(page).inputValue()
    await units(page).fill('L=0.001')
    await units(page).press('Escape')
    await expect.soft(units(page)).toHaveValue(shown)
    await units(page).press('Tab')
    expect(await water(page)).toEqual(before)
  })

  // Until this step the field copied the stored text into its draft on focus and committed that copy on
  // leaving when it differed: a change made elsewhere while the field only had the focus was written
  // back over. Only this case is covered: nothing typed. A change made elsewhere after a draft is typed
  // is DF2 item 8, unchanged.
  test('Base unit focused, nothing typed: a change made elsewhere shows, and leaving does not write the old unit back', async ({ page }) => {
    await kinds(page)
    await base(page).click()
    await page.evaluate(() => {
      const g = (window as unknown as Bridge).__loop.graph.getState()
      g.setKinds(g.kinds.map((k: { name: string }) => (k.name === 'water' ? { ...k, baseUnit: 'kg' } : k)))
    })
    await expect.soft(base(page)).toHaveValue('kg')
    await base(page).press('Tab')
    expect((await water(page)).baseUnit).toBe('kg')
  })

  test('Base unit in the overlay Model panel (860 px): Escape closes the panel as before, and the typed unit is not stored', async ({ page }) => {
    await page.setViewportSize({ width: 860, height: 800 })
    await kinds(page)
    const before = await water(page)
    await base(page).fill('L')
    await base(page).press('Escape')
    await expect(page.locator('#wb-panel-left')).toBeHidden()
    expect(await water(page)).toEqual(before)
  })
})

// #631 text fields, step 2 — the accent Hex moves onto the shared rule: confirm, a blank drops, an invalid
// draft is KEPT with its error text, which shows once the edit is confirmed, never while typing (Lumi). Its
// draft belongs to the selection it was typed for; a confirm writes even the stored colour, which moves it to
// the front of Recent (Lumi: kept). These pin today's events, measured on main's code before the move;
// the move changes none of them. (An overlay Inspector moves the focus to its toggle a frame after the
// close, by when the cancelled draft is gone, so its Escape never wrote the colour.)
test.describe('the accent Hex on the shared rule (#631)', () => {
  const hex = (page: Page) => page.locator('.accent-field').getByRole('textbox', { name: 'Hex' })
  const error = (page: Page) => page.locator('.accent-field .inspector__note--warn').filter({ hasText: /^(Transparency is not supported|Not a colour)/ })
  const accent = (page: Page, id: string) =>
    page.evaluate((i) => ((window as unknown as { __loop: AnyLoop }).__loop.graph.getState().nodes.find((n: { id: string }) => n.id === i)?.data?.accent ?? null) as string | null, id)
  const recent = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('loop-studio:recent-accents') ?? '[]') as string[])

  test('a text it cannot use shows no error while typing; Enter shows the error and aria-invalid, keeps the draft and the focus; typing again clears it (as before)', async ({ page }) => {
    await scene(page, 'a')
    await hex(page).fill('#3a7bd580')
    await expect(error(page)).toHaveCount(0)
    await expect(hex(page)).not.toHaveAttribute('aria-invalid', 'true')
    await hex(page).press('Enter')
    await expect(error(page)).toHaveText(/^Transparency is not supported/)
    await expect(hex(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(hex(page)).toHaveValue('#3a7bd580')
    expect(await hex(page).evaluate((el) => el === document.activeElement)).toBe(true)
    expect(await accent(page, 'a')).toBe(null)
    await hex(page).press('Backspace')
    await expect(error(page)).toHaveCount(0)
    await expect(hex(page)).not.toHaveAttribute('aria-invalid', 'true')
  })

  test('Escape drops the draft and its error; the focus stays; leaving writes nothing (as before)', async ({ page }) => {
    await scene(page, 'a')
    await hex(page).fill('zz')
    await hex(page).press('Enter')
    await expect(error(page)).toHaveText(/^Not a colour/)
    await hex(page).press('Escape')
    await expect(hex(page)).toHaveValue('')
    await expect(error(page)).toHaveCount(0)
    expect(await hex(page).evaluate((el) => el === document.activeElement)).toBe(true)
    await hex(page).fill('#123456')
    await hex(page).press('Escape')
    await hex(page).press('Tab')
    expect(await accent(page, 'a')).toBe(null)
  })

  test('confirming the stored colour again moves it to the front of Recent (as before)', async ({ page }) => {
    await scene(page, 'a')
    await hex(page).fill('#123456')
    await hex(page).press('Enter')
    await expect.poll(() => accent(page, 'a')).toBe('#123456')
    await page.locator('.react-flow__node[data-id="b"]').click()
    await hex(page).fill('#654321')
    await hex(page).press('Enter')
    await expect.poll(() => recent(page)).toEqual(['#654321', '#123456'])
    await page.locator('.react-flow__node[data-id="a"]').click()
    await expect(hex(page)).toHaveValue('#123456')
    // the stored colour typed again (`#123456` as shown makes no change, so no draft: e2e-accent-on-main1)
    await hex(page).fill('123456')
    await hex(page).press('Enter')
    await expect.poll(() => recent(page)).toEqual(['#123456', '#654321'])
  })

  test('in the overlay Inspector (860 px): Escape closes it as before, and the typed colour is not written', async ({ page }) => {
    await page.setViewportSize({ width: 860, height: 800 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, GRAPH)
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().setSelection('a', null))
    const panel = page.locator('#wb-panel-right')
    if (!(await panel.isVisible())) await page.locator('#wb-toggle-right').click()
    await expect(panel).toBeVisible()
    await keepPanelDetailsOpen(page)
    await hex(page).fill('#123456')
    await hex(page).press('Escape')
    await expect(panel).toBeHidden()
    expect(await accent(page, 'a')).toBe(null)
  })
})
