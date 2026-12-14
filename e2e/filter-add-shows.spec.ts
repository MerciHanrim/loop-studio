import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { insertStructureFile } from './support/structure'
import { pressViewRow } from './support/workbenchMenus'

// #892 (Lumi, 2026-12-14: D1–D4) — adding a node of a kind the Filter hid made it hidden: selected, drawn
// nowhere, and gone after the next click. What an add creates is shown now: the add takes out of the Filter
// exactly the selections that would hide it, and every other selection stays. Other elements of an unticked
// kind are drawn again too (the panel stays "ticked = hidden"). The Filter is not part of history, and no
// notice is added. Through the real Filter panel, tool row, Insert-structure file pick and Undo button.

const G = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
    { id: 'pool', type: 'pool', position: { x: 400, y: 200 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    { id: 'drain', type: 'drain', position: { x: 0, y: 300 }, data: { kind: 'drain', label: 'D', activation: 'automatic', mode: 'pullAny' } },
  ],
  edges: [{ id: 'e', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '2' } }],
})
const START = ['drain', 'pool', 'src']

type Bridge = { __loop: { graph: { getState: () => any } } }

const nodeIds = (page: Page) =>
  page.evaluate(() => ((window as unknown as Bridge).__loop.graph.getState().nodes as { id: string }[]).map((n) => n.id).sort())
const added = async (page: Page) => (await nodeIds(page)).filter((id) => !START.includes(id))
const selectedNodeId = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().selectedNodeId as string | null)
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
const toolPool = (page: Page) => page.locator('.toolbar__palette').getByRole('button', { name: 'Pool', exact: true })

async function tick(page: Page, group: 'Node kind' | 'Resource type', name: RegExp) {
  await pressViewRow(page, 'filter')
  await page.locator('fieldset', { hasText: group }).getByRole('checkbox', { name }).check()
  await page.getByRole('button', { name: 'Close the filter panel' }).click()
}
/** the panel's ticks for one group, read through the panel itself */
async function ticked(page: Page, group: 'Node kind' | 'Resource type'): Promise<string[]> {
  await pressViewRow(page, 'filter')
  const boxes = page.locator('fieldset', { hasText: group }).getByRole('checkbox')
  const out: string[] = []
  for (let i = 0; i < (await boxes.count()); i++) {
    const b = boxes.nth(i)
    if (await b.isChecked()) out.push(((await b.locator('xpath=ancestor::label[1]').textContent()) ?? '').trim())
  }
  await page.getByRole('button', { name: 'Close the filter panel' }).click()
  return out
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, G)
})

test('the tool row: a Pool added while Pool and Drain are hidden is drawn and selected; Pool is unticked, Drain stays hidden', async ({ page }) => {
  await tick(page, 'Node kind', /Pool/)
  await tick(page, 'Node kind', /Drain/)
  await expect(node(page, 'pool')).toBeHidden()
  await toolPool(page).click()
  await expect.poll(() => added(page)).toHaveLength(1)
  const id = (await added(page))[0]!
  await expect(node(page, id)).toBeVisible()
  expect(await selectedNodeId(page)).toBe(id)
  await expect(page.locator('[data-inspector-hidden]')).toHaveCount(0)
  await expect(node(page, 'pool')).toBeVisible() // the panel stays "ticked = hidden"
  await expect(node(page, 'drain')).toBeHidden()
  expect(await ticked(page, 'Node kind')).toEqual(['Drain'])
  // and it stays drawn after a click elsewhere
  await page.locator('.react-flow__pane').click({ position: { x: 40, y: 40 } })
  await expect(node(page, id)).toBeVisible()
})

test('a drag from the tool row onto the canvas: the same', async ({ page }) => {
  await tick(page, 'Node kind', /Pool/)
  await toolPool(page).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 200, y: 120 } })
  await expect.poll(() => added(page)).toHaveLength(1)
  await expect(node(page, (await added(page))[0]!)).toBeVisible()
  await expect(node(page, 'pool')).toBeVisible()
  expect(await ticked(page, 'Node kind')).toEqual([])
})

