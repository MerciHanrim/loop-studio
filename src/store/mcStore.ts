import { create } from 'zustand'
import {
  runMonteCarloParallel,
  type MonteCarloProgress,
  type MonteCarloResult,
  type RunConfig,
} from '../engine'
import { composeRunSettings, type RecommendedRunConfig } from '../model/serialize'
import { canonicalTimetable } from '../model/timetable'
import { semanticDigest, sha256Js, utf8Bytes } from '../model/workspace'
import { ENGINE_REVISION } from '../engine/revision'
import { useGraphStore } from './graphStore'
import { useSimStore } from './simStore'
import { useUiStore } from './uiStore'

// Monte-Carlo run state. Deliberately NOT persisted to localStorage — a
// distribution is an experiment result, not part of the document.

export type McStatus = 'idle' | 'running' | 'done' | 'error'
export type McView = 'live' | 'distribution'

export const MC_DEFAULT_CONFIG: RunConfig = {
  baseSeed: 1,
  runs: 200,
  steps: 30,
  tracked: [],
}

type McStore = {
  config: RunConfig
  status: McStatus
  /** 0..1 while running */
  progress: number
  completedRuns: number
  /** short transient status: `'cancelled'` (cleared after ~2.5 s), `'failed'`
   *  (with `errorDetail`), or `''`. A CODE, not display text — the PlayBar
   *  renders it through the catalog (`playbar.mc.cancelled` / `.failed`). */
  message: '' | 'cancelled' | 'failed'
  /** the engine / worker error text behind `message === 'failed'` */
  errorDetail: string

  /** the graph a result belongs to is told by `resultGraphDigest` (minted from
   *  the graph the run executed on), `stale` and `lastThroughput.rev` (#643) */
  result: MonteCarloResult | null
  /** wall-clock throughput of the last completed run, for a tighter next
   *  estimate — in-memory only, valid while `simulationRev` still matches */
  lastThroughput: { rev: number; msPerRunStep: number } | null
  /** the graph's simulation semantics changed since `result` — still viewable,
   *  export disabled, cleared on the next successful run or on Clear */
  stale: boolean
  /** semantic digest of the graph that PRODUCED `result` (SEMANTICS-W.md §W3.2).
   *  Made only on a completed run; carried verbatim through Workspace
   *  export/restore — never recomputed against a later graph. */
  resultGraphDigest: string | null
  /** the `ENGINE_REVISION` that produced `result` (SEMANTICS-W2.md §W2-1).
   *  Minted on a completed run; carried verbatim through Workspace
   *  export/restore, so a restored result keeps the revision that made it. */
  resultEngineRevision: number | null

  view: McView
  /** which Pool the Distribution band chart shows (persisted in a Workspace) */
  distributionPoolId: string | null
  /** whether the band chart draws the mean line (persisted in a Workspace) */
  showMean: boolean
  dialogOpen: boolean

  setConfig: (patch: Partial<RunConfig>) => void
  /** apply a file's `recommendedRunConfig` — valid fields only, never throws */
  applyRecommended: (m: RecommendedRunConfig | undefined) => void
  openDialog: () => void
  closeDialog: () => void
  setView: (v: McView) => void
  setDistributionPoolId: (id: string | null) => void
  setShowMean: (v: boolean) => void
  /** attach a result restored from a Workspace file WITHOUT recomputing its
   *  digest (SEMANTICS-W.md §W3.2 / §W5.1). `null` clears any result. */
  restoreResult: (
    p: { result: MonteCarloResult; resultGraphDigest: string; stale: boolean; engineRevision?: number | null } | null,
  ) => void
  run: () => Promise<void>
  cancel: () => void
  /** TEST HOOK (#643) — the test reset: abort any run and return the run state,
   *  the result and the view to their idle start (the config is kept). The app never
   *  calls it: another document keeps the result and marks it stale. Unit tests
   *  call it before each case; e2e call it in `resetAll` through the dev bridge. */
  clear: () => void
}

/** the run in flight, by its own controller. A run writes the store (progress,
 *  result, cancellation, failure) only while it is still this one: opening
 *  another document cancels it and lets go of it (review S3, the subscription
 *  at the end of this file), so its late answer changes nothing of the document
 *  now open, and Cancel reaches only the run that is current. */
let current: AbortController | null = null
let messageTimer: ReturnType<typeof setTimeout> | undefined

