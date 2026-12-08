import fs from 'node:fs/promises'
import type { BrowserContext, Dialog, Page } from '@playwright/test'
import { expect, openApp, test, waitForAppReady } from './support/loop'

// Issue #818 — two tabs of one personal browser and the one work record they share.
//
// Tab A is the tab the person works in. Tab B was opened earlier and still shows an older
// document. Every action here is the real one: nodes come from the palette, the two deletions
// are confirmed in File > Storage and privacy, the gate is answered with its own button. The
// browser's storage is only READ, to say what an action did to the record. (One test is the
// exception and says so: a record written by a newer version of the app.)
//
// The first commit of this file pinned what main (c7855930) did: a click that only selected a
// node in tab B wrote B's older document over A's newer record, an edit in B did the same
// unasked, and after "Delete work data" or "Reset all Loop Studio data" in A one click in B
// stored the deleted diagram again. Each "was:" below is that pinned result.
//
// Now (parts A and B of the fix): a tab with nothing of its own to save writes nothing; a tab
// with changes of its own is refused, says so, and the person chooses.
//
// Part C: before "Delete work data" or "Reset all Loop Studio data" changes anything, the other
// tabs are stopped, and afterwards a personal tab is reloaded, onto the emptied diagram or into
// the gate. The last two groups here are the same three situations the first commit pinned, with
// what part C does in them; the wait itself, Cancel, a temporary session, a reset cut short and
// the rest are in reset-delete-other-tabs.spec.ts.

const WORK = 'loop-studio:graph:v1'
const MODE = 'loop-studio:storage-mode'
type Bridge = { __loop: { graph: { getState: () => { nodes: unknown[] } } } }
type Reloading = { __loop?: unknown; __old?: boolean }
/** has `page` reloaded since `markOld`, and is the app up again? */
const markOld = (page: Page) => page.evaluate(() => void ((window as unknown as Reloading).__old = true))
const reloadedApp = (page: Page) => page.waitForFunction(() => !(window as unknown as Reloading).__old && Boolean((window as unknown as Reloading).__loop))

/** the stored record's node count; null = no record */
const storedNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw).nodes as unknown[]).length
  }, WORK)
const storedText = (page: Page) => page.evaluate((key) => localStorage.getItem(key), WORK)
const shown = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)
/** one node from the palette, and the autosave that follows it (400 ms debounce) */
async function addNode(page: Page): Promise<void> {
  const before = await shown(page)
  await page.locator('.toolbar__palette .palette-item').first().click()
  await expect.poll(() => shown(page)).toBe(before + 1)
}
/** longer than the autosave debounce: what was going to be written has been written */
const settle = (page: Page) => page.waitForTimeout(900)
const notice = (page: Page) => page.locator('.boot-notice--autosave')
const choice = (page: Page, action: 'export' | 'keep' | 'open') => notice(page).locator(`[data-autosave-action="${action}"]`)
const confirm = (page: Page) => page.locator('.mcdlg--confirm')
const appReady = async (page: Page) => {
  await waitForAppReady(page)
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
}
/** the node count of a downloaded diagram file, and its name */
async function downloaded(page: Page, click: () => Promise<void>): Promise<{ name: string; nodes: number; text: string }> {
  const dl = page.waitForEvent('download')
  await click()
  const file = await dl
  const text = await fs.readFile((await file.path())!, 'utf8')
  return { name: file.suggestedFilename(), nodes: (JSON.parse(text).nodes as unknown[]).length, text }
}

/** tab A with one palette node on the sample, saved; tab B opened on that record; then two
 *  more nodes in A. Returns B and the two counts: `older` (what B shows) and `newer` (saved). */
