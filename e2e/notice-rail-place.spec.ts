import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// #625 item 5 — where a rail-or-panel note sits (src/ui/noticeRail.tsx): in the notice rail on the desktop,
// in a canvas Panel on the phone, from its first frame and across a width switch; and the rail's own store,
// which keeps the rail element the rail hands over through its ref: none once the rail is gone, the new one
// once it mounts again, never one no longer in the document. Every animation frame is recorded by an init
// script (before each paint); the checks read the order of the observed states, and an observation window is
// a count of frames.
test.use({ hintsSeen: false })

type AnyLoop = Record<string, any>
type Frame = { mark?: string; rail: number; panel: number; w: number }
const PHONE_MAX = 720 // src/ui/media.ts

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __nr: Frame[] }
    w.__nr = []
    const tick = () => {
      w.__nr.push({
        rail: document.querySelectorAll('#notice-rail .hint-note').length,
        panel: document.querySelectorAll('.react-flow__panel.hint-note').length,
        w: window.innerWidth,
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
})

const mark = (page: Page, m: string) => page.evaluate((x) => void (window as unknown as { __nr: Frame[] }).__nr.push({ mark: x } as Frame), m)
/** the frames since `m` that show a note */
const since = (page: Page, m: string): Promise<Frame[]> =>
  page.evaluate((x) => {
    const fs = (window as unknown as { __nr: Frame[] }).__nr
    return fs.slice(fs.findIndex((f) => f.mark === x) + 1).filter((f) => !f.mark && (f.rail > 0 || f.panel > 0))
  }, m)
async function frames(page: Page, k: number) {
  const start = await page.evaluate(() => (window as unknown as { __nr: Frame[] }).__nr.length)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nr: Frame[] }).__nr.length)).toBeGreaterThanOrEqual(start + k)
}
const loop = (page: Page, body: string) => page.evaluate((b) => new Function('l', b)((window as unknown as { __loop: AnyLoop }).__loop), body)

test.describe('a rail-or-panel note sits in the rail on the desktop, in a Panel on the phone (#625 item 5)', () => {
  test('the empty-canvas hint on the desktop: in the rail in every frame from its first', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await mark(page, 'show')
    await resetAll(page)
    await loop(page, "l.tour.setState({ phase: 'idle' }); l.hint.setState({ postTourCooldownActive: false })")
    await expect(page.locator('#notice-rail .hint-note')).toHaveCount(1)
    await frames(page, 10)
    const fs = await since(page, 'show')
    expect(fs.length, 'frames recorded with the note').toBeGreaterThan(0)
    expect(fs.filter((f) => f.panel > 0 || f.rail === 0), 'no frame shows the note anywhere but the rail').toEqual([])
  })

  test('the import hint across a desktop → phone → desktop width switch: no frame in the wrong place for the width', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await resetAll(page)
    await loop(page, "l.tour.setState({ phase: 'idle' }); l.graph.getState().addNodeAt('pool', { x: 0, y: 0 })")
    const id = await loop(page, 'return l.graph.getState().nodes[0].id')
    await mark(page, 'desktop')
    await loop(page, `l.ui.setState({ lastImportBatch: { count: 1, firstId: '${id}', tables: [] } })`)
    await expect(page.locator('#notice-rail .hint-note')).toHaveCount(1)
    await frames(page, 10)
    await mark(page, 'phone')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.react-flow__panel.hint-note')).toHaveCount(1)
    await frames(page, 10)
    await mark(page, 'back')
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(page.locator('#notice-rail .hint-note')).toHaveCount(1)
    await frames(page, 10)
    const wrong = (fs: Frame[]) => fs.filter((f) => (f.w <= PHONE_MAX ? f.rail > 0 : f.panel > 0))
    for (const m of ['desktop', 'phone', 'back']) {
      const fs = await since(page, m)
      expect(fs.length, `${m}: frames recorded with the note`).toBeGreaterThan(0)
      expect(wrong(fs), `${m}: no frame shows the note in the other place for the window's width`).toEqual([])
    }
  })
})

// the rail's store, on a page of its own (e2e/support/noticeRailHarness.html): the app's rail is not there,
// so the rail mounted by the harness is the only one
test.describe('the notice rail store keeps the rail on the page, and no other (#625 item 5)', () => {
  type Row = { mounted: boolean; key: number; got: boolean; connected: boolean; theOnePresent: boolean }
  const rows = (page: Page) => page.evaluate(() => (window as unknown as { __nrh: Row[] }).__nrh)
  const last = async (page: Page) => (await rows(page)).at(-1)!

  // The commit that makes a change was rendered before it (the probe read the store while the old rail was
  // still in it), so its own row can show the element that change removes. The store's contract is what the
  // rows AFTER it show: the store is told as the rail goes or comes, and the probe renders again.
  const afterTheChange = async (page: Page, from: number) => (await rows(page)).slice(from + 1)

  test('unmounted: none kept; mounted again, and mounted as a new element: that one, never one no longer in the document', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/e2e/support/noticeRailHarness.html')
    await expect.poll(async () => (await last(page))?.theOnePresent).toBe(true)

    let from = (await rows(page)).length
    await page.locator('#nrh-toggle').click()
    await expect.poll(async () => (await last(page)).got).toBe(false)
    const gone = await afterTheChange(page, from)
    expect(gone.length, 'commits recorded after the rail went').toBeGreaterThan(0)
    expect(gone.filter((r) => r.got), 'after the rail goes, no element is kept').toEqual([])

    from = (await rows(page)).length
    await page.locator('#nrh-toggle').click()
    await expect.poll(async () => (await last(page)).theOnePresent).toBe(true)
    expect((await afterTheChange(page, from)).filter((r) => !r.theOnePresent), 'mounted again: the rail on the page').toEqual([])

    from = (await rows(page)).length
    await page.locator('#nrh-remount').click()
    await expect.poll(async () => (await last(page)).key).toBe(1)
    await expect.poll(async () => (await last(page)).theOnePresent).toBe(true)
    const renewed = await afterTheChange(page, from)
    expect(renewed.filter((r) => r.got && !r.connected), 'a new element: never the old one, no longer in the document').toEqual([])
    expect(renewed.filter((r) => !r.theOnePresent), 'a new element: the rail on the page').toEqual([])
  })
})
