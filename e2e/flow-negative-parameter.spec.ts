import type { Page } from '@playwright/test'
import { unwrapIsolates } from '../src/i18n/bidiIsolate'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// #895 — a flow that reads a Parameter holding a negative value is refused before the run, as the literal `-2` is
// (#856). The Parameter may still hold the value. The Inspector shows the value the Parameter holds, marked, with
// the refusal directly after it; a probabilistic Gate with such a line out of it shows no chances. The rule tables
// are in src/model/flowValue.test.ts and src/engine/gateChance.test.ts; this is the real page.

type Bridge = { __loop: Record<string, { getState: () => any }> }

/** a Pool of 100 drained over `@p` (loop-model/2) */
const drained = (value: number) =>
  JSON.stringify({
    schema: 'loop-studio/graph/2',
    version: 1,
    nodes: [
      { id: 'p', type: 'parameter', position: { x: 0, y: 200 }, data: { kind: 'parameter', label: 'Rate', value } },
      { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'From', activation: 'passive', initial: 100, capacity: null, mode: 'pullAny' } },
      { id: 'b', type: 'drain', position: { x: 300, y: 0 }, data: { kind: 'drain', label: 'To', activation: 'automatic', mode: 'pullAny' } },
    ],
    edges: [{ id: 'e', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '@p' } }],
  })

/** a probabilistic Gate with two lines out: `@w` (a Parameter holding `w`) and `3` */
const roll = (w: number) =>
  JSON.stringify({
    schema: 'loop-studio/graph/2',
    version: 1,
    nodes: [
      { id: 'w', type: 'parameter', position: { x: 0, y: 300 }, data: { kind: 'parameter', label: 'Weight', value: w } },
      { id: 'tickets', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tickets', activation: 'passive', initial: 10, capacity: null, mode: 'pullAny' } },
      { id: 'roll', type: 'gate', position: { x: 250, y: 0 }, data: { kind: 'gate', label: 'Roll', activation: 'automatic', distribution: 'probabilistic', mode: 'pullAny' } },
      { id: 'rare', type: 'pool', position: { x: 500, y: -100 }, data: { kind: 'pool', label: 'Rare', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
      { id: 'common', type: 'pool', position: { x: 500, y: 100 }, data: { kind: 'pool', label: 'Common', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    ],
    edges: [
      { id: 'e_in', source: 'tickets', target: 'roll', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } },
      { id: 'e_rare', source: 'roll', target: 'rare', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '@w' } },
      { id: 'e_common', source: 'roll', target: 'common', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '3' } },
    ],
  })

async function open(page: Page, json: string) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, json)
}

const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true })
const runBar = (page: Page) => page.locator('.pstrip__refused-text')
const insp = (page: Page) => page.locator('aside.inspector')
const flowNote = (page: Page) => insp(page).locator('[data-flow-refusal]')
const select = (page: Page, node: string | null, edge: string | null) => page.evaluate(([n, e]) => (window as unknown as Bridge).__loop.graph.getState().setSelection(n, e), [node, edge] as const)
const values = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().values as Record<string, number>)
const stepOnce = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().advance())
const text = async (l: ReturnType<Page['locator']>) => unwrapIsolates(await l.innerText())
const REFUSED = (v: string) => `Can’t run: the flow @p from From to To reads the Parameter Rate, which is ${v}. A flow is 0 or more.`

test('a file with p = -2 opens refused: the run bar names the line and the value, Play is off, and Step moves nothing', async ({ page }) => {
  await open(page, drained(-2))
  await expect(runBar(page)).toBeVisible()
  expect(await text(runBar(page))).toBe(REFUSED('-2'))
  await expect(play(page)).toBeDisabled()
  await stepOnce(page)
  expect(await values(page)).toEqual({ a: 100 })
})

test('the Flow field shows the value the Parameter holds, marked, with the refusal right after it (not “= 1”)', async ({ page }) => {
  await open(page, drained(-2))
  await select(page, null, 'e')
  const preview = insp(page).locator('.inspector__note--warn', { hasText: '= -2' })
  await expect(preview).toHaveCount(1)
  await expect(insp(page).getByText('= 1', { exact: false })).toHaveCount(0)
  await expect(flowNote(page)).toHaveAttribute('data-flow-refusal', 'negativeParam')
  expect(await text(flowNote(page))).toBe(REFUSED('-2'))
  // the reference hint gives way, so nothing stands between the value and the refusal
  await expect(insp(page).getByText('A parameter reference is kept by id', { exact: false })).toHaveCount(0)
  const between = await page.evaluate(() => {
    const notes = [...document.querySelectorAll('aside.inspector .inspector__note')]
    const at = notes.findIndex((n) => n.textContent?.includes('= -2'))
    return notes[at + 1]?.getAttribute('data-flow-refusal') ?? null
  })
  expect(between).toBe('negativeParam')
})

test('typing -3 in the Parameter’s Value field keeps -3 and refuses the run; 2 lifts it and a step moves 2', async ({ page }) => {
  await open(page, drained(2))
  await expect(play(page)).toBeEnabled()
  await select(page, 'p', null)
  const value = insp(page).getByRole('spinbutton', { name: 'Value', exact: true }).or(insp(page).getByRole('textbox', { name: 'Value', exact: true })).first()
  await value.fill('-3')
  await value.blur()
  await expect(play(page)).toBeDisabled()
  expect(await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.find((n: any) => n.id === 'p').data.value)).toBe(-3)
  expect(await text(runBar(page))).toBe(REFUSED('-3'))
  await value.fill('2')
  await value.blur()
  await expect(play(page)).toBeEnabled()
  await expect(runBar(page)).toHaveCount(0)
  await stepOnce(page)
  await expect.poll(() => values(page)).toEqual({ a: 98 })
})

