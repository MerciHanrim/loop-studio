import type { Locator, Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import {
  PROBE,
  WORK,
  changedKeys,
  clearProbeCalls,
  fillToTheLimit,
  freeUnits,
  keepKeys,
  probeCalls,
  tabEvents,
  watchProbe,
  watchingTab,
} from './support/storageRoom'

// Issue #795, the refresh step — a refresh of imported data that this browser's storage cannot keep.
// Pinned first as main `037e2ece` has it: pressing "Commit refresh" applies the refresh and closes the
// wizard at once, nothing is checked or asked before, and a refused write is said ~400 ms later in the
// general autosave words. The cases:
//   - the room left is smaller than what the refresh adds (rows confirmed);
//   - the review's own Cancel and Back, before anything is pressed;
//   - there is room: the refresh is saved, and another Loop Studio tab sees the record's write only;
//   - a refresh that makes the record smaller while the autosave is already refused: the write lands;
//   - a temporary session: nothing is stored.
// Every case records which writes of the probe key the page made, and whether the saved record and every
// other key are exactly as they were.

type Bridge = {
  __loop: {
    graph: { getState: () => { nodes: { data: { sourceKey?: string } }[]; addNodeAt: (k: string, p: { x: number; y: number }) => void } }
    autosave: { store: { getState: () => { failed: boolean; reason: string | null; afterImport: boolean } } }
  }
}

const nodeCount = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)
const storedWorkNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw).nodes as unknown[]).length : null
  }, WORK)
const notices = (page: Page) => page.locator('.boot-notices .boot-notice')
const autosaveNotice = (page: Page) => page.locator('.boot-notice--autosave')
const GENERAL_QUOTA = "Autosave has stopped: this browser's storage is full"

/** paste text at once, as a paste does: the native value setter and ONE input event */
const paste = (box: Locator, text: string) =>
  box.evaluate((el, value) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, text)

const csv = (keys: number[], price: (i: number) => number = (i) => i * 7) =>
  ['item_key,price,name', ...keys.map((i) => `itm_${i},${price(i)},Item ${i}`)].join('\n')
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

/** a saved document: one table of `rows` rows (key, number, label) imported through the wizard */
async function savedStock(page: Page, rows: number): Promise<void> {
  await watchProbe(page)
  await openApp(page)
  await resetAll(page)
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  const wizard = page.locator('.mcdlg--dataimport')
  await wizard.getByLabel('Table name').fill('Stock')
  await paste(wizard.getByPlaceholder('Paste CSV or TSV text here'), csv(range(0, rows)))
  const header = wizard.locator('.import__preview thead tr').first()
  for (const [i, role] of ['key', 'number', 'label'].entries()) await header.locator('select').nth(i).selectOption(role)
  for (let i = 0; i < 3 && (await wizard.locator('.import__review').count()) === 0; i++) await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  await expect.poll(() => storedWorkNodes(page), { message: 'the imported record landed' }).toBe(rows)
  await clearProbeCalls(page) // the Import's own probe is not this spec's
}

const refreshDialog = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
/** the refresh wizard of the one table, at its review step with `text` pasted */
async function toRefreshReview(page: Page, text: string): Promise<Locator> {
  // by keyboard: while the autosave notice shows, it lies over the menu bar's Data button at 1280×800
  // and takes its clicks (observed 2026-12-05, main `037e2ece`; reported, outside this spec)
  await page.getByRole('button', { name: 'Data' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).press('Enter')
  await page.getByRole('dialog', { name: 'Manage spreadsheet bindings' }).getByRole('button', { name: 'Refresh…' }).click()
  const dlg = refreshDialog(page)
  await expect(dlg).toBeVisible()
  await paste(dlg.getByPlaceholder('Paste CSV or TSV text here'), text)
  await dlg.getByRole('button', { name: 'Next' }).click()
  await expect(dlg.getByRole('button', { name: 'Commit refresh' })).toBeVisible()
  return dlg
}
const confirmAdds = async (dlg: Locator, keys: number[]) => {
  for (const i of keys) await dlg.locator('li', { hasText: `itm_${i}` }).getByRole('checkbox').check()
}

/** the general notice for a full storage, and only that */
async function expectGeneralQuotaNotice(page: Page): Promise<void> {
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')
  await expect(autosaveNotice(page)).not.toHaveAttribute('data-after-import', '')
  await expect(autosaveNotice(page).locator('.boot-notice__text')).toContainText(GENERAL_QUOTA)
  await expect(notices(page)).toHaveCount(1)
}

test('the room left is smaller than the refresh adds: Commit refresh applies it at once, nothing asked, the general notice after', async ({ page }) => {
  await savedStock(page, 10)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000) // some room, less than 20 new rows and their Parameters need
  await keepKeys(page)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  // today (main `037e2ece`): applied and closed at once; no check, no question
  await expect(dlg).toBeHidden()
  expect(await nodeCount(page)).toBe(30)
  expect(await probeCalls(page)).toEqual([])
  // the refused write is said in the general words, after the autosave's delay
  await expectGeneralQuotaNotice(page)
  expect(await storedWorkNodes(page)).toBe(10) // the record before the refresh, as it was
  expect(await changedKeys(page)).toEqual([])
})

