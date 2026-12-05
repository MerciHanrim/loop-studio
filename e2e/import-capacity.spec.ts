import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// Issue #795, step 2 — an Import that this browser's storage cannot keep. Pinned
// first as main `6a75cd85` had it: the review step said nothing about the
// browser's storage, and after the Import the general autosave notice (storage
// full) was all that was said. The lines marked "was" say what changed: on the
// way to the review the page writes the probe key with exactly the growth the
// Import would make, and removes it; only a refusal is said, as a warning on the
// review step; the record is written right after the Import, and a refusal is
// said in the Import's own words, in the same banner. The cases:
//   - the room left is smaller than what the import adds;
//   - the document with the import is larger than the browser keeps at all
//     (the issue's own table, 8,663 rows, with nothing else stored);
//   - there is room at the review, and another tab fills the storage before the
//     Import is pressed (no warning can be given; the write is refused);
//   - there is room: nothing is said, and the import is saved;
//   - a temporary session: nothing is said, nothing is stored;
//   - (new with the change) the room left is EXACTLY the growth the review
//     measured: nothing is said and the import is saved; one unit less: the
//     warning, and the write refused.
// Every case also records which writes of the probe key the page made, and
// whether the saved record and every other key are exactly as they were.
//
// The storage is filled from the test: filler keys up to the browser's own
// limit, then the last one extended until not one more UTF-16 unit fits. The
// filler keys are not Loop Studio's; the app neither reads nor removes them.

type Bridge = {
  __loop: {
    graph: { getState: () => { nodes: unknown[]; addNodeAt: (k: string, p: { x: number; y: number }) => void; undo: () => void } }
    autosave: { store: { getState: () => { failed: boolean; reason: string | null; afterImport: boolean } } }
  }
}

const WORK = 'loop-studio:graph:v1'
const PROBE = 'loop-studio:capacity-probe'
const FILL = 'e2e-fill-'

const nodeCount = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)
const storedWorkNodes = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw).nodes as unknown[]).length : null
  }, WORK)
const addNode = (page: Page, kind: string, x: number) =>
  page.evaluate(([k, at]) => (window as unknown as Bridge).__loop.graph.getState().addNodeAt(k, { x: at, y: 40 }), [kind, x] as const)
const notices = (page: Page) => page.locator('.boot-notices .boot-notice')
const autosaveNotice = (page: Page) => page.locator('.boot-notice--autosave')

/** fill this origin's localStorage until not one more UTF-16 unit fits; true when one more is refused */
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

/** free exactly `units` UTF-16 units of a full storage: the longest filler value is shortened by that much */
const freeUnits = (page: Page, units: number) =>
  page.evaluate(
    ([prefix, n]) => {
      const key = Object.keys(localStorage)
        .filter((k) => k.startsWith(prefix))
        .sort((a, b) => localStorage.getItem(b)!.length - localStorage.getItem(a)!.length)[0]!
      localStorage.setItem(key, localStorage.getItem(key)!.slice(n))
    },
    [FILL, units] as const,
  )

/** every write and removal of the probe key this page makes: [operation, outcome, value length] */
async function watchProbe(page: Page): Promise<void> {
  await page.addInitScript((probe) => {
    const w = window as unknown as { __probeCalls: [string, string, number][] }
    w.__probeCalls = []
    const set = Storage.prototype.setItem
    const remove = Storage.prototype.removeItem
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k !== probe) return set.call(this, k, v)
      try {
        set.call(this, k, v)
        w.__probeCalls.push(['set', 'ok', String(v).length])
      } catch (e) {
        w.__probeCalls.push(['set', e instanceof DOMException ? e.name : String(e), String(v).length])
        throw e
      }
    }
    Storage.prototype.removeItem = function (this: Storage, k: string) {
      if (k === probe) w.__probeCalls.push(['remove', 'ok', 0])
      return remove.call(this, k)
    }
  }, PROBE)
}
const probeCalls = (page: Page) => page.evaluate(() => (window as unknown as { __probeCalls: [string, string, number][] }).__probeCalls)

/** keep every key and value of the origin, in the page, to compare against later */
const keepKeys = (page: Page) =>
  page.evaluate(() => {
    const m: Record<string, string> = {}
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      m[k] = localStorage.getItem(k)!
    }
    ;(window as unknown as { __kept: Record<string, string> }).__kept = m
  })
/** the keys whose value changed, appeared or went since `keepKeys` (empty: all as they were). The
 *  wizard's quick-start state (`loop-studio/import-quickstart/1`, onboarding) is left out: the
 *  first successful Import collapses that block and writes it, whatever else the storage holds. */
