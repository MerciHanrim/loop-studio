import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { pressViewRow } from './support/workbenchMenus'

// #854 — what the Filter hides is not selected or deleted from the canvas
// (Lumi, 2026-12-10: A, B1, C, D). Through the real Filter panel: a selected node
// or connection leaves the selection when it is hidden and the Delete key leaves
// it; the `]` / `[` walk and the Pan tool pass over it; a hidden node picked in
// the Model list stays picked, the Inspector says it is hidden, and only the
// Inspector's own Delete button removes it. Each test also deletes a DRAWN node
// with the key, so the key's own path is seen to run.

const G = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
    { id: 'pool', type: 'pool', position: { x: 400, y: 200 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    { id: 'drain', type: 'drain', position: { x: 0, y: 300 }, data: { kind: 'drain', label: 'D', activation: 'automatic', mode: 'pullAny' } },
  ],
  edges: [
    { id: 'e', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '2' } },
    { id: 'e2', type: 'loop', source: 'src', target: 'drain', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
  ],
})

type Bridge = { __loop: { graph: { getState: () => any }; autosave: { flush: () => void } } }

/** the store's elements, a `*` on each selected one, and the Inspector's pick */
const graph = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return {
      nodes: (g.nodes as { id: string; selected?: boolean }[]).map((n) => `${n.id}${n.selected ? '*' : ''}`),
      edges: (g.edges as { id: string; selected?: boolean }[]).map((e) => `${e.id}${e.selected ? '*' : ''}`),
      node: g.selectedNodeId as string | null,
      edge: g.selectedEdgeId as string | null,
    }
  })

/** the node ids of the autosaved document, after the pending save is written */
const saved = async (page: Page) => {
  await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.flush())
  return page.evaluate(() => {
    const raw = localStorage.getItem('loop-studio:graph:v1')
    return raw ? (JSON.parse(raw).nodes as { id: string }[]).map((n) => n.id) : null
  })
}

async function hide(page: Page, group: 'Node kind' | 'Edge type', name: RegExp) {
  await pressViewRow(page, 'filter')
  await page.locator('fieldset', { hasText: group }).getByRole('checkbox', { name }).check()
  await page.getByRole('button', { name: 'Close the filter panel' }).click()
}

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)

/** the key's own path: a drawn, selected node is deleted with the Filter on */
async function deleteDrawnDrain(page: Page) {
  await node(page, 'drain').click()
  await expect.poll(async () => (await graph(page)).node).toBe('drain')
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await graph(page)).nodes).not.toContain('drain')
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, G)
})

test('a selected node the Filter hides leaves the selection, and the Delete key leaves it', async ({ page }) => {
  await node(page, 'pool').click()
  await expect.poll(async () => (await graph(page)).node).toBe('pool')
  await hide(page, 'Node kind', /Pool/)
  await expect(node(page, 'pool')).toBeHidden()
  await expect.poll(async () => graph(page)).toEqual({ nodes: ['src', 'pool', 'drain'], edges: ['e', 'e2'], node: null, edge: null })
  await expect(page.locator('[data-inspector-hidden]')).toHaveCount(0)
  await page.keyboard.press('Delete')
  expect(await saved(page)).toEqual(['src', 'pool', 'drain'])
  await deleteDrawnDrain(page)
  expect(await saved(page)).toEqual(['src', 'pool'])
})

test('a selected connection the Filter hides leaves the selection, and the Delete key leaves it', async ({ page }) => {
  await page.locator('.react-flow__edge[data-id="e2"] .react-flow__edge-interaction').click({ force: true })
  await expect.poll(async () => (await graph(page)).edge).toBe('e2')
  await hide(page, 'Edge type', /Resource/)
  await expect.poll(async () => graph(page)).toEqual({ nodes: ['src', 'pool', 'drain'], edges: ['e', 'e2'], node: null, edge: null })
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await graph(page)).edges).toEqual(['e', 'e2'])
  await deleteDrawnDrain(page)
  // the drain's connection goes with it; the hidden one to the Pool stays
  await expect.poll(async () => (await graph(page)).edges).toEqual(['e'])
})

test('the ] walk steps over a hidden node', async ({ page }) => {
  await hide(page, 'Node kind', /Pool/)
  await node(page, 'src').click()
  await expect.poll(async () => (await graph(page)).node).toBe('src')
  await page.keyboard.press(']')
  await expect.poll(async () => (await graph(page)).node).toBe('drain')
  // the Drain is the Source's only drawn neighbour, so the walk stays on it (it
  // went on to the hidden Pool before #854, and Delete then removed the Pool)
  await page.keyboard.press(']')
  const g = await graph(page)
  expect(g.node).toBe('drain')
  expect(g.nodes).toEqual(['src', 'pool', 'drain*'])
  await page.keyboard.press('[')
  expect((await graph(page)).node).toBe('drain')
})

test('the Pan tool does not pick a hidden node where it lies', async ({ page }) => {
  const box = (await node(page, 'pool').boundingBox())!
  await hide(page, 'Node kind', /Pool/)
  await page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Pan', exact: true }).click()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  const g = await graph(page)
  expect(g.node).toBeNull()
  expect(g.nodes).toEqual(['src', 'pool', 'drain'])
  await page.keyboard.press('Delete')
  expect(await saved(page)).toEqual(['src', 'pool', 'drain'])
  // the tool still picks a drawn node
  const d = (await node(page, 'drain').boundingBox())!
  await page.mouse.click(d.x + d.width / 2, d.y + d.height / 2)
  await expect.poll(async () => (await graph(page)).node).toBe('drain')
})

test('a hidden node picked in the Model list: the Inspector says so, the key leaves it, the Inspector button removes it', async ({ page }) => {
  await hide(page, 'Node kind', /Pool/)
  await page.locator('.wb-row[data-node="pool"]').click()
  await expect.poll(async () => (await graph(page)).node).toBe('pool')
  const note = page.locator('.inspector [data-inspector-hidden="node"]')
  await expect(note).toHaveText('Filters hide this from the canvas, so the Delete key leaves it alone. The Delete button above removes it.')
  // the key, with the focus on the list row and then on a drawn node
  await page.keyboard.press('Delete')
  await node(page, 'src').focus()
  await page.keyboard.press('Delete')
  expect(await saved(page)).toEqual(['src', 'pool', 'drain'])
  expect((await graph(page)).node).toBe('pool')
  await page.locator('.inspector').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => (await graph(page)).nodes).toEqual(['src', 'drain'])
  expect(await saved(page)).toEqual(['src', 'drain'])
})
