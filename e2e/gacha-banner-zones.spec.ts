import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, routesSettled, test } from './support/loop'
import { openFileSubmenu, openTemplateRow } from './support/workbenchMenus'

// docs/gacha-banner-zones.md (GZ) — the 3-zone gacha banner comparison
// Template, exercised through the app. The engine-level acceptance (GZ8) is
// already exhaustively proven by src/engine/gacha-banner-zones.test.ts
// against the SAME graph builder this Template's canonical JSON is generated
// from (scripts/gen-gacha-banner-zones-example.ts) — this spec is a smoke
// test that the bundled Template actually opens, runs, and localizes
// correctly through the real UI, not a re-proof of GZ8's properties.
//
// GZ3.5 round 4: exactly ONE global `End`, gated by all three zones having
// actually produced `pulls_per_zone` results. Pulls occupy steps
// `2..pulls_per_zone+1`; the End's own AND-gate reads the PREVIOUS step's
// committed state, so it can only fire at `pulls_per_zone + 2` — one step
// after the last real pull, never earlier.

const DOC = JSON.parse(
  readFileSync(new URL('../examples/gacha-banner-zones.json', import.meta.url), 'utf8'),
) as {
  nodes: { id: string }[]
  edges: { id: string }[]
  recommendedRunConfig: {
    baseSeed: number
    runs: number
    steps: number
    tracked: string[]
    timelineSeries: string[]
    canvasLocked: boolean
  }
}

const EN_NAME = '3-zone gacha banner comparison'
const KO_NAME = '3존 가챠 배너 비교'
const JA_NAME = '3ゾーン ガチャバナー比較'
const DE_NAME = 'Gacha-Banner-Vergleich mit 3 Zonen'
// `canvas.edgeLabel.refMissing` (src/i18n/locales/{en,ko}/canvas.ts) —
// duplicated here deliberately: this pins the ACTUAL shown text, so a
// wording edit to the key must also update this constant, not silently
// pass because the test only checked "is not raw @...".
const ERROR_LABEL: Record<'en' | 'ko' | 'ja' | 'de' | 'zh-Hans' | 'zh-Hant', string> = {
  en: 'Parameter reference error',
  ko: '파라미터 참조 오류',
  ja: 'パラメーター参照エラー',
  de: 'Fehler bei der Parameterreferenz',
  'zh-Hans': '参数引用错误',
  'zh-Hant': '參數引用錯誤',
}
const END_STEP = DOC.recommendedRunConfig.steps // pulls_per_zone + 2, GZ3.5 round 4
const PULL_HORIZON = END_STEP - 1 // pulls_per_zone + 1 — the last step any pull occurs

type Loop = Record<string, { getState: () => any }>

const graphCounts = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as { __loop: Loop }).__loop.graph.getState()
    return { nodes: g.nodes.length, edges: g.edges.length, nodeIds: g.nodes.map((n: any) => n.id).sort() }
  })

const mcConfig = (page: Page) =>
  page.evaluate(() => ({ ...(window as unknown as { __loop: Loop }).__loop.mc.getState().config }))

async function setLocale(page: Page, code: string) {
  await page.evaluate((c) => (window as unknown as { __loop: Loop }).__loop.i18n.getState().setLocale(c), code)
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(code)
}

async function pickDesktopTemplate(page: Page, name: string) {
  // File ▸ Templates (docs/workbench.md §WB2)
  await (await openTemplateRow(page, name)).click()
  // issue #344 §ER14.5 — its routes are drawn once their first sliced
  // generation commits
  await page.waitForFunction(() => (window as unknown as { __loop: any }).__loop.graph.getState().nodes.length > 0)
  await routesSettled(page)
}

/** Step the live sim exactly `n` times (a fixed count, not "until ended" —
 *  lets a caller probe the exact step BEFORE the global End fires as easily
 *  as the step it fires on, GZ3.5 round 4) and return the terminal values.
 *  Caller must emulate reduced motion first so each `stepOnce()` settles
 *  synchronously (§PB9) — otherwise most of a tight-loop `n` calls are
 *  dropped mid-transition. */
const runExactSteps = (page: Page, seed: number, n: number) =>
  page.evaluate(
    ({ seed, n }) => {
      const sget = () => (window as unknown as { __loop: Loop }).__loop.sim.getState()
      sget().setSeed(seed)
      sget().reset()
      for (let i = 0; i < n; i++) sget().stepOnce()
      const st = sget()
      return { values: st.values as Record<string, number>, status: st.status, stepIndex: st.stepIndex }
    },
    { seed, n },
  )

