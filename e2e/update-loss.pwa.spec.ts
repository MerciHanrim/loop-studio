import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { fillToTheLimit } from './support/storageRoom'

// Issue #835 — applying an update with the real service worker, when it would
// lose work: a personal browser whose autosave is refused, and a temporary
// session with work; and the control, a personal browser whose autosave works.
// Runs under playwright.pwa.config.ts (generations A and B served by
// e2e/support/pwa-serve.mjs); no `window.__loop` bridge in this build, so the
// page is driven through its own controls and read from the DOM and storage.
// Every browser "leave this page?" question is recorded and answered "leave":
// a question that should not come is seen, and the run goes on to read the page.
// The question between tabs (#837) is not covered here.

const ORIGIN = 'http://localhost:4174'
const WORK = 'loop-studio:graph:v1'

test.beforeEach(async ({ context }, info) => {
  const mode = info.title.startsWith('a temporary session') ? 'temporary' : 'personal'
  await context.addInitScript((m) => {
    try {
      if (!localStorage.getItem('loop-studio:storage-mode')) localStorage.setItem('loop-studio:storage-mode', m)
      if (!localStorage.getItem('loop-studio/guided-tour/1')) localStorage.setItem('loop-studio/guided-tour/1', 'dismissed')
    } catch {
      /* ignore */
    }
  }, mode)
})

const setGen = (page: Page, to: 'a' | 'b') => page.request.post(`${ORIGIN}/__gen?to=${to}`).then((r) => expect(r.ok()).toBe(true))
const stamp = (page: Page) => page.locator('.toolbar__brand').getAttribute('title').then((t) => t ?? '')
const nodesDrawn = (page: Page) => page.locator('.react-flow__node').count()
const storedNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw == null ? null : (JSON.parse(raw).nodes as unknown[]).length
  }, WORK)
const sentinel = (page: Page) => page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel ?? null)
const setSentinel = (page: Page) => page.evaluate(() => void ((window as unknown as { __sentinel: boolean }).__sentinel = true))
const waiting = (page: Page) => page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.waiting?.state ?? null))

const bar = (page: Page) => page.locator('.pwa-update')
const updateButton = (page: Page) => bar(page).getByRole('button', { name: 'Update' })
const question = (page: Page) => page.locator('.mcdlg--confirm', { hasText: 'Update now?' })
const earlierUnsaved = (page: Page) => page.locator('.boot-notice--earlier-unsaved')

/** the first-run Welcome card a temporary session offers, put away with its own button */
async function putCardAway(page: Page): Promise<void> {
  const card = page.locator('.tour-card')
  if (await card.first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
    await card.locator('.tour-card__foot .btn').first().click()
    await expect(page.locator('.tour-scrim')).toHaveCount(0)
  }
}
/** generation A installed and in control of the page */
async function installA(page: Page): Promise<void> {
  await setGen(page, 'a')
  await page.goto('/')
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  await putCardAway(page)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  await putCardAway(page)
}
/** generation B installed and waiting; the bar is up */
async function stageB(page: Page): Promise<void> {
  await setGen(page, 'b')
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()))
  await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting))
  await expect(bar(page)).toBeVisible()
}
const addNode = (page: Page) => page.locator('.toolbar__palette .palette-item').first().click()
/** every browser leave question, answered "leave" */
function recordLeaveQuestions(page: Page): string[] {
  const asked: string[] = []
  page.on('dialog', (d) => {
    asked.push(d.type())
    d.accept().catch(() => {})
  })
  return asked
}
/** press, and wait for the reload that follows: true when the page loaded again */
async function pressForReload(page: Page, press: () => Promise<void>): Promise<boolean> {
  const loaded = page.waitForEvent('load', { timeout: 15_000 }).then(() => true).catch(() => false)
  await press()
  const did = await loaded
  if (did) {
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await expect(page.locator('.canvas .react-flow')).toBeVisible()
  }
  return did
}

/** a personal browser: three nodes saved, the storage filled, three more refused; B waiting */
async function refusedWork(page: Page): Promise<{ saved: number; drawn: number }> {
  await installA(page)
  for (let i = 0; i < 3; i++) await addNode(page)
  await expect.poll(() => storedNodes(page)).toBe(await nodesDrawn(page))
  const saved = (await storedNodes(page))!
  expect(await fillToTheLimit(page)).toBe(true)
  for (let i = 0; i < 3; i++) await addNode(page)
  await expect(page.locator('.boot-notice--autosave')).toBeVisible()
  const drawn = await nodesDrawn(page)
  expect(drawn).toBe(saved + 3)
  expect(await storedNodes(page)).toBe(saved)
  await setSentinel(page)
  await stageB(page)
  await expect(bar(page)).toContainText('Your latest changes are not saved in this browser')
  return { saved, drawn }
}

