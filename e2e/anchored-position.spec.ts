import type { Locator, Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// #625 item 5 — the panels placed by `useAnchoredPosition`, `useSideFlyoutPosition` and
// `usePaletteTipPosition` (src/components/toolbar/useAnchoredPosition.ts) stay hidden until they are
// measured for the place they open at: closed, the trigger moved, opened again, no frame shows the
// panel at the place it had before. Every frame from the reopening is recorded in the page
// (requestAnimationFrame, before each paint); a frame that shows the panel must show it where it ends.

type Frame = { shown: boolean; left: number; top: number }

/** start recording `selector`'s panel on every animation frame (for about a second) */
const record = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const w = window as unknown as { __frames: Frame[] }
    w.__frames = []
    let n = 0
    const tick = () => {
      const el = document.querySelector(sel) as HTMLElement | null
      const shown = !!el && getComputedStyle(el).visibility !== 'hidden' && el.getClientRects().length > 0
      const r = el?.getBoundingClientRect()
      w.__frames.push({ shown, left: r ? Math.round(r.left) : 0, top: r ? Math.round(r.top) : 0 })
      if (++n < 60) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, selector)
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames)
const placeOf = (panel: Locator) => panel.evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { left: Math.round(r.left), top: Math.round(r.top) }
})
/** move the trigger by 40 px with a margin on one side: a menu row down (the rows below make room,
 *  none is covered), a toolbar control sideways (it stays in view) */
type Side = 'top' | 'left' | 'right'
const move = (trigger: Locator, side: Side) => trigger.evaluate((el, s) => {
  ;(el as HTMLElement).style.setProperty(`margin-${s}`, '40px')
}, side)

/** open → place A; close; move the trigger; open with frames recorded → every shown frame at place B ≠ A */
async function expectNoFrameAtTheOldPlace(page: Page, o: { trigger: Locator; side: Side; panel: Locator; selector: string; open: () => Promise<void>; close: () => Promise<void> }) {
  await o.open()
  await expect(o.panel).toBeVisible()
  const before = await placeOf(o.panel)
  await o.close()
  await expect(o.panel).toBeHidden()
  await move(o.trigger, o.side)
  await record(page, o.selector)
  await o.open()
  await expect(o.panel).toBeVisible()
  await page.waitForTimeout(1100)
  const after = await placeOf(o.panel)
  expect(Math.abs(after.top - before.top) + Math.abs(after.left - before.left), 'the trigger moved, so the panel opens at another place').toBeGreaterThanOrEqual(10)
  const seen = await frames(page)
  const shown = seen.filter((f) => f.shown)
  expect(shown.length, 'the panel was recorded while shown').toBeGreaterThan(0)
  for (const f of shown) expect({ left: f.left, top: f.top }, JSON.stringify(seen.slice(0, 8))).toEqual(after)
}

