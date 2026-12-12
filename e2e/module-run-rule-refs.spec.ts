import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, routesSettled, test } from './support/loop'
import { SAVE_STRUCTURE as SAVE, fileItem, insertStructureFile as insertFile, openFileMenu } from './support/structure'
import { pickTemplate } from './support/workbenchMenus'

// #870 (review M2-5, M2-6) — a run rule's references in File ▸ Save selected structure…
// and File ▸ Insert saved structure…, through the existing refusals.
//   M2-5  On the desalination Template, the Coagulation filter alone (its rule reads the tank
//         `filtered`) and the Delivery pump alone (its rule's 100 % line goes to City) are
//         refused at save, with the reason and no file. Selected with what the rule names,
//         the structure is saved and inserts back.
//   M2-6  A host whose tank unit `L` its water kind does not declare, and a rule reading that
//         tank: a structure that declares `L` is refused at insert, and the document, the
//         selection, the undo history and the run are as they were. A host that declares `L`
//         itself takes the same structure.

test.use({ viewport: { width: 1280, height: 800 } })

type Bridge = { __loop: Record<string, { getState: () => any }> }
const state = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return {
      nodes: g.nodes.length,
      edges: g.edges.length,
      kinds: JSON.stringify(g.kinds),
      selected: g.nodes.filter((n: { selected?: boolean }) => n.selected).map((n: { id: string }) => n.id).sort(),
      past: g.past.length,
      future: g.future.length,
    }
  })

function catchAlerts(page: Page) {
  const seen: string[] = []
  page.on('dialog', (d) => {
    seen.push(d.message())
    void d.accept()
  })
  return seen
}

async function select(page: Page, ids: string[]) {
  await page.evaluate((want) => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    g.onNodesChange(g.nodes.map((n: { id: string }) => ({ id: n.id, type: 'select', selected: want.includes(n.id) })))
  }, ids)
  await expect.poll(async () => (await state(page)).selected).toEqual([...ids].sort())
}

async function desalination(page: Page) {
  await openApp(page)
  await resetAll(page)
  await pickTemplate(page, 'desalination')
  await expect(page.locator('.react-flow__node[data-id="filter"]')).toBeVisible()
  await routesSettled(page)
}

async function refusedAtSave(page: Page, ids: string[], ref: string) {
  const alerts = catchAlerts(page)
  await desalination(page)
  await select(page, ids)
  const before = await state(page)
  const noDownload = page.waitForEvent('download', { timeout: 1500 }).then(() => 'downloaded', () => 'none')
  await openFileMenu(page)
  await fileItem(page, SAVE).click()
  await expect.poll(() => alerts.length).toBe(1)
  expect(alerts[0]).toBe(`This selection references nodes outside it (${ref}). Widen the selection to include them, or deselect the referencing node.`)
  expect(await noDownload).toBe('none')
  expect(await state(page)).toEqual(before)
}

test('M2-5: the Coagulation filter alone is refused at save, naming its tank; nothing is written', async ({ page }) => {
  await refusedAtSave(page, ['filter'], 'filter → filtered')
})

test('M2-5: the Delivery pump alone is refused at save, naming its 100 % line; nothing is written', async ({ page }) => {
  await refusedAtSave(page, ['dpump'], 'dpump → e_dpump_city')
})

test('M2-5 control: the Coagulation filter with its tank is saved and inserts back', async ({ page }) => {
  const alerts = catchAlerts(page)
  await desalination(page)
  await select(page, ['filter', 'filtered'])
  const download = page.waitForEvent('download')
  await openFileMenu(page)
  await fileItem(page, SAVE).click()
  // the Template has saved frames: the notice that they are not included comes first
  await page.getByRole('button', { name: 'Continue' }).click()
  const text = readFileSync((await (await download).path())!, 'utf8')
  const doc = JSON.parse(text) as { nodes: { id: string; data: { run?: { tank?: string } } }[] }
  expect(doc.nodes.map((n) => n.id).sort()).toEqual(['filter', 'filtered'])
  expect(doc.nodes.find((n) => n.id === 'filter')!.data.run?.tank).toBe('filtered')
  const before = await state(page)
  await insertFile(page, text)
  await expect.poll(async () => (await state(page)).nodes).toBe(before.nodes + 2)
  expect(alerts).toEqual([])
})

