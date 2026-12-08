import type { BrowserContext, Page } from '@playwright/test'
import { expect, test, waitForAppReady } from './support/loop'

// Issue #818, part C — "Reset all Loop Studio data" and "Delete work data" against the other
// open tabs of the same browser, in real tabs with the browser's own Web Locks.
//
// Every action is the real one: the gate is answered with its own button, the two deletions are
// confirmed in File > Storage and privacy, nodes come from the palette. The browser's storage is
// only READ, to say what an action did. The exceptions say so where they are: a reset that was
// cut short is put there by hand (nothing in the product stops half way on request), and "a tab
// that does not let go" is a same-origin page that is not the app, holding the lock the way a
// Loop Studio tab does.
//
// The real gate throughout (`storageMode: 'gate'`): the fixture's remembered-mode seed would
// answer the gate again on the reload that follows a reset. The fixture still writes its two
// onboarding keys on every page load (the tour and the canvas hints, `RIG` below); they are the
// test rig's, not the product's, and are left out of "what the browser holds".

test.use({ storageMode: 'gate' })

const WORK = 'loop-studio:graph:v1'
const MODE = 'loop-studio:storage-mode'
const SESSION = 'loop-studio:session'
const AUTHOR = 'loop-studio:author'
const LOCK = 'loop-studio:session'
const RIG = ['loop-studio/contextual-help/1', 'loop-studio/guided-tour/1']
const ID = /^id:[a-z0-9]{13}$/
const CLEAN = /^clean:[a-z0-9]{10}$/
type Bridge = { __loop?: { graph: { getState: () => { nodes: unknown[] } } }; __release?: () => void; __log?: (number | 'absent')[]; __old?: boolean }

const appReady = async (page: Page) => {
  await waitForAppReady(page)
  await page.waitForFunction(() => Boolean((window as unknown as Bridge).__loop))
}
/** the nodes on the canvas; -1 while the page has no app (the gate, a reload under way) */
const shown = (page: Page) =>
  page.evaluate(() => (window as unknown as Bridge).__loop?.graph.getState().nodes.length ?? -1).catch(() => -1)
/** every Loop Studio key the browser holds, but the test rig's own two */
const stored = (page: Page) =>
  page.evaluate((rig) => {
    const out: Record<string, string> = {}
    for (const key of Object.keys(localStorage).sort()) {
      if (key.startsWith('loop-studio') && !rig.includes(key)) out[key] = localStorage.getItem(key)!
    }
    return out
  }, RIG)
const storedNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    if (raw === null) return null
    try {
      return (JSON.parse(raw).nodes as unknown[]).length
    } catch {
      return 'not a diagram'
    }
  }, WORK)
const mark = (page: Page) => page.evaluate((key) => localStorage.getItem(key), SESSION)
/** longer than the autosave debounce: what was going to be written has been written */
const settle = (page: Page) => page.waitForTimeout(900)

async function answerGate(page: Page, choice: 'personal' | 'temporary', remember = false): Promise<void> {
  await expect(page.locator('.gate__choice').first()).toBeVisible()
  if (remember) await page.locator(`.gate [data-gate-choice="${choice}"] input[type="checkbox"]`).check()
  await page.locator(`.gate [data-gate-choice="${choice}"] button`).click()
  await appReady(page)
  if (choice === 'temporary') {
    // a temporary session reads nothing stored, the rig's "tour dismissed" included: the
    // Welcome card is put away through the bridge, as author-dialog-session.spec.ts does
    await page.evaluate(() => (window as unknown as { __loop: { tour: { getState: () => { skipWelcome: () => void } } } }).__loop.tour.getState().skipWelcome())
    await expect(page.locator('.tour-scrim')).toHaveCount(0)
  }
}
/** a tab that keeps its work in this browser, through the gate */
async function openPersonal(page: Page, remember: boolean): Promise<void> {
  await page.goto('/')
  await answerGate(page, 'personal', remember)
}
/** a tab opened once the browser remembers "personal": no gate */
async function openRemembered(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  await page.goto('/')
  await appReady(page)
  return page
}
/** one node from the palette (its autosave follows 400 ms later) */
async function addNode(page: Page): Promise<number> {
  const before = await shown(page)
  await page.locator('.toolbar__palette .palette-item').first().click()
  await expect.poll(() => shown(page)).toBe(before + 1)
  return before + 1
}
/** a node added and saved; returns the count */
async function addSavedNode(page: Page): Promise<number> {
  const n = await addNode(page)
  await expect.poll(() => storedNodes(page)).toBe(n)
  return n
}

