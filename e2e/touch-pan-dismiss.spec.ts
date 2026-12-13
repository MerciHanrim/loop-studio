import type { CDPSession, Locator, Page } from '@playwright/test'
import { expect, importGraph, openApp, readFixture, resetAll, test } from './support/loop'
import { openFileMenu, openViewMenu } from './support/workbenchMenus'

// #884 — a one-finger touch pan on the canvas closes an open menu, as a mouse press or a touch tap already
// did (toolbar/useOutsideDismiss.ts, ui/outsidePointerGesture.ts). EMULATED touch (Chromium `hasTouch`,
// CDP Input.dispatchTouchEvent) at a tablet size; a check on a real tablet is still open.

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true })

type Menu = { name: string; open: (p: Page) => Promise<void>; shown: (p: Page) => Locator }
const MENUS: Menu[] = [
  { name: 'File', open: openFileMenu, shown: (p) => p.locator('.toolbar__filemenu-pop') },
  { name: 'View', open: openViewMenu, shown: (p) => p.locator('.wb-viewmenu__pop') },
  {
    name: 'Run',
    open: async (p) => {
      await p.locator('[data-menu="run"] > .wb-mb').click()
      await expect(p.locator('[data-menu="run"] > .wb-mb')).toHaveAttribute('aria-expanded', 'true')
    },
    shown: (p) => p.locator('[data-menu="run"] > .wb-mb[aria-expanded="true"]'),
  },
  {
    name: 'Help',
    open: async (p) => {
      await p.locator('[data-tour="help-trigger"]').click()
      await expect(p.locator('[data-tour="help-trigger"]')).toHaveAttribute('aria-expanded', 'true')
    },
    shown: (p) => p.locator('[data-tour="help-trigger"][aria-expanded="true"]'),
  },
]

async function setup(page: Page): Promise<CDPSession> {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, readFixture())
  return page.context().newCDPSession(page)
}
/** an empty spot on the canvas pane, away from the nodes */
async function emptySpot(page: Page) {
  const box = (await page.locator('.react-flow__pane').boundingBox())!
  return { x: box.x + 40, y: box.y + box.height - 60 }
}
const viewport = (page: Page) => page.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform)
async function touchPan(cdp: CDPSession, a: { x: number; y: number }, dx = 80, dy = -50) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] })
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + (dx * i) / 10, y: a.y + (dy * i) / 10 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
async function touchTap(cdp: CDPSession, a: { x: number; y: number }) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

for (const m of MENUS) {
  test(`a touch pan on the canvas closes ${m.name}, and the canvas still pans`, async ({ page }) => {
    const cdp = await setup(page)
    await m.open(page)
    await expect(m.shown(page).first()).toBeVisible()
    const before = await viewport(page)
    await touchPan(cdp, await emptySpot(page))
    await expect(m.shown(page)).toHaveCount(0)
    expect(await viewport(page), 'the pan was not taken from the canvas').not.toBe(before)
  })
}

test('control: a touch tap on the canvas still closes File', async ({ page }) => {
  const cdp = await setup(page)
  await openFileMenu(page)
  await touchTap(cdp, await emptySpot(page))
  await expect(page.locator('.toolbar__filemenu-pop')).toHaveCount(0)
})

test('control: a mouse pan on the canvas still closes File', async ({ page }) => {
  await setup(page)
  await openFileMenu(page)
  const a = await emptySpot(page)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(a.x + 8 * i, a.y - 5 * i)
  await page.mouse.up()
  await expect(page.locator('.toolbar__filemenu-pop')).toHaveCount(0)
})

test('a touch drag that starts inside an open menu keeps it open', async ({ page }) => {
  const cdp = await setup(page)
  await openFileMenu(page)
  const pop = page.locator('.toolbar__filemenu-pop')
  const box = (await pop.boundingBox())!
  // a vertical drag inside the menu's own box, as scrolling it would be
  await touchPan(cdp, { x: box.x + box.width / 2, y: box.y + Math.min(60, box.height / 2) }, 0, 30)
  await page.waitForTimeout(300)
  await expect(pop).toBeVisible()
})

test('control: a touch movement under the pan threshold ends as a tap, and the tap closes the menu', async ({ page }) => {
  const cdp = await setup(page)
  await openFileMenu(page)
  const a = await emptySpot(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + 3, y: a.y + 2 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.locator('.toolbar__filemenu-pop')).toHaveCount(0)
})
