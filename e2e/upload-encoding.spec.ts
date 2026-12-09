import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// #830 — an uploaded CSV/TSV that is not UTF-8 (Excel's plain "CSV" on a Korean system writes CP949) is refused with
// how to fix it, in all three places a file is chosen: the import wizard, the refresh wizard and the timetable
// dialog. A refused file changes nothing: the text box, the preview, the document and the stored record keep what
// they had. UTF-8 with a mark (Excel's "CSV UTF-8") and UTF-16LE with a mark (Excel's "Unicode Text") are read.

const NOT_UTF8 =
  'This file is not in UTF-8, so its text cannot be read correctly, and nothing was taken from it. In Excel, use Save As and choose CSV UTF-8 as the file type, or copy the cells and paste them here instead.'
const FIRE_SWORD_CP949 = Buffer.from([0xba, 0xd2, 0xb2, 0xc9, 0xb0, 0xcb]) // "불꽃검"
const cp949File = (head: string, tail: string) => ({
  name: 'items.csv',
  mimeType: 'text/csv',
  buffer: Buffer.concat([Buffer.from(head, 'ascii'), FIRE_SWORD_CP949, Buffer.from(tail, 'ascii')]),
})
const KOREAN = 'item_key,display_name,weight\nitm_a,불꽃검,10\nitm_b,철방패,3'

const wizard = (page: Page) => page.getByRole('dialog', { name: 'Import spreadsheet data' })
const refreshDialog = (page: Page) => page.getByRole('dialog', { name: /^Refresh "/ })
const manageDialog = (page: Page) => page.getByRole('dialog', { name: 'Manage spreadsheet bindings' })
const timetable = (page: Page) => page.getByRole('dialog', { name: 'New timetable' })

async function upload(page: Page, scope: ReturnType<Page['locator']>, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser')
  await scope.getByRole('button', { name: 'Upload file…' }).click()
  await (await chooser).setFiles(file)
}
const preview = (scope: ReturnType<Page['locator']>) =>
  scope
    .locator('.import__preview')
    .first()
    .evaluate((t) => [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim())))
const tables = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __loop: { dataImport: { getState: () => { tables: { rows: { sourceKey: string; label: Record<string, string> }[] }[] } } } }).__loop.dataImport
      .getState()
      .tables.map((t) => t.rows.map((r) => [r.sourceKey, ...Object.values(r.label)])),
  )
const record = (page: Page) => page.evaluate(() => localStorage.getItem('loop-studio:graph:v1'))
const flushed = (page: Page) => page.waitForTimeout(600) // past the 400 ms autosave

async function openWizard(page: Page) {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Import spreadsheet values as Parameters…' }).click()
  await expect(wizard(page)).toBeVisible()
  await wizard(page).getByLabel('Table name').fill('Items')
}
async function importPasted(page: Page, text: string) {
  await openWizard(page)
  await wizard(page).getByPlaceholder('Paste CSV or TSV text here').fill(text)
  const headerRow = wizard(page).locator('.import__preview thead tr').first()
  for (const [i, k] of ['key', 'label', 'number'].entries()) await headerRow.locator('select').nth(i).selectOption(k)
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Next' }).click()
  await wizard(page).getByRole('button', { name: 'Import' }).click()
  await expect(wizard(page)).toBeHidden()
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test('the import wizard refuses a CP949 file and keeps the pasted text, the preview, the document and the record', async ({ page }) => {
  await openWizard(page)
  const box = wizard(page).getByPlaceholder('Paste CSV or TSV text here')
  await box.fill(KOREAN)
  await expect(wizard(page).locator('.import__preview tbody tr')).toHaveCount(2)
  const previewBefore = await preview(wizard(page))
  await flushed(page)
  const recordBefore = await record(page)

  await upload(page, wizard(page), cp949File('item_key,display_name,weight\nitm_a,', ',10\n'))
  await expect(wizard(page).locator('[data-import-file-error="encoding"]')).toHaveText(NOT_UTF8)
  await expect(box).toHaveValue(KOREAN)
  expect(await preview(wizard(page))).toEqual(previewBefore)
  await flushed(page)
  expect(await tables(page)).toEqual([])
  expect(await record(page)).toBe(recordBefore)

  // typing clears the message, as for a failed read
  await box.fill(KOREAN + '\n')
  await expect(wizard(page).locator('[data-import-file-error]')).toHaveCount(0)
})

test('the import wizard reads UTF-8 with a mark and UTF-16LE with a mark', async ({ page }) => {
  await openWizard(page)
  await upload(page, wizard(page), { name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(KOREAN, 'utf8')]) })
  await expect.poll(() => preview(wizard(page))).toEqual([['itm_a', '불꽃검', '10'], ['itm_b', '철방패', '3']])
  await expect(wizard(page).locator('[data-import-file-error]')).toHaveCount(0)

  const tsv = KOREAN.replace(/,/g, '\t')
  await upload(page, wizard(page), { name: 'items.txt', mimeType: 'text/plain', buffer: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, 'utf16le')]) })
  await expect(wizard(page).getByPlaceholder('Paste CSV or TSV text here')).toHaveValue(tsv)
  await expect.poll(() => preview(wizard(page))).toEqual([['itm_a', '불꽃검', '10'], ['itm_b', '철방패', '3']])
  await expect(wizard(page).locator('[data-import-file-error]')).toHaveCount(0)
})

test('the refresh wizard refuses a CP949 file and changes no stored row', async ({ page }) => {
  await importPasted(page, KOREAN)
  const rowsBefore = await tables(page)
  expect(rowsBefore).toEqual([[['itm_a', '불꽃검'], ['itm_b', '철방패']]])
  await flushed(page)
  const recordBefore = await record(page)

  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'Refresh or manage imported tables…' }).click()
  await manageDialog(page).getByRole('button', { name: 'Refresh…' }).click()
  await expect(refreshDialog(page)).toBeVisible()
  const box = refreshDialog(page).getByPlaceholder('Paste CSV or TSV text here')
  const boxBefore = await box.inputValue()

  await upload(page, refreshDialog(page), cp949File('item_key,display_name,weight\nitm_a,', ',10\n'))
  await expect(refreshDialog(page).locator('[data-import-file-error="encoding"]')).toHaveText(NOT_UTF8)
  await expect(box).toHaveValue(boxBefore)
  await page.keyboard.press('Escape')
  await expect(refreshDialog(page)).toBeHidden()
  await flushed(page)
  expect(await tables(page)).toEqual(rowsBefore)
  expect(await record(page)).toBe(recordBefore)
})

test('the timetable dialog refuses a CP949 file and keeps its text', async ({ page }) => {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem', { name: 'New timetable…' }).click()
  await expect(timetable(page)).toBeVisible()
  const box = timetable(page).locator('textarea')
  await box.fill('time,rate\n0,5\n10,8')
  await expect(timetable(page).getByText('Rows read: 2')).toBeVisible()

  await timetable(page).locator('input[type="file"]').setInputFiles(cp949File('time,', '\n0,5\n'))
  await expect(timetable(page).getByRole('alert')).toHaveText(NOT_UTF8)
  await expect(box).toHaveValue('time,rate\n0,5\n10,8')
  await expect(timetable(page).getByText('Rows read: 2')).toBeVisible()
})