const dialog = (page: Page) => page.locator('.mcdlg--storage')
const confirmButton = (page: Page) => dialog(page).locator('[data-storage-confirm]')
const waitLine = (page: Page) => dialog(page).locator('[data-storage-wait]')
const waitAction = (page: Page, action: 'keep' | 'cancel') => dialog(page).locator(`[data-storage-wait-action="${action}"]`)
const doneNotice = (page: Page) => dialog(page).locator('[data-storage-notice="done"]')
/** the layer over a tab that was told to wait */
const waitLayer = (page: Page) => page.locator('.storage-wait')
const autosaveNotice = (page: Page) => page.locator('.boot-notice--autosave')
/** File > Storage and privacy, up to the question (not confirmed) */
async function askStorageAction(page: Page, action: 'delete-work' | 'reset-all'): Promise<void> {
  await page.locator('.toolbar__filemenu > .wb-mb').click()
  await page.locator('[data-settings-row="storage-privacy"]').click()
  await expect(dialog(page)).toHaveAttribute('data-storage-step', 'menu')
  await dialog(page).locator(`[data-storage-action="${action}"]`).click()
  await expect(confirmButton(page)).toBeVisible()
}

/** a same-origin page that is not the app (an icon file) */
async function plainPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  await page.goto('/icons/icon-192.png')
  return page
}
/** `page` takes the lock the way a Loop Studio tab holds it, and keeps it until `release` */
async function holdLock(page: Page, mode: 'shared' | 'exclusive'): Promise<void> {
  await page.evaluate(
    ({ name, mode }) =>
      new Promise<void>((granted) => {
        void navigator.locks.request(name, { mode }, () => {
          granted()
          return new Promise<void>((release) => {
            ;(window as unknown as Bridge).__release = release
          })
        })
      }),
    { name: LOCK, mode },
  )
}
const releaseLock = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__release!())
/** has `page` reloaded since `markOld`, and is the app up again? */
const markOld = (page: Page) => page.evaluate(() => void ((window as unknown as Bridge).__old = true))
const reloadedApp = (page: Page) => page.waitForFunction(() => !(window as unknown as Bridge).__old && Boolean((window as unknown as Bridge).__loop))

