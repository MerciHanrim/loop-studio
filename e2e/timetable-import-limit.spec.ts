import type { Locator, Page } from '@playwright/test'
import { expect, importGraph, openApp, test } from './support/loop'

// #859 — a timetable file far above the 20,000-point limit emptied the whole page:
// the dialog took the width of the rows with `Math.max(...rows)`, which overflows
// the stack (200,000 rows did in Chromium). Now the file is read, the limit is said
// right after "Rows read", before Name and Source, and Add timetable stays off; the
// diagram is untouched. At the boundary, 20,000 rows are a table and 20,001 are not.
// The shared fixture fails any test whose page throws.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const DOC = JSON.stringify({
  schema: 'loop-studio/graph/5', version: 1,
  nodes: [
    { id: 'sea', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Sea', activation: 'automatic' } },
    { id: 'tank', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 0, capacity: null, resourceType: 'water', activation: 'automatic' } },
  ],
  edges: [{ id: 'e', source: 'sea', target: 'tank', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } }],
  kinds: [{ name: 'water', conserved: true, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }],
  time: { step: { value: 1, unit: 'h' } },
})
const LIMIT = 'A table holds at most 20000 points.'

/** a time,rate CSV of `n` rows: hour i at a rate of 1 */
const csv = (n: number) => Buffer.from(['time,rate', ...Array.from({ length: n }, (_, i) => `${i},1`)].join('\n'))

/** New timetable…, then a file of `n` rows, until the dialog says how many it read */
async function chooseFile(page: Page, n: number): Promise<Locator> {
  await page.getByRole('button', { name: 'Data', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New timetable…' }).click()
  const dialog = page.locator('.mcdlg--timetable')
  await dialog.locator('input[type=file]').setInputFiles({ name: `rows-${n}.csv`, mimeType: 'text/csv', buffer: csv(n) })
  await expect(dialog.getByText(/^Rows read: /)).toHaveText(new RegExp(`^Rows read: ${n.toLocaleString('en-US')}$|^Rows read: ${n}$`), { timeout: 60_000 })
  return dialog
}

/** whether the limit sentence comes before the Name field in the dialog */
const limitBeforeName = (dialog: Locator) =>
  dialog.evaluate((d, text) => {
    const said = [...d.querySelectorAll('.ttable__problem')].find((p) => (p as HTMLElement).innerText.trim() === text)
    const name = [...d.querySelectorAll('label')].find((l) => l.textContent?.trim().startsWith('Name'))
    return !!said && !!name && !!(said.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING)
  }, LIMIT)

const tables = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().timetables.map((t: { points: unknown[] }) => t.points.length))

test('a 200,000-row file keeps the page and is refused with the limit before Name and Source', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  await importGraph(page, DOC)
  const dialog = await chooseFile(page, 200_000)
  const add = dialog.getByRole('button', { name: 'Add timetable' })
  // said at once, before anything is typed, ahead of the Name field
  await expect(dialog.getByText(LIMIT, { exact: true })).toHaveCount(1)
  expect(await limitBeforeName(dialog)).toBe(true)
  await expect(add).toBeDisabled()
  // filling Name and Source changes nothing: the sentence once, Add still off
  await dialog.getByLabel('Name').fill('Load')
  await dialog.getByLabel('Where the numbers came from').fill('Example assumption')
  await expect(dialog.getByText(LIMIT, { exact: true })).toHaveCount(1)
  await expect(add).toBeDisabled()
  // the page is whole, and the diagram is as it was
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  expect(await tables(page)).toEqual([])
})

test('at the boundary: 20,000 rows are a table, 20,001 are refused before Name and Source', async ({ page }) => {
  test.setTimeout(120_000)
  await openApp(page)
  await importGraph(page, DOC)
  const over = await chooseFile(page, 20_001)
  await expect(over.getByText(LIMIT, { exact: true })).toHaveCount(1)
  expect(await limitBeforeName(over)).toBe(true)
  await expect(over.getByRole('button', { name: 'Add timetable' })).toBeDisabled()
  await over.getByRole('button', { name: 'Cancel' }).click()
  await expect(over).toHaveCount(0)

  const at = await chooseFile(page, 20_000)
  await expect(at.getByText(LIMIT, { exact: true })).toHaveCount(0)
  await at.getByLabel('Name').fill('Load')
  await at.getByLabel('Where the numbers came from').fill('Example assumption')
  const add = at.getByRole('button', { name: 'Add timetable' })
  await expect(add).toBeEnabled()
  await add.click()
  await expect(at).toHaveCount(0)
  expect(await tables(page)).toEqual([20_000])
})
