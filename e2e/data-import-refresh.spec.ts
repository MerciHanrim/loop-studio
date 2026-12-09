import type { Page } from '@playwright/test'
import { expect, iso, openApp, resetAll, test } from './support/loop'

// docs/data-import.md §DI11/§DI16 Phase 2 — the refresh workflow through the
// real UI: manage bindings, rename cascade, the row-lifecycle refresh
// (added/missing/changed) as one atomic commit, locally-deleted cells,
// Inspector hand-edit detach, and the change-proposal CSV export's
// duplicate-triple refusal.

type GS = {
  nodes: { id: string; data?: { label?: string; value?: number; labelAutoComposed?: boolean; sourceKey?: string; sourceColumnId?: string } }[]
  past: unknown[]
}

const gs = (page: Page): Promise<GS> =>
  page.evaluate(() => {
    const g = (window as unknown as { __loop: { graph: { getState: () => GS } } }).__loop.graph.getState()
    return {
      nodes: g.nodes.map((n) => ({
        id: n.id,
        data: {
          label: n.data?.label,
          value: n.data?.value,
          labelAutoComposed: n.data?.labelAutoComposed,
          sourceKey: n.data?.sourceKey,
          sourceColumnId: n.data?.sourceColumnId,
        },
      })),
      past: g.past,
    }
  })

type ImportRowSnapshot = { sourceKey: string; number: Record<string, number>; label: Record<string, string>; foreignKey: Record<string, string> }
type ImportTableSnapshot = { sourceTableId: string; label: string; columns: { sourceColumnId: string; header: string }[]; rows: ImportRowSnapshot[] }

const dataImportTables = (page: Page): Promise<ImportTableSnapshot[]> =>
  page.evaluate(
    () => (window as unknown as { __loop: { dataImport: { getState: () => { tables: ImportTableSnapshot[] } } } }).__loop.dataImport.getState().tables,
  )

const menuButton = (page: Page) => page.getByRole('button', { name: 'Data' })
const manageDialog = (page: Page) => page.getByRole('dialog', { name: 'Manage spreadsheet bindings' })
const refreshDialog = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
const wizardDialog = (page: Page) => page.getByRole('dialog', { name: 'Import spreadsheet data' })

async function openManage(page: Page): Promise<void> {
  await menuButton(page).click()
  await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).click()
  await expect(manageDialog(page)).toBeVisible()
}

/** Import a fresh `Items` table (key/label/number) via the Phase 1B wizard,
 *  creating two Parameters (`itm_a` = Ember Blade/10, `itm_b` = Iron
 *  Charm/3) bound to it. */
async function importItemsTable(page: Page): Promise<void> {
  await menuButton(page).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await expect(wizardDialog(page)).toBeVisible()

  await wizardDialog(page).getByLabel('Table name').fill('Items')
  await wizardDialog(page)
    .getByPlaceholder('Paste CSV or TSV text here')
    .fill('item_key,display_name,weight\nitm_a,Ember Blade,10\nitm_b,Iron Charm,3')

  const headerRow = wizardDialog(page).locator('.import__preview thead tr').first()
  await headerRow.locator('select').nth(0).selectOption('key')
  await headerRow.locator('select').nth(1).selectOption('label')
  await headerRow.locator('select').nth(2).selectOption('number')

  await wizardDialog(page).getByRole('button', { name: 'Next' }).click() // -> placement
  await wizardDialog(page).getByRole('button', { name: 'Next' }).click() // -> review
  await wizardDialog(page).getByRole('button', { name: 'Import' }).click() // commit
  await expect(wizardDialog(page)).toBeHidden()
}

/** Import `Items` (key/label/number) AND `GachaPoolEntries` (key/foreignKey
 *  -> Items/number) in one atomic batch, mirroring the existing Phase 1B
 *  "2-table FK import" e2e test's own UI flow. `ppe_a` points at `itm_a`. */