test.describe('nothing is changed until every other tab has let go', () => {
  test('Delete work data: the wait says so, Cancel leaves everything as it was, "Keep waiting" goes on, and then it is made', async ({ page, context }) => {
    test.setTimeout(120_000)
    await openPersonal(page, true)
    const n = await addSavedNode(page)
    const b = await openRemembered(context)
    expect(await shown(b)).toBe(n)
    // a tab that does not let go: an older version of the app, or a tab that is busy
    const holder = await plainPage(context)
    await holdLock(holder, 'shared')
    const id = await mark(page)
    expect(id).toMatch(ID)

    // an edit in B, its save still pending when A confirms
    await askStorageAction(page, 'delete-work')
    await b.locator('.toolbar__palette .palette-item').first().click()
    await confirmButton(page).click()
    await expect(waitLine(page)).toBeVisible()
    await expect(waitLine(page)).toHaveAttribute('data-storage-wait', 'waiting')
    await expect(waitLine(page)).toContainText('Nothing has been deleted yet')
    // the step offers Cancel and nothing else: no Confirm to press again
    await expect(confirmButton(page)).toHaveCount(0)
    await expect(waitAction(page, 'cancel')).toBeVisible()
    await expect(waitAction(page, 'keep')).toHaveCount(0)
    // the other tab waits: it says so, and takes no input
    await expect(waitLayer(b)).toBeVisible()
    await expect(waitLayer(b)).toContainText('Waiting for another tab')
    const nodesInB = await shown(b)
    expect(nodesInB).toBe(n + 1)
    await b.keyboard.press('Delete')
    await b.locator('.toolbar__palette .palette-item').first().click({ force: true, timeout: 2_000 }).catch(() => {})
    expect(await shown(b)).toBe(nodesInB)
    // nothing was deleted, and B's pending save was not stored either
    await settle(page)
    expect(await storedNodes(page)).toBe(n)
    expect(await mark(page)).toBe(id)

    await waitAction(page, 'cancel').click()
    await expect(waitLine(page)).toHaveCount(0)
    await expect(dialog(page)).toHaveAttribute('data-storage-step', 'deleteWork')
    await expect(dialog(page).locator('[data-storage-notice]')).toHaveCount(0)
    await expect(confirmButton(page)).toBeEnabled()
    // B goes on, and the save that waited is stored now
    await expect(waitLayer(b)).toHaveCount(0)
    await expect.poll(() => storedNodes(page)).toBe(n + 1)
    expect(await mark(page)).toBe(id)
    await expect(autosaveNotice(b)).toHaveCount(0)

    // again, and this time the wait lasts: "Keep waiting" or Cancel, never "delete anyway"
    await confirmButton(page).click()
    await expect(waitLine(page)).toHaveAttribute('data-storage-wait', 'long', { timeout: 10_000 })
    await expect(waitLine(page)).toContainText('Nothing has been deleted')
    await expect(waitAction(page, 'keep')).toHaveText('Keep waiting')
    await expect(waitAction(page, 'cancel')).toBeVisible()
    await expect(dialog(page).locator('.mcdlg__foot button')).toHaveText(['Keep waiting', 'Cancel'])
    expect(await storedNodes(page)).toBe(n + 1)
    await waitAction(page, 'keep').click()
    await expect(waitLine(page)).toHaveAttribute('data-storage-wait', 'waiting')
    await expect(waitAction(page, 'keep')).toHaveCount(0)
    expect(await storedNodes(page)).toBe(n + 1)

    // the other tab lets go: now it is made
    await markOld(b)
    await releaseLock(holder)
    await expect(doneNotice(page)).toBeVisible()
    expect(await storedNodes(page)).toBe(0)
    expect(await shown(page)).toBe(0)
    const after = await mark(page)
    expect(after).toMatch(ID)
    expect(after).not.toBe(id)
    // B drops its diagram and opens the emptied one, by itself
    await reloadedApp(b)
    await expect.poll(() => shown(b)).toBe(0)
    await expect(b.locator('.gate')).toHaveCount(0)
    await expect(autosaveNotice(b)).toHaveCount(0)
    await settle(b)
    expect(await storedNodes(page)).toBe(0)
    expect(await mark(page)).toBe(after)
  })

  test('Reset all: Cancel during the wait removes nothing, in this tab or the other', async ({ page, context }) => {
    await openPersonal(page, true)
    const n = await addSavedNode(page)
    const b = await openRemembered(context)
    const holder = await plainPage(context)
    await holdLock(holder, 'shared')
    const before = await stored(page)
    await askStorageAction(page, 'reset-all')
    await confirmButton(page).click()
    await expect(waitLine(page)).toHaveAttribute('data-storage-wait', 'waiting')
    await expect(waitLayer(b)).toBeVisible()
    await settle(page)
    expect(await stored(page)).toEqual(before)
    await waitAction(page, 'cancel').click()
    await expect(waitLine(page)).toHaveCount(0)
    await expect(waitLayer(b)).toHaveCount(0)
    await expect(page.locator('.gate')).toHaveCount(0)
    expect(await stored(page)).toEqual(before)
    // both tabs go on as before
    await page.keyboard.press('Escape')
    await addNode(b)
    await expect.poll(() => storedNodes(page)).toBe(n + 1)
  })
})

