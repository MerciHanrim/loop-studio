import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { FILL, fillToTheLimit } from './support/storageRoom'

// Issue #835 — the update bar and what it asks before an update would lose
// work, on the dev server: the questions, their order, and what is judged when
// a question is confirmed. The PWA store holds a stand-in waiting worker and a
// stand-in apply, so pressing Update never reloads here: the spec reads whether
// the update was applied, and whether the reload it would start is armed (the
// browser's leave question let through once, the "not saved" note skipped).
// The real service worker, its reload and the next start are in
// `update-loss.pwa.spec.ts`.

const NOTE = 'loop-studio:unsaved-at-unload'
type Win = {
  __applies: string[]
  __before: (() => void) | undefined
  __loop: {
    graph: { getState: () => { addNodeAt: (k: string, p: { x: number; y: number }) => void; nodes: unknown[] } }
    autosave: { store: { getState: () => { failed: boolean } } }
    sim: { setState: (s: { status: string }) => void }
    pwa: { setState: (s: unknown) => void }
  }
}

/** a waiting worker on the bar, and an apply that only says how it was called */
const standInUpdate = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Win
    w.__applies = []
    w.__loop.pwa.setState({
      waitingWorker: { test: 'waiting worker' },
      dismissedWorker: null,
      applyFn: (beforeReload?: () => void) => {
        w.__applies.push(beforeReload ? 'with the reload armed' : 'plain')
        w.__before = beforeReload
      },
    })
  })
const applies = (page: Page) => page.evaluate(() => (window as unknown as Win).__applies)
/** the reload the update would start begins now (what register-sw does on the controller change) */
const reloadBegins = (page: Page) => page.evaluate(() => (window as unknown as Win).__before?.())
/** would the browser ask "leave this page?" now */
const leaveAsks = (page: Page) =>
  page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  })
/** the page is left: what the tab notes for its next start */
const leaveAndReadNote = (page: Page) =>
  page.evaluate((key) => {
    window.dispatchEvent(new Event('pagehide'))
    return sessionStorage.getItem(key)
  }, NOTE)
const addNode = (page: Page, x: number) =>
  page.evaluate((px) => (window as unknown as Win).__loop.graph.getState().addNodeAt('pool', { x: px, y: 40 }), x)
const refused = (page: Page) => page.evaluate(() => (window as unknown as Win).__loop.autosave.store.getState().failed)
const setRun = (page: Page, status: 'running' | 'idle') => page.evaluate((s) => (window as unknown as Win).__loop.sim.setState({ status: s }), status)

const bar = (page: Page) => page.locator('.pwa-update')
const updateButton = (page: Page) => bar(page).getByRole('button', { name: 'Update' })
const unsavedQuestion = (page: Page) => page.locator('.mcdlg--confirm', { hasText: 'Autosave has stopped' })
const temporaryQuestion = (page: Page) => page.locator('.mcdlg--confirm', { hasText: 'This is a temporary session' })
const runQuestion = (page: Page) => page.locator('.mcdlg--confirm', { hasText: 'A run is in progress' })

/** one node saved, then the browser's storage full and one more node: the autosave is refused */
async function refusedWork(page: Page): Promise<void> {
  await openApp(page)
  await resetAll(page)
  await addNode(page, 40)
  await page.waitForTimeout(600)
  expect(await fillToTheLimit(page)).toBe(true)
  await addNode(page, 240)
  await expect.poll(() => refused(page)).toBe(true)
  await standInUpdate(page)
}

