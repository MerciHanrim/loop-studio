import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, test } from './support/loop'
import { keepPanelDetailsOpen } from './support/panel'

// #632 part 6 — the Inspector's two whole-graph findings follow every change they read. The kind finding (a
// Pool's conflict, `kindFindings`) and the resource-type mismatch note (`resourceTypeMismatches`) are worked out
// for the whole graph and shown for what is selected. These tests change what the two read, through the
// Inspector and the Undo button, and read the notes again: an edit of the connection (its `data` replaced),
// an edit of the Pool (its `data` replaced), a node deleted with its connection, the selection changed, and
// each Undo. A move changes no input, and the notes stay. Written and run on main before the two
// computations were keyed on their inputs, and run again after.
//
// One small document at loop-model/3 (kinds read): a water Pool whose connection is marked juice, as in
// inspector-kind-label.spec.ts. On the Pool the conflict is a kind finding; on the connection it is the
// mismatch note.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const doc = JSON.stringify({
  schema: 'loop-studio/graph/3',
  version: 1,
  layoutVersion: 1,
  kinds: [{ name: 'water', conserved: false }, { name: 'juice', conserved: false }],
  nodes: [
    { id: 'T', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny', resourceType: 'water' } },
    { id: 'D', type: 'drain', position: { x: 300, y: 0 }, data: { kind: 'drain', label: 'Tap', activation: 'automatic', mode: 'pullAny' } },
  ],
  edges: [{ id: 'e', source: 'T', target: 'D', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1', resourceType: 'juice' } }],
})

const inspector = (page: Page) => page.locator('aside.inspector')
const select = (page: Page, node: string | null, edge: string | null) =>
  page.evaluate(([n, e]) => (window as unknown as Bridge).__loop.graph.getState().setSelection(n, e), [node, edge] as const)
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).click()
const kindFinding = (page: Page) => inspector(page).locator('[data-kind-finding="conflict"]')
const mismatchNote = (page: Page) => inspector(page).getByText(/^Type mismatch: .*\.$/)
const resourceType = (page: Page) => inspector(page).getByLabel('Resource type', { exact: true })

/** the conflict as the document opens: the kind finding on the Pool, the mismatch note on the connection */
async function expectConflict(page: Page, shown: boolean) {
  await select(page, 'T', null)
  await expect(kindFinding(page), 'the Pool').toHaveCount(shown ? 1 : 0)
  await select(page, null, 'e')
  await expect(inspector(page).getByRole('textbox', { name: 'Flow', exact: true })).toBeVisible()
  await expect(mismatchNote(page), 'the connection').toHaveCount(shown ? 1 : 0)
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await importGraph(page, doc)
  await keepPanelDetailsOpen(page)
})

test('a selection change shows the findings of what is selected now', async ({ page }) => {
  await select(page, 'T', null)
  await expect(kindFinding(page)).toBeVisible()
  await select(page, null, 'e')
  await expect(mismatchNote(page)).toBeVisible()
  await expect(kindFinding(page)).toHaveCount(0)
  await select(page, 'D', null)
  await expect(inspector(page).getByLabel('Label', { exact: true })).toHaveValue('Tap')
  await expect(kindFinding(page)).toHaveCount(0)
  await expect(mismatchNote(page)).toHaveCount(0)
  await select(page, 'T', null)
  await expect(kindFinding(page)).toBeVisible()
})

test('an edit of the connection (its data replaced) clears both, and Undo brings both back', async ({ page }) => {
  await select(page, null, 'e')
  await resourceType(page).fill('water')
  await expect(mismatchNote(page)).toHaveCount(0)
  await expectConflict(page, false)
  await undo(page)
  await expectConflict(page, true)
})

test('an edit of the Pool (its data replaced) clears both, and Undo brings both back', async ({ page }) => {
  await select(page, 'T', null)
  await resourceType(page).fill('juice')
  await expect(kindFinding(page)).toHaveCount(0)
  await expectConflict(page, false)
  await undo(page)
  await expectConflict(page, true)
})

test('deleting the other end takes the connection and the Pool\'s finding with it, and Undo brings both back', async ({ page }) => {
  await select(page, 'D', null)
  await inspector(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().edges.length)).toBe(0)
  await select(page, 'T', null)
  await expect(inspector(page).getByLabel('Label', { exact: true })).toHaveValue('Tank')
  await expect(kindFinding(page)).toHaveCount(0)
  await undo(page)
  await expectConflict(page, true)
})

test('a move changes nothing the findings read, and they stay', async ({ page }) => {
  await select(page, 'T', null)
  await expect(kindFinding(page)).toBeVisible()
  const node = page.locator('.react-flow__node[data-id="T"]')
  const box = (await node.boundingBox())!
  const before = await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.find((n: any) => n.id === 'T').position)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width / 2 + i * 8, box.y + box.height / 2 + i * 4)
  await page.mouse.up()
  const after = await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.find((n: any) => n.id === 'T').position)
  expect(after).not.toEqual(before)
  await expect(kindFinding(page)).toBeVisible()
  await expectConflict(page, true)
})