export const useMcStore = create<McStore>((set, get) => ({
  config: MC_DEFAULT_CONFIG,
  status: 'idle',
  progress: 0,
  completedRuns: 0,
  message: '',
  errorDetail: '',
  result: null,
  lastThroughput: null,
  stale: false,
  resultGraphDigest: null,
  resultEngineRevision: null,
  distributionPoolId: null,
  showMean: false,
  view: 'live',
  dialogOpen: false,

  setConfig: (patch) => {
    // #863 — the base seed is a uint32 validated like the PlayBar Seed (SEMANTICS-B1.md §B1.3, SEMANTICS-B2.md
    // `RunConfig`): an integer is wrapped once with `>>> 0`, anything else (a fraction, NaN, ±Infinity) is
    // refused and the seed kept. Until then the dialog stored 5000000000 as typed, the run used it, and every
    // reader of the exported file wrapped it to 705032704: the file reopened as another seed.
    const next = { ...patch }
    if ('baseSeed' in next) {
      const s = next.baseSeed
      if (typeof s === 'number' && Number.isInteger(s)) next.baseSeed = s >>> 0
      else delete next.baseSeed
    }
    set({ config: { ...get().config, ...next } })
  },

  applyRecommended: (m) => {
    // Display preferences apply on EVERY document load — the file's value, or the
    // default when the field is absent (unchanged behaviour for older files).
    // Kept separate from the Monte-Carlo config below, which is deliberately left
    // untouched when a file omits it.
    const rc = m && typeof m === 'object' ? (m as Record<string, unknown>) : {}
    // HYDRATE, never `setTimelineSeries`: this runs on every document load, and
    // the load has already scheduled its debounced autosave. The user setter
    // would add an immediate write on top — the thing
    // `docs/timeline-series-contract.md` §3.2 forbids. `hydrateTimelineSeries`
    // applies the one shape rule (`readTimelineSeries`) and flushes nothing.
    useSimStore.getState().hydrateTimelineSeries(rc.timelineSeries)
    useUiStore.getState().setCanvasLocked(rc.canvasLocked === true)

    if (!m || typeof m !== 'object') return
    const patch: Partial<RunConfig> = {}
    // baseSeed: same rule as the seed input / SEMANTICS-B1.md §B1.3 — a finite
    // integer, then normalised to uint32 with `>>> 0` (so -1 → 4294967295,
    // 4294967296 → 0); NaN / Infinity / fractional are ignored.
    if (Number.isInteger(m.baseSeed)) patch.baseSeed = (m.baseSeed as number) >>> 0
    if (Number.isInteger(m.runs) && (m.runs as number) >= 1) patch.runs = m.runs as number
    if (Number.isInteger(m.steps) && (m.steps as number) >= 1) patch.steps = m.steps as number
    if (Array.isArray(m.tracked)) {
      if (m.tracked.length === 0) {
        patch.tracked = [] // "all pools"
      } else {
        // intersect with the loaded graph's Pools, graph order; unknown ids drop.
        // Mirrors reconcileTracked: an emptied explicit subset falls to the first
        // Pool rather than silently widening to "all".
        const wanted = new Set(m.tracked.filter((x): x is string => typeof x === 'string'))
        const poolIds = useGraphStore
          .getState()
          .nodes.filter((n) => n.data.kind === 'pool')
          .map((n) => n.id)
        const kept = poolIds.filter((id) => wanted.has(id))
        patch.tracked = kept.length > 0 ? kept : poolIds.length > 0 ? [poolIds[0]] : []
      }
    }
    if (Object.keys(patch).length > 0) set({ config: { ...get().config, ...patch } })
  },

  openDialog: () => set({ dialogOpen: true }),
  closeDialog: () => set({ dialogOpen: false }),
  setView: (v) => set({ view: v }),
  setDistributionPoolId: (id) => set({ distributionPoolId: id }),
  setShowMean: (v) => set({ showMean: v }),

  restoreResult: (p) => {
    if (!p) {
      set({
        status: 'idle',
        result: null,
        resultGraphDigest: null,
        resultEngineRevision: null,
        stale: false,
        progress: 0,
        completedRuns: 0,
      })
      return
    }
    set({
      status: 'done',
      result: p.result,
      // the producing graph is not carried in the file; the digest is the binding.
      // The load's own bump came before this, so the simulationRev subscription
      // does not re-stale it (§W5.1).
      resultGraphDigest: p.resultGraphDigest,
      resultEngineRevision: p.engineRevision ?? null,
      stale: p.stale,
      progress: 1,
      completedRuns: p.result.completedRuns,
      message: '',
    })
  },

  run: async () => {
    if (get().status === 'running') return
    // review `initError` (Lumi, 2026-11-21) — a graph the engine cannot initialise
    // is refused here, as Play and Step refuse it: before, the run started, every
    // run's `initSim` threw, and the run bar said only "Run failed"
    if (useSimStore.getState().initError != null) return
    // #471 (Deploy 2, F1) — a graph with a refused Converter group does not
    // run: the dialog's Run is disabled and shows the reason; this guards a
    // caller that bypasses it (the same line the run bar shows).
    if (useSimStore.getState().refusals.length > 0) return
    // loop-model/3 (SEMANTICS-M3.md §M3-4) — a refusing kind finding stops the
    // batch the same way; `step` would refuse every step of it anyway
    if (useSimStore.getState().kindRefusals.length > 0) return
    if (useSimStore.getState().timetableRefusals.length > 0) return // loop-model/5 — so does a table line
    if (useSimStore.getState().runRefusals.length > 0) return // loop-model/6 — and a run rule
    if (useSimStore.getState().flowRefusals.length > 0) return // #856 — and a flow the engine would run as 1
    const g = useGraphStore.getState()
    const nodes = g.nodes.map((n) => ({ ...n }))
    const edges = g.edges.map((e) => ({ ...e }))
    const kinds = g.kinds
    const time = g.time
    const timetables = g.timetables
    const rev = g.simulationRev
    // loop-model/2 — thread the document's model-semantics version into this
    // run only (never stored on `config`, never in `recommendedRunConfig`);
    // loop-model/3 — and the kinds table, the same way; loop-model/4 — and the
    // step length, which a per-time field's engine value depends on.
    // loop-model/5 — and the timetables; the result keeps each one's id and digest,
    // never its points, and a document with no table adds no key at all
    const config = {
      ...get().config,
      modelVersion: g.modelVersion,
      kinds,
      time,
      ...(timetables.length > 0
        ? { timetables, timetableDigests: timetables.map((t) => ({ id: t.id, digest: sha256Js(utf8Bytes(JSON.stringify(canonicalTimetable(t)))) })) }
        : {}),
    }

    useSimStore.getState().pause() // the live run yields to the batch

    clearTimeout(messageTimer)
    const mine = new AbortController()
    current = mine
    const isCurrent = () => current === mine
    // keep any previous successful result visible until this run succeeds
    set({ status: 'running', progress: 0, completedRuns: 0, message: '' })

    const onProgress = (p: MonteCarloProgress) => {
      if (!isCurrent() || get().status !== 'running') return
      set({ progress: p.progress, completedRuns: p.completedRuns })
    }

    const t0 = performance.now()
    try {
      const result = await runMonteCarloParallel(nodes, edges, config, {
        signal: mine.signal,
        onProgress,
      })
      const wallMs = performance.now() - t0
      const denom = Math.max(1, result.completedRuns * config.steps)
      // §W3.2 — the digest is minted here, from the graph this run executed on.
      // loop-model/2 (SEMANTICS-M2.md §M2-8): fold in the model-semantics version
      // so a result computed under v1 is not mistaken for a current v2 result
      // (and vice versa) after a promotion / cross-version Import.
      const resultGraphDigest = await semanticDigest({ nodes, edges, kinds, time, timetables }, config.modelVersion)
      // another document opened while the runner or the digest was awaited:
      // this answer is not the open document's (review S3)
      if (!isCurrent()) return
      // issue #407 — the result belongs to the graph captured at START. If the
      // document's simulation semantics moved on while the run was in flight,
      // it lands already stale: the values, the digest and `lastThroughput.rev`
      // stay the start graph's (viewable, like a post-run edit leaves them),
      // export is disabled, and the next completed run at the current rev
      // clears the mark. Nothing cancels a run on an edit (Lumi, 2026-10-30).
      const stale = rev !== useGraphStore.getState().simulationRev
      set({
        status: 'done',
        result,
        resultGraphDigest,
        resultEngineRevision: ENGINE_REVISION,
        lastThroughput: { rev, msPerRunStep: wallMs / denom },
        stale,
        progress: 1,
        completedRuns: result.completedRuns,
        view: 'distribution',
        message: '',
      })
    } catch (e) {
      // a run let go of (another document opened) reports nothing: its
      // cancellation was not asked for on the document now open
      if (!isCurrent()) return
      const err = e as Error
      if (err.name === 'AbortError') {
        // previous successful result (if any) stays; brief "Cancelled" note
        set({ status: get().result ? 'done' : 'idle', progress: 0, message: 'cancelled' })
        messageTimer = setTimeout(() => {
          if (get().message === 'cancelled') set({ message: '' })
        }, 2500)
      } else {
        set({ status: 'error', message: 'failed', errorDetail: err.message || '' })
      }
    } finally {
      if (isCurrent()) current = null // never another run's: a later run may be current by now
    }
  },

  cancel: () => {
    current?.abort()
  },

  clear: () => {
    current?.abort()
    current = null
    set({
      status: 'idle',
      result: null,
      resultGraphDigest: null,
      resultEngineRevision: null,
      lastThroughput: null,
      stale: false,
      progress: 0,
      completedRuns: 0,
      message: '',
      errorDetail: '',
      view: 'live',
      distributionPoolId: null,
      showMean: false,
    })
  },
}))

