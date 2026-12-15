import type { Page } from '@playwright/test'
import { ensureTimelineOpen, expect, importGraph, openApp, resetAll, test } from './support/loop'

// docs/simulation-playback-ordering.md §PBO8-7 — steady-state detection + the
// "Steady state — flows continue" chip. The detector's boundary cases (2 equal
// steps, a one-step stall, a stopped run, sub-ε vs supra-ε drift) are covered by
// the pure unit test `src/store/steadyState.test.ts`; this spec covers the
// store integration + the chip's UI contract (no layout shift, no control
// overlap, announce once, localised, reset triggers).

// Source ─4→ Pool ─all→ Drain : reaches a fixed point after the drain engages.
const STEADY_GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 's', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
    { id: 'p', type: 'pool', position: { x: 220, y: 0 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    { id: 'd', type: 'drain', position: { x: 440, y: 0 }, data: { kind: 'drain', label: 'D', activation: 'automatic', mode: 'pullAny' } },
  ],
  edges: [
    { id: 'e_sp', type: 'loop', source: 's', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '4' } },
    { id: 'e_pd', type: 'loop', source: 'p', target: 'd', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: 'all' } },
  ],
})

const call = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(
    ([f, a]) => (window as any).__loop.sim.getState()[f as string](...(a as unknown[])),
    [fn, args] as const,
  )
const sim = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__loop.sim.getState()
    return { status: s.status, stepIndex: s.stepIndex, steadyState: s.steadyState }
  })
const setLocale = (page: Page, code: string) =>
  page.evaluate((c) => (window as any).__loop.i18n.getState().setLocale(c), code)

async function advanceToSteady(page: Page, max = 12) {
  for (let i = 0; i < max; i++) {
    await call(page, 'advance')
    if ((await sim(page)).steadyState) return
  }
  throw new Error('never reached steady state')
}

async function setup(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, STEADY_GRAPH)
  await call(page, 'reset')
}

const chip = (page: Page) => page.locator('.pstrip__steady')
const chipShown = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('.pstrip__steady') as HTMLElement | null
    return !!el && el.classList.contains('is-on') && getComputedStyle(el).visibility === 'visible'
  })

