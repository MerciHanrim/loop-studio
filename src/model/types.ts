import type { Edge, Node } from '@xyflow/react'
import type { NodeIconId } from './model/icon'

/**
 * Loop Studio graph model.
 *
 * This mirrors the vocabulary of a Machinations-style diagram: nodes that hold,
 * produce, consume, route, or convert resources, wired together with resource
 * connections (they carry resources) and state connections (they read one
 * node's state and modify another). Execution semantics live in src/engine and
 * are documented in SEMANTICS.md — this file is only the shape of the data.
 */

/** The six flow kinds the engine executes. */
export type FlowNodeKind = 'pool' | 'source' | 'drain' | 'gate' | 'converter' | 'end'
/** loop-model/1 (SEMANTICS-M.md) — annotation kinds: no ports, no engine
 *  phase, referenced only from expressions. */
export type ModelNodeKind = 'parameter' | 'register'
export type NodeKind = FlowNodeKind | ModelNodeKind

/** When a node fires during a simulation step. */
export type Activation = 'passive' | 'automatic' | 'onStart' | 'interactive'

export type PushMode = 'pushAny' | 'pushAll'
export type PullMode = 'pullAny' | 'pullAll'
export type ResourceMode = PushMode | PullMode

export type GateDistribution = 'deterministic' | 'probabilistic'

/** docs/flow-colour-and-compact-nodes.md FC-2 — an optional flow colour on
 *  any node or edge: upper-case `#RRGGBB`, absent when none. Decorative only:
 *  outside the engine digest, cosmetic in the revision digest, never a reason
 *  to reset a run (`src/model/model/accent.ts`). */
export type FlowColour = { accent?: string }

/** SEMANTICS-R12.md — an optional icon on the six flow kinds: an id of the fixed
 *  registry (`src/model/model/icon.ts`), absent when none. Visual only: outside
 *  the engine digest, cosmetic in the revision digest, never a reason to reset a
 *  run. Parameter and Register carry none (a value there is dropped on read). */
export type FlowIcon = { icon?: NodeIconId }

export type PoolData = FlowColour & FlowIcon & {
  kind: 'pool'
  label: string
  activation: Activation
  /** Resources present when the simulation starts. */
  initial: number
  /** Upper bound on stored resources; null means unbounded. */
  capacity: number | null
  mode: ResourceMode
  /** loop-model/1 §M4 — advisory resource-type tag; changes no number. */
  resourceType?: string
  /** loop-model/4 (SEMANTICS-M4.md §M4-2) — the amount unit `initial` and
   *  `capacity` are authored in (`L`), one of the kind's declared units.
   *  Absent / unresolvable ⇒ the base unit. The engine reads the derived value. */
  unit?: string
}

export type SourceData = FlowColour & FlowIcon & {
  kind: 'source'
  label: string
  activation: Activation
  mode: PushMode
}

export type DrainData = FlowColour & FlowIcon & {
  kind: 'drain'
  label: string
  activation: Activation
  mode: PullMode
}

export type GateData = FlowColour & FlowIcon & {
  kind: 'gate'
  label: string
  activation: Activation
  distribution: GateDistribution
  /** all-or-nothing intake; optional, defaults to 'pullAny' */
  mode?: PullMode
}

export type ConverterData = FlowColour & FlowIcon & {
  kind: 'converter'
  label: string
  activation: Activation
  mode: PullMode
}

export type EndData = FlowColour & FlowIcon & {
  kind: 'end'
  label: string
  activation: Activation
  /** all-or-nothing intake when pool-fed; optional, defaults to 'pullAny' */
  mode?: PullMode
}

export type RegisterFormat = 'int' | 'float' | 'percent'

/** loop-model/1 §M1 — a fixed, user-tuned numeric input. `value` is the only
 *  semantic field; `min` / `max` / `step` / `unit` are advisory hints. Never
 *  `invalid`. Has no ports; referenced only from expressions.
 *
 *  docs/data-import.md §DI9 / §DI13 (`loop-revision/8`, SEMANTICS-R8.md) —
 *  `sourceTableId` / `sourceKey` / `sourceColumnId` (the generating triple)
 *  and `labelAutoComposed` are optional data-import provenance, absent on a
 *  hand-created Parameter. Kept in sync with `src/model/model/parameter.ts`'s
 *  own `ParameterData` (the canonical defensive-read shape). */