test.describe('Delete work data, with another tab open', () => {
  test('the record is replaced once and is never absent; the other tab opens the emptied diagram; the start-up choice stays', async ({ page, context }) => {
    await openPersonal(page, true)
    const n = await addSavedNode(page)
    const b = await openRemembered(context)
    expect(await shown(b)).toBe(n)
    // a third page that only watches what the other tabs do to the record
    const watcher = await plainPage(context)
    await watcher.evaluate((key) => {
      const w = window as unknown as Bridge
      w.__log = []
      window.addEventListener('storage', (e) => {
        if (e.key !== key) return
        w.__log!.push(e.newValue === null ? 'absent' : (JSON.parse(e.newValue).nodes as unknown[]).length)
      })
    }, WORK)
    const id = await mark(page)
    await markOld(b)
    await askStorageAction(page, 'delete-work')
    await expect(dialog(page)).toContainText('Empties the work stored in this browser')
    await confirmButton(page).click()
    await expect(doneNotice(page)).toBeVisible()
    await reloadedApp(b)
    await expect.poll(() => shown(b)).toBe(0)
    await settle(b)
    // one write of an empty diagram: no removal, and nothing after it from either tab
    expect(await watcher.evaluate(() => (window as unknown as Bridge).__log)).toEqual([0])
    const now = await stored(page)
    expect(now[MODE]).toBe('personal')
    expect(now[SESSION]).toMatch(ID)
    expect(now[SESSION]).not.toBe(id)
    expect(await shown(page)).toBe(0)
    // was (parts A and B): the other tab kept its diagram on screen, and an edit there was refused
    await expect(autosaveNotice(b)).toHaveCount(0)
    // both tabs go on from the empty diagram
    await addNode(b)
    await expect.poll(() => storedNodes(page)).toBe(1)
    await expect(autosaveNotice(b)).toHaveCount(0)
  })

  test('a tab that does not remember its start-up choice shows the gate again, and nothing of the deleted diagram at the gate or after it', async ({ page, context }) => {
    await openPersonal(page, false)
    const n = await addSavedNode(page)
    const b = await context.newPage()
    await b.goto('/')
    await answerGate(b, 'personal')
    expect(await shown(b)).toBe(n)
    await askStorageAction(page, 'delete-work')
    await confirmButton(page).click()
    await expect(doneNotice(page)).toBeVisible()
    // B reloaded by itself, and asks again
    await expect(b.locator('.gate__choice').first()).toBeVisible()
    await expect(b.locator('.react-flow__node')).toHaveCount(0)
    await expect(b.locator('.react-flow')).toHaveCount(0)
    expect(await shown(b)).toBe(-1)
    await answerGate(b, 'personal')
    expect(await shown(b)).toBe(0)
    await expect(b.locator('.react-flow__node')).toHaveCount(0)
    await expect(autosaveNotice(b)).toHaveCount(0)
    expect(await storedNodes(page)).toBe(0)
  })

  test('from a temporary session: the browser’s stored work is emptied, the temporary diagram stays, and the personal tab follows', async ({ page, context }) => {
    await openPersonal(page, false)
    const n = await addSavedNode(page)
    const b = await context.newPage()
    await b.goto('/')
    await answerGate(b, 'temporary')
    const mine = await addNode(b)
    await settle(b)
    expect(await storedNodes(page)).toBe(n) // a temporary session stores no work
    await askStorageAction(b, 'delete-work')
    await confirmButton(b).click()
    await expect(doneNotice(b)).toBeVisible()
    expect(await storedNodes(b)).toBe(0)
    expect(await mark(b)).toMatch(ID)
    // the temporary session keeps running with its own diagram
    expect(await shown(b)).toBe(mine)
    await expect(b.locator('[data-session-chip="temporary"]')).toBeVisible()
    // the personal tab drops the deleted diagram (it remembers no choice: the gate)
    await expect(page.locator('.gate__choice').first()).toBeVisible()
    await answerGate(page, 'personal')
    expect(await shown(page)).toBe(0)
  })
})

