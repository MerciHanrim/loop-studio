import { create } from 'zustand'
import { initSim, step, stepRefused } from '../engine'
import type { FlowEvent, SimState, SimValues, StateEvent, StepResult, TriggerQueueEntry } from '../engine'
import { NO_SMALL_MOVES, smallMovesOf, type SmallMoves } from './smallMoves'
import { type ConverterGroup, refusedGroups } from '../engine/converterGroups'
import type { GateStatus, RunGroupReport, StepNotice, TimetableLineReport } from '../engine/types'
import { hasRunRules, hasTimetables } from '../model/modelVersion'
import { runFindings, type RunFinding } from '../model/runRule'
import { flowFindings, type FlowFinding } from '../model/flowValue'
import { timetableFindings, type TimetableFinding } from '../model/timetable'
import type { BoundaryOutflow } from '../engine/boundaryOutflow'
import { refusingKindFindings, type KindFinding } from '../model/kinds'
import { MAX_SERIES } from '../model/limits'
import { readTimelineSeries, type TimelineSeries } from '../model/serialize'
import {
  bootTimelineSeries,
  seedAutosaveTimelineSeries,
  setAutosaveTimelineSeries,
  setNewDocumentTimelineSeriesSink,
  useGraphStore,
} from './graphStore'
import { computeStagger } from './playbackRank'
import { type PlaybackProfile, type PlaybackTier, tierOf } from './playbackTier'
import { MOBILE_MEDIA_QUERY } from '../ui/media'
import { flowTotals, isSteady, STEADY_N, type SteadySample } from './steadyState'
import { pauseStages } from '../model/runGuide'

// docs/large-graph-readability.md §LGR6-cues — the trailing Activity-overlay
// window length. Kept in sync with `ACTIVITY_WINDOW` in
// `components/frames/frameGeom.ts` (the render / scoring side); a Slice-4a
// tuning value, never a persisted contract (§LGR11).
const ACTIVITY_WINDOW = 8

export type SimStatus = 'idle' | 'running' | 'paused' | 'ended'

// docs/simulation-playback.md — Slice 1 (the state machine; minimal visuals).
//
// A step is COMPUTED by `prepareTransition` (pure — no store write, no visible
// change) and COMMITTED by `commitPrepared` in one atomic `set`. Between the two
// the store still holds S(t): `committedStep === revealedStep` at every instant
// (§PB2.2). `advance` is now the thin wrapper `prepareTransition → commitPrepared`
// that the legacy immediate callers (Step from idle, tests) use unchanged
// (§PB2.8 / PB-INV-18).

/** the fixed beat fractions on the τ ∈ [0,1] axis (§PB2.1). Exported so the edge
 *  layer can derive each cue's LOCAL τ from the shared clock
 *  (docs/simulation-playback-ordering.md §PBO2). */
export const BEAT_DEPART_END = 0.15
export const BEAT_ARRIVE = 0.8
export const BEAT_SETTLE = 0.95
export type PlaybackPhase = 'depart' | 'travel' | 'arrive'
const phaseOf = (tau: number): PlaybackPhase =>
  tau < BEAT_DEPART_END ? 'depart' : tau < BEAT_ARRIVE ? 'travel' : 'arrive'
/** τ maps to this wall-clock duration; a floor so "fastest" is still a frame. */
const PLAYBACK_MIN_MS = 120

/** the pure output of `prepareTransition` — no identity, no side effect. */
export type PreparedResult = {
  fromStep: number
  /** the store generation this was prepared against (§PB2.7a / §PB7.5) */
  expectedCommitEpoch: number
  /** the GraphDoc generation this was prepared against (§PB7.5) */
  expectedSimulationRev: number
  /** the RNG seed this was prepared against (§PB7.5 — seed is a prepare input) */
  expectedSeed: number
  /** the engine's fully-computed next state — NOT committed */
  toState: SimState
  /** render-side fields the commit applies alongside the state */
  derived: {
    activeByEdge: Record<string, number>
    /** the raw per-step transfers, in deterministic emission order — the token
     *  layer sums per edge and shows the breakdown on hover (Slice 2, §PB4.5). */
    events: FlowEvent[]
    firedNodeIds: string[]
    /** `StepReport.activated` — nodes the engine evaluated as execution targets
     *  this step. `fired ⊆ activated`; the difference drives the Slice-3
     *  `evaluated` run cue (docs/large-graph-readability.md §LGR5.1). */
    activatedNodeIds: string[]
    stateEvents: StateEvent[]
    arrivedPoolIds: string[]
    triggerQueue: TriggerQueueEntry[]
    /** `StepReport.diagnostics` of this step, deduplicated (issue #396) */
    diagnostics: string[]
    /** `StepReport.notices` of this step (#471 — worded by the run bars) */
    notices: StepNotice[]
    /** `StepReport.timetableLines` of this step (loop-model/5) */
    timetableLines: TimetableLineReport[]
    /** `StepReport.runs` of this step (loop-model/6) */
    runs: RunGroupReport[]
    /** `StepReport.gates` of this step (#477 — the Gate state LED and the Inspector's line) */
    gates: GateStatus[]
    /** this step's moves that are not shown (SEMANTICS-E.md §E17) */
    smallMoves: SmallMoves
    /** `StepReport.boundaryOutflow` of this step (loop-model/3 §M3-5; `[]` without a kinds table) */
    boundaryOutflow: BoundaryOutflow[]
  }
}

/** a `PreparedResult` given an identity by `armPrepared` — what `commitPrepared`
 *  and the scheduler pass around. */
export type PreparedTransition = PreparedResult & { transitionId: number }

/** `failed` (#869): the engine threw; nothing was committed and `stepError` says why */
export type CommitResult = 'committed' | 'stale' | 'already-settled' | 'failed'
/** #869 / #887 — the engine refused the step, whatever the reason: not consumed and the run not ended.
 *  The same test a Monte Carlo run fails on (`stepRefused`) */
const refusedWhole = (p: Pick<PreparedResult, 'fromStep' | 'toState'>): boolean => stepRefused(p.fromStep, p.toState)

