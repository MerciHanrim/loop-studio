import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expect, openApp } from './loop'

// Issue #795 — the browser's storage filled from a test, and what the page does with the room left: the
// specs of an Import (`import-capacity.spec.ts`) and of a refresh (`refresh-capacity.spec.ts`). The
// filler keys are not Loop Studio's; the app neither reads nor removes them.

export const WORK = 'loop-studio:graph:v1'
export const PROBE = 'loop-studio:capacity-probe'
export const FILL = 'e2e-fill-'

/** fill this origin's localStorage until not one more UTF-16 unit fits; true when one more is refused */
export const fillToTheLimit = (page: Page) =>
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
export const freeUnits = (page: Page, units: number) =>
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
export async function watchProbe(page: Page): Promise<void> {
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
export const probeCalls = (page: Page) => page.evaluate(() => (window as unknown as { __probeCalls: [string, string, number][] }).__probeCalls)
export const clearProbeCalls = (page: Page) => page.evaluate(() => ((window as unknown as { __probeCalls: unknown[] }).__probeCalls.length = 0))
/** the probe calls the page made — one write, its outcome, one removal — and the units it probed
 *  (the key's name and the value together) */
export async function probedOnce(page: Page, outcome: string): Promise<number> {
  const calls = await probeCalls(page)
  expect(calls.map(([op, out]) => [op, out])).toEqual([
    ['set', outcome],
    ['remove', 'ok'],
  ])
  return calls[0]![2] + PROBE.length
}

/** a storage warning set apart from the wizard's prose (Lumi 2026-12-05): the warning colour, in a box of it */
export async function expectWarningLook(warning: Locator): Promise<void> {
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

/** keep every key and value of the origin, in the page, to compare against later */
export const keepKeys = (page: Page) =>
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
export const changedKeys = (page: Page) =>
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
export const unitsHeld = (page: Page) =>
  page.evaluate(() => {
    let units = 0
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      units += k.length + localStorage.getItem(k)!.length
    }
    return units
  })

/** another Loop Studio tab of the same browser: its storage events, its document and its notices */
export async function watchingTab(context: BrowserContext): Promise<Page> {
  const other = await context.newPage()
  await openApp(other)
  await other.evaluate(() => {
    const w = window as unknown as { __events: string[] }
    w.__events = []
    window.addEventListener('storage', (e) => w.__events.push(String(e.key)))
  })
  return other
}
export const tabEvents = (page: Page) => page.evaluate(() => (window as unknown as { __events: string[] }).__events)