type Tabs = { b: Page; older: number; newer: number; /** the record B opened on, as text */ olderText: string }
async function staleTab(page: Page, context: BrowserContext): Promise<Tabs> {
  await addNode(page)
  const older = await shown(page)
  await expect.poll(() => storedNodes(page)).toBe(older)
  const olderText = (await storedText(page))!
  const b = await context.newPage()
  await openApp(b)
  await settle(b)
  expect(await shown(b)).toBe(older)
  await addNode(page)
  await addNode(page)
  await expect.poll(() => storedNodes(page)).toBe(older + 2)
  return { b, older, newer: older + 2, olderText }
}
/** the stale tab after an edit of its own: refused, with the three choices up */
async function refusedTab(page: Page, context: BrowserContext): Promise<Tabs> {
  const tabs = await staleTab(page, context)
  await addNode(tabs.b)
  await expect(notice(tabs.b)).toHaveAttribute('data-reason', 'changed')
  expect(await storedNodes(page)).toBe(tabs.newer)
  return tabs
}

const storageDialog = (page: Page) => page.locator('.mcdlg--storage')
async function confirmStorageAction(page: Page, action: 'delete-work' | 'reset-all'): Promise<void> {
  await page.locator('.toolbar__filemenu > .wb-mb').click()
  await page.locator('[data-settings-row="storage-privacy"]').click()
  await expect(storageDialog(page)).toHaveAttribute('data-storage-step', 'menu')
  await storageDialog(page).locator(`[data-storage-action="${action}"]`).click()
  await storageDialog(page).locator('[data-storage-confirm]').click()
}

test.describe('a stale tab with nothing of its own to save', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('left alone, panned or closed, the stale tab writes nothing', async ({ page, context }) => {
    const { b, newer } = await staleTab(page, context)
    await b.waitForTimeout(1500)
    await b.locator('.react-flow__pane').click({ position: { x: 30, y: 300 } })
    await b.mouse.move(40, 320)
    await b.mouse.down()
    await b.mouse.move(140, 380, { steps: 5 })
    await b.mouse.up()
    await settle(b)
    expect(await storedNodes(page)).toBe(newer)
    await b.close()
    await settle(page)
    expect(await storedNodes(page)).toBe(newer)
  })

  test('a node selected in the stale tab leaves the newer record as it is', async ({ page, context }) => {
    const { b, older, newer } = await staleTab(page, context)
    const before = await storedText(page)
    await b.locator('.react-flow__node').first().click()
    await expect(b.locator('.react-flow__node.selected')).toHaveCount(1)
    await settle(b)
    // was: the selection alone wrote the stale tab's older document over the newer record
    expect(await storedText(page)).toBe(before)
    expect(await storedNodes(page)).toBe(newer)
    // nothing to say in either tab, and B keeps showing its own document
    await expect(notice(page)).toHaveCount(0)
    await expect(notice(b)).toHaveCount(0)
    expect(await shown(b)).toBe(older)
    // was: tab A reloaded showed the older document, its two nodes gone
    await page.reload()
    await appReady(page)
    expect(await shown(page)).toBe(newer)
  })

  test('a line selected in the stale tab leaves the newer record as it is', async ({ page, context }) => {
    const { b, newer } = await staleTab(page, context)
    const before = await storedText(page)
    await b.locator('.react-flow__edge').first().click({ force: true })
    await expect(b.locator('.react-flow__edge.selected')).toHaveCount(1)
    await settle(b)
    // was: replaced, as for a node
    expect(await storedText(page)).toBe(before)
    expect(await storedNodes(page)).toBe(newer)
    await expect(notice(b)).toHaveCount(0)
  })

  test('with no other tab, a selection writes nothing either', async ({ page }) => {
    await addNode(page)
    await expect.poll(() => storedNodes(page)).toBe(await shown(page))
    await page.evaluate(() => {
      const w = window as unknown as { __writes: string[] }
      w.__writes = []
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (k: string, v: string) {
        w.__writes.push(k)
        return set.call(this, k, v)
      }
    })
    await page.locator('.react-flow__node').first().click()
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)
    await settle(page)
    expect(await page.evaluate((key) => (window as unknown as { __writes: string[] }).__writes.filter((k) => k === key), WORK)).toEqual([])
    // and an edit still saves
    await addNode(page)
    await expect.poll(() => storedNodes(page)).toBe(await shown(page))
  })
})

