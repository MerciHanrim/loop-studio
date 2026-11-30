import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useStore,
  useStoreApi,
  type EdgeProps,
} from '@xyflow/react'
import { useLocaleDirection, useT } from '../../i18n'
import type { ContentDir } from '../../i18n/contentDirection'
import { chipUnits } from '../../model/engineValues'
import { hasTimetables } from '../../model/modelVersion'
import { timetableRef } from '../../model/timetable'
import { useGraphStore } from '../../store/graphStore'
import { BEAT_ARRIVE, BEAT_DEPART_END, BEAT_SETTLE, useSimStore, type PlaybackPhase } from '../../store/simStore'
import type { CueRole } from '../../store/playbackRank'
import { useUiStore } from '../../store/uiStore'
import { currentRouteGeneration, setRouteLabelSize, setRouteRunFormSize, useRouteInputs, type LabelSide } from '../../store/routeMap'
import { freeLinePoints, pointAlong } from './freeLine'
import { isReadEdge } from '../../model/readEdges'
import { ReadEdge } from './ReadEdge'
import { RouteBends } from './RouteBends'
import { EndGrips } from './EndGrips'
import type { EndMoveReason, EndMoveVerdict } from '../../model/endMove'
import type { PortEnd } from '../../model/ports'
import { isolateAuto } from '../../i18n/bidiIsolate'
import type { MessageKey } from '../../i18n'
import { useCanvasTheme, useIsMobile } from '../../ui/media'
import { LOD_L1_MIN, useLod } from '../lod'
import { useEdgeActivityOpacity } from '../frames/useActivityTint'
import { MAX_PLAYBACK_TOKENS } from './playback-caps'
import { useHeldBadgeBudget, usePlaybackTravelBudget } from './playbackBudget'
import { type BadgePlace, badgeBoxAt, badgeText, badgeWidth, labelUnderToken } from './playbackBadge'
import { badgeClearOfEnds } from './badgePlan'
import { badgePlaces, nodeBodyBox } from './badgePlanCache'
import { PlaybackBadge } from './PlaybackBadgeView'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { LoopEdgeData } from '../../model/types'
import { canonicalNumber } from '../../model/expr'
import { parseActivatorExpr, parseFlow, resolveParamRhs, type StateEvent } from '../../engine'
import { parseLabelExpr } from '../../engine/stateExpr'
import { EDGE_MARKER } from './edgeMarker'
import { accentMarkerId, runNeedsCase } from '../../ui/flowColour'
import { readAccent } from '../../model/model'
import { Icon } from '../../ui/icons'

const FALLBACK: LoopEdgeData = { kind: 'resource', flow: '1' }
// docs/visual-language.md §VL7.2 — the flow / condition chip shows at L2 and
// L1 (Lumi, 2026-10-20: a weight, a +1 or an end condition is what the model
// says, not decoration) and shrinks with the view like a name — no minimum
// size, no chip dropped for overlapping; it hides at L0. The edge class (solid
// vs dashed) and the direction marker are the §VL7.1 required set and are
// never hidden. A selected edge keeps its label at any zoom.
const LABEL_MIN_ZOOM = LOD_L1_MIN

// docs/simulation-playback.md Slice 2 — the token walks the `travel` beat of the
// τ axis. The store owns τ (Slice 1); this layer only reads it.
const PB_TRAVEL_START = 0.15
const PB_TRAVEL_END = 0.8

/** one `chipUnits` per graph, not one per connection: every edge renders with
 *  the same four inputs, and kinds resolve over the whole graph */
let chipUnitsMemo: { args: Parameters<typeof chipUnits>; value: ReturnType<typeof chipUnits> } | null = null
function chipUnitsOf(...args: Parameters<typeof chipUnits>): ReturnType<typeof chipUnits> {
  if (!chipUnitsMemo || args.some((a, i) => a !== chipUnitsMemo!.args[i])) chipUnitsMemo = { args, value: chipUnits(...args) }
  return chipUnitsMemo.value
}

const fmtAmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const fmtSigned = (n: number) => `${n > 0 ? '+' : ''}${fmtAmt(n)}`
/** docs/edge-routing.md §ER15.2 — what the run-form copy's numbers are filled
 *  with. A chip is capped at its `max-width` (index.css `.edge-label`: one line
 *  per row, `nowrap`, an ellipsis), so a number of any length, sign, decimal
 *  or language takes at most that width; a string longer than the cap reaches
 *  it in every row. Never shown. */
const RUN_FORM_FILL = `+${'8'.repeat(40)}`
/** §ER15.2 — a label beside its line hangs from its near edge, toward its side */
const SIDE_STEP: Record<LabelSide, { x: number; y: number; transform: string }> = {
  up: { x: 0, y: -1, transform: 'translate(-50%, -100%)' },
  down: { x: 0, y: 1, transform: 'translate(-50%, 0)' },
  left: { x: -1, y: 0, transform: 'translate(-100%, -50%)' },
  right: { x: 1, y: 0, transform: 'translate(0, -50%)' },
}
/** a running value change's chip shows the change it applied only when that
 *  says more than its set value (Lumi, 2026-10-21): `+n` / `−n` that moved the
 *  value by exactly n read as "+1 +1" — a second addition — so they show the
 *  set value alone (the run's own cue says it applied); an assignment (`= n`),
 *  a source-valued change (`±S`) or a change that differs shows both, apart:
 *  "=0 | Δ −14" */
const deltaRepeatsSet = (expr: string, delta: number): boolean => {
  const p = parseLabelExpr(expr)
  return p.ok && p.token === 'N' && p.op !== '=' && Math.abs(delta - (p.op === '+' ? p.n : -p.n)) < 1e-9
}

// A detached <path> reused to sample any `d` string at a length fraction. Works
// on a non-mounted element in every SVG-capable browser; `document`-guarded so
// SSR / jsdom never touch it.
let _pbPath: SVGPathElement | null = null
function pointOnPath(d: string, t: number): { x: number; y: number } {
  if (typeof document === 'undefined') return { x: 0, y: 0 }
  if (!_pbPath) _pbPath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  if (_pbPath.getAttribute('d') !== d) _pbPath.setAttribute('d', d)
  let len = 0
  try {
    len = _pbPath.getTotalLength()
  } catch {
    return { x: 0, y: 0 }
  }
  const p = _pbPath.getPointAtLength(Math.max(0, Math.min(1, t)) * len)
  return { x: p.x, y: p.y }
}
/** τ → position fraction along the edge: held at the source through `depart`,
 *  linear across `travel`, held at the target through `arrive` / `settle`. */
const travelFraction = (tau: number): number => {
  if (tau <= PB_TRAVEL_START) return 0
  if (tau >= PB_TRAVEL_END) return 1
  return (tau - PB_TRAVEL_START) / (PB_TRAVEL_END - PB_TRAVEL_START)
}

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

// docs/simulation-playback-ordering.md §PBO4 — the reduced-motion `emit` tell is
// a small triangle pointing from the source toward the target (a static shape,
// held for the committed step). Geometry, not hue — survives forced-colors.
function rmEmitTriangle(sx: number, sy: number, tx: number, ty: number): string {
  const ang = Math.atan2(ty - sy, tx - sx)
  const tip = [sx + Math.cos(ang) * 5.5, sy + Math.sin(ang) * 5.5]
  const bl = [sx + Math.cos(ang + 2.5) * 4.5, sy + Math.sin(ang + 2.5) * 4.5]
  const br = [sx + Math.cos(ang - 2.5) * 4.5, sy + Math.sin(ang - 2.5) * 4.5]
  return `${tip[0]},${tip[1]} ${bl[0]},${bl[1]} ${br[0]},${br[1]}`
}