const changedKeys = (page: Page) =>
  page.evaluate(() => {
    const kept = (window as unknown as { __kept: Record<string, string> }).__kept
    const now: Record<string, string> = {}
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      now[k] = localStorage.getItem(k)!
    }
    return [...new Set([...Object.keys(kept), ...Object.keys(now)])]
      .filter((k) => k !== 'loop-studio/import-quickstart/1' && kept[k] !== now[k])
      .sort()
  })
/** the UTF-16 units this page sees held in the origin's localStorage (keys and values) */
const unitsHeld = (page: Page) =>
  page.evaluate(() => {
    let units = 0
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      units += k.length + localStorage.getItem(k)!.length
    }
    return units
  })

/** the Import wizard, filled with one table and taken to its review step */
async function toReview(page: Page, csv: string, roles: string[]): Promise<Locator> {
  await page.getByRole('button', { name: 'Data' }).click()
  await page.getByRole('menuitem').first().click()
  const wizard = page.locator('.mcdlg--dataimport')
  await wizard.getByLabel('Table name').fill('Stock')
  // the text arrives at once, as a paste does: the native value setter and ONE input event
  // (`fill` took 58 s for the 8,663-row table in Chromium, 2026-12-05; this takes under a second)
  await wizard.getByPlaceholder('Paste CSV or TSV text here').evaluate((el, text) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, csv)
  const header = wizard.locator('.import__preview thead tr').first()
  for (const [i, role] of roles.entries()) await header.locator('select').nth(i).selectOption(role)
  for (let i = 0; i < 3 && (await wizard.locator('.import__review').count()) === 0; i++) await wizard.getByRole('button', { name: 'Next' }).click()
  await expect(wizard.locator('.import__review')).toBeVisible()
  return wizard
}
const THREE_ROWS = 'item_key,price,name\nitm_a,10,Sword\nitm_b,20,Shield\nitm_c,30,Bow'
const THREE_ROLES = ['key', 'number', 'label']

/** the review step says nothing about the browser's storage (main: never; now: unless the probe was refused) */
async function expectNoStorageWord(wizard: Locator): Promise<void> {
  await expect(wizard.locator('.import__review')).not.toContainText(/browser|storage|saved/i)
  await expect(wizard.locator('.import__warning--storage')).toHaveCount(0)
}
/** the review step's warning: the browser refused the room this import needs */
async function expectStorageWarning(wizard: Locator): Promise<void> {
  const warning = wizard.locator('.import__warning--storage')
  await expect(warning).toBeVisible()
  await expect(warning).toHaveAttribute('role', 'status')
  await expect(warning).toHaveText('This browser does not have room left to save the diagram with this import. You can still import it, but export a file afterwards to keep it.')
  // set apart from the review's prose (Lumi 2026-12-05): the warning colour, in a box of it
  const look = await warning.evaluate((el) => {
    const swatch = document.createElement('span')
    swatch.style.color = 'var(--warn)'
    el.parentElement!.appendChild(swatch)
    const warn = getComputedStyle(swatch).color
    swatch.remove()
    const s = getComputedStyle(el)
    return { text: s.color === warn, border: s.borderTopStyle === 'solid' && s.borderTopColor === warn }
  })
  expect(look).toEqual({ text: true, border: true })
}
/** the probe calls the page made on the way to the review — one write, its outcome, one removal —
 *  and the units it probed (the key's name and the value together) */
async function probedOnce(page: Page, outcome: string): Promise<number> {
  const calls = await probeCalls(page)
  expect(calls.map(([op, out]) => [op, out])).toEqual([
    ['set', outcome],
    ['remove', 'ok'],
  ])
  return calls[0]![2] + PROBE.length
}
const IMPORT_NOTICE = 'The imported data is in the current document, but it was not saved in this browser. Export a file to keep it.'
/** the one banner after a refused Import: in the Import's words, with its Export */
async function expectImportNotice(page: Page): Promise<void> {
  await expect(autosaveNotice(page)).toBeVisible()
  await expect(autosaveNotice(page)).toHaveAttribute('data-reason', 'quota')
  await expect(autosaveNotice(page)).toHaveAttribute('data-after-import', '')
  await expect(autosaveNotice(page).locator('.boot-notice__text')).toHaveText(IMPORT_NOTICE)
  await expect(autosaveNotice(page).getByRole('button')).toHaveText('Export Graph JSON')
  await expect(notices(page)).toHaveCount(1) // never the general words beside it
}