test.describe('Reset all Loop Studio data, with another tab open', () => {
  test('both tabs land on the gate, a save pending in the other tab is not stored, and only the mark of the reset stays', async ({ page, context }) => {
    await openPersonal(page, true)
    await addSavedNode(page)
    const b = await openRemembered(context)
    await askStorageAction(page, 'reset-all')
    await expect(dialog(page)).toContainText('A short mark that a reset took place stays')
    // the edit in B schedules its save 400 ms later; Confirm in A falls inside that window
    await b.locator('.toolbar__palette .palette-item').first().click()
    await confirmButton(page).click()
    await expect(page.locator('.gate__choice').first()).toBeVisible()
    // was (parts A and B): B stayed open with its diagram, and was only kept from saving
    await expect(b.locator('.gate__choice').first()).toBeVisible()
    await expect(b.locator('.react-flow')).toHaveCount(0)
    await settle(b)
    const left = await stored(page)
    expect(Object.keys(left)).toEqual([SESSION])
    expect(left[SESSION]).toMatch(CLEAN)
    // a new start in B: the sample, under a new id; the mark of the reset is replaced
    await answerGate(b, 'personal')
    expect(await shown(b)).toBeGreaterThan(0)
    await expect.poll(() => mark(b)).toMatch(ID)
  })

  test('a temporary session keeps running through it, and "Save in this browser" afterwards stores its diagram', async ({ page, context }) => {
    await openPersonal(page, false)
    await addSavedNode(page)
    const b = await context.newPage()
    await b.goto('/')
    await answerGate(b, 'temporary')
    const mine = await addNode(b)
    await markOld(b)
    await askStorageAction(page, 'reset-all')
    await confirmButton(page).click()
    await expect(page.locator('.gate__choice').first()).toBeVisible()
    await settle(b)
    // B was not reloaded and shows its own diagram
    expect(await b.evaluate(() => (window as unknown as Bridge).__old)).toBe(true)
    expect(await shown(b)).toBe(mine)
    await expect(waitLayer(b)).toHaveCount(0)
    expect(Object.keys(await stored(b))).toEqual([SESSION])
    // it goes on working, and nothing of it is stored
    expect(await addNode(b)).toBe(mine + 1)
    await settle(b)
    expect(Object.keys(await stored(b))).toEqual([SESSION])
    // "Save in this browser", confirmed: a new save under a new id
    await b.locator('[data-session-chip="temporary"]').click()
    await b.locator('.session-chip__pop').getByRole('menuitem', { name: /Save in this browser/ }).click()
    await confirmButton(b).click()
    await expect.poll(() => storedNodes(b)).toBe(mine + 1)
    expect(await mark(b)).toMatch(ID)
    expect(await shown(b)).toBe(mine + 1)
    await expect(b.locator('[data-session-chip="temporary"]')).toHaveCount(0)
  })
})