/** docs/flow-colour-and-compact-nodes.md FC-4.3 — the neutral case of a path
 *  signal whose colour is under 3:1 on this theme's canvas: a line drawn under
 *  the signal, a little wider than it, with the signal's own width cut out of
 *  it, so only a thin rim shows on each side and the colour itself (drawn
 *  translucent) is never greyed. `kind` picks the signal's width (index.css). */
function RunCasePath({ d, kind }: { d: string; kind: 'path' | 'flash' | 'l0' | 'pulse' }) {
  const mask = `run-case-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  return (
    <g className={`run-case run-case--${kind}`} aria-hidden="true">
      <mask id={mask} maskUnits="userSpaceOnUse" x="-1000000" y="-1000000" width="2000000" height="2000000">
        <path className="run-case__outer" d={d} />
        <path className="run-case__inner" d={d} />
      </mask>
      <path className="run-case__rim" d={d} mask={`url(#${mask})`} />
    </g>
  )
}

/** the case of a ring cue: the same ring under it, wider, in the neutral case
 *  colour, playing the same keyframes (index.css) */
const RunCaseRing = ({ role, cx, cy, r }: { role: string; cx: number; cy: number; r: string }) => (
  <circle className={`run-case-ring run-case-ring--${role}`} cx={cx} cy={cy} r={r} aria-hidden="true" />
)

/** §L9.3 - an edge label's text together with what KIND of text it is. The two
 *  are one value so a branch cannot set the text and forget the kind. */
type EdgeText = { s: string; kind: 'token' | 'prose'; mark?: 'trigger'; unit?: true }

/** §ER18 — a refused grip drop's reason, the same sentences as the Ends group's */
const END_REASON_KEY: Record<EndMoveReason, MessageKey> = {
  missing: 'inspector.ends.reason.missing',
  noInput: 'inspector.ends.reason.noInput',
  noOutput: 'inspector.ends.reason.noOutput',
  noPorts: 'inspector.ends.reason.noPorts',
  duplicate: 'inspector.ends.reason.duplicate',
}