test('the untyped bucket: a new Pool (no resource type) unticks it, and the node kinds are left alone', async ({ page }) => {
  await tick(page, 'Resource type', /untyped/)
  await tick(page, 'Node kind', /Drain/)
  await expect(node(page, 'pool')).toBeHidden()
  await toolPool(page).click()
  await expect.poll(() => added(page)).toHaveLength(1)
  await expect(node(page, (await added(page))[0]!)).toBeVisible()
  await expect(node(page, 'pool')).toBeVisible()
  expect(await ticked(page, 'Resource type')).toEqual([])
  expect(await ticked(page, 'Node kind')).toEqual(['Drain'])
})

test('a kind that was not hidden: the Filter is unchanged', async ({ page }) => {
  await tick(page, 'Node kind', /Drain/)
  await toolPool(page).click()
  await expect.poll(() => added(page)).toHaveLength(1)
  await expect(node(page, 'drain')).toBeHidden()
  expect(await ticked(page, 'Node kind')).toEqual(['Drain'])
})

test('undoing the add removes the node and leaves the Filter as the add left it', async ({ page }) => {
  await tick(page, 'Node kind', /Pool/)
  await toolPool(page).click()
  await expect.poll(() => added(page)).toHaveLength(1)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => nodeIds(page)).toEqual(START)
  await expect(node(page, 'pool')).toBeVisible()
  expect(await ticked(page, 'Node kind')).toEqual([])
})

test('a saved structure inserted from the File menu: what it added is drawn; unrelated selections stay', async ({ page }) => {
  await tick(page, 'Node kind', /Pool/)
  await tick(page, 'Node kind', /Drain/)
  await insertStructureFile(page) // Supply (source), Inbox and Outbox (pools), a register
  await expect.poll(() => added(page)).toHaveLength(4)
  for (const id of await added(page)) await expect(node(page, id)).toBeVisible()
  await expect(node(page, 'drain')).toBeHidden()
  expect(await ticked(page, 'Node kind')).toEqual(['Drain'])
})

test('a structure insert that is refused adds nothing and leaves the Filter as it was', async ({ page }) => {
  await tick(page, 'Node kind', /Pool/)
  const refused = page.waitForEvent('dialog')
  await insertStructureFile(page, JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [], edges: [] }), 'empty.json')
  const d = await refused
  expect(d.message()).toContain('That file has no nodes to insert.')
  await d.accept()
  expect(await nodeIds(page)).toEqual(START)
  await expect(node(page, 'pool')).toBeHidden()
  expect(await ticked(page, 'Node kind')).toEqual(['Pool'])
})

test('a structure that needs the model promoted: cancelling the question leaves the Filter; confirming it inserts and then shows', async ({ page }) => {
  await tick(page, 'Node kind', /Pool/)
  const v2 = JSON.stringify({
    schema: 'loop-studio/graph/2',
    version: 1,
    nodes: [
      { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'A' } },
      { id: 'rate', type: 'parameter', position: { x: 0, y: 120 }, data: { kind: 'parameter', label: 'rate', value: 2 } },
    ],
    edges: [],
  })
  const dlg = page.locator('.mcdlg--confirm')
  await insertStructureFile(page, v2, 'v2.json')
  await expect(dlg).toBeVisible()
  // nothing inserted yet, nothing unticked (the question is modal, so the panel is read once it closes)
  expect(await nodeIds(page)).toEqual(START)
  await expect(node(page, 'pool')).toBeHidden()
  await dlg.getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg).toBeHidden()
  expect(await nodeIds(page)).toEqual(START)
  await expect(node(page, 'pool')).toBeHidden()
  expect(await ticked(page, 'Node kind')).toEqual(['Pool'])

  await insertStructureFile(page, v2, 'v2.json')
  await dlg.getByRole('button', { name: 'Promote and insert' }).click()
  await expect.poll(() => added(page)).toHaveLength(2)
  for (const id of await added(page)) await expect(node(page, id)).toBeVisible()
  expect(await ticked(page, 'Node kind')).toEqual([])
})
