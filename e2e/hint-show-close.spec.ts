import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// #625 item 5 — a situational hint (src/components/HintNote.tsx, docs/contextual-inline-help.md) shows the
// first time its trigger and its schedule hold, is recorded as seen as it shows (the stored key, not the ✕),
// closes for good on this mount once its trigger goes, and waits while a pointer button is held. Every
// animation frame from the page load is recorded by an init script (before each paint): the canvas node
// count, the canvas hint, the inline hint, the Monte Carlo dialog, the stored seen keys and the tour phase.
// The checks read the ORDER of those observed states, never a time; an observation window is a count of
// frames.
test.use({ hintsSeen: false })

type AnyLoop = Record<string, any>
type Frame = { mark?: string; n: number; h: boolean; hi: boolean; mc: boolean; keys: string[]; ph: string }
const HINT_KEY = 'loop-studio/contextual-help/1'

test.beforeEach(async ({ page }) => {
  await page.addInitScript((key) => {
    const w = window as unknown as { __hf: Frame[]; __loop?: AnyLoop }
    w.__hf = []
    const tick = () => {
      let keys: string[] = []
      try {
        keys = Object.keys(JSON.parse(localStorage.getItem(key) ?? '{}'))
      } catch {
        keys = ['?']
      }
      w.__hf.push({
        n: document.querySelectorAll('.react-flow__node').length,
        h: !!document.querySelector('.hint-note:not(.hint-note--inline)'),
        hi: !!document.querySelector('.hint-note--inline'),
        mc: !!document.querySelector('.mcdlg:not(.mcdlg--contextual-help)'),
        keys,
        ph: w.__loop?.tour?.getState().phase ?? '-',
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, HINT_KEY)
})

const loop = (page: Page, body: string) => page.evaluate((b) => new Function('l', b)((window as unknown as { __loop: AnyLoop }).__loop), body)
const mark = (page: Page, m: string) => page.evaluate((x) => void (window as unknown as { __hf: Frame[] }).__hf.push({ mark: x } as Frame), m)
/** the frames recorded since `m` */
const since = (page: Page, m: string): Promise<Frame[]> =>
  page.evaluate((x) => {
    const fs = (window as unknown as { __hf: Frame[] }).__hf
    const i = fs.findIndex((f) => f.mark === x)
    return fs.slice(i + 1).filter((f) => !f.mark)
  }, m)
/** an observation window: wait until `k` more frames have been recorded */
async function frames(page: Page, k: number) {
  const start = await page.evaluate(() => (window as unknown as { __hf: Frame[] }).__hf.length)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hf: Frame[] }).__hf.length)).toBeGreaterThanOrEqual(start + k)
}
const canvasHint = (page: Page) => page.locator('.hint-note:not(.hint-note--inline)')
const inlineHint = (page: Page) => page.locator('.hint-note--inline')
const storedKeys = (page: Page) => page.evaluate((k) => Object.keys(JSON.parse(localStorage.getItem(k) ?? '{}')), HINT_KEY)
const settleTour = (page: Page) => loop(page, "l.tour.setState({ phase: 'idle' }); l.hint.setState({ postTourCooldownActive: false })")
/** an empty canvas with the tour idle: the empty-canvas hint's trigger and schedule */
async function emptyCanvas(page: Page) {
  await resetAll(page)
  await settleTour(page)
}

/** the first frame showing the hint already has its stored key, and no frame before it has the key */
function expectShownWithKey(fs: Frame[], shows: (f: Frame) => boolean, id: string) {
  const i = fs.findIndex(shows)
  expect(i, 'a frame shows the hint').toBeGreaterThanOrEqual(0)
  expect(fs.slice(0, i).filter((f) => f.keys.includes(id)), 'no frame has the stored key before the hint shows').toEqual([])
  expect(fs[i].keys, 'the first frame showing the hint has its stored key').toContain(id)
  expect(fs.slice(i).filter((f) => shows(f) && !f.keys.includes(id)), 'no frame shows the hint without its key').toEqual([])
}