test('a Gate with a line out of it that reads a negative Parameter shows no chances and names the refused line; a weight of 1 shows them', async ({ page }) => {
  await open(page, roll(-2))
  await select(page, 'roll', null)
  const panel = page.locator('.app__body > :last-child')
  const rows = () =>
    panel.locator('.wb-rel__row--chance').evaluateAll((els) => els.map((e) => [e.querySelector('.wb-rel__name')!.textContent, e.querySelector('.wb-rel__chance')!.textContent]))
  await expect(panel.locator('.wb-rel__sum')).toHaveText('A line out of this Gate can’t run as written, so the run is refused and its chances are not shown.')
  expect(Object.fromEntries(await rows())).toEqual({ Rare: 'Can’t run', Common: '—' })
  // the line itself says the same in its one-sentence account
  await select(page, null, 'e_rare')
  expect(unwrapIsolates(await panel.locator('.wb-rel__chanceline').innerText())).toBe('A line out of Roll can’t run as written, so the run is refused and its chances are not shown.')

  // #904: the Gate's own refused line keeps its own words alone, without the line for a run refused elsewhere
  await select(page, 'roll', null)
  await expect(panel.locator('[data-gate-run-refused]')).toHaveCount(0)

  // the control: the same Gate with the Parameter at 1 has its chances, 1 ÷ 4 and 3 ÷ 4, and the run is not refused
  await open(page, roll(1))
  await select(page, 'roll', null)
  expect(Object.fromEntries(await rows())).toEqual({ Rare: '25%', Common: '75%' })
  await expect(panel.locator('.wb-rel__sum')).toHaveText(['chance = weight ÷ the sum, 4'])
  await expect(panel.locator('[data-gate-run-refused]')).toHaveCount(0)
})

// #904 — a run refused by a line elsewhere: the Gate keeps its weights and chances, and one line under them says
// no result is picked this step; it goes when the refusal does
const RUN_REFUSED = 'The run is refused, so no result is picked this step.'

/** `roll(1)` with Q → R at flow `q`, away from the Gate */
const rollAndLine = (q: string) => {
  const doc = JSON.parse(roll(1))
  doc.nodes.push(
    { id: 'q', type: 'pool', position: { x: 0, y: 500 }, data: { kind: 'pool', label: 'Q', activation: 'passive', initial: 10, capacity: null, mode: 'pullAny' } },
    { id: 'r', type: 'pool', position: { x: 300, y: 500 }, data: { kind: 'pool', label: 'R', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  )
  doc.edges.push({ id: 'e_qr', source: 'q', target: 'r', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: q } })
  return JSON.stringify(doc)
}

test('#904 — a flow refused elsewhere: the Gate keeps 25% / 75% and its sum, with the run-refused line under them; fixing the flow takes the line away', async ({ page }) => {
  await open(page, rollAndLine('-2'))
  await expect(runBar(page)).toBeVisible()
  await select(page, 'roll', null)
  const panel = page.locator('.app__body > :last-child')
  const rows = () =>
    panel.locator('.wb-rel__row--chance').evaluateAll((els) => els.map((e) => [e.querySelector('.wb-rel__name')!.textContent, e.querySelector('.wb-rel__chance')!.textContent]))
  expect(Object.fromEntries(await rows())).toEqual({ Rare: '25%', Common: '75%' })
  await expect(panel.locator('.wb-rel__sum')).toHaveText(['chance = weight ÷ the sum, 4', RUN_REFUSED])
  // a line of the Gate keeps its chance sentence
  await select(page, null, 'e_common')
  expect(unwrapIsolates(await panel.locator('.wb-rel__chanceline').innerText())).toBe('Chance 3 ÷ 4 = 75% · of Roll’s weights in total')

  await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().setEdgeData('e_qr', { kind: 'resource', flow: '2' }))
  await expect(runBar(page)).toHaveCount(0)
  await select(page, 'roll', null)
  await expect(panel.locator('[data-gate-run-refused]')).toHaveCount(0)
  await expect(panel.locator('.wb-rel__sum')).toHaveText(['chance = weight ÷ the sum, 4'])
})

test('#904 — paths that split and meet again elsewhere refuse the run: the Gate shows the same line under its chances', async ({ page }) => {
  await open(page, roll(1))
  // a split that rejoins (simStore.refusals.test G4), built far below the Gate
  await page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState
    const before = new Set(g().nodes.map((n: { id: string }) => n.id))
    ;['pool', 'pool', 'pool', 'gate', 'gate', 'gate', 'converter'].forEach((k, i) => g().addNodeAt(k, { x: i * 200, y: 900 }))
    const fresh = g().nodes.filter((n: { id: string }) => !before.has(n.id))
    const of = (kind: string) => fresh.filter((n: { data: { kind: string } }) => n.data.kind === kind).map((n: { id: string }) => n.id)
    const [a, x, y] = of('pool')
    const [g0, g1, g2] = of('gate')
    const [c] = of('converter')
    for (const [s, t] of [[a, g0], [g0, g1], [g0, g2], [g1, c], [g1, y], [g2, c], [c, x]]) g().onConnect({ source: s, target: t, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
  })
  await expect(runBar(page)).toBeVisible()
  await expect(play(page)).toBeDisabled()
  await select(page, 'roll', null)
  const panel = page.locator('.app__body > :last-child')
  await expect(panel.locator('.wb-rel__sum')).toHaveText(['chance = weight ÷ the sum, 4', RUN_REFUSED])
})
