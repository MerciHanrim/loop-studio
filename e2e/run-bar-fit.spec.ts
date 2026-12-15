import type { Page } from '@playwright/test'
import { expect, importGraph, test } from './support/loop'

// Issue #303 — the playback bar keeps to its space.
//
// MEASURED on main 3ce52f4 before the change. Mobile: the canvas reserved a
// constant 52 px for the fixed run bar while the bar wrapped to two rows (101
// px) at 320 and 340 px in every language, at 360 px in eleven, and at 390 px
// in six (es-419, pt-BR, es-ES, pt-PT, ru, tr); one row was 53 px. 49 px of
// canvas and the whole attribution line sat under the bar, and the sheets were
// anchored 49 px too low. Desktop: the collapsed timeline kept a constant 40 px
// while its playback strip wrapped to 65 px (94 px in German and Russian at
// 721 px), so the wrapped controls lay 25 to 54 px below the window.
//
// The contract: whatever the bar's height is, the space the layout gives it
// is the same number. Nothing of the canvas is under the bar, and every control
// in the bar is inside the window. The checks here read the real boxes, in the
// shipped languages and in right-to-left.
//
// §L2.0: the eighteen-language version is kept in
// archive/i18n/e2e/run-bar-fit.spec.ts. Right to left is the shipped Arabic
// (`ar`), restored 2026-10-29 under the rule that the LAYOUT stays ltr for every
// locale and only the TEXT reads rtl (docs/localization.md §L2.0a): its bar has
// the English order and the Arabic labels' widths. (It was the RTL pseudo-locale
// `ar-XB`, English copy, while Arabic was archived; `ar-XB` is now only for the
// direction switch itself, rtl-locale-direction.spec.ts.)

const LOCALE_KEY = 'loop-studio/ui-locale/1'
// the shipped languages, and right-to-left
const LOCALES = ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant', 'ar']
const ALL = ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant']
const PHONES = [
  [320, 568],
  [320, 640],
  [340, 640],
  [360, 640],
  [375, 667],
  [390, 844],
] as const
const WINDOWS = [
  [721, 800],
  [800, 600],
  [800, 800],
  [900, 800],
  [950, 800],
  [1000, 800],
] as const

async function boot(page: Page, width: number, height: number, locale: string) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(
    ({ key, locale }) => {
      try {
        localStorage.setItem(key, locale)
      } catch {
        /* ignore */
      }
    },
    { key: LOCALE_KEY, locale },
  )
  await page.goto('/')
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  await page.waitForFunction((l) => document.documentElement.lang === l, locale)
}

/** the mobile bar against everything that must keep clear of it */
const mobileFit = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.pstrip--mobile') as HTMLElement
    const b = bar.getBoundingClientRect()
    const canvas = document.querySelector('.canvas-col .canvas') as HTMLElement
    const c = canvas.getBoundingClientRect()
    const reserved = parseFloat(getComputedStyle(canvas).paddingBottom)
    const attribution = document.querySelector('.react-flow__attribution')?.getBoundingClientRect() ?? null
    const controls = document.querySelector('.react-flow__controls')?.getBoundingClientRect() ?? null
    const buttons = [...bar.querySelectorAll('button')].map((el) => {
      const r = el.getBoundingClientRect()
      return {
        name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24),
        height: Math.round(r.height),
        inside: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5,
      }
    })
    const round = (v: number) => Math.round(v * 10) / 10
    return {
      barHeight: round(b.height),
      barAtBottom: Math.abs(b.bottom - innerHeight) < 0.5,
      reserved: round(reserved),
      // the canvas's own content box ends where the bar begins
      contentBottom: round(c.bottom - reserved),
      barTop: round(b.top),
      attributionBottom: attribution ? round(attribution.bottom) : null,
      controlsBottom: controls ? round(controls.bottom) : null,
      buttons,
      sideways: document.documentElement.scrollWidth > innerWidth,
      variable: getComputedStyle(document.documentElement).getPropertyValue('--mob-runbar-real').trim(),
    }
  })

