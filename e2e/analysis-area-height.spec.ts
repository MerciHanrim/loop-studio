import type { Page } from '@playwright/test'
import { ensureTimelineOpen, expect, FIXTURE_POOLS_4, importGraph, openApp, readFixture, resetAll, runMc, test } from './support/loop'
import { pickTemplate } from './support/workbenchMenus'

// #625 item 5 — the analysis area's height (src/components/TimelineChart.tsx): held between its least (the
// measured floor, the Distribution view's 280) and its most (the canvas column less the canvas's 160); a
// view's floor (the Distribution view, one strip's comfortable height) raises it, and leaving the view
// gives the height from before back. timeline-height.spec.ts and distribution-area.spec.ts pin the floor,
// the most and the view's 280; this spec pins what they do not: a raise is kept when the floor falls, the
// height from before survives a resize inside the view, one strip's height at a reload, and frame checks.
// Every animation frame from the page load is recorded by an init script (before each paint); the checks
// read the order of the observed states, and an observation window is a count of frames.
//
// Measurement conditions, not pinned (both measured on main's code too, 2026-11-29): while the window itself
// is made shorter, one frame can show the canvas under 160 before the column reports its new height; and
// at the page's own load, before the column's first report (the most read from the 600 px fallback), one
// frame can too. The frame checks here start once the app is ready, and are for opening a document and
// for switching the view, never for a window being resized.

type AnyLoop = Record<string, any>
type Frame = { mark?: string; a: number; mn: number; mx: number; c: number; d: boolean; s: boolean }
const VIEW_MIN = 280 // the Distribution view's least
const STRIP_COMFORT = 152 + 72 + 56 // one strip under the chart: the default, the plot's extra, the strip
const RULED = ['filter', 'ro', 'remin', 'dpump', 'adjust', 'thick']
const DELIVERIES = ['naoclDel', 'coagDel', 'antiDel', 'limeDel', 'naocl2Del', 'adjDel']

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __ah: Frame[] }
    w.__ah = []
    const tick = () => {
      const area = document.querySelector('.timeline.wb-analysis') as HTMLElement | null
      const sp = document.querySelector('.wb-splitter')
      const rf = document.querySelector('.react-flow')
      w.__ah.push({
        a: area ? Math.round(area.getBoundingClientRect().height) : -1,
        mn: Number(sp?.getAttribute('aria-valuemin') ?? -1),
        mx: Number(sp?.getAttribute('aria-valuemax') ?? -1),
        c: rf ? Math.round(rf.getBoundingClientRect().height) : -1,
        d: !!area?.classList.contains('is-distribution'),
        s: !!document.querySelector('.timeline__rates'),
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
})

const mark = (page: Page, m: string) => page.evaluate((x) => void (window as unknown as { __ah: Frame[] }).__ah.push({ mark: x } as Frame), m)
/** the frames since `m` (all frames from this document's load without one), with the area and its splitter */
const since = (page: Page, m?: string): Promise<Frame[]> =>
  page.evaluate((x) => {
    const fs = (window as unknown as { __ah: Frame[] }).__ah
    const from = x ? fs.findIndex((f) => f.mark === x) + 1 : 0
    return fs.slice(from).filter((f) => !f.mark && f.a >= 0 && f.mn >= 0)
  }, m)
async function frames(page: Page, k: number) {
  const start = await page.evaluate(() => (window as unknown as { __ah: Frame[] }).__ah.length)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ah: Frame[] }).__ah.length)).toBeGreaterThanOrEqual(start + k)
}
const now = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector('.timeline.wb-analysis') as HTMLElement
    const sp = document.querySelector('.wb-splitter')
    return {
      area: Math.round(area.getBoundingClientRect().height),
      least: Number(sp?.getAttribute('aria-valuemin')),
      most: Number(sp?.getAttribute('aria-valuemax')),
      distribution: area.classList.contains('is-distribution'),
      strip: !!document.querySelector('.timeline__rates'),
    }
  })
const advance = (page: Page, k: number) =>
  page.evaluate((n) => {
    const s = (window as unknown as { __loop: AnyLoop }).__loop.sim.getState()
    for (let i = 0; i < n; i++) s.advance()
  }, k)
async function desalination(page: Page, keepRules: string[] = RULED) {
  await resetAll(page)
  await pickTemplate(page, 'desalination')
  await expect(page.locator('.react-flow__node')).toHaveCount(43)
  await page.evaluate(
    ([del, drop]) => {
      const g = (window as unknown as { __loop: AnyLoop }).__loop.graph.getState()
      for (const id of del) g.removeNode(id)
      for (const id of drop) g.setRunRule(id, null)
    },
    [DELIVERIES, RULED.filter((r) => !keepRules.includes(r))] as const,
  )
  await ensureTimelineOpen(page)
}

