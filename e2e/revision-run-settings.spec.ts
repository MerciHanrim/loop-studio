import { readFileSync } from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { openFileSubmenu, openMonteCarloDialog, pickTemplate } from './support/workbenchMenus'

// #874 (review R2-8, SEMANTICS-R.md §R1 "Run settings") — a Project revision and
// a proposal carry the session's run settings as `runSettings`, reference
// information outside every digest. Opening a revision file and "Open as a
// document" apply them; the Review and an Apply keep the session's settings.

type L = { __loop: Record<string, { getState: () => any }> }
const textOf = async (dl: Download | null): Promise<string> => readFileSync((await dl!.path())!, 'utf8')
const nodeCount = (page: Page) => page.evaluate(() => (window as unknown as L).__loop.graph.getState().nodes.length)
const locked = (page: Page) => page.evaluate(() => (window as unknown as L).__loop.ui.getState().canvasLocked as boolean)
const tracked = (page: Page) => page.evaluate(() => ((window as unknown as L).__loop.mc.getState().config.tracked as string[]).length)
const lockBtn = (page: Page) => page.locator('.wb-toolrow [data-tool="lock"]')

async function exportVia(page: Page, name: RegExp): Promise<string> {
  await openFileSubmenu(page, 'export')
  const wait = page.waitForEvent('download', { timeout: 5000 }).catch(() => null)
  await page.locator('.toolbar__actions .menu__pop .menu__item').filter({ has: page.locator('.menu__name', { hasText: name }) }).click()
  const dlg = page.locator('.mcdlg--confirm')
  if (await dlg.waitFor({ state: 'visible', timeout: 800 }).then(() => true, () => false)) {
    await dlg.getByRole('button', { name: /export revision|save workspace/i }).click()
    await expect(dlg).toHaveCount(0)
  }
  return textOf(await wait)
}
/** the replace / load confirmation, when one comes */
async function confirmReplace(page: Page) {
  const dlg = page.getByRole('dialog', { name: /Replace the current diagram|Load this template/ })
  if (await dlg.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) {
    await dlg.getByRole('button', { name: /^(Replace|Load template)$/ }).click()
    await expect(dlg).toHaveCount(0)
  }
}
async function setFile(page: Page, name: string, text: string) {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
  await confirmReplace(page)
}
async function openTemplate(page: Page, id: string) {
  const before = await nodeCount(page)
  await pickTemplate(page, id)
  await confirmReplace(page)
  await expect.poll(() => nodeCount(page)).not.toBe(before)
}
/** the Monte Carlo dialog's Steps field, read (and set, when `to` is given) through the UI */
async function steps(page: Page, to?: number): Promise<string> {
  await openMonteCarloDialog(page)
  const field = page.locator('.mcdlg .mcdlg__field').filter({ hasText: 'Steps' }).locator('input')
  await expect(field).toBeVisible()
  if (to !== undefined) {
    await field.fill(String(to))
    await field.press('Enter')
    await expect(field).toHaveValue(String(to))
  }
  const v = await field.inputValue()
  await page.keyboard.press('Escape')
  await expect(page.locator('.mcdlg')).toHaveCount(0)
  return v
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
})

test('the MMO example keeps its run settings and its lock through a Project revision round trip', async ({ page }) => {
  await openTemplate(page, 'mmo-progression')
  expect(await steps(page)).toBe('150')
  expect(await tracked(page)).toBe(20)
  await lockBtn(page).click()
  await expect.poll(() => locked(page)).toBe(true)

  const r0 = await exportVia(page, /Project revision/)
  const f = JSON.parse(r0)
  expect(f.runSettings).toMatchObject({ steps: 150, canvasLocked: true })
  expect(f.runSettings.tracked).toHaveLength(20)
  expect('recommendedRunConfig' in f).toBe(false)

  // another document with other settings in between
  await lockBtn(page).click()
  await expect.poll(() => locked(page)).toBe(false)
  await openTemplate(page, 'coffee-roastery')
  expect(await steps(page)).toBe('30')

  await setFile(page, 'mmo-r0.json', r0)
  await expect.poll(() => nodeCount(page)).toBe(f.nodes.length)
  await expect(page.locator('.rev-chip')).toBeVisible()
  await expect.poll(() => locked(page)).toBe(true)
  expect(await tracked(page)).toBe(20)
  expect(await steps(page)).toBe('150')
  // nothing about the content changed: the revision is clean
  expect(await page.evaluate(() => (window as unknown as L).__loop.project.getState().dirty)).toBe(false)
})

test('a proposal Apply keeps my run settings; "Open as a document" takes the proposal’s', async ({ page }) => {
  await page.evaluate(() => {
    const g = (window as unknown as L).__loop.graph.getState()
    g.newGraph()
    g.addNodeAt('pool', { x: 0, y: 0 })
    g.addNodeAt('drain', { x: 240, y: 0 })
  })
  const r0 = await exportVia(page, /Project revision/)
  // the proposal is made with steps 150: a first proposal, opened as a
  // document, edited, and proposed again (its base stays r0)
  expect(await steps(page, 150)).toBe('150')
  const p0 = await exportVia(page, /Make a proposal/)
  await setFile(page, 'p0.json', p0)
  await expect(page.locator('.review')).toBeVisible()
  await page.locator('.review__actions button', { hasText: 'Open as a document' }).click()
  await expect(page.locator('.review')).toBeHidden()
  await page.evaluate(() => (window as unknown as L).__loop.graph.getState().addNodeAt('pool', { x: 0, y: 200 }))
  const p1 = await exportVia(page, /Make a proposal/)
  expect(JSON.parse(p1).runSettings).toMatchObject({ steps: 150 })

  // back on r0 with my own settings
  await setFile(page, 'r0.json', r0)
  await expect(page.locator('.rev-chip')).toBeVisible()
  expect(await steps(page, 40)).toBe('40')

  await setFile(page, 'p1.json', p1)
  await expect(page.locator('.review')).toBeVisible()
  await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
  const anyway = page.locator('.review__actions button', { hasText: 'Apply anyway' })
  if (await anyway.waitFor({ state: 'visible', timeout: 1000 }).then(() => true, () => false)) await anyway.click()
  await expect(page.locator('.review')).toBeHidden()
  await expect.poll(() => nodeCount(page)).toBe(3)
  expect(await steps(page)).toBe('40')
  expect(await locked(page)).toBe(false)

  // the same proposal opened as a document takes its own settings
  await setFile(page, 'p1.json', p1)
  await expect(page.locator('.review')).toBeVisible()
  await page.locator('.review__actions button', { hasText: 'Open as a document' }).click()
  await expect(page.locator('.review')).toBeHidden()
  expect(await steps(page)).toBe('150')
})
