import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// #831 — a table with two columns of one header, refreshed through the real Column changes step. Each stored column
// of the repeated header says its place in the table and its first value, and offers every incoming column no other
// choice has taken (each with its place and first value), and Column removed unless it is the Key. Nothing is chosen
// for the person, even when the counts are the same: two columns may have swapped. A removed column's Parameters
// stay on the canvas, unlinked; a column paired or renamed keeps its Parameters linked.

const wizard = (page: Page) => page.getByRole('dialog', { name: 'Import spreadsheet data' })
const refresh = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
const events = (page: Page) => refresh(page).locator('li:has(> select)')

async function importTable(page: Page, text: string, roles: string[]) {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await wizard(page).getByLabel('Table name').fill('T')
  await wizard(page).getByPlaceholder('Paste CSV or TSV text here').fill(text)
  const headerRow = wizard(page).locator('.import__preview thead tr').first()
  for (const [i, r] of roles.entries()) await headerRow.locator('select').nth(i).selectOption(r)
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Import' }).click()
  await expect(wizard(page)).toBeHidden()
}
async function openRefresh(page: Page, text: string) {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).click()
  await page.getByRole('dialog', { name: 'Manage spreadsheet bindings' }).getByRole('button', { name: 'Refresh…' }).click()
  await expect(refresh(page)).toBeVisible()
  await refresh(page).getByPlaceholder('Paste CSV or TSV text here').fill(text)
  await refresh(page).getByRole('button', { name: 'Next' }).click()
  await expect(refresh(page).getByText('Column changes')).toBeVisible()
}
const optionTexts = (page: Page, i: number) => events(page).nth(i).locator('select option').allTextContents()
const choose = (page: Page, i: number, label: string) => events(page).nth(i).locator('select').selectOption({ label })
async function commit(page: Page) {
  await refresh(page).getByRole('button', { name: 'Next' }).click()
  await refresh(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refresh(page)).toBeHidden()
}
/** the stored columns (header:role) and each Parameter as `label = value` with its column's place, or `unlinked` */
const state = (page: Page) =>
  page.evaluate(() => {
    type L = {
      dataImport: { getState: () => { tables: { columns: { sourceColumnId: string; header: string; role: string }[] }[] } }
      graph: { getState: () => { nodes: { data: { label?: string; value?: number; sourceColumnId?: string } }[] } }
    }
    const L = (window as unknown as { __loop: L }).__loop
    const ids = new Map<string, string>()
    const t = L.dataImport.getState().tables[0]
    const columns = t.columns.map((c, i) => {
      ids.set(c.sourceColumnId, `col${i + 1}`)
      return `${c.header}:${c.role}`
    })
    return {
      columns,
      ids: [...ids.entries()],
      params: L.graph.getState().nodes.map((n) => `${n.data.label} = ${n.data.value} [${n.data.sourceColumnId ?? 'unlinked'}]`),
    }
  })
/** the Parameters with each stored column id replaced by the column's place BEFORE the refresh */
const named = (params: string[], ids: [string, string][]) => params.map((p) => ids.reduce((s, [id, name]) => s.replace(id, name), p))

const V_TWICE = 'k,v,v\na,1,2\nb,3,4'

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test('the header once: each stored "v" says its place and first value; the one incoming "v" is offered once; the other is removed and its Parameters stay, unlinked', async ({ page }) => {
  await importTable(page, V_TWICE, ['key', 'number', 'number'])
  const before = await state(page)
  await openRefresh(page, 'k,v\na,10\nb,30')

  await expect(events(page)).toHaveCount(2)
  await expect(events(page).nth(0).locator('p').first()).toHaveText('Columns named "⁨v⁩": 2 in this table, 1 in the new data. Choose which incoming column this one is now, or that it was removed.')
  await expect(events(page).nth(0).locator('[data-stored-column]')).toHaveText('This one is column 2 of the table (Number); its first value: ⁨1⁩.')
  await expect(events(page).nth(1).locator('[data-stored-column]')).toHaveText('This one is column 3 of the table (Number); its first value: ⁨2⁩.')
  const offered = ['— choose one —', '"⁨v⁩" (column 2, first value: ⁨10⁩)', 'Column removed']
  expect(await optionTexts(page, 0)).toEqual(offered)
  expect(await optionTexts(page, 1)).toEqual(offered)
  // nothing is chosen for the person
  await expect(events(page).nth(0).locator('select')).toHaveValue('')
  await expect(events(page).nth(1).locator('select')).toHaveValue('')

  // the second keeps the sheet's "v"; the first is no longer offered it
  await choose(page, 1, offered[1])
  expect(await optionTexts(page, 0)).toEqual(['— choose one —', 'Column removed'])
  await choose(page, 0, 'Column removed')
  await commit(page)

  const after = await state(page)
  expect(after.columns).toEqual(['k:key', 'v:number'])
  expect(named(after.params, before.ids).sort()).toEqual(['T · a · v = 1 [unlinked]', 'T · a · v = 10 [col3]', 'T · b · v = 3 [unlinked]', 'T · b · v = 30 [col3]'])
})