test.describe('a personal browser', () => {
  test('autosave working: the bar says the diagram is saved, and Update asks nothing', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await addNode(page, 40)
    await page.waitForTimeout(600)
    await standInUpdate(page)
    await expect(bar(page)).toContainText('Your diagram is saved.')
    await updateButton(page).click()
    await expect(page.locator('.mcdlg--confirm')).toHaveCount(0)
    expect(await applies(page)).toEqual(['plain'])
  })

  test('autosave refused: the bar does not say saved; Update asks first, with the Export; Cancel applies nothing', async ({ page }) => {
    await refusedWork(page)
    await expect(bar(page)).toContainText('Your latest changes are not saved in this browser')
    await expect(bar(page)).not.toContainText('Your diagram is saved.')
    await updateButton(page).click()
    await expect(unsavedQuestion(page)).toBeVisible()
    await expect(unsavedQuestion(page)).toContainText('those changes are lost unless you export them first')
    await expect(unsavedQuestion(page).getByRole('button', { name: 'Export Graph JSON' })).toBeVisible()
    await unsavedQuestion(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(unsavedQuestion(page)).toHaveCount(0)
    expect(await applies(page)).toEqual([])
    await expect(bar(page)).toBeVisible()
    expect(await leaveAsks(page)).toBe(true) // leaving another way is asked about, as before
    expect(await leaveAndReadNote(page)).toBe('quota') // and noted for the next start
  })

  test('autosave refused: an Export from a question that was then cancelled does not change the next question', async ({ page }) => {
    await refusedWork(page)
    await updateButton(page).click()
    const download = page.waitForEvent('download')
    await unsavedQuestion(page).getByRole('button', { name: 'Export Graph JSON' }).click()
    await download
    await expect(unsavedQuestion(page).locator('.btn--primary')).toHaveText('Update')
    await unsavedQuestion(page).getByRole('button', { name: 'Cancel' }).click()
    await updateButton(page).click()
    // a new question: the warning and its confirm as before an Export
    await expect(unsavedQuestion(page)).toContainText('those changes are lost unless you export them first')
    await expect(unsavedQuestion(page).locator('.btn--primary')).toHaveText('Update without exporting')
    await unsavedQuestion(page).locator('.btn--primary').click()
    expect(await applies(page)).toEqual(['with the reload armed'])
    await reloadBegins(page)
    expect(await leaveAndReadNote(page)).toBeNull() // confirmed lost without an Export in this question
  })

  test('autosave refused, confirmed: applied with the reload armed; that reload is not asked about and leaves no note', async ({ page }) => {
    await refusedWork(page)
    await updateButton(page).click()
    await unsavedQuestion(page).getByRole('button', { name: 'Update without exporting' }).click()
    expect(await applies(page)).toEqual(['with the reload armed'])
    expect(await leaveAsks(page)).toBe(true) // nothing is let through before the reload begins
    await reloadBegins(page)
    expect(await leaveAsks(page)).toBe(false) // the reload of the update
    expect(await leaveAndReadNote(page)).toBeNull()
    expect(await leaveAsks(page)).toBe(true) // one reload only
  })

  test('autosave refused, Export from the question, then confirmed: the reload is not asked about, and the note stays', async ({ page }) => {
    await refusedWork(page)
    await updateButton(page).click()
    const confirm = unsavedQuestion(page).locator('.btn--primary')
    await expect(confirm).toHaveText('Update without exporting') // before the Export
    const download = page.waitForEvent('download')
    await unsavedQuestion(page).getByRole('button', { name: 'Export Graph JSON' }).click()
    expect((await download).suggestedFilename()).toBe('loop-studio-graph.json')
    await expect(unsavedQuestion(page)).toBeVisible() // the Export does not close the question
    // Lumi's review of #840: once exported, the confirm no longer says "without exporting"
    await expect(confirm).toHaveText('Update')
    await expect(unsavedQuestion(page).getByRole('button', { name: 'Update without exporting' })).toHaveCount(0)
    await unsavedQuestion(page).getByRole('button', { name: 'Update', exact: true }).click()
    expect(await applies(page)).toEqual(['with the reload armed'])
    await reloadBegins(page)
    expect(await leaveAsks(page)).toBe(false)
    expect(await leaveAndReadNote(page)).toBe('quota') // it says to open the exported file
  })

  test('judged again at the confirm: a write that lands while the question is open leaves nothing to lose', async ({ page }) => {
    await refusedWork(page)
    await updateButton(page).click()
    await expect(unsavedQuestion(page)).toBeVisible()
    // room is made and the document changes while the question is open: the write that follows lands
    await page.evaluate((prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)).forEach((k) => localStorage.removeItem(k)), FILL)
    await addNode(page, 440)
    await unsavedQuestion(page).getByRole('button', { name: 'Update without exporting' }).click()
    expect(await refused(page)).toBe(false)
    expect(await applies(page)).toEqual(['plain']) // nothing confirmed lost: no reload is armed
  })

  test('judged again at the confirm: a run started while the question is open is asked about next', async ({ page }) => {
    await refusedWork(page)
    await updateButton(page).click()
    await expect(unsavedQuestion(page)).toBeVisible()
    await setRun(page, 'running')
    await unsavedQuestion(page).getByRole('button', { name: 'Update without exporting' }).click()
    await expect(runQuestion(page)).toBeVisible()
    await runQuestion(page).getByRole('button', { name: 'Cancel' }).click()
    expect(await applies(page)).toEqual([]) // cancelled at the run question: nothing applied, nothing armed
    expect(await leaveAsks(page)).toBe(true)
    await updateButton(page).click()
    await unsavedQuestion(page).getByRole('button', { name: 'Update without exporting' }).click()
    await runQuestion(page).getByRole('button', { name: 'Apply and reload' }).click()
    expect(await applies(page)).toEqual(['with the reload armed'])
  })

  test('judged again at the confirm: a run that ended while the question was open is not asked about', async ({ page }) => {
    await refusedWork(page)
    await setRun(page, 'running')
    await updateButton(page).click()
    await expect(unsavedQuestion(page)).toBeVisible() // the loss is asked about first
    await setRun(page, 'idle')
    await unsavedQuestion(page).getByRole('button', { name: 'Update without exporting' }).click()
    await expect(runQuestion(page)).toHaveCount(0)
    expect(await applies(page)).toEqual(['with the reload armed'])
  })
})

test.describe('a temporary session', () => {
  test.use({ storageMode: 'temporary' })
  test('with work: the bar does not say saved; the question; Cancel applies nothing; confirmed, the reload is armed', async ({ page }) => {
    await openApp(page)
    // a temporary session reads no stored key, so the Welcome card is offered: skipped by its own action
    await page.evaluate(() => (window as unknown as { __loop: { tour: { getState: () => { skipWelcome: () => void } } } }).__loop.tour.getState().skipWelcome())
    await expect(page.locator('.tour-scrim')).toHaveCount(0)
    await resetAll(page)
    await addNode(page, 40)
    await standInUpdate(page)
    await expect(bar(page)).toContainText('Your latest changes are not saved in this browser')
    await updateButton(page).click()
    await expect(temporaryQuestion(page)).toBeVisible()
    await expect(temporaryQuestion(page)).toContainText('the current diagram is lost unless you export it first')
    await temporaryQuestion(page).getByRole('button', { name: 'Cancel' }).click()
    expect(await applies(page)).toEqual([])
    expect(await leaveAsks(page)).toBe(true)
    await updateButton(page).click()
    await temporaryQuestion(page).getByRole('button', { name: 'Update without exporting' }).click()
    expect(await applies(page)).toEqual(['with the reload armed'])
    await reloadBegins(page)
    expect(await leaveAsks(page)).toBe(false)
    expect(await leaveAsks(page)).toBe(true)
  })
})