async function importItemsAndPoolTables(page: Page, poolCsv = 'pool_entry_key,item_key,weight\nppe_a,itm_a,5'): Promise<void> {
  await menuButton(page).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await expect(wizardDialog(page)).toBeVisible()

  await wizardDialog(page).getByLabel('Table name').fill('Items')
  await wizardDialog(page)
    .getByPlaceholder('Paste CSV or TSV text here')
    .fill('item_key,display_name,weight\nitm_a,Ember Blade,10\nitm_b,Iron Charm,3')
  const itemsHeader = wizardDialog(page).locator('.import__table').nth(0).locator('.import__preview thead tr').first()
  await itemsHeader.locator('th').nth(0).locator('select').selectOption('key')
  await itemsHeader.locator('th').nth(1).locator('select').selectOption('label')
  await itemsHeader.locator('th').nth(2).locator('select').selectOption('number')

  await wizardDialog(page).getByRole('button', { name: 'Add another table' }).click()
  const poolTable = wizardDialog(page).locator('.import__table').nth(1)
  await poolTable.getByLabel('Table name').fill('GachaPoolEntries')
  await poolTable.getByPlaceholder('Paste CSV or TSV text here').fill(poolCsv)
  const poolHeader = poolTable.locator('.import__preview thead tr').first()
  await poolHeader.locator('th').nth(0).locator('select').selectOption('key')
  const fkTh = poolHeader.locator('th').nth(1)
  await fkTh.locator('select').first().selectOption('foreignKey')
  await fkTh.locator('select').nth(1).selectOption({ label: 'Items' })
  await poolHeader.locator('th').nth(2).locator('select').selectOption('number')

  await wizardDialog(page).getByRole('button', { name: 'Next' }).click() // -> placement
  await wizardDialog(page).getByRole('button', { name: 'Next' }).click() // -> review
  await wizardDialog(page).getByRole('button', { name: 'Import' }).click() // commit
  await expect(wizardDialog(page)).toBeHidden()
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test('manage bindings lists a bound table with its row count, a refresh trigger, and CSV export', async ({ page }) => {
  await importItemsTable(page)
  await openManage(page)

  await expect(manageDialog(page).getByLabel('Table name')).toHaveValue('Items')
  await expect(manageDialog(page).getByText('2 rows')).toBeVisible()
  await expect(manageDialog(page).getByRole('button', { name: 'Refresh…' })).toBeVisible()
  await expect(manageDialog(page).getByRole('button', { name: 'Export change-proposal CSV' })).toBeEnabled()
})

test('renaming a table recomposes every auto-composed Parameter as ONE atomic Undo entry, and never touches an already hand-detached one', async ({
  page,
}) => {
  await importItemsTable(page)

  // hand-detach one Parameter's label before the rename (§DI-D19 item 1's
  // own detach mechanism, exercised through Inspector directly).
  const before = await gs(page)
  const emberId = before.nodes.find((n) => n.data?.label === 'Items · Ember Blade · weight')!.id
  await page.locator(`.react-flow__node[data-id="${emberId}"]`).click()
  await page.getByLabel('Label').fill('My Custom Blade')
  await expect(page.getByLabel('Label')).toHaveValue('My Custom Blade')

  const pastBefore = (await gs(page)).past.length
  await openManage(page)
  await manageDialog(page).getByLabel('Table name').fill('Loot Items')
  await manageDialog(page).getByLabel('Table name').press('Tab')

  const after = await gs(page)
  expect(after.past.length).toBe(pastBefore + 1) // ONE entry for the whole cascade
  const byLabel = (l: string) => after.nodes.find((n) => n.data?.label === l)
  expect(byLabel('Loot Items · Iron Charm · weight')).toBeTruthy() // recomposed
  expect(byLabel('My Custom Blade')).toBeTruthy() // hand-detached -- untouched by the rename
  expect((await dataImportTables(page))[0].label).toBe('Loot Items')
})

// #615 item 4 — closing Manage bindings discards a rename draft. Before, Cancel
// took the focus from the name field first, and that blur saved the draft: the
// table was renamed (one more Undo entry) by the button that should discard it.
// Escape closed without the blur, but the draft stayed in the dialog and showed
// again on the next open, for the next Cancel to save. Leaving the field (Tab)
// is how a rename is saved, and stays so.
test.describe('closing Manage bindings discards a rename draft (#615 item 4)', () => {
  const nameField = (page: Page) => manageDialog(page).getByLabel('Table name')
  const state = async (page: Page) => ({ label: (await dataImportTables(page))[0].label, undo: (await gs(page)).past.length })

  test.beforeEach(async ({ page }) => {
    await importItemsTable(page)
  })

  for (const [how, close] of [
    ['Cancel', (page: Page) => manageDialog(page).getByRole('button', { name: 'Cancel' }).click()],
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
    // a press on the backdrop, outside the dialog
    ['a press outside the dialog', (page: Page) => page.mouse.click(4, 4)],
  ] as const) {
    test(`${how}: the table keeps its name, no Undo entry, and the draft is gone on reopening`, async ({ page }) => {
      const before = await state(page)
      await openManage(page)
      await nameField(page).fill('Draft name')
      await close(page)
      await expect(manageDialog(page)).toBeHidden()
      expect.soft(await state(page)).toEqual(before)
      await openManage(page)
      await expect(nameField(page)).toHaveValue('Items')
      // and the next Cancel saves nothing either
      await manageDialog(page).getByRole('button', { name: 'Cancel' }).click()
      await expect(manageDialog(page)).toBeHidden()
      expect(await state(page)).toEqual(before)
    })
  }

  test('leaving the field still saves the rename, and closing keeps it', async ({ page }) => {
    const before = await state(page)
    await openManage(page)
    await nameField(page).fill('Loot Items')
    await nameField(page).press('Tab')
    await expect.poll(async () => (await state(page)).label).toBe('Loot Items')
    expect((await state(page)).undo).toBe(before.undo + 1)
    await manageDialog(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(manageDialog(page)).toBeHidden()
    expect(await state(page)).toEqual({ label: 'Loot Items', undo: before.undo + 1 })
    await openManage(page)
    await expect(nameField(page)).toHaveValue('Loot Items')
  })
})

// #631 — the rename on the shared draft rule (docs/draft-fields.md): Enter confirms
// and keeps the focus; a name the store refuses keeps its draft, and its error text
// shows with `aria-invalid` once the edit is confirmed, never while typing, and goes
// when typing starts again. Before: Enter did nothing; the error showed only after
// leaving the field, without `aria-invalid`, and stayed while a new name was typed
// (an "empty" error over `L`); a refused draft and its error came back after the
// Refresh wizard. Lumi: that draft is dropped there, as a field that goes away drops
// its draft; a valid name is still saved by the blur before the wizard opens.
test.describe('the table rename on the shared draft rule (#631)', () => {
  const nameField = (page: Page) => manageDialog(page).getByLabel('Table name')
  const error = (page: Page) => manageDialog(page).locator('.import__error')
  const state = async (page: Page) => ({ label: (await dataImportTables(page))[0].label, undo: (await gs(page)).past.length })
  const focused = (page: Page) => nameField(page).evaluate((el) => el === document.activeElement)

  test.beforeEach(async ({ page }) => {
    await importItemsTable(page)
    await openManage(page)
  })

  test('Enter renames the table and keeps the focus in the field; leaving it then stores nothing more', async ({ page }) => {
    const before = await state(page)
    await nameField(page).fill('Loot Items')
    await nameField(page).press('Enter')
    await expect.poll(async () => (await state(page)).label).toBe('Loot Items')
    expect(await state(page)).toEqual({ label: 'Loot Items', undo: before.undo + 1 })
    expect(await focused(page)).toBe(true)
    await nameField(page).press('Tab')
    expect(await state(page)).toEqual({ label: 'Loot Items', undo: before.undo + 1 })
  })

  test('a blank name: no error while typing; Enter shows it with aria-invalid and keeps the draft and the focus; typing again clears both', async ({ page }) => {
    const before = await state(page)
    await nameField(page).fill('')
    await expect(error(page)).toHaveCount(0)
    await expect(nameField(page)).not.toHaveAttribute('aria-invalid', 'true')
    await nameField(page).press('Enter')
    await expect(error(page)).toHaveText('The table name is empty.')
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(nameField(page)).toHaveValue('')
    expect(await focused(page)).toBe(true)
    expect(await state(page)).toEqual(before)
    await nameField(page).press('L')
    await expect(error(page)).toHaveCount(0)
    await expect(nameField(page)).not.toHaveAttribute('aria-invalid', 'true')
    await expect(nameField(page)).toHaveValue('L')
    expect(await state(page)).toEqual(before)
  })

  test('leaving the field with a refused name shows its error with aria-invalid; spaces only count as blank, and over 200 characters is too long', async ({ page }) => {
    const before = await state(page)
    await nameField(page).fill('   ')
    await nameField(page).press('Tab')
    await expect(error(page)).toHaveText('The table name is empty.')
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(nameField(page)).toHaveValue('   ')
    await nameField(page).fill('x'.repeat(201))
    await nameField(page).press('Enter')
    await expect(error(page)).toHaveText('The table name is too long (maximum 200 characters).')
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true')
    expect(await state(page)).toEqual(before)
  })

  test('a refused draft is dropped by the Refresh wizard: back in the dialog, the stored name shows with no error', async ({ page }) => {
    const before = await state(page)
    await nameField(page).fill('')
    await nameField(page).press('Tab')
    await expect(error(page)).toHaveText('The table name is empty.')
    await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
    await expect(refreshDialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(refreshDialog(page)).toBeHidden()
    await expect(manageDialog(page)).toBeVisible()
    await expect(nameField(page)).toHaveValue('Items')
    await expect(error(page)).toHaveCount(0)
    await expect(nameField(page)).not.toHaveAttribute('aria-invalid', 'true')
    expect(await state(page)).toEqual(before)
  })

  test('as before: a valid draft is saved by the press on Refresh, before the wizard opens', async ({ page }) => {
    const before = await state(page)
    await nameField(page).fill('Loot Items')
    await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
    await expect(refreshDialog(page)).toBeVisible()
    expect(await state(page)).toEqual({ label: 'Loot Items', undo: before.undo + 1 })
    await page.keyboard.press('Escape')
    await expect(manageDialog(page)).toBeVisible()
    await expect(nameField(page)).toHaveValue('Loot Items')
  })
})

test('refresh: an added row, a missing row, and an auto-applied value change commit as ONE atomic entry; Undo reverts nodes and the table together', async ({
  page,
}) => {
  await importItemsTable(page)
  const nodesBefore = (await gs(page)).nodes.length
  const pastBefore = (await gs(page)).past.length

  await openManage(page)
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
  await expect(refreshDialog(page)).toBeVisible()

  // itm_a's weight changes (source-only, auto-applies), itm_b is missing,
  // itm_c is a brand-new row -- same header, no column-events step.
  await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('item_key,display_name,weight\nitm_a,Ember Blade,25\nitm_c,Steel Ring,7')
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()

  await expect(refreshDialog(page).getByText('1 row will be added')).toBeVisible()
  await expect(refreshDialog(page).getByText('1 row is missing from the new data')).toBeVisible()
  await expect(refreshDialog(page).getByText('1 value will update automatically')).toBeVisible()

  await refreshDialog(page).locator('li', { hasText: 'itm_c' }).getByRole('checkbox').check()
  await refreshDialog(page).locator('li', { hasText: 'itm_b' }).locator('select').selectOption('delete')
  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()

  const after = await gs(page)
  expect(after.nodes).toHaveLength(nodesBefore) // itm_b's node deleted, itm_c's node created -- net zero
  expect(after.nodes.some((n) => n.data?.label === 'Items · Steel Ring · weight' && n.data?.value === 7)).toBe(true)
  expect(after.nodes.some((n) => n.data?.label === 'Items · Ember Blade · weight' && n.data?.value === 25)).toBe(true)
  expect(after.nodes.some((n) => n.data?.sourceKey === 'itm_b')).toBe(false)
  expect(after.past.length).toBe(pastBefore + 1) // ONE entry for the whole refresh

  const tableAfter = (await dataImportTables(page))[0]
  expect(tableAfter.rows).toHaveLength(2) // itm_a + itm_c

  await page.evaluate(() => (window as unknown as { __loop: { graph: { getState: () => { undo: () => void } } } }).__loop.graph.getState().undo())
  const reverted = await gs(page)
  expect(reverted.nodes).toHaveLength(nodesBefore)
  expect(reverted.nodes.some((n) => n.data?.label === 'Items · Ember Blade · weight' && n.data?.value === 10)).toBe(true)
  expect((await dataImportTables(page))[0].rows).toHaveLength(2) // itm_a + itm_b again

  await page.evaluate(() => (window as unknown as { __loop: { graph: { getState: () => { redo: () => void } } } }).__loop.graph.getState().redo())
  const redone = await gs(page)
  expect(redone.nodes).toHaveLength(nodesBefore)
  expect(redone.nodes.some((n) => n.data?.label === 'Items · Ember Blade · weight' && n.data?.value === 25)).toBe(true)
  expect(redone.nodes.some((n) => n.data?.label === 'Items · Steel Ring · weight' && n.data?.value === 7)).toBe(true)
  expect((await dataImportTables(page))[0].rows).toHaveLength(2) // itm_a + itm_c again
})

test('a locally-deleted cell offers recreate/discard; discard stays silent on the next refresh', async ({ page }) => {
  await importItemsTable(page)
  const emberId = (await gs(page)).nodes.find((n) => n.data?.label === 'Items · Ember Blade · weight')!.id

  // delete the Parameter directly on the canvas -- OUTSIDE this feature's own
  // unlink/delete flow -- while its source row and stored base survive.
  await page.locator(`.react-flow__node[data-id="${emberId}"]`).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  expect((await gs(page)).nodes.some((n) => n.id === emberId)).toBe(false)

  await openManage(page)
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
  await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('item_key,display_name,weight\nitm_a,Ember Blade,25\nitm_b,Iron Charm,3')
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()

  await expect(refreshDialog(page).getByText(/Discard/)).toBeVisible()
  await refreshDialog(page).getByLabel(/Discard/).check()
  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()

  expect((await gs(page)).nodes.some((n) => n.data?.label?.includes('Ember Blade'))).toBe(false)

  // second refresh, same incoming value -- must stay silent, never re-ask.
  // (the manage dialog itself is still open from before -- committing a
  // refresh only closes the refresh wizard, not its parent.)
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
  await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('item_key,display_name,weight\nitm_a,Ember Blade,25\nitm_b,Iron Charm,3')
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
  await expect(refreshDialog(page).getByText(/Discard/)).toHaveCount(0)
})

test('the change-proposal CSV export refuses outright when a duplicate generating triple exists', async ({ page }) => {
  await importItemsTable(page)
  const table = (await dataImportTables(page))[0] as { sourceTableId: string }
  const ember = (await gs(page)).nodes.find((n) => n.data?.label === 'Items · Ember Blade · weight')!

  // manufacture a hand-corrupted document: a second Parameter sharing the
  // exact same generating triple (§DI-D15) -- not reachable through the
  // ordinary UI, so injected directly via the dev store bridge.
  await page.evaluate(
    ({ sourceTableId, ember }) => {
      const bridge = (window as unknown as { __loop: { graph: { getState: () => { nodes: unknown[] }; setState: (p: unknown) => void } } }).__loop
      const g = bridge.graph.getState()
      const dupe = {
        id: 'e2e-dupe-parameter',
        type: 'parameter',
        position: { x: 400, y: 400 },
        data: { kind: 'parameter', label: 'Duplicate', value: 999, sourceTableId, sourceKey: ember.data!.sourceKey, sourceColumnId: ember.data!.sourceColumnId, labelAutoComposed: false },
      }
      bridge.graph.setState({ nodes: [...(g.nodes as unknown[]), dupe] })
    },
    { sourceTableId: table.sourceTableId, ember },
  )

  await openManage(page)
  await manageDialog(page).getByRole('button', { name: 'Export change-proposal CSV' }).click()
  await expect(manageDialog(page).getByText(/Export blocked/)).toBeVisible()
})

test('Escape closes only the topmost dialog: the refresh wizard first, then the manage dialog on a second press', async ({ page }) => {
  await importItemsTable(page)
  await openManage(page)
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
  await expect(refreshDialog(page)).toBeVisible()

  // only ONE modal is ever active at a time (the manage dialog's own
  // markup unmounts while the wizard is open) -- a single Escape must
  // close just the wizard, never both dialogs at once.
  await page.keyboard.press('Escape')
  await expect(refreshDialog(page)).toBeHidden()
  await expect(manageDialog(page)).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(manageDialog(page)).toBeHidden()
})

test('column events: an explicit rename re-links a renamed header and a new column maps as a fresh number field; an unresolved event blocks continuing', async ({
  page,
}) => {
  await importItemsTable(page)
  await openManage(page)
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()

  // "weight" is renamed to "mass" (a missing-header event -- §DI9: never
  // inferred) alongside a genuinely new "rarity_score" column.
  await refreshDialog(page)
    .getByPlaceholder('Paste CSV or TSV text here')
    .fill('item_key,display_name,mass,rarity_score\nitm_a,Ember Blade,99,5\nitm_b,Iron Charm,3,2')
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
  await expect(refreshDialog(page).getByText(/is no longer in the new data/)).toBeVisible()

  // continuing with the rename left unresolved is refused, not silently
  // skipped -- validation is never bypassed just because the UI reached
  // the column-events step.
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
  await expect(refreshDialog(page).getByText('This column change needs a choice before continuing.')).toBeVisible()

  // #831: an incoming column is offered with its place and first value
  await refreshDialog(page).locator('li', { hasText: 'weight' }).locator('select').selectOption({ label: `"${iso('mass')}" (column 3, first value: ${iso('99')})` })
  await refreshDialog(page).getByRole('button', { name: 'Map more columns…' }).click()
  // scoped to the exact "not mapped" phrasing -- the RENAME select's own
  // <option> list (all incoming headers) also contains the literal text
  // "rarity_score", so a bare `hasText: 'rarity_score'` matches two `<li>`s.
  // The header is isolated at the display boundary (§L9.4), so the closing quote
  // is the sentence's and this crosses the boundary. EXACT, not optional: the
  // isolate is mandatory here, so its absence must fail.
  await refreshDialog(page)
    .locator('li', { hasText: `${iso('rarity_score')}" is not mapped` })
    .locator('select')
    .selectOption('number')

  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
  await expect(refreshDialog(page).getByText('2 new column values will be added')).toBeVisible()
  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()

  const after = await gs(page)
  expect(after.nodes.some((n) => n.data?.label?.includes('Ember Blade') && n.data?.value === 99)).toBe(true) // the renamed column's value still reaches the SAME Parameter
  expect(after.nodes.some((n) => n.data?.value === 5)).toBe(true) // the new rarity_score column materialized
  const table = (await dataImportTables(page))[0]
  expect(table.columns.some((c) => c.header === 'mass')).toBe(true) // the stored header updated
})

test('a missing row still referenced by another table blocks unlink/delete, naming the blocking table, and survives the commit untouched', async ({
  page,
}) => {
  await importItemsAndPoolTables(page)
  await openManage(page)
  const itemsRow = manageDialog(page).locator('.import__binding').nth(0)
  await itemsRow.getByRole('button', { name: 'Refresh…' }).click()

  // itm_a drops from the new Items paste -- but GachaPoolEntries' ppe_a
  // still has an item_key FK cell pointing at it (§DI-D21).
  await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('item_key,display_name,weight\nitm_b,Iron Charm,3')
  await refreshDialog(page).getByRole('button', { name: 'Next' }).click()

  // the blocking table NAME is a user value and is isolated (§L9.4)
  await expect(
    refreshDialog(page).getByText(`Still referenced by ${iso('GachaPoolEntries')}`),
  ).toBeVisible()
  await expect(refreshDialog(page).locator('li', { hasText: 'itm_a' }).locator('select')).toHaveCount(0) // no destructive choice offered at all

  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()

  // itm_a's row and Parameter both survive untouched -- never silently dropped.
  expect((await gs(page)).nodes.some((n) => n.data?.label === 'Items · Ember Blade · weight')).toBe(true)
  const items = (await dataImportTables(page)).find((t) => t.label === 'Items')!
  expect(items.rows.some((r) => r.sourceKey === 'itm_a')).toBe(true)
})

test('an FK re-point can be accepted or rejected; a rejected re-point reappears unresolved on the next refresh', async ({ page }) => {
  await importItemsAndPoolTables(page)
  await openManage(page)
  const poolRow = manageDialog(page).locator('.import__binding').nth(1)

  const refreshWithRepoint = async () => {
    await poolRow.getByRole('button', { name: 'Refresh…' }).click()
    await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('pool_entry_key,item_key,weight\nppe_a,itm_b,5')
    await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
  }

  await refreshWithRepoint()
  await expect(refreshDialog(page).getByText('1 foreign key changed')).toBeVisible()
  await refreshDialog(page).getByLabel(/Keep the old reference/).check() // reject
  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()

  const poolFkFor = async (sourceKey: string) => {
    const pool = (await dataImportTables(page)).find((t) => t.label === 'GachaPoolEntries')!
    const row = pool.rows.find((r) => r.sourceKey === sourceKey)!
    return Object.values(row.foreignKey)[0]
  }
  expect(await poolFkFor('ppe_a')).toBe('itm_a') // rejected -- base never moves, unlike a number conflict's "keep mine"

  // the SAME disagreement resurfaces on the next refresh -- rejecting is
  // "not yet decided," never "acknowledged and different".
  await refreshWithRepoint()
  await expect(refreshDialog(page).getByText('1 foreign key changed')).toBeVisible()
  await refreshDialog(page).getByLabel(/Accept the new reference/).check()
  await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
  await expect(refreshDialog(page)).toBeHidden()

  expect(await poolFkFor('ppe_a')).toBe('itm_b') // accepted -- base moves
})

// Issue #822 — a foreign-key change one side of which is an EMPTY cell. The
// commit stored that side as an empty text; a load stores nothing for an empty
// cell, so the tables held then differed from what a load returns and the
// refresh of every OTHER table was refused ("This data could not be stored
// safely…") until a reload. Both directions, on the real wizards, with the
// refresh of the other table carried to its commit and no reload in between.
for (const direction of [
  {
    name: 'an empty reference filled in the sheet and KEPT (the default choice)',
    imported: 'pool_entry_key,item_key,weight\nppe_a,,5',
    refreshed: 'pool_entry_key,item_key,weight\nppe_a,itm_a,5',
    choose: null,
  },
  {
    name: 'a reference emptied in the sheet and ACCEPTED',
    imported: 'pool_entry_key,item_key,weight\nppe_a,itm_a,5',
    refreshed: 'pool_entry_key,item_key,weight\nppe_a,,5',
    choose: /Accept the new reference/,
  },
] as const) {
  test(`${direction.name} stores no reference, and another table still refreshes without a reload (#822)`, async ({ page }) => {
    await importItemsAndPoolTables(page, direction.imported)
    await openManage(page)
    const poolFk = async () => (await dataImportTables(page)).find((t) => t.label === 'GachaPoolEntries')!.rows.find((r) => r.sourceKey === 'ppe_a')!.foreignKey

    // the change under test is on screen, with Keep as the choice nobody made
    await manageDialog(page).locator('.import__binding').nth(1).getByRole('button', { name: 'Refresh…' }).click()
    await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill(direction.refreshed)
    await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
    await expect(refreshDialog(page).getByText('1 foreign key changed')).toBeVisible()
    await expect(refreshDialog(page).getByLabel(/Keep the old reference/)).toBeChecked()
    if (direction.choose) await refreshDialog(page).getByLabel(direction.choose).check()
    await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
    await expect(refreshDialog(page)).toBeHidden()

    // the OTHER table refreshes, to its commit, with no reload
    await manageDialog(page).locator('.import__binding').nth(0).getByRole('button', { name: 'Refresh…' }).click()
    await refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here').fill('item_key,display_name,weight\nitm_a,Ember Blade,25\nitm_b,Iron Charm,3')
    await refreshDialog(page).getByRole('button', { name: 'Next' }).click()
    await expect(refreshDialog(page).getByText('1 value will update automatically')).toBeVisible()
    await expect(refreshDialog(page).getByText(/could not be stored safely/)).toHaveCount(0)
    await refreshDialog(page).getByRole('button', { name: 'Commit refresh' }).click()
    await expect(refreshDialog(page)).toBeHidden()
    expect((await gs(page)).nodes.find((n) => n.data?.label === 'Items · Ember Blade · weight')?.data?.value).toBe(25)

    // and no reference is held for the row: no entry, not an empty text
    expect(await poolFk()).toEqual({})
  })
}

// #615 follow-up — Back → Next keeps what was chosen while its input is the same.
// Column changes: kept while the incoming header row is cell for cell the same (the
// choices point at incoming columns by index). Review: kept while the plan's whole
// input is the same (the data rows, the header row, Ignore last N rows, the column
// pairings). Any of those changed: reset, as before.
test.describe('the refresh wizard keeps its choices across Back → Next while their input is the same (#615)', () => {
  // `weight` is gone (renamed to `mass`), `cost` is new, itm_b is missing, itm_c is added
  const PASTE = 'item_key,display_name,mass,cost\nitm_a,Ember Blade,99,4\nitm_c,Steel Ring,7,1'
  const dlg = refreshDialog
  const pasteBox = (page: Page) => dlg(page).getByPlaceholder('Paste CSV or TSV text here')
  const next = (page: Page) => dlg(page).getByRole('button', { name: 'Next' }).click()
  const back = (page: Page) => dlg(page).getByRole('button', { name: 'Back' }).click()
  const weightSelect = (page: Page) => dlg(page).locator('li', { hasText: 'is no longer in the new data' }).locator('select')
  const costSelect = (page: Page) => dlg(page).locator('li', { hasText: `${iso('cost')}" is not mapped` }).locator('select').first()
  const addC = (page: Page) => dlg(page).locator('li', { hasText: 'itm_c' }).getByRole('checkbox')
  const missingB = (page: Page) => dlg(page).locator('li', { hasText: 'itm_b' }).locator('select')
  const columnChanges = (page: Page) => dlg(page).getByRole('heading', { name: 'Column changes' })
  const commitButton = (page: Page) => dlg(page).getByRole('button', { name: 'Commit refresh' })

  async function openRefresh(page: Page, paste: string): Promise<void> {
    await importItemsTable(page)
    await openManage(page)
    await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
    await expect(dlg(page)).toBeVisible()
    await pasteBox(page).fill(paste)
  }
  /** on Column changes: weight → mass, Map more, cost → Number */
  async function chooseColumns(page: Page): Promise<void> {
    await weightSelect(page).selectOption({ label: `"${iso('mass')}" (column 3, first value: ${iso('99')})` }) // #831: place and first value
    await dlg(page).getByRole('button', { name: 'Map more columns…' }).click()
    await costSelect(page).selectOption('number')
  }
  async function expectColumnsKept(page: Page): Promise<void> {
    await expect(columnChanges(page)).toBeVisible()
    await expect(weightSelect(page)).toHaveValue('2') // `mass` is incoming column 2
    await expect(costSelect(page)).toBeVisible() // Map more still open
    await expect(costSelect(page)).toHaveValue('number')
  }
  async function expectColumnsReset(page: Page): Promise<void> {
    await expect(columnChanges(page)).toBeVisible()
    await expect(weightSelect(page)).toHaveValue('')
    await expect(costSelect(page)).toHaveCount(0) // Map more closed
  }
  /** on Review: add itm_c, unlink itm_b */
  async function chooseReview(page: Page): Promise<void> {
    await expect(commitButton(page)).toBeVisible()
    await addC(page).check()
    await missingB(page).selectOption('unlink')
  }
  async function expectReviewKept(page: Page): Promise<void> {
    await expect(commitButton(page)).toBeVisible()
    await expect(addC(page)).toBeChecked()
    await expect(missingB(page)).toHaveValue('unlink')
  }
  async function expectReviewReset(page: Page): Promise<void> {
    await expect(commitButton(page)).toBeVisible()
    await expect(addC(page)).not.toBeChecked()
    await expect(missingB(page)).toHaveValue('')
  }

  test('Column changes: Back → Next with nothing edited keeps the choices and Map more open', async ({ page }) => {
    await openRefresh(page, PASTE)
    await next(page)
    await chooseColumns(page)
    await back(page)
    await expect(pasteBox(page)).toBeVisible()
    await next(page)
    await expectColumnsKept(page)
  })

  test('Review: Back → Next, and Back to the paste and Next twice, keep the choices; Commit refresh applies them', async ({ page }) => {
    await openRefresh(page, PASTE)
    await next(page)
    await chooseColumns(page)
    await next(page)
    await chooseReview(page)

    await back(page)
    await expectColumnsKept(page)
    await next(page)
    await expectReviewKept(page)

    await back(page)
    await back(page)
    await expect(pasteBox(page)).toBeVisible()
    await next(page)
    await expectColumnsKept(page)
    await next(page)
    await expectReviewKept(page)

    await commitButton(page).click()
    await expect(dlg(page)).toBeHidden()
    const after = await gs(page)
    // itm_c added, as chosen
    expect(after.nodes.some((n) => n.data?.sourceKey === 'itm_c' && n.data?.label === 'Items · Steel Ring · mass' && n.data?.value === 7)).toBe(true)
    // itm_b kept as-is and unlinked, as chosen
    const b = after.nodes.find((n) => n.data?.label?.includes('Iron Charm'))
    expect(b).toBeDefined()
    expect(b!.data?.sourceKey).toBeUndefined()
    // the rename and the new column, as chosen
    expect(after.nodes.some((n) => n.data?.label?.includes('Ember Blade') && n.data?.value === 99)).toBe(true)
    expect(after.nodes.some((n) => n.data?.sourceKey === 'itm_a' && n.data?.value === 4)).toBe(true)
    const table = (await dataImportTables(page))[0]
    expect(table.columns.map((c) => c.header)).toEqual(expect.arrayContaining(['mass', 'cost']))
  })

  test('Review with no column change: Back to the paste and Next keeps the choices', async ({ page }) => {
    await openRefresh(page, 'item_key,display_name,weight\nitm_a,Ember Blade,10\nitm_c,Steel Ring,7')
    await next(page)
    await chooseReview(page)
    await back(page)
    await expect(pasteBox(page)).toBeVisible()
    await next(page)
    await expectReviewKept(page)
  })

  test('controls: another column order resets the Column changes choices', async ({ page }) => {
    await openRefresh(page, PASTE)
    await next(page)
    await chooseColumns(page)
    await back(page)
    await pasteBox(page).fill('item_key,display_name,cost,mass\nitm_a,Ember Blade,4,99\nitm_c,Steel Ring,1,7')
    await next(page)
    await expectColumnsReset(page)
  })

  test('controls: a changed data row, Ignore last N rows or column pairing resets the Review choices', async ({ page }) => {
    await openRefresh(page, `${PASTE}\nitm_d,Spare Part,1,1`)
    await next(page)
    await chooseColumns(page)
    await next(page)
    await chooseReview(page)

    // a data row: the column choices stay (same header row), the Review ones reset
    await back(page)
    await back(page)
    await pasteBox(page).fill(`${PASTE.replace('Steel Ring,7', 'Steel Ring,8')}\nitm_d,Spare Part,1,1`)
    await next(page)
    await expectColumnsKept(page)
    await next(page)
    await expectReviewReset(page)

    // Ignore last N rows
    await chooseReview(page)
    await back(page)
    await back(page)
    const ignore = dlg(page).getByLabel('Ignore last N rows')
    await ignore.fill('1')
    await ignore.press('Enter')
    await next(page)
    await expectColumnsKept(page)
    await next(page)
    await expectReviewReset(page)

    // a column pairing: cost mapped as a label instead of a number
    await chooseReview(page)
    await back(page)
    await costSelect(page).selectOption('label')
    await next(page)
    await expectReviewReset(page)
  })
})