/** the desktop strip against the window and its collapsed timeline */
const desktopFit = (page: Page) =>
  page.evaluate(() => {
    const strip = document.querySelector('.pstrip') as HTMLElement
    const s = strip.getBoundingClientRect()
    const timeline = document.querySelector('.timeline') as HTMLElement
    const t = timeline.getBoundingClientRect()
    const controls = [...strip.querySelectorAll<HTMLElement>('button, input')].map((el) => {
      const r = el.getBoundingClientRect()
      return {
        name: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || (el as HTMLInputElement).type || '').trim().slice(0, 24),
        pastBottom: Math.max(0, Math.round(r.bottom - innerHeight)),
        pastRight: Math.max(0, Math.round(r.right - innerWidth)),
      }
    })
    return {
      stripHeight: Math.round(s.height),
      stripBottomPastWindow: Math.round(s.bottom - innerHeight),
      collapsed: timeline.classList.contains('is-collapsed'),
      timelineHeight: Math.round(t.height),
      cutOff: controls.filter((c) => c.pastBottom > 0 || c.pastRight > 0),
      controls: controls.length,
    }
  })

function expectMobileFit(f: Awaited<ReturnType<typeof mobileFit>>) {
  expect(f.barAtBottom, 'the bar is at the bottom of the viewport').toBe(true)
  // one height, measured, read by the layout
  expect(f.variable, 'the bar wrote its measured height').toMatch(/^\d+px$/)
  expect(Math.abs(f.reserved - f.barHeight), `reserved ${f.reserved} vs bar ${f.barHeight}`).toBeLessThanOrEqual(1)
  expect(f.contentBottom, 'no canvas content under the bar').toBeLessThanOrEqual(f.barTop + 0.5)
  expect(f.attributionBottom, 'the attribution line is above the bar').not.toBeNull()
  expect(f.attributionBottom!).toBeLessThanOrEqual(f.barTop + 0.5)
  if (f.controlsBottom != null) expect(f.controlsBottom, 'the zoom controls are above the bar').toBeLessThanOrEqual(f.barTop + 0.5)
  expect(f.buttons.length).toBeGreaterThanOrEqual(5)
  for (const b of f.buttons) {
    expect(b.inside, `${b.name} is inside the viewport`).toBe(true)
    expect(b.height, `${b.name} keeps its touch height`).toBeGreaterThanOrEqual(40)
  }
  expect(f.sideways).toBe(false)
}

test.describe('the run bar on a phone keeps to its space', () => {
  for (const [width, height] of PHONES) {
    for (const locale of LOCALES) {
      test(`${width}x${height} ${locale}: the canvas, the attribution line and the zoom controls are above the bar`, async ({ page }) => {
        await boot(page, width, height, locale)
        const f = await mobileFit(page)
        expectMobileFit(f)
      })
    }
  }

  test('320px, every shipped language: the measured height is the reserved height', async ({ page }) => {
    for (const locale of ALL) {
      await boot(page, 320, 640, locale)
      const f = await mobileFit(page)
      expectMobileFit(f)
      // at this width the bar is two rows in every language: the case that was wrong
      expect(f.barHeight, `${locale}: two rows`).toBeGreaterThan(90)
    }
  })

  test('390px right to left (ar): the bar keeps the English control order and stays inside the viewport', async ({ page }) => {
    // the bar's controls in VISUAL order (left to right), by a key that does not
    // depend on the language: the class list
    const order = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.pstrip--mobile button')]
          .filter((el) => el.getClientRects().length > 0)
          .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left || a.getBoundingClientRect().top - b.getBoundingClientRect().top)
          .map((el) => el.className),
      )
    await boot(page, 390, 844, 'en')
    const english = await order()
    await boot(page, 390, 844, 'ar')
    // the text reads rtl, the layout does not mirror
    await expect(page.locator('html')).toHaveAttribute('data-text-dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
    expectMobileFit(await mobileFit(page))
    expect(english.length).toBeGreaterThanOrEqual(5)
    expect(await order(), 'the Arabic bar has the English order').toEqual(english)
  })

  test('the sheets and the Timeline sheet sit on the measured bar, not on the constant', async ({ page }) => {
    await boot(page, 320, 640, 'ko')
    const f = await mobileFit(page)
    expect(f.barHeight).toBeGreaterThan(90)
    // the More sheet: its scrim keeps the panel above the bar
    await page.locator('.mob-more').click()
    const sheet = page.locator('.sheet')
    await expect(sheet).toBeVisible()
    const s = await sheet.evaluate((el) => el.getBoundingClientRect().bottom)
    expect(s, 'the More sheet ends where the bar begins').toBeLessThanOrEqual(f.barTop + 0.5)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    // the Timeline sheet is anchored on the bar
    await page.locator('.pstrip--mobile .pstrip__tl').click()
    const tl = page.locator('.timeline--sheet')
    await expect(tl).toBeVisible()
    const tb = await tl.evaluate((el) => el.getBoundingClientRect().bottom)
    expect(Math.abs(tb - f.barTop), 'the Timeline sheet sits on the bar').toBeLessThanOrEqual(1)
  })

  test('a bar that gains a row for a run refusal is still the reserved height', async ({ page }) => {
    await boot(page, 390, 844, 'en')
    const before = await mobileFit(page)
    // a graph the engine refuses to initialise: a Pool with a negative initial
    // value, the way e2e/mobile.spec.ts makes one
    const bad = await page.evaluate(() => {
      const g = (window as unknown as { __loop: { graph: { getState: () => { exportJSON: () => string } } } }).__loop.graph.getState()
      const doc = JSON.parse(g.exportJSON()) as { nodes: { data: { kind: string; initial?: number } }[] }
      const pool = doc.nodes.find((n) => n.data.kind === 'pool')
      if (!pool) throw new Error('the sample has no pool')
      pool.data.initial = -5
      return JSON.stringify(doc)
    })
    await importGraph(page, bad)
    await expect(page.locator('.pstrip__initerr--mobile')).toBeVisible()
    const after = await mobileFit(page)
    expect(after.barHeight).toBeGreaterThan(before.barHeight)
    expectMobileFit(after)
  })
})