test.describe('a reset that was cut short', () => {
  // put there by hand: the mark a reset writes first, with everything else still in place
  // (what a tab closed or a browser killed in the middle of the removal leaves)
  test('the next start finishes it before anything stored is used, and shows the gate', async ({ page, context }) => {
    await openPersonal(page, true)
    await addSavedNode(page)
    await page.goto('/icons/icon-192.png')
    await page.evaluate((key) => localStorage.setItem(key, 'reset:abcdefghij'), SESSION)
    expect(Object.keys(await stored(page))).toEqual(expect.arrayContaining([WORK, MODE, SESSION]))
    const next = await context.newPage()
    await next.goto('/')
    // the remembered "personal" went with the rest: the gate, not the diagram
    await expect(next.locator('.gate__choice').first()).toBeVisible()
    expect(await stored(next)).toEqual({ [SESSION]: 'clean:abcdefghij' })
  })

  test('with its mark in the work record’s key (no room for a mark of its own): a personal start finishes it and asks again', async ({ page, context }) => {
    await openPersonal(page, true)
    await addSavedNode(page)
    await page.goto('/icons/icon-192.png')
    await page.evaluate(
      ({ work, session }) => {
        localStorage.removeItem(session)
        localStorage.setItem(work, 'reset:abcdefghij')
      },
      { work: WORK, session: SESSION },
    )
    const next = await context.newPage()
    await next.goto('/')
    await expect(next.locator('.gate__choice').first()).toBeVisible()
    await expect(next.locator('.react-flow')).toHaveCount(0)
    // (the remembered personal start found the mark, finished the reset with the storage to
    // itself, took the id a personal session goes by, and then asked again)
    expect(await stored(next)).toEqual({ [SESSION]: expect.stringMatching(ID) })
  })

  // Lumi's review, 2026-12-08 — the removal is made with the storage to ONE tab, like the reset
  // it belongs to. The shared lock a starting tab holds is not enough: other tabs hold it too.
  test('while another tab has not let go, the starting tab removes nothing and shows neither the gate nor the app; it finishes when that tab lets go', async ({ page, context }) => {
    await openPersonal(page, true)
    await addSavedNode(page)
    await page.goto('/icons/icon-192.png')
    await page.evaluate((key) => localStorage.setItem(key, 'reset:abcdefghij'), SESSION)
    const holder = await plainPage(context)
    await holdLock(holder, 'shared')
    const before = await stored(page)
    const next = await context.newPage()
    await next.goto('/')
    const card = next.locator('[data-storage-wait="other-tab"]')
    await expect(card).toBeVisible()
    await next.waitForTimeout(1_500)
    await expect(card).toBeVisible()
    await expect(next.locator('.gate__choice')).toHaveCount(0)
    await expect(next.locator('.react-flow')).toHaveCount(0)
    expect(await stored(next)).toEqual(before)
    await releaseLock(holder)
    await expect(next.locator('.gate__choice').first()).toBeVisible()
    expect(await stored(next)).toEqual({ [SESSION]: 'clean:abcdefghij' })
  })

  test('another Loop Studio tab is open with a change on its way: it is told to stop first, nothing is removed until every tab has let go, and nothing is written back afterwards', async ({ page, context }) => {
    await openPersonal(page, true)
    const saved = await addSavedNode(page)
    const holder = await plainPage(context)
    await holdLock(holder, 'shared')
    // put there from the open tab's own page: a page is not told of its own writes, so this tab
    // goes on as it was, holding the shared lock, until the starting tab tells it to stop
    await page.evaluate((key) => localStorage.setItem(key, 'reset:abcdefghij'), SESSION)
    const before = await stored(page)
    const next = await context.newPage()
    await next.goto('/')
    await expect(next.locator('[data-storage-wait="other-tab"]')).toBeVisible()
    // the open tab was told: it takes no input, and what it writes from here waits
    await expect(waitLayer(page)).toBeVisible()
    // a change that was on its way in that tab (put in past the layer, which takes real input):
    // its save comes due while the starting tab still waits
    await page.evaluate(() =>
      (window as unknown as { __loop: { graph: { getState: () => { addNodeAt: (kind: string, at: { x: number; y: number }) => void } } } }).__loop.graph
        .getState()
        .addNodeAt('pool', { x: 400, y: 300 }),
    )
    expect(await shown(page)).toBe(saved + 1)
    await settle(page)
    expect(await stored(page)).toEqual(before)
    await expect(next.locator('.gate__choice')).toHaveCount(0)
    await releaseLock(holder)
    // the starting tab finishes the reset; the open tab follows it into the gate
    await expect(next.locator('.gate__choice').first()).toBeVisible()
    await expect(page.locator('.gate__choice').first()).toBeVisible()
    await expect(page.locator('.react-flow')).toHaveCount(0)
    await settle(page)
    expect(await stored(next)).toEqual({ [SESSION]: 'clean:abcdefghij' })
  })

  test('the removal is refused again: neither the gate nor the app opens, nothing more is read, the page says so, and "Try again" finishes it once the browser allows', async ({ page, context }) => {
    await openPersonal(page, true)
    await addSavedNode(page)
    await page.goto('/icons/icon-192.png')
    await page.evaluate((key) => localStorage.setItem(key, 'reset:abcdefghij'), SESSION)
    const before = await stored(page)
    const next = await context.newPage()
    await next.addInitScript(() => {
      const w = window as unknown as { __read: string[] }
      w.__read = []
      const get = Storage.prototype.getItem
      Storage.prototype.getItem = function (this: Storage, k: string) {
        if (this === localStorage) w.__read.push(k)
        return get.call(this, k)
      }
      // every removal is refused until the test allows it (a flag of the tab's own, which a
      // reload keeps)
      const remove = Storage.prototype.removeItem
      Storage.prototype.removeItem = function (this: Storage, k: string) {
        if (this === localStorage && get.call(sessionStorage, 'test:allow-removal') === null) throw new Error('removal refused by the test')
        return remove.call(this, k)
      }
    })
    await next.goto('/')
    const screen = next.locator('[data-storage-wait="reset-unfinished"]')
    await expect(screen).toBeVisible()
    await expect(screen).toContainText('A reset is not finished')
    await expect(screen).toContainText('clear this site’s data in the browser’s own settings')
    await expect(next.locator('.gate__choice')).toHaveCount(0)
    await expect(next.locator('.react-flow')).toHaveCount(0)
    await next.waitForTimeout(1_000)
    await expect(screen).toBeVisible()
    // (looked at from the first tab: this test's own look must not count as the page's reads)
    expect(await stored(page)).toEqual(before)
    // read: the mark; and, before any module ran, the head script's one look at the mode key
    // (and, for a remembered personal browser, at the theme). The module read neither the mode
    // key nor the record.
    const read = await next.evaluate(() => (window as unknown as { __read: string[] }).__read)
    expect(read.filter((k) => k === MODE)).toHaveLength(1)
    expect(read).toContain(SESSION)
    expect(read).not.toContain(WORK)
    expect(read).not.toContain(AUTHOR)

    // tried again while the browser still refuses: the same screen, and nothing removed
    await markOld(next)
    await next.locator('[data-storage-retry]').click()
    await next.waitForFunction(() => !(window as unknown as Bridge).__old)
    await expect(screen).toBeVisible()
    await expect(next.locator('.gate__choice')).toHaveCount(0)
    expect(await stored(next)).toEqual(before)

    // the browser allows it now: the reset is finished, and only then the gate
    await next.evaluate(() => sessionStorage.setItem('test:allow-removal', '1'))
    await next.locator('[data-storage-retry]').click()
    await expect(next.locator('.gate__choice').first()).toBeVisible()
    await expect(screen).toHaveCount(0)
    expect(await stored(next)).toEqual({ [SESSION]: 'clean:abcdefghij' })
  })
})

