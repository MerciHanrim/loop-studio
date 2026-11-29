import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// #625 item 5 — Tier 1 of the desktop toolbar is measured again when the language or the project chip
// changes (src/components/toolbar/useToolbarOverflow.ts): before the paint, so the first frame that shows
// the new language or chip already has the groups that fit, and ⋯ holds the rest. The toolbar is pinned
// to 600 px, where English fits all eight groups and German, or a project chip, five. Every animation
// frame from the change is recorded (before each paint): what drives the layout (the language, the
// chip), whether the toolbar is in its measuring pass, and which groups are inline.

type AnyLoop = Record<string, any>
const ALL = 'file,edit,view,insert,data,run,help,share'
const FIVE = 'file,edit,view,data,share'

async function pin(page: Page, px: number) {
  await page.addStyleTag({ content: `.toolbar { max-width: ${px}px !important; }` })
  await expect.poll(() => inline(page)).toBe(ALL)
}
const inline = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('.toolbar__actions > .toolbar__slot')].map((e) => (e as HTMLElement).dataset.group).join(','))

/** start recording every animation frame (about forty) */
const watch = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __tw: { k: string; m: boolean; g: string }[] }
    w.__tw = []
    const tb = document.querySelector('header.toolbar')!
    const row = document.querySelector('.toolbar__actions')!
    let n = 0
    const tick = () => {
      w.__tw.push({
        k: `${document.documentElement.lang}|${(document.querySelector('.toolbar .rev-chip') as HTMLElement | null)?.className ?? 'no chip'}`,
        m: tb.hasAttribute('data-measuring'),
        g: [...row.querySelectorAll(':scope > .toolbar__slot')].map((e) => (e as HTMLElement).dataset.group).join(','),
      })
      if (++n < 40) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
/** the recorded frames once the change shows (the last frame's language and chip): none painted
 *  while measuring, none showing other groups than the last */
async function expectNoStaleFrame(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tw: unknown[] }).__tw.length)).toBe(40)
  const frames = await page.evaluate(() => (window as unknown as { __tw: { k: string; m: boolean; g: string }[] }).__tw)
  const last = frames.at(-1)!
  const shown = frames.filter((f) => f.k === last.k)
  expect(shown.length, 'frames recorded after the change').toBeGreaterThan(0)
  expect(frames.filter((f) => f.m), 'no frame is painted in the measuring pass').toEqual([])
  expect(shown.filter((f) => f.g !== last.g), 'the first frame of the change already has the final groups').toEqual([])
}
async function overflowLabels(page: Page): Promise<string[]> {
  const btn = page.locator('.toolbar__overflow-btn')
  if (!(await btn.isVisible().catch(() => false))) return []
  await btn.click()
  const labels = await page
    .locator('.toolbar__overflow-pop > * button, .toolbar__overflow-pop > button')
    .evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()))
  await page.keyboard.press('Escape')
  await expect(page.locator('.toolbar__overflow-pop')).toHaveCount(0)
  return labels
}
async function setLocale(page: Page, code: string) {
  await page.evaluate((c) => (window as unknown as { __loop: AnyLoop }).__loop.i18n.getState().setLocale(c), code)
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(code)
}

test.describe('Tier 1 is measured again on a language or project-chip change (#625 item 5)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 })
    await openApp(page)
    await resetAll(page)
    await pin(page, 600)
  })

  test('English → German → English: German moves Insert, Run and Help into ⋯ from its first frame; English brings them back', async ({ page }) => {
    expect(await overflowLabels(page)).toEqual([])
    await watch(page)
    await setLocale(page, 'de')
    await expectNoStaleFrame(page)
    expect(await inline(page)).toBe(FIVE)
    expect(await overflowLabels(page)).toEqual(['Einfügen', 'Lauf', 'Hilfe'])
    await watch(page)
    await setLocale(page, 'en')
    await expectNoStaleFrame(page)
    expect(await inline(page)).toBe(ALL)
    expect(await overflowLabels(page)).toEqual([])
  })

  test('the project chip appearing moves Insert, Run and Help into ⋯ from its first frame', async ({ page }) => {
    await watch(page)
    await page.evaluate(() => {
      const P = (window as unknown as { __loop: AnyLoop }).__loop.project.getState()
      P.commitRevisionExport(P.planRevision({}).plan)
    })
    await expect(page.locator('.toolbar .rev-chip')).toBeVisible()
    await expectNoStaleFrame(page)
    expect(await inline(page)).toBe(FIVE)
    expect(await overflowLabels(page)).toEqual(['Insert', 'Run', 'Help'])
  })

  // a control: the chip's unsaved dot is a project-chip change too, and the groups stay as they are
  // (how many times Tier 1 is measured for it is not part of the contract)
  test('the chip gaining its unsaved dot keeps the groups and ⋯ as they were', async ({ page }) => {
    await page.evaluate(() => {
      const P = (window as unknown as { __loop: AnyLoop }).__loop.project.getState()
      P.commitRevisionExport(P.planRevision({}).plan)
    })
    await expect.poll(() => inline(page)).toBe(FIVE)
    await watch(page)
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().addNodeAt('pool', { x: 900, y: 900 }))
    await expect(page.locator('.toolbar .rev-chip--dirty')).toBeVisible()
    await expectNoStaleFrame(page)
    expect(await inline(page)).toBe(FIVE)
    expect(await overflowLabels(page)).toEqual(['Insert', 'Run', 'Help'])
  })
})
