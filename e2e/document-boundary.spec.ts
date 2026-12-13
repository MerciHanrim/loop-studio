import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expect, openApp, resetAll, test } from './support/loop'
import { confirmReplace, expectDocumentNodes, expectNewDocument, fileOpenWillAsk, replaceDocument } from './support/replaceQuestion'
import { openFileMenu, openTemplateRow, toolButton } from './support/workbenchMenus'

// Issue #334 — every whole-document replacement is a document BOUNDARY, driven
// through the real UI (the dev bridge only reads state, it never makes the
// swap): File → New, a temporary session without the document, Delete work
// data, a Template, an imported file and a share link.
//  - the undo history starts empty: Undo and Redo are disabled, and Ctrl+Z
//    cannot bring the previous document back (the confirmation before the
//    swap is the safety net);
//  - the lock is the NEW document's: New / a temporary session / Delete work
//    data start unlocked, a locked Template or file opens locked, also after a
//    reload.

type Bridge = { __loop: Record<string, { getState: () => any }> }

// the locked fixture is the 3-zone gacha comparison, the one Template that
// opts into the lock (the Early MMO opens editable since issue #428)
const ZONES = readFileSync(new URL('../examples/gacha-banner-zones.json', import.meta.url), 'utf8') // canvasLocked: true
const COFFEE = readFileSync(new URL('../examples/coffee-roastery.json', import.meta.url), 'utf8') // no lock

const lockBtn = (page: Page) => toolButton(page, 'lock')
const undoBtn = (page: Page) => page.locator('.toolbar button[title^="Undo"]')
const redoBtn = (page: Page) => page.locator('.toolbar button[title^="Redo"]')
const nodeCount = (page: Page) => page.locator('.react-flow__node').count()
const history = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return { past: g.past.length, future: g.future.length, nodes: g.nodes.length }
  })

// #888 — the replace question before New or a Template: whether it comes is decided before the click
// (support/replaceQuestion.ts), and the new document must be in place either way
async function fileNew(page: Page): Promise<void> {
  await replaceDocument(
    page,
    { kind: 'new' },
    async () => {
      await page.getByRole('button', { name: 'File', exact: true }).click()
      await page.getByRole('menuitem', { name: 'New', exact: true }).click()
    },
    () => expectNewDocument(page),
  )
}
async function openTemplate(page: Page, name: string, doc: string): Promise<void> {
  // File ▸ Templates (docs/workbench.md §WB2); a game Template through its Games group (#545)
  await replaceDocument(
    page,
    { kind: 'template' },
    async () => (await openTemplateRow(page, name)).click(),
    () => expectDocumentNodes(page, doc),
  )
}
async function importFile(page: Page, text: string): Promise<void> {
  // #834 — a file over a diagram holding work is asked about first; known before the file is chosen
  const asks = await fileOpenWillAsk(page)
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'g.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
  if (asks) await confirmReplace(page)
}
/** a palette click: adds a node only while the canvas is unlocked */
async function addPool(page: Page): Promise<void> {
  // the palette's Pool: the left list names an added Pool "Pool" too
  await page.locator('.toolbar__palette').getByRole('button', { name: 'Pool', exact: true }).click()
}
/** an edited session: the palette added two Pools, one was undone */
async function editedSession(page: Page): Promise<void> {
  await openApp(page)
  await resetAll(page)
  await addPool(page)
  await addPool(page)
  await undoBtn(page).click()
  await expect(undoBtn(page)).toBeEnabled()
  await expect(redoBtn(page)).toBeEnabled()
}
async function expectUnlockedEmptyHistory(page: Page): Promise<void> {
  await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.canvas.canvas--locked')).toHaveCount(0)
  await expect(undoBtn(page)).toBeDisabled()
  await expect(redoBtn(page)).toBeDisabled()
  expect(await history(page)).toMatchObject({ past: 0, future: 0 })
}
async function reload(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __loop: { autosave: { flush: () => void } } }).__loop.autosave.flush())
  await page.reload()
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
  await expect(page.locator('.react-flow')).toBeVisible()
}