test('the review’s Cancel and Back apply nothing and check nothing', async ({ page }) => {
  await savedStock(page, 10)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000)
  await keepKeys(page)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  // Back: to the paste step, nothing applied
  await dlg.getByRole('button', { name: 'Back' }).click()
  await expect(dlg.getByPlaceholder('Paste CSV or TSV text here')).toBeVisible()
  expect(await nodeCount(page)).toBe(10)
  // Next again: the same review, the confirmed rows still checked
  await dlg.getByRole('button', { name: 'Next' }).click()
  await expect(dlg.locator('li', { hasText: 'itm_29' }).getByRole('checkbox')).toBeChecked()
  // Cancel: the wizard closes, nothing applied
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toBeHidden()
  expect(await nodeCount(page)).toBe(10)
  await expect(notices(page)).toHaveCount(0)
  expect(await probeCalls(page)).toEqual([])
  expect(await changedKeys(page)).toEqual([])
})

test('room for the refresh: it is saved, nothing is said, and another tab sees the record’s write only', async ({ page, context }) => {
  await savedStock(page, 10)
  const other = await watchingTab(context)
  await keepKeys(page)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expect(dlg).toBeHidden()
  await expect.poll(() => storedWorkNodes(page)).toBe(30)
  await expect(notices(page)).toHaveCount(0)
  expect(await probeCalls(page)).toEqual([])
  expect(await changedKeys(page)).toEqual([WORK])
  // today: the record's write only, no probe key
  await expect.poll(() => tabEvents(other)).toEqual([WORK])
  expect(await tabEvents(other)).not.toContain(PROBE)
  await other.close()
})

test('a refresh that makes the record smaller while the autosave is refused: the write lands and the notice goes', async ({ page }) => {
  await savedStock(page, 30)
  expect(await fillToTheLimit(page)).toBe(true)
  // an edit the full storage refuses: the general notice
  await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().addNodeAt('pool', { x: 40, y: 40 }))
  await expectGeneralQuotaNotice(page)
  expect(await storedWorkNodes(page)).toBe(30)
  await keepKeys(page)
  // the source drops 20 rows; deleting them makes the document smaller than the record kept
  const dlg = await toRefreshReview(page, csv(range(0, 10)))
  for (const i of range(10, 30)) await dlg.locator('li', { hasText: `itm_${i}` }).locator('select').selectOption('delete')
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expect(dlg).toBeHidden()
  expect(await nodeCount(page)).toBe(11)
  await expect.poll(() => storedWorkNodes(page), { message: 'the smaller record landed' }).toBe(11)
  await expect(autosaveNotice(page)).toHaveCount(0)
  expect(await probeCalls(page)).toEqual([])
  expect(await changedKeys(page)).toEqual([WORK])
})

test.describe('a temporary session', () => {
  test.use({ storageMode: 'temporary' })
  test('the refresh is applied, nothing is checked, nothing reaches the browser’s storage', async ({ page }) => {
    await watchProbe(page)
    await openApp(page)
    // a temporary session reads no stored key, so the first-run Welcome card is offered and its scrim
    // would take the clicks below: skipped through the product's own action
    await page.evaluate(() => (window as unknown as { __loop: { tour: { getState: () => { skipWelcome: () => void } } } }).__loop.tour.getState().skipWelcome())
    await expect(page.locator('.tour-scrim')).toHaveCount(0)
    await resetAll(page)
    await keepKeys(page)
    await page.getByRole('button', { name: 'Data' }).click()
    await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
    const wizard = page.locator('.mcdlg--dataimport')
    await wizard.getByLabel('Table name').fill('Stock')
    await paste(wizard.getByPlaceholder('Paste CSV or TSV text here'), csv(range(0, 10)))
    const header = wizard.locator('.import__preview thead tr').first()
    for (const [i, role] of ['key', 'number', 'label'].entries()) await header.locator('select').nth(i).selectOption(role)
    for (let i = 0; i < 3 && (await wizard.locator('.import__review').count()) === 0; i++) await wizard.getByRole('button', { name: 'Next' }).click()
    await wizard.getByRole('button', { name: 'Import' }).click()
    await expect(wizard).toBeHidden()
    const dlg = await toRefreshReview(page, csv(range(0, 30)))
    await confirmAdds(dlg, range(10, 30))
    await dlg.getByRole('button', { name: 'Commit refresh' }).click()
    await expect(dlg).toBeHidden()
    expect(await nodeCount(page)).toBe(30)
    await expect(autosaveNotice(page)).toHaveCount(0)
    expect(await probeCalls(page)).toEqual([])
    expect(await changedKeys(page)).toEqual([])
  })
})