test('a personal browser, autosave refused: Update asks in the app; Cancel keeps the page, the work and the waiting update; leaving another way is asked by the browser and noted', async ({ page }) => {
  const asked = recordLeaveQuestions(page)
  const { saved, drawn } = await refusedWork(page)
  await updateButton(page).click()
  await expect(question(page)).toContainText('Autosave has stopped')
  await question(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(question(page)).toHaveCount(0)
  await page.waitForTimeout(1500)
  expect(await sentinel(page)).toBe(true) // no reload
  expect(await nodesDrawn(page)).toBe(drawn)
  expect(await waiting(page)).toBe('installed')
  await expect(bar(page)).toBeVisible()
  expect(asked).toEqual([])
  // leaving another way: the browser asks, and the next start says the changes were not saved
  await page.reload()
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  expect(asked).toEqual(['beforeunload'])
  expect(await stamp(page)).toMatch(/pwagenA/) // the update still waits
  expect(await nodesDrawn(page)).toBe(saved)
  await expect(earlierUnsaved(page)).toBeVisible()
})

test('a personal browser, autosave refused, confirmed: one reload with no browser question, generation B, the unsaved changes gone and not said again', async ({ page }) => {
  const asked = recordLeaveQuestions(page)
  const { saved } = await refusedWork(page)
  await updateButton(page).click()
  const reloaded = await pressForReload(page, () => question(page).getByRole('button', { name: 'Update without exporting' }).click())
  expect(reloaded).toBe(true)
  expect(asked).toEqual([])
  expect(await sentinel(page)).toBeNull()
  expect(await stamp(page)).toMatch(/pwagenB/)
  expect(await nodesDrawn(page)).toBe(saved) // what the question said would be lost
  await expect(bar(page)).toHaveCount(0)
  // the notice is drawn with the first paint when there is a note (the Cancel test above sees it): none here
  await expect(earlierUnsaved(page)).toHaveCount(0)
})

test('a personal browser, autosave refused, Export then confirmed: the file is downloaded, one reload with no browser question, and the next start says the changes were not saved', async ({ page }) => {
  const asked = recordLeaveQuestions(page)
  const { saved, drawn } = await refusedWork(page)
  await updateButton(page).click()
  await expect(question(page).locator('.btn--primary')).toHaveText('Update without exporting')
  const download = page.waitForEvent('download')
  await question(page).getByRole('button', { name: 'Export Graph JSON' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('loop-studio-graph.json')
  const exported = JSON.parse(await readFile(await file.path(), 'utf8'))
  expect(exported.nodes).toHaveLength(drawn) // the export holds the changes the browser could not save
  // once exported, the confirm says Update (Lumi's review of #840)
  await expect(question(page).locator('.btn--primary')).toHaveText('Update')
  const reloaded = await pressForReload(page, () => question(page).getByRole('button', { name: 'Update', exact: true }).click())
  expect(reloaded).toBe(true)
  expect(asked).toEqual([])
  expect(await stamp(page)).toMatch(/pwagenB/)
  expect(await nodesDrawn(page)).toBe(saved)
  await expect(earlierUnsaved(page)).toBeVisible() // it says to open the exported file
})

test('a personal browser, autosave working (the control): the bar says saved, no question, one reload, generation B, nothing lost', async ({ page }) => {
  const asked = recordLeaveQuestions(page)
  await installA(page)
  for (let i = 0; i < 3; i++) await addNode(page)
  await expect.poll(() => storedNodes(page)).toBe(await nodesDrawn(page))
  const drawn = await nodesDrawn(page)
  await setSentinel(page)
  await stageB(page)
  await expect(bar(page)).toContainText('Your diagram is saved.')
  const reloaded = await pressForReload(page, () => updateButton(page).click())
  expect(reloaded).toBe(true)
  expect(asked).toEqual([])
  expect(await sentinel(page)).toBeNull()
  expect(await stamp(page)).toMatch(/pwagenB/)
  expect(await nodesDrawn(page)).toBe(drawn)
  expect(await storedNodes(page)).toBe(drawn)
  await expect(earlierUnsaved(page)).toHaveCount(0)
})

/** a temporary session with two nodes added; B waiting */
async function temporaryWork(page: Page): Promise<number> {
  await installA(page)
  for (let i = 0; i < 2; i++) await addNode(page)
  const drawn = await nodesDrawn(page)
  await setSentinel(page)
  await stageB(page)
  await expect(bar(page)).toContainText('Your latest changes are not saved in this browser')
  await expect(bar(page)).not.toContainText('Your diagram is saved.')
  return drawn
}

test('a temporary session with work: Update asks in the app; Cancel keeps the page, the work and the waiting update', async ({ page }) => {
  const asked = recordLeaveQuestions(page)
  const drawn = await temporaryWork(page)
  await updateButton(page).click()
  await expect(question(page)).toContainText('This is a temporary session')
  await question(page).getByRole('button', { name: 'Cancel' }).click()
  await page.waitForTimeout(1500)
  expect(await sentinel(page)).toBe(true)
  expect(await nodesDrawn(page)).toBe(drawn)
  expect(await waiting(page)).toBe('installed')
  await expect(bar(page)).toBeVisible()
  expect(asked).toEqual([])
})

test('a temporary session with work, confirmed: one reload with no browser question, generation B, the diagram gone as the question said', async ({ page }) => {
  const asked = recordLeaveQuestions(page)
  const drawn = await temporaryWork(page)
  await updateButton(page).click()
  const reloaded = await pressForReload(page, () => question(page).getByRole('button', { name: 'Update without exporting' }).click())
  expect(reloaded).toBe(true)
  expect(asked).toEqual([])
  expect(await sentinel(page)).toBeNull()
  expect(await stamp(page)).toMatch(/pwagenB/)
  await putCardAway(page)
  expect(await nodesDrawn(page)).toBeLessThan(drawn)
  await expect(bar(page)).toHaveCount(0)
})