/** a saved diagram of one node, before the storage is touched */
async function savedOneNode(page: Page): Promise<void> {
  await watchProbe(page)
  await openApp(page)
  await resetAll(page)
  await addNode(page, 'pool', 40)
  await expect.poll(() => storedWorkNodes(page), { message: 'the one-node record landed' }).toBe(1)
}

test('the room left is smaller than the import: the review warns, and the Import’s own notice follows', async ({ page }) => {
  await savedOneNode(page)
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, 1_000) // some room, less than three Parameters and their table need
  await keepKeys(page)
  const wizard = await toReview(page, THREE_ROWS, THREE_ROLES)
  // was (main `6a75cd85`): nothing said, no probe
  await expectStorageWarning(wizard)
  expect(await probedOnce(page, 'QuotaExceededError')).toBeGreaterThan(1_000)
  expect(await changedKeys(page)).toEqual([]) // the record and every other key as they were
  // the warning does not stop the Import
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  expect(await nodeCount(page)).toBe(4)
  // was: the general words ("Autosave has stopped: this browser's storage is full")
  await expectImportNotice(page)
  expect(await storedWorkNodes(page)).toBe(1) // the record before the Import, as it was
  expect(await changedKeys(page)).toEqual([])
  // Undo the import: the write lands again and the notice goes
  await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().undo())
  await expect(autosaveNotice(page)).toHaveCount(0)
  expect(await storedWorkNodes(page)).toBe(1)
})

test('the issue’s table, larger than the browser keeps with nothing else stored: the review warns, and the Import’s own notice follows', async ({ page }) => {
  test.setTimeout(90_000) // the Import itself draws 8,663 Parameters: about 15 s in Chromium locally
  await watchProbe(page)
  await openApp(page)
  await resetAll(page)
  await expect.poll(() => storedWorkNodes(page), { message: 'the empty record landed' }).toBe(0)
  await keepKeys(page)
  const rows = Array.from({ length: 8_663 }, (_, r) => `itm_${r},${(r * 7) % 1000},Item ${r}`)
  const wizard = await toReview(page, ['item_key,price,name', ...rows].join('\n'), THREE_ROLES)
  // was (main `6a75cd85`): nothing said, no probe. No limit is assumed: the probe of the
  // growth is refused by the browser itself, whatever its limit is
  await expectStorageWarning(wizard)
  expect(await probedOnce(page, 'QuotaExceededError')).toBeGreaterThan(5_000_000)
  expect(await changedKeys(page)).toEqual([])
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden({ timeout: 60_000 })
  expect(await nodeCount(page)).toBe(8_663)
  // was: the general words
  await expectImportNotice(page)
  expect(await storedWorkNodes(page)).toBe(0)
  expect(await changedKeys(page)).toEqual([])
})

test('room at the review, then another tab fills the storage before the Import: nothing could be said before, the Import’s own notice after', async ({ page, context }) => {
  await savedOneNode(page)
  const wizard = await toReview(page, THREE_ROWS, THREE_ROLES)
  // the probe fitted: nothing is said, and nothing is promised either
  await expectNoStorageWord(wizard)
  await probedOnce(page, 'ok') // was (main `6a75cd85`): no probe
  // another document of this origin takes the room
  const other = await context.newPage()
  await other.goto('/icons/icon-192.png')
  expect(await fillToTheLimit(other)).toBe(true)
  const held = await unitsHeld(other)
  await other.close()
  // another tab's writes reach this page's view of the storage a moment later
  await expect.poll(() => unitsHeld(page), { message: 'this tab sees the other tab’s writes' }).toBe(held)
  await keepKeys(page)
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  expect(await nodeCount(page)).toBe(4)
  // was: the general words
  await expectImportNotice(page)
  expect(await storedWorkNodes(page)).toBe(1)
  expect(await changedKeys(page)).toEqual([])
})

/** another Loop Studio tab of the same browser: its storage events, its document and its notices */
async function watchingTab(context: BrowserContext): Promise<Page> {
  const other = await context.newPage()
  await openApp(other)
  await other.evaluate(() => {
    const w = window as unknown as { __events: string[] }
    w.__events = []
    window.addEventListener('storage', (e) => w.__events.push(String(e.key)))
  })
  return other
}
const tabEvents = (page: Page) => page.evaluate(() => (window as unknown as { __events: string[] }).__events)