type SimStore = {
  status: SimStatus
  speedMs: number
  /** the run's RNG seed: passed to every `step()`, and a prepare input — a
   *  prepared step commits only if the seed is still the one it was prepared
   *  against (`expectedSeed`, §PB7.5) */
  seed: number
  stepIndex: number
  values: SimValues | null
  activeByEdge: Record<string, number>
  firedNodeIds: string[]
  /** `StepReport.activated` from the step that produced the current head —
   *  nodes the engine evaluated this step. `[]` at step 0, after Reset, and
   *  after a Workspace snapshot restore (the snapshot carries `fired` only).
   *  A node in here but NOT in `firedNodeIds` shows the `evaluated` run cue
   *  (docs/large-graph-readability.md §LGR5.1). */
  activatedNodeIds: string[]
  /** pending delayed state triggers, carried between steps (SEMANTICS-S.md §S8) */
  triggerQueue: TriggerQueueEntry[]
  /** state-edge effects from the step that produced the current head — drives
   *  the trigger pulse / activator tint / label flash. `[]` at step 0 and after
   *  Reset. (SEMANTICS-S.md §S9, SEMANTICS-S2.md §S2-9) */
  stateEvents: StateEvent[]
  /** pools that received resources on the last step — drives the arrival cue */
  arrivedPoolIds: string[]
  /** issue #396 (Lumi, 2026-10-30) — the engine's diagnostics from the step
   *  that produced the current head (`StepReport.diagnostics`, deduplicated):
   *  a refused percent on a Converter connection, a bad activator expression,
   *  an unsupported state-edge mode. Replaced on every committed step, never
   *  accumulated; `[]` at step 0, after Reset, after a document change and
   *  after a Workspace snapshot restore. The run strip shows them and a status
   *  region reads them once per change. Session-only, never serialized. */
  diagnostics: string[]
  /** #471 (Deploy 2) — the engine's structured notices of the same step
   *  (`StepReport.notices`), which the run bars word in the user's language;
   *  the same lifecycle as `diagnostics`. */
  notices: StepNotice[]
  /** #869 — a step the engine could not work out (it threw: an error no refusal covers). The
   *  run stops (Play pauses), nothing is committed, and the run bars word this text in the
   *  user's language beside the diagnostics. The same lifecycle as `diagnostics`; `null`
   *  otherwise. Session-only, never serialized. */
  stepError: string | null
  /** #477 — the engine's per-Gate execution evidence of the same step
   *  (`StepReport.gates`): the Gate's state LED and the Inspector's line read
   *  it; a Gate with no entry shows no LED (`off`). The same lifecycle as
   *  `notices`: set at a commit, cleared by Reset, a graph edit, a document
   *  change and a snapshot restore (a snapshot carries no report). */
  gates: GateStatus[]
  /** SEMANTICS-E.md §E17 — the moves of the last committed step that are not shown (an amount
   *  at or under the display threshold has no event), and the net change of each Pool one of
   *  them reached: the run bars' line and the Pool's panel read it. Empty for a step whose
   *  every move is shown. The same lifecycle as `gates`. */
  smallMoves: SmallMoves

  /** why the current graph cannot be initialised for a run (`initSim` threw —
   *  e.g. a Pool whose `initial` / `capacity` is negative or non-finite, which
   *  a hand-edited or legacy file can carry), or `null`. Worked out with the
   *  refusal lists (`refusalState()`): the store's first state (a reload),
   *  `reset()`, `restoreSnapshot()` and the first `head()`. While set, Play,
   *  Step and Monte Carlo do not start, a Workspace's saved run position is
   *  not taken, and the run bars and the Monte Carlo dialog show the reason —
   *  the engine's own diagnostic text. Session-only, never serialized. Before this, the
   *  throw escaped through the graph store's subscriber list, so every
   *  subscriber registered after the sim store (Monte-Carlo staleness, the
   *  project `dirty` flag) silently missed that graph change. */
  initError: string | null

  /** issue #471 (Deploy 2, F1) — the Converter groups the engine refuses to
   *  run: a split that rejoins (two forward paths from one router meeting
   *  again at a later Gate or Converter), in every model version. Computed
   *  with `initError` from the graph on every simulation-relevant change
   *  (`refusedGroups`, the same classification `step` applies). While the
   *  list is not empty, Play, Step and Monte Carlo do not start; the run bars
   *  show one line with the first group's split and join and a way to select
   *  the split; every member shows the warning outline; the Inspector shows
   *  the line for a selected member. Editing, saving and sharing are
   *  unaffected. Session-only, never serialized. */
  refusals: ConverterGroup[]

  /** loop-model/3 (SEMANTICS-M3.md §M3-4, D1) — the kind findings that refuse
   *  the run: a conflict, a not-computable or a broken balance where a
   *  conserved kind is involved. Computed with `refusals` from the graph and
   *  its kinds table on every simulation-relevant change; `step` refuses with
   *  the same list. `[]` for a document with no conserved kind. */
  kindRefusals: KindFinding[]
  /** loop-model/5 (SEMANTICS-M5.md §M5-5) — the table lines that refuse the run,
   *  worded by the run bars. Play, Step and Monte Carlo do not start. */
  timetableRefusals: TimetableFinding[]
  /** loop-model/6 (SEMANTICS-M6.md §M6-3) — the rules that refuse the run, before Play */
  runRefusals: RunFinding[]
  /** #856 — the lines whose flow the engine would run as 1 in place of what it says (`flowFindings`),
   *  conserved or not; `step` refuses with the same list. Play, Step and Monte Carlo do not start. */
  flowRefusals: FlowFinding[]
  /** loop-model/3 (§M3-5, L1) — the committed step's boundary outflow by kind
   *  (`StepReport.boundaryOutflow`); `[]` without a kinds table. Same
   *  lifecycle as `gates`. */
  boundaryOutflow: BoundaryOutflow[]

  /** docs/simulation-playback-ordering.md §PBO5 — true once the last
   *  `STEADY_N` consecutive committed steps have a pairwise-ε-equal Pool vector
   *  AND edge-flow vector AND each carries positive flow. Session-only,
   *  presentation-only: read by the PlayBar "Steady state — flows continue"
   *  chip; never serialized, no digest / undo / autosave effect. Cleared on
   *  reset / snapshot restore / graph edit / seed change. */
  steadyState: boolean
  /** #537 — the pause auto-play made at the run's first stop of a core process
   *  (`model/runGuide.ts`), kept in the run row until Reset; null when none */
  autoPause: AutoPause | null

  /** docs/large-graph-readability.md §LGR6-cues — the opt-in Activity overlay's
   *  history: a ring buffer (OLDEST first, ≤ 8 entries) of the ids that were
   *  `effective` on each committed step — fired node ids + `events` edge ids +
   *  `stateEvents` edge ids. Accumulates on Step / Play; HELD on pause / end;
   *  emptied on sim Reset and on a graph reload. View-only, never serialized
   *  (§LGR3.4). (There is no "seek" today; a future jump-to-step must clear it.) */
  activitySteps: string[][]

  series: { step: number; values: SimValues; timetableLines?: TimetableLineReport[]; runs?: RunGroupReport[] }[]

  /** which series the timeline plots — the three-state model of
   *  `docs/timeline-series-contract.md` §3: `'auto'` (the automatic default; the
   *  file has no field), `'all'` (every series, future ones included), or an
   *  explicit sorted list of Pool AND Register ids. Applied from
   *  `recommendedRunConfig.timelineSeries` on document / template load; a legend
   *  toggle updates it in place. The current value is also restored across a
   *  plain reload via the `localStorage` autosave record (seeded here by
   *  `bootTimelineSeries()`, written back by `setAutosaveTimelineSeries`).
   *  UI-only — never in the GraphDoc, the loop-revision/* digest, undo, or
   *  `simulationRev`, and distinct from the Monte-Carlo `tracked` list. */
  timelineSeries: TimelineSeries

  // ── playback state machine (docs/simulation-playback.md) ──────────────
  /** monotonic, session-scoped; bumped on every committed-state replacement
   *  (settle / reset / restoreSnapshot). Never serialised (PB-INV-19). */
  commitEpoch: number
  /** a minimal public view of the in-flight transition (Slice 2 grows this) */
  /** a READ-ONLY view of the in-flight transition for the Slice 2 choreography
   *  layer — the state machine never reads it back. */
  transition:
    | {
        fromStep: number
        /** animation progress ∈ [0, 1] on the beat axis (§PB2.1) */
        tau: number
        /** which beat the τ is in — an observable DOM tell for tests (§PB2.1) */
        phase: PlaybackPhase
        /** summed resource amount per edge for THIS step (settle has not run) */
        flowByEdge: Record<string, number>
        /** raw transfers for the breakdown (§PB4.5) */
        events: FlowEvent[]
        /** state-edge effects for THIS step */
        stateEvents: StateEvent[]
        /** docs/simulation-playback-ordering.md §PBO2 — edgeId → the fraction of
         *  τ at which this edge's cue begins (∈ [0, STAGGER_SPAN]); its LOCAL τ
         *  is `(tau − onset) / (BEAT_SETTLE − onset)`. Computed ONCE per
         *  transition from the step-start graph snapshot; carried by reference
         *  across every τ tick (PBO-INV-7). */
        onsetByEdge: Record<string, number>
        /** count of non-empty onset buckets this step (observable for tests) */
        bucketCount: number
        /** issue #330 PR 3 — what this step draws (./playbackTier, §PB6.1):
         *  read once when the step starts; Step is always `full` */
        tier: PlaybackTier
        /** issue #330 PR 3 — the display profile (./playbackTier), fixed when
         *  the step starts, so a rotation or resize mid-step changes nothing */
        profile: PlaybackProfile
      }
    | null
  /** id of the current preparedTransition, or null (§PB7.3) */
  activeTransitionId: number | null
  /** id of the most recent transition that `commitPrepared` committed (§PB7.7) */
  lastSettledTransitionId: number | null

  play: () => void
  pause: () => void
  stepOnce: () => void
  reset: () => void
  /** replace the head with a verified snapshot (Workspace Import, SEMANTICS-W.md
   *  §W5 / D1). Always lands paused / ended — never running, never a timer. Does
   *  NOT touch the graph store, so it triggers no `simulationRev` bump.
   *  A snapshot is a valid head only for a graph the engine can initialise: for
   *  one it cannot, the snapshot is not taken (only its seed is kept), the head
   *  is the reset one with `initError` set, and this returns `false`. */
  restoreSnapshot: (snap: SimSnapshot) => boolean
  setSpeed: (ms: number) => void
  setSeed: (seed: number) => void
  /** flip one Pool or Register in the drawn set. `shownIds` is the RESOLVED
   *  drawn set (`resolveTimelineSeries`) the flip starts from. Always stores an
   *  explicit sorted list — re-selecting every series is an explicit choice of
   *  the current ids, never `'all'` (contract §6.1). Returns `false`, changing
   *  and writing nothing, when the flip would leave no series (§6.2). A legend
   *  action only — no GraphDoc / undo / digest effect. */
  toggleTimelineSeries: (id: string, shownIds: readonly string[]) => boolean
  /** set the visible-series selection: `'auto'`, `'all'`, or an id list
   *  (sorted + de-duped; unknown ids are kept verbatim and simply not drawn).
   *  `undefined` / an empty list mean `'auto'`. Any unknown shape is read through
   *  `readTimelineSeries`, so a caller cannot put a value the model does not
   *  have into the store. Writes the autosave record (a USER action — the load
   *  paths must not come through here; see `docs/timeline-series-contract.md`
   *  §3.2). */
  setTimelineSeries: (v: TimelineSeries | readonly string[] | undefined) => void
  /** the LOAD-path twin of `setTimelineSeries` (`docs/timeline-series-contract.md`
   *  §3.2): seeds the selection from a file's `recommendedRunConfig.timelineSeries`
   *  of unknown shape — same `readTimelineSeries` rule — but flushes NO autosave
   *  of its own. The document load that called it has already scheduled the
   *  debounced graph save, and that save carries this value. Every document /
   *  template / Workspace / Share / revision load must come through here, never
   *  through `setTimelineSeries`. */
  hydrateTimelineSeries: (v: unknown) => void

  /** §PB2.7 — PURE: compute the next step; commit nothing, mint no id, move no
   *  counter. Repeat calls return a fully-identical result. */
  prepareTransition: () => PreparedResult
  /** §PB2.7 — the one impure step: give a `PreparedResult` a fresh
   *  `transitionId`, mark it the active transition, and (in dev) freeze it so
   *  the animation layer cannot mutate `toState` / `derived`. */
  armPrepared: (r: PreparedResult) => PreparedTransition
  /** §PB7.7 — the fixed decision ladder; one atomic commit on success. */
  commitPrepared: (p: PreparedTransition) => CommitResult
  /** §PB2.8 — the tokenless immediate path: `armPrepared(prepareTransition()) →
   *  commitPrepared`, no animation. NOT used by the Step / Play UI (both go
   *  through the choreography). For Monte-Carlo / Predict / engine tests. */
  advance: () => CommitResult
}

