import type { Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { expect, openApp, resetAll, seedPersonalBrowser, test, waitForAppReady } from './support/loop'
import { confirmReplace, fileOpenWillAsk } from './support/replaceQuestion'

// Issue #795 — a personal browser whose storage is full. The autosave write is
// refused and the notice offers an Export; what the person keeps after a
// reload, a close or another tab is pinned here. Pinned first as main
// `bbb7861e` had it (no dialog before a reload or a close, nothing said after
// the reload); the lines marked "was" say what changed: the browser now asks
// before the page is left, and the reloaded tab says the edit was not saved,
// from a note the tab keeps in `sessionStorage` (written and read with
// `localStorage` full to the last unit).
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

/** this tab's note for its next load, read from the outside (sessionStorage; never localStorage) */
const tabNote = (page: Page) =>
  page.evaluate(() => ({ session: sessionStorage.getItem('loop-studio:unsaved-at-unload'), local: localStorage.getItem('loop-studio:unsaved-at-unload') }))

/** a saved diagram of one node, the storage filled, then an edit the autosave cannot write */
async function refusedEdit(page: Page): Promise<void> {
  await openApp(page)
  await resetAll(page)
  // a person's click on the canvas: the browser shows a "leave this page?"
  // dialog only on a page the person has interacted with
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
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

/** reload, accepting the browser's "leave this page?" dialog; returns the dialogs seen */
async function reloadAccepting(page: Page): Promise<string[]> {
  const dialogs: string[] = []
  const onDialog = (d: import('@playwright/test').Dialog) => {
    dialogs.push(d.type())
    void d.accept()
  }
  page.on('dialog', onDialog)
  await page.reload()
  await waitForAppReady(page)
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
  page.off('dialog', onDialog)
  return dialogs
}

test('a reload after the refused write, the storage still full: the browser asks first, and the reloaded tab says the edit was not saved', async ({ page }) => {
  await refusedEdit(page)
  // top the storage up again: whatever the refused writes left, not one unit fits now
  expect(await fillToTheLimit(page)).toBe(true)
  // was (main `bbb7861e`): no dialog, and no notice of any kind after the reload
  expect(await reloadAccepting(page)).toEqual(['beforeunload'])
  expect(await nodeCount(page)).toBe(1)
  expect(await storedWorkNodes(page)).toBe(1)
  expect(await isFull(page)).toBe(true) // the note was written and read with the storage full
  const earlier = page.locator('.boot-notice--earlier-unsaved')
  await expect(earlier).toBeVisible()
  await expect(earlier).toHaveAttribute('role', 'status')
  await expect(earlier).toContainText('Your last changes in this tab were not saved')
  await expect(autosaveNotice(page)).toHaveCount(0) // the reloaded record fits: the autosave works again
  expect(await tabNote(page)).toEqual({ session: null, local: null }) // read once, removed
  // said once: dismissed, and not said again by the next reload
  await earlier.getByRole('button').click()
  await expect(earlier).toHaveCount(0)
  expect(await reloadAccepting(page)).toEqual([])
  await expect(notice(page)).toHaveCount(0)
})

test('closing the tab while the autosave is refused: a personal browser asks, and the dialog dismissed keeps the page', async ({ page }) => {
  await refusedEdit(page)
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.type())
    void d.dismiss()
  })
  await page.close({ runBeforeUnload: true })
  // was (main `bbb7861e`): the page closed without a dialog
  await expect.poll(() => dialogs).toEqual(['beforeunload'])
  expect(page.isClosed()).toBe(false)
  await expect(autosaveNotice(page)).toBeVisible()
})

test('a reload once a write lands again (Undo): no dialog, and no notice', async ({ page }) => {
  await refusedEdit(page)
  await page.evaluate(() => (window as unknown as { __loop: { graph: { getState: () => { undo: () => void } } } }).__loop.graph.getState().undo())
  await expect(autosaveNotice(page)).toHaveCount(0)
  expect(await reloadAccepting(page)).toEqual([])
  expect(await nodeCount(page)).toBe(1)
  await expect(notice(page)).toHaveCount(0)
  expect(await tabNote(page)).toEqual({ session: null, local: null })
})