const VIEW = /^(View|보기)$/
async function openView(page: Page) {
  const inline = page.locator('.toolbar__actions .menu > button', { hasText: VIEW })
  if (await inline.isVisible().catch(() => false)) await inline.click()
  else {
    await page.locator('.toolbar__overflow-btn').click()
    await page.locator('.toolbar__overflow-pop button', { hasText: VIEW }).click()
  }
  await expect(page.locator('.wb-viewmenu__pop')).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test('View ▸ Theme: closed, its row moved, opened again — no frame shows the flyout at its old place', async ({ page }) => {
  await openView(page)
  const row = page.locator('.wb-viewmenu__pop .theme-menu .settings-row')
  await expectNoFrameAtTheOldPlace(page, {
    trigger: row,
    side: 'top',
    panel: page.locator('.theme-menu__pop'),
    selector: '.theme-menu__pop',
    open: () => row.click(),
    close: () => row.click(),
  })
})

test('View ▸ Language: closed, its row moved, opened again — no frame shows the flyout at its old place', async ({ page }) => {
  await openView(page)
  const row = page.locator('.wb-viewmenu__pop .lang-switch.settings-row')
  await expectNoFrameAtTheOldPlace(page, {
    trigger: row,
    side: 'top',
    panel: page.locator('.lang-menu__pop').first(),
    selector: '.wb-viewmenu__pop .lang-menu__pop',
    open: () => row.click(),
    close: () => row.click(),
  })
})

test('the Inspector icon gallery: closed, its button moved, opened again — no frame shows it at its old place', async ({ page }) => {
  const id = await page.evaluate(() => {
    const L = (window as unknown as { __loop: { graph: { getState: () => any } } }).__loop
    L.graph.getState().newGraph()
    L.graph.getState().addNodeAt('pool', { x: 0, y: 0 })
    return L.graph.getState().nodes[0].id as string
  })
  await page.locator(`.react-flow__node[data-id="${id}"]`).click()
  // the icon is under the Inspector's "More settings"
  await page.locator('summary', { hasText: 'More settings' }).click()
  const button = page.locator('.icon-field .icon-field__button')
  await button.scrollIntoViewIfNeeded()
  await expect(button).toBeVisible()
  await expectNoFrameAtTheOldPlace(page, {
    trigger: button,
    side: 'top',
    panel: page.locator('.icon-gallery'),
    selector: '.icon-gallery',
    open: () => button.click(),
    close: () => button.click(),
  })
})

test('the Share panel: closed, the Share button moved, opened again — no frame shows it at its old place', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } })
  })
  await page.reload()
  await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
  const share = page.locator('.toolbar__actions button', { hasText: /^Share$/ })
  const disclosure = page.locator('.mcdlg--confirm')
  // pushed left (a right margin): the panel hangs from the button's right end, clamped at the
  // window's edge, and the top bar does not grow to take a button moved down
  await expectNoFrameAtTheOldPlace(page, {
    trigger: share,
    side: 'right',
    panel: page.locator('.share-pop'),
    selector: '.share-pop',
    open: async () => {
      await share.click()
      await disclosure.getByRole('button', { name: /create link/i }).click()
    },
    close: () => page.keyboard.press('Escape'),
  })
})

// The cases above pass whatever a hook returns on its first commit after reopening: the layout effect
// measures again before the paint. The hooks' contract is that this value is `null` (a stale position
// would paint wherever the measurement cannot run); a harness of the three hooks records it.
test('the three hooks return null while closed and on the first commit after opening again (harness)', async ({ page }) => {
  type Row = { open: boolean; anchored: boolean; flyout: boolean; tip: boolean }
  await page.evaluate(async () => {
    const host = document.createElement('div')
    host.id = 'aph-host'
    document.body.appendChild(host)
    const m = await import('/e2e/support/anchoredPositionHarness.tsx')
    m.mountAnchoredPositionHarness(host)
  })
  const rows = () => page.evaluate(() => (window as unknown as { __aph: Row[] }).__aph)
  const last = async () => (await rows()).at(-1)!
  const toggle = page.locator('#aph-toggle')
  await toggle.click()
  await expect.poll(last).toEqual({ open: true, anchored: true, flyout: true, tip: true })
  await toggle.click()
  await expect.poll(last).toEqual({ open: false, anchored: false, flyout: false, tip: false })
  const before = (await rows()).length
  await toggle.click()
  await expect.poll(last).toEqual({ open: true, anchored: true, flyout: true, tip: true })
  const reopened = (await rows()).slice(before)
  expect(reopened[0], JSON.stringify(reopened)).toEqual({ open: true, anchored: false, flyout: false, tip: false })
})

test('a palette tip: left, its chip moved, hovered again — no frame shows the tip at its old place', async ({ page }) => {
  const chip = page.locator('.chip--gate')
  await expectNoFrameAtTheOldPlace(page, {
    trigger: chip,
    side: 'left',
    panel: page.locator('#palette-tip-gate'),
    selector: '#palette-tip-gate',
    open: () => chip.hover(),
    close: () => page.mouse.move(5, 600),
  })
})