export type SimSnapshot = {
  /** null ⇒ keep the current seed */
  seed: number | null
  step: number
  ended: boolean
  values: SimValues
  fired: string[]
  triggerQueue: TriggerQueueEntry[]
  stateEvents: StateEvent[]
  series: { step: number; values: SimValues; timetableLines?: TimetableLineReport[] }[]
}

// ── module-private scheduler state (not in the store; disposable) ─────────
let rafId: number | undefined
let nextTransitionId = 1
let prepared: PreparedTransition | null = null
let tauStartedAt = 0
// §PBO5 — the last ≤ STEADY_N committed samples. Module-private (only the
// derived `steadyState` boolean is reactive). A prepared step that fails the
// commit ladder never enters this window.
let steadyWindow: SteadySample[] = []

// #537 — auto-play pauses once per run, at the first step on which a core process (a stage
// marked `pauseOnStop`) is in a run-rule group held "stopped" for lack of supply or of room.
// `pauseSpent` is set by that first stop whether auto-play was running or the reader stepped
// by hand: a stop already seen does not pause Play later, and the later stops of the run
// stay in the run notices. Reset (and a restored head) clear it.
export type AutoPause = { step: number; stage: string; cause: 'supply' | 'room'; pool: string | null }
let pauseSpent = false
let coreCache: { rev: number; ids: string[] } | null = null
const coreStages = (g: ReturnType<typeof useGraphStore.getState>): string[] => {
  if (coreCache?.rev !== g.simulationRev) coreCache = { rev: g.simulationRev, ids: pauseStages(g.nodes) }
  return coreCache.ids
}

