import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'
import { keepPanelDetailsOpen } from './support/panel'
import { openMonteCarloDialog, openRunSettings } from './support/workbenchMenus'

// #631 step 1 — what `DraftNumberInput` does today on the four events no test pinned:
// Escape, a selection change, its parent going away, and the stored value changing
// from outside the field. Pinned BEFORE the field's rule moved into `ui/draftField.ts`,
// so the move is shown to change none of them. Some of these are not the rule the
// later steps of #631 aim for; a step that changes one changes its test here, on
// purpose (step 2: the Parameter and Delay sections keyed, so a draft no longer
// carries over to the next node or edge).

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
  test('Escape in a live field (Parameter Value): the draft and its mark stay, the focus stays, nothing is stored; leaving shows the stored value', async ({ page }) => {
    await scene(page, 'p')
    await minusOver(page, VALUE)
    await input(page, VALUE).press('Escape')
    await expect(input(page, VALUE)).toHaveAttribute('aria-invalid', 'true')
    expect(await focused(page, VALUE)).toBe(true)
    expect(await stored(page, 'p', 'value')).toBe(4)
    await input(page, VALUE).press('Tab')
    await expect(input(page, VALUE)).toHaveValue('4')
    await expect(input(page, VALUE)).not.toHaveAttribute('aria-invalid', 'true')
  })

  test('Escape in the Seed field (confirm mode): the folded Run settings close, the field is left, and the typed seed is set', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    await openRunSettings(page)
    const field = page.locator('.pstrip__seed')
    const before = await sim(page)
    await field.fill('77')
    expect(await sim(page)).toBe(before) // typing alone sets nothing
    await field.press('Escape')
    await expect.poll(() => sim(page)).toBe(77)
  })

  test('Escape in the Monte Carlo Runs field (confirm mode): the dialog closes, the field is left on the way, and the typed runs are set', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readRiskyFactory())
    await openMonteCarloDialog(page)
    const dlg = page.locator('.mcdlg[aria-labelledby="mcdlg-title"]')
    const field = dlg.locator('input[type="number"]').first()
    const next = (await runs(page)) + 7
    await field.fill(String(next))
    await field.press('Escape')
    await expect(dlg).toBeHidden()
    expect(await runs(page)).toBe(next)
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