test.describe('a hint shows once, is recorded as it shows, and closes with its trigger (#625 item 5)', () => {
  test('the empty-canvas hint: the first frame showing it already has its stored key, never the key first', async ({ page }) => {
    await openApp(page)
    await mark(page, 'settle')
    await emptyCanvas(page)
    await expect(canvasHint(page)).toBeVisible()
    await frames(page, 10)
    expectShownWithKey(await since(page, 'settle'), (f) => f.h, 'empty-canvas')
  })

  test('held pointer: no hint and no stored key while held; on release the hint and its key arrive together', async ({ page }) => {
    await openApp(page)
    await settleTour(page)
    const box = (await page.locator('.react-flow__pane').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await mark(page, 'held')
    await loop(page, 'l.mc.getState().openDialog()')
    await expect(page.locator('.mcdlg:not(.mcdlg--contextual-help)')).toBeVisible()
    await frames(page, 20)
    const held = await since(page, 'held')
    expect(held.filter((f) => f.mc).length, 'frames recorded with the dialog open').toBeGreaterThan(0)
    expect(held.filter((f) => f.hi), 'no hint while the pointer is held').toEqual([])
    expect(held.filter((f) => f.keys.includes('mc-first-open')), 'no stored key while the pointer is held').toEqual([])

    await mark(page, 'up')
    await page.mouse.up()
    await expect(inlineHint(page)).toBeVisible()
    await frames(page, 5)
    expectShownWithKey(await since(page, 'up'), (f) => f.hi, 'mc-first-open')
  })

  test('a node added by a click on the palette: no frame shows the node with the empty-canvas hint', async ({ page }) => {
    await openApp(page)
    await emptyCanvas(page)
    await expect(canvasHint(page)).toBeVisible()
    await mark(page, 'click')
    await page.locator('.toolbar__palette .chip--pool').click()
    await expect(page.locator('.react-flow__node')).toHaveCount(1)
    await expect(canvasHint(page)).toHaveCount(0)
    await frames(page, 10)
    const fs = await since(page, 'click')
    expect(fs.filter((f) => f.n > 0).length, 'frames recorded with the node').toBeGreaterThan(0)
    expect(fs.filter((f) => f.n > 0 && f.h), 'no frame shows the node with the hint').toEqual([])
  })

  test('re-armed on a mount that saw it: not shown there; after a reload it shows', async ({ page }) => {
    await openApp(page)
    await emptyCanvas(page)
    await expect(canvasHint(page)).toBeVisible()
    expect(await storedKeys(page)).toContain('empty-canvas')

    await openApp(page) // a reload: this mount starts with the hint seen
    await emptyCanvas(page)
    await frames(page, 20)
    await expect(canvasHint(page)).toHaveCount(0)

    await loop(page, "l.hint.getState().rearm('empty-canvas')")
    await expect.poll(() => storedKeys(page)).not.toContain('empty-canvas')
    await mark(page, 'rearmed')
    await frames(page, 30)
    expect((await since(page, 'rearmed')).filter((f) => f.h), 'no frame shows it on the mount that saw it').toEqual([])

    await openApp(page)
    await emptyCanvas(page)
    await expect(canvasHint(page)).toBeVisible()
  })

  // control: the schedule (`ready`) only hides and shows; it never uses up the one showing
  test('control: the tour hides a shown hint in every running frame, and it is back once the tour is idle', async ({ page }) => {
    await openApp(page)
    await emptyCanvas(page)
    await expect(canvasHint(page)).toBeVisible()
    await mark(page, 'tour')
    await loop(page, "l.tour.setState({ phase: 'running', step: 1 })")
    await expect(canvasHint(page)).toHaveCount(0)
    await frames(page, 10)
    const running = (await since(page, 'tour')).filter((f) => f.ph === 'running')
    expect(running.length, 'frames recorded with the tour running').toBeGreaterThan(0)
    expect(running.filter((f) => f.h), 'no running frame shows the hint').toEqual([])

    await settleTour(page)
    await expect(canvasHint(page)).toBeVisible()
    expect(await storedKeys(page)).toContain('empty-canvas')
  })
})
