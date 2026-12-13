import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { expectRevisionOpen, replaceDocument } from './support/replaceQuestion'

// #855 — a proposal that imports a table, reviewed with "Choose changes" in the real Review
// dialog. The tables are one line (SEMANTICS-R8.md §R8-6: taking it replaces the document's whole
// list of tables); it names the tables it brings in and the ones it would remove before it is
// checked, a conflicting one is not checked by default, and a Parameter is never taken without
// the table it depends on: the dialog says so and the Apply stays off. Then the import wizard's
// sentence about Parameters that refer to a table not in the document (B1): a same-name
// possibility only on a row-Key-and-name match, the plain fact on a row-Key match whose name was
// changed by hand, nothing otherwise.
//
// The proposal is made in the page with the product's own steps (as in the #855 study): a project
// revision r0 is exported, a proposal p0 of it is opened as a document, the table is imported
// through the real wizard, `planProposal` writes p1, and the reviewer reopens r0 from its file.

type L = { __loop: Record<string, any> }

const state = (page: Page) =>
  page.evaluate(() => {
    const X = (window as unknown as L).__loop
    return {
      params: (X.graph.getState().nodes as { data: Record<string, unknown> }[]).filter((n) => n.data.kind === 'parameter').length,
      tables: (X.dataImport.getState().tables as { label: string }[]).map((t) => t.label),
    }
  })
async function setFile(page: Page, name: string, text: string): Promise<void> {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
}
const wizard = (page: Page) => page.getByRole('dialog', { name: 'Import spreadsheet data' })
const ITEMS = 'item_key,display_name,weight\nitm_a,Ember Blade,10\nitm_b,Iron Charm,3'

/** the import wizard up to its last step: a key, a label and a number column */
async function wizardToReview(page: Page, name: string, csv: string): Promise<void> {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await expect(wizard(page)).toBeVisible()
  await wizard(page).getByLabel('Table name').fill(name)
  await wizard(page).getByPlaceholder('Paste CSV or TSV text here').fill(csv)
  const head = wizard(page).locator('.import__preview thead tr').first()
  await head.locator('select').nth(0).selectOption('key')
  await head.locator('select').nth(1).selectOption('label')
  await head.locator('select').nth(2).selectOption('number')
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Next' }).click()
}
async function importTable(page: Page, name: string, csv: string): Promise<void> {
  await wizardToReview(page, name, csv)
  await wizard(page).getByRole('button', { name: 'Import' }).click()
  await expect(wizard(page)).toBeHidden()
}