test.describe('a stale tab with changes of its own', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('an edit is not saved over the newer record: the tab says so, keeps its work, and offers three choices', async ({ page, context }) => {
    const { b, older, newer } = await staleTab(page, context)
    const before = await storedText(page)
    await addNode(b)
    await settle(b)
    // was: B's document (its older one and the new node) replaced the newer record, unasked
    expect(await storedText(page)).toBe(before)
    expect(await shown(b)).toBe(older + 1)
    await expect(notice(b)).toBeVisible()
    await expect(notice(b)).toHaveAttribute('role', 'alert')
    await expect(notice(b)).toHaveAttribute('data-reason', 'changed')
    await expect(notice(b)).toContainText('another tab saved a diagram in this browser')
    await expect(notice(b).locator('button')).toHaveText(['Export Graph JSON', 'Save this tab\'s diagram…', 'Open the saved diagram…'])
    await expect(notice(page), 'the tab that saved has nothing to be told').toHaveCount(0)
    // every later save of B is refused the same way, a selection included
    await addNode(b)
    await b.locator('.react-flow__node').first().click()
    await settle(b)
    expect(await storedText(page)).toBe(before)
    await expect(notice(b)).toHaveAttribute('data-reason', 'changed')
    // Export holds B's work
    const file = await downloaded(b, () => choice(b, 'export').click())
    expect(file).toMatchObject({ name: 'loop-studio-graph.json', nodes: older + 2 })
    expect(await storedNodes(page)).toBe(newer)
  })

  test('Undo back to what the tab last saved ends the notice, and still writes nothing', async ({ page, context }) => {
    const { b, newer } = await refusedTab(page, context)
    const before = await storedText(page)
    await b.keyboard.press('ControlOrMeta+z')
    await expect(notice(b)).toHaveCount(0)
    await settle(b)
    expect(await storedText(page)).toBe(before)
    expect(await storedNodes(page)).toBe(newer)
  })

  test('"Save this tab\'s diagram": asked first, the saved one offered as a download, then replaced; the other tab is then the stale one', async ({ page, context }) => {
    const { b, older, newer } = await refusedTab(page, context)
    await choice(b, 'keep').click()
    await expect(confirm(b)).toBeVisible()
    await expect(confirm(b)).toContainText('Replace the saved diagram?')
    await expect(confirm(b).locator('button')).toHaveText(['Cancel', 'Download the saved diagram', 'Replace'])
    await expect(confirm(b).locator('button').first(), 'the focus starts on Cancel').toBeFocused()
    expect(await storedNodes(page), 'nothing replaced before Confirm').toBe(newer)
    // the download is the record as the other tab saved it, and the dialog stays
    const saved = await downloaded(b, () => confirm(b).locator('[data-confirm-extra]').click())
    expect(saved.name).toMatch(/^loop-studio-saved-diagram-\d{8}-\d{4}\.json$/)
    expect(saved.text).toBe(await storedText(page))
    await expect(confirm(b)).toBeVisible()
    // Cancel changes nothing and gives the focus back
    await confirm(b).locator('button').first().click()
    await expect(confirm(b)).toHaveCount(0)
    await expect(choice(b, 'keep')).toBeFocused()
    expect(await storedNodes(page)).toBe(newer)
    await expect(notice(b)).toHaveAttribute('data-reason', 'changed')
    // Confirm replaces it with B's document
    await choice(b, 'keep').click()
    await confirm(b).locator('.btn--primary').click()
    await expect(confirm(b)).toHaveCount(0)
    await expect(notice(b)).toHaveCount(0)
    expect(await storedNodes(page)).toBe(older + 1)
    // B saves as usual from here
    await addNode(b)
    await expect.poll(() => storedNodes(page)).toBe(older + 2)
    await expect(notice(b)).toHaveCount(0)
    // and tab A, which still shows its own document, is refused in turn
    const replaced = await storedText(page)
    await page.locator('.react-flow__node').first().click()
    await settle(page)
    expect(await storedText(page)).toBe(replaced)
    await expect(notice(page)).toHaveCount(0)
    await addNode(page)
    await expect(notice(page)).toHaveAttribute('data-reason', 'changed')
    expect(await storedText(page)).toBe(replaced)
  })

  test('the record changes again while the question is open: Confirm replaces nothing, and says so', async ({ page, context }) => {
    const { b, older, newer } = await refusedTab(page, context)
    await choice(b, 'keep').click()
    await expect(confirm(b)).toBeVisible()
    // tab A saves once more
    await addNode(page)
    await expect.poll(() => storedNodes(page)).toBe(newer + 1)
    const newest = await storedText(page)
    await confirm(b).locator('.btn--primary').click()
    await expect(confirm(b)).toHaveCount(0)
    await settle(b)
    expect(await storedText(page), 'the record A just saved is untouched').toBe(newest)
    await expect(notice(b)).toHaveAttribute('data-reason', 'changed')
    await expect(notice(b).locator('[data-autosave-again]')).toHaveText(/changed again before you confirmed/)
    // asked again, with what is there now: the download is the newest record, and Confirm goes through
    await choice(b, 'keep').click()
    await expect(notice(b).locator('[data-autosave-again]')).toHaveCount(0)
    const saved = await downloaded(b, () => confirm(b).locator('[data-confirm-extra]').click())
    expect(saved.text).toBe(newest)
    await confirm(b).locator('.btn--primary').click()
    await expect(notice(b)).toHaveCount(0)
    expect(await storedNodes(page)).toBe(older + 1)
  })

  // #819 review. The first head of this change tried a save at Confirm also when the re-check
  // had failed; with the record back at the text tab B opened on, that save saw "no change" and
  // stored B's diagram over a record the question had not shown.
  test('the record goes back to the one this tab opened on while the question is open: Confirm replaces nothing, and no edit after it is saved', async ({ page, context }) => {
    const { b, older, newer, olderText } = await refusedTab(page, context)
    await choice(b, 'keep').click()
    await expect(confirm(b)).toBeVisible()
    expect(await storedNodes(page), 'the question shows the newer record').toBe(newer)
    // tab A takes its two nodes back: its autosave stores, byte for byte, the record B opened on
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => storedText(page), 'the premise: the record is again exactly what tab B opened on').toBe(olderText)
    await confirm(b).locator('.btn--primary').click()
    await expect(confirm(b)).toHaveCount(0)
    await settle(b)
    expect(await storedText(page), 'Confirm wrote nothing').toBe(olderText)
    await expect(notice(b)).toHaveAttribute('data-reason', 'changed')
    await expect(notice(b).locator('[data-autosave-again]')).toHaveText(/changed again before you confirmed/)
    // the tab stays in conflict: its next edit is not saved either
    await addNode(b)
    await settle(b)
    expect(await storedText(page), 'the next autosave wrote nothing').toBe(olderText)
    await expect(notice(b)).toHaveAttribute('data-reason', 'changed')
    // asked again, the person is shown that record, and Confirm goes through
    await choice(b, 'keep').click()
    const saved = await downloaded(b, () => confirm(b).locator('[data-confirm-extra]').click())
    expect(saved.text).toBe(olderText)
    await confirm(b).locator('.btn--primary').click()
    await expect(notice(b)).toHaveCount(0)
    expect(await storedNodes(page)).toBe(older + 2)
  })

  // #819 review. A record this build cannot read is not offered for replacement: once its text
  // was "the record the person saw", the save after Confirm passed the unreadable check (#420)
  // and wrote over it. A newer version of the app in another tab cannot be produced with this
  // build's UI, so this one test WRITES the record itself, in tab A.
  test('the saved record is one this build cannot read: "Save this tab\'s diagram" opens no question, and nothing is written over it', async ({ page, context }) => {
    const { b } = await refusedTab(page, context)
    const unreadable = await page.evaluate((key) => {
      const text = JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), schema: 'loop-studio/graph/99' })
      localStorage.setItem(key, text)
      return text
    }, WORK)
    await choice(b, 'keep').click()
    await expect(notice(b)).toHaveAttribute('data-reason', 'held')
    await expect(confirm(b)).toHaveCount(0)
    await expect(choice(b, 'keep'), 'no replacement is offered for a held record').toHaveCount(0)
    await addNode(b)
    await settle(b)
    expect(await storedText(page)).toBe(unreadable)
    await expect(notice(b)).toHaveAttribute('data-reason', 'held')
  })

  test('"Open the saved diagram": asked first, the tab\'s work offered as an export, then the page reloads onto the saved diagram unquestioned', async ({ page, context }) => {
    const { b, older, newer } = await refusedTab(page, context)
    const before = await storedText(page)
    await choice(b, 'open').click()
    await expect(confirm(b)).toContainText('Open the saved diagram?')
    await expect(confirm(b).locator('button')).toHaveText(['Cancel', 'Export Graph JSON', 'Open and reload'])
    const mine = await downloaded(b, () => confirm(b).locator('[data-confirm-extra]').click())
    expect(mine).toMatchObject({ name: 'loop-studio-graph.json', nodes: older + 1 })
    await confirm(b).locator('button').first().click()
    await expect(choice(b, 'open')).toBeFocused()
    expect(await shown(b)).toBe(older + 1)
    // Confirm: a reload, with no "leave this page?" question (the person has just answered it)
    const dialogs: string[] = []
    const onDialog = (d: Dialog) => {
      dialogs.push(d.type())
      void d.accept()
    }
    b.on('dialog', onDialog)
    await choice(b, 'open').click()
    const loaded = b.waitForEvent('load')
    await confirm(b).locator('.btn--primary').click()
    await loaded
    await appReady(b)
    b.off('dialog', onDialog)
    expect(dialogs).toEqual([])
    expect(await shown(b)).toBe(newer)
    await expect(notice(b)).toHaveCount(0)
    await expect(b.locator('.boot-notice--earlier-unsaved'), 'no note about unsaved changes: they were dropped on purpose').toHaveCount(0)
    expect(await storedText(page)).toBe(before)
    // B is a current tab again
    await addNode(b)
    await expect.poll(() => storedNodes(page)).toBe(newer + 1)
    await expect(notice(b)).toHaveCount(0)
  })

  test('a reload while the save is refused: the browser asks first, and the reloaded tab says its changes were not saved', async ({ page, context }) => {
    const { b, newer } = await refusedTab(page, context)
    const dialogs: string[] = []
    const onDialog = (d: Dialog) => {
      dialogs.push(d.type())
      void d.accept()
    }
    b.on('dialog', onDialog)
    await b.reload()
    await appReady(b)
    b.off('dialog', onDialog)
    expect(dialogs).toEqual(['beforeunload'])
    expect(await shown(b)).toBe(newer)
    await expect(b.locator('.boot-notice--earlier-unsaved')).toBeVisible()
    await expect(notice(b)).toHaveCount(0)
    expect(await storedNodes(page)).toBe(newer)
  })
})