/**
 * The `recommendedRunConfig` every graph Export writes: the Monte-Carlo config
 * PLUS the current Timeline series selection — `'all'` or an explicit sorted
 * list is written, `'auto'` (the automatic default) writes no field. Used by
 * Graph JSON export, the Share encoder, and Workspace export so a round-trip
 * preserves the chosen display. Project revisions and proposals carry no
 * `recommendedRunConfig` (it would enter their digest); they carry the same
 * settings as reference information in `runSettings` (#874, see
 * {@link runSettingsForExport}).
 */
export function recommendedRunConfigForExport(): RecommendedRunConfig {
  const ts = useSimStore.getState().timelineSeries
  const locked = useUiStore.getState().canvasLocked
  return {
    ...useMcStore.getState().config,
    ...(ts === 'all' ? { timelineSeries: 'all' as const } : {}),
    ...(Array.isArray(ts) ? { timelineSeries: [...ts].sort() } : {}),
    ...(locked ? { canvasLocked: true } : {}),
  }
}

/**
 * #874 (SEMANTICS-R.md §R1 "Run settings") — the `runSettings` a Project
 * revision or a proposal writes: the session's Monte Carlo seed, runs, steps and
 * tracked Pools, its Timeline series when not automatic and the canvas lock when
 * on. An explicit field list, not the config spread, so nothing else rides along.
 */