const now = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()
const isHidden = (): boolean =>
  typeof document !== 'undefined' && document.hidden === true
const reducedMotion = (): boolean =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches === true
const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n)
/** the mobile view/run layout right now (the one query, src/ui/media.ts) */
const isPhoneLayout = (): boolean =>
  typeof matchMedia !== 'undefined' && matchMedia(MOBILE_MEDIA_QUERY).matches === true

/** recursively `Object.freeze` a plain-data value (dev only) so a bug that
 *  mutates `prepared.toState` / `prepared.derived` throws instead of silently
 *  corrupting a committed state. */
function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k])
  }
  return v
}

export const useSimStore = create<SimStore>((set, get) => {
  const graph = () => useGraphStore.getState()
  /** loop-model/3 — the findings that refuse the run under the current kinds table */
  const kindRefused = () => refusingKindFindings(graph().nodes, graph().edges, graph().kinds, graph().modelVersion, graph().time)
  /** loop-model/5 — the findings that refuse the run under the current tables */
  /** loop-model/6 — the findings that refuse the run under the current rules */
  const ruleRefused = () => (hasRunRules(graph().modelVersion) ? runFindings(graph().nodes, graph().edges, graph().timetables, graph().kinds, graph().time, graph().modelVersion) : [])
  const tableRefused = () => (hasTimetables(graph().modelVersion) ? timetableFindings(graph().nodes, graph().edges, graph().timetables, graph().kinds, graph().time) : [])
  /** review S2 (Lumi, 2026-11-21) — every reason the open document cannot run,
   *  worked out in this one place: the store's first state (a reload), `reset()`,
   *  `restoreSnapshot()` and the first Step or Play (`head()`) all take it from
   *  here, so the run bars, the Monte Carlo dialog and Monte Carlo's own guard
   *  agree from the first frame. Before, a reload began with four empty lists
   *  until a reset, and `head()` left the run rule's out.
   *  `initError` too (review, Lumi 2026-11-21): a reload began without it, so
   *  the run bar named no reason and Monte Carlo started and failed. A caller
   *  that has just initialised the graph passes its own answer. */
  const refusalState = (initError: string | null = safeInit(graph().nodes).error) => ({
    initError,
    refusals: refusedGroups(graph().nodes, graph().edges),
    kindRefusals: kindRefused(),
    timetableRefusals: tableRefused(),
    runRefusals: ruleRefused(),
    flowRefusals: flowFindings(graph().nodes, graph().edges, graph().kinds, graph().time, graph().modelVersion),
  })

  // §PB6 — τ maps to this wall-clock span. Reduced motion does NOT get its own
  // (shorter) span here: instead `loop()` drives an RM transition straight to
  // `settle` with no τ ramp at all (§PB9 — no artificial wait), so this is only
  // ever the full-motion pacing.
  const beatDuration = (): number => Math.max(get().speedMs, PLAYBACK_MIN_MS)

  /** `initSim` that never throws: a graph the engine refuses to initialise
   *  (negative / non-finite Pool `initial` or `capacity`) yields an EMPTY head
   *  plus the engine's diagnostic in `error`, which callers surface as
   *  `initError` instead of letting it escape into a store subscriber. */
  const safeInit = (nodes: ReturnType<typeof graph>['nodes']): { init: SimState; error: string | null } => {
    try {
      // loop-model/4 — a Pool authored in a unit starts at its engine value
      return { init: initSim(nodes, { kinds: graph().kinds, time: graph().time }), error: null }
    } catch (e) {
      return {
        init: { step: 0, values: {}, ended: false, fired: [], triggerQueue: [] },
        error: e instanceof Error ? e.message : String(e),
      }
    }
  }

  /** Current sim head, seeding an initial state on first use. */
  const head = (): SimState => {
    const s = get()
    if (s.values)
      return {
        step: s.stepIndex,
        values: s.values,
        ended: s.status === 'ended',
        fired: s.firedNodeIds,
        triggerQueue: s.triggerQueue,
      }
    const { init, error } = safeInit(graph().nodes)
    set({ values: init.values, stepIndex: 0, triggerQueue: [], series: [{ step: 0, values: init.values }], ...refusalState(error) })
    return init
  }
  /** #471 — Play / Step do not start while a group is refused (see `refusals`)
   *  or a kind finding refuses the run (loop-model/3, see `kindRefusals`) */
  const refused = () => get().initError != null || get().refusals.length > 0 || get().kindRefusals.length > 0 || get().timetableRefusals.length > 0 || get().runRefusals.length > 0 || get().flowRefusals.length > 0

  const deriveFrom = (r: StepResult): PreparedResult['derived'] => {
    const g = graph()
    const activeByEdge: Record<string, number> = {}
    const arrived = new Set<string>()
    const kindOf = new Map(g.nodes.map((n) => [n.id, n.data.kind]))
    for (const ev of r.report.events) {
      activeByEdge[ev.edgeId] = (activeByEdge[ev.edgeId] ?? 0) + ev.amount
      if (kindOf.get(ev.to) === 'pool') arrived.add(ev.to)
    }
    return {
      activeByEdge,
      events: [...r.report.events],
      firedNodeIds: [...r.report.fired],
      activatedNodeIds: [...r.report.activated],
      stateEvents: [...r.report.stateEvents],
      arrivedPoolIds: [...arrived],
      triggerQueue: [...r.state.triggerQueue],
      diagnostics: [...new Set(r.report.diagnostics)],
      notices: [...r.report.notices],
      timetableLines: [...(r.report.timetableLines ?? [])],
      runs: [...(r.report.runs ?? [])],
      gates: [...r.report.gates],
      smallMoves: smallMovesOf(r.report.moves, (id) => kindOf.get(id) === 'pool'),
      boundaryOutflow: [...(r.report.boundaryOutflow ?? [])],
    }
  }

  /** §PB2.7 — PURE. No `set`, no id, no counter; repeat calls are identical. */
  const prepareTransition = (): PreparedResult => {
    const g = graph()
    const h = head()
    const r = step(g.nodes, g.edges, h, get().seed, g.modelVersion, { kinds: g.kinds, time: g.time, timetables: g.timetables })
    return {
      fromStep: h.step,
      expectedCommitEpoch: get().commitEpoch,
      expectedSimulationRev: g.simulationRev,
      expectedSeed: get().seed,
      toState: r.state,
      derived: deriveFrom(r),
    }
  }

  /** §PB2.7 — the one impure step: mint an id, mark active, freeze in dev so the
   *  animation layer cannot mutate `toState` / `derived`. */
  const armPrepared = (r: PreparedResult): PreparedTransition => {
    const armed: PreparedTransition = { ...r, transitionId: nextTransitionId++ }
    set({ activeTransitionId: armed.transitionId })
    if (import.meta.env.DEV) deepFreeze(armed)
    return armed
  }

  const commitPrepared = (p: PreparedTransition): CommitResult => {
    // §PB7.7 — the fixed order; stop at the first match.
    if (p.transitionId === get().lastSettledTransitionId) return 'already-settled'
    if (p.transitionId !== get().activeTransitionId) return 'stale'
    const g = graph()
    if (
      p.expectedCommitEpoch !== get().commitEpoch ||
      p.expectedSimulationRev !== g.simulationRev ||
      p.expectedSeed !== get().seed ||
      p.fromStep !== get().stepIndex
    ) {
      return 'stale'
    }
    // §PBO5 — the steady-state verdict for the step about to commit. Computed as
    // a CANDIDATE here; `steadyWindow` is only replaced on the `'committed'`
    // path below, so a step that never commits never enters the window.
    // #869 / #887 — a step the engine refused moved nothing: it is not a sample of a steady run
    const nextWindow = refusedWhole(p) ? steadyWindow : [
      ...steadyWindow,
      {
        step: p.toState.step,
        pools: p.toState.values,
        flow: flowTotals(p.derived.events), // raw Σ FlowEvent.amount per edge
      } satisfies SteadySample,
    ].slice(-STEADY_N)
    const nextSteadyState = refusedWhole(p) ? false : isSteady(nextWindow)

    // #537 — the run's first stop of a core process: a pause when auto-play is running
    let pause: AutoPause | null = null
    if (!pauseSpent) {
      const core = coreStages(g)
      const r = core.length === 0 ? undefined : p.derived.runs.find((x) => x.state === 'stopped' && (x.cause === 'supply' || x.cause === 'room') && x.members.some((m) => core.includes(m)))
      if (r) {
        pauseSpent = true
        if (get().status === 'running') {
          const n = p.derived.notices.find((x) => x.kind === 'runHeld' && x.group === r.members[0]) as { limit?: { pool: string } | null } | undefined
          const stage = (g.nodes.find((x) => x.id === r.decidedBy)?.data as { label?: string } | undefined)?.label ?? r.decidedBy
          pause = { step: p.toState.step, stage, cause: r.cause as 'supply' | 'room', pool: n?.limit?.pool ?? null }
        }
      }
    }

    // one atomic transaction (§PB1.2 / PB-INV-2). `p.toState` / `p.derived` are
    // frozen (dev); everything is copied by value / reference into fresh fields.
    set((s) => ({
      values: p.toState.values,
      stepIndex: p.toState.step,
      steadyState: nextSteadyState,
      triggerQueue: [...p.toState.triggerQueue],
      activeByEdge: { ...p.derived.activeByEdge },
      firedNodeIds: [...p.derived.firedNodeIds],
      activatedNodeIds: [...p.derived.activatedNodeIds],
      stateEvents: [...p.derived.stateEvents],
      arrivedPoolIds: [...p.derived.arrivedPoolIds],
      diagnostics: [...p.derived.diagnostics], // #396 — this step's, replacing the last step's
      notices: [...p.derived.notices],
      stepError: null,
      gates: [...p.derived.gates],
      smallMoves: p.derived.smallMoves,
      boundaryOutflow: [...p.derived.boundaryOutflow],
      // §LGR6-cues — this committed step's `effective` id set, appended to the
      // trailing Activity-overlay window (fired nodes + resource-edge ids from
      // `events` + state-edge ids from `stateEvents`).
      activitySteps: [
        ...s.activitySteps,
        [
          ...new Set<string>([
            ...p.derived.firedNodeIds,
            ...Object.keys(p.derived.activeByEdge),
            ...p.derived.stateEvents.map((e) => e.edgeId),
          ]),
        ].sort(),
      ].slice(-ACTIVITY_WINDOW),
      // a `stop` table ends the run without consuming the step: no new point
      series:
        p.toState.step === p.fromStep
          ? s.series
          : [...s.series, { step: p.toState.step, values: p.toState.values, ...(p.derived.timetableLines.length > 0 ? { timetableLines: p.derived.timetableLines } : {}), ...(p.derived.runs.length > 0 ? { runs: p.derived.runs } : {}) }].slice(-MAX_SERIES),
      // #869 / #887 — a step the engine refused stops Play, whatever the reason: the next beat
      // would only be refused again. Step stays, with the diagnostics shown
      status: p.toState.ended ? 'ended' : pause || refusedWhole(p) ? 'paused' : s.status === 'idle' ? 'paused' : s.status,
      autoPause: pause ?? s.autoPause,
      commitEpoch: s.commitEpoch + 1,
      lastSettledTransitionId: p.transitionId,
      activeTransitionId: null,
      transition: null,
    }))
    steadyWindow = nextWindow // reached only on a successful commit
    return 'committed'
  }

  /** #869 — `prepareTransition` that never throws. An error the engine raised (one no refusal
   *  covers) stops the run: Play pauses, nothing is committed, the step and the values stay, and
   *  `stepError` carries the text the run bars word. `null` then. */
  const safePrepare = (): PreparedResult | null => {
    try {
      return prepareTransition()
    } catch (e) {
      set((s) => ({
        status: s.status === 'running' ? 'paused' : s.status,
        stepError: e instanceof Error ? e.message : String(e),
        diagnostics: [],
        notices: [],
      }))
      return null
    }
  }

  /** legacy immediate path (§PB2.8) — Step-from-idle and tests. */
  const advance = (): CommitResult => {
    const prep = safePrepare()
    if (prep === null) return 'failed'
    const p = armPrepared(prep)
    const r = commitPrepared(p)
    if (r !== 'committed') set({ activeTransitionId: null }) // no leak on a raced call
    return r
  }

  // ── the rAF scheduler ─────────────────────────────────────────────────
  const stopLoop = () => {
    if (rafId != null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(rafId)
    rafId = undefined
  }

  /** §PB7.1 — tear down the in-flight transition without committing it: kill the
   *  rAF, drop the prepared payload, clear the active id. Called by every
   *  committed-state replacement (reset / restoreSnapshot / the simulationRev
   *  subscription) BEFORE the state swap, so a graph edit cancels playback
   *  immediately — it does not wait for the next settle. */
  const discardTransition = () => {
    stopLoop()
    prepared = null
    set({ activeTransitionId: null, transition: null })
  }

  /** prepare + arm + start the τ clock for ONE step's choreography. Used by both
   *  UI Step (one-shot) and Play (the loop re-calls it after each settle). It
   *  does not decide whether to continue — the loop does, gated on `status`. */
  const beginTransition = (tier: PlaybackTier) => {
    if (get().status === 'ended' || isHidden() || get().activeTransitionId != null) return
    const prep = safePrepare()
    if (prep === null) return // #869 — the run stopped; `stepError` says why
    const p = armPrepared(prep)
    prepared = p
    tauStartedAt = now()
    // docs/simulation-playback-ordering.md §PBO1/§PBO2 — derive the ordered
    // cascade schedule ONCE from the step-start graph snapshot. The immediate
    // `advance()` path (Monte-Carlo / tests) has no animation and skips this.
    const g0 = graph()
    const { onsetByEdge, bucketCount } = computeStagger(g0.nodes, g0.edges, p.derived.events)
    set({
      transition: {
        fromStep: p.fromStep,
        tau: 0,
        phase: phaseOf(0),
        flowByEdge: { ...p.derived.activeByEdge },
        events: p.derived.events,
        stateEvents: p.derived.stateEvents,
        onsetByEdge,
        bucketCount,
        tier,
        // the phone layout's fewer moving elements (docs/mobile.md §MV4);
        // reduced motion keeps its own static form on either layout (§PB9)
        profile: isPhoneLayout() && !reducedMotion() ? 'phone' : 'desktop',
      },
    })
  }

  /** run the ladder for the in-flight transition, then FULLY tear down. A
   *  non-`committed` result (stale / already-settled) also drops the run out of
   *  auto-Play — the user re-presses Play (Round 2 §2). */
  const settleActive = () => {
    const p = prepared
    prepared = null
    const res = p ? commitPrepared(p) : 'stale'
    if (res !== 'committed') {
      stopLoop()
      set((s) => ({
        activeTransitionId: null,
        transition: null,
        status: s.status === 'running' ? 'paused' : s.status,
      }))
    }
    // on 'committed', commitPrepared already cleared active/transition + set
    // status (ended / paused / running). The loop's next tick begins t+2.
  }

  /** drive the current transition straight to `settle` (Step / fast-forward). */
  const forceSettleCurrent = () => {
    if (get().activeTransitionId == null || !prepared) return
    set((s) => ({ transition: s.transition ? { ...s.transition, tau: 1, phase: 'arrive' as const } : null }))
    settleActive()
  }

  const loop = () => {
    rafId = undefined

    // §PB8.3 — while hidden: freeze in place. Do NOT advance τ, settle, or
    // prepare. Keep the rAF armed so the first visible tick catches the gap.
    if (isHidden()) {
      if ((get().status === 'running' || get().activeTransitionId != null) && typeof requestAnimationFrame !== 'undefined') {
        rafId = requestAnimationFrame(loop)
      }
      return
    }

    const s = get()
    if (s.activeTransitionId != null && prepared) {
      // §PB9 — reduced motion: no τ ramp. The remaining beats collapse and this
      // transition settles on THIS tick. `Math.max` still applies, so τ only
      // ever moves forward: toggling RM mid-`travel` finishes the *current*
      // transition once (same `prepared`, same id) — never a rewind or restart.
      const wall = reducedMotion() ? 1 : (now() - tauStartedAt) / beatDuration()
      const tau = clamp01(Math.max(s.transition?.tau ?? 0, wall)) // monotonic (§PB6.2)
      if (tau >= BEAT_SETTLE) {
        settleActive() // §PB8.2 — a giant gap settles ONCE here; t+2 begins next tick
      } else {
        set((s) => ({ transition: s.transition ? { ...s.transition, tau, phase: phaseOf(tau) } : null }))
      }
    } else if (s.status === 'running') {
      // issue #330 PR 3 — Play reads the tier from the speed, once per step
      beginTransition(tierOf(s.speedMs))
    }

    if ((get().status === 'running' || get().activeTransitionId != null) && typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(loop)
    } else {
      stopLoop()
    }
  }

  const startLoop = () => {
    // resuming with an in-flight transition: rebase the wall clock so τ continues
    if (get().activeTransitionId != null && prepared) {
      tauStartedAt = now() - (get().transition?.tau ?? 0) * beatDuration()
    }
    if (rafId == null && typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(loop)
    }
  }

  return {
    status: 'idle',
    // docs/simulation-playback.md §PB6 — the per-step beat for normal playback
    // ONLY (never the engine / RNG / Monte-Carlo result). The slowest slider
    // stop (2400 ms/step, PlayBar.tsx SPEED_MAX) stays available for detailed
    // step-by-step observation or debugging, but is no longer the default: a
    // fresh document / template opening at the slowest possible speed reads
    // as sluggish for the common case (a large graph, or a many-run Monte
    // Carlo comparison like the gacha Template) where the point is to see
    // the aggregate result quickly, not linger on every single step. 600
    // ms/step is a brisk-but-still-followable middle ground — clearly on the
    // fast half of the 120–2400 range, but nowhere near instantaneous.
    speedMs: 600,
    seed: 1,
    stepIndex: 0,
    values: null,
    activeByEdge: {},
    firedNodeIds: [],
    activatedNodeIds: [],
    triggerQueue: [],
    stateEvents: [],
    arrivedPoolIds: [],
    diagnostics: [],
    notices: [],
    stepError: null,
    gates: [],
    smallMoves: NO_SMALL_MOVES,
    boundaryOutflow: [],
    // review S2 — the booted document's refusals and `initError`, as a reset
    // would give them (`values` stays `null` until first use, as before)
    ...refusalState(),
    activitySteps: [],
    steadyState: false,
    autoPause: null,
    series: [],
    // seeded from the autosave record (serialize.ts) so a plain reload keeps the
    // Timeline legend's visible set; 'auto' when the record has none.
    timelineSeries: bootTimelineSeries(),
    commitEpoch: 0,
    transition: null,
    activeTransitionId: null,
    lastSettledTransitionId: null,

    prepareTransition,
    armPrepared,
    commitPrepared,
    advance,

    play: () => {
      // issue #419 item 1 — an ended run does not resume: Play at `ended` is a
      // no-op (the run bars' Replay calls `reset()` first, as before). Without
      // this the status flipped to `running` and `head()` then read `ended`
      // from the status, so the loop stepped the economy past the End.
      if (get().status === 'ended') return
      head()
      if (refused()) return // the graph cannot be initialised or is refused — see `initError` / `refusals`
      set({ status: 'running' })
      startLoop()
    },

    pause: () => {
      stopLoop()
      set((s) => (s.status === 'running' ? { status: 'paused' } : {}))
    },

    stepOnce: () => {
      // §PB3.1 / PB3.3 — the UI Step uses the SAME choreographed one-step path
      // as Play (prepare → depart → travel → arrive → settle), it just does not
      // continue to the next transition. Only Play's loop continues.
      if (get().activeTransitionId != null && prepared) {
        forceSettleCurrent() // Step during a paused transition ⇒ finish it now
        return
      }
      if (get().activeTransitionId != null) set({ activeTransitionId: null })
      if (get().status === 'running') return // Step is disabled while Play runs
      head()
      if (refused()) return // the graph cannot be initialised or is refused — see `initError` / `refusals`
      // issue #330 PR 3 — Step always draws the full tier (§PB6.1)
      beginTransition('full')
      if (get().activeTransitionId == null) return // #869 — the engine threw; `stepError` says why
      if (typeof requestAnimationFrame === 'undefined' || reducedMotion()) {
        // no animation clock (SSR / vitest), or reduced motion ⇒ a Step's
        // one-step choreography settles instantly (§PB9 — no artificial wait).
        set((s) => ({ transition: s.transition ? { ...s.transition, tau: 1, phase: 'arrive' as const } : null }))
        settleActive()
      } else {
        startLoop()
      }
    },

    reset: () => {
      discardTransition()
      steadyWindow = [] // §PBO5 — covers Reset, setSeed (calls reset), and every
      // graph edit / template load (the simulationRev subscription calls reset)
      pauseSpent = false // #537 — a new run pauses again at its first core stop
      const { init, error } = safeInit(graph().nodes)
      set((s) => ({
        status: 'idle',
        stepIndex: 0,
        values: init.values,
        activeByEdge: {},
        firedNodeIds: [],
        activatedNodeIds: [],
        triggerQueue: [],
        stateEvents: [],
        arrivedPoolIds: [],
        diagnostics: [], // #396 — Reset, a graph edit and a document change leave none behind
        notices: [],
        stepError: null,
        gates: [],
        smallMoves: NO_SMALL_MOVES,
        boundaryOutflow: [],
        ...refusalState(error),
        activitySteps: [],
        steadyState: false,
        autoPause: null,
        series: [{ step: 0, values: init.values }],
        commitEpoch: s.commitEpoch + 1,
        lastSettledTransitionId: null,
      }))
    },

    restoreSnapshot: (snap) => {
      // review `initError` (Lumi, 2026-11-21) — a saved run position is a valid head
      // only for a graph the engine can initialise. For one it cannot (a Workspace
      // saved from it, or edited outside the app) the snapshot is not taken: the
      // head is the reset one, `initError` names the reason, and nothing steps.
      // Before, the snapshot cleared `initError`, and Step and Play ran the refused
      // graph from the saved values until a Reset showed the reason again.
      if (safeInit(graph().nodes).error != null) {
        get().reset()
        if (snap.seed != null) set({ seed: snap.seed }) // the seed is a setting, not run state
        return false
      }
      discardTransition()
      steadyWindow = [] // §PBO5 — a restored head starts a fresh window
      // #537 — a restored head is past its steps: whether a core process stopped among them
      // is not known, so the run may pause at the next one it meets
      pauseSpent = false
      set((s) => ({
        status: snap.ended ? 'ended' : 'paused',
        stepIndex: snap.step,
        values: snap.values,
        steadyState: false,
        autoPause: null,
        firedNodeIds: snap.fired,
        // a Workspace snapshot carries `fired` only — no `activated`. The
        // `evaluated` cue simply re-derives on the next Step (§LGR5.1).
        activatedNodeIds: [],
        triggerQueue: snap.triggerQueue,
        stateEvents: snap.stateEvents,
        // exactly the file's (validated) history — never fabricated. The chart
        // handles an empty list; the next Step / Reset rebuilds it.
        series: snap.series,
        activeByEdge: {},
        arrivedPoolIds: [],
        diagnostics: [], // #396 — a snapshot carries no step report
        notices: [],
        stepError: null,
        gates: [],
        smallMoves: NO_SMALL_MOVES,
        boundaryOutflow: [],
        // the graph initialises (checked above), so `initError` is null; a refused
        // shape stays refused: a restored head does not step
        ...refusalState(null),
        activitySteps: [],
        commitEpoch: s.commitEpoch + 1,
        lastSettledTransitionId: null,
        ...(snap.seed != null ? { seed: snap.seed } : {}),
      }))
      return true
    },

    setSpeed: (ms) => {
      // §PB6.2 — reject 0 / NaN / ∞ / negative; keep the current value.
      if (!Number.isFinite(ms) || ms <= 0) return
      set({ speedMs: ms })
      // re-rate the in-flight transition: keep τ, change only its rate.
      if (get().activeTransitionId != null) {
        tauStartedAt = now() - (get().transition?.tau ?? 0) * beatDuration()
      }
    },

    // SEMANTICS-B1.md §B1.3: accept a finite integer, normalise into uint32.
    // NaN / Infinity / fractional are rejected (previous seed kept). Changing
    // the seed changes the whole random trajectory, so the run restarts.
    setSeed: (raw) => {
      if (!Number.isInteger(raw)) return
      const seed = raw >>> 0
      if (seed === get().seed) return
      set({ seed })
      get().reset()
    },

    toggleTimelineSeries: (id, shownIds) => {
      // The caller passes the RESOLVED drawn set (`resolveTimelineSeries`), so a
      // flip from `auto` works on the capped eight, not on every id, and a flip
      // from `'all'` on every current id.
      const list = [...new Set(shownIds)]
      const i = list.indexOf(id)
      if (i >= 0) list.splice(i, 1)
      else list.push(id)
      // docs/timeline-series-contract.md §6.2 — at least one series while one
      // is eligible. Refused here, in the one place both the legend chip and
      // the selector checkbox go through, so they cannot disagree.
      if (list.length === 0) return false
      // §6.1 (decided 2026-10-01): re-selecting every series is an EXPLICIT
      // choice of the series that exist now — it never collapses to `'all'`.
      // `'all'` (future series included) is reached only through the named
      // "show all" action, i.e. `setTimelineSeries('all')`.
      const next = list.sort()
      set({ timelineSeries: next })
      setAutosaveTimelineSeries(next) // ride the autosave record so a reload keeps it
      return true
    },

    setTimelineSeries: (v) => {
      const next = readTimelineSeries(v)
      set({ timelineSeries: next })
      setAutosaveTimelineSeries(next)
    },

    hydrateTimelineSeries: (v) => {
      const next = readTimelineSeries(v)
      set({ timelineSeries: next })
      seedAutosaveTimelineSeries(next) // no flush — the load's own debounced save carries it
    },
  }
})

// #878 — a new, empty document (File ▸ New, Delete work data, a temporary session started empty)
// shows the automatic series choice. Only the state: `newGraph` has already reset the autosave copy
// and its own save writes it (no extra write here, `docs/timeline-series-contract.md` §3.2).
setNewDocumentTimelineSeriesSink(() => {
  if (useSimStore.getState().timelineSeries !== 'auto') useSimStore.setState({ timelineSeries: 'auto' })
})

// Any simulation-relevant graph change stops the timer and returns to step 0,
// so a run is never observed against a graph it did not come from.
let lastRev = useGraphStore.getState().simulationRev
useGraphStore.subscribe((g) => {
  if (g.simulationRev !== lastRev) {
    lastRev = g.simulationRev
    useSimStore.getState().reset()
  }
})