test.describe('"Delete work data" in tab A, with another tab open', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('the other tab is reloaded onto the emptied diagram: the deleted one is on no screen, and an edit there is an ordinary save', async ({ page, context }) => {
    await addNode(page)
    const older = await shown(page)
    await expect.poll(() => storedNodes(page)).toBe(older)
    const b = await context.newPage()
    await openApp(b)
    await settle(b)
    expect(await shown(b)).toBe(older)
    await markOld(b)
    await confirmStorageAction(page, 'delete-work')
    await expect(storageDialog(page).locator('[data-storage-notice="done"]')).toBeVisible()
    // the emptied record, in the deletion's own write (no autosave to wait for)
    expect(await storedNodes(page)).toBe(0)
    const emptied = await storedText(page)
    // was (main): the other tab kept the deleted diagram, and one click there stored it again
    // was (parts A and B): it kept the diagram on screen, and was refused the save
    // now: it was stopped before the deletion and reloaded after it
    await reloadedApp(b)
    await expect(b.locator('.react-flow__node')).toHaveCount(0)
    expect(await shown(b)).toBe(0)
    await expect(notice(b)).toHaveCount(0)
    await settle(b)
    expect(await storedText(page)).toBe(emptied)
    // an edit there is an edit of the emptied diagram, in a tab that opened on it: saved, unasked
    await addNode(b)
    await expect.poll(() => storedNodes(page)).toBe(1)
    await expect(notice(b)).toHaveCount(0)
  })
})

