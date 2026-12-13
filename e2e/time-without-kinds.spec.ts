import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { openFileMenu, openInputsTab } from './support/workbenchMenus'

// #880 (PN3) — the Inputs tab hid the step length and the timetables when the Kinds panel had no
// row: with no Parameter it said only "No Parameters in this graph.", with one it showed the tables
// but no step row, and a step length chosen while a Pool named a kind stayed in the document, out of
// reach, once the name was cleared. Now a step length or a timetable shows the Kinds panel (its own
// empty line, then the step row). Files go in through the toolbar's file input; the store is only
// read. Removing the last of them empties the tab again, and keyboard focus is not left on a hidden
// element.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const table = { id: 'demand', label: 'Demand', source: 'e2e', unit: 'CMD', timeUnit: 'h', read: 'hold', after: 'stop', end: '24', points: [['0', '10'], ['12', '20']] }
const param = { id: 'rate', type: 'parameter', position: { x: 0, y: 200 }, data: { kind: 'parameter', label: 'Rate', value: 2 } }
const file = (o: { nodes?: unknown[]; kinds?: unknown[]; time?: boolean; tables?: boolean } = {}) =>
  JSON.stringify({
    schema: 'loop-studio/graph/7',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Supply', activation: 'automatic' } },
      { id: 'tank', type: 'pool', position: { x: 260, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 0 } },
      ...(o.nodes ?? []),
    ],
    edges: [{ id: 'fill', source: 'src', target: 'tank', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } }],
    ...(o.kinds ? { kinds: o.kinds } : {}),
    ...(o.time === false ? {} : { time: { step: { value: 1, unit: 'h' } } }),
    ...(o.tables === false ? {} : { timetables: [table] }),
  })

const panel = (page: Page) => page.locator('.wb-left__body--inputs')
const stepRow = (page: Page) => panel(page).locator('.mp-row--time')
const stepUnit = (page: Page) => page.getByRole('combobox', { name: 'Step length', exact: true })
const stepCount = (page: Page) => page.getByRole('spinbutton', { name: 'Step length value' })
const tableRows = (page: Page) => panel(page).locator('.mp-row--timetable')
const noInputs = (page: Page) => panel(page).getByText('No Parameters in this graph.', { exact: true })
const store = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return { time: g.time ? `${g.time.step.value} ${g.time.step.unit}` : null, tables: g.timetables.length as number, kinds: g.kinds.length as number }
  })
/** where keyboard focus is: the page itself, or an element that is shown, or one that is not (a
 *  straight canvas line is shown with a box of no height: either side counts) */
const focusAt = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null
    if (!a || a === document.body) return 'body'
    const r = a.getBoundingClientRect()
    const cs = getComputedStyle(a)
    return a.isConnected && (r.width > 0 || r.height > 0) && cs.visibility !== 'hidden' && cs.display !== 'none' ? 'shown' : 'hidden'
  })

async function openFile(page: Page, text: string) {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name: 'doc.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
  await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)).toBeGreaterThan(1)
  await openInputsTab(page)
}
/** after the last panel went away: focus is on no hidden element, Tab reaches a shown one, and
 *  the canvas still takes a new node */