// Lumi's review of the first head: a document with no node can be refused too. A lookup table
// (a key and a label column, no number) is imported without a single Parameter, onto an empty
// canvas; its write is refused like any other, and leaving the page loses it the same way.
// On the first head (`9f24accc`) the question was skipped: it also asked for a node or a connection.
test('a lookup table with no number column, on an empty canvas: the refused write asks before a close and a reload too', async ({ page }) => {
  await openApp(page)
  await resetAll(page)
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
  await expect.poll(() => storedWorkNodes(page), { message: 'the empty record landed' }).toBe(0)
  expect(await fillToTheLimit(page)).toBe(true)

  // the real Import, a lookup table: no Parameter is made
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem').first().click()
  const wizard = page.locator('.mcdlg--dataimport')
  await wizard.getByLabel('Table name').fill('Names')
  await wizard.getByPlaceholder('Paste CSV or TSV text here').fill('item_key,name\nitm_a,Sword\nitm_b,Shield')
  const header = wizard.locator('.import__preview thead tr').first()
  await header.locator('select').nth(0).selectOption('key')
  await header.locator('select').nth(1).selectOption('label')
  const importButton = wizard.getByRole('button', { name: 'Import' })
  for (let i = 0; i < 3 && (await importButton.count()) === 0; i++) await wizard.getByRole('button', { name: 'Next' }).click()
  await importButton.click()
  await expect(wizard).toBeHidden()
  const tables = () => page.evaluate(() => (window as unknown as { __loop: { dataImport: { getState: () => { tables: unknown[] } } } }).__loop.dataImport.getState().tables.length)
  expect(await tables()).toBe(1)
  expect(await nodeCount(page)).toBe(0)
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')

  // a close asks, and the dialog dismissed keeps the page
  const closing: string[] = []
  page.once('dialog', (d) => {
    closing.push(d.type())
    void d.dismiss()
  })
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => closing).toEqual(['beforeunload'])
  expect(page.isClosed()).toBe(false)
  // a reload asks, the table is gone, and the tab says so
  expect(await reloadAccepting(page)).toEqual(['beforeunload'])
  expect(await tables()).toBe(0)
  await expect(page.locator('.boot-notice--earlier-unsaved')).toBeVisible()
})

/** open a Graph JSON file the way a person does on the desktop: the toolbar's Import (its file input) */
/** #834 — a file over a diagram holding work is asked about first (here with the autosave refused, the refused question) */
const openFile = async (page: Page, file: string) => {
  const asks = await fileOpenWillAsk(page)
  await page.setInputFiles('.toolbar__actions input[type=file]', file)
  if (asks) await confirmReplace(page)
}

test('the Export of the refused write opens again: in this tab after the reload, and in a new browser profile', async ({ page, browser }) => {
  await refusedEdit(page)
  const dl = page.waitForEvent('download')
  await autosaveNotice(page).getByRole('button').click()
  const file = (await (await dl).path())!
  expect(await reloadAccepting(page)).toEqual(['beforeunload'])
  expect(await nodeCount(page)).toBe(1)

  // this tab, the storage still full: the file opens, every node is back on screen; the
  // browser still cannot keep it, and the autosave notice says so again
  await openFile(page, file)
  await expect.poll(() => nodeCount(page)).toBe(2)
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')
  expect(await storedWorkNodes(page)).toBe(1)

  // a new browser profile with room: the file opens and is saved
  const ctx = await browser.newContext()
  await seedPersonalBrowser(ctx)
  const other = await ctx.newPage()
  await openApp(other)
  await openFile(other, file)
  await expect.poll(() => nodeCount(other)).toBe(2)
  await expect.poll(() => storedWorkNodes(other)).toBe(2)
  await expect(notice(other)).toHaveCount(0)
  await ctx.close()
})

test('another tab after the refused write: the earlier record, and no notice', async ({ page, context }) => {
  await refusedEdit(page)
  const other = await context.newPage()
  await openApp(other)
  expect(await nodeCount(other)).toBe(1)
  await expect(notice(other)).toHaveCount(0)
  await other.close()
})