test('the second renamed in the sheet: it is paired with the new name and keeps its Parameters linked', async ({ page }) => {
  await importTable(page, V_TWICE, ['key', 'number', 'number'])
  const before = await state(page)
  await openRefresh(page, 'k,v,w\na,10,20\nb,30,40')

  const offered = ['— choose one —', '"⁨v⁩" (column 2, first value: ⁨10⁩)', '"⁨w⁩" (column 3, first value: ⁨20⁩)', 'Column removed']
  expect(await optionTexts(page, 0)).toEqual(offered)
  await choose(page, 0, offered[1])
  await choose(page, 1, offered[2])
  // the column taken by the rename is not offered again under Map more columns
  await refresh(page).getByRole('button', { name: 'Map more columns…' }).click()
  await expect(refresh(page).getByText('Column "⁨w⁩" is not mapped.')).toHaveCount(0)
  await commit(page)

  const after = await state(page)
  expect(after.columns).toEqual(['k:key', 'v:number', 'w:number'])
  expect(named(after.params, before.ids).sort()).toEqual(['T · a · v = 10 [col2]', 'T · a · w = 20 [col3]', 'T · b · v = 30 [col2]', 'T · b · w = 40 [col3]'])
})

test('the same sheet: nothing is chosen for the person, Next asks; the order the person chooses is the one committed', async ({ page }) => {
  await importTable(page, V_TWICE, ['key', 'number', 'number'])
  const before = await state(page)
  await openRefresh(page, 'k,v,v\na,10,20\nb,30,40')

  await expect(events(page).nth(0).locator('select')).toHaveValue('')
  await expect(events(page).nth(1).locator('select')).toHaveValue('')
  await refresh(page).getByRole('button', { name: 'Next' }).click()
  await expect(refresh(page).getByText('This column change needs a choice before continuing.').first()).toBeVisible()
  await expect(refresh(page).getByRole('button', { name: 'Commit refresh' })).toHaveCount(0)

  // the person says the two were swapped in the sheet: stored column 2 is now column 3, and 3 is now 2
  const col2 = '"⁨v⁩" (column 2, first value: ⁨10⁩)'
  const col3 = '"⁨v⁩" (column 3, first value: ⁨20⁩)'
  expect(await optionTexts(page, 0)).toEqual(['— choose one —', col2, col3, 'Column removed'])
  await choose(page, 0, col3)
  await choose(page, 1, col2)
  await commit(page)

  const after = await state(page)
  expect(named(after.params, before.ids).sort()).toEqual(['T · a · v = 10 [col3]', 'T · a · v = 20 [col2]', 'T · b · v = 30 [col3]', 'T · b · v = 40 [col2]'])
})

test('a repeated Label header: one kept, one removed; a repeated Key header cannot be removed', async ({ page }) => {
  await importTable(page, 'k,name,name,v\na,Ember,Blade,1\nb,Iron,Charm,3', ['key', 'label', 'label', 'number'])
  await openRefresh(page, 'k,name,v\na,Ember,10\nb,Iron,30')
  await expect(events(page).nth(1).locator('[data-stored-column]')).toHaveText('This one is column 3 of the table (Label); its first value: ⁨Blade⁩.')
  await choose(page, 0, '"⁨name⁩" (column 2, first value: ⁨Ember⁩)')
  await choose(page, 1, 'Column removed')
  await commit(page)
  expect((await state(page)).columns).toEqual(['k:key', 'name:label', 'v:number'])
})

test('a Key whose header another column shares is never offered Column removed', async ({ page }) => {
  await importTable(page, 'k,k,v\na,A,1\nb,B,3', ['key', 'label', 'number'])
  await openRefresh(page, 'k,v\na,10\nb,30')
  await expect(events(page).nth(0).locator('[data-stored-column]')).toHaveText('This one is column 1 of the table (Key); its first value: ⁨a⁩.')
  expect(await optionTexts(page, 0)).toEqual(['— choose one —', '"⁨k⁩" (column 1, first value: ⁨a⁩)'])
  expect(await optionTexts(page, 1)).toContain('Column removed')
})

test('a missing header is not offered a column that matched on its own (#831 c)', async ({ page }) => {
  await importTable(page, 'k,v,w\na,1,2\nb,3,4', ['key', 'number', 'number'])
  await openRefresh(page, 'k,v,x\na,10,20\nb,30,40')
  expect(await optionTexts(page, 0)).toEqual(['— choose one —', '"⁨x⁩" (column 3, first value: ⁨20⁩)', 'Column removed'])
})