test.describe('a reset that cannot say that it began', () => {
  // no mark of its own, no room for one, and no work record to put it in: a temporary session
  // in a browser where nobody kept a diagram. The lack of room is the test's (the mark's key
  // is refused the way a full storage refuses a new key); the rest is real.
  test('removes nothing, says that data may remain and how to clear it, and the session goes on', async ({ page }) => {
    await page.goto('/')
    await answerGate(page, 'temporary')
    const mine = await addNode(page)
    await page.evaluate(
      ({ author, session }) => {
        localStorage.setItem(author, JSON.stringify({ name: 'Left by someone else' }))
        const set = Storage.prototype.setItem
        Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
          if (this === localStorage && k === session) throw new DOMException('no room, says the test', 'QuotaExceededError')
          return set.call(this, k, v)
        }
      },
      { author: AUTHOR, session: SESSION },
    )
    const before = await stored(page)
    expect(Object.keys(before)).toEqual([AUTHOR])
    await askStorageAction(page, 'reset-all')
    await confirmButton(page).click()
    const failed = dialog(page).locator('[data-storage-notice="failed"]')
    await expect(failed).toBeVisible()
    await expect(failed).toContainText('may still be in this browser')
    await expect(failed).toContainText('clear this site’s data in the browser’s own settings')
    await expect(dialog(page)).toHaveAttribute('data-storage-step', 'resetAll')
    await settle(page)
    expect(await stored(page)).toEqual(before)
    await expect(page.locator('.gate')).toHaveCount(0)
    // the temporary session is as it was: its diagram, and a port that is still open
    expect(await shown(page)).toBe(mine)
    expect(await page.evaluate(() => (window as unknown as { __loop: { storage: { state: () => string } } }).__loop.storage.state())).toBe('memory')
  })
})