test.describe('"Reset all Loop Studio data" in tab A, with another tab open', () => {
  // the real gate: after the reset, tab A's reload must land on it (the fixture would
  // otherwise answer it again on that reload)
  test.use({ storageMode: 'gate' })

  async function startBehindTheGate(page: Page): Promise<number> {
    await page.goto('/')
    await expect(page.locator('.gate')).toBeVisible()
    await page.locator('.gate [data-gate-choice="personal"] input[type="checkbox"]').check()
    await page.locator('.gate [data-gate-choice="personal"] button').click()
    await appReady(page)
    await addNode(page)
    const n = await shown(page)
    await expect.poll(() => storedNodes(page)).toBe(n)
    return n
  }
  const modeKey = (page: Page) => page.evaluate((key) => localStorage.getItem(key), MODE)

  test('the other tab is reloaded into the gate: the reset diagram is on no screen, and nothing comes back', async ({ page, context }) => {
    await startBehindTheGate(page)
    const b = await context.newPage()
    await openApp(b)
    await settle(b)
    await confirmStorageAction(page, 'reset-all')
    await expect(page.locator('.gate')).toBeVisible()
    expect(await storedNodes(page)).toBeNull()
    // was (main): one click in the other tab stored the reset diagram again
    // was (parts A and B): it kept the diagram on screen, and an edit there was refused
    // now: it was stopped before the reset and reloaded after it, into the gate
    await expect(b.locator('.gate')).toBeVisible()
    await expect(b.locator('.react-flow__node')).toHaveCount(0)
    await expect(b.locator('.toolbar')).toHaveCount(0)
    await settle(b)
    expect(await storedNodes(page)).toBeNull()
    expect(await modeKey(page)).toBeNull()
  })

  test('an edit pending in the other tab at the moment of the reset is not stored', async ({ page, context }) => {
    await startBehindTheGate(page)
    const b = await context.newPage()
    await openApp(b)
    await settle(b)
    await page.locator('.toolbar__filemenu > .wb-mb').click()
    await page.locator('[data-settings-row="storage-privacy"]').click()
    await storageDialog(page).locator('[data-storage-action="reset-all"]').click()
    await expect(storageDialog(page).locator('[data-storage-confirm]')).toBeVisible()
    // the edit in B schedules its save 400 ms later; Confirm in A falls inside that window
    const t0 = Date.now()
    await b.locator('.toolbar__palette .palette-item').first().click()
    await storageDialog(page).locator('[data-storage-confirm]').click()
    expect(Date.now() - t0).toBeLessThan(400)
    await expect(page.locator('.gate')).toBeVisible()
    // was (main): B's pending save ran after the reset, and stored the diagram again
    // now: the save waited with the tab, and was dropped when the tab was reloaded into the gate
    await expect(b.locator('.gate')).toBeVisible()
    await settle(b)
    expect(await storedNodes(page)).toBeNull()
    expect(await modeKey(page)).toBeNull()
  })
})