const node = (id: string, kind: string, x: number, extra: Record<string, unknown>) => ({ id, type: kind, position: { x, y: 0 }, data: { kind, label: id, activation: 'automatic', mode: 'pullAny', ...extra } })
/** a Source fills `sig` (unit L) by 100 a step; ro's rule reads sig (500 / 1000, fill) */
const plant = (units: { name: string; factor: string }[]) =>
  JSON.stringify({
    schema: 'loop-studio/graph/6',
    version: 1,
    nodes: [
      node('src', 'source', 0, { mode: 'pushAny' }),
      node('sig', 'pool', 200, { activation: 'passive', initial: 0, capacity: null, resourceType: 'water', unit: 'L' }),
      node('tank', 'pool', 0, { activation: 'passive', initial: 1000000, capacity: null, resourceType: 'water' }),
      node('ro', 'converter', 400, { run: { tank: 'sig', level: '500', band: '1000', side: 'fill' } }),
      node('store', 'pool', 600, { activation: 'passive', initial: 0, capacity: null, resourceType: 'water' }),
    ],
    edges: [
      { id: 'fill', type: 'loop', source: 'src', target: 'sig', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '100' } },
      { id: 'feed', type: 'loop', source: 'tank', target: 'ro', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '10' } },
      { id: 'product', type: 'loop', source: 'ro', target: 'store', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '10' } },
    ],
    kinds: [{ name: 'water', conserved: false, baseUnit: 'm³', units, rateUnits: [] }],
  })
const structureWithL = JSON.stringify({
  schema: 'loop-studio/graph/4',
  version: 1,
  nodes: [{ id: 'm', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Extra tank', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny', resourceType: 'water' } }],
  edges: [],
  kinds: [{ name: 'water', conserved: false, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }], rateUnits: [] }],
})

/** Reset, two Steps; the step and Store's amount */
async function twoSteps(page: Page) {
  await page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().reset())
  for (let i = 1; i <= 2; i++) {
    await page.getByRole('button', { name: 'Advance one step', exact: true }).click()
    await page.waitForFunction((n) => (window as unknown as Bridge).__loop.sim.getState().stepIndex === n, i)
  }
  return page.evaluate(() => {
    const s = (window as unknown as Bridge).__loop.sim.getState()
    const values = (s.values ?? s.head.values) as Record<string, number>
    return { step: s.stepIndex as number, store: values.store }
  })
}

test('M2-6: a structure that would make the rule read its tank in L is refused; document, selection, undo and run stay', async ({ page }) => {
  const alerts = catchAlerts(page)
  await openApp(page)
  await resetAll(page)
  await importGraph(page, plant([]))
  await expect(page.locator('.react-flow__node[data-id="ro"]')).toBeVisible()
  expect(await twoSteps(page)).toEqual({ step: 2, store: 9 })
  await select(page, ['ro'])
  const before = await state(page)
  await insertFile(page, structureWithL)
  await expect.poll(() => alerts.length).toBe(1)
  expect(alerts[0]).toBe('Could not insert the structure\nThe structure was not inserted, because it would change what these fields move: ro.run.level, ro.run.band.')
  expect(await state(page)).toEqual(before)
  expect(await twoSteps(page)).toEqual({ step: 2, store: 9 })
})

test('M2-6 control: a host that declares L itself takes the same structure, and the run is unchanged', async ({ page }) => {
  const alerts = catchAlerts(page)
  await openApp(page)
  await resetAll(page)
  await importGraph(page, plant([{ name: 'L', factor: '0.001' }]))
  await expect(page.locator('.react-flow__node[data-id="ro"]')).toBeVisible()
  const run = await twoSteps(page)
  const before = await state(page)
  await insertFile(page, structureWithL)
  await expect.poll(async () => (await state(page)).nodes).toBe(before.nodes + 1)
  expect((await state(page)).past).toBe(before.past + 1)
  expect(alerts).toEqual([])
  expect(await twoSteps(page)).toEqual(run)
})