export type ParameterData = FlowColour & {
  kind: 'parameter'
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  unit?: string
  sourceTableId?: string
  sourceKey?: string
  sourceColumnId?: string
  labelAutoComposed?: boolean
}

/** loop-model/1 §M2 — a derived readout: `expr` is a `loop-expr/1` string in
 *  §X8 canonical form (default `"0"`); the Register stores no value. `unit` /
 *  `format` are advisory display hints. Has no ports. */
export type RegisterData = FlowColour & {
  kind: 'register'
  label: string
  expr: string
  unit?: string
  format?: RegisterFormat
}

export type FlowNodeData = PoolData | SourceData | DrainData | GateData | ConverterData | EndData
export type ModelNodeData = ParameterData | RegisterData

export type NodeData = FlowNodeData | ModelNodeData

/** How a state connection acts on its target. #645 retired `node`: a document
 *  that carries it, or any other mode, is refused when it is read. */
export type StateMode = 'label' | 'trigger' | 'activator'

/** loop-revision/3 (SEMANTICS-R3.md) — edge-routing user intent. Cosmetic wire
 *  content: projected + diffed + dirty-tracked, never engine-affecting. Absent
 *  `route` ⇒ Bézier (the writer never emits `"bezier"`). `waypoints` is
 *  meaningful only with `route: "orthogonal"`; each point is world-space finite,
 *  kept verbatim, in user order (§R3-1.1 / §R3-2). The computed path is NOT
 *  stored. loop-revision/10 (SEMANTICS-R10.md) adds `"straight"`, a direct
 *  line that takes no waypoints. */
export type EdgeRoutingData = {
  route?: 'orthogonal' | 'straight'
  waypoints?: { x: number; y: number }[]
  /** Node structure, first implementation (scratch/share/connection-editing-2/
   *  17-implementation-rules.md §2 and §4.2, NS4.2 P1) — the FACE of the node
   *  each end of the connection leaves from / arrives at. Cosmetic like `route`:
   *  projected, diffed, dirty-tracked, undoable, never engine-affecting; the
   *  handle ids stay the kind channel and are NOT changed by a face. Absent ⇒
   *  today's faces by kind (resource right → left, state bottom → top). The
   *  revision-spec version policy for this field is still open (§4.2). */
  ports?: EdgePorts
}

export type PortFace = 'top' | 'right' | 'bottom' | 'left'
export type EdgePorts = { source?: PortFace; target?: PortFace }

export type ResourceEdgeData = EdgeRoutingData & FlowColour & {
  kind: 'resource'
  /** Flow expression: "1", "all", "2D6", "1-3", "25%", ... (parsed by the engine). */
  flow: string
  /** loop-model/1 §M4 — advisory resource-type tag; changes no number. */
  resourceType?: string
  /** loop-model/4 (SEMANTICS-M4.md §M4-2) — the unit a constant `flow` is
   *  authored in (`L`, `L/min`, `MW`). Absent / unresolvable ⇒ the base unit
   *  per step. The engine reads the derived value. */
  unit?: string
}

export type StateEdgeData = EdgeRoutingData & FlowColour & {
  kind: 'state'
  mode: StateMode
  /** Modifier or condition expression, e.g. "+1" or ">=5". Unused for triggers. */
  expr: string
  /** `trigger` only: integer ≥ 0 steps before delivery (SEMANTICS-S.md §S6).
   *  `deliveryStep = firedStep + delay + 1`. Absent / invalid ⇒ 0. */
  delay?: number
  /** CSU / loop-state/3 (SEMANTICS-S3.md) — `label` only. Absent / `"phase0"`
   *  = the loop-state/1 unconditional Phase-0 label (default, byte-identical).
   *  `"afterPull"` = Phase 2.5, after the pull, gated by `when`. Parser +
   *  validation in `src/engine/stateExpr.ts`, shared with the Inspector. */
  timing?: 'phase0' | 'afterPull'
  /** `timing: "afterPull"` only, required there. The only value in v1:
   *  `"source-fired"` — the edit applies iff `source` fired THIS step. */
  when?: 'source-fired'
}

export type LoopEdgeData = ResourceEdgeData | StateEdgeData

export type LoopNode = Node<NodeData, NodeKind>
export type LoopEdge = Edge<LoopEdgeData, 'loop'>