test.describe('the analysis area keeps its height through a floor that falls and a view it leaves (#625 item 5)', () => {
  test.describe.configure({ timeout: 120_000 })

  test('a raise is kept when the floor falls: the notices raise the area at its least, a reset takes the notices away, the area stays', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await desalination(page)
    await page.locator('.wb-splitter').focus()
    await page.keyboard.press('Home')
    await expect.poll(async () => { const n = await now(page); return n.area === n.least }).toBe(true)
    const atLeast = await now(page)
    await advance(page, 1300)
    await expect(page.locator('.pstrip-diag li')).toHaveCount(9)
    await expect.poll(async () => (await now(page)).least, { message: 'the notices raise the floor' }).toBeGreaterThan(atLeast.least)
    await expect.poll(async () => { const n = await now(page); return n.area === n.least }).toBe(true)
    const raised = await now(page)
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.sim.getState().reset())
    await expect(page.locator('.pstrip-diag li')).toHaveCount(0)
    await expect.poll(async () => (await now(page)).least, { message: 'the reset lowers the floor' }).toBeLessThan(raised.least)
    await mark(page, 'after')
    await frames(page, 10)
    const after = await since(page, 'after')
    expect(after.filter((f) => f.a !== raised.area), 'every frame keeps the raised height').toEqual([])
  })

  test('a raise is kept when the floor falls: one strip goes, the area is not brought down to the new least', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await desalination(page, ['filter'])
    await expect(page.locator('.timeline__rates')).toHaveCount(1)
    const withStrip = await now(page)
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().setRunRule('filter', null))
    await expect(page.locator('.timeline__rates')).toHaveCount(0)
    await expect.poll(async () => (await now(page)).least, { message: 'the floor falls without the strip' }).toBeLessThan(withStrip.least)
    await mark(page, 'gone')
    await frames(page, 10)
    const gone = await since(page, 'gone')
    expect(gone.length).toBeGreaterThan(0)
    expect(gone.filter((f) => f.a <= f.mn), 'no frame brings the area down to the new least').toEqual([])
  })

  test('in the Distribution view the window is made shorter, then the view is left: the height from before comes back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readFixture())
    await expect.poll(async () => { const n = await now(page); return n.area === n.least }).toBe(true)
    const before = await now(page)
    await runMc(page, { baseSeed: 1, runs: 100, steps: 20, tracked: FIXTURE_POOLS_4 })
    await expect(page.locator('.timeline__viewtab.is-on')).toHaveText('Distribution')
    await page.setViewportSize({ width: 1280, height: 520 })
    await expect.poll(async () => { const n = await now(page); return n.distribution && n.area === n.most && n.most < VIEW_MIN }).toBe(true)
    await page.locator('.timeline__viewtab').nth(0).click()
    await expect.poll(async () => (await now(page)).distribution).toBe(false)
    await mark(page, 'left')
    await frames(page, 10)
    const left = await since(page, 'left')
    expect(left.filter((f) => f.a !== before.area), 'every frame after leaving has the height from before').toEqual([])
  })

  test('one strip under the chart, reloaded: every frame with the strip has its comfortable height', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await desalination(page, ['filter'])
    await expect(page.locator('.timeline__rates')).toHaveCount(1)
    await openApp(page) // a reload: the autosaved document with its one strip, from this document's first frame
    await ensureTimelineOpen(page)
    await expect(page.locator('.timeline__rates')).toHaveCount(1)
    await frames(page, 20)
    const withStrip = (await since(page)).filter((f) => f.s)
    expect(withStrip.length, 'frames recorded with the strip').toBeGreaterThan(0)
    expect(withStrip.filter((f) => f.a < Math.min(STRIP_COMFORT, f.mx)), 'no frame with the strip under its comfortable height').toEqual([])
  })

  test('a document with a floor above the most, opened in a 460 px window: from the app being ready, no frame shows the canvas under 160', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 460 })
    await openApp(page)
    await mark(page, 'ready')
    await desalination(page)
    await advance(page, 1300)
    await expect(page.locator('.pstrip-diag li')).toHaveCount(9)
    await expect.poll(async () => { const n = await now(page); return n.area === n.most }).toBe(true)
    await frames(page, 10)
    const fs = await since(page, 'ready')
    expect(fs.length).toBeGreaterThan(0)
    expect(fs.filter((f) => f.c < 160), 'no frame with the canvas under its least').toEqual([])
  })

  test('the Distribution view in a window whose usable most is at least 280 (1280 × 800): no view frame under 280, and after leaving no frame other than the height from before', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readFixture())
    await expect.poll(async () => { const n = await now(page); return n.area === n.least }).toBe(true)
    const before = await now(page)
    expect(before.most, 'the condition: the usable most is at least the view’s 280').toBeGreaterThanOrEqual(VIEW_MIN)
    await mark(page, 'enter')
    await runMc(page, { baseSeed: 1, runs: 100, steps: 20, tracked: FIXTURE_POOLS_4 })
    await expect(page.locator('.timeline__viewtab.is-on')).toHaveText('Distribution')
    await frames(page, 10)
    const view = (await since(page, 'enter')).filter((f) => f.d)
    expect(view.length, 'frames recorded in the view').toBeGreaterThan(0)
    expect(view.filter((f) => f.a < VIEW_MIN), 'no frame of the view under 280').toEqual([])
    await mark(page, 'leave')
    await page.locator('.timeline__viewtab').nth(0).click()
    await expect.poll(async () => (await now(page)).distribution).toBe(false)
    await frames(page, 10)
    const live = (await since(page, 'leave')).filter((f) => !f.d)
    expect(live.length, 'frames recorded after leaving').toBeGreaterThan(0)
    expect(live.filter((f) => f.a !== before.area), 'no frame after leaving other than the height from before').toEqual([])
  })
})
