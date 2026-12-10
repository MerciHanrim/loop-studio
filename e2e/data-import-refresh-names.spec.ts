import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// issue #843 - the refresh review showed nothing about names, though Commit refresh changed them: a refresh whose
// new data changed only names reviewed as an empty screen. The review now counts the Parameters whose names will
// update automatically and the Parameters that keep the name the person gave them, and lists each name that
// changes, `table · row key: old → new`, in a disclosure. Through the real menus and dialogs: R1a-c in one table,
// and X1-X3 where another table's Parameters read the names through a foreign key. The hand edits are typed into
// the Inspector's Label field.

type Param = { id: string; label: string; key: string; auto: boolean }
const params = (page: Page): Promise<Param[]> =>
  page.evaluate(() =>
    (window as unknown as { __loop: { graph: { getState: () => { nodes: { id: string; data: { kind: string; label: string; sourceKey: string; labelAutoComposed: boolean } }[] } } } }).__loop.graph
      .getState()
      .nodes.filter((n) => n.data.kind === 'parameter')
      .map((n) => ({ id: n.id, label: n.data.label, key: n.data.sourceKey, auto: n.data.labelAutoComposed })),
  )
const wizard = (page: Page) => page.getByRole('dialog', { name: 'Import spreadsheet data' })
const refreshDialog = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
const manageDialog = (page: Page) => page.getByRole('dialog', { name: 'Manage spreadsheet bindings' })
/** the review's text without the bidi isolates the names are wrapped in */
const plain = (s: string) => s.replace(/[⁦-⁩]/g, '')

const ITEMS = 'item_key,display_name,weight\nitm_a,Ember Blade,10\nitm_b,Iron Charm,3'
const LOOKUP = 'item_key,display_name\nitm_a,Ember Blade\nitm_b,Iron Charm'

async function importTables(page: Page, items: string, itemsRoles: string[], withPool: boolean) {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await wizard(page).getByLabel('Table name').first().fill('Items')
  await wizard(page).getByPlaceholder('Paste CSV or TSV text here').first().fill(items)
  const itemsHeader = wizard(page).locator('.import__table').nth(0).locator('.import__preview thead tr').first()
  for (const [i, role] of itemsRoles.entries()) await itemsHeader.locator('th').nth(i).locator('select').first().selectOption(role)
  if (withPool) {
    await wizard(page).getByRole('button', { name: 'Add another table' }).click()
    const pool = wizard(page).locator('.import__table').nth(1)
    await pool.getByLabel('Table name').fill('Pool')
    await pool.getByPlaceholder('Paste CSV or TSV text here').fill('entry_key,item_key,weight\nppe_a,itm_a,5\nppe_b,itm_b,7')
    const poolHeader = pool.locator('.import__preview thead tr').first()
    await poolHeader.locator('th').nth(0).locator('select').selectOption('key')
    await poolHeader.locator('th').nth(1).locator('select').first().selectOption('foreignKey')
    await poolHeader.locator('th').nth(1).locator('select').nth(1).selectOption({ label: 'Items' })
    await poolHeader.locator('th').nth(2).locator('select').selectOption('number')
  }
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Import' }).click()
  await expect(wizard(page)).toBeHidden()
}

async function handEdit(page: Page, key: string, label: string) {
  const target = (await params(page)).find((p) => p.key === key)!
  await page.locator(`.react-flow__node[data-id="${target.id}"]`).click()
  await page.getByLabel('Label').fill(label)
  await expect.poll(async () => (await params(page)).find((p) => p.key === key)).toMatchObject({ label, auto: false })
  await page.keyboard.press('Escape')
}

/** Opens the refresh of Items with `text`, and returns the review's summary lines and its list of name changes. */
async function reviewItems(page: Page, text: string): Promise<{ summary: string[]; names: string[] }> {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).click()
  const names = await manageDialog(page).getByLabel('Table name').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).nth(names.indexOf('Items')).click()
  await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill(text)
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
  await expect(refreshDialog(page).getByRole('button', { name: 'Commit refresh' })).toBeVisible()
  const summary = (await refreshDialog(page).locator('.import__review > ul:first-child > li').allInnerTexts()).map(plain)
  const disclosure = refreshDialog(page).locator('.import__nameChanges')
  if ((await disclosure.count()) === 0) return { summary, names: [] }
  await disclosure.getByText('Show the names that change').click()
  await expect(disclosure.locator('ul')).toBeVisible()
  return { summary, names: (await disclosure.locator('li').allInnerTexts()).map(plain) }
}

