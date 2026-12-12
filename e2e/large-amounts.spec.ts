import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// #869 (review findings E2-2 and M2-4) — what a person sees when an amount reaches the largest
// number a run can compute (about 1.8e308). Before: Step did nothing and Play stayed "running"
// at the same step, with the error only in the console; a water Pool of 1e306 m³ shown in
// litres blanked the whole page (the Timeline's axis threw). Now the step is refused whole and
// the run bar says which Pool, Play stops there, and the Timeline names a Pool it cannot draw.

type Bridge = {
  __loop: {
    sim: { getState: () => { stepIndex: number; status: string; values: Record<string, number> | null; series: unknown[] } }
    viewUnits: { getState: () => { setViewUnit: (kind: string, unit: string) => void } }
  }
}
const sim = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as Bridge).__loop.sim.getState()
    return { step: s.stepIndex, status: s.status, vault: s.values?.vault ?? null, points: s.series.length }
  })

// Mint adds 1e308 to the Vault each step: step 1 runs, step 2 would pass the largest double
const MINT = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'mint', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Mint', activation: 'automatic', mode: 'pushAny' } },
    { id: 'vault', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'Vault', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  ],
  edges: [{ id: 'e', type: 'loop', source: 'mint', target: 'vault', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: `1${'0'.repeat(308)}` } }],
})
// a water Pool in m³, shown in L (factor 0.001): 1e306 m³ is 1e309 L, past the largest double
const water = (initial: number) =>
  JSON.stringify({
    schema: 'loop-studio/graph/4',
    version: 1,
    nodes: [
      { id: 'tank', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'automatic', initial, capacity: null, mode: 'pushAny', resourceType: 'water' } },
      { id: 'out', type: 'drain', position: { x: 320, y: 0 }, data: { kind: 'drain', label: 'Outlet', activation: 'automatic', mode: 'pullAny' } },
    ],
    edges: [{ id: 'e', source: 'tank', target: 'out', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } }],
    kinds: [{ name: 'water', conserved: true, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }], rateUnits: [] }],
    time: { step: { value: 1, unit: 'h' } },
  })

const errorsOf = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}
const REFUSED = /The step did not run: .*Vault.* would hold more than the largest number a run can compute\. Nothing moved\./

test.describe('#869 — an amount past the largest double', () => {
  test('Play stops at the refused step; the step, the Vault and the Timeline stay; the run bar names the Vault', async ({ page }) => {
    const errors = errorsOf(page)
    await openApp(page)
    await resetAll(page)
    await importGraph(page, MINT)
    await page.getByRole('button', { name: 'Play' }).first().click()
    await expect.poll(async () => (await sim(page)).status, { timeout: 15_000 }).toBe('paused')
    expect(await sim(page)).toEqual({ step: 1, status: 'paused', vault: 1e308, points: 2 })
    await expect(page.getByTestId('run-diagnostics')).toContainText(REFUSED)
    expect(errors).toEqual([])
  })

  test('Step at the refusal stays at the same step and says why', async ({ page }) => {
    const errors = errorsOf(page)
    await openApp(page)
    await resetAll(page)
    await importGraph(page, MINT)
    const step = page.getByRole('button', { name: 'Advance one step' }).first()
    await step.click()
    await expect.poll(async () => (await sim(page)).step).toBe(1)
    await step.click()
    await expect(page.getByTestId('run-diagnostics')).toContainText(REFUSED)
    expect(await sim(page)).toEqual({ step: 1, status: 'paused', vault: 1e308, points: 2 })
    expect(errors).toEqual([])
  })

  test('a water Pool of 1e306 m³ shown in L: the page stays, the Timeline names the Pool it cannot draw', async ({ page }) => {
    const errors = errorsOf(page)
    await openApp(page)
    await resetAll(page)
    await importGraph(page, water(1e306))
    await page.evaluate(() => (window as unknown as Bridge).__loop.viewUnits.getState().setViewUnit('water', 'L'))
    await page.getByRole('button', { name: 'Advance one step' }).first().click()
    await expect.poll(async () => (await sim(page)).step).toBe(1)
    // (the label and the unit are bidi-isolated: U+2068 … U+2069)
    await expect(page.getByTestId('timeline-over-range')).toHaveText(/^⁨Tank⁩ is too large to draw in ⁨L⁩, so it is left off the chart\.$/)
    await expect(page.locator('.react-flow__node')).toHaveCount(2)
    await expect(page.locator('.timeline__line')).toHaveCount(0) // not drawn at the top of the axis
    expect(await page.locator('.timeline__svg [y1="NaN"], .timeline__svg [y="NaN"]').count()).toBe(0)
    expect(errors).toEqual([])
  })

  test('control: 1e305 m³ in L is drawn, with no note', async ({ page }) => {
    const errors = errorsOf(page)
    await openApp(page)
    await resetAll(page)
    await importGraph(page, water(1e305))
    await page.evaluate(() => (window as unknown as Bridge).__loop.viewUnits.getState().setViewUnit('water', 'L'))
    await page.getByRole('button', { name: 'Advance one step' }).first().click()
    await expect.poll(async () => (await sim(page)).step).toBe(1)
    await expect(page.locator('.timeline__line')).toHaveCount(1)
    await expect(page.getByTestId('timeline-over-range')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