test.describe('the playback strip in a narrow desktop window stays inside the window', () => {
  for (const [width, height] of WINDOWS) {
    for (const locale of ['en', 'ko', 'ar-XB']) {
      // 2026-10-20 (Lumi): the analysis area opens expanded (§7), and the
      // desktop strip is ONE row at every width — short of room it folds the
      // Monte-Carlo button and then Speed / Seed into Run settings
      test(`${width}x${height} ${locale}: expanded and folded, one row, no control past the window`, async ({ page }) => {
        await boot(page, width, height, locale)
        const expanded = await desktopFit(page)
        expect(expanded.collapsed).toBe(false)
        expect(expanded.controls).toBeGreaterThanOrEqual(7)
        expect(expanded.stripHeight, 'expanded: one row').toBe(40)
        expect(expanded.cutOff, 'expanded: controls past the window').toEqual([])
        expect(expanded.timelineHeight).toBeGreaterThan(expanded.stripHeight)
        await page.locator('.pstrip__collapse').click()
        const folded = await desktopFit(page)
        expect(folded.collapsed).toBe(true)
        expect(folded.cutOff, 'folded: controls past the window').toEqual([])
        expect(folded.stripBottomPastWindow).toBeLessThanOrEqual(0)
        // the folded timeline is exactly its strip, one row
        expect(folded.timelineHeight).toBe(folded.stripHeight)
        expect(folded.stripHeight).toBe(40)
      })
    }
  }

  test('1280x800: the strip is one row of 40px, as before; a run that ended keeps it one row', async ({ page }) => {
    await boot(page, 1280, 800, 'en')
    const f = await desktopFit(page)
    expect(f.stripHeight).toBe(40)
    expect(f.cutOff).toEqual([])
    // the ended note and Replay are wider than Play and the step readout
    await page.evaluate(() => {
      const s = (window as unknown as { __loop: { sim: { getState: () => { advance: () => void }; setState: (p: object) => void } } }).__loop.sim
      for (let i = 0; i < 12; i++) s.getState().advance()
      s.setState({ status: 'ended' })
    })
    await expect(page.locator('.pstrip .pb-btn--primary')).toContainText('Replay')
    const ended = await desktopFit(page)
    expect(ended.stripHeight, 'ended: still one row').toBe(40)
    expect(ended.cutOff).toEqual([])
  })

  test('folded into Run settings, Speed and Seed are the same two controls, reached from the row and closed with Escape', async ({ page }) => {
    await boot(page, 1280, 800, 'en')
    // a strip short enough to fold them: the canvas column pinned narrow
    await page.addStyleTag({ content: '.canvas-col { max-width: 360px !important; }' })
    const strip = page.locator('.pstrip')
    // fit step 2 to 5: all fold Speed and Seed into Run settings (3 also gives
    // the steady-state text its short wording, #957; 4 folds the observation
    // view toggle instead, #538; 5 does both). 360 px sits near the boundaries
    // between them: on a CI runner it measured one step more than this machine
    // (PR #361, 2026-10-23), so the step itself is not what this test pins
    await expect.poll(() => strip.getAttribute('data-fit')).toMatch(/^[2-5]$/)
    await expect(strip.locator('.pstrip__mc-btn')).toBeHidden()
    const btn = strip.getByRole('button', { name: 'Run settings' })
    await expect(btn).toBeVisible()
    // folded: neither input is shown in the row
    await expect(strip.locator('input[type="range"]')).toBeHidden()
    await expect(strip.locator('input[type="number"]')).toBeHidden()
    await btn.click()
    await expect(btn).toHaveAttribute('aria-expanded', 'true')
    const pop = page.locator(`[id="${await btn.getAttribute('aria-controls')}"]`)
    await expect(pop.locator('input[type="range"]')).toBeVisible()
    await expect(pop.locator('input[type="number"]')).toBeVisible()
    // the same store: the seed set here is the run's seed, the speed the run's speed
    type Sim = { __loop: { sim: { getState: () => { seed: number; speedMs: number } } } }
    await pop.locator('input[type="number"]').fill('7')
    await pop.locator('input[type="number"]').press('Enter') // #422 — a seed is set on Enter or blur
    expect(await page.evaluate(() => (window as unknown as Sim).__loop.sim.getState().seed)).toBe(7)
    const speed0 = await page.evaluate(() => (window as unknown as Sim).__loop.sim.getState().speedMs)
    const range = pop.locator('input[type="range"]')
    await range.fill(String(Number(await range.getAttribute('max')) === Number(await range.inputValue()) ? await range.getAttribute('min') : await range.getAttribute('max')))
    await expect.poll(() => page.evaluate(() => (window as unknown as Sim).__loop.sim.getState().speedMs), { message: 'the speed set here is the run’s speed' }).not.toBe(speed0)
    await page.keyboard.press('Escape')
    await expect(btn).toHaveAttribute('aria-expanded', 'false')
    await expect(btn).toBeFocused()
    // Monte Carlo has its way in: Run ▸ Monte Carlo…
    await page.locator('[data-menu="run"] > .wb-mb').click()
    await expect(page.locator('[data-menu="run"] [role="menuitem"]', { hasText: 'Monte Carlo' })).toBeEnabled()
  })
})

