import type { Locator, Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import {
  PROBE,
  WORK,
  changedKeys,
  clearProbeCalls,
  expectWarningLook,
  fillToTheLimit,
  freeUnits,
  keepKeys,
  probeCalls,
  probedOnce,
  tabEvents,
  watchProbe,
  watchingTab,
} from './support/storageRoom'

// Issue #795, the refresh step — a refresh of imported data that this browser's storage cannot keep.
// Pinned first as main `037e2ece` had it: pressing "Commit refresh" applied the refresh and closed the
// wizard at once, nothing was checked or asked before, and a refused write was said ~400 ms later in the
// general autosave words. The lines marked "was" say what changed (Lumi 2026-12-05, option c): when
// "Commit refresh" is pressed, the page writes the probe key once with exactly the growth this refresh
// would make, with the choices made and the canvas origin of that press, and removes it. Only a refusal
// stops the refresh: a warning with Back and "Refresh anyway" shows before anything is applied. The
// record is written right after the refresh, and a refusal is said in the refresh's own words, in the
// same banner. The cases:
//   - the room left is smaller than what the refresh adds (rows confirmed): the warning, then
//     "Refresh anyway" and the refresh's own notice;
//   - the warning's Back (the review again, every choice kept) and Cancel: nothing applied;
//   - the review's own Cancel and Back, before anything is pressed;
//   - there is room: the refresh is saved, nothing is said, and another Loop Studio tab sees the probe's
//     write and removal and then the record's write;
//   - (new with the change) the room left is EXACTLY the growth the press measured: no warning, the
//     refresh is saved; one unit less: the warning;
//   - a refresh that makes the record smaller while the autosave is already refused: no probe, the
//     write lands;
//   - a temporary session: nothing is checked, nothing is stored.
// Every case records which writes of the probe key the page made, and whether the saved record and every
// other key are exactly as they were.

type Bridge = {
  __loop: {
    graph: { getState: () => { nodes: unknown[]; addNodeAt: (k: string, p: { x: number; y: number }) => void; undo: () => void } }
  }
}

const nodeCount = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)
const storedWorkNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw).nodes as unknown[]).length : null
  }, WORK)
const recordLength = (page: Page) => page.evaluate((key) => localStorage.getItem(key)!.length, WORK)
const notices = (page: Page) => page.locator('.boot-notices .boot-notice')
const autosaveNotice = (page: Page) => page.locator('.boot-notice--autosave')
const GENERAL_QUOTA = "Autosave has stopped: this browser's storage is full"
const REFRESH_NOTICE = 'The refreshed data is in the current document, but it was not saved in this browser. Export a file to keep it.'
const WARNING = 'This browser does not have room left to save the diagram with this refresh. You can still refresh, but export a file afterwards to keep it.'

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

/** the press's warning, in place of the review: its text, its look, Back focused, nothing applied yet */
async function expectRefreshWarning(page: Page, dlg: Locator, nodesBefore: number): Promise<void> {
  const warning = dlg.locator('[data-refresh-storage-short]')
  await expect(warning).toBeVisible()
  await expect(warning).toHaveAttribute('role', 'status')
  await expect(warning).toHaveText(WARNING)
  await expectWarningLook(warning)
  await expect(dlg.locator('.import__review')).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Commit refresh' })).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Back' })).toBeFocused()
  await expect(dlg.getByRole('button', { name: 'Refresh anyway' })).toBeVisible()
  expect(await nodeCount(page)).toBe(nodesBefore)
}
/** the general notice for a full storage, and only that */
async function expectGeneralQuotaNotice(page: Page): Promise<void> {
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')
  await expect(autosaveNotice(page)).not.toHaveAttribute('data-after')
  await expect(autosaveNotice(page).locator('.boot-notice__text')).toContainText(GENERAL_QUOTA)
  await expect(notices(page)).toHaveCount(1)
}
/** the one banner after a refused refresh: in the refresh's words, with its Export */
async function expectRefreshNotice(page: Page): Promise<void> {
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')
  await expect(autosaveNotice(page)).toHaveAttribute('data-after', 'refresh')
  await expect(autosaveNotice(page).locator('.boot-notice__text')).toHaveText(REFRESH_NOTICE)
  await expect(autosaveNotice(page).getByRole('button')).toHaveText('Export Graph JSON')
  await expect(notices(page)).toHaveCount(1) // never the general words beside it
}