test('room for the import: nothing is said, the import is saved, and another tab is not disturbed', async ({ page, context }) => {
  await savedOneNode(page)
  const other = await watchingTab(context)
  const otherNodes = await nodeCount(other)
  await keepKeys(page)
  const wizard = await toReview(page, THREE_ROWS, THREE_ROLES)
  await expectNoStorageWord(wizard)
  await probedOnce(page, 'ok') // was (main `6a75cd85`): no probe
  expect(await changedKeys(page)).toEqual([])
  // the other tab, before the Import is pressed: was no storage event at all; now the probe's
  // write and its removal, and nothing else — the same document, no notice, its autosave untouched
  await expect.poll(() => tabEvents(other)).toEqual([PROBE, PROBE])
  expect(await nodeCount(other)).toBe(otherNodes)
  await expect(notices(other)).toHaveCount(0)
  expect(await other.evaluate(() => (window as unknown as Bridge).__loop.autosave.store.getState().failed)).toBe(false)
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  await expect.poll(() => storedWorkNodes(page)).toBe(4)
  await expect(notices(page)).toHaveCount(0)
  expect(await changedKeys(page)).toEqual([WORK])
  await other.close()
})

test('the room left is exactly the growth the review measured: nothing is said, and the Import is saved', async ({ page }) => {
  await savedOneNode(page)
  // the growth, measured on a first visit to the review with room to spare
  let wizard = await toReview(page, THREE_ROWS, THREE_ROLES)
  const growth = await probedOnce(page, 'ok')
  const before = await page.evaluate((key) => localStorage.getItem(key)!.length, WORK)
  await wizard.getByRole('button', { name: 'Back' }).click()
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, growth)
  await keepKeys(page)
  await page.evaluate(() => ((window as unknown as { __probeCalls: unknown[] }).__probeCalls.length = 0))
  await wizard.getByRole('button', { name: 'Next' }).click()
  wizard = page.locator('.mcdlg--dataimport')
  await expect(wizard.locator('.import__review')).toBeVisible()
  await expectNoStorageWord(wizard)
  expect(await probedOnce(page, 'ok')).toBe(growth) // the same growth: the review's ids are handed back
  expect(await changedKeys(page)).toEqual([])
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  await expect.poll(() => storedWorkNodes(page)).toBe(4)
  await expect(notices(page)).toHaveCount(0)
  // the record grew by exactly what the review measured, into exactly the room there was
  expect(await page.evaluate((key) => localStorage.getItem(key)!.length, WORK)).toBe(before + growth)
  expect(await changedKeys(page)).toEqual([WORK])
})

test('one unit less than the growth: the review warns, and the write is refused right after the Import', async ({ page }) => {
  await savedOneNode(page)
  let wizard = await toReview(page, THREE_ROWS, THREE_ROLES)
  const growth = await probedOnce(page, 'ok')
  await wizard.getByRole('button', { name: 'Back' }).click()
  expect(await fillToTheLimit(page)).toBe(true)
  await freeUnits(page, growth - 1)
  await keepKeys(page)
  await page.evaluate(() => ((window as unknown as { __probeCalls: unknown[] }).__probeCalls.length = 0))
  await wizard.getByRole('button', { name: 'Next' }).click()
  wizard = page.locator('.mcdlg--dataimport')
  await expectStorageWarning(wizard)
  expect(await probedOnce(page, 'QuotaExceededError')).toBe(growth)
  expect(await changedKeys(page)).toEqual([])
  await wizard.getByRole('button', { name: 'Import' }).click()
  await expect(wizard).toBeHidden()
  await expectImportNotice(page)
  expect(await storedWorkNodes(page)).toBe(1)
  expect(await changedKeys(page)).toEqual([])
})

test.describe('a temporary session', () => {
  test.use({ storageMode: 'temporary' })
  test('nothing is said at the review, the probe key is never written, and nothing reaches the browser’s storage', async ({ page }) => {
    await watchProbe(page)
    await openApp(page)
    // a temporary session reads no stored key, so the first-run Welcome card is offered
    // and its scrim would take the clicks below: skipped through the product's own action
    await page.evaluate(() => (window as unknown as { __loop: { tour: { getState: () => { skipWelcome: () => void } } } }).__loop.tour.getState().skipWelcome())
    await expect(page.locator('.tour-scrim')).toHaveCount(0)
    await resetAll(page)
    await keepKeys(page)
    const wizard = await toReview(page, THREE_ROWS, THREE_ROLES)
    await expectNoStorageWord(wizard)
    await wizard.getByRole('button', { name: 'Import' }).click()
    await expect(wizard).toBeHidden()
    expect(await nodeCount(page)).toBe(3)
    await expect(autosaveNotice(page)).toHaveCount(0)
    expect(await probeCalls(page)).toEqual([])
    expect(await changedKeys(page)).toEqual([])
  })
})
