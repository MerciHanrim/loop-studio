import type { BrowserContext, Dialog, Page } from '@playwright/test'
import { expect, test, waitForAppReady } from './support/loop'

// #879 (reviewer's decision, 2026-12-13) — a save parked while this tab's writes are held for another
// tab's "Delete work data" cannot be written, and leaving would lose it: the browser's own leave
// question asks then, and only then. In real tabs with the browser's own Web Locks, staged as
// e2e/reset-delete-other-tabs.spec.ts stages it: tab A (personal) confirms "Delete work data"; a
// same-origin page that is not the app holds the shared lock, so A waits; tab B's node from the
// palette has its save still pending as A confirms, and B, told to stop, parks it. Until #879 a close
// or a reload of B lost that edit with no question, even when A then cancelled.
//
// The question is a warning, not a guarantee: a browser that does not fire `beforeunload`, or that
// discards a tab by itself, is not covered.

test.use({ storageMode: 'gate' })

const WORK = 'loop-studio:graph:v1'
const LOCK = 'loop-studio:session'
type Bridge = { __loop?: { graph: { getState: () => { nodes: unknown[] } } }; __release?: () => void; __old?: boolean }

const appReady = async (page: Page) => {
  await waitForAppReady(page)
  await page.waitForFunction(() => Boolean((window as unknown as Bridge).__loop))
}
const shown = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop?.graph.getState().nodes.length ?? -1).catch(() => -1)
const storedNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw).nodes as unknown[]).length
  }, WORK)
const dialog = (page: Page) => page.locator('.mcdlg--storage')
const confirmButton = (page: Page) => dialog(page).locator('[data-storage-confirm]')
const waitLine = (page: Page) => dialog(page).locator('[data-storage-wait]')
const waitLayer = (page: Page) => page.locator('.storage-wait')
const doneNotice = (page: Page) => dialog(page).locator('[data-storage-notice="done"]')

async function openPersonal(page: Page) {
  await page.goto('/')
  await expect(page.locator('.gate__choice').first()).toBeVisible()
  await page.locator('.gate [data-gate-choice="personal"] input[type="checkbox"]').check()
  await page.locator('.gate [data-gate-choice="personal"] button').click()
  await appReady(page)
}
async function openRemembered(context: BrowserContext) {
  const page = await context.newPage()
  await page.goto('/')
  await appReady(page)
  return page
}
async function addSavedNode(page: Page) {
  const before = await shown(page)
  await page.locator('.toolbar__palette .palette-item').first().click()
  await expect.poll(() => shown(page)).toBe(before + 1)
  await expect.poll(() => storedNodes(page)).toBe(before + 1)
  return before + 1
}
/** a same-origin page that is not the app, holding the lock the way a Loop Studio tab does */
async function holder(context: BrowserContext) {
  const page = await context.newPage()
  await page.goto('/icons/icon-192.png')
  await page.evaluate(
    (name) =>
      new Promise<void>((granted) => {
        void navigator.locks.request(name, { mode: 'shared' }, () => {
          granted()
          return new Promise<void>((release) => {
            ;(window as unknown as Bridge).__release = release
          })
        })
      }),
    LOCK,
  )
  return page
}
/** every dialog `page` raises, answered with `answer` */
function dialogsOf(page: Page, answer: 'accept' | 'dismiss') {
  const seen: string[] = []
  page.on('dialog', (d: Dialog) => {
    seen.push(d.type())
    void (answer === 'accept' ? d.accept() : d.dismiss())
  })
  return seen
}

/** A on n saved nodes, B open on the same, a holder; with `edit`, B's node still unsaved as A
 *  confirms "Delete work data"; A waits, and B shows that it waits */
async function waiting(page: Page, context: BrowserContext, edit = true) {
  await openPersonal(page)
  const n = await addSavedNode(page)
  const b = await openRemembered(context)
  expect(await shown(b)).toBe(n)
  const h = await holder(context)
  await page.locator('.toolbar__filemenu > .wb-mb').click()
  await page.locator('[data-settings-row="storage-privacy"]').click()
  await dialog(page).locator('[data-storage-action="delete-work"]').click()
  await expect(confirmButton(page)).toBeVisible()
  if (edit) await b.locator('.toolbar__palette .palette-item').first().click()
  await confirmButton(page).click()
  await expect(waitLine(page)).toHaveAttribute('data-storage-wait', 'waiting')
  await expect(waitLayer(b)).toBeVisible()
  await expect.poll(() => shown(b)).toBe(edit ? n + 1 : n)
  await page.waitForTimeout(900) // past the 400 ms save: B's edit is parked, not stored
  expect(await storedNodes(page)).toBe(n)
  return { n, b, h }
}

test.describe('#879 — a save parked during another tab\'s deletion', () => {
  test('closing B asks; staying, then A cancels: B\'s edit is stored and nothing is asked any more', async ({ page, context }) => {
    test.setTimeout(120_000)
    const { n, b } = await waiting(page, context)
    const seen = dialogsOf(b, 'dismiss') // "Stay on page"
    await b.close({ runBeforeUnload: true })
    await expect.poll(() => seen).toEqual(['beforeunload'])
    expect(b.isClosed()).toBe(false)
    expect(await storedNodes(page)).toBe(n)

    await dialog(page).locator('[data-storage-wait-action="cancel"]').click()
    await expect(waitLine(page)).toHaveCount(0)
    await expect(waitLayer(b)).toHaveCount(0)
    await expect.poll(() => storedNodes(page)).toBe(n + 1)
    // the save that waited is written: leaving B now asks nothing
    await b.close({ runBeforeUnload: true })
    await expect.poll(() => b.isClosed()).toBe(true)
    expect(seen).toEqual(['beforeunload'])
  })

  test('reloading B asks too', async ({ page, context }) => {
    test.setTimeout(120_000)
    const { b } = await waiting(page, context)
    const seen = dialogsOf(b, 'dismiss')
    await b.evaluate(() => location.reload())
    await expect.poll(() => seen).toEqual(['beforeunload'])
    await expect(waitLayer(b)).toBeVisible() // still the same page: nothing was reloaded
    await dialog(page).locator('[data-storage-wait-action="cancel"]').click()
    await expect(waitLayer(b)).toHaveCount(0)
  })

  test('the deletion is made: B follows it with its own reload, unquestioned, and its parked edit does not come back', async ({ page, context }) => {
    test.setTimeout(120_000)
    const { b, h } = await waiting(page, context)
    const seen = dialogsOf(b, 'dismiss')
    await b.evaluate(() => void ((window as unknown as Bridge).__old = true))
    await h.evaluate(() => (window as unknown as Bridge).__release!())
    await expect(doneNotice(page)).toBeVisible()
    expect(await storedNodes(page)).toBe(0)
    await b.waitForFunction(() => !(window as unknown as Bridge).__old && Boolean((window as unknown as Bridge).__loop))
    await expect.poll(() => shown(b)).toBe(0)
    expect(seen).toEqual([])
    await b.waitForTimeout(900)
    expect(await storedNodes(page)).toBe(0)
  })

  test('control: B with nothing parked is not asked, though its writes are held', async ({ page, context }) => {
    test.setTimeout(120_000)
    const { b } = await waiting(page, context, false)
    const seen = dialogsOf(b, 'dismiss')
    await b.close({ runBeforeUnload: true })
    await expect.poll(() => b.isClosed()).toBe(true)
    expect(seen).toEqual([])
    await dialog(page).locator('[data-storage-wait-action="cancel"]').click()
    await expect(waitLine(page)).toHaveCount(0)
  })
})
