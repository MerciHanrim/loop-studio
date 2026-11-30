import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { ensureTimelineOpen, expect, importGraph, openApp, resetAll, test } from './support/loop'
import { showStrip, stripKeys } from './support/timelineTabs'
import { pickTemplate } from './support/workbenchMenus'

// #625 item 5 (Lumi, 2026-11-30) — the strips' status line: ONE empty line in the strips' reading group, in
// the page before any step is pinned, and only its words change. It replaces "a line added (empty) with each
// pin and removed with it": a live region is heard reliably when it is in the page before its words change
// (MDN, ARIA live regions), and one line that stays in place keeps that true on every path, the switch to
// another strip while a step is pinned included. What it says, and in what order, is what it said before.
// Recorded as OBSERVED TEXT STATES: a MutationObserver samples the line's text in its callback, and notes
// whether the element is still the one tagged when the strip was shown. Not speech: no screen reader is run.

type AnyLoop = Record<string, any>
type Rec = { text: string | null; element: 'same' | 'new' | 'absent' }
const LINE = '.timeline__strip-read [role="status"]'

/** from now, every change of the line's words or of which element it is */
const watchLine = (page: Page) =>
  page.evaluate((sel) => {
    const w = window as unknown as { __line: Rec[] }
    w.__line = []
    const first = document.querySelector(sel) as (Element & { __tagged?: boolean }) | null
    if (first) first.__tagged = true
    const now = (): Rec => {
      const el = document.querySelector(sel) as (Element & { __tagged?: boolean }) | null
      return { text: el ? (el.textContent ?? '') : null, element: !el ? 'absent' : el.__tagged ? 'same' : 'new' }
    }
    let last = now()
    new MutationObserver(() => {
      const n = now()
      if (n.text === last.text && n.element === last.element) return
      w.__line.push(n)
      last = n
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  }, LINE)
const recorded = (page: Page) => page.evaluate(() => [...(window as unknown as { __line: Rec[] }).__line])
const frames = (page: Page, n: number) =>
  page.evaluate(async (k) => {
    for (let i = 0; i < k; i++) await new Promise((r) => requestAnimationFrame(r))
  }, n)
const setLocale = (page: Page, code: string) =>
  page.evaluate((c) => (window as unknown as { __loop: AnyLoop }).__loop.i18n.getState().setLocale(c), code)

test.describe('the strips status line (#625 item 5)', () => {
  test('one line, there before the first pin; the first pin, a run of arrows, a strip switch, Escape, a pin anew and a language change change only its words, in the order they always came', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page)
    await resetAll(page)
    await pickTemplate(page, 'desalination')
    await ensureTimelineOpen(page)
    await page.evaluate(() => {
      const s = (window as unknown as { __loop: AnyLoop }).__loop.sim.getState()
      for (let i = 0; i < 48; i++) s.advance()
    })
    const table = (await stripKeys(page)).find((k) => k.startsWith('table:'))!
    await showStrip(page, 'run:dpump')
    await page.mouse.move(5, 5)
    const line = page.locator(LINE)
    // before any pin: the line is in the page, empty, and it is the only status in the reading group
    await expect(line).toHaveCount(1)
    await expect(line).toHaveText('')
    await watchLine(page)

    await page.locator('.timeline__strip-read').focus()
    await page.keyboard.press('ArrowLeft') // the first pin
    await expect(line).toHaveText(/^Step 48: target/)
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
    await expect(line).toHaveText(/^Step 43: target/)
    const box = (await page.locator('.timeline__strip-read').boundingBox())!
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2) // the pointer reading the strip says nothing
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2)
    await page.mouse.move(5, 5)
    await showStrip(page, table) // the other strip, the step still pinned
    await page.mouse.move(5, 5)
    await expect(line).toHaveText(/^Step 43: .*CMD/)
    await page.locator('.timeline__strip-read').focus()
    await page.keyboard.press('Escape') // the pin let go: the line stays, empty
    await expect(line).toHaveText('')
    await expect(line).toHaveCount(1)
    await page.keyboard.press('ArrowLeft') // a pin anew
    await expect(line).toHaveText(/^Step 48: .*CMD/)
    await setLocale(page, 'de') // the same reading, in German
    await expect(line).toHaveText(/^Schritt 48: .*CMD/)
    await frames(page, 30)
    const recs = await recorded(page)
    await setLocale(page, 'en')

    expect(recs.filter((r) => r.element !== 'same'), 'one element throughout: none added, none removed').toEqual([])
    const want = [/^Step 48: target/, /^Step 47: target/, /^Step 46: target/, /^Step 45: target/, /^Step 44: target/, /^Step 43: target/, /^Step 43: .*CMD/, /^$/, /^Step 48: .*CMD/, /^Schritt 48: .*CMD/]
    expect(recs.length, `one state per change: ${JSON.stringify(recs.map((r) => r.text))}`).toBe(want.length)
    recs.forEach((r, i) => expect(r.text, `state ${i + 1}`).toMatch(want[i]))
  })

  test('outside the tabs (one strip on the desktop): no status line, as before — no step can be pinned there', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page)
    await resetAll(page)
    await pickTemplate(page, 'desalination')
    await expect(page.locator('.react-flow__node')).toHaveCount(43)
    // as timeline-tabs "one strip": only the Thickener's run strip is left
    await page.evaluate(() => {
      const g = (window as unknown as { __loop: AnyLoop }).__loop.graph.getState()
      for (const id of ['naoclDel', 'coagDel', 'antiDel', 'limeDel', 'naocl2Del', 'adjDel']) g.removeNode(id)
      for (const id of ['filter', 'ro', 'remin', 'dpump', 'adjust']) g.setRunRule(id, null)
      const s = (window as unknown as { __loop: AnyLoop }).__loop.sim.getState()
      for (let i = 0; i < 20; i++) s.advance()
    })
    await ensureTimelineOpen(page)
    await expect(page.locator('.timeline__tabs')).toHaveCount(0)
    await expect(page.locator('.timeline__rates svg.timeline__rate')).toHaveCount(1)
    await page.locator('.timeline__plot').focus()
    await page.keyboard.press('ArrowLeft') // a step read on the chart
    await expect(page.locator('.timeline__reading')).toHaveCount(1)
    await expect(page.locator('.timeline__strip-read')).toHaveCount(0)
    await expect(page.locator('[data-strip-reading]')).toHaveCount(0)
  })

  test('the phone: no status line, as before', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openApp(page)
    await importGraph(page, readFileSync(new URL('../examples/desalination.json', import.meta.url), 'utf8'))
    await page.evaluate(() => {
      const s = (window as unknown as { __loop: AnyLoop }).__loop.sim.getState()
      for (let i = 0; i < 4; i++) s.advance()
    })
    await ensureTimelineOpen(page)
    await expect(page.locator('.timeline__tabs')).toHaveCount(0)
    await expect.poll(() => page.locator('.timeline__rates svg.timeline__rate').count()).toBeGreaterThan(1)
    await expect(page.locator('[data-strip-reading]')).toHaveCount(0)
  })
})
