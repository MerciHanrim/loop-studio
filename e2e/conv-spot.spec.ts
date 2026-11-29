import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// #625 item 5 — a Converter's conversion-mark spot (src/components/nodes/nodes.tsx, `data-conv-spot` on its
// frame): with the name outside (the default structure) the body's centre, a constant; with it inside
// (`?nodes=inside`) measured from the body. Every animation frame from the page load is recorded by an
// init script (before each paint): whether the Equilibrium Converter's node is in the DOM, its spot, the
// conversion mark and its left / top. The checks read the order of those observed states; an observation
// window is a count of frames. The cue's place itself (inside the outline, clear of text, at L0 the type
// dot) is playback-node-cues.spec.ts's.

type AnyLoop = Record<string, any>
type Frame = { mark?: string; node: boolean; spot: string | null; conv: string | null; at: string | null }
const EQUILIBRIUM = readFileSync('examples/equilibrium.json', 'utf8')
const OUTSIDE_SPOT = '22,22' // 56 / 2 − 6

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __cs: Frame[] }
    w.__cs = []
    const tick = () => {
      const n = document.querySelector('.react-flow__node[data-id="tpl-conv"]')
      const m = n?.querySelector('.nodef__conv') as HTMLElement | null
      w.__cs.push({
        node: !!n,
        spot: n?.querySelector('.nodef')?.getAttribute('data-conv-spot') ?? null,
        conv: m?.getAttribute('data-conv-mark') ?? null,
        at: m ? `${parseFloat(m.style.left)},${parseFloat(m.style.top)}` : null,
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
})

const mark = (page: Page, m: string) => page.evaluate((x) => void (window as unknown as { __cs: Frame[] }).__cs.push({ mark: x } as Frame), m)
/** the frames recorded since `m`, with the Converter's node in the DOM */
const since = (page: Page, m: string): Promise<Frame[]> =>
  page.evaluate((x) => {
    const fs = (window as unknown as { __cs: Frame[] }).__cs
    return fs.slice(fs.findIndex((f) => f.mark === x) + 1).filter((f) => !f.mark && f.node)
  }, m)
/** an observation window: wait until `k` more frames have been recorded */
async function frames(page: Page, k: number) {
  const start = await page.evaluate(() => (window as unknown as { __cs: Frame[] }).__cs.length)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __cs: Frame[] }).__cs.length)).toBeGreaterThanOrEqual(start + k)
}
const frameOf = (page: Page) => page.locator('.react-flow__node[data-id="tpl-conv"] .nodef')
const spotNow = (page: Page) => frameOf(page).getAttribute('data-conv-spot')
const sim = (page: Page, fn: string, ...a: unknown[]) =>
  page.evaluate(([f, args]) => (window as unknown as { __loop: AnyLoop }).__loop.sim.getState()[f as string](...(args as unknown[])), [fn, a] as const)
const step = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as { __loop: AnyLoop }).__loop.sim.getState()
    return { tau: (s.transition?.tau ?? null) as number | null, flow: { ...(s.transition?.flowByEdge ?? {}) } as Record<string, number> }
  })
const setZoom = (page: Page, zoom: number) =>
  page.evaluate((z) => (window as unknown as { __loop: AnyLoop }).__loop.rf.setViewport({ x: 40, y: 120, zoom: z }, { duration: 0 }), zoom)
async function setLocale(page: Page, code: string) {
  await page.evaluate((c) => (window as unknown as { __loop: AnyLoop }).__loop.i18n.getState().setLocale(c), code)
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(code)
}

async function load(page: Page, structure: 'outside' | 'inside') {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openApp(page, structure === 'inside' ? { structure: 'inside' } : {})
  await resetAll(page)
  await mark(page, 'import')
  await importGraph(page, EQUILIBRIUM)
  await sim(page, 'reset')
  await setZoom(page, 1.5)
  await expect(frameOf(page)).toHaveAttribute('data-conv-spot', /.+/)
  await frames(page, 10)
}

for (const structure of ['outside', 'inside'] as const) {
  test.describe(`a Converter's mark spot, the name ${structure} (#625 item 5)`, () => {
    test('the spot from the node’s first frame, unchanged after it, and the mark drawn at it through a conversion', async ({ page }) => {
      await load(page, structure)
      const fs = await since(page, 'import')
      expect(fs.length, 'frames recorded with the Converter').toBeGreaterThan(0)
      expect(fs.filter((f) => f.spot === null), 'no frame shows the Converter without its spot').toEqual([])
      expect([...new Set(fs.map((f) => f.spot))], 'one spot from the first frame on').toHaveLength(1)
      if (structure === 'outside') expect(fs[0].spot).toBe(OUTSIDE_SPOT)
      else expect(fs[0].spot).not.toBe(OUTSIDE_SPOT)

      await mark(page, 'conversion')
      await sim(page, 'setSpeed', 4000)
      await sim(page, 'play')
      await expect
        .poll(async () => {
          const s = await step(page)
          return s.tau != null && s.tau > 0.4 && s.tau < 0.7 && ((s.flow['tpl-e3'] ?? 0) > 0 || (s.flow['tpl-e5'] ?? 0) > 0) ? 1 : -1
        }, { timeout: 30000, intervals: [16] })
        .toBe(1)
      await sim(page, 'pause')
      await expect(frameOf(page).locator('.nodef__conv')).toHaveAttribute('data-conv-mark', 'live')
      await frames(page, 10)
      const marked = (await since(page, 'conversion')).filter((f) => f.conv)
      expect(marked.length, 'frames recorded with the mark').toBeGreaterThan(0)
      expect(marked.filter((f) => f.at !== f.spot), 'every frame draws the mark at the spot').toEqual([])
    })

    test('a language switch and the zoom levels leave the spot as it was', async ({ page }) => {
      await load(page, structure)
      const spot = await spotNow(page)
      await mark(page, 'change')
      await setLocale(page, 'de')
      await frames(page, 20)
      for (const z of [1, 0.6, 0.35, 1.5]) {
        await setZoom(page, z)
        await frames(page, 10)
      }
      const fs = await since(page, 'change')
      expect(fs.length, 'frames recorded with the Converter').toBeGreaterThan(0)
      expect(fs.filter((f) => f.spot !== spot), 'every frame keeps the spot').toEqual([])
    })
  })
}

// NOT A USER PATH: no control in the app switches the node structure while it runs (it is chosen when the
// page loads, `?nodes=inside`); the switch here goes through the store. Pinned only so that a Converter in
// the inside structure never shows the outside constant: main's code left it there after this round trip.
test('not a user path: inside, then outside, then inside again through the store does not leave the outside spot', async ({ page }) => {
  await load(page, 'inside')
  expect(await spotNow(page)).not.toBe(OUTSIDE_SPOT)
  await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.ui.getState().setNodeStructure('outside'))
  await expect(frameOf(page)).toHaveAttribute('data-conv-spot', OUTSIDE_SPOT)
  await mark(page, 'back')
  await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.ui.getState().setNodeStructure('inside'))
  await expect(frameOf(page)).not.toHaveAttribute('data-conv-spot', OUTSIDE_SPOT)
  await frames(page, 10)
  // only the last frames: the switch itself takes a frame or two to reach the DOM
  const last = (await since(page, 'back')).slice(-5)
  expect(last.filter((f) => f.spot === OUTSIDE_SPOT), 'the inside structure does not keep the outside spot').toEqual([])
})