// the Storage and privacy area (e2e/storage-sessions.spec.ts has the full flows)
const storageDialog = (page: Page) => page.locator('.mcdlg--storage')
async function storageAction(page: Page, action: 'to-temporary' | 'delete-work'): Promise<void> {
  // File ▸ Storage and privacy (docs/workbench.md §WB2)
  await openFileMenu(page)
  await page.locator('[data-settings-row="storage-privacy"]').click()
  await expect(storageDialog(page)).toHaveAttribute('data-storage-step', 'menu')
  await storageDialog(page).locator(`[data-storage-action="${action}"]`).click()
  await storageDialog(page).locator('[data-storage-confirm]').click()
  if (action === 'delete-work') {
    await expect(storageDialog(page).locator('[data-storage-notice="done"]')).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await expect(storageDialog(page)).toHaveCount(0)
}

test.describe('#334 — a new document starts unlocked, with no history', () => {
  test('File → New from the locked gacha template: unlocked, empty, Undo and Redo disabled; a palette click edits; a reload keeps it unlocked', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await openTemplate(page, '3-zone gacha banner comparison', ZONES)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'true')

    await fileNew(page)
    expect(await nodeCount(page)).toBe(0)
    await expectUnlockedEmptyHistory(page)
    await addPool(page)
    await expect(page.locator('.react-flow__node')).toHaveCount(1)

    await reload(page)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'false')
  })

  test('a temporary session without the document, from a locked template: unlocked, no history', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await openTemplate(page, '3-zone gacha banner comparison', ZONES)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'true')
    await storageAction(page, 'to-temporary')
    expect(await nodeCount(page)).toBe(0)
    await expectUnlockedEmptyHistory(page)
  })

  test('Delete work data, from a locked template: unlocked, no history', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await openTemplate(page, '3-zone gacha banner comparison', ZONES)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'true')
    await storageAction(page, 'delete-work')
    expect(await nodeCount(page)).toBe(0)
    await expectUnlockedEmptyHistory(page)
  })
})

test.describe('#334 — every other document starts with an empty history and its own lock', () => {
  test('a Template: Undo and Redo disabled, Ctrl+Z brings nothing back', async ({ page }) => {
    await editedSession(page)
    await openTemplate(page, 'Coffee roastery', COFFEE)
    const opened = await history(page)
    expect(opened).toMatchObject({ past: 0, future: 0 })
    await expect(undoBtn(page)).toBeDisabled()
    await expect(redoBtn(page)).toBeDisabled()
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+z')
    expect((await history(page)).nodes).toBe(opened.nodes)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'false')
  })

  test('an imported file: Undo and Redo disabled; a locked file opens locked and stays so after a reload', async ({ page }) => {
    await editedSession(page)
    await importFile(page, COFFEE)
    expect(await history(page)).toMatchObject({ past: 0, future: 0 })
    await expect(undoBtn(page)).toBeDisabled()
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'false')

    await importFile(page, ZONES)
    expect(await history(page)).toMatchObject({ past: 0, future: 0 })
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'true')
    await reload(page)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'true')

    // and back: an unlocked file from a locked session opens unlocked
    await importFile(page, COFFEE)
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'false')
  })

  test('a share link: Undo and Redo disabled after it opens, and its own lock', async ({ page }) => {
    await editedSession(page)
    const payload = await page.evaluate(async (text) => {
      const M = await import('/src/model/share.ts')
      return (await M.encodeShareText(text)).payload
    }, ZONES)
    await page.goto('about:blank')
    page.once('dialog', (d) => void d.accept()) // the stored diagram is not the untouched sample
    await page.goto('/#g1=' + payload)
    await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
    await page.waitForFunction(() => location.hash === '')
    await expect.poll(async () => (await history(page)).nodes).toBeGreaterThan(50)
    expect(await history(page)).toMatchObject({ past: 0, future: 0 })
    await expect(undoBtn(page)).toBeDisabled()
    await expect(redoBtn(page)).toBeDisabled()
    await expect(lockBtn(page)).toHaveAttribute('aria-pressed', 'true')
  })
})