test.describe('3-zone gacha banner comparison Template', () => {
  test('desktop: Templates ▾ loads the canonical graph + its recommended MC config, locked', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)

    const g = await graphCounts(page)
    expect(g.nodes).toBe(DOC.nodes.length)
    expect(g.edges).toBe(DOC.edges.length)
    expect(g.nodeIds).toEqual([...DOC.nodes.map((n) => n.id)].sort())

    const cfg = await mcConfig(page)
    expect({ baseSeed: cfg.baseSeed, runs: cfg.runs, steps: cfg.steps }).toEqual({
      baseSeed: DOC.recommendedRunConfig.baseSeed,
      runs: DOC.recommendedRunConfig.runs,
      steps: DOC.recommendedRunConfig.steps,
    })
    expect([...cfg.tracked].sort()).toEqual([...DOC.recommendedRunConfig.tracked].sort())

    const isLocked = await page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.ui.getState().canvasLocked)
    expect(isLocked).toBe(true)
    expect(DOC.recommendedRunConfig.canvasLocked).toBe(true)
    await expect(page.locator('.canvas.canvas--locked')).toBeVisible()
  })

  test('menu order: Coffee among the Templates; in the Games group, this comparison first, then Early MMO (2026-12-16: the games menu down to three; the group, #545)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    // File ▸ Templates (docs/workbench.md §WB2): the template rows only
    const sub = await openFileSubmenu(page, 'templates')
    const top = await sub.locator('[data-template] .menu__name').allInnerTexts()
    expect(top.some((n) => n.includes('Coffee roastery'))).toBe(true)
    // #545 — the game examples are in the Games group, the last row of the Templates
    await sub.locator('[data-template-group="games"]').click()
    const names = await sub.locator('[data-template] .menu__name').allInnerTexts()
    const mmoIdx = names.findIndex((n) => n.includes('Early MMO progression'))
    const gachaIdx = names.findIndex((n) => n === EN_NAME)
    // 2026-12-16 (Lumi): the games are this comparison, Early MMO, then the
    // Pickup gacha; until then Early MMO came first and this comparison last
    expect(gachaIdx).toBe(0)
    expect(mmoIdx).toBe(1)
  })

  test('runs exactly pulls_per_zone + 1 pull-steps, not yet ended: conserves per zone', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await page.emulateMedia({ reducedMotion: 'reduce' }) // each Step settles synchronously

    const r = await runExactSteps(page, 1, PULL_HORIZON)
    // the End's AND-gate reads the PREVIOUS step's committed pulls_made, so
    // it cannot yet observe this step's own completion (GZ3.5 round 4).
    expect(r.status).not.toBe('ended')
    expect(r.stepIndex).toBe(PULL_HORIZON)

    for (const zone of ['free', 'standard', 'pickup']) {
      const ssr = r.values[`ssr_count_${zone}`] ?? 0
      const sr = r.values[`sr_count_${zone}`] ?? 0
      const rr = r.values[`r_count_${zone}`] ?? 0
      expect(ssr + sr + rr).toBe(r.values[`pulls_made_${zone}`])
      expect(r.values[`ticket_${zone}`]).toBe(0)
    }
    expect((r.values.pickup_count_pickup ?? 0) + (r.values.standard_count_pickup ?? 0)).toBe(
      r.values.ssr_count_pickup,
    )
  })

  test('ended becomes true at exactly pulls_per_zone + 2; Play auto-stops there; no further step changes anything', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await page.emulateMedia({ reducedMotion: 'reduce' })

    const r = await runExactSteps(page, 1, END_STEP)
    expect(r.status).toBe('ended')
    expect(r.stepIndex).toBe(END_STEP)
    const pullsPerZone = END_STEP - 2 // GZ3.5 round 4: End's horizon is pulls_per_zone + 2
    for (const zone of ['free', 'standard', 'pickup']) {
      // the End firing moves no zone resource — pulls_made is UNCHANGED from
      // the pull horizon (pulls_per_zone + 1), still exactly pulls_per_zone.
      expect(r.values[`pulls_made_${zone}`]).toBe(pullsPerZone)
    }

    // stepping further (manually) changes nothing — the store's own
    // beginTransition() short-circuits once status is 'ended'.
    const after = await page.evaluate(() => {
      const s = (window as unknown as { __loop: Loop }).__loop.sim.getState()
      s.stepOnce()
      s.stepOnce()
      return { values: s.values as Record<string, number>, status: s.status, stepIndex: s.stepIndex }
    })
    expect(after.status).toBe('ended')
    expect(after.stepIndex).toBe(END_STEP) // stepOnce() was a no-op past ended
    expect(after.values).toEqual(r.values)

    // Play auto-stops at the same point, through the real Play control — not
    // just the direct stepOnce() calls above. Play takes over a few steps
    // before the End: the run to there is the same engine step either way
    // (stepOnce above, and the Monte-Carlo test below, prove every run ends at
    // exactly END_STEP and never earlier), and what Play adds is its OWN
    // stopping. Playing all 202 steps from the start proves nothing more and is
    // bound by drawing: two painted frames a step, 404 frames, 11–13 s locally
    // and over 20 s on a CI runner (measured 2026-10-12, it always ended at
    // 202). The beat is cranked WAY up (below the UI slider's 120 ms floor,
    // purely for test speed — reduced motion alone doesn't change how often
    // Play triggers the next beat).
    const PLAY_FROM = END_STEP - 3 // the last pulls, then the End
    await page.evaluate(
      ({ seed, from }) => {
        const s = (window as unknown as { __loop: Loop }).__loop.sim.getState
        s().setSpeed(20)
        s().setSeed(seed)
        s().reset()
        for (let i = 0; i < from; i++) s().stepOnce()
      },
      { seed: 1, from: PLAY_FROM },
    )
    const handover = await page.evaluate(() => {
      const s = (window as unknown as { __loop: Loop }).__loop.sim.getState()
      return { status: s.status, stepIndex: s.stepIndex }
    })
    expect(handover.status, 'not ended before Play takes over').not.toBe('ended')
    expect(handover.stepIndex).toBe(PLAY_FROM)
    await page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.sim.getState().play())
    // `status` is `'idle' | 'running' | 'paused' | 'ended'` — polling for
    // 'ended' here already proves Play stopped itself (mutually exclusive
    // with 'running'), not merely that it will eventually get there.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.sim.getState().status))
      .toBe('ended')
    const played = await page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.sim.getState().stepIndex)
    expect(played).toBe(END_STEP)

    // give the (now-stopped) Play loop a beat to prove it stays stopped,
    // rather than ticking again right after the poll observed 'ended'.
    await page.waitForTimeout(300)
    const stillEnded = await page.evaluate(() => {
      const s = (window as unknown as { __loop: Loop }).__loop.sim.getState()
      return { status: s.status, stepIndex: s.stepIndex }
    })
    expect(stillEnded.status).toBe('ended')
    expect(stillEnded.stepIndex).toBe(END_STEP)
  })

  test('Monte Carlo completes, reports every tracked Pool, and every run ends at exactly pulls_per_zone + 2', async ({
    page,
  }) => {
    // #502 — the recommended 2000 runs take 15 to over 30 s on CI, and the same
    // commit differs by 2× between runners. The run count stays: "every run" is
    // the claim, and at 256 runs a planted fault in 1 of 2000 runs passed unseen.
    test.setTimeout(90_000)
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)

    await page.evaluate(() => {
      const m = (window as unknown as { __loop: Loop }).__loop.mc.getState()
      return m.run() as Promise<void>
    })
    await expect
      .poll(
        () =>
          page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.mc.getState().status),
        { timeout: 20_000 },
      )
      .toBe('done')

    const result = await page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.mc.getState().result)
    expect(result.droppedTracked).toEqual([])
    expect([...result.pools.map((p: { id: string }) => p.id)].sort()).toEqual(
      [...DOC.recommendedRunConfig.tracked].sort(),
    )
    expect(result.completedRuns).toBe(DOC.recommendedRunConfig.runs)
    // GZ3.5 round 4 — `endedRuns.atOrBeforeStep[t]` is the CUMULATIVE count
    // of runs ended at-or-before step `t` (length steps+1, monotone
    // non-decreasing). Every run reaches the global End at EXACTLY
    // pulls_per_zone + 2, no seed early or late: the cumulative count is 0
    // for every step before that, and jumps straight to every run at that
    // exact step.
    const cum: number[] = result.endedRuns.atOrBeforeStep
    for (let t = 0; t < cum.length; t++) {
      expect(cum[t]).toBe(t < END_STEP ? 0 : DOC.recommendedRunConfig.runs)
    }
  })

  test('KO: the menu item and node labels localize', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await setLocale(page, 'ko')
    await pickDesktopTemplate(page, KO_NAME)

    const label = await page.evaluate(
      () =>
        (window as unknown as { __loop: Loop }).__loop.graph
          .getState()
          .nodes.find((n: any) => n.id === 'zone3_pickup_hard_pity').data.label,
    )
    // Parameter labels DO carry a zone tag (unlike every other node kind) —
    // the flat Inputs panel has no frame context to fall back on.
    expect(label).toBe('프리미엄 픽업 · 하드 천장')
  })

  for (const [code, name, id, want] of [
    // no zone suffix on a non-Parameter node — the frame title gives that context
    ['ja', JA_NAME, 'pickup_hit_pickup', 'ピックアップ的中'],
    ['de', DE_NAME, 'zone3_pickup_hard_pity', 'Premium UP · Hard-Pity-Grenze'],
    ['zh-Hans', '三卡池抽卡对比', 'zone3_pickup_hard_pity', '付费 UP · 硬保底上限'],
    ['zh-Hant', '三卡池轉蛋對比', 'pickup_hit_pickup', 'UP 命中'],
  ] as const) {
    test(`${code.toUpperCase()}: the menu item and node labels localize`, async ({ page }) => {
      await openApp(page)
      await resetAll(page)
      await setLocale(page, code)
      await pickDesktopTemplate(page, name)
      const label = await page.evaluate(
        (nodeId) =>
          (window as unknown as { __loop: Loop }).__loop.graph.getState().nodes.find((n: any) => n.id === nodeId).data.label,
        id,
      )
      expect(label).toBe(want)
    })
  }

  test('no node overlaps: 1280×720 fit-all, 1600×900 fit-all, or any zone at its own 100% zoom', async ({ page }) => {
    // Node-spacing review (Hanrim, 2026-09-13): the vertical zone stack made
    // fit-to-view illegible, and the Pickup zone had real ~20px node-pair
    // overlaps at its old column width. This is a DOM-geometry regression
    // guard, not a pixel-perfect layout snapshot — it fails the instant any
    // future layout change lets two nodes' drawn boxes intersect, at either
    // of the two reviewed viewports or at any zone's own 100% zoom.
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)

    type Rect = { id: string; x: number; y: number; w: number; h: number }
    const nodeRects = (): Promise<Rect[]> =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('.react-flow__node')).map((el) => {
          const r = (el as HTMLElement).getBoundingClientRect()
          return { id: el.getAttribute('data-id')!, x: r.x, y: r.y, w: r.width, h: r.height }
        }),
      )

    function assertNoOverlaps(rects: Rect[]) {
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]
          const b = rects[j]
          const overlaps = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
          expect(overlaps, `${a.id} overlaps ${b.id}`).toBe(false)
        }
      }
    }

    const fitAll = () =>
      page.evaluate(() => (window as unknown as { __loop: { rf: { fitView: (o: object) => void } } }).__loop.rf.fitView({ padding: 0.05, duration: 0 }))

    await page.setViewportSize({ width: 1280, height: 720 })
    await fitAll()
    assertNoOverlaps(await nodeRects())

    await page.setViewportSize({ width: 1600, height: 900 })
    await fitAll()
    assertNoOverlaps(await nodeRects())

    const frames = await page.evaluate(
      () =>
        (window as unknown as { __loop: { frame: { getState: () => { frames: { id: string; rect: { x: number; y: number; w: number; h: number } }[] } } } })
          .__loop.frame.getState().frames,
    )
    for (const zoneFrameId of ['zone_free', 'zone_standard', 'zone_pickup']) {
      const frame = frames.find((f) => f.id === zoneFrameId)!
      const cx = frame.rect.x + frame.rect.w / 2
      const cy = frame.rect.y + frame.rect.h / 2
      await page.evaluate(
        ({ cx, cy }) => {
          const rf = (window as unknown as { __loop: { rf: { setViewport: (v: object) => void } } }).__loop.rf
          rf.setViewport({ x: window.innerWidth / 2 - cx, y: window.innerHeight / 2 - cy, zoom: 1 })
        },
        { cx, cy },
      )
      assertNoOverlaps(await nodeRects())
    }
  })

  test('edge condition labels never leak an internal @id, in EN/KO/JA/DE', async ({ page }) => {
    // Connector-readability review (Hanrim/Lumi, 2026-09-14, after PR #205): a
    // resource-flow `@id` or an activator RHS `@id` (loop-model/2) used to
    // render as the literal internal id on canvas (e.g. `@zone2_standard_w_sr`,
    // `< @zone2_standard_hard_pity - 1`) — never shown to the user per
    // docs/data-import.md §DI9's own principle for a DIFFERENT internal id,
    // equally true here. `LoopEdge.tsx` now projects a resource-flow
    // reference to that Parameter's current VALUE and an activator condition
    // to the live comparison THRESHOLD (review round 2) — never the
    // Parameter's name, and never the raw id.
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await page.setViewportSize({ width: 1600, height: 900 })

    const labelTexts = (): Promise<{ id: string; text: string }[]> =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-edge-id]')).map((el) => ({
          id: el.getAttribute('data-edge-id')!,
          text: (el.textContent || '').trim(),
        })),
      )

    for (const locale of ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant'] as const) { // §L2.0: the shipped languages
      await setLocale(page, locale)
      await routesSettled(page) // issue #344 — the new label sizes route again
      for (const { id, text } of await labelTexts()) {
        expect(text, `${locale}: edge ${id} leaks an internal id ("${text}")`).not.toMatch(/@/)
      }
    }
  })

  test('a broken @id reference (dangling / wrong kind / non-finite / malformed) shows the translated error label, never the raw @..., in EN/KO/JA/DE', async ({
    page,
  }) => {
    // Review round 1 (Hanrim/Lumi, 2026-09-14) — the P1 fix's whole point:
    // `LoopEdge.tsx`'s `resolveParamValue` / `resolveParamRhs` fall back to
    // `refErrorLabel` for FOUR distinct failure shapes, but the only prior
    // coverage was "a normal, fully-working Template shows no @" — which
    // would stay green even if the fallback silently regressed back to
    // showing raw text, since the shipped Template never actually exercises
    // a broken reference. This builds one minimal fixture with all 4 shapes
    // on BOTH a resource edge and an activator edge and pins the actual
    // fallback text.
    const otherKindId = 'other_pool'
    const nonFiniteId = 'nonfinite_param'
    const DEMO = JSON.stringify({
      schema: 'loop-studio/graph/2',
      nodes: [
        { id: 'res_src_dangling', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
        { id: 'res_dst_dangling', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Dst', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'res_src_wrongkind', type: 'source', position: { x: 0, y: 100 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
        { id: 'res_dst_wrongkind', type: 'pool', position: { x: 200, y: 100 }, data: { kind: 'pool', label: 'Dst', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'res_src_nonfinite', type: 'source', position: { x: 0, y: 200 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
        { id: 'res_dst_nonfinite', type: 'pool', position: { x: 200, y: 200 }, data: { kind: 'pool', label: 'Dst', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'res_src_malformed', type: 'source', position: { x: 0, y: 300 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
        { id: 'res_dst_malformed', type: 'pool', position: { x: 200, y: 300 }, data: { kind: 'pool', label: 'Dst', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_src_dangling', type: 'pool', position: { x: 400, y: 0 }, data: { kind: 'pool', label: 'Src', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_dst_dangling', type: 'gate', position: { x: 600, y: 0 }, data: { kind: 'gate', label: 'Dst', activation: 'automatic', distribution: 'deterministic' } },
        { id: 'act_src_wrongkind', type: 'pool', position: { x: 400, y: 100 }, data: { kind: 'pool', label: 'Src', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_dst_wrongkind', type: 'gate', position: { x: 600, y: 100 }, data: { kind: 'gate', label: 'Dst', activation: 'automatic', distribution: 'deterministic' } },
        { id: 'act_src_nonfinite', type: 'pool', position: { x: 400, y: 200 }, data: { kind: 'pool', label: 'Src', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_dst_nonfinite', type: 'gate', position: { x: 600, y: 200 }, data: { kind: 'gate', label: 'Dst', activation: 'automatic', distribution: 'deterministic' } },
        { id: 'act_src_malformed', type: 'pool', position: { x: 400, y: 300 }, data: { kind: 'pool', label: 'Src', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_dst_malformed', type: 'gate', position: { x: 600, y: 300 }, data: { kind: 'gate', label: 'Dst', activation: 'automatic', distribution: 'deterministic' } },
        { id: otherKindId, type: 'pool', position: { x: 800, y: 0 }, data: { kind: 'pool', label: 'Other pool', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: nonFiniteId, type: 'parameter', position: { x: 800, y: 100 }, data: { kind: 'parameter', label: 'Non-finite param', value: 5 } },
      ],
      edges: [
        { id: 'res_dangling', source: 'res_src_dangling', target: 'res_dst_dangling', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '@no_such_id' } },
        { id: 'res_wrongkind', source: 'res_src_wrongkind', target: 'res_dst_wrongkind', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: `@${otherKindId}` } },
        { id: 'res_nonfinite', source: 'res_src_nonfinite', target: 'res_dst_nonfinite', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: `@${nonFiniteId}` } },
        { id: 'res_malformed', source: 'res_src_malformed', target: 'res_dst_malformed', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '@bad syntax' } },
        { id: 'act_dangling', source: 'act_src_dangling', target: 'act_dst_dangling', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: '>= @no_such_id' } },
        { id: 'act_wrongkind', source: 'act_src_wrongkind', target: 'act_dst_wrongkind', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: `>= @${otherKindId}` } },
        { id: 'act_nonfinite', source: 'act_src_nonfinite', target: 'act_dst_nonfinite', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: `>= @${nonFiniteId}` } },
        { id: 'act_malformed', source: 'act_src_malformed', target: 'act_dst_malformed', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: '>= @bad syntax' } },
      ],
    })

    await openApp(page)
    await resetAll(page)
    await importGraph(page, DEMO)
    await expect(page.locator('.react-flow__node')).toHaveCount(18)
    // the non-finite case needs an actual non-finite value; NaN cannot
    // survive JSON, so it is set live, the same way
    // parameter-activator-authoring.spec.ts's own non-finite fixture does.
    await page.evaluate(
      (id) => (window as unknown as { __loop: { graph: { getState: () => { updateNodeData: (id: string, patch: object) => void } } } }).__loop.graph.getState().updateNodeData(id, { value: Number.NaN }),
      nonFiniteId,
    )

    const BROKEN_EDGE_IDS = [
      'res_dangling',
      'res_wrongkind',
      'res_nonfinite',
      'res_malformed',
      'act_dangling',
      'act_wrongkind',
      'act_nonfinite',
      'act_malformed',
    ]
    const labelTexts = (ids: string[]): Promise<{ id: string; text: string }[]> =>
      page.evaluate(
        (ids) =>
          ids.map((id) => ({
            id,
            text: (document.querySelector(`[data-edge-id="${id}"]`)?.textContent || '').trim(),
          })),
        ids,
      )

    for (const locale of ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant'] as const) {
      await setLocale(page, locale)
      await routesSettled(page) // issue #344 — the new label sizes route again
      const expected = ERROR_LABEL[locale]
      for (const { id, text } of await labelTexts(BROKEN_EDGE_IDS)) {
        expect(text, `${locale}: edge ${id} should show the translated error label`).toBe(expected)
        expect(text, `${locale}: edge ${id} leaks the raw reference ("${text}")`).not.toMatch(/@/)
      }
    }
  })

  test('a resource value / activator threshold shows the exact number, never fmtAmt-style 1-decimal rounding', async ({
    page,
  }) => {
    // Review round 1 (Hanrim/Lumi, 2026-09-14) — [P1]: the canvas chip must
    // match the number the ENGINE actually uses. `fmtAmt` (built for an
    // in-flight animation quantity, where a rounded display is fine) rounds
    // any non-integer to 1 decimal place — `0.05` would have shown as `0.1`,
    // `1.25` as `1.3`, silently disagreeing with the real value/threshold.
    // `LoopEdge.tsx` now uses `canonicalNumber` (loop-expr/1's shortest
    // round-tripping decimal) for both roles; this pins the exact text for a
    // value `fmtAmt` would have visibly rounded.
    const paramId = 'precise_param'
    const DEMO = JSON.stringify({
      schema: 'loop-studio/graph/2',
      nodes: [
        { id: 'res_src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
        { id: 'res_dst', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Dst', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_src', type: 'pool', position: { x: 400, y: 0 }, data: { kind: 'pool', label: 'Src', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
        { id: 'act_dst', type: 'gate', position: { x: 600, y: 0 }, data: { kind: 'gate', label: 'Dst', activation: 'automatic', distribution: 'deterministic' } },
        { id: paramId, type: 'parameter', position: { x: 0, y: 200 }, data: { kind: 'parameter', label: 'Precise param', value: 0.05 } },
      ],
      edges: [
        { id: 'res_precise', source: 'res_src', target: 'res_dst', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: `@${paramId}` } },
        { id: 'act_precise', source: 'act_src', target: 'act_dst', sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: `>= @${paramId} + 1` } },
      ],
    })

    await openApp(page)
    await resetAll(page)
    await importGraph(page, DEMO)
    await expect(page.locator('.react-flow__node')).toHaveCount(5)

    const labelText = (id: string): Promise<string> =>
      page.evaluate((id) => (document.querySelector(`[data-edge-id="${id}"]`)?.textContent || '').trim(), id)

    // resource value: 0.05 exactly — fmtAmt would show "0.1"
    expect(await labelText('res_precise')).toBe('0.05')
    // activator threshold: 0.05 + 1 = 1.05 exactly — fmtAmt would show "1.1"
    // (the `+ 1` offset is a whole-integer grammar requirement, not a
    // rounding artefact; the non-integer comes from the Parameter's OWN
    // value, exactly like the resource case above)
    expect(await labelText('act_precise')).toBe('>= 1.05')
  })

  test('every resource/state edge label in Premium Standard + Premium Pickup is legible: no two labels overlap, and no label overlaps a node, in EN/KO/JA/DE', async ({
    page,
  }) => {
    // Connector-readability review (Hanrim/Lumi, 2026-09-14, after PR #205 and
    // after the first round of #206): the original screenshots showed the
    // pity/guarantee activator labels overlapping EACH OTHER, but also
    // weight (`@zone*_w_*`) and numeric labels crowding nodes and connector
    // lines generally — and the id→label projection itself makes several of
    // those labels LONGER than the raw id was, which can newly intrude on
    // geometry that used to have room. A check scoped to only the 6 hard-pity
    // edges (the first round's test) is narrower than the actual reported
    // problem — this checks EVERY resource/state label visible when a zone is
    // read at 100%, against every OTHER visible label AND every visible node,
    // in every shipped locale. Routing every edge `orthogonal`
    // (scripts/gen-gacha-banner-zones-example.ts, layout round 5) plus
    // per-edge waypoints on the specific coincidental crossings this
    // uncovered (layout round 6) is what makes this pass — a Template-layout
    // fix, never an engine change.
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await page.setViewportSize({ width: 1600, height: 900 })

    type Rect = { id: string; text: string; x: number; y: number; w: number; h: number }
    // Membership is by WORLD position inside the zone's own saved frame rect,
    // not "visible on screen" — a wide viewport at zoom 1 centred on one
    // zone's frame can still show a sliver of a NEIGHBOURING zone or the
    // shared comparison/termination strip, and a coincidental overlap out
    // there is not the reported problem (reading a zone) at all.
    const nodeIdsInZone = (zoneRect: { x: number; y: number; w: number; h: number }): Promise<string[]> =>
      page.evaluate(
        (zoneRect) =>
          (window as unknown as { __loop: { graph: { getState: () => { nodes: { id: string; position: { x: number; y: number } }[] } } } })
            .__loop.graph.getState()
            .nodes.filter(
              (n) =>
                n.position.x >= zoneRect.x &&
                n.position.x <= zoneRect.x + zoneRect.w &&
                n.position.y >= zoneRect.y &&
                n.position.y <= zoneRect.y + zoneRect.h,
            )
            .map((n) => n.id),
        zoneRect,
      )

    const labelRectsForEdges = (edgeIds: string[]): Promise<Rect[]> =>
      page.evaluate(
        (edgeIds) =>
          edgeIds
            .map((id) => {
              const el = document.querySelector(`[data-edge-id="${id}"]`)
              if (!el) return null
              const r = (el as HTMLElement).getBoundingClientRect()
              return { id, text: (el.textContent || '').trim(), x: r.x, y: r.y, w: r.width, h: r.height }
            })
            .filter((r): r is Rect => r != null && r.w > 0 && r.h > 0),
        edgeIds,
      )

    const nodeRectsFor = (nodeIds: string[]): Promise<Rect[]> =>
      page.evaluate(
        (nodeIds) =>
          nodeIds
            .map((id) => {
              const el = document.querySelector(`.react-flow__node[data-id="${id}"]`)
              if (!el) return null
              const r = (el as HTMLElement).getBoundingClientRect()
              return { id, text: '', x: r.x, y: r.y, w: r.width, h: r.height }
            })
            .filter((r): r is Rect => r != null && r.w > 0 && r.h > 0),
        nodeIds,
      )

    const edgesWithinZone = (nodeIds: string[]): Promise<string[]> =>
      page.evaluate(
        (nodeIds) => {
          const set = new Set(nodeIds)
          return (window as unknown as { __loop: { graph: { getState: () => { edges: { id: string; source: string; target: string }[] } } } })
            .__loop.graph.getState()
            .edges.filter((e) => set.has(e.source) && set.has(e.target))
            .map((e) => e.id)
        },
        nodeIds,
      )

    const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

    function assertNoOverlaps(rects: Rect[]) {
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          expect(
            overlaps(rects[i], rects[j]),
            `edge label ${rects[i].id} ("${rects[i].text}") overlaps ${rects[j].id} ("${rects[j].text}")`,
          ).toBe(false)
        }
      }
    }

    function assertLabelsDontOverlapNodes(labels: Rect[], nodes: Rect[]) {
      for (const l of labels) {
        for (const n of nodes) {
          expect(overlaps(l, n), `edge label ${l.id} ("${l.text}") overlaps node ${n.id}`).toBe(false)
        }
      }
    }

    const frames = await page.evaluate(
      () =>
        (window as unknown as { __loop: { frame: { getState: () => { frames: { id: string; rect: { x: number; y: number; w: number; h: number } }[] } } } })
          .__loop.frame.getState().frames,
    )

    for (const locale of ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant'] as const) {
      await setLocale(page, locale)
      await routesSettled(page) // issue #344 — the new label sizes route again
      for (const zoneFrameId of ['zone_standard', 'zone_pickup'] as const) {
        const frame = frames.find((f) => f.id === zoneFrameId)!
        const cx = frame.rect.x + frame.rect.w / 2
        const cy = frame.rect.y + frame.rect.h / 2
        await page.evaluate(
          ({ cx, cy }) => {
            const rf = (window as unknown as { __loop: { rf: { setViewport: (v: object) => void } } }).__loop.rf
            rf.setViewport({ x: window.innerWidth / 2 - cx, y: window.innerHeight / 2 - cy, zoom: 1 })
          },
          { cx, cy },
        )
        const zoneNodeIds = await nodeIdsInZone(frame.rect)
        const zoneEdgeIds = await edgesWithinZone(zoneNodeIds)
        const labels = await labelRectsForEdges(zoneEdgeIds)
        const nodes = await nodeRectsFor(zoneNodeIds)
        // `labelRectsForEdges` silently drops any edge id with no DOM label
        // (missing, or zero-sized) — asserting only `labels.length > 0`
        // would still pass with several of those DROPPED, which is exactly
        // what "every resource/state label" must catch (a label failing to
        // render is a worse failure than two labels overlapping).
        const missingLabelIds = zoneEdgeIds.filter((id) => !labels.some((l) => l.id === id))
        expect(
          labels.length,
          `${locale} ${zoneFrameId}: missing/zero-sized label(s) for edge(s): ${missingLabelIds.join(', ')}`,
        ).toBe(zoneEdgeIds.length)
        for (const l of labels) {
          expect(l.text, `${locale} ${zoneFrameId}: edge ${l.id} leaks an internal id ("${l.text}")`).not.toMatch(/@/)
        }
        assertNoOverlaps(labels)
        assertLabelsDontOverlapNodes(labels, nodes)
      }
    }
  })

  test('the Premium Pickup `+1` labels of e_pickup_34 and e_pickup_36 keep clear of each other with compact nodes, in EN/KO/JA/DE', async ({
    page,
  }) => {
    // #325 PR 3 (compact nodes), layout round 7 of
    // scripts/gen-gacha-banner-zones-example.ts — with 56 / 58 px nodes both
    // edges ran through the one band between the first two flow rows and their
    // `+1` labels overlapped in ko. Round 7 fixed it with a waypoint; issue
    // #344 step 4 (round 9) placed the Template for the grid and made every
    // connection Auto orthogonal, so the guarded router and the label slots
    // now keep the pair apart with no waypoint. This pins the pair the broader
    // every-label test above caught.
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await page.setViewportSize({ width: 1600, height: 900 })
    const routing = await page.evaluate(
      () =>
        (window as unknown as { __loop: { graph: { getState: () => { edges: { id: string; data?: { route?: unknown; waypoints?: unknown } }[] } } } })
          .__loop.graph.getState()
          .edges.find((e) => e.id === 'e_pickup_36')?.data,
    )
    expect(routing?.route).toBe('orthogonal')
    expect(routing?.waypoints, 'Auto: no bend points').toBeUndefined()
    for (const locale of ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant'] as const) {
      await setLocale(page, locale)
      await routesSettled(page) // issue #344 — the new label sizes route again
      // centre the pair (wherever the placement put it)
      const at = await page.evaluate(() => {
        const r = (window as unknown as { __loop: { routeMap: { get: (id: string) => { label: { x: number; y: number } | null; mid: { x: number; y: number } } | null } } }).__loop.routeMap.get('e_pickup_36')!
        return r.label ?? r.mid
      })
      await page.evaluate(
        (p) => (window as unknown as { __loop: { rf: { setViewport: (v: object) => void } } }).__loop.rf.setViewport({ x: 800 - p.x, y: 450 - p.y, zoom: 1 }),
        at,
      )
      const boxes = await page.evaluate(() =>
        ['e_pickup_34', 'e_pickup_36'].map((id) => {
          const el = document.querySelector(`.edge-label[data-edge-id="${id}"]`) as HTMLElement | null
          const r = el?.getBoundingClientRect()
          return r ? { id, text: (el!.textContent || '').trim(), x: r.x, y: r.y, w: r.width, h: r.height } : null
        }),
      )
      expect(boxes.every((b) => b !== null && b.w > 0 && b.h > 0), `${locale}: both labels render`).toBe(true)
      const [a, b] = boxes as { id: string; text: string; x: number; y: number; w: number; h: number }[]
      expect([a.text, b.text]).toEqual(['+1', '+1'])
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
      expect(overlap, `${locale}: ${a.id} ${JSON.stringify(a)} overlaps ${b.id} ${JSON.stringify(b)}`).toBe(false)
    }
  })

  test('comparison frame fully contains every comparison-row node, in EN/KO/JA/DE, at both reviewed viewports', async ({
    page,
  }) => {
    // Comparison-frame review (Hanrim, 2026-09-13): the frame's right edge
    // used to cut through the last card because bbox() assumed a generic
    // node footprint too small for the wide comparison Registers. This pins
    // full containment (not just zero pairwise overlap, which the test above
    // already covers) directly — the frame's own rect (graph coords) must
    // enclose every comparison-row node's rendered box (screen coords),
    // converted through the SAME viewport transform React Flow uses.
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)

    type LoopWindow = {
      __loop: {
        rf: { fitView: (o: object) => void; getViewport: () => { x: number; y: number; zoom: number } }
        frame: { getState: () => { frames: { id: string; rect: { x: number; y: number; w: number; h: number } }[] } }
        i18n: { getState: () => { setLocale: (c: string) => void } }
      }
    }

    const checkContainment = () =>
      page.evaluate(() => {
        const w = window as unknown as LoopWindow
        const vp = w.__loop.rf.getViewport()
        // `getViewport()` is relative to the `.react-flow` PANE's own
        // top-left origin, but `getBoundingClientRect()` (used below) is
        // relative to the whole page — the pane itself sits below the
        // toolbar, so converting a graph coordinate to a page coordinate
        // needs the pane's own on-page offset added, not just the viewport
        // transform.
        const pane = document.querySelector('.react-flow')!.getBoundingClientRect()
        const frame = w.__loop.frame.getState().frames.find((f) => f.id === 'zone_comparison')!
        const frameLeft = pane.left + vp.x + frame.rect.x * vp.zoom
        const frameTop = pane.top + vp.y + frame.rect.y * vp.zoom
        const frameRight = pane.left + vp.x + (frame.rect.x + frame.rect.w) * vp.zoom
        const frameBottom = pane.top + vp.y + (frame.rect.y + frame.rect.h) * vp.zoom
        const cardIds = [
          'pulls_per_zone',
          'cmp1_hit_rate_free',
          'cmp2_hit_rate_standard',
          'cmp3_hit_rate_pickup',
          'cmp4_pickup_rate_pickup',
          'termination_fuel',
          'all_zones_done',
        ]
        return cardIds.map((id) => {
          const el = document.querySelector(`.react-flow__node[data-id="${id}"]`)
          const r = el!.getBoundingClientRect()
          const TOL = 0.5 // sub-pixel float slack, not a real margin
          return {
            id,
            containedX: r.left >= frameLeft - TOL && r.right <= frameRight + TOL,
            containedY: r.top >= frameTop - TOL && r.bottom <= frameBottom + TOL,
          }
        })
      })

    const assertAllContained = async () => {
      const results = await checkContainment()
      for (const r of results) {
        expect(r.containedX, `${r.id} escapes the comparison frame horizontally`).toBe(true)
        expect(r.containedY, `${r.id} escapes the comparison frame vertically`).toBe(true)
      }
    }

    const fitAll = () =>
      page.evaluate(() => (window as unknown as LoopWindow).__loop.rf.fitView({ padding: 0.05, duration: 0 }))

    // `fitView()` reads the pane's CURRENT size, which only updates a beat
    // after `setViewportSize()` (a ResizeObserver tick) — without a settle
    // wait, the store's `getViewport()` (what `checkContainment` uses to
    // convert the frame's graph rect to screen coords) can be read before it
    // matches the DOM's actual composed transform, comparing two different
    // moments in time against each other. A fixed-point re-check (call
    // fitView, read the viewport twice, only proceed once two reads agree)
    // is more robust than a guessed timeout.
    const fitAllSettled = async () => {
      let last: { x: number; y: number; zoom: number } | null = null
      for (let i = 0; i < 10; i++) {
        await fitAll()
        const vp = await page.evaluate(() => (window as unknown as LoopWindow).__loop.rf.getViewport())
        if (last && last.x === vp.x && last.y === vp.y && last.zoom === vp.zoom) return
        last = vp
        await page.waitForTimeout(100)
      }
    }

    for (const locale of ['en', 'ko', 'ja', 'de', 'zh-Hans', 'zh-Hant']) {
      await page.evaluate((c) => (window as unknown as LoopWindow).__loop.i18n.getState().setLocale(c), locale)
      for (const size of [
        { width: 1280, height: 720 },
        { width: 1600, height: 900 },
      ]) {
        await page.setViewportSize(size)
        await fitAllSettled()
        await assertAllContained()
      }
    }
  })

  // §L2.0 (2026-10): the JA twin of the KO localize test above checked only
  // Japanese copy and was removed with the language; the eighteen-locale
  // version is kept in archive/i18n/e2e/gacha-banner-zones.spec.ts.

  // Node structure, layout round 10 (Lumi, 2026-10-12): a connection's LABEL
  // beats another connection's line. `e_pickup_29`'s chip sits where
  // `e_pickup_35`'s route runs under it; the chip takes no pointer of its own
  // (§LGR4.1), so before the fix a real click on the chip selected the line
  // beneath. A REAL click (not a dispatched event) at the chip's centre must
  // select the chip's own connection; a click on the same line away from any
  // chip still selects that line.
  test('a real click on a connection label selects that connection, even where another line runs under the chip (e_pickup_29)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await routesSettled(page)
    const centreChip = async (edgeId: string) =>
      page.evaluate((id) => {
        const chip = document.querySelector(`.edge-label[data-edge-id="${id}"]:not(.edge-label--measure)`) as HTMLElement
        const root = document.querySelector('.react-flow')!.getBoundingClientRect()
        const vp = (window as unknown as { __loop: { rf: { getViewport: () => { x: number; y: number; zoom: number } } } }).__loop.rf.getViewport()
        const b = chip.getBoundingClientRect()
        const fx = (b.left + b.width / 2 - root.left - vp.x) / vp.zoom
        const fy = (b.top + b.height / 2 - root.top - vp.y) / vp.zoom
        ;(window as unknown as { __loop: { rf: { setViewport: (v: object, o: object) => void } } }).__loop.rf.setViewport({ x: root.width / 2 - fx, y: root.height / 2 - fy, zoom: 1 }, { duration: 0 })
      }, edgeId)
    // edge chips show at L2 only: go to 100 % around the connection's source first
    await page.evaluate(() => {
      const l = (window as unknown as { __loop: { graph: { getState: () => { nodes: { id: string; position: { x: number; y: number } }[] } }; rf: { setViewport: (v: object, o: object) => void } } }).__loop
      const n = l.graph.getState().nodes.find((x) => x.id === 'standard_hit_pickup')!
      const root = document.querySelector('.react-flow')!.getBoundingClientRect()
      l.rf.setViewport({ x: root.width / 2 - n.position.x, y: root.height / 2 - n.position.y, zoom: 1 }, { duration: 0 })
    })
    const chip = page.locator('.edge-label[data-edge-id="e_pickup_29"]:not(.edge-label--measure)')
    await expect(chip).toHaveCount(1) // the label mounts once its slot is known (§ER15)
    await centreChip('e_pickup_29')
    await page.waitForTimeout(200)
    const b = (await chip.boundingBox())!
    // what is under the pointer at the chip's centre: a LINE (the chip itself takes no pointer)
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.react-flow__edge')?.getAttribute('data-id') ?? null, [b.x + b.width / 2, b.y + b.height / 2] as const)
    expect(under, "another connection's line runs under the chip").not.toBeNull()
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await expect.poll(() => page.evaluate(() => (window as unknown as { __loop: Loop }).__loop.graph.getState().selectedEdgeId)).toBe('e_pickup_29')
  })

  // #390 — the hand-off must select through the DOCUMENT's elements. Before
  // the fix it went through React Flow's `setEdges` / `setNodes`, whose
  // `replace` changes carry the DRAWN copies of the two connections whose
  // `selected` flips (the chip's and the line's): under the default node
  // structure a connection with stored faces is drawn with `out@bottom` /
  // `in@top` handle ids, and those landed in the document — the handles and
  // the revision digest moved on a selection click, and under the edit lock
  // the same click was refused instead (`selectionOnlyReplace` saw the handle
  // differ). `e_pickup_6` (faced) has its chip over `e_pickup_23`'s line
  // (faced too), measured on this Template.
  test('a label click on a faced connection over a faced line changes nothing in the document, unlocked and locked (e_pickup_6, #390)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickDesktopTemplate(page, EN_NAME)
    await routesSettled(page)
    type Bridge = { __loop: { graph: { getState: () => any }; ui: { getState: () => any }; rf: any } }
    const selectedEdge = () => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().selectedEdgeId)
    const handles = () =>
      page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().edges.map((e: any) => [e.id, e.sourceHandle ?? null, e.targetHandle ?? null]))
    const digest = () =>
      page.evaluate(async () => {
        const M = await import('/src/model/revision.ts')
        const g = (window as unknown as Bridge).__loop.graph.getState()
        return M.digestOfCanonical(M.canonicalContent({ nodes: g.nodes, edges: g.edges }))
      })
    // the Template opens locked (its recommended run config); the first half is the unlocked case
    await page.evaluate(() => (window as unknown as Bridge).__loop.ui.getState().setCanvasLocked(false))
    await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.ui.getState().canvasLocked)).toBe(false)
    // edge chips show at L2 only: 100 % around the connection's source, then its chip centred
    await page.evaluate(() => {
      const l = (window as unknown as Bridge).__loop
      const g = l.graph.getState()
      const e = g.edges.find((x: any) => x.id === 'e_pickup_6')
      const n = g.nodes.find((x: any) => x.id === e.source)
      const root = document.querySelector('.react-flow')!.getBoundingClientRect()
      l.rf.setViewport({ x: root.width / 2 - n.position.x, y: root.height / 2 - n.position.y, zoom: 1 }, { duration: 0 })
    })
    const chip = page.locator('.edge-label[data-edge-id="e_pickup_6"]:not(.edge-label--measure)')
    await expect(chip).toHaveCount(1)
    await page.evaluate(() => {
      const chip = document.querySelector('.edge-label[data-edge-id="e_pickup_6"]:not(.edge-label--measure)') as HTMLElement
      const root = document.querySelector('.react-flow')!.getBoundingClientRect()
      const l = (window as unknown as Bridge).__loop
      const vp = l.rf.getViewport()
      const b = chip.getBoundingClientRect()
      const fx = (b.left + b.width / 2 - root.left - vp.x) / vp.zoom
      const fy = (b.top + b.height / 2 - root.top - vp.y) / vp.zoom
      l.rf.setViewport({ x: root.width / 2 - fx, y: root.height / 2 - fy, zoom: 1 }, { duration: 0 })
    })
    await page.waitForTimeout(200)
    const b = (await chip.boundingBox())!
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.react-flow__edge')?.getAttribute('data-id') ?? null, [b.x + b.width / 2, b.y + b.height / 2] as const)
    expect(under, "another connection's line runs under the chip").not.toBeNull()
    expect(under).not.toBe('e_pickup_6')
    const handlesBefore = await handles()
    const digestBefore = await digest()
    expect(handlesBefore.find((h: string[]) => h[0] === 'e_pickup_6')?.[1], 'the document keeps the plain handle id').not.toMatch(/@/)

    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await expect.poll(selectedEdge).toBe('e_pickup_6')
    expect(await handles(), 'handle ids are the document’s, not the drawn copies’').toEqual(handlesBefore)
    expect(await digest(), 'a selection click does not move the revision digest').toBe(digestBefore)

    // under the edit lock the chip still selects its connection
    await page.evaluate(() => {
      const l = (window as unknown as Bridge).__loop
      l.graph.getState().onEdgesChange([{ id: 'e_pickup_6', type: 'select', selected: false }])
      l.graph.getState().setSelection(null, null)
      l.ui.getState().setCanvasLocked(true)
    })
    await expect.poll(selectedEdge).toBeNull()
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await expect.poll(selectedEdge).toBe('e_pickup_6')
    expect(await handles()).toEqual(handlesBefore)
    expect(await digest()).toBe(digestBefore)
    await page.evaluate(() => (window as unknown as Bridge).__loop.ui.getState().setCanvasLocked(false))
  })
})