test.describe('the Author dialog in the other tab', () => {
  const authorDialog = (page: Page) => page.locator('.mcdlg--confirm').filter({ has: page.locator('input[type="text"]') })
  async function openAuthorDialog(page: Page) {
    await page.locator('.toolbar__filemenu > .wb-mb').click()
    await page.locator('.toolbar__filemenu-pop [role="menuitem"]').filter({ hasText: 'Set the export author' }).click()
    await expect(authorDialog(page)).toBeVisible()
    return authorDialog(page).locator('input[type="text"]')
  }
  const author = (page: Page) => page.evaluate((key) => localStorage.getItem(key), AUTHOR)

  test('a cancelled wait leaves it open with what was typed; after a deletion nothing typed there is stored', async ({ page, context }) => {
    await openPersonal(page, true)
    await addSavedNode(page)
    const b = await openRemembered(context)
    const holder = await plainPage(context)
    await holdLock(holder, 'shared')
    const name = await openAuthorDialog(b)
    await name.fill('Grace')

    await askStorageAction(page, 'delete-work')
    await confirmButton(page).click()
    await expect(waitLine(page)).toHaveAttribute('data-storage-wait', 'waiting')
    await expect(waitLayer(b)).toBeVisible()
    // Save cannot be pressed while the tab waits
    await authorDialog(b).locator('.btn--primary').click({ force: true, timeout: 2_000 }).catch(() => {})
    await b.keyboard.press('Enter')
    await expect(authorDialog(b)).toBeVisible()
    expect(await author(b)).toBeNull()
    await waitAction(page, 'cancel').click()
    await expect(waitLayer(b)).toHaveCount(0)
    // the dialog is as it was, and now saves
    await expect(name).toHaveValue('Grace')
    await authorDialog(b).locator('.btn--primary').click()
    await expect(authorDialog(b)).toHaveCount(0)
    await expect.poll(() => author(b)).toContain('Grace')
    const saved = await author(b)

    // typed again, not saved; then the deletion is made
    const again = await openAuthorDialog(b)
    await again.fill('Heidi')
    await markOld(b)
    await confirmButton(page).click()
    await releaseLock(holder)
    await expect(doneNotice(page)).toBeVisible()
    await reloadedApp(b)
    await expect(authorDialog(b)).toHaveCount(0)
    await settle(b)
    // "Delete work data" keeps the author record, and the unsaved name went nowhere
    expect(await author(b)).toBe(saved)
    expect(await storedNodes(b)).toBe(0)
  })
})

test.describe('a tab that starts while another tab has the storage', () => {
  test('says that it waits, shows nothing stored and no gate, and starts when that tab is done', async ({ page, context }) => {
    const holder = await plainPage(context)
    await holdLock(holder, 'exclusive')
    await page.goto('/')
    const card = page.locator('[data-storage-wait="other-tab"]')
    await expect(card).toBeVisible()
    await expect(card).toContainText('Waiting for another tab')
    await expect(page.locator('.gate__choice')).toHaveCount(0)
    await page.waitForTimeout(1_500)
    await expect(card).toBeVisible()
    await expect(page.locator('.gate__choice')).toHaveCount(0)
    await releaseLock(holder)
    await expect(page.locator('.gate__choice').first()).toBeVisible()
    await expect(card).toHaveCount(0)
  })
})

test.describe('a browser that gives no way to hold other tabs back', () => {
  test('neither action deletes anything, and each says what to do instead', async ({ page, context }) => {
    // this browser HAS Web Locks; they are hidden from the page, before the app starts
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined, configurable: true })
    })
    await openPersonal(page, true)
    await addSavedNode(page)
    const before = await stored(page)
    for (const action of ['delete-work', 'reset-all'] as const) {
      await askStorageAction(page, action)
      await confirmButton(page).click()
      const failed = dialog(page).locator('[data-storage-notice="failed"]')
      await expect(failed).toBeVisible()
      await expect(failed).toContainText('Nothing was deleted')
      await expect(failed).toContainText('Close every other Loop Studio tab')
      await expect(doneNotice(page)).toHaveCount(0)
      await settle(page)
      expect(await stored(page)).toEqual(before)
      await expect(page.locator('.gate')).toHaveCount(0)
      await page.reload()
      await appReady(page)
    }
    expect(await stored(page)).toEqual(before)
  })
})