test.describe('playback — steady-state (§PBO8-7)', () => {
  test('reaches steady after ≥3 identical committed steps; not before', async ({ page }) => {
    await setup(page)
    expect((await sim(page)).steadyState).toBe(false)
    await call(page, 'advance')
    await call(page, 'advance')
    expect((await sim(page)).steadyState).toBe(false) // only 2 samples
    await advanceToSteady(page)
    expect((await sim(page)).steadyState).toBe(true)
  })

  test('the chip shows only while running & steady; Pause hides it, Resume shows it immediately', async ({
    page,
  }) => {
    await setup(page)
    await advanceToSteady(page) // steady, but status is 'paused' (advance path)
    expect(await chipShown(page)).toBe(false) // not running ⇒ hidden

    await call(page, 'play')
    await expect.poll(() => chipShown(page), { timeout: 4000 }).toBe(true)
    const steadyDuringPlay = (await sim(page)).steadyState

    await call(page, 'pause')
    expect(await chipShown(page)).toBe(false) // hidden on pause…
    expect((await sim(page)).steadyState).toBe(steadyDuringPlay) // …but the verdict is preserved

    await call(page, 'play')
    // reappears immediately — the render condition is `steadyState && running`,
    // it does not wait for the next commit
    await expect.poll(() => chipShown(page), { timeout: 2000 }).toBe(true)
    await call(page, 'pause')
  })

  test('screen reader: silent while stepping to steady; announced once on Play; not per step', async ({
    page,
  }) => {
    await setup(page)
    const srText = () =>
      page.evaluate(
        () => document.querySelector('.pstrip [role="status"]')?.textContent?.trim() ?? '',
      )
    expect(await srText()).toBe('')

    // manual Step to a fixed point — detector true, chip hidden, and NOTHING
    // spoken (reading "flows continue" while stopped would be wrong)
    await advanceToSteady(page)
    expect((await sim(page)).steadyState).toBe(true)
    expect(await chipShown(page)).toBe(false)
    expect(await srText()).toBe('')

    // pressing Play announces it exactly once
    await call(page, 'play')
    await expect.poll(srText, { timeout: 4000 }).toBe('Steady state — flows continue')
    const seen = new Set<string>()
    for (let i = 0; i < 6; i++) {
      seen.add(await srText())
      await page.waitForTimeout(120)
    }
    expect([...seen]).toEqual(['Steady state — flows continue'])

    // Pause → Resume is the same steady verdict → no second announcement
    await call(page, 'pause')
    await call(page, 'play')
    await page.waitForTimeout(300)
    expect(await srText()).toBe('Steady state — flows continue') // unchanged text ⇒ no re-announce
    await call(page, 'pause')
  })

  test('the chip never shifts a control or the strip height, and never overlaps a control', async ({
    page,
  }) => {
    await setup(page)
    // the Timeline panel auto-expands on the first run (timeline-series-contract
    // §7), which moves the whole strip up by the panel's height. That is the
    // panel, not the chip — open it first so the before/during rects compare
    // the same layout.
    await ensureTimelineOpen(page)

    const layout = () =>
      page.evaluate(() => {
        const strip = document.querySelector('.pstrip') as HTMLElement
        const rects: Record<string, DOMRect> = {}
        for (const sel of [
          '.pstrip__group',
          '.pstrip__step',
          '.pstrip__field',
          '.pstrip__mc',
          '.pstrip__collapse',
        ]) {
          const el = strip.querySelector(sel) as HTMLElement | null
          if (el) rects[sel] = el.getBoundingClientRect().toJSON()
        }
        return { stripH: strip.getBoundingClientRect().height, rects }
      })

    const before = await layout()
    await advanceToSteady(page)
    await call(page, 'play')
    await expect.poll(() => chipShown(page), { timeout: 4000 }).toBe(true)
    const during = await layout()

    // strip height unchanged, every control in the same place
    expect(during.stripH).toBeCloseTo(before.stripH, 0)
    for (const k of Object.keys(before.rects)) {
      expect(during.rects[k].left, `${k}.left`).toBeCloseTo(before.rects[k].left, 0)
      expect(during.rects[k].top, `${k}.top`).toBeCloseTo(before.rects[k].top, 0)
    }

    // and the chip's box does not intersect any control
    const overlap = await page.evaluate(() => {
      const strip = document.querySelector('.pstrip') as HTMLElement
      const chip = strip.querySelector('.pstrip__steady') as HTMLElement
      if (!chip.classList.contains('is-on')) return 'not-shown'
      const c = chip.getBoundingClientRect()
      const hits: string[] = []
      for (const sel of ['.pstrip__group', '.pstrip__step', '.pstrip__field', '.pstrip__mc', '.pstrip__collapse']) {
        for (const el of strip.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect()
          if (c.left < r.right - 0.5 && c.right > r.left + 0.5 && c.top < r.bottom - 0.5 && c.bottom > r.top + 0.5)
            hits.push(sel)
        }
      }
      return hits.join(',') || 'clear'
    })
    expect(overlap).toBe('clear')
    await call(page, 'pause')
  })

  test('a narrow strip: the chip is hidden rather than overlapping controls', async ({ page }) => {
    await setup(page)
    // 860px keeps the DESKTOP strip (mobile query is max-width 720) but squeezes
    // the MC↔collapse gap so a full-width chip can no longer fit
    await page.setViewportSize({ width: 860, height: 800 })
    await advanceToSteady(page)
    await call(page, 'play')
    await page.waitForTimeout(300)
    const state = await page.evaluate(() => {
      const strip = document.querySelector('.pstrip') as HTMLElement | null
      if (!strip) return { on: false, overlap: 'no-strip' }
      const chip = strip.querySelector('.pstrip__steady') as HTMLElement
      const on = chip.classList.contains('is-on')
      if (!on) return { on, overlap: 'n/a' }
      const c = chip.getBoundingClientRect()
      let overlap = 'clear'
      for (const el of strip.querySelectorAll('.pstrip__group, .pstrip__step, .pstrip__field, .pstrip__mc, .pstrip__collapse')) {
        const r = el.getBoundingClientRect()
        if (c.left < r.right - 0.5 && c.right > r.left + 0.5 && c.top < r.bottom - 0.5 && c.bottom > r.top + 0.5)
          overlap = 'HIT'
      }
      return { on, overlap }
    })
    // either it fit with no overlap, or it correctly hid itself — never overlapping
    expect(state.overlap).not.toBe('HIT')
    await call(page, 'pause')
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  // German has the widest run row of the shipped languages
  // (docs/localization.md §L2.0a)
  for (const [code, text, short] of [
    ['en', 'Steady state — flows continue', 'Steady'],
    ['de', 'Stabil — läuft weiter', 'Stabil'],
  ] as const) {
  test(`the run bar's last fit step: the chip shows its short wording whole; the tooltip and the status region keep the whole one (${code})`, async ({ page }) => {
    await setup(page)
    if (code !== 'en') await setLocale(page, code)
    await advanceToSteady(page)
    await call(page, 'play')
    await expect.poll(() => chipShown(page), { timeout: 4000 }).toBe(true)
    // narrowed until the row reaches its last fit step (the desktop strip
    // holds above the phone query, 720 px)
    const bar = page.locator('.pstrip')
    // (#957: the last step is 5 — 3 is the short wording with the observation
    // view toggle kept, 4 the toggle folded with the whole wording)
    for (let w = 900; w >= 740 && (await bar.getAttribute('data-fit')) !== '5'; w -= 20) {
      await page.setViewportSize({ width: w, height: 800 })
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    }
    await expect(bar).toHaveAttribute('data-fit', '5')
    await expect(chip(page).locator('.pstrip__steady-short')).toBeVisible()
    await expect(chip(page).locator('.pstrip__steady-short')).toHaveText(short)
    await expect(chip(page).locator('.pstrip__steady-full')).toBeHidden()
    expect(await chip(page).evaluate((el) => el.scrollWidth <= el.clientWidth), 'the short wording is not cut').toBe(true)
    await expect(chip(page)).toHaveAttribute('title', text)
    await expect(page.locator('.pstrip [role="status"]')).toHaveText(text)
    await call(page, 'pause')
    await page.setViewportSize({ width: 1280, height: 800 })
  })
  }

  // #625 item 5 — the steady message is adjusted during render (it was an
  // effect). These two read the status region's OBSERVED TEXT STATES in order
  // (a MutationObserver sampling its text), not speech.
  const STEADY_EN = 'Steady state — flows continue'
  const watchStates = (page: Page) =>
    page.evaluate(() => {
      const el = document.querySelector('.pstrip [role="status"]')
      if (!el) throw new Error('no status region')
      const w = window as unknown as { __steadyStates: string[] }
      w.__steadyStates = []
      let last = el.textContent ?? ''
      new MutationObserver(() => {
        const now = el.textContent ?? ''
        if (now === last) return
        last = now
        w.__steadyStates.push(now)
      }).observe(el, { childList: true, characterData: true, subtree: true })
    })
  const states = (page: Page) =>
    page.evaluate(() => [...(window as unknown as { __steadyStates: string[] }).__steadyStates])
  const frames = (page: Page, n: number) =>
    page.evaluate(async (k) => {
      for (let i = 0; i < k; i++) await new Promise((r) => requestAnimationFrame(r))
    }, n)

  test('screen reader: a language switch while steady and running says nothing again', async ({ page }) => {
    await setup(page)
    await advanceToSteady(page)
    await watchStates(page)
    await call(page, 'play')
    await expect.poll(() => states(page), { timeout: 4000 }).toEqual([STEADY_EN])

    await setLocale(page, 'de')
    // the switch is taken: the chip (shown, running and steady) is in German now
    await expect(chip(page).locator('.pstrip__steady-full')).toHaveText('Stabil — läuft weiter')
    expect(await chipShown(page)).toBe(true)
    await frames(page, 30)
    // no new text state: the message said once stays as it was
    expect(await states(page)).toEqual([STEADY_EN])
    await call(page, 'pause')
    await setLocale(page, 'en')
  })

  test('screen reader: reset clears the message, and the next steady state says it once', async ({ page }) => {
    await setup(page)
    await advanceToSteady(page)
    await call(page, 'play')
    await expect
      .poll(() => page.evaluate(() => document.querySelector('.pstrip [role="status"]')?.textContent ?? ''), { timeout: 4000 })
      .toBe(STEADY_EN)
    await watchStates(page)

    await call(page, 'pause')
    await call(page, 'reset')
    expect((await sim(page)).steadyState).toBe(false)
    await expect.poll(() => states(page), { timeout: 2000 }).toEqual([''])

    await call(page, 'play')
    await expect.poll(async () => (await sim(page)).steadyState, { timeout: 15000 }).toBe(true)
    await expect.poll(() => states(page), { timeout: 4000 }).toEqual(['', STEADY_EN])
    await frames(page, 30)
    // said once: the run going on at its steady state adds no state
    expect(await states(page)).toEqual(['', STEADY_EN])
    await call(page, 'pause')
  })

  test('reset / seed change / a simulation-relevant graph edit each clear it', async ({ page }) => {
    await setup(page)

    await advanceToSteady(page)
    await call(page, 'reset')
    expect((await sim(page)).steadyState).toBe(false)

    await advanceToSteady(page)
    await call(page, 'setSeed', 99)
    expect((await sim(page)).steadyState).toBe(false)

    await advanceToSteady(page)
    await page.evaluate(() => {
      const g = (window as any).__loop.graph.getState()
      const e = g.edges.find((x: any) => x.id === 'e_sp')
      g.setEdgeData(e.id, { kind: 'resource', flow: '9' })
    })
    expect((await sim(page)).steadyState).toBe(false)
    expect((await sim(page)).stepIndex).toBe(0)
  })

  test('the label is localised (EN / KO / JA / DE) and moves no digest / undo / autosave', async ({
    page,
  }) => {
    await setup(page)
    const inv = () =>
      page.evaluate(() => {
        const l = (window as any).__loop
        return {
          digest: l.revisionIO.currentTargetDigest(),
          canUndo: l.graph.getState().canUndo,
          canRedo: l.graph.getState().canRedo,
        }
      })
    const before = await inv()

    await advanceToSteady(page)
    await call(page, 'play')
    await expect.poll(() => chipShown(page), { timeout: 4000 }).toBe(true)

    // §L2.0 (2026-10): the shipped languages
    // the chip holds the whole wording and, for the run bar's last fit step,
    // a short one; the tooltip and the status region a screen reader hears
    // keep the whole one at every width. At 1280 (#957, 2026-12-15) the row
    // takes the short wording where that keeps the observation view toggle
    // (fit step 3: Korean, Japanese, Chinese). In English the short wording
    // would be cut beside the toggle, so the toggle folds and the whole one
    // shows (step 4). German (2026-11-14, Lumi: position first): its main
    // button is as wide as "Erneut abspielen" and its step readout keeps the
    // room of "Schritt 10000 · beendet", so that nothing moves when a run
    // ends, and the row takes its last fit step, where the chip reads "Stabil"
    for (const [code, text, short, whole] of [
      ['en', 'Steady state — flows continue', 'Steady', true],
      ['ko', '정상 상태 — 흐름은 계속됨', '정상 상태', false],
      ['ja', '定常状態 — フローは継続', '定常', false],
      ['de', 'Stabil — läuft weiter', 'Stabil', false],
      ['zh-Hans', '稳态——流动仍在继续', '稳态', false],
      ['zh-Hant', '穩態——流動仍在繼續', '穩態', false],
    ] as const) {
      await setLocale(page, code)
      const shown = chip(page).locator(whole ? '.pstrip__steady-full' : '.pstrip__steady-short')
      const other = chip(page).locator(whole ? '.pstrip__steady-short' : '.pstrip__steady-full')
      await expect(chip(page).locator('.pstrip__steady-full')).toHaveText(text)
      await expect(chip(page).locator('.pstrip__steady-short')).toHaveText(short)
      await expect(shown, `${code}: the ${whole ? 'whole' : 'short'} wording shows at 1280`).toBeVisible()
      await expect(other).toBeHidden()
      expect(await chip(page).evaluate((el) => el.scrollWidth <= el.clientWidth), `${code}: the wording shown is not cut`).toBe(true)
      // the whole state, whichever wording shows, on the tooltip (what a
      // screen reader hears is said once, when the state is reached: the test
      // after this one)
      await expect(chip(page)).toHaveAttribute('title', text)
    }
    await setLocale(page, 'en')
    await call(page, 'pause')

    expect(await inv()).toEqual(before) // steady-state detection touched nothing persistent
  })

  // 2026-11-14 (Lumi: position first) — German at 1280 px, the default window:
  // the row keeps the room that stops the end of a run from moving its
  // controls, and shows the state's short wording for it. The state itself is
  // not shortened for anyone: the tooltip has the whole wording, and a screen
  // reader hears the whole wording when the state is reached.
  test('German at 1280: the chip shows "Stabil" whole; the tooltip and what a screen reader hears keep "Stabil — läuft weiter"', async ({ page }) => {
    await setup(page)
    await setLocale(page, 'de')
    await advanceToSteady(page)
    await call(page, 'play')
    await expect.poll(() => chipShown(page), { timeout: 4000 }).toBe(true)
    // (#957: the last step is 5, the observation view toggle folded too)
    await expect(page.locator('.pstrip')).toHaveAttribute('data-fit', '5')
    await expect(chip(page).locator('.pstrip__steady-short')).toBeVisible()
    await expect(chip(page).locator('.pstrip__steady-short')).toHaveText('Stabil')
    await expect(chip(page).locator('.pstrip__steady-full')).toBeHidden()
    expect(await chip(page).evaluate((el) => el.scrollWidth <= el.clientWidth), 'the short wording is not cut').toBe(true)
    await expect(chip(page)).toHaveAttribute('title', 'Stabil — läuft weiter')
    await expect(page.locator('.pstrip [role="status"]')).toHaveText('Stabil — läuft weiter')
    // the chip itself is not what is read out: the status region is
    await expect(chip(page)).toHaveAttribute('aria-hidden', 'true')
    await call(page, 'pause')
    await setLocale(page, 'en')
  })
})