export function LoopEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  sourceHandleId,
  targetHandleId,
}: EdgeProps) {
  // §L9.3 — the edge label sits inside the ltr-pinned canvas: its localized
  // prose opts back into the reader's direction, its numbers stay pinned.
  const uiDir = useLocaleDirection()
  const t = useT()
  const [bezierPath, bezierLabelX, bezierLabelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })

  // loop-revision/3 §R3-2 / docs/edge-routing.md — an `orthogonal` edge takes
  // its `d` from the atomic route map (§ER3.9); everything else (marker, bead,
  // pulse, rings, LOD) just consumes the `path` string.
  const routeMode = (data as { route?: unknown } | undefined)?.route
  // SEMANTICS-R10.md — a straight connection is a direct line between its ports
  const straight = routeMode === 'straight'
  const gNodes = useGraphStore((s) => s.nodes)
  const gEdges = useGraphStore((s) => s.edges)
  // issue #344 §ER14 — label sizes and the end of a drag are routing inputs too
  useRouteInputs((s) => s.rev)
  // node structure — pointed at (the Canvas sets it under the new structure only)
  const hoverEdge = useUiStore((s) => s.hoverEdgeId === id)
  const gen = currentRouteGeneration(gNodes, gEdges)
  const route = routeMode === 'orthogonal' ? gen.map.get(id) : undefined
  // §ER15 — a Curved or Straight edge is not routed, but its label takes the
  // free slot the map chose on its line; until that slot is known the label is
  // not shown (never in a temporary place)
  const slot = routeMode === 'orthogonal' ? undefined : gen.free.get(id)
  const freeAt = slot
    ? pointAlong(freeLinePoints({ x: sourceX, y: sourceY }, sourcePosition, { x: targetX, y: targetY }, targetPosition, straight), slot.f)
    : null
  // §ER15.1 — a record shown by its recorded label rule: the label sits at the
  // line's middle, as it was recorded, at once
  const record = useRouteInputs((s) => s.record)
  const labelPending = routeMode !== 'orthogonal' && !slot && !record
  const path = route ? route.d : straight ? `M ${sourceX},${sourceY}L ${targetX},${targetY}` : bezierPath
  // §ER15.2 — a repeated Value change's label the map placed BESIDE its line:
  // the point on the line it belongs to (its leader's start) and its near edge
  const beside = route?.beside ?? (freeAt ? slot?.beside : undefined) ?? null
  const besideAnchor = route?.beside ? route.beside.anchor : beside ? freeAt : null
  const besideNear =
    route?.beside && route.label
      ? route.label
      : beside && freeAt
        ? { x: freeAt.x + SIDE_STEP[beside.side].x * beside.gap, y: freeAt.y + SIDE_STEP[beside.side].y * beside.gap }
        : null
  // §ER14.3 — a routed edge's label sits in the free slot the map chose
  const labelX = besideNear ? besideNear.x : route ? (route.label ?? route.mid).x : freeAt ? freeAt.x : straight ? (sourceX + targetX) / 2 : bezierLabelX
  const labelY = besideNear ? besideNear.y : route ? (route.label ?? route.mid).y : freeAt ? freeAt.y : straight ? (sourceY + targetY) / 2 : bezierLabelY

  // docs/large-graph-readability.md §LGR6-cues — the opt-in Activity overlay's
  // per-edge tint. Read here (not via the edge object's `style`, which v12 does
  // not forward to `.react-flow__edge`) so `--lgr-activity` lands on the path.
  const activityOp = useEdgeActivityOpacity(id)

  const amount = useSimStore((s) => s.activeByEdge[id] ?? 0)
  const stepIndex = useSimStore((s) => s.stepIndex)
  const status = useSimStore((s) => s.status)
  const stateEvent = useSimStore((s) => s.stateEvents.find((e) => e.edgeId === id))
  // docs/simulation-playback.md Slice 2 — a READ-ONLY consumer of the in-flight
  // transition. Only an edge that carries flow / a state effect THIS step
  // re-renders per τ frame; every other edge's selector returns null both frames
  // (so selecting a node, panning, etc. never re-render an idle edge's cue — and
  // an idle state edge is held to the same rule as an idle resource edge).
  const edgeKind = (data as { kind?: unknown } | undefined)?.kind
  const transition = useSimStore((s) => {
    const tr = s.transition
    if (!tr) return null
    if (edgeKind === 'state') return tr.stateEvents.some((e) => e.edgeId === id) ? tr : null
    return (tr.flowByEdge[id] ?? 0) > 0 ? tr : null
  })
  const lowZoom = useStore((s) => s.transform[2] < LABEL_MIN_ZOOM)
  // §PB4.4 — the L0 ("map") level shares the canvas-wide LOD classifier (../lod);
  // no second copy of the 0.45 threshold. At L0 the sub-pixel travelling dot is
  // elided, the ordered depart / path-pulse / arrive cues still play, and
  // `settle` still commits.
  const lod = useLod()
  const atL0 = lod === 'L0'

  const d = (data as LoopEdgeData | undefined) ?? FALLBACK
  const isState = d.kind === 'state'

  // docs/parameter-activator.md §PA7 / docs/parameter-inputs.md §PI9.1 — a
  // `flow` or activator `expr` may be a `loop-model/2` `@id` Parameter
  // reference. The STORED string keeps the raw id (never rewritten here).
  // Review round 3 (Hanrim/Lumi, 2026-09-14) settled the per-role display:
  // BOTH a resource-flow reference and an activator condition show a
  // resolved NUMBER — the same convention every other resource/condition
  // chip already uses ("1", "all", "25%", ">= 5") — never the Parameter's
  // name. An activator's number is the live COMPARISON THRESHOLD (the
  // Parameter's value plus any stored offset), computed by the exact same
  // `resolveParamRhs` the engine evaluates against and the Inspector's own
  // live preview already calls (`ActivatorField`), so the canvas can never
  // show a threshold the engine wouldn't actually gate on. Full meaning
  // (which Parameter, by name) stays a select-the-edge / Inspector detail —
  // round 1's name-on-canvas approach measurably overlapped its own
  // neighbours in the densest zone (Premium Pickup's 4 activator
  // conditions), which a plain number does not. A reference only ever
  // resolves against a real node of kind `parameter`; anything else (a
  // dangling id, the wrong node kind, a non-finite/missing value, or a
  // malformed `@...` fragment the parser itself rejects) falls back to the
  // neutral, translated `refErrorLabel`, NEVER the raw id/text. Review round
  // 1 fix — the number itself is `canonicalNumber` (loop-expr/1's shortest
  // round-tripping decimal, e.g. `0.05` stays `0.05`), never `fmtAmt`'s
  // 1-decimal display rounding (that's for an in-flight animation quantity,
  // where a rounded amount is fine; a canvas condition/value chip is meant
  // to match the engine's own number exactly, not approximate it).
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const gKinds = useGraphStore((s) => s.kinds)
  const gTime = useGraphStore((s) => s.time)
  // loop-model/5 — a line that reads a table shows the table's name, not a number
  const tableId = d.kind === 'resource' && hasTimetables(modelVersion) ? timetableRef(d.flow) : null
  const tableName = useGraphStore((s) => (tableId === null ? null : (s.timetables.find((x) => x.id === tableId)?.label ?? null)))
  const refErrorLabel = t('canvas.edgeLabel.refMissing')
  const findParamForRhs = (id: string): { kind: string; value?: unknown } | undefined => {
    const node = gNodes.find((n) => n.id === id)
    return node ? { kind: (node.data as { kind?: string }).kind ?? '', value: (node.data as { value?: unknown }).value } : undefined
  }
  const resolveParamValue = (id: string): number | null => {
    const r = findParamForRhs(id)
    const v = r?.kind === 'parameter' ? r.value : undefined
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  }

  // docs/localization.md §L9.3 - the label's text comes from six assignments and
  // they do not all read the same way. Five produce an engine token (a number, a
  // flow or activator expression, a glyph) which is pinned ltr; three produce
  // `refErrorLabel`, a catalog sentence that has to follow the reader.
  //
  // By the render site the branch is gone - `text` is a plain string - so the kind
  // travels WITH the value. `token()` / `prose()` make that a single assignment
  // each: a companion boolean beside every `text =` would be six pairs to keep in
  // step, and the pair that drifted would be the one no test renders.
  const token = (s: string): EdgeText => ({ s, kind: 'token' })
  const prose = (s: string): EdgeText => ({ s, kind: 'prose' })
  let label: EdgeText
  if (d.kind === 'resource') {
    const raw = d.flow || '1'
    if (tableId !== null) {
      label = tableName !== null ? prose(tableName) : token(raw)
    } else if (raw.includes('@')) {
      const fx = parseFlow(raw, modelVersion)
      const value = fx.kind === 'param' ? resolveParamValue(fx.id) : null
      label = value != null ? token(canonicalNumber(value)) : prose(refErrorLabel)
    } else {
      // §M4-11 — the authored unit, in the token: a chip reads as its field does
      const unit = chipUnitsOf(gNodes, gEdges, gKinds, gTime).get(id)
      label = unit ? { ...token(`${raw} ${unit}`), unit: true } : token(raw)
    }
  } else if (d.mode === 'trigger') {
    // issue #298 — the trigger mark is a shared icon, not a character an OS font
    // draws (and iOS may draw in colour); the label keeps the token's ltr pin
    label = { s: '', kind: 'token', mark: 'trigger' }
  } else if (d.mode === 'activator') {
    const raw = d.expr || '≥'
    if (raw.includes('@')) {
      const res = parseActivatorExpr(raw, modelVersion)
      if (res.ok && res.rhs.kind === 'param') {
        const resolution = resolveParamRhs(res.rhs, findParamForRhs)
        label = resolution.ok ? token(`${res.op} ${canonicalNumber(resolution.threshold)}`) : prose(refErrorLabel)
      } else {
        label = prose(refErrorLabel)
      }
    } else {
      label = token(raw)
    }
  } else {
    const raw = d.expr || '±'
    label = raw.includes('@') ? prose(refErrorLabel) : token(raw)
  }
  // ONE boolean, read by the text and by the direction. `text` keeps its name and
  // its render site so every address into this file still resolves.
  const textIsProse = label.kind === 'prose'
  const text = label.s
  const textDir: ContentDir = textIsProse ? uiDir : 'ltr'

  // dev-only render probe (§PB perf ceiling test) — proves an idle edge does not
  // re-render on every τ frame. Tree-shaken from production.
  if (import.meta.env.DEV) {
    const w = window as unknown as { __edgeRenders?: Record<string, number> }
    ;(w.__edgeRenders ??= {})[id] = (w.__edgeRenders[id] ?? 0) + 1
  }

  const rm = reducedMotion()
  const running = status === 'running' || status === 'paused'
  // reduced-motion substitute for a travelling token: a held highlight on the
  // edge that carried flow this (committed) step — set once the step settles,
  // stays through Pause, clears on Reset (docs/visual-language.md §VL9). The
  // choreography scheduler settles a reduced-motion step near-instantly.
  const rmHeldPulse = rm && !isState && amount > 0 && running
  // issue #330 PR 1 — reduced motion holds a static `+N` badge at the target
  // end for the committed step, within the step's 24 pairs
  const heldBudget = useHeldBadgeBudget(id)

  // ── Slice 2 choreography — the token walks the real `d` in step with τ ──
  // The scheduler owns τ / phase / commit (Slice 1); this layer only reads.
  // §PB4.5 — ONE global budget (`MAX_PLAYBACK_TOKENS_TOTAL`) across every
  // travelling cue in a step: resource tokens + state `trigger` beads + non-zero
  // state `label` beads. Past it an edge keeps its committed label and its
  // settle cue, it just does not animate.
  const travelBudget = usePlaybackTravelBudget(id)
  // docs/simulation-playback-ordering.md §PBO2 — this edge's cue runs on its own
  // LOCAL τ, offset by its (phase, condensation-rank) bucket onset within the
  // bounded window `[0, STAGGER_SPAN]`. The store keeps the ONE global τ / wall
  // clock / single settle; only the per-edge mapping changes here. A bucket-0
  // edge (onset 0 — every Phase-1 push, and any unstaggered step) runs in exact
  // lockstep with the global τ; a staggered bucket compresses `[onset, SETTLE]`
  // back onto `[0, 1]` so it still completes its arrive before the shared settle.
  const pbOnset = transition && !isState ? (transition.onsetByEdge[id] ?? 0) : 0
  const pbStarted = !!transition && !isState && transition.tau >= pbOnset
  const pbLocalTau = !pbStarted
    ? 0
    : pbOnset <= 0
      ? Math.max(0, Math.min(1, transition!.tau))
      : Math.max(0, Math.min(1, (transition!.tau - pbOnset) / (BEAT_SETTLE - pbOnset)))
  const pbLocalPhase: PlaybackPhase | null = !pbStarted
    ? null
    : pbLocalTau < BEAT_DEPART_END
      ? 'depart'
      : pbLocalTau < BEAT_ARRIVE
        ? 'travel'
        : 'arrive'
  const pbFlow = transition && !isState ? (transition.flowByEdge[id] ?? 0) : 0
  // §PBO3 — the arrive cue collapses INWARD (`converge`), or inward + dissolve
  // into a Drain / End (`absorb`); `emit` is always the depart side.
  const targetIsSink = gNodes.some(
    (n) => n.id === target && (n.data.kind === 'drain' || n.data.kind === 'end'),
  )
  const arriveCueRole: CueRole = targetIsSink ? 'absorb' : 'converge'
  // the ordered phase cues (emit burst · travel path-pulse · converge/absorb) —
  // shown once this edge's bucket onset is reached, while a resource transition
  // is in flight, motion is allowed, and it is within the global travel budget.
  const pbMoves = pbFlow > 0 && !rm && !!pbLocalPhase
  // issue #330 PR 1 — within the 24 token-and-badge pairs of the step
  const pbInCap = travelBudget.has(id)
  const pbCueOn = pbMoves && pbInCap
  // issue #330 PR 3 (§PB6.1) — the step's tier, read once when it started:
  // `full` the token travels with its `+N`; `fast` the token travels and `+N`
  // shows on arrival; `veryFast` the path flashes, then the token appears at
  // the end, with `+N`, at the arrive beat
  const pbTier = transition?.tier ?? 'full'
  const pbArriving = pbLocalPhase === 'arrive'
  // the round dot and its `+N` badge — elided at L0 (§PB4.4).
  const pbToken = pbCueOn && !atL0 && (pbTier !== 'veryFast' || pbArriving)
  const pbFrac = pbTier === 'veryFast' ? 1 : travelFraction(pbLocalTau)
  const pbPt = pbToken ? pointOnPath(path, pbFrac) : null
  const pbBadgeWanted = pbPt != null && (pbTier === 'full' || pbArriving)
  // the very fast tier's path flash, from the edge's onset to its arrive beat
  const pbFlash = pbCueOn && pbTier === 'veryFast' && !pbArriving
  // issue #330 PR 1 — past the cap a moved edge keeps its arrival cue
  const pbArriveOn = pbMoves && pbLocalPhase === 'arrive'
  const pbEndPt = pbArriveOn ? pointOnPath(path, 1) : null
  // issue #330 PR 1 — the path highlight: every Gate output that moved this
  // step (whichever branch the Gate took, deterministic or probabilistic; a
  // branch with no move gets no cue), and every moved edge past the cap
  const sourceIsGate = gNodes.some((n) => n.id === source && n.data.kind === 'gate')
  const pbPathOn = pbMoves && (sourceIsGate || !pbInCap || pbFlash)
  const pbBadge = badgeText(pbFlow)
  // docs/simulation-playback.md §PB4.8 ("T3 without tail", 2026-10-13) — at
  // L2, the full tier's travelling badge sits in ONE of four places beside its
  // token, the place this connection's plan gives (./badgePlanCache), read
  // once when the step starts and kept for the whole step; and it is shown only
  // while its whole box is clear of BOTH end bodies, tested on the exact
  // geometry every frame. L1, the fast tiers' arrival badge and the
  // reduced-motion static badge keep their place and their showing.
  const t3 = pbPt != null && pbTier === 'full' && lod === 'L2'
  // the place held for the step, in state: set during render when a new step first needs it,
  // so this render uses it and the next renders keep it (#625 item 5, refs)
  const [planHeld, setPlanHeld] = useState<{ step: number; place: BadgePlace } | null>(null)
  let plan = planHeld
  if (t3 && plan?.step !== transition!.fromStep) {
    plan = { step: transition!.fromStep, place: badgePlaces(gNodes, gEdges, gen.map).get(id) ?? 'up-right' }
    setPlanHeld(plan)
  }
  const badgePlace: BadgePlace = t3 ? plan!.place : 'up-right'
  const t3Bodies = t3 ? [gNodes.find((n) => n.id === source), gNodes.find((n) => n.id === target)].map((n) => (n ? nodeBodyBox(n) : null)) : null
  const t3Clear =
    !t3 ||
    t3Bodies!.some((b) => b == null) ||
    badgeClearOfEnds(badgeBoxAt(pbPt!.x, pbPt!.y, badgeWidth(pbBadge), badgePlace), t3Bodies![0]!, t3Bodies![1]!)
  const pbBadgeOn = pbBadgeWanted && t3Clear
  const pbAll = selected && transition && !isState ? transition.events.filter((e) => e.edgeId === id) : []
  const pbBreakdown = pbAll.slice(0, MAX_PLAYBACK_TOKENS)
  const pbBreakdownRest = pbAll.length - pbBreakdown.length

  // ── state-edge feedback (SEMANTICS-S.md §S9 / SEMANTICS-S2.md §S2-9) ──
  // a live step's event drives it; Reset / edit clear `stateEvents` so it goes
  // away, and every animated node is keyed on `stepIndex` so nothing stacks.
  const sv = isState ? stateVisual(stateEvent) : null
  const activatorOn = sv?.kind === 'activator' ? sv.satisfied : undefined
  // the chip's applied change, when it says more than the set value (`deltaRepeatsSet`)
  const showDelta = sv?.kind === 'label' && sv.delta !== 0 && !deltaRepeatsSet(String((d as { expr?: string }).expr ?? ''), sv.delta)

  // ── Slice 3b — τ-synced state-event choreography ──────────────────────
  // A READ-ONLY consumer of the in-flight `transition.stateEvents` (owned by
  // Slice 1, carried per τ tick by Slice 2). It NEVER merges with the resource
  // token — different edge kind, its own beat. `trigger` and a non-zero `label`
  // ride the real `d`; `activator` does not travel, it lands a target cue on
  // the settle beat. One cue per transition — position is a pure function of τ,
  // so Pause freezes it and a discard removes it; nothing re-fires.
  const stEv =
    isState && transition ? transition.stateEvents.find((e) => e.edgeId === id) ?? null : null
  const stv = stateVisual(stEv ?? undefined)
  const stPhase = transition && stv ? transition.phase : null
  // `label` with a negative delta reads target → source (the existing flash
  // direction); everything else travels source → target.
  const stReverse = stv?.kind === 'label' && stv.delta < 0
  const stFrac = transition ? travelFraction(transition.tau) : 0
  // §PB4.4 — a state bead is the same sub-pixel element as the resource dot, so
  // it is elided at L0 too. §PB4.5 — and only travels within the global budget;
  // over it, the committed label delta still lands, the bead just does not move.
  const stTravels =
    !rm &&
    !atL0 &&
    travelBudget.has(id) &&
    (stv?.kind === 'trigger' || (stv?.kind === 'label' && stv.delta !== 0))
  const stPt = stTravels ? pointOnPath(path, stReverse ? 1 - stFrac : stFrac) : null
  const stTargetPt = !rm && stv?.kind === 'activator' && stPhase === 'arrive' ? pointOnPath(path, 1) : null

  // the path's own width (world px): selected 2, a satisfied activator 1.8, a
  // state line 1, a flow 1.5
  const pathWidth = selected ? 2 : activatorOn === true ? 1.8 : isState ? 1 : 1.5

  // start-of-flow dot only when the edge is selected and idle; hidden during a
  // transition so it never doubles up with the token.
  const startDot = selected && !isState && transition == null
  // #612 item 4 — 8 % along the DRAWN path, not along the straight line between the ends: on a
  // routed or curved connection that line is not the path, and the dot floated off it (MEASURED
  // on the Desalination Template: 8 of 47 connections, up to 55.5 px off). Sampled only while
  // the dot is shown (one selected, idle connection).
  const { x: sx, y: sy } = startDot ? pointOnPath(path, 0.08) : { x: 0, y: 0 }

  // docs/large-graph-readability.md §LGR3.1 — while Focus is on, an edge OUTSIDE
  // the selected node's 1-hop set is de-emphasised; its label BADGE (flow /
  // condition chip, expression) is hidden entirely — not just faded — to strip
  // the numeric noise on a large graph. The edge path is still shown (dimmed,
  // via the `.react-flow__edge.lgr-deemph` class Canvas puts on the group). The
  // label lives in a portal outside the edge group, so it is gated here, not in
  // CSS. In focus set ⇔ the edge touches the selected node.
  const focusMode = useUiStore((s) => s.focusMode)
  // issue #344 step 3 — the bend handles of a selected Manual orthogonal
  // connection: desktop only, never under the edit lock
  const isMobile = useIsMobile()
  const canvasTheme = useCanvasTheme()
  const locked = useUiStore((s) => s.canvasLocked)
  const bends = routeMode === 'orthogonal' && Array.isArray(d.waypoints) ? d.waypoints : null
  const editsBends = selected && route != null && !isMobile && !locked && bends != null && bends.length > 0
  // docs/edge-routing.md §ER18 — the end grips: on the ONE selected connection
  // (nothing else selected), never on hover; desktop only, never under the lock
  const sole = useGraphStore((s) => (selected ? s.edges.filter((e) => e.selected).length === 1 && !s.nodes.some((n) => n.selected) : false))
  const editsEnds = selected === true && sole && !isMobile && !locked
  const rfApi = useStoreApi()
  const announceEnd = (v: Extract<EndMoveVerdict, { ok: false }>, end: PortEnd) => {
    const name = (nid: string) => ((gNodes.find((n) => n.id === nid)?.data as { label?: string } | undefined)?.label) || nid
    const other = end === 'source' ? target : source
    // §L9.3 — the node names are the user's own text, isolated where they enter
    const msg = t(END_REASON_KEY[v.reason], {
      node: isolateAuto(name(v.node)),
      from: isolateAuto(name(end === 'source' ? v.node : other)),
      to: isolateAuto(name(end === 'target' ? v.node : other)),
    })
    const st = rfApi.getState() as unknown as { ariaLiveMessage?: string }
    if ('ariaLiveMessage' in st) rfApi.setState({ ariaLiveMessage: msg } as never)
  }
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)
  const outOfFocus =
    focusMode && selectedNodeId != null && source !== selectedNodeId && target !== selectedNodeId

  // labels drop out when zoomed out to scan structure — kept for a selected edge
  const showLabel = (!lowZoom || selected) && !outOfFocus

  // issue #330 PR 1 — the reduced-motion `+N`: static at the target end, in
  // flight (the brief collapsed transition) and held after the step settles
  const rmBadgeAmount =
    rm && !isState && !atL0
      ? transition && pbFlow > 0 && travelBudget.has(id)
        ? pbFlow
        : rmHeldPulse && transition == null && heldBudget.has(id)
          ? amount
          : 0
      : 0
  const rmBadgePt = rmBadgeAmount > 0 ? { x: targetX, y: targetY } : null

  // issue #330 PR 1 — the connection's OWN label never moves; it dims only while
  // its real box overlaps the token or its badge. Its size is read once per
  // text (in flow px: the label sits inside the zoomed viewport, offsetWidth is
  // unscaled), never per frame; no other connection's label is tested.
  const labelRef = useRef<HTMLDivElement>(null)
  const [labelSize, setLabelSize] = useState<{ w: number; h: number } | null>(null)
  const labelKey = `${text}|${label.mark ?? ''}|${label.unit ?? ''}|${showLabel}|${selected}|${stepIndex}`
  // issue #344 §ER14.3 — the router places labels from their REST size only
  // (shown, not selected, no run value), so a run or a selection never moves a
  // route
  const reportsRestSize = !selected && sv == null
  useLayoutEffect(() => {
    const el = labelRef.current
    const next = el ? { w: el.offsetWidth, h: el.offsetHeight } : null
    setLabelSize((prev) => (prev && next && prev.w === next.w && prev.h === next.h ? prev : next))
    if (next && reportsRestSize) setRouteLabelSize(id, next.w, next.h, label.unit === true)
    // `label.unit` is in `labelKey` too, so listing it adds no run (#625 item 5, exhaustive-deps)
  }, [labelKey, reportsRestSize, id, label.unit])
  // docs/edge-routing.md §ER15.2 — a label that grows in a run (a Value change:
  // Δ row and clamp note; a Trigger: its blocked note) also reports its RUN
  // FORM — the rendered border box at the largest it can grow to, every row at
  // the chip's width cap — from an off-screen copy in the current language.
  // Only the route map's last pass reads it (routes and rest places never do).
  const growsInRun = isState && (d.mode === 'label' || d.mode === 'trigger')
  const runFormRef = useRef<HTMLDivElement>(null)
  const clampWord = t('canvas.edgeLabel.clamp')
  const blockedWord = t('canvas.edgeLabel.blocked')
  useLayoutEffect(() => {
    const el = runFormRef.current
    if (growsInRun && el) setRouteRunFormSize(id, el.offsetWidth, el.offsetHeight)
  }, [growsInRun, text, label.mark, clampWord, blockedWord, showLabel, id])
  // (centred; a label beside its line is centred half its size past its near edge)
  const labelBox =
    showLabel && labelSize
      ? {
          x: labelX + (beside ? (SIDE_STEP[beside.side].x * labelSize.w) / 2 : 0),
          y: labelY + (beside ? (SIDE_STEP[beside.side].y * labelSize.h) / 2 : 0),
          ...labelSize,
        }
      : null
  const labelDimmed =
    (pbPt != null && labelUnderToken(labelBox, pbPt.x, pbPt.y, pbBadgeOn ? pbBadge : null, badgePlace)) ||
    (rmBadgePt != null && labelUnderToken(labelBox, rmBadgePt.x, rmBadgePt.y, badgeText(rmBadgeAmount), 'left'))

  // docs/flow-colour-and-compact-nodes.md FC-4.2 / FC-4.3 — the edge's flow
  // colour is its colour at rest AND in a run: a satisfied activator keeps it
  // (told by weight, opacity and the label), only an uncoloured one takes the
  // run colour; a selection no longer recolours anything (the underlay below
  // shows it), so a selected edge keeps its colour, flow or default.
  const accent = readAccent((d as { accent?: unknown }).accent)
  const baseStroke =
    accent ??
    (activatorOn === true ? 'var(--accent)' : isState ? 'var(--m-condition)' : 'var(--m-flow)')
  // FC-4.3 — this connection's run signals (path highlight, token, badge
  // border, rings, pulses, reduced-motion tells, state bead) read `--edge-run`;
  // without a flow colour they fall back to the default run colour (index.css).
  // A colour under 3:1 on this theme's canvas gets a thin neutral case behind
  // each signal (`data-run-case`, and a copy of each path and ring drawn under
  // it); the colour itself is never changed.
  const runCase = accent != null && runNeedsCase(accent, canvasTheme)
  const runAttrs = accent
    ? { style: { ['--edge-run' as string]: accent }, ...(runCase ? { 'data-run-case': '' } : null) }
    : {}

  // §VL6 — the renderer owns the direction marker (see EdgeMarkers.tsx); it is
  // always drawn and tracks the edge class (or its flow colour) so the arrow is
  // tokenised in both themes, never React Flow's fixed grey.
  const markerId =
    (accent ? accentMarkerId(accent) : null) ?? (isState ? EDGE_MARKER.state : EDGE_MARKER.resource)

  // issue #344 §ER14.5 — a routed edge whose route is not committed yet (the
  // first, sliced generation of a document) is not drawn at all: no temporary
  // path, no label in a wrong place. Only an invisible, off-canvas copy of its
  // label is rendered, so its rest size reaches the router before the routes do.
  // §ER15.2 — the run-form copy (never shown, never a click target). Its parts
  // carry their own `--rf-*` / `__rf-*` names, styled by the same rules as the
  // live parts (index.css), so no query for a live run part ever finds it
  const runFormCopy =
    growsInRun && showLabel ? (
      <EdgeLabelRenderer>
        {d.mode === 'trigger' ? (
          <div
            ref={runFormRef}
            className="edge-label edge-label--measure edge-label--state edge-label--run-form"
            aria-hidden="true"
            style={{ visibility: 'hidden', transform: 'translate(-99999px, -99999px)' }}
            dir={textDir}
          >
            {label.mark ? <Icon name="trigger" className="edge-label__mark" /> : text}
            <span className="edge-label__rf-blocked" dir={uiDir}>
              {blockedWord}
            </span>
          </div>
        ) : (
          <div
            ref={runFormRef}
            className="edge-label edge-label--measure edge-label--state edge-label--run-form edge-label--rf-two"
            aria-hidden="true"
            style={{ visibility: 'hidden', transform: 'translate(-99999px, -99999px)' }}
            dir={textDir}
          >
            <span className="edge-label__rf-row">{text}</span>
            <span className="edge-label__rf-row">
              <span className="edge-label__rf-dmark">Δ</span>
              <span className="edge-label__rf-delta" dir="ltr">
                {RUN_FORM_FILL}
              </span>
            </span>
            <span className="edge-label__rf-clamp" dir={uiDir}>
              {clampWord} <span dir="ltr">{RUN_FORM_FILL}</span>
            </span>
          </div>
        )}
      </EdgeLabelRenderer>
    ) : null

  if (routeMode === 'orthogonal' && !route) {
    return showLabel ? (
      <>
        <EdgeLabelRenderer>
          <div
            ref={labelRef}
            className={`edge-label edge-label--measure${isState ? ' edge-label--state' : ''}`}
            aria-hidden="true"
            style={{ visibility: 'hidden', transform: 'translate(-99999px, -99999px)' }}
            dir={textDir}
          >
            {label.mark ? <Icon name="trigger" className="edge-label__mark" /> : text}
          </div>
        </EdgeLabelRenderer>
        {runFormCopy}
      </>
    ) : null
  }

  return (
    <>
      {/* §ER15.2 — a label beside its line is tied to it by a short leader: a
          thin neutral tick and a dot on the line. No marker, no run signal, no
          pointer events — it never reads as, or acts as, a connection */}
      {showLabel && !labelPending && besideAnchor && besideNear ? (
        <g className="edge-leader" aria-hidden="true">
          <path className="edge-leader__tick" d={`M ${besideAnchor.x},${besideAnchor.y} L ${besideNear.x},${besideNear.y}`} />
          <circle className="edge-leader__dot" cx={besideAnchor.x} cy={besideAnchor.y} r={1.75} />
        </g>
      ) : null}
      {/* FC-4.2 — selection is an underlay beneath the path, never a recolour */}
      {selected ? <path className="edge-select-underlay" d={path} aria-hidden="true" /> : null}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={`url(#${markerId})`}
        className={[
          // docs/large-graph-readability.md §LGR9 — exactly one edge-class
          // marker. The state dash (`4 4`, butt) and the resource cap (round)
          // live in index.css under these classes, NOT as inline style, so a
          // `@media (forced-colors: active)` rule can restyle an ACTIVE edge —
          // an inline `stroke-dasharray` used to beat every stylesheet rule
          // and left active state edges with no tell at all.
          isState ? 'edge-state' : 'edge-resource',
          // node structure — pointed at: the whole route thickens (nodeStructure.css)
          hoverEdge ? 'edge-hover' : '',
          // every guarded route is `route-orthogonal`; a lower rung of the
          // ladder (§ER14.2) is named beside it
          route
            ? `route-orthogonal${route.routeClass !== 'orthogonal' ? ` route-${route.routeClass}` : ''}${route.invalidWaypoint ? ' route-invalid' : ''}`
            : '',
          activityOp > 0 ? 'lgr-active-tint' : '',
          // issue #329 — an unsatisfied activator's 0.5 is a class, not an
          // inline `opacity`: an inline value beat Focus mode's 0.26
          // (`.react-flow__edge.lgr-deemph .react-flow__edge-path`), so a
          // connection outside the focus set was never dimmed
          activatorOn === false ? 'edge-activator-off' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          stroke: baseStroke,
          strokeWidth: pathWidth,
          // the same width for CSS: a selected node's path (`.lgr-selpath`) is
          // never drawn thinner than it
          ['--edge-w' as string]: `${pathWidth}px`,
          ...(activityOp > 0 ? { ['--lgr-activity' as string]: activityOp } : null),
        }}
      />

      {/* docs/edge-routing.md §ER4 — a route point inside a node. The dashed
          `--warn` stroke is the colour tell; this `!` badge at the route
          midpoint is the NON-colour tell (a glyph, present-or-absent — survives
          `forced-colors` / greyscale and never collides with a dashed state
          edge), and it carries the accessible name. */}
      {route?.invalidWaypoint ? (
        <g
          className="route-invalid-flag"
          transform={`translate(${labelX}, ${labelY})`}
          role="img"
          aria-label={t('canvas.route.invalidFlag')}
        >
          <circle r="7.5" />
          <text textAnchor="middle" dominantBaseline="central" dy="0.5">
            !
          </text>
        </g>
      ) : null}

      {/* state edge, reduced motion: a static one-step highlight in place of the
          travelling bead — shown while the transition is in flight AND held
          after settle (keyed on the committed step), cleared on Reset / edit.
          Trigger / label only; an activator shows as the persistent tint. */}
      {isState && sv && (sv.kind === 'trigger' || sv.kind === 'label') && rm && running && runCase && !(sv.kind === 'trigger' && !sv.applied) ? (
        <RunCasePath key={`spc-${id}-${stepIndex}`} d={path} kind="pulse" />
      ) : null}
      {isState && sv && (sv.kind === 'trigger' || sv.kind === 'label') && rm && running ? (
        <path
          key={`sp-${id}-${stepIndex}`}
          className={`state-edge-pulse${sv.kind === 'trigger' && !sv.applied ? ' state-edge-pulse--blocked' : ''}`}
          data-playback-phase={stPhase ?? undefined}
          d={path}
          fill="none"
          {...runAttrs}
        />
      ) : null}

      {startDot ? <circle className="flow-rest" cx={sx} cy={sy} r="2.5" /> : null}

      {/* Slice 3b — the τ-synced state-event choreography (Step AND Play). One
          cue per transition; position is a pure function of `transition.tau`.
          NEVER merged with the resource token. */}
      {!rm && stv && transition ? (
        <>
          {/* trigger: a bead rides the real `d`; blocked ⇒ hollow, smaller */}
          {stv.kind === 'trigger' && stPt ? (
            <g
              className={`state-move state-move--trigger${stv.applied ? '' : ' state-move--blocked'}`}
              data-playback-phase={stPhase ?? undefined}
              transform={`translate(${stPt.x} ${stPt.y})`}
              {...runAttrs}
            >
              <circle className="state-move__bead" r={stv.applied ? 4 : 3.4} />
            </g>
          ) : null}
          {/* label: a signed-delta bead — toward the target for +, away for − */}
          {stv.kind === 'label' && stv.delta !== 0 && stPt ? (
            <g
              className={`state-move state-move--label state-move--${stv.delta > 0 ? 'in' : 'out'}`}
              data-playback-phase={stPhase ?? undefined}
              transform={`translate(${stPt.x} ${stPt.y})`}
              {...runAttrs}
            >
              <circle className="state-move__bead" r="3.4" />
              <text className="state-move__n" dy="-8">
                {fmtSigned(stv.delta)}
              </text>
            </g>
          ) : null}
          {/* activator: no travel — a target-side cue on the arrive / settle beat */}
          {stv.kind === 'activator' && stTargetPt && stv.satisfied && runCase ? (
            <RunCaseRing role="activator" cx={stTargetPt.x} cy={stTargetPt.y} r="6" />
          ) : null}
          {stv.kind === 'activator' && stTargetPt ? (
            <circle
              className={`state-cue state-cue--activator${stv.satisfied ? ' is-on' : ''}`}
              data-playback-phase="arrive"
              cx={stTargetPt.x}
              cy={stTargetPt.y}
              r="6"
              {...runAttrs}
            />
          ) : null}
        </>
      ) : null}

      {/* Slice 2 — the τ-synced choreography (Step AND Play take this same
          path). Every position is a pure function of `transition.tau`, so Pause
          freezes it, a speed change re-rates it, and a discard removes it — no
          token-specific state. `data-playback-phase` makes the beat observable.
          Slice 3 — at L0 the moving `<g>` is elided; the depart / travel-pulse /
          arrive cues below still play in order (§PB4.4). */}
      {/* issue #330 PR 1 — the path highlight under the token: a Gate output
          that moved this step, or any moved edge past the 24 pairs */}
      {pbPathOn && runCase ? <RunCasePath d={path} kind={pbFlash ? 'flash' : 'path'} /> : null}
      {pbPathOn ? (
        <path
          className={`pb-path${sourceIsGate ? ' pb-path--gate' : ''}${pbInCap ? '' : ' pb-path--over-cap'}${pbFlash ? ' pb-path--flash' : ''}`}
          data-playback-phase={pbLocalPhase ?? undefined}
          d={path}
          fill="none"
          {...runAttrs}
        />
      ) : null}
      {/* arrive: an INWARD collapse onto the target — `converge`, or `absorb`
          (inward + dissolve) into a Drain / End (§PBO3); past the cap too */}
      {pbArriveOn && pbEndPt && runCase ? <RunCaseRing role={arriveCueRole} cx={pbEndPt.x} cy={pbEndPt.y} r="6" /> : null}
      {pbArriveOn && pbEndPt ? (
        <circle
          className={`pb-cue pb-cue--arrive pb-cue--${arriveCueRole}`}
          data-playback-phase="arrive"
          data-cue-role={arriveCueRole}
          cx={pbEndPt.x}
          cy={pbEndPt.y}
          r="6"
          {...runAttrs}
        />
      ) : null}
      {pbCueOn ? (
        <>
          {/* emit: an OUTWARD burst at the source handle (§PBO3); not drawn on
              the phone profile (issue #330 PR 3, docs/mobile.md §MV4) */}
          {pbLocalPhase === 'depart' && transition?.profile !== 'phone' && runCase ? (
            <RunCaseRing role="emit" cx={sourceX} cy={sourceY} r="6" />
          ) : null}
          {pbLocalPhase === 'depart' && transition?.profile !== 'phone' ? (
            <circle
              className="pb-cue pb-cue--depart"
              data-playback-phase="depart"
              data-cue-role="emit"
              cx={sourceX}
              cy={sourceY}
              r="6"
              {...runAttrs}
            />
          ) : null}
          {/* travel, L0 only: a directional path pulse in place of the dot */}
          {pbLocalPhase === 'travel' && atL0 && runCase ? <RunCasePath d={path} kind="l0" /> : null}
          {pbLocalPhase === 'travel' && atL0 ? (
            <path
              className="pb-l0-pulse"
              data-playback-phase="travel"
              d={path}
              fill="none"
              {...runAttrs}
            />
          ) : null}
          {pbToken && pbPt ? (
            <g
              className={`pb-move pb-move--${pbLocalPhase}${
                pbLocalPhase === 'arrive' && targetIsSink ? ' pb-move--absorb' : ''
              }`}
              data-playback-phase={pbLocalPhase}
              transform={`translate(${pbPt.x} ${pbPt.y})`}
              {...runAttrs}
            >
              <circle className="flow-bead" r="3.6" />
            </g>
          ) : null}
        </>
      ) : null}

      {/* reduced motion: no travel. During a transition, the ordered beat is
          still information (§PB9.1), so the depart ring, the path emphasis and
          the arrive ring are shown together (timing is collapsed, so "all at
          once" — not padded). `data-playback-phase` still tracks the live beat.
          Clears on settle; the held post-settle pulse below takes over. */}
      {transition && !isState && pbFlow > 0 && rm && travelBudget.has(id) ? (
        <g key={`pbrm-${id}-${transition.fromStep}`} data-playback-phase={pbLocalPhase ?? undefined} {...runAttrs}>
          {runCase ? <RunCasePath d={path} kind="pulse" /> : null}
          <path
            className="flow-edge-pulse"
            data-playback-phase={pbLocalPhase ?? undefined}
            d={path}
            fill="none"
          />
        </g>
      ) : null}
      {/* reduced motion: the held static substitute for the travelling token —
          shown once the step has settled, kept through Pause, cleared on Reset
          (§PB9 / docs/visual-language.md §VL9). A synchronous Step-from-idle
          under reduced motion settles instantly and lands straight here.
          §PBO4 — the role tell (emit ▸ / converge ▪ / absorb ◌) is a static
          SVG shape, distinct by geometry, held for the whole committed step. */}
      {rmHeldPulse && transition == null ? (
        <g key={`p-${id}-${stepIndex}`} {...runAttrs}>
          {runCase ? <RunCasePath d={path} kind="pulse" /> : null}
          <path className="flow-edge-pulse" d={path} fill="none" />
          {targetIsSink && runCase ? <RunCaseRing role="rm-absorb" cx={targetX} cy={targetY} r="4.5" /> : null}
          <polygon
            className="pb-rm-tell pb-rm-tell--emit"
            data-cue-role="emit"
            points={rmEmitTriangle(sourceX, sourceY, targetX, targetY)}
          />
          {targetIsSink ? (
            <circle
              className="pb-rm-tell pb-rm-tell--absorb"
              data-cue-role="absorb"
              cx={targetX}
              cy={targetY}
              r="4.5"
              fill="none"
            />
          ) : (
            <circle
              className="pb-rm-tell pb-rm-tell--converge"
              data-cue-role="converge"
              cx={targetX}
              cy={targetY}
              r="3.4"
            />
          )}
        </g>
      ) : null}

      {/* issue #330 PR 1 — the step's summed amount as a `+N` badge, from
          `+1`: beside the travelling token (moving with it), or, under reduced
          motion, static at the target end beside the held arrival tell. In the
          label layer, above every label, so the pair is drawn on top. */}
      {(pbPt && pbBadgeOn) || rmBadgePt ? (
        <EdgeLabelRenderer>
          <PlaybackBadge
            edgeId={id}
            amount={pbPt ? pbBadge : badgeText(rmBadgeAmount)}
            at={(pbPt ?? rmBadgePt)!}
            side={pbPt ? badgePlace : 'left'}
            dimmed={outOfFocus}
            kind={pbPt ? 'travel' : 'static'}
            colour={accent}
            cased={runCase}
          />
        </EdgeLabelRenderer>
      ) : null}

      {editsBends ? <RouteBends edgeId={id} waypoints={bends!} /> : null}

      {editsEnds ? (
        <EndGrips
          edgeId={id}
          source={source}
          target={target}
          sourceHandle={sourceHandleId ?? null}
          targetHandle={targetHandleId ?? null}
          sourceX={sourceX}
          sourceY={sourceY}
          targetX={targetX}
          targetY={targetY}
          path={path}
          announce={announceEnd}
        />
      ) : null}

      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            ref={labelRef}
            data-edge-id={id}
            data-under-token={labelDimmed ? '' : undefined}
            className={`edge-label${labelDimmed ? ' edge-label--under-token' : ''}${isState ? ' edge-label--state' : ''}${
              selected ? ' is-selected' : ''
            }${hoverEdge ? ' is-hover' : ''}${activatorOn === true ? ' edge-label--on' : ''}${
              sv?.kind === 'trigger' && !sv.applied ? ' edge-label--blocked' : ''
            }${accent ? ' has-accent' : ''}${showDelta ? ' edge-label--two' : ''}`}
            style={{
              // §ER15.2 — beside its line it hangs from its near edge
              transform: `${beside ? SIDE_STEP[beside.side].transform : 'translate(-50%, -50%)'} translate(${labelX}px, ${labelY}px)`,
              ...(accent ? { ['--edge-accent' as string]: accent } : null),
              // §ER15 — measured, not shown, until its slot is known
              ...(labelPending ? { visibility: 'hidden' as const } : null),
            }}
            aria-hidden={labelPending || undefined}
            dir={textDir}
          >
            {label.mark ? <Icon name="trigger" className="edge-label__mark" /> : showDelta ? <span className="edge-label__row" aria-hidden="true">{text}</span> : text}
            {/* the applied change on a second line under the set value, marked Δ
                (not by colour alone): the chip grows in height around its anchor,
                not sideways; read as "set …, applied change …" in one phrase */}
            {showDelta ? (
              <>
                <span className="edge-label__row edge-label__row--delta" aria-hidden="true">
                  <span className="edge-label__dmark">Δ</span>
                  <span className="edge-label__delta" dir="ltr">{fmtSigned(sv.delta)}</span>
                </span>
                <span className="sr-only">{`${t('canvas.edgeLabel.sr.set')} ${text}, ${t('canvas.edgeLabel.sr.change')} ${fmtSigned(sv.delta)}`}</span>
              </>
            ) : null}
            {sv?.kind === 'label' && sv.clampAdjustment !== 0 ? (
              <span className="edge-label__clamp" title={t('canvas.edgeLabel.clamp.title')} dir={uiDir}>
                {t('canvas.edgeLabel.clamp')} <span dir="ltr">{fmtSigned(sv.clampAdjustment)}</span>
              </span>
            ) : null}
            {sv?.kind === 'trigger' && !sv.applied ? (
              <span className="edge-label__blocked" title={t('canvas.edgeLabel.blocked.title')} dir={uiDir}>
                {t('canvas.edgeLabel.blocked')}
              </span>
            ) : null}
            {/* §PB4.5 — the token merges into one dot, but a selected edge shows
                the per-transfer breakdown (emission order, capped) so causality
                is not lost. The dot's own label always shows the exact sum. */}
            {pbAll.length > 1 ? (
              <span className="edge-label__breakdown" title={t('canvas.edgeLabel.breakdown.title')}>
                {pbBreakdown.map((e, i) => (
                  <span key={i} className="edge-label__bd">
                    +{fmtAmt(e.amount)}
                  </span>
                ))}
                {pbBreakdownRest > 0 ? (
                  <span className="edge-label__bd edge-label__bd--more">+{pbBreakdownRest}</span>
                ) : null}
              </span>
            ) : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
      {runFormCopy}
    </>
  )
}

type StateVisual =
  | { kind: 'trigger'; applied: boolean }
  | { kind: 'activator'; satisfied: boolean }
  | { kind: 'label'; delta: number; clampAdjustment: number }

function stateVisual(ev: StateEvent | undefined): StateVisual | null {
  if (!ev) return null
  if (ev.effect.kind === 'trigger') return { kind: 'trigger', applied: ev.effect.applied }
  if (ev.effect.kind === 'activator') return { kind: 'activator', satisfied: ev.effect.satisfied }
  return { kind: 'label', delta: ev.effect.delta, clampAdjustment: ev.effect.clampAdjustment }
}

/** §M6-7 — a file may name any type, so `read` alone does not make a read connection. React Flow's
 *  edge type map (edgeTypes.ts) names it for `read` (#712: the map lives in a module of its own) */
export const ReadOrStoredEdge = (props: EdgeProps) => (isReadEdge(props) ? <ReadEdge {...props} /> : <LoopEdge {...props} />)
