import type { Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { expect, openApp, resetAll, test, waitForAppReady } from './support/loop'

// Issue #795 — a personal browser whose storage is full. The autosave write is
// refused and the notice offers an Export; what the person keeps after a
// reload, a close or another tab is pinned here.
//
// The storage is filled from the test, not by a big import: filler keys up to
// the browser's own limit, then the last one extended until not one more
// UTF-16 unit fits. Any edit that makes the record longer is then refused
// (`QuotaExceededError`), however large the limit of the browser running it.
// The filler keys are not Loop Studio's; the app neither reads nor removes them.

type Bridge = {
  __loop: {
    graph: { getState: () => { nodes: unknown[]; addNodeAt: (k: string, p: { x: number; y: number }) => void } }
    autosave: { store: { getState: () => { failed: boolean; reason: string | null } } }
  }
}

const WORK = 'loop-studio:graph:v1'
const FILL = 'e2e-fill-'

const nodeCount = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)
const storedWorkNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw).nodes as unknown[]).length : null
  }, WORK)
const addNode = (page: Page, kind: string, x: number) =>
  page.evaluate(([k, at]) => (window as unknown as Bridge).__loop.graph.getState().addNodeAt(k, { x: at, y: 40 }), [kind, x] as const)
const notice = (page: Page) => page.locator('.boot-notices .boot-notice')
const autosaveNotice = (page: Page) => page.locator('.boot-notice--autosave')

/**
 * Fill this origin's localStorage until not one more UTF-16 unit fits: new
 * filler keys while a whole key still fits, then the last filler value
 * extended unit by unit. Returns whether a write of ONE more unit is refused
 * (the proof the storage is full, checked again by the caller after a reload).
 */
const fillToTheLimit = (page: Page) =>
  page.evaluate((prefix) => {
    const tryPut = (k: string, v: string) => {
      try {
        localStorage.setItem(k, v)
        return true
      } catch {
        return false
      }
    }
    let n = Object.keys(localStorage).filter((k) => k.startsWith(prefix)).length
    for (let chunk = 1 << 22; chunk >= 1; ) {
      if (tryPut(prefix + n, 'f'.repeat(chunk))) n++
      else chunk = Math.floor(chunk / 2)
    }
    const last = prefix + Math.max(0, n - 1)
    if (localStorage.getItem(last) === null) localStorage.setItem(last, '')
    for (let chunk = 1 << 12; chunk >= 1; ) {
      const v = localStorage.getItem(last)!
      if (!tryPut(last, v + 'f'.repeat(chunk))) chunk = Math.floor(chunk / 2)
    }
    return !tryPut(last, localStorage.getItem(last)! + 'f')
  }, FILL)
/** whether a write of one more unit is refused right now (nothing is changed) */
const isFull = (page: Page) =>
  page.evaluate((prefix) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith(prefix))!
    const v = localStorage.getItem(key)!
    try {
      localStorage.setItem(key, v + 'f')
    } catch {
      return true
    }
    localStorage.setItem(key, v)
    return false
  }, FILL)

/** a saved diagram of one node, the storage filled, then an edit the autosave cannot write */
async function refusedEdit(page: Page): Promise<void> {
  await openApp(page)
  await resetAll(page)
  await addNode(page, 'pool', 40)
  await expect.poll(() => storedWorkNodes(page), { message: 'the one-node record landed' }).toBe(1)
  expect(await fillToTheLimit(page)).toBe(true)
  await addNode(page, 'source', 300)
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')
  expect(await nodeCount(page)).toBe(2)
  expect(await storedWorkNodes(page)).toBe(1)
}

test('a write the full storage refuses: the notice, and its Export holds what the browser could not keep', async ({ page }) => {
  await refusedEdit(page)
  await expect(autosaveNotice(page)).toHaveAttribute('role', 'alert')
  const dl = page.waitForEvent('download')
  await autosaveNotice(page).getByRole('button').click()
  const file = await dl
  expect(file.suggestedFilename()).toBe('loop-studio-graph.json')
  const doc = JSON.parse(await fs.readFile((await file.path())!, 'utf8'))
  expect(doc.nodes).toHaveLength(2)
  expect(await storedWorkNodes(page)).toBe(1)
})

test('a reload after the refused write, the storage still full: the earlier record comes back and nothing says the edit was lost', async ({ page }) => {
  await refusedEdit(page)
  // top the storage up again: whatever the refused writes left, not one unit fits now
  expect(await fillToTheLimit(page)).toBe(true)
  let dialogs = 0
  page.on('dialog', (d) => {
    dialogs++
    void d.accept()
  })
  await page.reload()
  await waitForAppReady(page)
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
  expect(await nodeCount(page)).toBe(1)
  expect(await storedWorkNodes(page)).toBe(1)
  expect(await isFull(page)).toBe(true)
  expect(dialogs).toBe(0)
  // TODAY (main `bbb7861e`): no notice of any kind after the reload
  await expect(notice(page)).toHaveCount(0)
})

test('closing the tab while the autosave is refused: a personal browser does not ask', async ({ page }) => {
  await refusedEdit(page)
  let dialogs = 0
  page.on('dialog', (d) => {
    dialogs++
    void d.dismiss()
  })
  await page.close({ runBeforeUnload: true })
  // TODAY (main `bbb7861e`): the page closes without a dialog
  await expect.poll(() => page.isClosed()).toBe(true)
  expect(dialogs).toBe(0)
})

test('another tab after the refused write: the earlier record, and no notice', async ({ page, context }) => {
  await refusedEdit(page)
  const other = await context.newPage()
  await openApp(other)
  expect(await nodeCount(other)).toBe(1)
  await expect(notice(other)).toHaveCount(0)
  await other.close()
})