// 2026-11-13 defect — at the end of a run the Replay label was cut and the
// controls after the step readout moved. The main button had ONE width for
// every language (104 px, measured for Korean): "Opnieuw afspelen" (nl),
// "Erneut abspielen" (de), "Yeniden oynat" (tr) and "إعادة التشغيل" (ar) ran
// past it. The readout had ONE least width (120 px, measured for English and
// Korean): in eight languages the ended text was wider, so the end of a run
// pushed the state room and every control after it along (vi 18 px at step 19,
// more with each digit).
//
// The contract, in every shipped language and at every width: the label shown
// is inside the button, clear of the icon; the button is the same width for
// Play, Pause and Replay; the readout is inside its room; the state's text is
// not cut; nothing passes the row's end. And the readout keeps the room of its
// ended text, so that from the first step to an ended run of two, three or
// four digits nothing in the row moves. Position comes first (Lumi,
// 2026-11-14): the row takes all its fit steps with that room kept, the
// state's short wording included. Only in the narrowest docked column (a 900 px
// window, 556 px of row), where even the short wording has no room beside it,
// does the readout give room up; there the end of a run may move what follows,
// as before. Read on the real boxes, at five window widths.
test.describe('the run row holds its widest label and readout: nothing is cut, nothing moves when a run ends', () => {
  const SHIPPED = ['en', 'ko', 'de', 'fr', 'ru', 'es-419', 'es-ES', 'it', 'ja', 'nl', 'pt-BR', 'pt-PT', 'th', 'tr', 'vi', 'zh-Hans', 'zh-Hant', 'ar']
  type Sim = { __loop: { sim: { getState: () => { stepIndex: number; status: string; advance: () => void; reset: () => void; play: () => void; pause: () => void } } } }
  // a run that ends by itself one step after the Pool holds `endAt`
  const endsAt = (endAt: number) =>
    JSON.stringify({
      schema: 'loop-studio/graph',
      version: 1,
      nodes: [
        { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
        { id: 'pool', type: 'pool', position: { x: 240, y: 0 }, data: { kind: 'pool', label: 'Pool', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'end', type: 'end', position: { x: 480, y: 0 }, data: { kind: 'end', label: 'End', activation: 'automatic' } },
      ],
      edges: [
        { id: 'f', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
        { id: 'r', type: 'loop', source: 'pool', target: 'end', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
        { id: 'c', type: 'loop', source: 'pool', target: 'end', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'activator', expr: `>= ${endAt}` } },
      ],
    })
  const load = async (page: Page, endAt: number) => {
    await importGraph(page, endsAt(endAt))
    await expect(page.locator('.react-flow__node')).toHaveCount(3)
    await page.evaluate(() => (window as unknown as Sim).__loop.sim.getState().reset())
  }
  const runToEnd = async (page: Page) => {
    const end = await page.evaluate(() => {
      const s = (window as unknown as Sim).__loop.sim
      for (let i = 0; i < 5000 && s.getState().status !== 'ended'; i++) s.getState().advance()
      return { step: s.getState().stepIndex, status: s.getState().status }
    })
    expect(end.status, 'the run ends by itself').toBe('ended')
    return end.step
  }
  /** the row as drawn: the button, its label and icon, the readout, and where every part of the row starts */
  const row = (page: Page) =>
    page.evaluate(() => {
      const r1 = (n: number) => Math.round(n * 10) / 10
      const strip = document.querySelector('.pstrip:not(.pstrip--mobile)') as HTMLElement
      const btn = strip.querySelector('.pb-btn--primary') as HTMLElement
      const step = strip.querySelector('.pstrip__step') as HTMLElement
      const textBox = (el: Element) => {
        const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
        const range = document.createRange()
        range.selectNodeContents(node)
        return range.getBoundingClientRect()
      }
      const label = textBox(btn)
      const icon = btn.querySelector('svg')!.getBoundingClientRect()
      const b = btn.getBoundingClientRect()
      const cs = getComputedStyle(btn)
      // the room for the button's content: inside its edges and its paddings
      const left = b.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)
      const right = b.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)
      const readout = textBox(step)
      const slot = step.getBoundingClientRect()
      const box = strip.getBoundingClientRect()
      const parts = [...strip.children].filter((el) => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).position !== 'absolute' && el.getBoundingClientRect().width > 0)
      return {
        label: btn.textContent,
        readout: step.textContent,
        button: r1(b.width),
        labelInside: label.left >= left - 0.5 && label.right <= right + 0.5,
        iconInside: icon.left >= left - 0.5 && icon.right <= right + 0.5,
        labelClearOfIcon: label.right <= icon.left + 0.5 || label.left >= icon.right - 0.5,
        readoutInside: readout.left >= slot.left - 0.5 && readout.right <= slot.right + 0.5,
        // where each part of the row starts and ends: the transport, the readout, the state room, what follows
        parts: parts.map((el) => `${r1(el.getBoundingClientRect().left)}–${r1(el.getBoundingClientRect().right)}`).join(' '),
        pastTheRow: parts.filter((el) => el.getBoundingClientRect().left < box.left - 0.5 || el.getBoundingClientRect().right > box.right + 0.5).length,
        height: Math.round(box.height),
        // the state's chip (its room is kept whether it shows or not): is its text cut?
        stateCut: (() => {
          const chip = strip.querySelector('.pstrip__steady') as HTMLElement
          return chip.scrollWidth > chip.clientWidth
        })(),
        // the room the readout keeps for its ended text: 'kept', or given up short of room
        // ('gives': its box shrinks toward its own text by what the row lacks; 'alone': an
        // ended run's empty state room has given its place too)
        room: strip.dataset.readout ?? 'kept',
      }
    })
  const whole = { labelInside: true, iconInside: true, labelClearOfIcon: true, readoutInside: true, pastTheRow: 0, height: 40, stateCut: false }
  const pick = (r: Awaited<ReturnType<typeof row>>) => ({ labelInside: r.labelInside, iconInside: r.iconInside, labelClearOfIcon: r.labelClearOfIcon, readoutInside: r.readoutInside, pastTheRow: r.pastTheRow, height: r.height, stateCut: r.stateCut })
  // an ended run shows neither the steady state nor a phase (PlayBar: both need a run under
  // way), so the state room is empty then and its width is not a cut
  const pickEnded = (r: Awaited<ReturnType<typeof row>>) => ({ ...pick(r), stateCut: false })

  for (const locale of SHIPPED) {
    test(`${locale}: Play, Pause and Replay at 1600, 1280, 1000, 900 and 760 px, and ended runs of two to four digits`, async ({ page }) => {
      test.setTimeout(120_000)
      await boot(page, 1280, 800, locale)
      const button = page.locator('.pstrip:not(.pstrip--mobile) .pb-btn--primary')
      // 1600 px: a row with room (984 px). 1280 and 1000 px: the row of the
      // default panels (664 and 656 px). 900 px: the narrowest window that
      // docks the properties panel, the row's least (556 px). 760 px: no panel
      // docked
      for (const width of [1600, 1280, 1000, 900, 760]) {
        await page.setViewportSize({ width, height: 800 })
        await load(page, 120)
        await expect.poll(async () => (await row(page)).readout, { message: 'the row shows step 0' }).toMatch(/0/)
        const idle = await row(page)
        expect(pick(idle), `${width}: Play`).toEqual(whole)
        // heard as seen: the two labels not shown are no part of the name
        await expect(button).toHaveAccessibleName(idle.label!)

        await page.evaluate(() => (window as unknown as Sim).__loop.sim.getState().play())
        await expect(button).toHaveClass(/is-running/)
        const running = await row(page)
        await page.evaluate(() => {
          const s = (window as unknown as Sim).__loop.sim.getState()
          s.pause()
          s.reset()
        })
        expect(pick(running), `${width}: Pause`).toEqual(whole)
        expect(running.label, 'another label than Play').not.toBe(idle.label)
        expect(running.button, `${width}: the button is as wide for Pause as for Play`).toBe(idle.button)

        const last = await runToEnd(page)
        expect(last, 'a three-digit step').toBe(121)
        await expect.poll(async () => (await row(page)).readout, { message: 'the readout says the run ended' }).toContain('121')
        const ended = await row(page)
        expect(pickEnded(ended), `${width}: Replay at step 121`).toEqual(whole)
        expect(ended.label, 'a third label').not.toBe(running.label)
        expect(ended.button, `${width}: the button is as wide for Replay`).toBe(idle.button)
        await expect(button).toHaveAccessibleName(ended.label!)
        // the readout keeps its room and nothing moves, at every width but
        // the narrowest column's; there, where even the state's short wording
        // has no room beside it, the readout gives room up and the end of the
        // run may move what follows, as it did before
        const kept = idle.room === 'kept' && running.room === 'kept' && ended.room === 'kept'
        if (width !== 900) expect([idle.room, running.room, ended.room], `${width}: the readout keeps its room to the end`).toEqual(['kept', 'kept', 'kept'])
        if (kept) {
          expect(ended.parts, `${width}: nothing in the row moved from step 0 to the ended run`).toBe(idle.parts)
          expect(running.parts, `${width}: nor while it ran`).toBe(idle.parts)
        }

        // two and four digits, in the default window and in the narrowest column
        if (width !== 1280 && width !== 900) continue
        for (const [endAt, step] of [[12, 13], [1200, 1201]] as const) {
          await load(page, endAt)
          expect(await runToEnd(page)).toBe(step)
          await expect.poll(async () => (await row(page)).readout).toContain(String(step))
          const other = await row(page)
          expect(pickEnded(other), `${width}: ended at step ${step}`).toEqual(whole)
          // the same places as the three-digit run
          if (width === 1280) expect(other.parts, `ended at step ${step}: the same places as at step 121`).toBe(ended.parts)
        }
      }
    })
  }

  // forced colours give the main button a 2 px edge in place of its fill: the
  // two longest labels and the right-to-left one still fit
  for (const locale of ['nl', 'de', 'ar']) {
    test(`${locale}, forced colours: the Replay label is inside the button`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' })
      await boot(page, 1600, 800, locale) // a row with room: the readout keeps its room
      await load(page, 12)
      const idle = await row(page)
      await runToEnd(page)
      await expect.poll(async () => (await row(page)).readout).toContain('13')
      const ended = await row(page)
      expect(pickEnded(ended)).toEqual(whole)
      expect(ended.button).toBe(idle.button)
      expect(ended.parts).toBe(idle.parts)
    })
  }
})