async function commit(page: Page) {
  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()
}
const labels = async (page: Page) => (await params(page)).map((p) => p.label)

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test.describe('#843 the refresh review shows the names it changes, in the refreshed table', () => {
  test('R1a: names only - the review counts the two names and lists them; the commit writes them', async ({ page }) => {
    await importTables(page, ITEMS, ['key', 'label', 'number'], false)
    const review = await reviewItems(page, 'item_key,display_name,weight\nitm_a,Flame Blade,10\nitm_b,Steel Charm,3')
    expect(review.summary).toEqual(['2 Parameter names will update automatically'])
    expect(review.names).toEqual([
      'Items · itm_a: Items · Ember Blade · weight → Items · Flame Blade · weight',
      'Items · itm_b: Items · Iron Charm · weight → Items · Steel Charm · weight',
    ])
    await commit(page)
    expect(await labels(page)).toEqual(['Items · Flame Blade · weight', 'Items · Steel Charm · weight'])
  })

  test('R1b: one name and one number - a value line and a separate name line, one listed name', async ({ page }) => {
    await importTables(page, ITEMS, ['key', 'label', 'number'], false)
    const review = await reviewItems(page, 'item_key,display_name,weight\nitm_a,Flame Blade,12\nitm_b,Iron Charm,3')
    expect(review.summary).toEqual(['1 value will update automatically', '1 Parameter name will update automatically'])
    expect(review.names).toEqual(['Items · itm_a: Items · Ember Blade · weight → Items · Flame Blade · weight'])
    await commit(page)
    expect(await labels(page)).toEqual(['Items · Flame Blade · weight', 'Items · Iron Charm · weight'])
  })

  test('R1c: a name typed in the Inspector is counted as kept and never listed; the other name changes', async ({ page }) => {
    await importTables(page, ITEMS, ['key', 'label', 'number'], false)
    await handEdit(page, 'itm_a', 'My blade')
    const review = await reviewItems(page, 'item_key,display_name,weight\nitm_a,Flame Blade,10\nitm_b,Steel Charm,3')
    expect(review.summary).toEqual(['1 Parameter name will update automatically', '1 Parameter keeps the name you gave it'])
    expect(review.names).toEqual(['Items · itm_b: Items · Iron Charm · weight → Items · Steel Charm · weight'])
    await commit(page)
    expect(await labels(page)).toEqual(['My blade', 'Items · Steel Charm · weight'])
  })

  test('a refresh that changes only numbers says nothing about names', async ({ page }) => {
    await importTables(page, ITEMS, ['key', 'label', 'number'], false)
    const review = await reviewItems(page, 'item_key,display_name,weight\nitm_a,Ember Blade,11\nitm_b,Iron Charm,4')
    expect(review.summary).toEqual(['2 values will update automatically'])
    expect(review.names).toEqual([])
  })
})

test.describe('#843 the refresh review shows the names it changes in another table, through its foreign key', () => {
  test('X1: one Items name - its own Parameter and the Pool Parameter that reads it, two names', async ({ page }) => {
    await importTables(page, ITEMS, ['key', 'label', 'number'], true)
    const review = await reviewItems(page, 'item_key,display_name,weight\nitm_a,Flame Blade,10\nitm_b,Iron Charm,3')
    expect(review.summary).toEqual(['2 Parameter names will update automatically'])
    expect(review.names).toEqual([
      'Items · itm_a: Items · Ember Blade · weight → Items · Flame Blade · weight',
      'Pool · ppe_a: Pool · Ember Blade · weight → Pool · Flame Blade · weight',
    ])
    await commit(page)
    expect(await labels(page)).toEqual(['Items · Flame Blade · weight', 'Items · Iron Charm · weight', 'Pool · Flame Blade · weight', 'Pool · Iron Charm · weight'])
  })

  test('X2: the Pool Parameter named in the Inspector is kept and counted; the Items one is listed', async ({ page }) => {
    await importTables(page, ITEMS, ['key', 'label', 'number'], true)
    await handEdit(page, 'ppe_a', 'My pool entry')
    const review = await reviewItems(page, 'item_key,display_name,weight\nitm_a,Flame Blade,10\nitm_b,Iron Charm,3')
    expect(review.summary).toEqual(['1 Parameter name will update automatically', '1 Parameter keeps the name you gave it'])
    expect(review.names).toEqual(['Items · itm_a: Items · Ember Blade · weight → Items · Flame Blade · weight'])
    await commit(page)
    expect(await labels(page)).toEqual(['Items · Flame Blade · weight', 'Items · Iron Charm · weight', 'My pool entry', 'Pool · Iron Charm · weight'])
  })

  test('X3: Items is a lookup table with no Parameters - both Pool names are counted and listed', async ({ page }) => {
    await importTables(page, LOOKUP, ['key', 'label'], true)
    const review = await reviewItems(page, 'item_key,display_name\nitm_a,Flame Blade\nitm_b,Steel Charm')
    expect(review.summary).toEqual(['2 Parameter names will update automatically'])
    expect(review.names).toEqual([
      'Pool · ppe_a: Pool · Ember Blade · weight → Pool · Flame Blade · weight',
      'Pool · ppe_b: Pool · Iron Charm · weight → Pool · Steel Charm · weight',
    ])
    await commit(page)
    expect(await labels(page)).toEqual(['Pool · Flame Blade · weight', 'Pool · Steel Charm · weight'])
  })
})
