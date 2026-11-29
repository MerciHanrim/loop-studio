import { expect, openApp, resetAll, test } from './support/loop'

// #625 item 5 — the desktop toolbar's safety net (src/components/toolbar/useToolbarOverflow.ts): when Tier 1
// still overflows after a measuring pass, it goes to the most collapse. No ordinary layout reaches it, so the
// test makes it happen: a style widens the groups only OUTSIDE the measuring pass, so the pass reads them
// narrower than they are drawn. A language switch starts a pass. Every animation frame from the switch is
// recorded (before each paint): the inline groups and whether the line overflows. The checks read the order
// of the observed states; an observation window is a count of frames.

type AnyLoop = Record<string, any>
type Frame = { g: string; over: boolean }

test('groups drawn wider than measured: after a language switch the line is at the most collapse, and no frame overflows', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 })
  await openApp(page)
  await resetAll(page)
  await page.addStyleTag({
    content: '.toolbar { max-width: 900px !important; } .toolbar:not([data-measuring]) .toolbar__slot { padding-inline-end: 160px !important; }',
  })
  // the style narrows the toolbar too, which starts a pass of its own (a resize: one frame later, by design);
  // the frames before that pass are not this test's. Thirty frames on, the recording starts, then the switch
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let n = 0
        const tick = () => (++n >= 30 ? done() : requestAnimationFrame(tick))
        requestAnimationFrame(tick)
      }),
  )
  await page.evaluate((count) => {
    const w = window as unknown as { __ts: Frame[] }
    w.__ts = []
    const tb = document.querySelector('header.toolbar') as HTMLElement
    let n = 0
    const tick = () => {
      w.__ts.push({
        g: [...document.querySelectorAll('.toolbar__actions > .toolbar__slot')].map((e) => (e as HTMLElement).dataset.group).join(','),
        over: tb.scrollWidth > tb.clientWidth + 4,
      })
      if (++n < count) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, 40)
  await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.i18n.getState().setLocale('de'))
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('de')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ts: Frame[] }).__ts.length)).toBe(40)
  const fs = await page.evaluate(() => (window as unknown as { __ts: Frame[] }).__ts)
  expect(fs.filter((f) => f.over), 'no frame shows Tier 1 overflowing').toEqual([])
  expect(fs.at(-1)!.g, 'the line ends at the most collapse: every group in ⋯').toBe('')
})