async function stillUsable(page: Page) {
  expect(await focusAt(page)).not.toBe('hidden')
  await page.keyboard.press('Tab')
  expect(await focusAt(page)).toBe('shown')
  const before = await page.locator('.react-flow__node').count()
  await page.locator('.toolbar__palette').getByRole('button', { name: 'Pool', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(before + 1)
}

test.describe('#880 — a step length or a timetable shows in Inputs with no kind', () => {
  test('no kind, no Parameter: the step row and the table show, and the step can be changed', async ({ page }) => {
    await openApp(page)
    await openFile(page, file())
    await expect(noInputs(page)).toHaveCount(0)
    await expect(panel(page).getByText(/^No resource types in this graph\./)).toBeVisible()
    await expect(stepRow(page)).toBeVisible()
    await expect(stepUnit(page)).toHaveValue('h')
    await expect(tableRows(page)).toHaveCount(1)
    await stepUnit(page).selectOption('min')
    await expect.poll(() => store(page)).toEqual({ time: '1 min', tables: 1, kinds: 0 })
    await stepCount(page).fill('5')
    await stepCount(page).press('Enter')
    await expect.poll(() => store(page)).toEqual({ time: '5 min', tables: 1, kinds: 0 })
  })

  test('with a Parameter: the step row shows beside the table', async ({ page }) => {
    await openApp(page)
    await openFile(page, file({ nodes: [param] }))
    await expect(stepRow(page)).toBeVisible()
    await expect(stepUnit(page)).toHaveValue('h')
    await expect(tableRows(page)).toHaveCount(1)
  })

  test('without a file: the step length stays in reach once the kind\'s name is cleared; "none" then empties the tab, and focus is not left hidden', async ({ page }) => {
    await openApp(page)
    await openFileMenu(page)
    await page.getByRole('menuitem', { name: /^New/ }).click()
    await page.getByRole('button', { name: 'New graph', exact: true }).click()
    await expect(page.locator('.react-flow__node')).toHaveCount(0)
    await page.locator('.toolbar__palette').getByRole('button', { name: 'Pool', exact: true }).click()
    await page.locator('.react-flow__node').first().click()
    await page.getByText('More settings', { exact: true }).click()
    await page.getByLabel(/Resource type/).fill('water')
    await page.getByLabel(/Resource type/).blur()
    await openInputsTab(page)
    await stepUnit(page).selectOption('h')
    await expect.poll(() => store(page)).toEqual({ time: '1 h', tables: 0, kinds: 0 })
    await page.locator('.react-flow__node').first().click()
    if (!(await page.getByLabel(/Resource type/).isVisible())) await page.getByText('More settings', { exact: true }).click()
    await page.getByLabel(/Resource type/).fill('')
    await page.getByLabel(/Resource type/).blur()
    await openInputsTab(page)
    await expect(stepRow(page)).toBeVisible()
    await expect(stepUnit(page)).toHaveValue('h')
    expect(await store(page)).toEqual({ time: '1 h', tables: 0, kinds: 0 })

    await stepUnit(page).focus()
    await stepUnit(page).selectOption('')
    await expect.poll(() => store(page)).toEqual({ time: null, tables: 0, kinds: 0 })
    await expect(noInputs(page)).toBeVisible()
    await stillUsable(page)
  })

  test('removing the last timetable with the keyboard empties the tab, and focus is not left hidden', async ({ page }) => {
    await openApp(page)
    await openFile(page, file({ time: false }))
    await expect(stepRow(page)).toBeVisible()
    await expect(stepUnit(page)).toHaveValue('')
    await expect(tableRows(page)).toHaveCount(1)
    await tableRows(page).getByRole('button', { name: /Demand/ }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => store(page)).toEqual({ time: null, tables: 0, kinds: 0 })
    await expect(noInputs(page)).toBeVisible()
    await stillUsable(page)
  })

  test('control: a document with no kind, step length or timetable still says "No Parameters"', async ({ page }) => {
    await openApp(page)
    await openFile(page, file({ time: false, tables: false }))
    await expect(noInputs(page)).toBeVisible()
    await expect(stepRow(page)).toHaveCount(0)
  })

  test('control: a declared kind shows the panel as before, with its units hint', async ({ page }) => {
    await openApp(page)
    await openFile(page, file({ kinds: [{ name: 'water', conserved: false, baseUnit: 'm3' }] }))
    await expect(panel(page).locator('.mp-row--kind')).toHaveCount(1)
    await expect(panel(page).getByText(/^name = factor, comma-separated/)).toBeVisible()
    await expect(stepUnit(page)).toHaveValue('h')
    await expect(tableRows(page)).toHaveCount(1)
  })
})