test('the room left is smaller than the refresh adds: the warning before anything is applied, then Refresh anyway and the refresh’s own notice', async ({ page }) => {
  await savedStock(page, 10)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000) // some room, less than 20 new rows and their Parameters need
  await keepKeys(page)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  // was (main `037e2ece`): applied and closed at once; no check, no question
  await expectRefreshWarning(page, dlg, 10)
  expect(await probedOnce(page, 'QuotaExceededError')).toBeGreaterThan(1_000)
  expect(await changedKeys(page)).toEqual([]) // the record and every other key as they were
  // the warning does not stop the refresh
  await dlg.getByRole('button', { name: 'Refresh anyway' }).click()
  await expect(dlg).toBeHidden()
  expect(await nodeCount(page)).toBe(30)
  expect((await probeCalls(page)).length).toBe(2) // "Refresh anyway" does not probe again
  // was: the general words, after the autosave's delay
  await expectRefreshNotice(page)
  expect(await storedWorkNodes(page)).toBe(10) // the record before the refresh, as it was
  expect(await changedKeys(page)).toEqual([])
  // Undo the refresh: the write lands again and the notice goes
  await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().undo())
  await expect(autosaveNotice(page)).toHaveCount(0)
  expect(await storedWorkNodes(page)).toBe(10)
})

test('the warning’s Back returns to the review with every choice kept, and its Cancel closes: nothing applied', async ({ page }) => {
  await savedStock(page, 10)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000)
  await keepKeys(page)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expectRefreshWarning(page, dlg, 10)
  // Back: the same review, the confirmed rows still checked, the refresh button focused again
  await dlg.getByRole('button', { name: 'Back' }).click()
  await expect(dlg.locator('[data-refresh-storage-short]')).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Commit refresh' })).toBeFocused()
  for (const i of [10, 29]) await expect(dlg.locator('li', { hasText: `itm_${i}` }).getByRole('checkbox')).toBeChecked()
  expect(await nodeCount(page)).toBe(10)
  await expect(notices(page)).toHaveCount(0)
  // pressed again: asked again, once more
  await clearProbeCalls(page)
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expectRefreshWarning(page, dlg, 10)
  await probedOnce(page, 'QuotaExceededError')
  // Cancel: the wizard closes, nothing applied
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toBeHidden()
  expect(await nodeCount(page)).toBe(10)
  await expect(notices(page)).toHaveCount(0)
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

test('room for the refresh: it is saved, nothing is said, and another tab sees the probe and then the record’s write', async ({ page, context }) => {
  await savedStock(page, 10)
  const other = await watchingTab(context)
  await keepKeys(page)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expect(dlg).toBeHidden()
  await expect.poll(() => storedWorkNodes(page)).toBe(30)
  await expect(notices(page)).toHaveCount(0)
  await probedOnce(page, 'ok') // was (main `037e2ece`): no probe
  expect(await changedKeys(page)).toEqual([WORK])
  // was: the record's write only
  await expect.poll(() => tabEvents(other)).toEqual([PROBE, PROBE, WORK])
  await expect(notices(other)).toHaveCount(0)
  await other.close()
})

test('the room left is exactly the growth the press measured: no warning, and the refresh is saved', async ({ page }) => {
  await savedStock(page, 10)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  // the growth, read from a first press the browser refuses
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expectRefreshWarning(page, dlg, 10)
  const growth = await probedOnce(page, 'QuotaExceededError')
  await dlg.getByRole('button', { name: 'Back' }).click()
  // exactly that room
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, growth)
  const before = await recordLength(page)
  await keepKeys(page)
  await clearProbeCalls(page)
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expect(dlg).toBeHidden()
  expect(await probedOnce(page, 'ok')).toBe(growth) // the same growth: the press's ids are handed back
  await expect(notices(page)).toHaveCount(0)
  expect(await storedWorkNodes(page)).toBe(30)
  // the record grew by exactly what the press measured, into exactly the room there was
  expect(await recordLength(page)).toBe(before + growth)
  expect(await changedKeys(page)).toEqual([WORK])
})

test('one unit less than the growth: the warning, and the write is refused right after the refresh', async ({ page }) => {
  await savedStock(page, 10)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000)
  const dlg = await toRefreshReview(page, csv(range(0, 30)))
  await confirmAdds(dlg, range(10, 30))
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expectRefreshWarning(page, dlg, 10)
  const growth = await probedOnce(page, 'QuotaExceededError')
  await dlg.getByRole('button', { name: 'Back' }).click()
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, growth - 1)
  await keepKeys(page)
  await clearProbeCalls(page)
  await dlg.getByRole('button', { name: 'Commit refresh' }).click()
  await expectRefreshWarning(page, dlg, 10)
  expect(await probedOnce(page, 'QuotaExceededError')).toBe(growth)
  expect(await changedKeys(page)).toEqual([])
  await dlg.getByRole('button', { name: 'Refresh anyway' }).click()
  await expect(dlg).toBeHidden()
  await expectRefreshNotice(page)
  expect(await storedWorkNodes(page)).toBe(10)
  expect(await changedKeys(page)).toEqual([])
})

test('a refresh that makes the record smaller while the autosave is refused: no probe, the write lands and the notice goes', async ({ page }) => {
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
