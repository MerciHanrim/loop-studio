import type { Page } from '@playwright/test'
import { unwrapIsolates } from '../src/i18n/bidiIsolate'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// #856 — a flow the engine would run as 1 in place of what it says (`1e3`, `-2`, `.5`, `abc` in the base unit) stops
// the run before it starts, with the reason in the run bar and under the Inspector's Flow field. `1e3` with a unit
// that converts it (`1e3 L`, 1 m³) runs. The rule tables are src/model/flowValue.test.ts; this is the real page.

type Bridge = { __loop: Record<string, { getState: () => any }> }

function doc(inFlow: string, outFlow: string, inUnit?: string): string {
  return JSON.stringify({
    schema: 'loop-studio/graph/4',
    version: 1,
    nodes: [
      { id: 'tank', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 100000, capacity: null, mode: 'pullAny', resourceType: 'water' } },
      { id: 'conv', type: 'converter', position: { x: 300, y: 0 }, data: { kind: 'converter', label: 'Plant', activation: 'automatic', mode: 'pullAny' } },
      { id: 'store', type: 'pool', position: { x: 600, y: 0 }, data: { kind: 'pool', label: 'Store', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny', resourceType: 'water' } },
    ],
    edges: [
      { id: 'in', source: 'tank', target: 'conv', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: inFlow, ...(inUnit ? { unit: inUnit } : {}) } },
      { id: 'out', source: 'conv', target: 'store', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: outFlow } },
    ],
    kinds: [{ name: 'water', conserved: true, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }],
    time: { step: { value: 1, unit: 'h' } },
  })
}

async function open(page: Page, json: string) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, json)
}

const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true })
const refusal = (page: Page) => page.locator('.pstrip__refused-text')
const flowField = (page: Page) => page.locator('aside.inspector').getByRole('textbox', { name: 'Flow', exact: true })
const flowNote = (page: Page) => page.locator('aside.inspector [data-flow-refusal]')
const values = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().values as Record<string, number>)
const stepOnce = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().advance())
const selectLine = (page: Page, id: string) => page.evaluate((e) => (window as unknown as Bridge).__loop.graph.getState().setSelection(null, e), id)
const text = async (l: ReturnType<Page['locator']>) => unwrapIsolates(await l.innerText())

test('a file with `1e3` opens refused: the run bar names the line and what to write, Play is off, and Step moves nothing', async ({ page }) => {
  await open(page, doc('1e3', '1000'))
  await expect(refusal(page)).toBeVisible()
  expect(await text(refusal(page))).toBe('Can’t run: the flow 1e3 from Tank to Plant is not a number the run reads, so it would run as 1. Write 1000.')
  await expect(play(page)).toBeDisabled()
  await stepOnce(page)
  expect(await values(page)).toEqual({ tank: 100000, store: 0 })

  // Show selects the line, and the Inspector says the same under its Flow field
  await page.locator('.pstrip__refused-show').click()
  await expect(flowNote(page)).toHaveAttribute('data-flow-refusal', 'plain')
  expect(await text(flowNote(page))).toBe(await text(refusal(page)))
})

test('a file with `1e3 L` runs: nothing refused, and a step moves 1 m³', async ({ page }) => {
  await open(page, doc('1e3', '1', 'L'))
  await expect(play(page)).toBeEnabled()
  await expect(refusal(page)).toHaveCount(0)
  await selectLine(page, 'in')
  await expect(flowField(page)).toHaveValue('1e3')
  await expect(flowNote(page)).toHaveCount(0)
  await stepOnce(page)
  await expect.poll(() => values(page)).toEqual({ tank: 99999, store: 1 })
})

test('typing `1e3`, then `-2`, then `1000` in the Flow field: the note and the refusal follow, and typing is never blocked', async ({ page }) => {
  await open(page, doc('1000', '1000'))
  await expect(play(page)).toBeEnabled()
  await selectLine(page, 'in')

  await flowField(page).fill('1e3')
  await expect(flowField(page)).toHaveValue('1e3')
  await expect(flowNote(page)).toHaveAttribute('data-flow-refusal', 'plain')
  await expect(play(page)).toBeDisabled()

  await flowField(page).fill('-2')
  await expect(flowField(page)).toHaveValue('-2')
  await expect(flowNote(page)).toHaveAttribute('data-flow-refusal', 'negative')
  expect(await text(flowNote(page))).toBe('Can’t run: the flow -2 from Tank to Plant is negative. A flow is 0 or more.')
  // the note describes the field and is not part of its name (the field is still found by the name `Flow`)
  await expect(flowField(page)).toHaveAccessibleDescription(/is negative\. A flow is 0 or more\./)
  await expect(play(page)).toBeDisabled()

  await flowField(page).fill('1000')
  await expect(flowNote(page)).toHaveCount(0)
  await expect(play(page)).toBeEnabled()
  await stepOnce(page)
  await expect.poll(() => values(page)).toEqual({ tank: 99000, store: 1000 })
})

test('text that is no number, share, range or reference is refused the same way', async ({ page }) => {
  await open(page, doc('abc', '1'))
  await expect(refusal(page)).toBeVisible()
  expect(await text(refusal(page))).toBe('Can’t run: the flow abc from Tank to Plant is not a number, a share, a range or a reference, so it would run as 1.')
  await expect(play(page)).toBeDisabled()
})