/** r0 exported; p0 opened as a document; the Items table imported; p1 written; r0 reopened from its file */
async function makeProposal(page: Page): Promise<string> {
  await openApp(page)
  await resetAll(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  const revText = await page.evaluate(async () => {
    const X = (window as unknown as L).__loop
    X.project.getState().clear()
    X.review.getState().close()
    const G = X.graph.getState()
    G.newGraph()
    G.addNodeAt('source', { x: 0, y: 0 })
    G.addNodeAt('pool', { x: 240, y: 0 })
    const P = X.project.getState()
    const plan = P.planRevision({})
    P.commitRevisionExport(plan.plan)
    const p0 = X.project.getState().planProposal({})
    if (!p0.ok) throw new Error('p0')
    const r = await X.revisionIO.routeImport(p0.text)
    if (r.kind !== 'proposal') throw new Error('route p0 ' + r.kind)
    X.revisionIO.openPendingProposalAsDocument(r)
    X.review.getState().close()
    return plan.text as string
  })
  await importTable(page, 'Items', ITEMS)
  const text = await page.evaluate(() => {
    const r = (window as unknown as L).__loop.project.getState().planProposal({})
    if (!r.ok) throw new Error('planProposal')
    return r.text as string
  })
  await replaceDocument(page, { kind: 'file', text: revText }, () => setFile(page, 'r0.json', revText), () => expectRevisionOpen(page, revText))
  await expect.poll(() => state(page)).toEqual({ params: 0, tables: [] })
  return text
}

async function chooseChanges(page: Page, text: string): Promise<void> {
  await setFile(page, 'proposal.json', text)
  await expect(page.locator('.review')).toBeVisible()
  await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
  await expect(page.locator('.review__hunks')).toBeVisible()
}
const tablesRow = (page: Page) => page.locator('.review__hunk').filter({ has: page.locator('[data-hunk="data-imports"]') })
const tablesBox = (page: Page) => page.locator('[data-hunk="data-imports"]')
const applySelected = (page: Page) => page.locator('.review__actions button', { hasText: /^Apply/ }).filter({ hasText: /selected/ })
const needsNotice = (page: Page) => page.getByTestId('review-tables-needed')

test.describe('#855 — the imported tables in a chosen Apply', () => {
  test('the line names the table it brings in, is checked when clean, and the Parameters arrive with it', async ({ page }) => {
    const text = await makeProposal(page)
    await chooseChanges(page, text)
    await expect(page.locator('.review__diff [data-diff="data-imports"]')).toHaveText('imported tables')
    await expect(tablesRow(page).locator('[data-tables="brings"]')).toHaveText('Brings in: ⁨Items⁩')
    await expect(tablesRow(page).locator('[data-tables="removes"]')).toHaveCount(0)
    await expect(tablesBox(page)).toBeChecked()
    // each Parameter line names the table it needs
    await expect(page.locator('[data-needs-table]')).toHaveText(['needs the imported table ⁨Items⁩', 'needs the imported table ⁨Items⁩'])
    await expect(needsNotice(page)).toHaveCount(0)
    await expect(applySelected(page)).toBeEnabled()
    await applySelected(page).click()
    await expect(page.locator('.review')).toBeHidden()
    expect(await state(page)).toEqual({ params: 2, tables: ['Items'] })
  })

  test('without the tables line the Parameters are refused before Apply, and nothing changes', async ({ page }) => {
    const text = await makeProposal(page)
    await chooseChanges(page, text)
    await tablesBox(page).uncheck()
    await expect(needsNotice(page)).toHaveText(
      'Some Parameters you chose need the imported tables ⁨Items⁩, which you have not taken. Take the imported tables as well, or leave those Parameters.',
    )
    await expect(applySelected(page)).toBeDisabled()
    // leaving the Parameters too lifts the refusal: the selection is empty of them
    for (const box of await page.locator('.review__hunk').filter({ has: page.locator('[data-needs-table]') }).locator('input[type=checkbox]').all()) await box.uncheck()
    await expect(needsNotice(page)).toHaveCount(0)
    expect(await state(page)).toEqual({ params: 0, tables: [] })
  })

  test('a document with its own table: the line says it would remove it, and nothing is checked by default', async ({ page }) => {
    const text = await makeProposal(page)
    // the reviewer imports a table of their own after the proposal's base
    await importTable(page, 'Local', 'k,name,amount\nx1,First,1')
    expect(await state(page)).toEqual({ params: 1, tables: ['Local'] })
    await chooseChanges(page, text)
    await expect(tablesRow(page)).toHaveClass(/review__hunk--conflict/)
    await expect(tablesRow(page).locator('[data-tables="brings"]')).toHaveText('Brings in: ⁨Items⁩')
    await expect(tablesRow(page).locator('[data-tables="removes"]')).toHaveText('Removes from this document: ⁨Local⁩')
    await expect(tablesBox(page)).not.toBeChecked()
    // the Parameters that need it are not checked either, so the defaults are never refused
    const paramBoxes = page.locator('.review__hunk').filter({ has: page.locator('[data-needs-table]') }).locator('input[type=checkbox]')
    await expect(paramBoxes).toHaveCount(2)
    for (const box of await paramBoxes.all()) await expect(box).not.toBeChecked()
    await expect(needsNotice(page)).toHaveCount(0)
  })
})

/** a document whose two Parameters refer to a table it does not hold (as an older split Apply left them) */
const orphanDoc = (second: { label: string; auto: boolean }) =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'old_a', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'Items · Ember Blade · weight', value: 10, sourceTableId: 'gone', sourceKey: 'itm_a', sourceColumnId: 'c1', labelAutoComposed: true } },
      { id: 'old_b', type: 'parameter', position: { x: 0, y: 200 }, data: { kind: 'parameter', label: second.label, value: 3, sourceTableId: 'gone', sourceKey: 'itm_b', sourceColumnId: 'c1', labelAutoComposed: second.auto } },
    ],
    edges: [],
  })
const unlinked = (page: Page, which: 'same-name' | 'key-only') => wizard(page).locator(`[data-import-unlinked="${which}"]`)

test.describe('#855 B1 — the import wizard and Parameters left without a table', () => {
  async function open(page: Page, doc: string): Promise<void> {
    await openApp(page)
    await resetAll(page)
    await setFile(page, 'doc.json', doc)
    await expect(page.locator('.react-flow__node[data-id="old_a"]')).toBeVisible()
  }

  test('the same row Key and automatic name: the same-name sentence, as a possibility, with its count', async ({ page }) => {
    await open(page, orphanDoc({ label: 'Items · Iron Charm · weight', auto: true }))
    await wizardToReview(page, 'Items', ITEMS)
    await expect(unlinked(page, 'same-name')).toHaveText(
      'Parameters that refer to a table not in this document and have the same row Key and name as one this import makes: 2. This import may make Parameters with the same names. Nothing links those to this import; Refresh or manage imported tables lists them.',
    )
    await expect(unlinked(page, 'key-only')).toHaveCount(0)
  })

  test('one renamed by hand: that one gets only the plain sentence', async ({ page }) => {
    await open(page, orphanDoc({ label: 'Charm weight', auto: false }))
    await wizardToReview(page, 'Items', ITEMS)
    await expect(unlinked(page, 'same-name')).toContainText(': 1.')
    await expect(unlinked(page, 'key-only')).toHaveText(
      'Parameters that refer to a table not in this document and have the same row Key as one this import makes: 1. Nothing links them to this import; Refresh or manage imported tables lists them.',
    )
  })

  test('an unrelated table (no row Key in common): neither sentence', async ({ page }) => {
    await open(page, orphanDoc({ label: 'Items · Iron Charm · weight', auto: true }))
    await wizardToReview(page, 'Prices', 'sku,title,price\nsku_1,Tea,4')
    await expect(wizard(page).getByRole('button', { name: 'Import' })).toBeVisible()
    await expect(wizard(page).locator('[data-import-unlinked]')).toHaveCount(0)
  })
})
