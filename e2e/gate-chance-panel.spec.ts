import type { Page } from '@playwright/test'
import { unwrapIsolates } from '../src/i18n/bidiIsolate'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { pickLocale } from './support/workbenchMenus'

// A probabilistic Gate's outgoing rows read result · weight · chance, and each
// of its lines says its chance (Lumi, 2026-10-20; note 94's chance table made
// general — src/engine/gateChance.ts, the engine's own reading). What a static
// reading cannot fix is said to be decided at run time; weights that sum to 0
// say the Gate sends nothing. Reading the panel draws nothing and moves no run.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const node = (id: string, kind: string, data: Record<string, unknown>, x: number, y: number) => ({ id, type: kind, position: { x, y }, data: { kind, label: id, ...data } })
const res = (id: string, s: string, t: string, flow: string) => ({ id, source: s, target: t, type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow } })

// the general gacha's roll, weights by Parameter reference (a v2 document)
const ROLL = JSON.stringify({
  schema: 'loop-studio/graph/2',
  version: 1,
  nodes: [
    node('tickets', 'pool', { label: 'Tickets', activation: 'passive', initial: 10, capacity: null, mode: 'pullAny' }, 300, 0),
    node('g_roll', 'gate', { label: 'Roll', activation: 'automatic', distribution: 'probabilistic', mode: 'pullAny' }, 300, 140),
    node('ssr', 'pool', { label: 'SSR result', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' }, 100, 300),
    node('sr', 'pool', { label: 'SR result', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' }, 300, 300),
    node('r', 'pool', { label: 'R result', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' }, 500, 300),
    node('w_ssr', 'parameter', { label: 'SSR weight', value: 6 }, -100, 0),
    node('w_sr', 'parameter', { label: 'SR weight', value: 51 }, -100, 120),
    node('w_r', 'parameter', { label: 'R weight', value: 943 }, -100, 240),
  ],
  edges: [res('e_in', 'tickets', 'g_roll', '1'), res('e_a', 'g_roll', 'ssr', '@w_ssr'), res('e_b', 'g_roll', 'sr', '@w_sr'), res('e_c', 'g_roll', 'r', '@w_r')],
})

const panel = (page: Page) => page.locator('.app__body > :last-child')
const pick = async (page: Page, name: string) => {
  await page.locator('.wb-left').getByText(name, { exact: true }).first().click()
  await expect(panel(page).locator('.wb-rel')).toBeVisible()
}
const rows = (page: Page) =>
  panel(page)
    .locator('.wb-rel__row--chance')
    .evaluateAll((els) => els.map((e) => [e.querySelector('.wb-rel__name')!.textContent, e.querySelector('.wb-rel__effect')!.textContent, e.querySelector('.wb-rel__chance')!.textContent]))
const setFlow = (page: Page, id: string, flow: string) =>
  page.evaluate(
    ([id, flow]) => {
      const g = (window as unknown as Bridge).__loop.graph.getState()
      const e = g.edges.find((x: { id: string }) => x.id === id)
      g.setEdgeData(id, { ...e.data, flow })
    },
    [id, flow] as const,
  )

test.describe('a probabilistic Gate: result · weight · chance', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 940 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, ROLL)
  })

  test('English: each row its weight and chance, the lead and the sum; a line of the Gate says its chance', async ({ page }) => {
    await pick(page, 'Roll')
    expect(await rows(page)).toEqual([
      ['SSR result', '◇ SSR weight · 6', '0.6%'],
      ['SR result', '◇ SR weight · 51', '5.1%'],
      ['R result', '◇ R weight · 943', '94.3%'],
    ])
    await expect(panel(page).locator('.wb-rel__lead')).toHaveText('Picks one result by weight.')
    await expect(panel(page).locator('.wb-rel__cols')).toHaveText('Result · Weight · Chance')
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('chance = weight ÷ the sum, 1,000')
    // a row selects its line, whose panel says the same chance
    await panel(page).locator('.wb-rel__row--chance[data-edge="e_a"]').click()
    await expect(panel(page).locator('.wb-rel__chanceline')).toHaveText(/^Chance 6 ÷ 1,000 = 0\.6% · of .Roll.’s weights in total$/)
  })

  test('Korean: the same reading', async ({ page }) => {
    await pickLocale(page, 'ko')
    await pick(page, 'Roll')
    expect((await rows(page)).map((r) => r[2])).toEqual(['0.6%', '5.1%', '94.3%'])
    await expect(panel(page).locator('.wb-rel__lead')).toHaveText('가중치에 따라 결과 하나를 고릅니다.')
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('확률 = 가중치 ÷ 합계 1,000')
    await panel(page).locator('.wb-rel__row--chance[data-edge="e_c"]').click()
    await expect(panel(page).locator('.wb-rel__chanceline')).toHaveText(/^확률 943 ÷ 1,000 = 94\.3% · .Roll.의 가중치 합계 기준$/)
  })

  test('a random weight: every chance is decided at run time, never estimated', async ({ page }) => {
    await setFlow(page, 'e_b', '1-3')
    await pick(page, 'Roll')
    expect((await rows(page)).map((r) => r[1])).toEqual(['◇ SSR weight · 6', '1-3', '◇ R weight · 943'])
    expect((await rows(page)).map((r) => r[2])).toEqual(['At run time', 'At run time', 'At run time'])
    await expect(panel(page).locator('.wb-rel__sum')).toContainText('drawn anew every step')
    await panel(page).locator('.wb-rel__row--chance[data-edge="e_a"]').click()
    await expect(panel(page).locator('.wb-rel__chanceline')).toContainText('decided while the model runs')
  })

  test('weights that sum to 0: the Gate sends nothing', async ({ page }) => {
    for (const id of ['e_a', 'e_b', 'e_c']) await setFlow(page, id, '0')
    await pick(page, 'Roll')
    expect((await rows(page)).map((r) => r[2])).toEqual(['—', '—', '—'])
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('The weights add up to 0, so this Gate sends nothing.')
  })

  test('a weight that changes updates the chances; reading them moves no run and draws nothing', async ({ page }) => {
    const sim = () =>
      page.evaluate(() => {
        const s = (window as unknown as Bridge).__loop.sim.getState()
        return JSON.stringify({ status: s.status, step: s.stepIndex, values: s.values })
      })
    // a few steps first, from a reset (as the comparison below starts), so the
    // run has a state to keep
    await page.evaluate(() => {
      ;(window as unknown as Bridge).__loop.sim.getState().reset()
      for (let i = 0; i < 3; i++) (window as unknown as Bridge).__loop.sim.getState().advance()
    })
    const before = await sim()
    await pick(page, 'Roll')
    await panel(page).locator('.wb-rel__row--chance[data-edge="e_b"]').click()
    await expect(panel(page).locator('.wb-rel__chanceline')).toBeVisible()
    expect(await sim()).toBe(before)
    // the run continued with the panel open gives what the same steps give
    // with nothing selected: reset, nothing selected, the same four steps
    const withPanel = await page.evaluate(() => {
      ;(window as unknown as Bridge).__loop.sim.getState().advance()
      // the store's state after the step (a state object read before it is stale)
      return JSON.stringify((window as unknown as Bridge).__loop.sim.getState().values)
    })
    // nothing selected (the store's selection and each element's own mark)
    await page.evaluate(() => {
      const g = (window as unknown as Bridge).__loop.graph.getState()
      g.setSelection(null, null)
      g.onEdgesChange(g.edges.filter((e: { selected?: boolean }) => e.selected).map((e: { id: string }) => ({ id: e.id, type: 'select', selected: false })))
    })
    await expect(panel(page).locator('.wb-rel__chanceline')).toHaveCount(0)
    const plain = await page.evaluate(() => {
      const s = (window as unknown as Bridge).__loop.sim.getState()
      s.reset()
      for (let i = 0; i < 4; i++) (window as unknown as Bridge).__loop.sim.getState().advance()
      return JSON.stringify((window as unknown as Bridge).__loop.sim.getState().values)
    })
    expect(withPanel).toBe(plain)
    // a weight edited in the document: the rows follow
    await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().updateNodeData('w_ssr', { value: 49 }))
    await pick(page, 'Roll')
    expect((await rows(page)).map((r) => r[2])).toEqual(['4.7%', '4.9%', '90.4%'])
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('chance = weight ÷ the sum, 1,043')
  })
})

// A loop of Gates with no Pool in it is inactive, and a Gate with a line on it
// has its chances decided at run time. A Gate BELOW such a loop is not on it:
// until 2026-11-15 the engine's order took every router it could not reach
// past the loop as part of it, so the panel said "at run time" for a Gate whose
// own lines touch no loop (whole-code review, E4).
const BELOW_A_LOOP = JSON.stringify({
  schema: 'loop-studio/graph/2',
  version: 1,
  nodes: [
    node('tickets', 'pool', { label: 'Tickets', activation: 'passive', initial: 10, capacity: null, mode: 'pullAny' }, 300, 0),
    node('g_on', 'gate', { label: 'On the loop', activation: 'automatic', distribution: 'probabilistic', mode: 'pullAny' }, 0, 140),
    node('g_back', 'gate', { label: 'Back', activation: 'automatic', distribution: 'deterministic', mode: 'pullAny' }, -200, 140),
    node('g_roll', 'gate', { label: 'Roll', activation: 'automatic', distribution: 'probabilistic', mode: 'pullAny' }, 300, 140),
    node('ssr', 'pool', { label: 'SSR result', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' }, 200, 300),
    node('r', 'pool', { label: 'R result', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' }, 400, 300),
  ],
  edges: [
    res('l_out', 'g_on', 'g_back', '1'),
    res('l_back', 'g_back', 'g_on', '1'),
    res('l_down', 'g_on', 'g_roll', '1'),
    res('e_in', 'tickets', 'g_roll', '1'),
    res('e_a', 'g_roll', 'ssr', '1'),
    res('e_b', 'g_roll', 'r', '3'),
  ],
})

test.describe('a probabilistic Gate below a loop of Gates', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 940 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, BELOW_A_LOOP)
  })

  test('the Gate below the loop shows its chances and the sum; the Gate on the loop says "at run time" and why', async ({ page }) => {
    await pick(page, 'Roll')
    expect(await rows(page)).toEqual([
      ['SSR result', '1', '25%'],
      ['R result', '3', '75%'],
    ])
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('chance = weight ÷ the sum, 4')
    await panel(page).locator('.wb-rel__row--chance[data-edge="e_b"]').click()
    await expect(panel(page).locator('.wb-rel__chanceline')).toHaveText(/^Chance 3 ÷ 4 = 75% · of .Roll.’s weights in total$/)

    await pick(page, 'On the loop')
    expect((await rows(page)).map((r) => r[2])).toEqual(['At run time', 'At run time'])
    await expect(panel(page).locator('.wb-rel__sum')).toContainText('on a loop of Gates or Converters with no Pool between them')
  })

  test('a step moves the Tickets through the Gate below the loop, and nothing on the loop', async ({ page }) => {
    const moved = await page.evaluate(() => {
      const L = (window as unknown as Bridge).__loop
      L.sim.getState().reset()
      L.sim.getState().advance()
      const v = L.sim.getState().values as Record<string, number>
      return { tickets: v.tickets, results: v.ssr + v.r }
    })
    // was: Tickets 10 and no result, the Gate reported as part of the loop
    expect(moved).toEqual({ tickets: 9, results: 1 })
  })
})

test.describe('#861 — the chances are the engine’s: a rate unit, a rate refused on a Converter, a refused run', () => {
  // Pool P sends Gate G 1 an hour; branch GA goes to A (or through Converter CA), GB to B. Water has rate units on
  // a 1 h step. The numbers against the engine's picks are in src/engine/gateChance.test.ts.
  const pool = (id: string, x: number, y: number, initial = 0) => node(id, 'pool', { activation: 'passive', initial, capacity: null, mode: 'pullAny', resourceType: 'water' }, x, y)
  const flowLine = (id: string, s: string, t: string, flow: string, unit?: string) => {
    const e = res(id, s, t, flow)
    return unit ? { ...e, data: { ...e.data, unit } } : e
  }
  const twoWay = (ga: { flow: string; unit?: string; converter?: boolean }, gb: { flow: string }) =>
    JSON.stringify({
      schema: 'loop-studio/graph/6',
      version: 1,
      nodes: [
        pool('P', 0, 100, 1e6),
        node('G', 'gate', { activation: 'automatic', distribution: 'probabilistic', mode: 'pullAny' }, 220, 100),
        pool('A', 640, 0),
        pool('B', 640, 220),
        ...(ga.converter ? [node('CA', 'converter', { activation: 'automatic', mode: 'pullAny' }, 420, 0)] : []),
      ],
      edges: [
        res('PG', 'P', 'G', '1'),
        ...(ga.converter ? [flowLine('GA', 'G', 'CA', ga.flow), res('CAout', 'CA', 'A', '1')] : [flowLine('GA', 'G', 'A', ga.flow, ga.unit)]),
        res('GB', 'G', 'B', gb.flow),
      ],
      kinds: [{ name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMD', factor: '1', per: 'd' }] }],
      time: { step: { value: 1, unit: 'h' } },
      timetables: [{ id: 't', label: 'Tide', source: 'test', unit: 'CMD', timeUnit: 'h', read: 'hold', after: 'hold', end: '10', points: [['0', '30']] }],
    })
  const choose = (page: Page, nodeId: string | null, edgeId: string | null) =>
    page.evaluate(([n, e]) => (window as unknown as Bridge).__loop.graph.getState().setSelection(n, e), [nodeId, edgeId] as const)
  const said = async (page: Page) => unwrapIsolates(await panel(page).locator('.wb-rel__chanceline').innerText())

  test('a branch with a rate unit is weighed at its engine value: 24 CMD on a 1 h step is 1 against 24', async ({ page }) => {
    await openApp(page)
    await importGraph(page, twoWay({ flow: '24', unit: 'CMD' }, { flow: '24' }))
    await choose(page, 'G', null)
    await expect(panel(page).locator('.wb-rel__row--chance')).toHaveCount(2)
    expect(await rows(page)).toEqual([['A', '24 · 1', '4%'], ['B', '24', '96%']])
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('chance = weight ÷ the sum, 25')
    await choose(page, null, 'GA')
    expect(await said(page)).toBe('Chance 1 ÷ 25 = 4% · of G’s weights in total')
  })

  test('`all` into a Converter is read as 0 by the engine: that branch shows 0 % and the other 100 %', async ({ page }) => {
    await openApp(page)
    await importGraph(page, twoWay({ flow: 'all', converter: true }, { flow: '1' }))
    await choose(page, 'G', null)
    await expect(panel(page).locator('.wb-rel__row--chance')).toHaveCount(2)
    expect(await rows(page)).toEqual([['CA', 'all · 0', '0%'], ['B', '1', '100%']])
  })

  test('a timetable line out of the Gate refuses the run: no chances, and the Gate and the line say so', async ({ page }) => {
    await openApp(page)
    await importGraph(page, twoWay({ flow: '~t' }, { flow: '10' }))
    await expect(page.locator('.pstrip__refused-text')).toContainText('cannot read a timetable')
    await choose(page, 'G', null)
    await expect(panel(page).locator('.wb-rel__sum')).toHaveText('A line out of this Gate can’t run as written, so the run is refused and its chances are not shown.')
    expect(Object.fromEntries((await rows(page)).map(([name, , chance]) => [name, chance]))).toEqual({ A: 'Can’t run', B: '—' })
    await choose(page, null, 'GA')
    expect(await said(page)).toBe('A line out of G can’t run as written, so the run is refused and its chances are not shown.')
  })
})