export function runSettingsForExport(): RecommendedRunConfig {
  const c = useMcStore.getState().config
  const ts = useSimStore.getState().timelineSeries
  return composeRunSettings({
    baseSeed: c.baseSeed,
    runs: c.runs,
    steps: c.steps,
    tracked: c.tracked,
    ...(ts === 'all' || Array.isArray(ts) ? { timelineSeries: ts } : {}),
    canvasLocked: useUiStore.getState().canvasLocked,
  })
}

/**
 * Keep `config.tracked` sane as Pools come and go, without ever widening a
 * user's explicit subset into "all":
 *  - `[]` ("all") stays `[]`
 *  - an explicit list is intersected with the current Pool ids
 *  - if that intersection is empty but Pools remain, fall to the first Pool
 *  - if there are no Pools at all, leave the (now-dead) list; the dialog shows
 *    an empty list and disables Run
 */
function reconcileTracked(): void {
  const { config } = useMcStore.getState()
  if (config.tracked.length === 0) return
  const poolIds = useGraphStore
    .getState()
    .nodes.filter((n) => n.data.kind === 'pool')
    .map((n) => n.id)
  const kept = config.tracked.filter((id) => poolIds.includes(id))
  if (kept.length === config.tracked.length) return
  if (kept.length > 0) {
    useMcStore.setState({ config: { ...config, tracked: kept } })
  } else if (poolIds.length > 0) {
    useMcStore.setState({ config: { ...config, tracked: [poolIds[0]] } })
  }
}

// mark a result stale when the graph's simulation semantics change (structure or
// sim-relevant data — never position / selection / a pure label rename; and
// never a config edit — runs/steps/seed/tracked only apply to the next run).
let lastRev = useGraphStore.getState().simulationRev
useGraphStore.subscribe((g) => {
  if (g.simulationRev === lastRev) return
  lastRev = g.simulationRev
  reconcileTracked()
  const s = useMcStore.getState()
  if (s.result && !s.stale) useMcStore.setState({ stale: true })
})

// review S3 (Lumi, 2026-11-21) — a run belongs to the document it started on.
// Another document (New, a Template, a file, a Share link, a Workspace:
// `documentRev`) cancels the run in flight and lets go of it, so whatever it
// answers later — result, cancellation, progress — changes nothing here. The
// status leaves `running` as a Cancel leaves it, without the "Cancelled" note:
// nobody pressed Cancel on this document. A Workspace's own saved result is
// restored after this, by `restoreResult`. An EDIT of the same document, a
// revision Apply included, is not another document: #407's rule stands.
let lastDocumentRev = useGraphStore.getState().documentRev
useGraphStore.subscribe((g) => {
  if (g.documentRev === lastDocumentRev) return
  lastDocumentRev = g.documentRev
  const run = current
  if (run === null) return
  current = null
  run.abort()
  const s = useMcStore.getState()
  useMcStore.setState({ status: s.result ? 'done' : 'idle', progress: 0, completedRuns: s.result?.completedRuns ?? 0, message: '' })
})
