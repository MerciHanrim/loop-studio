// Project Revision / Proposal — pure foundation (SEMANTICS-R.md, loop-revision/1).
//
// Slice 1A: types + constants, id validation + a secure mint, the canonical
// revision projection / JSON / digest (§R4), the RevisionDiff (§R5), the
// defensive `project` reader (§R10 steps 3/6), and the *pure* export planners
// (§R2.1 / §R6). NO store, NO autosave, NO UI, NO download side effects — the
// lifecycle that consumes these lands in Slice 1B.

import { edgeHasRoutingIntent, edgeIsStraight } from './edgeRouting'
import { defaultData } from './factory'
import { canonicalPorts, edgePortKind } from './ports'
import {
  normalizeResourceType,
  readAccent,
  readIcon,
  readParameterData,
  readRegisterData,
} from './model'
import { keepDataImportTables, normalizeGraph, readDataImportTable, readDataImports, readSavedFrames, schemaForModelVersion, toDocEdge, toDocNode } from './serialize'
import type { ImportSourceTable, RecommendedRunConfig, SavedFrame } from './serialize'
import type { FlowNodeKind, LoopEdge, LoopNode } from './types'
import { hasKindsTable, hasModelLayer, hasTableMeaning, hasTimetables, hasUnits, isModelSemanticsLabel, modelSemanticsLabel, type ModelSemanticsLabel, type ModelSemanticsVersion } from './modelVersion'
import { canonicalKinds, readKindsAt, type ResourceKindDecl } from './kinds'
import { canonicalTimetable, readTimetables, type Timetable } from './timetable'
import { anyUnchecked, canonicalPhase, readPhases, type DocPhase } from './phases'
import { canonicalDocTime, readDocTime, type DocTime } from './units'
import { sha256Hex, sha256Js, utf8ByteLength, utf8Bytes } from './workspace'

// ── constants & formats (§R11) ──────────────────────────────────────────────

export const PROJECT_SCHEMA = 'loop-revision/1'
export const PROJECT_VERSION = 1

/** Crockford base32 — no I L O U (case-insensitive input, uppercase output). */
export const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const ID_BODY_LEN = 26
export const PROJECT_ID_RE = /^proj_[0-9A-HJKMNP-TV-Z]{26}$/
export const REVISION_ID_RE = /^rev_[0-9A-HJKMNP-TV-Z]{26}$/

export const LINEAGE_MAX = 64

/**
 * #873 (SEMANTICS-R.md §R1) — every lineage this build composes anew (a Project
 * revision on the dirty path, a proposal, an Apply): the new parent first, then
 * the older list in its own order with any id already listed dropped (the first
 * kept), and only then the `LINEAGE_MAX` cut, so a repeat never pushes a real
 * ancestor out. A lineage that is only read (a file's, the autosaved header's)
 * or written again unchanged keeps what it holds (§R2).
 */
export function extendLineage(parent: string, older: readonly string[]): string[] {
  const out = [parent]
  const seen = new Set(out)
  for (const id of older) {
    if (out.length >= LINEAGE_MAX) break
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export const AUTHOR_NAME_KEY = 'loop-studio:author'
export const AUTHOR_NAME_MAX_BYTES = 80
export const AUTHOR_NOTE_MAX_BYTES = 1000
export const REVISION_FILE_MAX_BYTES = 8 * 1024 * 1024
/** lowercase 64-hex — a SHA-256 digest string */
export const HEX64 = /^[0-9a-f]{64}$/

// ── errors ─────────────────────────────────────────────────────────────────

/** Thrown by `mintId` when no secure RNG is available — export must abort
 *  (R-INV-12; `Math.random()` is never a fallback). */
export class SecureRandomUnavailableError extends Error {
  constructor() {
    super('secure random source unavailable — cannot mint a project/revision id')
    this.name = 'SecureRandomUnavailableError'
  }
}

/** Thrown by the canonical projection when it meets content it cannot project:
 *  a non-finite number (§R4.1), an unseatable model node (§R2-1.1), or — #420 —
 *  a node whose kind is not a node kind at all. The content is invalid for
 *  revision purposes. `node` is set when ONE node is the cause, so the UI can
 *  name it (its id, label and the kind it carries). */
export class InvalidRevisionContentError extends Error {
  readonly node?: { id: string; label: string; kind: string }
  /** #619 item 5 — why the content was refused. Its message, and the reason a
   *  refusal shows (`invalidContentReason`), say that cause; before, every cause
   *  but an unknown kind read "non-finite number". */
  readonly contentCause: InvalidRevisionContentCause
  constructor(where: string, node?: { id: string; label: string; kind: string }, cause?: InvalidRevisionContentCause) {
    const c: InvalidRevisionContentCause = node ? { kind: 'unknown-kind' } : (cause ?? { kind: 'non-finite', where })
    super(
      c.kind === 'unknown-kind' ? `node ${node!.id} has kind "${node!.kind}", which is not a node kind`
      : c.kind === 'unreadable-model-node' ? `node ${c.nodeId} (${c.nodeKind}) cannot be read: ${c.detail}`
      : c.kind === 'model-node-in-v1' ? `node ${c.nodeId}: a ${c.nodeKind} node is not loop-revision/1 content`
      : c.kind === 'invariant' ? c.detail
      : `non-finite number in revision content at ${c.where}`,
    )
    this.name = 'InvalidRevisionContentError'
    this.contentCause = c
    if (node) this.node = node
  }
}

/** #619 follow-up — WHERE a non-finite number sits, structured so a message can
 *  name the element by its label and the field by its own name (`where` stays
 *  the model-layer text). A node's field is `position`, `initial` or
 *  `capacity`; an edge's `delay` or `waypoint`; a frame's `rect`; an imported
 *  row's field is the column id. */
export type ContentElement =
  | { type: 'node'; id: string; field: 'position' | 'initial' | 'capacity' }
  | { type: 'edge'; id: string; field: 'delay' | 'waypoint' }
  | { type: 'frame'; id: string; field: 'rect' }
  | { type: 'importRow'; id: string; field: string }

/** #619 item 5 — what made the canonical projection refuse content */
export type InvalidRevisionContentCause =
  | { kind: 'non-finite'; where: string; element?: ContentElement }
  | { kind: 'unreadable-model-node'; nodeId: string; nodeKind: string; detail: string }
  | { kind: 'model-node-in-v1'; nodeId: string; nodeKind: string }
  | { kind: 'unknown-kind' }
  | { kind: 'invariant'; detail: string }

/** #619 item 5 — the refusal reason for content the projection cannot read, as
 *  a result check or a structure insert shows it (model-layer English, like the
 *  other reasons): the node and the reader's own reason, or for a genuine
 *  non-finite number the long-standing sentence and where it is. No stack, no
 *  error class name. */
export function invalidContentReason(e: InvalidRevisionContentError): string {
  const c = e.contentCause
  switch (c.kind) {
    case 'non-finite':
      return `A node or edge holds a non-finite number (NaN / Infinity): ${c.where}.`
    case 'unreadable-model-node':
      return `Node ${c.nodeId} (${c.nodeKind}) cannot be read: ${c.detail}.`
    case 'model-node-in-v1':
      return `Node ${c.nodeId} is a ${c.nodeKind} node, which a version 1 document cannot hold.`
    case 'unknown-kind':
      return `Node ${e.node!.id}: unknown kind "${e.node!.kind}".`
    case 'invariant':
      return 'The graph cannot be read as revision content.'
  }
}

// ── wire types (§R1) ───────────────────────────────────────────────────────

export type ProjectRole = 'revision' | 'proposal'

export type ProjectAuthor = { name?: string; note?: string }
export type ProjectMeta = {
  title?: string
  createdAt?: string
  author?: ProjectAuthor
  tool?: string
}

export type CanonicalNode = {
  id: string
  position: { x: number; y: number }
  data: Record<string, unknown>
}
export type CanonicalEdge = {
  id: string
  source: string
  target: string
  sourceHandle: string | null
  targetHandle: string | null
  data: Record<string, unknown>
}
export type CanonicalContent = {
  nodes: CanonicalNode[]
  edges: CanonicalEdge[]
  recommendedRunConfig?: Record<string, unknown>
  /**
   * loop-revision/5 (SEMANTICS-R5.md §R5-2.1) — the saved MANUAL group frames.
   * A trailing key AFTER `recommendedRunConfig`, BEFORE `modelSemantics`;
   * present **iff** ≥ 1 entry survives the §R5-1.1 read AND the projection runs
   * under the model layer (v2+). Absent ⇒ ≤ v4 canonical bytes / digest
   * unchanged (R5-INV-2). `cosmetic`: never `engineAffecting` /
   * `advisoryAffecting`. Array order is file order — not re-sorted.
   */
  frames?: { id: string; label: string; rect: { x: number; y: number; w: number; h: number }; color?: string }[]
  /**
   * `loop-revision/8` (`SEMANTICS-R8.md` §R8-2.1) — the saved data-import
   * source records. A trailing key AFTER `frames`, BEFORE `modelSemantics`;
   * present **iff** ≥ 1 entry survives the §R8-1.1 read AND the projection
   * runs under the model layer (v2+). Absent ⇒ ≤ v7 canonical bytes / digest
   * unchanged (R8-INV-2). `provenance`-tagged (§R8-3): not `cosmetic` like
   * `frames` — it doesn't affect the engine today, but it changes the MEANING
   * of a future refresh, so it is real content someone might git-diff or
   * three-way-merge. Array order is file order — not re-sorted.
   */
  dataImports?: ImportSourceTable[]
  /**
   * loop-model/3 (SEMANTICS-M3.md §M3-6) — the kinds table. A trailing key
   * AFTER `dataImports`, BEFORE `modelSemantics`; present **iff** ≥ 1 entry
   * survives the §M3-1 read AND the projection runs at a version that has a
   * kinds table (`hasKindsTable`). Absent ⇒ earlier canonical bytes / digest
   * unchanged. Engine input (a conserved kind can refuse the run), so a
   * different table hashes differently. Array order is file order.
   */
  kinds?: ResourceKindDecl[]
  /**
   * loop-model/4 (SEMANTICS-M4.md §M4-6) — the step length. A trailing key
   * AFTER `kinds`, BEFORE `modelSemantics`; present **iff** the document
   * declares one AND the projection runs at a version with units
   * (`hasUnits`). `step` only — `display` is presentation. Engine input (a
   * per-time field's engine value depends on it).
   */
  time?: { step: DocTime['step'] }
  /**
   * loop-model/5 (SEMANTICS-M5.md §M5-7) — the timetables, as decimal text. A
   * trailing key AFTER `time`, BEFORE `modelSemantics`; present **iff** a table
   * survives the §M5-2 read AND the projection runs at a version with tables.
   * Engine input: a table's points set what every step moves.
   */
  timetables?: Timetable[]
  /**
   * loop-revision/13 (SEMANTICS-R13.md §R13-2) — the phases of a run as the
   * author named them (docs/run-phases.md). A trailing key AFTER `timetables`,
   * BEFORE `modelSemantics`; present **iff** ≥ 1 phase survives `readPhases`
   * AND the projection runs under the model layer. Absent ⇒ earlier canonical
   * bytes / digest unchanged (R13-INV-1). A guide, never engine input: never
   * `engineAffecting` / `advisoryAffecting`. Array order is file order, which
   * the read keeps in step order.
   */
  phases?: DocPhase[]
  /**
   * loop-model/2 (SEMANTICS-M2.md §M2-8) — the model-semantics discriminator.
   * Present (as `"loop-model/2"`, or `"loop-model/N"` for a later version N)
   * **iff** the document declares a model-layer version (`hasModelLayer`,
   * `modelVersion.ts`). Absent for every v1 document, so a v1 graph's
   * canonical bytes — and its `fullContentDigest` — are **unchanged**. A v2
   * document and a byte-identical v1 document therefore hash differently, as
   * they must: the same `flow: "@p"` runs the v1 fallback in one and resolves
   * the Parameter in the other. Ratified into `loop-revision/4`.
   */
  modelSemantics?: ModelSemanticsLabel
}

/** loop-model/2 — the document model-semantics version a projection is taken at. */
export type CanonModelVersion = ModelSemanticsVersion

export type ProposalBase = {
  revisionId: string
  contentDigest: string
  content: CanonicalContent
}
export type AppliedProposal = {
  proposalId: string
  baseId: string
  baseDigest: string
}

/** The `project` object as it appears in a file (§R1). */
export type ProjectPayload = {
  schema: string
  version: number
  projectId: string
  revisionId: string
  parentId: string | null
  role: ProjectRole
  /** `fullContentDigest` of THIS file's own canonical revision content (the
   *  proposed content for a proposal). Optional integrity field — a reader that
   *  has the loaded graph cross-checks it; a mismatch drops the whole `project`
   *  payload (the graph still loads, R-INV-10); its absence is not an error. */
  contentDigest?: string
  base?: ProposalBase
  appliedProposal?: AppliedProposal
  lineage?: string[]
  meta?: ProjectMeta
  /** SEMANTICS-R10.md §R10-6 — the revision semantics the writer recorded the
   *  file with (`loop-revision/N`). Written by every build from `/10` on;
   *  absent in older files. Not content: outside every digest. */
  semantics?: string
}

/** the revision semantics this build writes into a header (§R10-6; `/15` since
 *  SEMANTICS-R15.md — the `unchecked` mark of a phase; `/14` was the kinds
 *  table, the step length and the timetables as chosen units of an Apply, which
 *  changed no projection and no digest; `/13` the phases of a run) */
export const REVISION_SEMANTICS = 'loop-revision/15'
const SEMANTICS_RE = /^loop-revision\/([1-9][0-9]{0,3})$/
/** the `N` of {@link REVISION_SEMANTICS} — what this reader can verify */
const OWN_SEMANTICS_N = Number(SEMANTICS_RE.exec(REVISION_SEMANTICS)![1])

/** §R10-6 — the `N` a header declares, or 0 when it declares none (a file
 *  written before `/10`, or an unreadable value) */
export function declaredSemantics(project: { semantics?: unknown } | null | undefined): number {
  const m = typeof project?.semantics === 'string' ? SEMANTICS_RE.exec(project.semantics) : null
  return m ? Number(m[1]) : 0
}

/** §R10-6 / docs/edge-routing.md §ER15.1 — a record whose header declares
 *  semantics before `/10` keeps its Curved labels where they were recorded */
export const recordKeepsLabels = (project: { semantics?: unknown } | null | undefined): boolean => declaredSemantics(project) < 10

// ── id validation & secure mint (§R11) ─────────────────────────────────────

export const isProjectId = (s: unknown): s is string =>
  typeof s === 'string' && PROJECT_ID_RE.test(s)
export const isRevisionId = (s: unknown): s is string =>
  typeof s === 'string' && REVISION_ID_RE.test(s)

/** 26 Crockford-base32 chars from `crypto.getRandomValues`. Rejection-samples
 *  so every char is uniform over the 32-symbol alphabet. Throws
 *  `SecureRandomUnavailableError` if no secure RNG is present. */
export function mintId(prefix: 'proj' | 'rev'): string {
  const g = globalThis.crypto
  if (!g || typeof g.getRandomValues !== 'function') throw new SecureRandomUnavailableError()
  const out: string[] = []
  const buf = new Uint8Array(ID_BODY_LEN * 2)
  while (out.length < ID_BODY_LEN) {
    try {
      g.getRandomValues(buf)
    } catch {
      throw new SecureRandomUnavailableError()
    }
    for (let i = 0; i < buf.length && out.length < ID_BODY_LEN; i++) {
      const v = buf[i] & 0x1f // 0..31 — the alphabet is exactly 32 symbols, no bias
      out.push(ID_ALPHABET[v])
    }
  }
  return `${prefix}_${out.join('')}`
}

// ── number / string normalisation (§R4.1) ─────────────────────────────────

function numOrThrow(n: number, where: string, element: ContentElement): number {
  if (!Number.isFinite(n)) throw new InvalidRevisionContentError(where, undefined, { kind: 'non-finite', where, element })
  return n === 0 ? 0 : n // collapse -0; otherwise keep full precision (no rounding)
}

// ── canonical projection (§R4.2) ──────────────────────────────────────────

/** node `data` keys, in the frozen emit order, by kind (§R4.2 FIELDS_BY_KIND).
 *  `loop-revision/2` (`SEMANTICS-R2.md` §R2-2.2) appends a trailing
 *  `resourceType` to `pool` — emitted **only** when the normalised value is
 *  non-empty, so a graph with no resource types projects byte-identically to
 *  `loop-revision/1` (R2-INV-2). */
const NODE_FIELDS: Record<FlowNodeKind, readonly string[]> = {
  pool: ['kind', 'label', 'activation', 'initial', 'capacity', 'mode', 'resourceType', 'accent', 'icon', 'unit'],
  source: ['kind', 'label', 'activation', 'mode', 'accent', 'icon'],
  drain: ['kind', 'label', 'activation', 'mode', 'accent', 'icon'],
  gate: ['kind', 'label', 'activation', 'distribution', 'mode', 'accent', 'icon'],
  converter: ['kind', 'label', 'activation', 'mode', 'accent', 'icon', 'run'],
  end: ['kind', 'label', 'activation', 'mode', 'accent', 'icon'],
}
// `loop-revision/12` (SEMANTICS-R12.md) appends a trailing `icon` (a registered
// icon id, `src/model/model/icon.ts`) to the six flow kinds only — emitted only
// when set, so a document with no icon projects byte-identically to before
// (R12-INV-1). Parameter and Register never carry one.
// `loop-revision/9` (SEMANTICS-R9.md) appends a trailing `accent` (the flow
// colour, docs/flow-colour-and-compact-nodes.md FC-2) to EVERY node and edge
// list here and below — emitted only when set, so a document with no flow
// colour projects byte-identically to before (R9-INV-1).
/** `loop-revision/2` (`SEMANTICS-R2.md` §R2-2.1) — new node kinds, exact field
 *  order. Only reached for a `data.kind` of `parameter` / `register`.
 *  `loop-revision/8` (`SEMANTICS-R8.md` §R8-2.2) appends `sourceTableId`,
 *  `sourceKey`, `sourceColumnId`, `labelAutoComposed`, trailing, to
 *  `parameter` only — each emitted only when `readParameterData` returns it
 *  (i.e. non-default), so a Parameter with no data-import provenance projects
 *  byte-identically to before (R8-INV-2), exactly like `resourceType` /
 *  `route` / `timing` before it. */
const MODEL_NODE_FIELDS: Record<'parameter' | 'register', readonly string[]> = {
  parameter: [
    'kind', 'label', 'value', 'min', 'max', 'step', 'unit',
    'sourceTableId', 'sourceKey', 'sourceColumnId', 'labelAutoComposed', 'accent',
  ],
  register: ['kind', 'label', 'expr', 'unit', 'format', 'accent'],
}
/** edge `data` keys, in the frozen emit order, by kind (§R4.2 EDGE_FIELDS_BY_KIND).
 *  `loop-revision/2` appends a trailing `resourceType` to `resource`;
 *  `loop-revision/3` (SEMANTICS-R3.md §R3-2.1) appends `route` then `waypoints`
 *  to **both** kinds — `resourceType` is NOT a `state`-edge field. CSU /
 *  loop-state/3 (SEMANTICS-S3.md, CSU9-D4) appends `timing` then `when`,
 *  trailing, to `state` only — deliberately `engine` (§R5-3 `fieldTag`
 *  default), not `cosmetic` like `route` / `waypoints`: they change what a
 *  step computes. Each new key is emitted only when non-default. */
// Node structure, first implementation (17-implementation-rules.md §4.2) —
// `ports` (the port faces) appended TRAILING to both kinds, cosmetic like
// `route`; emitted only when a face is stored, so a document without faces
// projects to the same bytes as before. The revision-spec version policy for
// this field is NOT decided here (open until the older-version round-trip
// check); this is the projection a face needs to be diffed and dirty-tracked.
const EDGE_FIELDS: Record<'resource' | 'state', readonly string[]> = {
  resource: ['kind', 'flow', 'resourceType', 'route', 'waypoints', 'accent', 'ports', 'unit'],
  state: ['kind', 'mode', 'expr', 'delay', 'route', 'waypoints', 'timing', 'when', 'accent', 'ports'],
}

const MODEL_NODE_KINDS = new Set(['parameter', 'register'])
/** every recognised node `data.kind` (flow + model). */
const NODE_KINDS = new Set(['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register'])
const MODEL_KINDS = MODEL_NODE_KINDS

/**
 * `SEMANTICS-R2.md` §R2-1 — the purely-syntactic v1/v2 content predicate, run
 * on **normalised** nodes/edges (kind + normalised `resourceType` only). A doc
 * is `loop-revision/2` content iff it has a `parameter` / `register` node, or a
 * `pool` / `resource`-edge with a non-empty normalised `resourceType`. Inferred
 * from content — never a stored header field.
 */
export function isModelLayerContent(doc: {
  nodes: { data?: { kind?: unknown; resourceType?: unknown } | null }[]
  edges: { data?: { kind?: unknown; resourceType?: unknown } | null }[]
}): boolean {
  for (const n of doc.nodes) {
    const k = n.data?.kind
    if (k === 'parameter' || k === 'register') return true
    if (k === 'pool' && normalizeResourceType(n.data?.resourceType).value !== null) return true
  }
  for (const e of doc.edges) {
    if (e.data?.kind === 'resource' && normalizeResourceType(e.data?.resourceType).value !== null) return true
  }
  return false
}

/**
 * `SEMANTICS-R6.md` §R6-1 — the CSU / loop-state/3 wire-level content
 * predicate, run on **normalised** edges. A doc is `loop-revision/6` content
 * iff any `state` edge carries a `when` (any string — recognised or not) or a
 * `timing` other than absent / the literal `"phase0"` — i.e. exactly the
 * condition under which `projectEdge`'s `timing` / `when` branches (§R6-2)
 * emit something. Inferred from content — never a stored header field. A
 * doc may be both `loop-revision/6` and `loop-model/2` / have routing /
 * frames; this predicate is independent of those.
 */
export function isCsuContent(doc: {
  edges: { data?: { kind?: unknown; timing?: unknown; when?: unknown } | null }[]
}): boolean {
  for (const e of doc.edges) {
    if (e.data?.kind !== 'state') continue
    if (e.data?.when !== undefined) return true
    if (e.data?.timing !== undefined && e.data.timing !== 'phase0') return true
  }
  return false
}

/**
 * `SEMANTICS-R8.md §R8-1` — the data-import wire-level content predicate. This
 * predicate checks storage SHAPE ALONE — key presence, never whether an FK
 * resolves, a row is well-formed, or a value's TYPE is even valid — matching
 * the "presence, not validity" contract this doc's design settled on. A doc
 * is `loop-revision/8` content iff any `parameter` node's `data` carries any
 * of the four provenance keys, however invalid its value.
 *
 * Deliberately callable on EITHER raw or normalised node data — a key's mere
 * presence is what matters, not whether it survives normalisation. This
 * matters concretely: `readParameterData` (called from `normalizeNode`,
 * called from `normalizeGraph`) drops a wrong-TYPED provenance value (e.g.
 * `sourceTableId: 42`) before it ever reaches a normalised node's `data` —
 * correct for the CANONICAL PROJECTION (an invalid value must never appear in
 * emitted content), but wrong for CLASSIFICATION, which must still see the
 * key. So `readRevisionSide` deliberately calls this on its OWN raw `graph.nodes`
 * argument, before its internal `normalizeGraph` call — see that function's
 * `hasDataImportNode` for why, and its `rawDataImportSignal` for the
 * `deserialize`-fed case where even that raw argument has already been
 * normalised once upstream. An INCOHERENT but validly-typed partial triple
 * (e.g. `sourceKey` present, `sourceTableId` / `sourceColumnId` absent) is
 * visible either way, since `readParameterData` keeps each such field
 * independently verbatim (no cross-field coherence requirement, §DI9 / the
 * parameter.ts header comment). The graph-level `dataImports` half of this
 * predicate is checked separately in `readRevisionSide`, mirroring exactly
 * how `hasFrames` is computed there.
 */
export function isDataImportContent(doc: {
  nodes: { data?: { kind?: unknown; sourceTableId?: unknown; sourceKey?: unknown; sourceColumnId?: unknown; labelAutoComposed?: unknown } | null }[]
}): boolean {
  for (const n of doc.nodes) {
    if (n.data?.kind !== 'parameter') continue
    if (
      n.data.sourceTableId !== undefined ||
      n.data.sourceKey !== undefined ||
      n.data.sourceColumnId !== undefined ||
      n.data.labelAutoComposed !== undefined
    ) {
      return true
    }
  }
  return false
}

/** normalised node data: kind defaults filled, `mode` made explicit */
function normNodeData(n: LoopNode): Record<string, unknown> {
  const kind = n.data.kind
  const merged: Record<string, unknown> = {
    ...(defaultData(kind) as unknown as Record<string, unknown>),
    ...(n.data as unknown as Record<string, unknown>),
    kind,
  }
  // `end` / `gate` `mode` default when the type leaves it optional
  if ((kind === 'gate' || kind === 'end') && merged.mode == null) merged.mode = 'pullAny'
  return merged
}

/**
 * `modelLayer: false` is the **literal `loop-revision/1` projection** — it
 * emits none of the `loop-revision/2` additions and *throws* if it meets a
 * `parameter` / `register` node. `readRevisionSide` verifies a v1 side against
 * this projection (§R2-5 / R2-INV-3) before lifting into the `modelLayer: true`
 * compare model.
 */
function projectNode(n: LoopNode, modelLayer: boolean): CanonicalNode {
  const kind = n.data.kind as string
  const position = {
    x: numOrThrow(n.position?.x ?? 0, `node ${n.id} position.x`, { type: 'node', id: n.id, field: 'position' }),
    y: numOrThrow(n.position?.y ?? 0, `node ${n.id} position.y`, { type: 'node', id: n.id, field: 'position' }),
  }
  const rawData = n.data as unknown as Record<string, unknown>

  // loop-revision/2 (§R2-2.1) — parameter / register. Defensive read first: an
  // unseatable shape is a malformed FILE (§R2-1.1), surfaced the same way a
  // non-finite number is (InvalidRevisionContentError ⇒ the caller drops
  // `project`, the graph still loads — R-INV-10 / R2-INV-9).
  if (MODEL_NODE_KINDS.has(kind)) {
    if (!modelLayer) {
      throw new InvalidRevisionContentError(`node ${n.id}`, undefined, { kind: 'model-node-in-v1', nodeId: n.id, nodeKind: kind })
    }
    const read = kind === 'parameter' ? readParameterData(rawData) : readRegisterData(rawData)
    if (!read.ok) throw new InvalidRevisionContentError(`node ${n.id}`, undefined, { kind: 'unreadable-model-node', nodeId: n.id, nodeKind: kind, detail: read.detail })
    const nd = read.data as unknown as Record<string, unknown>
    const data: Record<string, unknown> = {}
    for (const f of MODEL_NODE_FIELDS[kind as 'parameter' | 'register']) {
      if (nd[f] !== undefined) data[f] = nd[f]
    }
    return { id: n.id, position, data }
  }

  const fields = NODE_FIELDS[kind as FlowNodeKind] as readonly string[] | undefined
  if (!fields) {
    // #420 — a kind that is neither a flow nor a model kind (a hand-made file:
    // `deserialize` keeps it and the canvas draws it with the fallback node).
    // There is no field list to project, and a raw `TypeError` here was
    // reported by Export as a missing secure random source.
    const label = typeof rawData?.label === 'string' ? rawData.label : ''
    throw new InvalidRevisionContentError(`node ${n.id}`, { id: n.id, label, kind: String(kind) })
  }
  const src = normNodeData(n)
  const data: Record<string, unknown> = {}
  for (const f of fields) {
    if (f === 'resourceType') {
      // loop-revision/2 (§R2-2.2) — trailing, only when non-empty after §M4.1
      if (!modelLayer) continue
      const rt = normalizeResourceType(src.resourceType).value
      if (rt !== null) data.resourceType = rt
      continue
    }
    if (f === 'accent') {
      // loop-revision/9 — trailing, only when a stored-form colour is present
      if (!modelLayer) continue
      const a = readAccent(src.accent)
      if (a !== undefined) data.accent = a
      continue
    }
    if (f === 'icon') {
      // loop-revision/12 — trailing, only when a registered id is present
      if (!modelLayer) continue
      const i = readIcon(src.icon)
      if (i !== undefined) data.icon = i
      continue
    }
    if (f === 'run') {
      // loop-model/6 (SEMANTICS-M6.md) — trailing, only when a rule is present (a
      // document before /graph/6 never carries one: `deserialize` drops it)
      if (modelLayer && src.run !== undefined) data.run = src.run
      continue
    }
    if (f === 'unit') {
      // loop-model/4 (SEMANTICS-M4.md §M4-6) — trailing, only when a non-empty
      // unit text is present (a document before /graph/4 never carries one:
      // `deserialize` drops it), so earlier bytes are untouched
      if (!modelLayer) continue
      if (typeof src.unit === 'string' && src.unit !== '') data.unit = src.unit
      continue
    }
    let v = src[f]
    if (f === 'capacity') {
      // pool capacity: number (finite) or null (unbounded); absent ⇒ null
      v = v == null ? null : numOrThrow(v as number, `node ${n.id} data.capacity`, { type: 'node', id: n.id, field: 'capacity' })
    } else if (f === 'initial') {
      v = numOrThrow((v ?? 0) as number, `node ${n.id} data.initial`, { type: 'node', id: n.id, field: 'initial' })
    }
    data[f] = v
  }
  return { id: n.id, position, data }
}

function projectEdge(e: LoopEdge, modelLayer: boolean): CanonicalEdge {
  const kind: 'resource' | 'state' = e.data?.kind === 'state' ? 'state' : 'resource'
  const fields = EDGE_FIELDS[kind]
  const src = e.data as Record<string, unknown> | undefined
  const data: Record<string, unknown> = {}
  for (const f of fields) {
    if (f === 'kind') data.kind = kind
    else if (f === 'delay') data.delay = numOrThrow(((src?.delay ?? 0) as number) || 0, `edge ${e.id} data.delay`, { type: 'edge', id: e.id, field: 'delay' })
    else if (f === 'expr') data.expr = (src?.expr ?? '') as string
    else if (f === 'flow') data.flow = (src?.flow ?? '') as string
    else if (f === 'mode') data.mode = src?.mode
    else if (f === 'resourceType') {
      // loop-revision/2 (§R2-2.2) — trailing, only when non-empty after §M4.1
      if (!modelLayer) continue
      const rt = normalizeResourceType(src?.resourceType).value
      if (rt !== null) data.resourceType = rt
    }
    else if (f === 'unit') {
      // loop-model/4 (§M4-6) — trailing, only when a non-empty unit text is present
      if (!modelLayer) continue
      if (typeof src?.unit === 'string' && src.unit !== '') data.unit = src.unit
    }
    else if (f === 'route') {
      // loop-revision/3 (§R3-2.1) — conservative: only under the v2/v3
      // projection, and only when `route === "orthogonal"` survived.
      if (!modelLayer) continue
      if (src?.route === 'orthogonal') data.route = 'orthogonal'
      // SEMANTICS-R10.md §R10-2 — the same slot, the new value
      else if (src?.route === 'straight') data.route = 'straight'
    }
    else if (f === 'waypoints') {
      // §R3-2.2 — array in stored order, NOT deduped, each {x, y} verbatim
      // (§R4.1: -0 -> 0, no rounding). Only with `route: "orthogonal"`.
      if (!modelLayer) continue
      const wp = src?.waypoints
      if (src?.route === 'orthogonal' && Array.isArray(wp) && wp.length > 0) {
        data.waypoints = (wp as { x: number; y: number }[]).map((p) => ({
          x: numOrThrow(p.x === 0 ? 0 : p.x, `edge ${e.id} data.waypoints.x`, { type: 'edge', id: e.id, field: 'waypoint' }),
          y: numOrThrow(p.y === 0 ? 0 : p.y, `edge ${e.id} data.waypoints.y`, { type: 'edge', id: e.id, field: 'waypoint' }),
        }))
      }
    }
    else if (f === 'timing') {
      // SEMANTICS-R6.md §R6-2 — absent / the literal "phase0" normalises away
      // so a fully-legacy graph's canonical bytes are unchanged; ANY OTHER
      // stored value is emitted VERBATIM, valid or not. The engine fail-closes
      // an unrecognised `timing` (CSU3-5) — that is a real behavioural
      // difference from both a legacy label and a valid afterPull one, so it
      // must move the digest too, not disappear like the recognised-only
      // reading used to make it.
      if (!modelLayer) continue
      if (src?.timing !== undefined && src.timing !== 'phase0') data.timing = src.timing
    }
    else if (f === 'when') {
      // §R6-2 — any stored `when` is emitted verbatim (same reasoning: an
      // unrecognised `when`, or a `when` on a `phase0` label — CSU3-5 row 2 —
      // both change engine behaviour from the no-`when` default).
      if (!modelLayer) continue
      if (src?.when !== undefined) data.when = src.when
    }
    else if (f === 'accent') {
      // loop-revision/9 — trailing, only when a stored-form colour is present
      if (!modelLayer) continue
      const a = readAccent(src?.accent)
      if (a !== undefined) data.accent = a
    }
    else if (f === 'ports') {
      // SEMANTICS-R11.md §R11-2 — trailing, the canonical form only (valid,
      // non-default faces), only when one is stored; `source` before `target`
      if (!modelLayer) continue
      const p = canonicalPorts(edgePortKind(e), src?.ports)
      if (p) data.ports = { ...(p.source ? { source: p.source } : {}), ...(p.target ? { target: p.target } : {}) }
    }
  }
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
    data,
  }
}

function projectRunConfig(c: RecommendedRunConfig | undefined): Record<string, unknown> | undefined {
  if (!c || typeof c !== 'object') return undefined
  const out: Record<string, unknown> = {}
  for (const k of ['baseSeed', 'runs', 'steps'] as const) {
    const v = c[k]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.trunc(v)
  }
  if (Array.isArray(c.tracked)) {
    const t = c.tracked.filter((x): x is string => typeof x === 'string')
    out.tracked = t
  }
  return Object.keys(out).length ? out : undefined
}

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * §R4.2 — the canonical revision projection of a graph doc. Operates on the
 * `normalizeGraph()` output; keeps `label` + full-precision `position` +
 * `recommendedRunConfig`; drops `workspace` / `project` / `meta` / selection /
 * every RF-render field. Throws `InvalidRevisionContentError` on a non-finite
 * number.
 */
export function canonicalContent(
  doc: {
    nodes: LoopNode[]
    edges: LoopEdge[]
    recommendedRunConfig?: RecommendedRunConfig
    /** loop-revision/5 — raw or already-clean saved frames (§R5-1.1 is applied
     *  here defensively, so a caller may pass either). */
    frames?: unknown
    /** `loop-revision/8` — raw or already-clean data-import source records
     *  (§R8-1.1 is applied here defensively, so a caller may pass either). */
    dataImports?: unknown
    /** loop-model/3 — raw or already-clean kinds table (§M3-1 is applied here
     *  defensively, so a caller may pass either). */
    kinds?: unknown
    /** loop-model/4 — raw or already-clean step length (§M4-3 is applied here
     *  defensively, so a caller may pass either). */
    time?: unknown
    /** loop-model/5 — raw or already-clean timetables (§M5-2 is applied here) */
    timetables?: unknown
    /** loop-revision/13 — raw or already-clean phases (`readPhases` is applied here) */
    phases?: unknown
  },
  opts: { modelLayer?: boolean; modelVersion?: CanonModelVersion } = {},
): CanonicalContent {
  // `modelLayer` defaults to `true` — the conservative `loop-revision/2`
  // projection, byte-identical to `loop-revision/1` for a graph with no model
  // layer (R2-INV-2). `readRevisionSide` passes `false` to run the literal v1
  // projection when verifying a v1 side (§R2-5).
  const modelLayer = opts.modelLayer ?? true
  const g = normalizeGraph({ nodes: doc.nodes, edges: doc.edges })
  const out: CanonicalContent = {
    nodes: g.nodes.map((n) => projectNode(n, modelLayer)).sort(byId),
    edges: g.edges.map((e) => projectEdge(e, modelLayer)).sort(byId),
  }
  const rrc = projectRunConfig(doc.recommendedRunConfig)
  if (rrc) out.recommendedRunConfig = rrc
  // loop-revision/5 (SEMANTICS-R5.md §R5-2.1) — `frames` AFTER
  // `recommendedRunConfig`, BEFORE `modelSemantics`. Only under the model layer
  // (v2+), only when ≥ 1 entry survives §R5-1.1. Array in FILE ORDER (not
  // re-sorted); per-entry key order id / label / rect(x,y,w,h) / color?; `color`
  // only when a palette id. Absent ⇒ ≤ v4 bytes untouched (R5-INV-2).
  if (modelLayer) {
    const frames = readSavedFrames(doc.frames)
    if (frames.length > 0) {
      out.frames = frames.map((f) => {
        const rect = {
          x: numOrThrow(f.rect.x, `frame ${f.id} rect.x`, { type: 'frame', id: f.id, field: 'rect' }),
          y: numOrThrow(f.rect.y, `frame ${f.id} rect.y`, { type: 'frame', id: f.id, field: 'rect' }),
          w: numOrThrow(f.rect.w, `frame ${f.id} rect.w`, { type: 'frame', id: f.id, field: 'rect' }),
          h: numOrThrow(f.rect.h, `frame ${f.id} rect.h`, { type: 'frame', id: f.id, field: 'rect' }),
        }
        return f.color
          ? { id: f.id, label: f.label, rect, color: f.color }
          : { id: f.id, label: f.label, rect }
      })
    }
  }
  // `loop-revision/8` (SEMANTICS-R8.md §R8-2.1) — `dataImports` AFTER
  // `frames`, BEFORE `modelSemantics`. Only under the model layer (v2+), only
  // when ≥ 1 entry survives §R8-1.1. Array in FILE ORDER (not re-sorted).
  // Absent ⇒ ≤ v7 bytes untouched (R8-INV-2).
  if (modelLayer) {
    const dataImports = readDataImports(doc.dataImports)
    if (dataImports.length > 0) out.dataImports = dataImports.map(projectDataImportTable)
  }
  // loop-model/3 (SEMANTICS-M3.md §M3-6) — `kinds` AFTER `dataImports`, BEFORE
  // `modelSemantics`, only at a version with a kinds table, only when ≥ 1
  // entry survives §M3-1. Array in FILE ORDER, each entry name / conserved /
  // baseUnit?. Absent ⇒ earlier bytes untouched.
  if (modelLayer && hasKindsTable(opts.modelVersion)) {
    const kinds = readKindsAt(doc.kinds, opts.modelVersion)
    if (kinds.length > 0) {
      // loop-model/4 (§M4-6) — `units` / `rateUnits` trail the entry, only at
      // version 4 (`readKindsAt` strips them below it), only when non-empty
      out.kinds = kinds.map((k) => ({
        name: k.name,
        conserved: k.conserved,
        ...(k.baseUnit !== undefined ? { baseUnit: k.baseUnit } : {}),
        ...(k.units ? { units: k.units.map((u) => ({ name: u.name, factor: u.factor })) } : {}),
        ...(k.rateUnits ? { rateUnits: k.rateUnits.map((u) => ({ name: u.name, factor: u.factor, per: u.per })) } : {}),
      }))
    }
  }
  // loop-model/4 (SEMANTICS-M4.md §M4-6) — `time` AFTER `kinds`, BEFORE
  // `modelSemantics`, only at a version with units, only when declared, `step`
  // only. Absent ⇒ earlier bytes untouched.
  if (modelLayer && hasUnits(opts.modelVersion)) {
    const time = readDocTime(doc.time)
    if (time !== undefined) out.time = { step: { value: time.step.value, unit: time.step.unit } }
  }
  // loop-model/5 (SEMANTICS-M5.md §M5-7) — `timetables` AFTER `time`, BEFORE
  // `modelSemantics`, only at a version with tables, only when ≥ 1 is present.
  if (modelLayer && hasTimetables(opts.modelVersion)) {
    const tables = readTimetables(doc.timetables, hasTableMeaning(opts.modelVersion))
    if (tables.ok && tables.tables.length > 0) out.timetables = tables.tables.map(canonicalTimetable)
  }
  // loop-revision/13 (SEMANTICS-R13.md §R13-2) — `phases` AFTER `timetables`,
  // BEFORE `modelSemantics`. Only under the model layer, only when ≥ 1 phase
  // survives the read, at any model version (a phase is not model semantics).
  // Absent ⇒ earlier bytes untouched (R13-INV-1).
  if (modelLayer) {
    const phases = readPhases(doc.phases)
    if (phases.length > 0) out.phases = phases.map(canonicalPhase)
  }
  // loop-model/2 (SEMANTICS-M2.md §M2-8) — trailing discriminator, ONLY for a
  // model-layer document. Absent ⇒ v1 canonical bytes / digest are untouched (M2-INV-9).
  const label = modelSemanticsLabel(opts.modelVersion)
  if (label !== undefined) out.modelSemantics = label
  return out
}

/**
 * §R4.3 — whitespace-free JSON with object keys in **insertion order** (the
 * projection built them in the frozen field-table order; arrays are already
 * id-sorted). Non-finite numbers are impossible here — `canonicalContent`
 * has already thrown.
 */
export function canonicalJson(x: CanonicalContent): string {
  return JSON.stringify(x)
}

/** §R8-2.1 — one data-import table, read by `readDataImports`, in its canonical
 *  form: `sourceTableId`, `label`, `columns`, `rows`. It reads this table alone. */
function projectDataImportTable(t: ImportSourceTable): NonNullable<CanonicalContent['dataImports']>[number] {
  return {
    sourceTableId: t.sourceTableId,
    label: t.label,
    columns: t.columns.map((c) =>
      c.refTableId
        ? { sourceColumnId: c.sourceColumnId, role: c.role, header: c.header, refTableId: c.refTableId }
        : { sourceColumnId: c.sourceColumnId, role: c.role, header: c.header },
    ),
    // §R8-2.1 — each map's keys are sorted by `sourceColumnId` (never the
    // live object's insertion order): two rows with equal values built in
    // a different column order must project identical bytes, or their
    // digests would differ for no real content difference.
    rows: t.rows.map((r) => ({
      sourceKey: r.sourceKey,
      number: Object.fromEntries(
        Object.keys(r.number)
          .sort()
          .map((k) => [k, numOrThrow(r.number[k], `dataImports row ${r.sourceKey} number.${k}`, { type: 'importRow', id: r.sourceKey, field: k })]),
      ),
      label: Object.fromEntries(Object.keys(r.label).sort().map((k) => [k, r.label[k]])),
      foreignKey: Object.fromEntries(Object.keys(r.foreignKey).sort().map((k) => [k, r.foreignKey[k]])),
    })),
  }
}

/** #794 — one data-import table entry's part of the canonical JSON, frozen. */
export type DataImportTableJson = { readonly sourceTableId: string; readonly json: string }

/**
 * #794 — one raw data-import table entry, read and projected on its own, as the
 * text `canonicalJson` writes for it inside the `dataImports` array; `null` when
 * the read drops the entry on its own (see `readDataImportTable`). The result
 * depends on this entry alone, so a caller may keep it per entry object while the
 * entry is never written in place (#634). The rules across tables (duplicate ids,
 * the table cap) are not applied here: {@link canonicalJsonWithTables} applies
 * them on every call.
 */
export function dataImportTableJson(entry: unknown): DataImportTableJson | null {
  const t = readDataImportTable(entry)
  if (t === null) return null
  return Object.freeze({ sourceTableId: t.sourceTableId, json: JSON.stringify(projectDataImportTable(t)) })
}

/** the top-level keys `canonicalContent` writes AFTER `dataImports`, in order
 *  (a test checks this against `canonicalContent` itself) */
export const KEYS_AFTER_DATA_IMPORTS = ['kinds', 'time', 'timetables', 'phases', 'modelSemantics'] as const

/**
 * #794 — the same text as `canonicalJson(canonicalContent(doc))`, built from
 * `rest` (the canonical content of the document WITHOUT its data-import tables,
 * under the model layer) and each table entry's text from `tableJson` (usually
 * {@link dataImportTableJson}, or a cache of it). The rules across tables run
 * here on every call, the same as `readDataImports`: at most `DI_TABLES_MAX`
 * tables, the first of a duplicated id wins. Returns the whole text only; no
 * table's text is handed back on its own.
 */
export function canonicalJsonWithTables(
  rest: CanonicalContent,
  rawDataImports: unknown,
  tableJson: (entry: unknown) => DataImportTableJson | null,
): string {
  const tables = keepDataImportTables(rawDataImports, tableJson, (t) => t.sourceTableId)
  if (tables.length === 0) return canonicalJson(rest)
  const tablesText = '[' + tables.map((t) => t.json).join(',') + ']'
  const after = KEYS_AFTER_DATA_IMPORTS as readonly string[]
  const parts: string[] = []
  let placed = false
  for (const [k, v] of Object.entries(rest)) {
    if (k === 'dataImports') continue
    if (!placed && after.includes(k)) {
      parts.push(JSON.stringify('dataImports') + ':' + tablesText)
      placed = true
    }
    if (v === undefined) continue // as JSON.stringify drops it
    parts.push(JSON.stringify(k) + ':' + JSON.stringify(v))
  }
  if (!placed) parts.push(JSON.stringify('dataImports') + ':' + tablesText)
  return '{' + parts.join(',') + '}'
}

/** §R4.4 — `fullContentDigest` = SHA-256 (lowercase hex) of the UTF-8 bytes of
 *  `canonicalJson(canonicalContent(doc))`. Web Crypto where present, the
 *  synchronous `sha256Js` (`@noble/hashes`) elsewhere (shared with
 *  `loop-workspace/1`). */
export async function fullContentDigest(
  doc: {
    nodes: LoopNode[]
    edges: LoopEdge[]
    recommendedRunConfig?: RecommendedRunConfig
    /** loop-revision/5 — carried into the projection (§R5-2.1). Absent ⇒ the
     *  digest is unchanged from ≤ v4 (R5-INV-2). */
    frames?: unknown
    /** `loop-revision/8` — carried into the projection (§R8-2.1). Absent ⇒ the
     *  digest is unchanged from ≤ v7 (R8-INV-2). */
    dataImports?: unknown
    /** loop-revision/13 — carried into the projection (§R13-2). Absent ⇒ the
     *  digest is unchanged (R13-INV-1). */
    phases?: unknown
  },
  modelVersion?: CanonModelVersion,
): Promise<string> {
  return sha256Hex(utf8Bytes(canonicalJson(canonicalContent(doc, { modelVersion }))))
}

/** synchronous digest of an already-built `CanonicalContent` (`sha256Js`, the
 *  synchronous SHA-256 of `@noble/hashes`).
 *  Used where the caller has the projection in hand and wants no `await`. */
export function digestOfCanonical(c: CanonicalContent): string {
  return digestOfCanonicalJson(canonicalJson(c))
}

/** the digest of canonical JSON text already written (see {@link canonicalJsonWithTables}) */
export function digestOfCanonicalJson(json: string): string {
  return sha256Js(utf8Bytes(json))
}

// ── §R2-5 — the ordered read pipeline for one revision / proposal side ─────

export type SideVersion =
  | 'loop-revision/1'
  | 'loop-revision/2'
  | 'loop-revision/3'
  | 'loop-revision/4' // loop-model/2 — the doc declares model-semantics v2 (SEMANTICS-M2.md §M2-8)
  | 'loop-revision/5' // SEMANTICS-R5.md — the side carries ≥ 1 surviving graph-level `frames` entry
  | 'loop-revision/6' // SEMANTICS-R6.md — the side carries CSU (loop-state/3) `timing` / `when` content
  | 'loop-revision/8' // SEMANTICS-R8.md — the side carries data-import provenance content (§R8-1)
  | 'loop-revision/9' // SEMANTICS-R9.md — the side carries ≥ 1 flow colour (`data.accent`)
  | 'loop-revision/10' // SEMANTICS-R10.md — the side carries ≥ 1 straight connection (`route: "straight"`)
  | 'loop-revision/11' // SEMANTICS-R11.md — the side carries ≥ 1 stored non-default port face (`data.ports`)
  | 'loop-revision/12' // SEMANTICS-R12.md — the side carries ≥ 1 flow-node icon (`data.icon`)
  | 'loop-revision/13' // SEMANTICS-R13.md — the side carries ≥ 1 surviving graph-level phase (`phases`)
  | 'loop-revision/15' // SEMANTICS-R15.md — ≥ 1 surviving phase carries the `unchecked` mark (`/14` is no content: SEMANTICS-R14.md)
export type RevisionSideOk = {
  ok: true
  version: SideVersion
  /** the content in the common v2 compare model (byte-identical to the v1
   *  projection for a v1 side — R2-INV-2) */
  content: CanonicalContent
}
export type RevisionSideFail = {
  ok: false
  /** the ordered stage that rejected the side: the structural gate. (A stored
   *  digest is checked against `content` by `readProject`, #642.) */
  stage: 'defensive-read'
  detail: string
}
export type RevisionSideResult = RevisionSideOk | RevisionSideFail

/**
 * `SEMANTICS-R2.md` §R2-5 — process one revision / proposal side in the FIXED
 * order, so "verify the v1 digest with the v1 projection, then lift" is a
 * tested call sequence, not an accident of the two projections happening to
 * agree:
 *
 *   1. `normalizeGraph` — kind defaults, handle backfill, the `resourceType`
 *      round-trip (`src/model/serialize.ts`).
 *   2. **defensive read** of every `parameter` / `register` — the §R2-1.1
 *      structural gate. An unseatable shape fails HERE (`stage:'defensive-read'`),
 *      before any projection or version decision.
 *   3. the **§R2-1 version predicate** on the *normalised* graph.
 *   4. project: a **v1** side is projected with `{ modelLayer:false }` — the
 *      literal `loop-revision/1` projection; a **v2** side with
 *      `{ modelLayer:true }`.
 *   5. **lift**: a v1 side is re-projected with `{ modelLayer:true }` (the
 *      common compare model). By R2-INV-2 the bytes are identical; this
 *      function asserts it rather than assuming it.
 *
 * The stored digest is verified by the caller, `readProject` on `content`
 * (as `readRevisionSideAndProject` does): for a v1 side that is the lifted
 * projection, byte-identical to the v1 one by the step-5 assertion. #642
 * removed this function's own `storedDigest` check, which no production caller
 * used; the label (`version`) is kept: nothing displays it, but it decides
 * which sides run the step-5 assertion, and it is the frozen specs' per-side
 * classification.
 *
 * Step 1 already seats a `parameter` / `register` node: `normalizeNode` runs the
 * same defensive reader and keeps its output (defaults filled, incoherent hints
 * dropped). A model node it cannot seat is left exactly as authored, so the
 * step-2 defensive read is where that node fails.
 */
export function readRevisionSide(
  graph: {
    nodes: LoopNode[]
    edges: LoopEdge[]
    recommendedRunConfig?: RecommendedRunConfig
    /** SEMANTICS-R5.md §R5-1.1 / §R5-5.1 step 2 — the side's raw graph-level
     *  saved frames (from `deserialize`). The defensive read happens inside
     *  `canonicalContent`; ≥ 1 surviving entry makes the side `loop-revision/5`. */
    frames?: readonly SavedFrame[]
    /** `SEMANTICS-R8.md` §R8-1 — the side's raw graph-level data-import source
     *  records (from `deserialize`). Same posture as `frames`: ≥ 1 surviving
     *  entry makes the side (at least) `loop-revision/8`. */
    dataImports?: readonly ImportSourceTable[]
    /** loop-model/3 (SEMANTICS-M3.md §M3-6) — the side's kinds table (from
     *  `deserialize`; `[]` before `/graph/3`). Projected at the declared
     *  version, so a v3 side's digest covers it. */
    kinds?: readonly ResourceKindDecl[]
    /** loop-model/4 (SEMANTICS-M4.md §M4-6) — the side's step length (from
     *  `deserialize`; absent before `/graph/4`), projected at the declared version. */
    time?: DocTime
    /** loop-model/5 — the side's timetables, projected at the declared version. */
    timetables?: readonly Timetable[]
    /** SEMANTICS-R13.md §R13-1 — the side's phases (from `deserialize`); ≥ 1
     *  surviving phase makes the side `loop-revision/13`. */
    phases?: readonly DocPhase[]
    /** `SEMANTICS-R8.md` §R8-1 — true when the file's RAW, pre-defensive-read
     *  content carried a data-import provenance signal (an invalid-typed
     *  provenance key, or a `dataImports` entry) that `readDataImports` /
     *  `readParameterData` went on to discard as unreadable. A `deserialize`
     *  caller (`revisionIO.ts`) MUST thread its `hasRawDataImportSignal`
     *  through here — by the time `nodes` / `dataImports` above reach this
     *  function they have ALREADY been through one normalisation pass inside
     *  `deserialize`, so the raw shape a corrupted file had is gone; without
     *  this flag such a file misclassifies as ≤ v7, contradicting "presence,
     *  not validity" (§R8-1). A caller passing genuinely raw, not-yet-
     *  normalised nodes directly (skipping `deserialize`) may omit this — see
     *  `hasDataImportNode` below, which checks THIS function's own raw
     *  `graph.nodes` argument for exactly that case. */
    rawDataImportSignal?: boolean
  },
  /** loop-model/2 — the model-semantics version the side's `schema` declared
   *  (from `deserialize`). `2` ⇒ the side is `loop-revision/4` content and its
   *  projection carries the §M2-8 discriminator. Absent / `1` ⇒ unchanged. */
  modelVersion?: CanonModelVersion,
): RevisionSideResult {
  // 1 + 2 — normalise, then the structural gate (BEFORE any projection)
  const g = normalizeGraph({ nodes: graph.nodes, edges: graph.edges })
  for (const n of g.nodes) {
    const k = (n.data as { kind?: unknown } | undefined)?.kind
    if (typeof k !== 'string' || !NODE_KINDS.has(k)) {
      return { ok: false, stage: 'defensive-read', detail: `node ${n.id}: unreadable data (kind "${String(k)}")` }
    }
    if (k === 'parameter' || k === 'register') {
      const read = k === 'parameter'
        ? readParameterData(n.data as unknown)
        : readRegisterData(n.data as unknown)
      if (!read.ok) {
        return { ok: false, stage: 'defensive-read', detail: `node ${n.id} (${k}): ${read.detail}` }
      }
    }
  }

  // 3 — the version predicate on the normalised graph.
  //   SEMANTICS-R3.md §R3-1 / §R3-5.1 step 3 — inferred, per side, from the
  //   post-defensive-read content. Routing intent (a surviving
  //   `route: "orthogonal"` / non-empty `waypoints`) ⇒ v3; else the frozen
  //   `loop-revision/2` §R2-1 model-layer predicate ⇒ v2; else v1. v2 and v3
  //   share the conservative `{ modelLayer: true }` projection (§R3-INV-2).
  const hasRouting = g.edges.some((e) => edgeHasRoutingIntent(e.data))
  const hasModel = isModelLayerContent({
    nodes: g.nodes as { data?: { kind?: unknown; resourceType?: unknown } | null }[],
    edges: g.edges as { data?: { kind?: unknown; resourceType?: unknown } | null }[],
  })
  // loop-model/2 (SEMANTICS-M2.md §M2-8): the model-semantics version is
  // declared (via `schema`), NOT inferred from `{nodes,edges}` — a v1 doc with a
  // stray `@foo` and a v2 doc with a `@foo` reference are byte-identical here.
  // A model-layer declaration (v2 or later) ⇒ `loop-revision/4`, which
  // supersedes the v2/v3 label for this side's projection + digest.
  const declaredV2 = hasModelLayer(modelVersion)
  // SEMANTICS-R5.md §R5-5.1 step 3 — ≥ 1 surviving `frames` entry ⇒ the side is
  // `loop-revision/5` (checked first). A `loop-model/2` declaration still makes
  // it *also* v4 content — both are served by the one `{ modelLayer: true }`
  // projection below (with the §M2-8 discriminator when declared), so the label
  // is the only thing v5-vs-v4 changes here. A `frames` block whose entries
  // were all dropped leaves nothing and the side infers as ≤ v4 (R5-INV-2).
  const hasFrames = readSavedFrames(graph.frames).length > 0
  // SEMANTICS-R6.md §R6-1 — a CSU `timing` / `when` signal: it is orthogonal to
  // frames / model / routing (a pure engine-only pity-counter graph carries
  // none of those), and before this predicate existed such a graph was
  // wrongly classified as ≤ v5 by `isModelLayerContent` / `hasRouting` /
  // `hasFrames` alone — its `{ modelLayer: true }` projection (which DOES
  // include `timing` / `when`) would then disagree with its own inferred-v1
  // projection and throw the R2-INV-2 assertion below. `isCsuContent` closes
  // that gap. (SEMANTICS-R8.md §R8-D6: `hasDataImport` below now takes
  // precedence OVER this — see that comment for why.)
  const hasCsu = isCsuContent({ edges: g.edges as { data?: { kind?: unknown; timing?: unknown; when?: unknown } | null }[] })
  // SEMANTICS-R8.md §R8-1 / §R8-D6 — data-import provenance, checked
  // independently of all the above (a graph can be pure-data-import content
  // with no other v2+ trigger — e.g. `dataImports` populated from
  // lookup-only tables that materialize zero Parameters), and given the
  // HIGHEST label precedence of every version below (it is the newest
  // extension; every v2+ side shares the one `{ modelLayer: true }`
  // projection regardless, so this ordering changes only the reported label,
  // never a projected byte). Three independent sources, any one sufficient:
  //  1. `hasDataImportTable` — the RAW `dataImports` array (this function's
  //     own `graph.dataImports` argument) contains ≥ 1 entry, regardless of
  //     whether `readDataImports` goes on to keep it (mirrors `hasFrames`,
  //     but checks presence, not survival — a `dataImports` block every entry
  //     of which is malformed must still classify as v8, never silently
  //     fall back to plain, per the "presence not validity" contract).
  //  2. `hasDataImportNode` — checked on THIS function's OWN raw `graph.nodes`
  //     argument (before its `normalizeGraph` call above), not on `g.nodes`:
  //     `normalizeNode` → `readParameterData` already drops a wrong-typed
  //     provenance key by the time `g.nodes` exists, so checking `g.nodes`
  //     would miss exactly the corrupted-but-present case this predicate
  //     must catch. Correct for a caller passing genuinely raw nodes
  //     directly; see `rawDataImportSignal` below for the `deserialize`-fed
  //     case, where even `graph.nodes` has already been normalised once.
  //  3. `graph.rawDataImportSignal` — an explicit flag a `deserialize` caller
  //     (`revisionIO.ts`) threads through, computed by `deserialize` itself
  //     from the file's genuinely raw, pre-normalisation JSON (see that
  //     function's own doc comment) — the only place this signal survives
  //     once `deserialize`'s own internal `normalizeGraph` call has stripped
  //     it from `graph.nodes` / `graph.dataImports` before this function ever
  //     sees them.
  const hasDataImportTable = Array.isArray(graph.dataImports) && graph.dataImports.length > 0
  const hasDataImportNode = isDataImportContent({
    nodes: graph.nodes as {
      data?: { kind?: unknown; sourceTableId?: unknown; sourceKey?: unknown; sourceColumnId?: unknown; labelAutoComposed?: unknown } | null
    }[],
  })
  const hasDataImport = hasDataImportTable || hasDataImportNode || (graph.rawDataImportSignal ?? false)
  // SEMANTICS-R9.md §R9-1 — ≥ 1 SURVIVING flow colour (an invalid one was
  // already dropped by `normalizeGraph`), on any node or edge. The newest
  // extension, so the highest label precedence; like every v2+ label it
  // shares the one `{ modelLayer: true }` projection, which is the only one
  // that emits `accent`.
  const hasAccent =
    g.nodes.some((n) => readAccent((n.data as { accent?: unknown } | undefined)?.accent) !== undefined) ||
    g.edges.some((e) => readAccent((e.data as { accent?: unknown } | undefined)?.accent) !== undefined)
  // SEMANTICS-R10.md §R10-1 — ≥ 1 SURVIVING `route: "straight"` (the
  // defensive read keeps it; a build before /10 drops it). The newest
  // extension, so the highest label precedence, on the same projection.
  const hasStraight = g.edges.some((e) => edgeIsStraight(e.data))
  // SEMANTICS-R11.md §R11-1 — ≥ 1 SURVIVING non-default port face (the
  // defensive read keeps only valid, non-default faces; a build before /11
  // drops the key). The newest extension, so the highest label precedence,
  // on the same projection.
  const hasPorts = g.edges.some((e) => canonicalPorts(edgePortKind(e), (e.data as { ports?: unknown } | undefined)?.ports) !== undefined)
  // SEMANTICS-R12.md §R12-1 — ≥ 1 SURVIVING flow-node icon (a value that is not
  // a registered id, or that sits on a Parameter / Register, was already dropped
  // by `normalizeGraph`). The newest extension, so the highest label precedence,
  // on the same projection.
  const hasIcon = g.nodes.some((n) => readIcon((n.data as { icon?: unknown } | undefined)?.icon) !== undefined)
  // SEMANTICS-R13.md §R13-1 — ≥ 1 SURVIVING phase (survival decides, as for
  // frames: a `phases` block whose entries were all dropped leaves nothing).
  // The newest extension, so the highest label precedence, on the same projection.
  const sidePhases = readPhases(graph.phases)
  const hasPhases = sidePhases.length > 0
  // SEMANTICS-R15.md §R15-1 — ≥ 1 SURVIVING phase carries the `unchecked` mark. The
  // newest extension, so the highest label precedence, on the same projection.
  const hasPhaseMark = anyUnchecked(sidePhases)
  const version: SideVersion = hasPhaseMark
    ? 'loop-revision/15'
    : hasPhases
    ? 'loop-revision/13'
    : hasIcon
    ? 'loop-revision/12'
    : hasPorts
    ? 'loop-revision/11'
    : hasStraight
    ? 'loop-revision/10'
    : hasAccent
    ? 'loop-revision/9'
    : hasDataImport
    ? 'loop-revision/8'
    : hasCsu
      ? 'loop-revision/6'
      : hasFrames
        ? 'loop-revision/5'
        : declaredV2
          ? 'loop-revision/4'
          : hasRouting
            ? 'loop-revision/3'
            : hasModel
              ? 'loop-revision/2'
              : 'loop-revision/1'

  // 4 — project under the version-appropriate field set
  if (version === 'loop-revision/1') {
    const v1 = canonicalContent(graph, { modelLayer: false }) // the literal v1 projection
    // 5 — lift into the common compare model; R2-INV-2 / R3-INV-2 say the bytes match
    const lifted = canonicalContent(graph, { modelLayer: true })
    if (canonicalJson(lifted) !== canonicalJson(v1)) {
      throw new InvalidRevisionContentError('R2-INV-2', undefined, { kind: 'invariant', detail: 'R2-INV-2: lifting a v1 side changed its canonical bytes' })
    }
    return { ok: true, version, content: lifted }
  }

  // v2 / v3 / v4 / v5 / v6 / v8 / v9 all use the ONE conservative
  // `{ modelLayer: true }` projection; v4 additionally carries the §M2-8
  // model-semantics discriminator. The label distinguishes them for the loss
  // report / UI (§R3-5) — it does not change which fields the projection
  // emits. The discriminator is the DECLARED version (`loop-model/2`,
  // `loop-model/3`, …): projecting a later document at 2 would verify it
  // against a digest it never had (#471, the kinds contract; a `/graph/3`
  // side also projects its `kinds`).
  const v2 = canonicalContent(graph, {
    modelLayer: true,
    ...(declaredV2 ? { modelVersion } : {}),
  })
  return { ok: true, version, content: v2 }
}

// ── one imported file: side pipeline + `project` header, with the v0.10.0
//    legacy-envelope recovery ─────────────────────────────────────────────

export type SideAndProjectResult =
  | {
      ok: true
      side: RevisionSideOk
      project: ProjectPayload
      proposalBase?: ProposalBase
      /** the model-semantics version the file's content is to be LOADED at —
       *  the declared one, or `2` when the legacy recovery below applied. */
      modelVersion: CanonModelVersion
      /** true iff the file declared v1 but its `project.contentDigest` only
       *  verifies under the v2 projection (a v0.10.0 export of a v2 document). */
      legacyV2Recovered: boolean
    }
  | { ok: false; stage: 'side'; detail: string }
  | { ok: false; stage: 'project'; warning: string; reason: ReadProjectDropReason }

/**
 * The §R2-5 side pipeline followed by the §R10 `project` read, as one call —
 * the sequence `revisionIO.routeImport` runs for a file that carries a
 * `project` key.
 *
 * **v0.10.0 legacy-envelope recovery.** v0.10.0 wrote every Project revision /
 * proposal with the v1 envelope `schema: "loop-studio/graph"` even for a v2
 * (loop-model/2) document, while computing `project.contentDigest` under the
 * v2 projection (§M2-8 discriminator included). Read literally, such a file
 * fails the digest cross-check and, worse, loads as v1 — every `@parameter`
 * flow silently becomes the literal `1`. The recovery here is deliberately
 * NARROW: only when the file declares v1 AND the v1 read failed for exactly
 * `digest-mismatch` AND the SAME `project.contentDigest` verifies under the v2
 * projection is the side re-read as v2. The digest is the proof of v2
 * authorship; nothing else (no heuristic on `@` strings, no "looks like a
 * model doc") ever promotes a file. A file whose digest matches neither
 * projection is dropped exactly as before; a declared-v2 file, or a
 * declared-v1 file whose v1 digest verifies, never enters this branch, so
 * genuine v1 files keep their existing behaviour and digest strictness.
 *
 * A legacy PROPOSAL's `base` (first-creation shape) was projected as v1 by the
 * same v0.10.0 bug; it is self-consistent and is read verbatim — it is NOT
 * lifted to v2, so such a proposal classifies as `unknown` against its own
 * v2 target rather than being promoted to `exact` (the confirmation gate
 * stays; nothing is silently applied).
 */
export function readRevisionSideAndProject(
  graph: Parameters<typeof readRevisionSide>[0],
  rawProject: unknown,
  declaredModelVersion: CanonModelVersion,
): SideAndProjectResult {
  const side = readRevisionSide(graph, declaredModelVersion)
  if (!side.ok) return { ok: false, stage: 'side', detail: side.detail }
  const read = readProject(rawProject, side.content)
  if (read.ok) {
    return {
      ok: true,
      side,
      project: read.project,
      ...(read.proposalBase ? { proposalBase: read.proposalBase } : {}),
      modelVersion: declaredModelVersion,
      legacyV2Recovered: false,
    }
  }

  // the legacy-recovery gate — every condition must hold
  const hasDigest =
    !!rawProject &&
    typeof rawProject === 'object' &&
    typeof (rawProject as Record<string, unknown>).contentDigest === 'string'
  if (declaredModelVersion === 1 && read.reason === 'digest-mismatch' && hasDigest) {
    const sideV2 = readRevisionSide(graph, 2)
    if (sideV2.ok) {
      const readV2 = readProject(rawProject, sideV2.content)
      if (readV2.ok) {
        return {
          ok: true,
          side: sideV2,
          project: readV2.project,
          ...(readV2.proposalBase ? { proposalBase: readV2.proposalBase } : {}),
          modelVersion: 2,
          legacyV2Recovered: true,
        }
      }
    }
  }
  return { ok: false, stage: 'project', warning: read.warning, reason: read.reason }
}

// ── engine vs cosmetic (§R4.4 / §R5.2) ────────────────────────────────────

export type FieldTag = 'engine' | 'cosmetic' | 'advisory' | 'provenance'

/**
 * `label` / `position` are `cosmetic`. `loop-revision/2` (`SEMANTICS-R2.md`
 * §R2-3) adds `advisory` — authored content that changes no computed value:
 * a Parameter tuning hint (`min` / `max` / `step` / `unit`), a Register display
 * hint (`unit` / `format`), or a `resourceType` tag. `loop-revision/8`
 * (`SEMANTICS-R8.md` §R8-3) adds `provenance` for the data-import generating
 * triple + `labelAutoComposed` — deliberately its OWN tag, not `cosmetic` like
 * `route` / `waypoints` / `frames`: it doesn't affect the engine today, but
 * (unlike a purely presentational frame) it changes the MEANING of a future
 * refresh, so lumping it in with "purely cosmetic" would understate what kind
 * of content it is. `parameter.value` and `register.expr` stay `engine`.
 * Everything else in the projection is `engine`.
 *
 * Review M2 (Lumi, 2026-11-21) — a tag follows what the engine reads at the
 * document's version (`at`): from loop-model/3 a Pool's and a resource
 * connection's `resourceType` (SEMANTICS-M3.md §M3-2: a line's kind, which can
 * refuse the run), from loop-model/4 a Pool's `unit` (what its numbers mean).
 * There they are `engine`, as the semantic digest projects them. Below those
 * versions, and with no `at`, they keep their `advisory` tag. A Parameter's or
 * a Register's `unit` is a display hint at every version.
 */
export function fieldTag(kind: 'node' | 'edge', field: string, at?: { modelVersion: number; dataKind?: string }): FieldTag {
  if (at) {
    // the element's own `data.kind`: a node's kind, or a connection's `resource` /
    // `state` (absent reads as `resource`, as the engine's `isResource` does)
    const pool = kind === 'node' && at.dataKind === 'pool'
    const resourceLine = kind === 'edge' && (at.dataKind ?? 'resource') === 'resource'
    if (hasKindsTable(at.modelVersion) && field === 'data.resourceType' && (pool || resourceLine)) return 'engine'
    if (hasUnits(at.modelVersion) && pool && field === 'data.unit') return 'engine'
  }
  if (kind === 'node' && (field === 'label' || field === 'position' || field === 'data.label')) {
    return 'cosmetic'
  }
  // loop-revision/3 §R3-3 — routing intent is cosmetic (like `label` / `position`):
  // projected, diffed, dirty-tracked; never engineAffecting, never advisoryAffecting.
  if (kind === 'edge' && (field === 'data.route' || field === 'data.waypoints')) return 'cosmetic'
  // node structure (17-implementation-rules.md §4.2) — a port face is routing
  // intent of the same kind as `route`: cosmetic, diffed, never engine-affecting
  if (kind === 'edge' && field === 'data.ports') return 'cosmetic'
  // loop-revision/9 — the flow colour is decorative on a node and on an edge
  if (field === 'data.accent') return 'cosmetic'
  // loop-revision/12 — a node's icon is a visual mark
  if (kind === 'node' && field === 'data.icon') return 'cosmetic'
  if (field === 'data.resourceType') return 'advisory'
  if (kind === 'node') {
    if (
      field === 'data.min' ||
      field === 'data.max' ||
      field === 'data.step' ||
      field === 'data.unit' ||
      field === 'data.format'
    ) {
      return 'advisory'
    }
    // `loop-revision/8` §R8-3 — provenance: real content, not engine-affecting,
    // not purely cosmetic either.
    if (
      field === 'data.sourceTableId' ||
      field === 'data.sourceKey' ||
      field === 'data.sourceColumnId' ||
      field === 'data.labelAutoComposed'
    ) {
      return 'provenance'
    }
  }
  return 'engine'
}

// ── RevisionDiff (§R5) ───────────────────────────────────────────────────

export type FieldChange = { field: string; base: unknown; proposed: unknown; tag: FieldTag }
export type ElementChange = { id: string; fields: FieldChange[] }
export type ElementBuckets<T> = {
  added: T[]
  removed: T[]
  changed: ElementChange[]
  unchangedCount: number
}
export type RunConfigChange =
  | { kind: 'added'; key: string; proposed: unknown }
  | { kind: 'removed'; key: string; base: unknown }
  | { kind: 'changed'; key: string; base: unknown; proposed: unknown }

/** `loop-revision/5` (`SEMANTICS-R5.md` §R5-6) — the whole projected `frames`
 *  array compared as ONE `cosmetic` top-level hunk (no per-entry granularity on
 *  the wire — §R5-D7). Present on the diff **only when the arrays differ**;
 *  `base` / `proposed` are the projected arrays (`null` = the side had none). */
export type FramesChange = {
  base: NonNullable<CanonicalContent['frames']> | null
  proposed: NonNullable<CanonicalContent['frames']> | null
}

/** `loop-revision/8` (`SEMANTICS-R8.md` §R8-6) — the whole projected
 *  `dataImports` array compared as ONE `provenance` top-level hunk (no
 *  per-table / per-row granularity on the wire, mirroring `FramesChange`'s
 *  own §R5-D7 precedent). Present on the diff **only when the arrays differ**;
 *  `base` / `proposed` are the projected arrays (`null` = the side had none). */
export type DataImportsChange = {
  base: NonNullable<CanonicalContent['dataImports']> | null
  proposed: NonNullable<CanonicalContent['dataImports']> | null
}

/** `loop-revision/13` (`SEMANTICS-R13.md` §R13-4) — the whole projected `phases`
 *  array compared as ONE top-level hunk, as `FramesChange` is. Present on the
 *  diff only when the arrays differ (`null` = the side had none). */
export type PhasesChange = {
  base: NonNullable<CanonicalContent['phases']> | null
  proposed: NonNullable<CanonicalContent['phases']> | null
}

export type RevisionDiff = {
  nodes: ElementBuckets<CanonicalNode>
  edges: ElementBuckets<CanonicalEdge>
  runConfig: RunConfigChange[]
  /** `loop-revision/13` — `null` when the phases are equal; otherwise the
   *  before / after arrays (one atomic hunk). */
  phases: PhasesChange | null
  /** `loop-revision/5` — `null` when the saved frames are equal; otherwise the
   *  before / after arrays (one atomic cosmetic hunk). */
  frames: FramesChange | null
  /** `loop-revision/8` — `null` when the data-import source records are
   *  equal; otherwise the before / after arrays (one atomic provenance hunk). */
  dataImports: DataImportsChange | null
  workspaceDiffers: boolean
  summary: {
    nodes: { added: number; removed: number; changed: number }
    edges: { added: number; removed: number; changed: number }
    runConfigChanged: boolean
    /** `loop-revision/5` — the saved `frames` array differs. `cosmetic`: feeds
     *  `dirty` / the diff / `nConf`, but never `engineAffecting` /
     *  `advisoryAffecting`. */
    framesChanged: boolean
    /** `loop-revision/8` — the saved `dataImports` array differs.
     *  `provenance`: feeds `dirty` / the diff / `nConf`, but never
     *  `engineAffecting` / `advisoryAffecting` (§R8-3). */
    dataImportsChanged: boolean
    /** `loop-revision/13` — the `phases` array differs. A guide: feeds `dirty` /
     *  the diff / `nConf`, never `engineAffecting` / `advisoryAffecting`. */
    phasesChanged: boolean
    /** SEMANTICS-R13.md §R13-5 — the graph-level engine keys differ: the
     *  timetables, the step length, the kinds table. They have no hunk (only a
     *  whole Apply takes them), but a difference in one is a difference: it is
     *  named in the summary, it is never an empty diff, and it is engine-affecting. */
    timetablesChanged: boolean
    stepLengthChanged: boolean
    kindsChanged: boolean
    engineAffecting: boolean
    /** `loop-revision/2` (`SEMANTICS-R2.md` §R2-3 / R2-D1) — any `advisory`-tagged
     *  hunk (a tuning hint or a `resourceType` tag). Separate from
     *  `engineAffecting`: an advisory change is real revision content and feeds
     *  `dirty` / the diff / `nConf`, but never sets `engineAffecting`. */
    advisoryAffecting: boolean
    /** `loop-revision/8` (`SEMANTICS-R8.md` §R8-3) — any `provenance`-tagged
     *  changed field (the data-import generating triple / `labelAutoComposed`
     *  on a Parameter) OR the graph-level `dataImports` hunk. Separate from
     *  both `engineAffecting` and `advisoryAffecting`: real revision content,
     *  never engine-affecting, and deliberately not folded into "advisory"
     *  (§R8-3 — provenance changes the MEANING of a future refresh, unlike a
     *  pure display hint). */
    provenanceAffecting: boolean
    empty: boolean
  }
}

function indexById<T extends { id: string }>(xs: T[]): Map<string, T> {
  return new Map(xs.map((x) => [x.id, x]))
}

/**
 * Deep structural equality, **key-order-independent** — a `base.content`
 * snapshot from an older file may carry `data` keys in a different order than
 * the freshly-projected proposed content; that must not read as a change
 * (R-INV-8, vector 19). Only plain JSON values occur here.
 */
export function deepEq(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    // NaN never appears (canonicalContent throws); treat as plain !==
    return a === b
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => deepEq(v, b[i]))
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const ak = Object.keys(ao)
  const bk = Object.keys(bo)
  if (ak.length !== bk.length) return false
  return ak.every((k) => k in bo && deepEq(ao[k], bo[k]))
}

/** the model version a canonical content was projected at (§M2-8 discriminator; absent ⇒ 1) */
const versionOfContent = (c: CanonicalContent): number =>
  c.modelSemantics !== undefined ? Number(c.modelSemantics.slice('loop-model/'.length)) || 1 : 1
/** review M2 — the version the field tags are judged at: the highest of the sides
 *  (where either side reads a Pool's kind or unit, a change in it is engine input) */
const tagVersion = (...cs: CanonicalContent[]): number => Math.max(...cs.map(versionOfContent))

function diffElement(
  kind: 'node' | 'edge',
  base: CanonicalNode | CanonicalEdge,
  proposed: CanonicalNode | CanonicalEdge,
  modelVersion: number,
): FieldChange[] {
  const fields: FieldChange[] = []
  const b = base as Record<string, unknown>
  const p = proposed as Record<string, unknown>
  const dataKind = ((p.data ?? b.data) as { kind?: unknown } | undefined)?.kind
  const at = { modelVersion, ...(typeof dataKind === 'string' ? { dataKind } : {}) }
  const keys = new Set([...Object.keys(b), ...Object.keys(p)])
  for (const k of keys) {
    if (k === 'id') continue
    if (k === 'data') {
      const bd = (b.data ?? {}) as Record<string, unknown>
      const pd = (p.data ?? {}) as Record<string, unknown>
      for (const dk of new Set([...Object.keys(bd), ...Object.keys(pd)])) {
        if (!deepEq(bd[dk], pd[dk])) {
          fields.push({ field: `data.${dk}`, base: bd[dk], proposed: pd[dk], tag: fieldTag(kind, `data.${dk}`, at) })
        }
      }
      continue
    }
    if (!deepEq(b[k], p[k])) {
      fields.push({ field: k, base: b[k], proposed: p[k], tag: fieldTag(kind, k, at) })
    }
  }
  return fields
}

function bucket<T extends { id: string }>(
  kind: 'node' | 'edge',
  base: T[],
  proposed: T[],
  modelVersion: number,
): ElementBuckets<T> {
  const bi = indexById(base)
  const pi = indexById(proposed)
  const added: T[] = []
  const removed: T[] = []
  const changed: ElementChange[] = []
  let unchangedCount = 0
  for (const [id, pv] of pi) {
    const bv = bi.get(id)
    if (!bv) {
      added.push(pv)
      continue
    }
    if (deepEq(bv, pv)) {
      unchangedCount++
      continue
    }
    changed.push({ id, fields: diffElement(kind, bv as never, pv as never, modelVersion) })
  }
  for (const [id, bv] of bi) if (!pi.has(id)) removed.push(bv)
  added.sort(byId)
  removed.sort(byId)
  changed.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { added, removed, changed, unchangedCount }
}

function diffRunConfig(
  base: Record<string, unknown> | undefined,
  proposed: Record<string, unknown> | undefined,
): RunConfigChange[] {
  const b = base ?? {}
  const p = proposed ?? {}
  const out: RunConfigChange[] = []
  for (const k of new Set([...Object.keys(b), ...Object.keys(p)]).values()) {
    // `timelineSeries` / `canvasLocked` are UI display preferences, never
    // revision content — excluded from the digest (`projectRunConfig`) and never
    // shown as a proposal change.
    if (k === 'timelineSeries' || k === 'canvasLocked') continue
    const inB = k in b
    const inP = k in p
    if (inB && !inP) out.push({ kind: 'removed', key: k, base: b[k] })
    else if (!inB && inP) out.push({ kind: 'added', key: k, proposed: p[k] })
    else if (!deepEq(b[k], p[k])) out.push({ kind: 'changed', key: k, base: b[k], proposed: p[k] })
  }
  out.sort((a, x) => (a.key < x.key ? -1 : a.key > x.key ? 1 : 0))
  return out
}

/**
 * §R5 — the id-keyed three-/two-way diff over two `CanonicalContent`s.
 * Deterministic: element order and whitespace in the source files never
 * affect it. `workspaceDiffers` (§R5.3) is supplied by the caller (it is a
 * property of the raw files, not of their canonical content); it defaults to
 * `false`.
 */
export function computeRevisionDiff(
  base: CanonicalContent,
  proposed: CanonicalContent,
  opts: { workspaceDiffers?: boolean } = {},
): RevisionDiff {
  const at = tagVersion(base, proposed)
  const nodes = bucket('node', base.nodes, proposed.nodes, at)
  const edges = bucket('edge', base.edges, proposed.edges, at)
  const runConfig = diffRunConfig(base.recommendedRunConfig, proposed.recommendedRunConfig)
  // §R5-6 — the whole `frames` array as one cosmetic hunk.
  const framesChanged = !deepEq(base.frames ?? null, proposed.frames ?? null)
  const frames: FramesChange | null = framesChanged
    ? { base: base.frames ?? null, proposed: proposed.frames ?? null }
    : null
  // §R8-6 — the whole `dataImports` array as one provenance hunk, same shape.
  const dataImportsChanged = !deepEq(base.dataImports ?? null, proposed.dataImports ?? null)
  const dataImports: DataImportsChange | null = dataImportsChanged
    ? { base: base.dataImports ?? null, proposed: proposed.dataImports ?? null }
    : null
  // §R13-4 — the whole `phases` array as one hunk, same shape.
  const phasesChanged = !deepEq(base.phases ?? null, proposed.phases ?? null)
  const phases: PhasesChange | null = phasesChanged ? { base: base.phases ?? null, proposed: proposed.phases ?? null } : null
  // §R13-5 — the graph-level engine keys: no hunk, but named when they differ
  const timetablesChanged = !deepEq(base.timetables ?? null, proposed.timetables ?? null)
  const stepLengthChanged = !deepEq(base.time ?? null, proposed.time ?? null)
  const kindsChanged = !deepEq(base.kinds ?? null, proposed.kinds ?? null)

  const anyEngine =
    timetablesChanged ||
    stepLengthChanged ||
    kindsChanged ||
    nodes.added.length > 0 ||
    nodes.removed.length > 0 ||
    edges.added.length > 0 ||
    edges.removed.length > 0 ||
    nodes.changed.some((c) => c.fields.some((f) => f.tag === 'engine')) ||
    edges.changed.some((c) => c.fields.some((f) => f.tag === 'engine')) ||
    runConfig.length > 0

  // §R2-3 — any advisory-tagged changed field (a tuning hint or a resourceType
  // tag). Real revision content, but not engine-affecting.
  const anyAdvisory =
    nodes.changed.some((c) => c.fields.some((f) => f.tag === 'advisory')) ||
    edges.changed.some((c) => c.fields.some((f) => f.tag === 'advisory'))

  // §R8-3 — any provenance-tagged changed field, OR the graph-level
  // `dataImports` hunk. Real revision content, never engine- or
  // advisory-affecting.
  const anyProvenance =
    nodes.changed.some((c) => c.fields.some((f) => f.tag === 'provenance')) || dataImportsChanged

  const empty =
    nodes.added.length === 0 &&
    nodes.removed.length === 0 &&
    nodes.changed.length === 0 &&
    edges.added.length === 0 &&
    edges.removed.length === 0 &&
    edges.changed.length === 0 &&
    runConfig.length === 0 &&
    !framesChanged && // §R5-6 — a frames-only change is NOT an empty diff
    !dataImportsChanged && // §R8-6 — nor a dataImports-only change
    !phasesChanged && // §R13-4 — nor a phases-only change
    !timetablesChanged && // §R13-5 — nor a change of the timetables, the step length or the kinds
    !stepLengthChanged &&
    !kindsChanged

  return {
    nodes,
    edges,
    runConfig,
    phases,
    frames,
    dataImports,
    workspaceDiffers: opts.workspaceDiffers ?? false,
    summary: {
      nodes: { added: nodes.added.length, removed: nodes.removed.length, changed: nodes.changed.length },
      edges: { added: edges.added.length, removed: edges.removed.length, changed: edges.changed.length },
      runConfigChanged: runConfig.length > 0,
      framesChanged,
      dataImportsChanged,
      phasesChanged,
      timetablesChanged,
      stepLengthChanged,
      kindsChanged,
      engineAffecting: anyEngine, // §R5-3 / §R8-3 / §R13-3 — `frames`, `dataImports` and `phases` never set this
      advisoryAffecting: anyAdvisory, // nor this
      provenanceAffecting: anyProvenance,
      empty,
    },
  }
}

// ── §R7A.3 three-way per-hunk check (drives §R7A.2 nConf AND Slice 2 apply) ──

/** read one projection field, `data.*` or a top-level key. */
function fieldOf(el: CanonicalNode | CanonicalEdge, field: string): unknown {
  const o = el as Record<string, unknown>
  if (field.startsWith('data.')) {
    const d = (o.data ?? {}) as Record<string, unknown>
    return d[field.slice(5)]
  }
  return o[field]
}

export type ThreeWayFieldVerdict = 'clean' | 'noop' | 'conflict'
/** one changed field of a `change` hunk, shown as base / proposed / yours */
export type HunkField = {
  field: string
  base: unknown
  proposed: unknown
  yours: unknown
  verdict: ThreeWayFieldVerdict
  tag: FieldTag
}
/**
 * One proposal-driven change, id-scoped, with its §R7A.3 verdict against the
 * target. `clean` = applies with no loss; `noop` = target already matches the
 * proposal; `conflict` = the target holds a third value (needs a per-item
 * choice). `yours` is the target's current canonical element (`null` = absent).
 */
export type ProposalHunk = {
  kind: 'add' | 'remove' | 'change'
  elementType: 'node' | 'edge'
  id: string
  verdict: ThreeWayFieldVerdict
  base?: CanonicalNode | CanonicalEdge
  proposed?: CanonicalNode | CanonicalEdge
  yours: CanonicalNode | CanonicalEdge | null
  /** present for `change` */
  fields?: HunkField[]
  /** a node `remove` hunk: incident edge hunk ids that must be resolved with it
   *  — each is a `remove` (drop the edge) OR a `change` that retargets an
   *  endpoint away from this node. The apply check is reference-based (does any
   *  edge still point at the removed node after the selection?), so retargets
   *  satisfy the dependency just as removals do. Surfaced to the user; never
   *  cascaded silently. */
  dependents?: string[]
  /** a node `remove` hunk: incident edges with **no** hunk to resolve them —
   *  an edge you added locally (target-only), or one the proposal keeps while
   *  removing the node. A STRUCTURAL CONFLICT: the node can't be removed, the
   *  hunk `verdict` is `conflict`, and it feeds `nConf` (⇒ `divergent`). */
  blockedBy?: string[]
  /** #871 — an edge `add` or `change` hunk: nodes the line would end on (either
   *  end) that your document does not hold, but that a node hunk of this plan can
   *  bring back — an `add` of the node, or a `change` of a node your document
   *  deleted ("take theirs" re-adds it whole). Taking the line needs that node's
   *  hunk too (`linesWithoutNodes`). */
  needsNodes?: string[]
  /** #871 — an edge `add` or `change` hunk: nodes the line would end on that your
   *  document does not hold and that nothing in this plan brings back. A
   *  STRUCTURAL CONFLICT: the line cannot be taken (an `add`'s `verdict`, a moved
   *  end's `source` / `target` field, is `conflict`; counted in `nConf`). */
  missingNodes?: string[]
}
/** SEMANTICS-R5.md §R5-6 — the single graph-level `frames` hunk in a three-way
 *  plan. The whole projected array is compared as ONE atomic `cosmetic` unit
 *  (§R5-D7): `noop` = the target already holds the proposed array; `clean` =
 *  the target still holds the base array, so taking the proposal is loss-free;
 *  `conflict` = the target holds a third array (base and both sides diverged).
 *  `proposed` / `base` / `yours` are the projected arrays (`null` = that side
 *  had no surviving frames). Present on the plan ONLY when `proposed` and
 *  `base` differ. */
export type FramesHunk = {
  kind: 'frames'
  verdict: ThreeWayFieldVerdict
  base: NonNullable<CanonicalContent['frames']> | null
  proposed: NonNullable<CanonicalContent['frames']> | null
  yours: NonNullable<CanonicalContent['frames']> | null
}
/** `SEMANTICS-R8.md` §R8-6 — the single graph-level `dataImports` hunk,
 *  mirroring `FramesHunk` exactly (whole-array, `provenance` instead of
 *  `cosmetic`). */
export type DataImportsHunk = {
  kind: 'dataImports'
  verdict: ThreeWayFieldVerdict
  base: NonNullable<CanonicalContent['dataImports']> | null
  proposed: NonNullable<CanonicalContent['dataImports']> | null
  yours: NonNullable<CanonicalContent['dataImports']> | null
}
/** `SEMANTICS-R13.md` §R13-4 — the single graph-level `phases` hunk, mirroring
 *  `FramesHunk` exactly: one atomic array, `noop` / `clean` / `conflict`
 *  against the live target, present only when base and proposed differ. */
export type PhasesHunk = {
  kind: 'phases'
  verdict: ThreeWayFieldVerdict
  base: NonNullable<CanonicalContent['phases']> | null
  proposed: NonNullable<CanonicalContent['phases']> | null
  yours: NonNullable<CanonicalContent['phases']> | null
}
/** #558 (`SEMANTICS-R14.md` §R14-2) — the kinds table, the step length and the
 *  timetables in a three-way plan: each ONE atomic unit with the mechanics of
 *  `FramesHunk` (`noop` / `clean` / `conflict` against the live target, present
 *  only when base and proposed differ). They are what an engine field leans
 *  on: a unit name, a `~table` reference, a per-time rate. */
export type KindsHunk = {
  kind: 'kinds'
  verdict: ThreeWayFieldVerdict
  base: NonNullable<CanonicalContent['kinds']> | null
  proposed: NonNullable<CanonicalContent['kinds']> | null
  yours: NonNullable<CanonicalContent['kinds']> | null
}
export type TimeHunk = {
  kind: 'time'
  verdict: ThreeWayFieldVerdict
  base: NonNullable<CanonicalContent['time']> | null
  proposed: NonNullable<CanonicalContent['time']> | null
  yours: NonNullable<CanonicalContent['time']> | null
}
export type TimetablesHunk = {
  kind: 'timetables'
  verdict: ThreeWayFieldVerdict
  base: NonNullable<CanonicalContent['timetables']> | null
  proposed: NonNullable<CanonicalContent['timetables']> | null
  yours: NonNullable<CanonicalContent['timetables']> | null
}
export type ThreeWayPlan = {
  hunks: ProposalHunk[]
  /** #558 — the graph-level engine units, each absent when base and proposed
   *  are equal. A conflicting one counts in `nConf`. */
  kinds?: KindsHunk
  time?: TimeHunk
  timetables?: TimetablesHunk
  /** `SEMANTICS-R13.md` §R13-4 — the graph-level `phases` hunk. Absent when the
   *  base and proposed `phases` arrays are equal. A conflicting one counts in
   *  `nConf`, as a conflicting `frames` hunk does. */
  phases?: PhasesHunk
  /** SEMANTICS-R5.md §R5-6 — the graph-level `frames` hunk. Absent when the
   *  base and proposed `frames` arrays are equal (nothing to offer). */
  frames?: FramesHunk
  /** `SEMANTICS-R8.md` §R8-6 — the graph-level `dataImports` hunk. Absent when
   *  the base and proposed `dataImports` arrays are equal. */
  dataImports?: DataImportsHunk
  /** §R7A.2 `nConf` — the number of **revision conflicts the user must resolve
   *  before a whole Apply** (NOT a count of *engine* conflicts). `0` ⇒
   *  `unknown ancestry`, `≥ 1` ⇒ `divergent` (the whole Apply is gated behind
   *  an explicit confirmation). Sources: conflicting whole-hunks
   *  (`add`/`remove`) + conflicting fields of `change` hunks (a `change` whose
   *  target element was deleted counts once) + a **conflicting `frames` hunk**
   *  (`SEMANTICS-R5.md` §R5-6 / R5-D9 — the base and both sides changed the
   *  array divergently: applying the whole proposal would silently discard the
   *  user's frame edits, so it must be confirmed — exactly like a divergent
   *  `label` rename) + a **conflicting `dataImports` hunk** (`SEMANTICS-R8.md`
   *  §R8-6, same reasoning). A `clean` / `noop` `frames` / `dataImports` hunk
   *  adds nothing. Neither ever sets `engineAffecting` / `advisoryAffecting`
   *  and neither ever moves the engine / structure digest. */
  nConf: number
}

/**
 * §R7A.3 — the full three-way plan for every proposal hunk. `base.content`,
 * `canonicalContent(open graph)` and `canonicalContent(proposal top-level)`,
 * all three. Pure and deterministic (id-sorted). `recommendedRunConfig` plays
 * no part (the exporters never emit it into a revision's content). The graph-
 * level saved `frames` array IS part of the compare (each `CanonicalContent`
 * carries it): the caller must pass a `target` that includes the live editor's
 * frames so the `frames` hunk verdict is right (`SEMANTICS-R5.md` §R5-6).
 */
export function computeThreeWay(
  base: CanonicalContent,
  target: CanonicalContent,
  proposed: CanonicalContent,
): ThreeWayPlan {
  type El = CanonicalNode | CanonicalEdge
  const hunks: ProposalHunk[] = []
  for (const kind of ['node', 'edge'] as const) {
    const pick = (c: CanonicalContent): El[] => (kind === 'node' ? c.nodes : c.edges)
    const b = indexById<El>(pick(base))
    const t = indexById<El>(pick(target))
    const p = indexById<El>(pick(proposed))
    for (const id of [...new Set<string>([...b.keys(), ...p.keys()])].sort()) {
      const bv = b.get(id)
      const pv = p.get(id)
      const tv = t.get(id) ?? null
      if (!bv && pv) {
        // ADD
        const verdict: ThreeWayFieldVerdict = !tv ? 'clean' : deepEq(tv, pv) ? 'noop' : 'conflict'
        hunks.push({ kind: 'add', elementType: kind, id, verdict, proposed: pv, yours: tv })
      } else if (bv && !pv) {
        // REMOVE
        const verdict: ThreeWayFieldVerdict = !tv ? 'noop' : deepEq(tv, bv) ? 'clean' : 'conflict'
        hunks.push({ kind: 'remove', elementType: kind, id, verdict, base: bv, yours: tv })
      } else if (bv && pv && !deepEq(bv, pv)) {
        // CHANGE
        const fields: HunkField[] = diffElement(kind, bv as never, pv as never, tagVersion(base, target, proposed)).map((f) => {
          const yours = tv ? fieldOf(tv, f.field) : undefined
          const verdict: ThreeWayFieldVerdict = !tv
            ? 'conflict' // §R7A.3 — id absent in target ⇒ conflict
            : deepEq(yours, f.proposed)
              ? 'noop'
              : deepEq(yours, f.base)
                ? 'clean'
                : 'conflict'
          return { field: f.field, base: f.base, proposed: f.proposed, yours, verdict, tag: f.tag }
        })
        const verdict: ThreeWayFieldVerdict = fields.some((f) => f.verdict === 'conflict')
          ? 'conflict'
          : fields.some((f) => f.verdict === 'clean')
            ? 'clean'
            : 'noop'
        hunks.push({ kind: 'change', elementType: kind, id, verdict, base: bv, proposed: pv, yours: tv, fields })
      }
    }
  }

  // node `remove` incident-edge analysis (Slice 2 review round 2). A dependent
  // is any incident edge that HAS a hunk (a `remove`, or a `change` that
  // retargets an endpoint) — the user resolves it with the node. An incident
  // edge with NO hunk (you added it locally, or the proposal keeps it while
  // deleting the node) is a STRUCTURAL CONFLICT: the hunk becomes `conflict`,
  // which feeds `nConf` below (so classification is `divergent`, never
  // "unknown ancestry · no field conflicts").
  const edgeHunkIds = new Set(hunks.filter((h) => h.elementType === 'edge').map((h) => h.id))
  for (const h of hunks) {
    if (h.kind !== 'remove' || h.elementType !== 'node') continue
    const incident = target.edges.filter((e) => e.source === h.id || e.target === h.id)
    const dependents = incident.filter((e) => edgeHunkIds.has(e.id)).map((e) => e.id).sort()
    const blockedBy = incident.filter((e) => !edgeHunkIds.has(e.id)).map((e) => e.id).sort()
    if (dependents.length) h.dependents = dependents
    if (blockedBy.length) {
      h.blockedBy = blockedBy
      h.verdict = 'conflict' // structural — counted in nConf
    }
  }

  // #871 — the mirror for a line's ends: an edge hunk that, taken, would leave a
  // line ending on a node your document does not hold. A node hunk that can bring
  // the node back makes it a dependency (`needsNodes`); with none, it is a
  // STRUCTURAL CONFLICT (`missingNodes`) and the line can never be taken.
  const targetNodeIds = new Set(target.nodes.map((n) => n.id))
  const nodeHunks = new Map(hunks.filter((h) => h.elementType === 'node').map((h) => [h.id, h]))
  const canBringBack = (id: string): boolean => {
    const n = nodeHunks.get(id)
    return !!n && (n.kind === 'add' || (n.kind === 'change' && n.yours === null))
  }
  for (const h of hunks) {
    if (h.elementType !== 'edge' || h.kind === 'remove') continue
    const ends = lineEndsIfTaken(h).filter((e) => !targetNodeIds.has(e.node))
    if (!ends.length) continue
    const needs = [...new Set(ends.filter((e) => canBringBack(e.node)).map((e) => e.node))].sort()
    const missing = ends.filter((e) => !canBringBack(e.node))
    if (needs.length) h.needsNodes = needs
    if (!missing.length) continue
    h.missingNodes = [...new Set(missing.map((e) => e.node))].sort()
    for (const f of h.fields ?? []) if (missing.some((e) => e.field === f.field)) f.verdict = 'conflict'
    h.verdict = 'conflict' // structural — counted in nConf
  }

  let nConf = 0
  for (const h of hunks) {
    if (h.kind === 'change') {
      nConf += h.yours ? (h.fields ?? []).filter((f) => f.verdict === 'conflict').length : 1
    } else if (h.verdict === 'conflict') {
      nConf += 1
    }
  }

  // SEMANTICS-R5.md §R5-6 / R5-D9 — the graph-level `frames` hunk. One atomic
  // unit: compared whole (§R5-D7), verdict against the target exactly like a
  // `change` field. A `conflict` (base and both sides diverged — the live
  // editor holds a third array) is added to `nConf` so a whole-proposal Apply
  // is gated and the user's frame edits are not silently overwritten. `nConf`
  // = revision conflicts to resolve, NOT engine conflicts; `frames` never sets
  // `engineAffecting`. Emitted only when base and proposed arrays differ.
  const bFrames = base.frames ?? null
  const pFrames = proposed.frames ?? null
  let frames: FramesHunk | undefined
  if (!deepEq(bFrames, pFrames)) {
    const yFrames = target.frames ?? null
    const verdict: ThreeWayFieldVerdict = deepEq(yFrames, pFrames)
      ? 'noop'
      : deepEq(yFrames, bFrames)
        ? 'clean'
        : 'conflict'
    frames = { kind: 'frames', verdict, base: bFrames, proposed: pFrames, yours: yFrames }
    if (verdict === 'conflict') nConf += 1
  }

  // `SEMANTICS-R8.md` §R8-6 — the graph-level `dataImports` hunk, identical
  // mechanics to `frames` above (whole-array, `provenance` instead of
  // `cosmetic`, same `nConf` treatment).
  const bDataImports = base.dataImports ?? null
  const pDataImports = proposed.dataImports ?? null
  let dataImports: DataImportsHunk | undefined
  if (!deepEq(bDataImports, pDataImports)) {
    const yDataImports = target.dataImports ?? null
    const verdict: ThreeWayFieldVerdict = deepEq(yDataImports, pDataImports)
      ? 'noop'
      : deepEq(yDataImports, bDataImports)
        ? 'clean'
        : 'conflict'
    dataImports = { kind: 'dataImports', verdict, base: bDataImports, proposed: pDataImports, yours: yDataImports }
    if (verdict === 'conflict') nConf += 1
  }

  // `SEMANTICS-R13.md` §R13-4 — the graph-level `phases` hunk, identical
  // mechanics (whole-array, same `nConf` treatment: a whole Apply over a third
  // array would discard the user's phases, so it is confirmed first).
  const bPhases = base.phases ?? null
  const pPhases = proposed.phases ?? null
  let phases: PhasesHunk | undefined
  if (!deepEq(bPhases, pPhases)) {
    const yPhases = target.phases ?? null
    const verdict: ThreeWayFieldVerdict = deepEq(yPhases, pPhases) ? 'noop' : deepEq(yPhases, bPhases) ? 'clean' : 'conflict'
    phases = { kind: 'phases', verdict, base: bPhases, proposed: pPhases, yours: yPhases }
    if (verdict === 'conflict') nConf += 1
  }

  // #558 (`SEMANTICS-R14.md` §R14-2) — the kinds table, the step length and the
  // timetables, each one atomic unit with the same mechanics and the same
  // `nConf` treatment: a whole Apply over a unit the user changed differently
  // would discard their table, so it is confirmed first.
  const unit = <T>(b: T | null, p: T | null, y: T | null): { verdict: ThreeWayFieldVerdict; base: T | null; proposed: T | null; yours: T | null } | undefined => {
    if (deepEq(b, p)) return undefined
    const verdict: ThreeWayFieldVerdict = deepEq(y, p) ? 'noop' : deepEq(y, b) ? 'clean' : 'conflict'
    if (verdict === 'conflict') nConf += 1
    return { verdict, base: b, proposed: p, yours: y }
  }
  const kindsUnit = unit(base.kinds ?? null, proposed.kinds ?? null, target.kinds ?? null)
  const timeUnit = unit(base.time ?? null, proposed.time ?? null, target.time ?? null)
  const tablesUnit = unit(base.timetables ?? null, proposed.timetables ?? null, target.timetables ?? null)

  return {
    hunks,
    ...(kindsUnit ? { kinds: { kind: 'kinds' as const, ...kindsUnit } } : {}),
    ...(timeUnit ? { time: { kind: 'time' as const, ...timeUnit } } : {}),
    ...(tablesUnit ? { timetables: { kind: 'timetables' as const, ...tablesUnit } } : {}),
    ...(frames ? { frames } : {}),
    ...(dataImports ? { dataImports } : {}),
    ...(phases ? { phases } : {}),
    nConf,
  }
}

/**
 * SEMANTICS-R13.md §R13-6 — would this Apply leave the phase names and the timing
 * they describe on different sides? Phases are the author's names for spans of
 * steps; the timetables and the step length set what those steps do. A whole
 * Apply takes all three from the proposal; "choose changes" takes each of the
 * three only when its line is accepted (#558). Judged on the RESULT of the
 * Apply, against the LIVE target:
 *   - `'timing-only'` — the timetables or the step length of the document
 *     change, and its phases stay as they are (the proposer moved the tables
 *     and left the phases, or the user took the timing and kept the phases);
 *   - `'phases-only'` — the proposal's phases are taken, and the resulting
 *     timetables or step length are not the proposal's.
 * The step length alone is timing: a phase counts steps. `null` when nothing
 * of the two is split, and always when the resulting document has no phases
 * to go wrong. The review shows a notice; nothing is refused (Lumi, 2026-11-14).
 */
export type PhaseTimingApply =
  | { mode: 'whole' }
  | { mode: 'hunks'; phases: 'proposed' | 'yours' | undefined; timetables?: 'proposed' | 'yours'; time?: 'proposed' | 'yours' }
export function phaseTimingSplit(target: CanonicalContent, proposed: CanonicalContent, apply: PhaseTimingApply): 'timing-only' | 'phases-only' | null {
  const takes = (choice: 'proposed' | 'yours' | undefined) => apply.mode === 'whole' || choice === 'proposed'
  const hunks = apply.mode === 'hunks' ? apply : undefined
  const tables = takes(hunks?.timetables) ? proposed.timetables : target.timetables
  const time = takes(hunks?.time) ? proposed.time : target.time
  const phases = takes(hunks?.phases) ? proposed.phases : target.phases
  if ((phases?.length ?? 0) === 0) return null
  const same = (a: unknown, b: unknown) => deepEq(a ?? null, b ?? null)
  const timingMoved = !same(tables, target.timetables) || !same(time, target.time)
  const timingIsTheirs = same(tables, proposed.timetables) && same(time, proposed.time)
  if (!same(phases, target.phases)) return timingIsTheirs ? null : 'phases-only'
  return timingMoved ? 'timing-only' : null
}

/**
 * #558 — the graph-level lines "choose changes" starts with: a CLEAN kinds
 * table, step length or timetables unit is pre-accepted, a conflict (the user
 * changed theirs differently) never is. The `phases` unit is pre-accepted only
 * when it is clean AND the timing those defaults leave in the document is the
 * proposal's: otherwise the proposal's phase names would land on timing they
 * were not written for (§R13-6).
 */
export function defaultGraphChoices(
  plan: ThreeWayPlan,
  target: CanonicalContent,
  proposed: CanonicalContent,
): Required<Pick<HunkSelection, 'kinds' | 'time' | 'timetables' | 'phases'>> {
  const pick = (h: { verdict: ThreeWayFieldVerdict } | undefined): 'proposed' | 'yours' => (h?.verdict === 'clean' ? 'proposed' : 'yours')
  const timetables = pick(plan.timetables)
  const time = pick(plan.time)
  const fits = phaseTimingSplit(target, proposed, { mode: 'hunks', phases: 'proposed', timetables, time }) === null
  return { kinds: pick(plan.kinds), time, timetables, phases: plan.phases?.verdict === 'clean' && fits ? 'proposed' : 'yours' }
}

/** §R7A.2 `nConf` — the conflict count only (see {@link computeThreeWay}). */
export function countThreeWayConflicts(
  base: CanonicalContent,
  target: CanonicalContent,
  proposed: CanonicalContent,
): number {
  return computeThreeWay(base, target, proposed).nConf
}

// ── §R7.2 per-hunk selective apply — build the resulting REAL graph ─────────

const cloneEl = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/** projection keys emitted ONLY when present / non-default — the sole keys a
 *  selective Apply may remove when a hunk field's `proposed` is `undefined`.
 *  Everything else (`kind`, `flow`, `mode`, `expr`, `label`, `value`,
 *  `activation`, `capacity`, endpoints, handles, …) is always projected. */
const OPTIONAL_PROJECTED_KEYS = new Set([
  'route', 'waypoints', 'resourceType', 'delay', 'timing', 'when', // edge data
  'ports', // SEMANTICS-R11.md §R11-3 — a chosen side without faces removes them
  'min', 'max', 'step', 'unit', 'format', // parameter / register hints
  // `loop-revision/8` (SEMANTICS-R8.md) — the data-import provenance fields.
  // Explicitly listed here per PR #181's own lesson: a field missing from this
  // set can't be DELETED by a selective "take theirs" (`proposed: undefined`
  // is otherwise left as the target has it, never written as a literal
  // `undefined`) — the exact bug that once let a CSU->legacy selective-Apply
  // silently keep a stored `timing`/`when` it should have cleared.
  'sourceTableId', 'sourceKey', 'sourceColumnId', 'labelAutoComposed',
  // `loop-revision/9` (SEMANTICS-R9.md) — the flow colour, on nodes and edges
  'accent',
  // `loop-revision/12` (SEMANTICS-R12.md) — a node's icon
  'icon',
  // loop-model/6 (SEMANTICS-M6.md) — a Converter's run rule
  'run',
])

export type HunkSelection = {
  /** `add` / `remove` hunk id → accept it (default: not accepted) */
  accept: Record<string, boolean>
  /** `change` hunk id → field name → 'proposed' (take theirs) | 'yours' (keep
   *  mine, the default for any unlisted field) */
  fieldChoices: Record<string, Record<string, 'proposed' | 'yours'>>
  /** SEMANTICS-R5.md §R5-6 — the single graph-level `frames` hunk. `'proposed'`
   *  swaps in the proposal's WHOLE array (including an empty array ⇒ clear every
   *  frame); `'yours'` / absent keeps the target's array. Never a per-entry
   *  choice (§R5-D7). */
  frames?: 'proposed' | 'yours'
  /** `SEMANTICS-R8.md` §R8-6 — the single graph-level `dataImports` hunk,
   *  same mechanics as `frames`. */
  dataImports?: 'proposed' | 'yours'
  /** `SEMANTICS-R13.md` §R13-4 — the single graph-level `phases` hunk, same
   *  mechanics as `frames`. */
  phases?: 'proposed' | 'yours'
  /** #558 — the kinds table, the step length and the timetables: each one
   *  atomic choice, `'proposed'` takes the proposal's whole value (none ⇒
   *  cleared), `'yours'` / absent keeps the target's. */
  kinds?: 'proposed' | 'yours'
  time?: 'proposed' | 'yours'
  timetables?: 'proposed' | 'yours'
}
export type SelectiveApplyResult =
  | {
      ok: true
      nodes: LoopNode[]
      edges: LoopEdge[]
      /** #558 — set ONLY when the unit was accepted: the proposal's kinds
       *  table (`[]` = none), its step length (`null` = it declares none) and
       *  its timetables (`[]` = none). `undefined` ⇒ the target's is kept. */
      kinds?: readonly ResourceKindDecl[]
      time?: DocTime | null
      timetables?: readonly Timetable[]
      /** SEMANTICS-R5.md §R5-6 — set ONLY when the `frames` hunk was accepted
       *  (`selection.frames === 'proposed'`): the proposal's whole `frames`
       *  array (`[]` = clear). `undefined` ⇒ the caller keeps the target's
       *  frames (`graphStore.loadDoc(…, undefined)` semantics). */
      frames?: readonly SavedFrame[]
      /** `SEMANTICS-R8.md` §R8-6 — set ONLY when the `dataImports` hunk was
       *  accepted, same posture as `frames`. */
      dataImports?: readonly ImportSourceTable[]
      /** `SEMANTICS-R13.md` §R13-4 — set ONLY when the `phases` hunk was
       *  accepted: the proposal's whole array (`[]` = none). */
      phases?: readonly DocPhase[]
    }
  | {
      ok: false
      reason: 'invalid-selection'
      detail: string
      /** #855 — set when the refusal is a Parameter taken without the imported
       *  table it depends on (`dataImportsDependents`): the hunks, and the
       *  tables (id and label) the `dataImports` line would bring */
      needsTables?: { hunks: string[]; tables: { id: string; label: string }[] }
      /** #871 — set when the refusal is a line taken without a node one of its
       *  ends needs (`linesWithoutNodes`): each line and those nodes */
      needsNodes?: { edge: string; nodes: string[] }[]
      /** #857 — set when the refusal is a connection's kind change taken apart
       *  (`edgeKindSplits`): each connection and the fields that do not match */
      kindSplits?: { edge: string; fields: string[] }[]
    }

/** #855 — the fields of a Parameter `change` hunk that tie it to its imported row */
const TABLE_BOUND_FIELDS: ReadonlySet<string> = new Set(['data.value', 'data.sourceTableId', 'data.sourceKey', 'data.sourceColumnId'])

/**
 * #855 — the node hunks that depend on the `dataImports` line (§R8-6), by hunk id,
 * each with the `sourceTableId` it needs. Taking one without that line would leave
 * a Parameter apart from its table:
 *  - an `add` (or a `change` of a value or source field) of a Parameter whose
 *    table the proposal holds and the document does not, or whose row the
 *    document's table lacks (a proposal that imports a table);
 *  - a `change` whose proposed value equals the proposal's row while the
 *    document's row differs (a proposal that refreshes a table: the value would
 *    differ from its stored row, which a refresh then treats as changed locally).
 * A value the proposer tuned by hand (not the proposal's own row) depends on
 * nothing. Empty when the plan has no `dataImports` line or it is a `noop`.
 */
export function dataImportsDependents(plan: ThreeWayPlan): Map<string, string> {
  const out = new Map<string, string>()
  const di = plan.dataImports
  if (!di || di.verdict === 'noop') return out
  const tableIn = (arr: DataImportsHunk['proposed'], id: string) => arr?.find((t) => t.sourceTableId === id) ?? null
  for (const h of plan.hunks) {
    if (h.elementType !== 'node' || !h.proposed || (h.kind !== 'add' && h.kind !== 'change')) continue
    if (h.kind === 'change' && !(h.fields ?? []).some((f) => TABLE_BOUND_FIELDS.has(f.field))) continue
    const d = ((h.proposed as { data?: unknown }).data ?? {}) as Record<string, unknown>
    if (d.kind !== 'parameter' || typeof d.sourceTableId !== 'string') continue
    const theirs = tableIn(di.proposed, d.sourceTableId)
    if (!theirs) continue
    const mine = tableIn(di.yours, d.sourceTableId)
    if (!mine) {
      out.set(h.id, d.sourceTableId)
      continue
    }
    const theirRow = theirs.rows.find((r) => r.sourceKey === d.sourceKey)
    if (!theirRow) continue
    const myRow = mine.rows.find((r) => r.sourceKey === d.sourceKey)
    if (!myRow) {
      out.set(h.id, d.sourceTableId)
      continue
    }
    const col = d.sourceColumnId
    if (typeof col !== 'string' || !(col in theirRow.number)) continue
    if (d.value === theirRow.number[col] && myRow.number[col] !== theirRow.number[col]) out.set(h.id, d.sourceTableId)
  }
  return out
}

/** #855 — whether `selection` takes hunk `h` in a way that ties it to its table:
 *  an accepted `add`, or a `change` with a value or source field taken from the proposal */
function takesTableBound(h: ProposalHunk, selection: HunkSelection): boolean {
  if (h.kind === 'add') return selection.accept[h.id] === true
  const fc = selection.fieldChoices[h.id] ?? {}
  return (h.fields ?? []).some((f) => TABLE_BOUND_FIELDS.has(f.field) && fc[f.field] === 'proposed')
}

/** #855 — the hunks `selection` takes apart from the `dataImports` line they
 *  depend on, with the tables they need; `null` when there are none (or the line
 *  is taken). The Review dialog and `buildSelectiveApply` both use it. */
export function tablesSplitBy(plan: ThreeWayPlan, selection: HunkSelection): { hunks: string[]; tables: { id: string; label: string }[] } | null {
  if (selection.dataImports === 'proposed') return null
  const deps = dataImportsDependents(plan)
  if (deps.size === 0) return null
  const hunks: string[] = []
  const ids = new Set<string>()
  for (const h of plan.hunks) {
    const table = deps.get(h.id)
    if (table === undefined || !takesTableBound(h, selection)) continue
    hunks.push(h.id)
    ids.add(table)
  }
  if (hunks.length === 0) return null
  const label = (id: string) => plan.dataImports?.proposed?.find((t) => t.sourceTableId === id)?.label ?? id
  return { hunks, tables: [...ids].map((id) => ({ id, label: label(id) })) }
}

/** #871 — one end of a line an edge hunk would leave if taken: the node, and the
 *  `source` / `target` field that moves it (absent where the hunk puts the whole
 *  line in: an `add`, or a `change` of a line your document deleted) */
type LineEnd = { node: string; field?: 'source' | 'target' }
function lineEndsIfTaken(h: ProposalHunk): LineEnd[] {
  if (h.kind === 'add' || (h.kind === 'change' && h.yours === null)) {
    const p = h.proposed as CanonicalEdge | undefined
    return p ? [{ node: p.source }, { node: p.target }] : []
  }
  if (h.kind !== 'change') return []
  return (h.fields ?? [])
    .filter((f) => (f.field === 'source' || f.field === 'target') && typeof f.proposed === 'string')
    .map((f) => ({ node: f.proposed as string, field: f.field as 'source' | 'target' }))
}
/** a `change` hunk of which `selection` takes at least one field */
const takesAnyField = (h: ProposalHunk, selection: HunkSelection): boolean =>
  (h.fields ?? []).some((f) => (selection.fieldChoices[h.id] ?? {})[f.field] === 'proposed')

/** #871 — the lines `selection` takes that would end on a node the result does
 *  not hold: a `missingNodes` node (nothing brings it back), or a `needsNodes`
 *  node whose own hunk is not taken. Either end counts. Empty when the selection
 *  is sound. The Review dialog (defaults, row notes, Apply) and
 *  `buildSelectiveApply` both use it. */
export function linesWithoutNodes(plan: ThreeWayPlan, selection: HunkSelection): { edge: string; nodes: string[] }[] {
  const nodeHunks = new Map(plan.hunks.filter((h) => h.elementType === 'node').map((h) => [h.id, h]))
  const brought = (id: string): boolean => {
    const n = nodeHunks.get(id)
    if (!n) return false
    if (n.kind === 'add') return selection.accept[n.id] === true
    return n.kind === 'change' && n.yours === null && takesAnyField(n, selection)
  }
  const takesEnd = (h: ProposalHunk, e: LineEnd): boolean =>
    h.kind === 'add'
      ? selection.accept[h.id] === true
      : e.field === undefined
        ? takesAnyField(h, selection)
        : (selection.fieldChoices[h.id] ?? {})[e.field] === 'proposed'
  const out: { edge: string; nodes: string[] }[] = []
  for (const h of plan.hunks) {
    if (h.elementType !== 'edge') continue
    const needs = h.needsNodes ?? []
    const absent = [...needs, ...(h.missingNodes ?? [])]
    if (!absent.length) continue
    const lacking = lineEndsIfTaken(h)
      .filter((e) => absent.includes(e.node) && takesEnd(h, e))
      .filter((e) => !needs.includes(e.node) || !brought(e.node))
      .map((e) => e.node)
    if (lacking.length) out.push({ edge: h.id, nodes: [...new Set(lacking)].sort() })
  }
  return out
}

/** #857 — the data keys only one connection kind carries (serialize.ts `normalizeEdge`):
 *  a resource connection's flow, a state connection's condition */
const EDGE_KIND_KEYS: Record<'resource' | 'state', ReadonlySet<string>> = {
  resource: new Set(['flow', 'resourceType', 'unit']),
  state: new Set(['mode', 'expr', 'delay', 'timing', 'when']),
}
/** #857 — the keys a connection of that kind always holds (`normalizeEdge` fills them in otherwise) */
const EDGE_KIND_REQUIRED: Record<'resource' | 'state', readonly string[]> = { resource: ['flow'], state: ['mode', 'expr'] }
const edgeKindOf = (kind: unknown): 'resource' | 'state' => (kind === 'state' ? 'state' : 'resource')
const isStateHandleId = (h: unknown): boolean => typeof h === 'string' && h.startsWith('state')

/** #857 — whether a selective Apply removes data key `key` when the proposal drops it
 *  (`proposed: undefined`) on an element whose result is `edgeKind`: an optional projected
 *  key, or (on a connection) a key of the other kind only. A key the result's kind holds is
 *  never removed this way, so a malformed diff cannot strip a field the connection needs. */
function dropsDataKey(key: string, edgeKind: 'resource' | 'state' | null): boolean {
  if (OPTIONAL_PROJECTED_KEYS.has(key)) return true
  if (edgeKind === null) return false
  const other = edgeKind === 'state' ? 'resource' : 'state'
  return EDGE_KIND_KEYS[other].has(key) && !EDGE_KIND_KEYS[edgeKind].has(key)
}

/** #857 — a connection `change` hunk's kind after `choices`: the proposal's when its
 *  `data.kind` is taken, else the target's (`yours`) */
function edgeKindAfter(h: ProposalHunk, choices: Record<string, 'proposed' | 'yours'>): 'resource' | 'state' {
  const takesKind = choices['data.kind'] === 'proposed' && (h.fields ?? []).some((f) => f.field === 'data.kind')
  const from = (takesKind ? h.proposed : h.yours) as CanonicalEdge | null | undefined
  return edgeKindOf(from?.data?.kind)
}

/** #857 — the connection `change` hunks whose kind change `selection` takes in a way that
 *  cannot make a connection: after the choices, a handle on the wrong side of the kind
 *  (a state handle on a resource connection or the other way), a key of the other kind
 *  left in place, or a key the kind needs left out. Each entry names the hunk's fields
 *  that do not match the result's kind. A kind change taken whole or kept whole is sound,
 *  whichever independent fields (`label`, `ports`, `accent`, `route`, …) are taken with it.
 *  The kind's own fields are the handles, `data.kind` and the keys in `EDGE_KIND_KEYS`. Empty when the selection is sound. The Review dialog
 *  (defaults, row notes, Apply) and `buildSelectiveApply` both use it. */
export function edgeKindSplits(plan: ThreeWayPlan, selection: HunkSelection): { edge: string; fields: string[] }[] {
  const out: { edge: string; fields: string[] }[] = []
  for (const h of plan.hunks) {
    if (h.elementType !== 'edge' || h.kind !== 'change' || h.yours === null) continue
    const fields = h.fields ?? []
    if (!fields.some((f) => f.field === 'data.kind')) continue
    const choices = selection.fieldChoices[h.id] ?? {}
    const kind = edgeKindAfter(h, choices)
    const yours = h.yours as CanonicalEdge
    const ends: Record<string, unknown> = { sourceHandle: yours.sourceHandle, targetHandle: yours.targetHandle }
    const data: Record<string, unknown> = { ...yours.data }
    for (const f of fields) {
      if (choices[f.field] !== 'proposed') continue
      if (f.field === 'sourceHandle' || f.field === 'targetHandle') ends[f.field] = f.proposed
      else if (f.field.startsWith('data.')) {
        const key = f.field.slice(5)
        if (f.proposed !== undefined) data[key] = f.proposed
        else if (dropsDataKey(key, kind)) delete data[key]
      }
    }
    const wrong = new Set<string>()
    for (const end of ['sourceHandle', 'targetHandle'] as const) if (isStateHandleId(ends[end]) !== (kind === 'state')) wrong.add(end)
    const other = kind === 'state' ? 'resource' : 'state'
    for (const key of EDGE_KIND_KEYS[other]) if (key in data && !EDGE_KIND_KEYS[kind].has(key)) wrong.add(`data.${key}`)
    for (const key of EDGE_KIND_REQUIRED[kind]) if (!(key in data)) wrong.add(`data.${key}`)
    if (wrong.size) out.push({ edge: h.id, fields: fields.map((f) => f.field).filter((f) => wrong.has(f) || f === 'data.kind') })
  }
  return out
}

/** #857 — the fields of a connection `change` hunk that belong to its kind: both
 *  handles, `data.kind` and the keys of either kind. The dialog's defaults keep these
 *  together (all "keep mine") when taking the clean ones alone would split the kind change. */
export function edgeKindFields(h: ProposalHunk): string[] {
  const kindKeys = new Set([...EDGE_KIND_KEYS.resource, ...EDGE_KIND_KEYS.state].map((k) => `data.${k}`))
  return (h.fields ?? []).map((f) => f.field).filter((f) => f === 'sourceHandle' || f === 'targetHandle' || f === 'data.kind' || kindKeys.has(f))
}

/**
 * §R7.2 — `target content + accepted hunks`. Operates on the REAL editor graphs
 * (not canonical) so element identity / render fields survive. Rejected hunks
 * leave the target untouched → unselected fields are byte-identical (D-cond 6).
 *
 * There is **NO implicit cascade** (Slice 2 review round 2). A node with a
 * `blockedBy` incident edge (no hunk can resolve it) is a structural conflict
 * and cannot be removed. Otherwise the dependency check is **reference-based**:
 * after every accepted hunk is applied, any edge still pointing at a missing
 * node — an accepted `add` edge whose node was not selected, or an incident
 * edge that was neither removed nor retargeted with the node — is refused as an
 * `invalid-selection` **before anything is loaded** (nothing is mutated in
 * place; the result is built in scratch maps).
 */
export function buildSelectiveApply(input: {
  target: { nodes: LoopNode[]; edges: LoopEdge[] }
  proposedFull: {
    nodes: LoopNode[]
    edges: LoopEdge[]
    /** SEMANTICS-R5.md §R5-6 — the proposal's saved frames, swapped in wholesale
     *  when `selection.frames === 'proposed'`. Absent / `[]` ⇒ selecting the
     *  hunk clears every frame. */
    frames?: readonly SavedFrame[]
    /** `SEMANTICS-R8.md` §R8-6 — the proposal's saved data-import source
     *  records, same posture as `frames`. */
    dataImports?: readonly ImportSourceTable[]
    /** `SEMANTICS-R13.md` §R13-4 — the proposal's phases, same posture. */
    phases?: readonly DocPhase[]
    /** #558 — the proposal's kinds table, step length and timetables. */
    kinds?: readonly ResourceKindDecl[]
    time?: DocTime
    timetables?: readonly Timetable[]
  }
  plan: ThreeWayPlan
  selection: HunkSelection
}): SelectiveApplyResult {
  const { target, proposedFull, plan, selection } = input
  const bad = (detail: string): SelectiveApplyResult => ({ ok: false, reason: 'invalid-selection', detail })

  // ── structural conflicts refuse the selection up front ──
  for (const h of plan.hunks) {
    if (h.kind === 'remove' && h.elementType === 'node' && selection.accept[h.id] && h.blockedBy?.length) {
      return bad(
        `Node ${h.id} can't be removed — edge ${h.blockedBy.join(', ')} points at it and the proposal offers no way to move or drop it. Keep the node.`,
      )
    }
  }
  // #855 — a Parameter is never taken apart from the imported table it depends on
  const split = tablesSplitBy(plan, selection)
  if (split) {
    return {
      ok: false,
      reason: 'invalid-selection',
      detail: `Parameter ${split.hunks.join(', ')} needs the imported table ${split.tables.map((t) => t.label).join(', ')}. Take the imported tables with it, or leave it.`,
      needsTables: split,
    }
  }
  // #871 — a line is never taken apart from a node either of its ends needs
  const lines = linesWithoutNodes(plan, selection)
  if (lines.length) {
    return {
      ok: false,
      reason: 'invalid-selection',
      detail: lines.map((l) => `Edge ${l.edge} needs node ${l.nodes.join(', ')}, which the result would not hold. Take that node as well, or leave the edge.`).join(' '),
      needsNodes: lines,
    }
  }
  // #857 — a connection's kind change is never taken apart into a connection of neither kind
  const kindSplits = edgeKindSplits(plan, selection)
  if (kindSplits.length) {
    return {
      ok: false,
      reason: 'invalid-selection',
      detail: kindSplits.map((s) => `Edge ${s.edge}: ${s.fields.join(', ')} would not match the connection's kind. Take the whole kind change, or keep it.`).join(' '),
      kindSplits,
    }
  }

  const nodes = new Map<string, LoopNode>(target.nodes.map((n) => [n.id, cloneEl(n)]))
  const edges = new Map<string, LoopEdge>(target.edges.map((e) => [e.id, cloneEl(e)]))
  const pNodes = new Map<string, LoopNode>(proposedFull.nodes.map((n) => [n.id, n]))
  const pEdges = new Map<string, LoopEdge>(proposedFull.edges.map((e) => [e.id, e]))

  const setField = (el: Record<string, unknown>, field: string, value: unknown, edgeKind: 'resource' | 'state' | null) => {
    // A hunk field whose `proposed` value is `undefined` is the proposal DROPPING
    // an OPTIONAL projected key (`route` / `waypoints` back to Bézier, a cleared
    // `resourceType`, a removed Parameter tuning hint). Take that as "remove the
    // key" — but ONLY for keys the projection actually omits when absent, so a
    // malformed diff can never delete a required / defaulted field (§R3-6 /
    // R3-INV-9). A non-optional field with `proposed: undefined` is left as the
    // target has it (never written as a literal `undefined`). #857 — on a
    // connection, a key of the other kind only (`flow` on a connection that is a
    // condition after the choices; `mode` / `expr` on one that is a flow) is
    // removed too: the result's kind does not carry it (`dropsDataKey`).
    if (field.startsWith('data.')) {
      const key = field.slice(5)
      const data = { ...(el.data as Record<string, unknown>) }
      if (value === undefined) {
        if (dropsDataKey(key, edgeKind)) delete data[key]
      } else {
        data[key] = cloneEl(value)
      }
      el.data = data
    } else if (value !== undefined) {
      el[field] = cloneEl(value)
    }
  }

  for (const h of plan.hunks) {
    const store = h.elementType === 'node' ? nodes : edges
    const psrc = h.elementType === 'node' ? pNodes : pEdges
    if (h.kind === 'add') {
      if (!selection.accept[h.id]) continue
      const real = psrc.get(h.id)
      if (!real) return bad(`Proposal is missing ${h.elementType} ${h.id}.`)
      store.set(h.id, cloneEl(real) as LoopNode & LoopEdge)
    } else if (h.kind === 'remove') {
      if (!selection.accept[h.id]) continue
      store.delete(h.id)
    } else {
      // change
      const choices = selection.fieldChoices[h.id] ?? {}
      const wantsProposed = (h.fields ?? []).some((f) => choices[f.field] === 'proposed')
      if (!store.has(h.id)) {
        // target deleted this element — "take proposal" re-adds it whole (vec 11)
        if (!wantsProposed) continue
        const real = psrc.get(h.id)
        if (!real) return bad(`Proposal is missing ${h.elementType} ${h.id}.`)
        store.set(h.id, cloneEl(real) as LoopNode & LoopEdge)
        continue
      }
      const el = store.get(h.id) as unknown as Record<string, unknown>
      const edgeKind = h.elementType === 'edge' ? edgeKindAfter(h, choices) : null
      for (const f of h.fields ?? []) {
        if (choices[f.field] === 'proposed') setField(el, f.field, f.proposed, edgeKind)
      }
      // #857 — `ports` is stored in its canonical form for the connection's kind
      // (SEMANTICS-R11.md §R11-1.1: a kind's default face is dropped). A face that
      // is not the default for one kind can be the default for the other, so once
      // the kind or the faces are taken, the faces are re-read against the result's kind.
      if (edgeKind && (choices['data.kind'] === 'proposed' || choices['data.ports'] === 'proposed')) {
        const data = { ...(el.data as Record<string, unknown>) }
        const ports = canonicalPorts(edgeKind, data.ports)
        if (ports) data.ports = ports
        else delete data.ports
        el.data = data
      }
    }
  }

  // reference-based dependency check — after the selection, any edge still
  // pointing at a missing node is refused (no silent prune). Retargeting an
  // endpoint to a surviving node satisfies the dependency just like removing
  // the edge does.
  const hasEdgeHunk = new Set(plan.hunks.filter((h) => h.elementType === 'edge').map((h) => h.id))
  for (const [id, e] of edges) {
    if (!nodes.has(e.source) || !nodes.has(e.target)) {
      const missing = !nodes.has(e.source) ? e.source : e.target
      return bad(
        hasEdgeHunk.has(id)
          ? `Edge ${id} still points at removed node ${missing} — also remove or retarget edge ${id}, or keep the node.`
          : `Edge ${id} still points at removed node ${missing} — keep that node, or drop the edge first.`,
      )
    }
  }

  // keep target order, then append accepted adds in proposal order
  const outNodes: LoopNode[] = []
  for (const n of target.nodes) if (nodes.has(n.id)) outNodes.push(nodes.get(n.id)!)
  for (const n of proposedFull.nodes) if (nodes.has(n.id) && !target.nodes.some((t) => t.id === n.id)) outNodes.push(nodes.get(n.id)!)
  const outEdges: LoopEdge[] = []
  for (const e of target.edges) if (edges.has(e.id)) outEdges.push(edges.get(e.id)!)
  for (const e of proposedFull.edges) if (edges.has(e.id) && !target.edges.some((t) => t.id === e.id)) outEdges.push(edges.get(e.id)!)

  // SEMANTICS-R5.md §R5-6 — the `frames` hunk is one atomic swap. Accepting it
  // takes the proposal's WHOLE array (an empty array ⇒ clear every frame);
  // leaving it unselected returns `frames: undefined` so the caller keeps the
  // target's frames. No per-entry merge, ever.
  const frames: readonly SavedFrame[] | undefined =
    selection.frames === 'proposed' ? (proposedFull.frames ?? []).map(cloneEl) : undefined
  // `SEMANTICS-R8.md` §R8-6 — the `dataImports` hunk, identical mechanics.
  const dataImports: readonly ImportSourceTable[] | undefined =
    selection.dataImports === 'proposed' ? (proposedFull.dataImports ?? []).map(cloneEl) : undefined
  // `SEMANTICS-R13.md` §R13-4 — the `phases` hunk, identical mechanics.
  const phases: readonly DocPhase[] | undefined = selection.phases === 'proposed' ? (proposedFull.phases ?? []).map(cloneEl) : undefined
  // #558 — the kinds table, the step length and the timetables: one atomic swap each.
  const kinds: readonly ResourceKindDecl[] | undefined = selection.kinds === 'proposed' ? (proposedFull.kinds ?? []).map(cloneEl) : undefined
  const time: DocTime | null | undefined = selection.time === 'proposed' ? (proposedFull.time ? cloneEl(proposedFull.time) : null) : undefined
  const timetables: readonly Timetable[] | undefined = selection.timetables === 'proposed' ? (proposedFull.timetables ?? []).map(cloneEl) : undefined

  return {
    ok: true,
    nodes: outNodes,
    edges: outEdges,
    ...(kinds !== undefined ? { kinds } : {}),
    ...(time !== undefined ? { time } : {}),
    ...(timetables !== undefined ? { timetables } : {}),
    ...(frames !== undefined ? { frames } : {}),
    ...(dataImports !== undefined ? { dataImports } : {}),
    ...(phases !== undefined ? { phases } : {}),
  }
}

// ── §2 — validate the WHOLE result before it can be applied ────────────────

/**
 * `SEMANTICS-M.md §M1.3` / §M2 — a `parameter` / `register` node has **no
 * ports**, so **no edge** may name it as `source` or `target`. This is the ONE
 * rule shared by import isolation, whole Apply, and selective Apply (a
 * hand-authored / malformed file can carry such an edge; the engine also
 * ignores it, and the loader isolates it with a warning). Deterministic,
 * id-sorted; empty ⇒ clean.
 */
export function graphStructureIssues(nodes: LoopNode[], edges: LoopEdge[]): string[] {
  const kindOf = new Map<string, unknown>(nodes.map((n) => [n.id, (n.data as { kind?: unknown } | undefined)?.kind]))
  const out: string[] = []
  for (const e of [...edges].sort(byId)) {
    for (const [end, id] of [['source', e.source], ['target', e.target]] as const) {
      const k = kindOf.get(id)
      if (typeof k === 'string' && MODEL_KINDS.has(k)) {
        out.push(`Edge ${e.id}: its ${end} "${id}" is a ${k}, which has no ports and cannot be connected.`)
      }
    }
  }
  return out
}

/** #619 follow-up — the first problem of content that cannot be read, in a form
 *  a message can name to the user (the reasons stay model-layer English).
 *  `other` is anything without a node or element to name (an internal check,
 *  an edge or a position problem): a message then stays general. */
export type ContentProblem =
  | { kind: 'non-finite'; element?: ContentElement }
  | { kind: 'unreadable-model-node'; nodeId: string; nodeKind: string }
  | { kind: 'model-node-in-v1'; nodeId: string; nodeKind: string }
  | { kind: 'unknown-kind'; nodeId: string; nodeKind: string }
  | { kind: 'other' }

/** #619 follow-up — the problem an `InvalidRevisionContentError` carries */
export function contentProblemOf(e: InvalidRevisionContentError): ContentProblem {
  const c = e.contentCause
  switch (c.kind) {
    case 'non-finite':
      return c.element ? { kind: 'non-finite', element: c.element } : { kind: 'non-finite' }
    case 'unreadable-model-node':
    case 'model-node-in-v1':
      return { kind: c.kind, nodeId: c.nodeId, nodeKind: c.nodeKind }
    case 'unknown-kind':
      return { kind: 'unknown-kind', nodeId: e.node!.id, nodeKind: e.node!.kind }
    case 'invariant':
      return { kind: 'other' }
  }
}

export type ResultValidation = { ok: true } | { ok: false; reasons: string[]; problem: ContentProblem }

/**
 * Full-GraphDoc validation of a selective-apply result (Slice 2 review round 2).
 * Endpoint existence alone is not enough — a field combination can produce an
 * invalid doc, and `normalizeGraph` would then *silently repair* it. Any failure
 * blocks the apply with a concrete list of reasons; nothing is mutated.
 */
export function validateResultGraph(
  nodes: LoopNode[],
  edges: LoopEdge[],
  recommendedRunConfig?: RecommendedRunConfig,
): ResultValidation {
  const reasons: string[] = []
  // #619 follow-up — the first problem a message can name (the first unknown
  // kind, else the projection's cause); anything else is `other`
  let problem: ContentProblem | undefined
  const nodeIds = new Set(nodes.map((n) => n.id))

  // 1. node kind + shape (before the projection — an unknown kind would crash it)
  let kindsOk = true
  for (const n of nodes) {
    const kind = (n.data as { kind?: unknown } | undefined)?.kind
    if (typeof kind !== 'string' || !NODE_KINDS.has(kind)) {
      reasons.push(`Node ${n.id}: unknown kind "${String(kind)}".`)
      problem ??= { kind: 'unknown-kind', nodeId: n.id, nodeKind: String(kind) }
      kindsOk = false
    } else if (n.type !== kind) {
      reasons.push(`Node ${n.id}: type "${n.type}" ≠ data.kind "${kind}".`)
    }
    const p = n.position as { x?: unknown; y?: unknown } | undefined
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') reasons.push(`Node ${n.id}: missing numeric position.`)
  }

  // 2. non-finite / out-of-domain numbers anywhere in the projection (skip when
  //    a kind is already unknown — the projection would throw for that reason)
  if (kindsOk) {
    try {
      canonicalContent({ nodes, edges })
    } catch (e) {
      // #619 item 5 — the projection's own cause, not one sentence for all
      reasons.push(e instanceof InvalidRevisionContentError ? invalidContentReason(e) : 'A node or edge holds a non-finite number (NaN / Infinity).')
      if (e instanceof InvalidRevisionContentError) problem ??= contentProblemOf(e)
    }
  }

  // 3. edges — endpoints exist, kind, and handle compatibility, plus the shared
  //    "no port on a model node" rule (import / whole Apply / selective Apply
  //    all use `graphStructureIssues` for that part).
  const seenEdge = new Set<string>()
  for (const e of edges) {
    if (seenEdge.has(e.id)) reasons.push(`Edge ${e.id}: duplicate id.`)
    seenEdge.add(e.id)
    if (!nodeIds.has(e.source)) reasons.push(`Edge ${e.id}: source node ${e.source} does not exist.`)
    if (!nodeIds.has(e.target)) reasons.push(`Edge ${e.id}: target node ${e.target} does not exist.`)
    const ek = (e.data as { kind?: unknown } | undefined)?.kind
    const sState = typeof e.sourceHandle === 'string' && e.sourceHandle.startsWith('state')
    const tState = typeof e.targetHandle === 'string' && e.targetHandle.startsWith('state')
    if (ek === 'state') {
      if (!sState || !tState) reasons.push(`Edge ${e.id}: a state edge must use state handles on both ends.`)
    } else if (ek === 'resource') {
      if (sState || tState) reasons.push(`Edge ${e.id}: a resource edge must not use state handles.`)
    } else {
      reasons.push(`Edge ${e.id}: unknown kind "${String(ek)}".`)
    }
  }
  reasons.push(...graphStructureIssues(nodes, edges))

  // 4. recommendedRunConfig.tracked must reference real pools (revision content
  //    never carries rrc today, but guard it anyway)
  const tracked = recommendedRunConfig?.tracked
  if (Array.isArray(tracked)) {
    for (const id of tracked) if (typeof id === 'string' && !nodeIds.has(id)) reasons.push(`recommendedRunConfig.tracked: node ${id} does not exist.`)
  }

  // 5. normalize must not need to REPAIR anything (blank handles, missing data
  //    defaults, absent `type`) — a silent fix would mean the picked fields
  //    made an invalid doc.
  try {
    const norm = normalizeGraph({ nodes, edges })
    const keySorted = (x: unknown): unknown =>
      Array.isArray(x)
        ? x.map(keySorted)
        : x && typeof x === 'object'
          ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, keySorted((x as Record<string, unknown>)[k])]))
          : x
    const before = JSON.stringify(keySorted({ nodes, edges }))
    const after = JSON.stringify(keySorted(norm))
    if (before !== after) reasons.push('The result is not already normalized — importing it would silently change it.')
  } catch {
    reasons.push('The result cannot be normalized.')
  }

  return reasons.length ? { ok: false, reasons, problem: problem ?? { kind: 'other' } } : { ok: true }
}

// ── defensive `project` reader (§R10 steps 3/6) ──────────────────────────

export type ReadProjectOk = {
  ok: true
  project: ProjectPayload
  /** for a proposal: the base's canonical content, already validated */
  proposalBase?: ProposalBase
}
/** why a `project` payload was dropped. `digest-mismatch` is the ONLY reason
 *  the v0.10.0 legacy-recovery path (`readRevisionSideAndProject`) may retry
 *  under the v2 projection; every other reason is final. */
export type ReadProjectDropReason =
  | 'unreadable'
  | 'unsupported-version'
  | 'malformed-ids'
  | 'malformed-parent'
  | 'malformed-digest'
  | 'digest-mismatch'
  | 'newer-semantics' // SEMANTICS-R11.md §R11-6 — the digest fails AND the header declares a format newer than this reader's
  | 'bad-base'
export type ReadProjectDropped = { ok: false; warning: string; reason: ReadProjectDropReason }
export type ReadProjectResult = ReadProjectOk | ReadProjectDropped

function trimAuthor(a: unknown): ProjectAuthor | undefined {
  if (!a || typeof a !== 'object') return undefined
  const o = a as Record<string, unknown>
  const out: ProjectAuthor = {}
  if (typeof o.name === 'string') out.name = truncBytes(o.name, AUTHOR_NAME_MAX_BYTES)
  if (typeof o.note === 'string') out.note = truncBytes(o.note, AUTHOR_NOTE_MAX_BYTES)
  return out.name != null || out.note != null ? out : undefined
}

/**
 * §R8 — the ONE reader of a `project.meta` value, wherever it comes from: an
 * imported file (`readProject`) and, since #420, the autosaved header and every
 * header an export is built from (`projectStore`). Keeps only the known fields
 * with the right types — `title`, `createdAt`, `tool` as strings, `author`
 * through `trimAuthor` (name / note truncated to `AUTHOR_NAME_MAX_BYTES` /
 * `AUTHOR_NOTE_MAX_BYTES`) — and drops everything else, so a stored header that
 * was hand-edited or written by something else never reaches an exported file.
 * `undefined` when nothing valid is left.
 */
export function readProjectMeta(m: unknown): ProjectMeta | undefined {
  if (!m || typeof m !== 'object') return undefined
  const o = m as Record<string, unknown>
  const out: ProjectMeta = {}
  if (typeof o.title === 'string') out.title = o.title
  if (typeof o.createdAt === 'string') out.createdAt = o.createdAt
  if (typeof o.tool === 'string') out.tool = o.tool
  const author = trimAuthor(o.author)
  if (author) out.author = author
  return Object.keys(out).length ? out : undefined
}

/**
 * §R10 — validate a raw `project` value. Returns `{ ok: true, project }` only
 * for a strictly-valid `loop-revision/1` payload; otherwise `{ ok: false,
 * warning }` and the caller loads the graph / workspace alone. Never throws.
 */
/**
 * §R10 steps 3/6 — validate a raw `project` value against the strict format
 * rules and, when the loaded graph's canonical content is supplied, cross-check
 * the header's claimed `contentDigest` against the actual GraphDoc. Any failure
 * returns `{ ok: false, warning }`; the caller loads the graph / workspace
 * alone (R-INV-10). Never throws.
 *
 * @param loadedContent  `canonicalContent(the file's own nodes/edges/rrc)`. When
 *   given and `project.contentDigest` is present, a mismatch drops `project`.
 *
 * The **ordered** §R2-5 pipeline for the file's own graph
 * (normalise → defensive read → version predicate → version-appropriate
 * projection → v2 lift) is `readRevisionSide`. The import layer routes the raw
 * graph through it and passes the resulting `content` in as `loadedContent`
 * (`readRevisionSideAndProject`); `readProject` does the format checks and
 * THE digest check on that already-projected `loadedContent` — the one place a
 * stored `contentDigest` is verified (#642).
 */
export function readProject(raw: unknown, loadedContent?: CanonicalContent): ReadProjectResult {
  const drop = (reason: ReadProjectDropReason, w: string): ReadProjectDropped => ({ ok: false, warning: w, reason })
  if (!raw || typeof raw !== 'object') return drop('unreadable', "this file's project data is not readable")
  const o = raw as Record<string, unknown>

  if (o.schema !== PROJECT_SCHEMA || o.version !== PROJECT_VERSION) {
    return drop('unsupported-version', "this file's project data is not a supported version")
  }
  if (!isProjectId(o.projectId) || !isRevisionId(o.revisionId)) {
    return drop('malformed-ids', "this file's project data has malformed ids")
  }
  if (o.parentId !== null && !isRevisionId(o.parentId)) {
    return drop('malformed-parent', "this file's project data has a malformed parent id")
  }

  // integrity: the header's claimed digest must match the file's actual graph
  if (loadedContent && o.contentDigest !== undefined) {
    if (typeof o.contentDigest !== 'string' || !HEX64.test(o.contentDigest)) {
      return drop('malformed-digest', "this file's project content digest is malformed")
    }
    if (digestOfCanonical(loadedContent) !== o.contentDigest) {
      // SEMANTICS-R11.md §R11-6 — a header that declares a NEWER format than
      // this reader knows explains the failure: its digest covers a field this
      // projection does not have. Said as what it is, not as outside editing.
      // A newer-declared file whose digest DOES verify is accepted above like
      // any other — the declaration alone refuses nothing.
      if (declaredSemantics(o) > OWN_SEMANTICS_N) {
        return drop('newer-semantics', "this file's project data was written by a newer version of Loop Studio, so this version cannot verify its revision history (the diagram itself opens)")
      }
      return drop('digest-mismatch', "this file's project data does not match its graph (edited outside Loop Studio?)")
    }
  }

  const role: ProjectRole = o.role === 'proposal' ? 'proposal' : 'revision'

  const lineage = Array.isArray(o.lineage)
    ? o.lineage.filter((x): x is string => isRevisionId(x)).slice(0, LINEAGE_MAX)
    : undefined

  const project: ProjectPayload = {
    schema: PROJECT_SCHEMA,
    version: PROJECT_VERSION,
    projectId: o.projectId,
    revisionId: o.revisionId,
    parentId: (o.parentId as string | null) ?? null,
    role,
    ...(lineage ? { lineage } : {}),
    ...(readProjectMeta(o.meta) ? { meta: readProjectMeta(o.meta) } : {}),
    // §R10-6 — kept only in its exact form; anything else reads as absent
    ...(typeof o.semantics === 'string' && SEMANTICS_RE.test(o.semantics) ? { semantics: o.semantics } : {}),
  }

  if (isAppliedProposal(o.appliedProposal)) project.appliedProposal = o.appliedProposal

  if (role === 'proposal') {
    const base = readProposalBase(o.base)
    if (!base) return drop('bad-base', "this proposal's base snapshot is missing or inconsistent")
    project.base = base
    return { ok: true, project, proposalBase: base }
  }
  return { ok: true, project }
}

function isAppliedProposal(x: unknown): x is AppliedProposal {
  if (!x || typeof x !== 'object') return false
  const o = x as Record<string, unknown>
  return isRevisionId(o.proposalId) && isRevisionId(o.baseId) && typeof o.baseDigest === 'string'
}


function readProposalBase(x: unknown): ProposalBase | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  if (!isRevisionId(o.revisionId)) return null
  if (typeof o.contentDigest !== 'string' || !HEX64.test(o.contentDigest)) return null
  const content = readCanonicalContent(o.content)
  if (!content) return null
  // §R6 / R-INV-6 — the stored digest MUST match the stored snapshot
  if (digestOfCanonical(content) !== o.contentDigest) return null
  return { revisionId: o.revisionId, contentDigest: o.contentDigest, content }
}

/** shallow structural check that a value is a `CanonicalContent` (id-sorted
 *  arrays of the right shape). Does not re-project — the file supplies the
 *  canonical form directly. */
function readCanonicalContent(x: unknown): CanonicalContent | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  if (!Array.isArray(o.nodes) || !Array.isArray(o.edges)) return null
  const nodes: CanonicalNode[] = []
  for (const n of o.nodes) {
    if (!n || typeof n !== 'object') return null
    const nn = n as Record<string, unknown>
    const pos = nn.position as Record<string, unknown> | undefined
    if (typeof nn.id !== 'string') return null
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null
    if (!nn.data || typeof nn.data !== 'object') return null
    // loop-revision/2 (§R2-1.1 / §R2-5.1) — a base-snapshot `parameter` /
    // `register` whose shape cannot be seated makes the whole `project` payload
    // malformed (⇒ the caller drops it, the graph still loads).
    const dk = (nn.data as { kind?: unknown }).kind
    if (dk === 'parameter' && !readParameterData(nn.data).ok) return null
    if (dk === 'register' && !readRegisterData(nn.data).ok) return null
    nodes.push({ id: nn.id, position: { x: pos.x as number, y: pos.y as number }, data: nn.data as Record<string, unknown> })
  }
  const edges: CanonicalEdge[] = []
  for (const e of o.edges) {
    if (!e || typeof e !== 'object') return null
    const ee = e as Record<string, unknown>
    if (typeof ee.id !== 'string' || typeof ee.source !== 'string' || typeof ee.target !== 'string') return null
    if (!ee.data || typeof ee.data !== 'object') return null
    edges.push({
      id: ee.id,
      source: ee.source,
      target: ee.target,
      sourceHandle: (ee.sourceHandle as string | null) ?? null,
      targetHandle: (ee.targetHandle as string | null) ?? null,
      data: ee.data as Record<string, unknown>,
    })
  }
  // must already be id-sorted (§R4.2)
  if (!isSortedById(nodes) || !isSortedById(edges)) return null
  const out: CanonicalContent = { nodes, edges }
  if (o.recommendedRunConfig && typeof o.recommendedRunConfig === 'object') {
    out.recommendedRunConfig = o.recommendedRunConfig as Record<string, unknown>
  }
  // loop-revision/5 (SEMANTICS-R5.md §R5-2.1) — a stored base snapshot from a v5
  // document carries the trailing `frames` array in its canonical form (after
  // `recommendedRunConfig`, before `modelSemantics`). Keep it VERBATIM — like
  // `recommendedRunConfig`, the file supplies the canonical bytes and the
  // `digestOfCanonical(content) === contentDigest` check below rejects a
  // tampered one.
  if (Array.isArray(o.frames) && o.frames.length > 0) {
    out.frames = o.frames as NonNullable<CanonicalContent['frames']>
  }
  // `SEMANTICS-R8.md` §R8-2.1 — a stored base snapshot from an R8 document
  // carries the trailing `dataImports` array (after `frames`), same verbatim
  // posture as `frames` above.
  if (Array.isArray(o.dataImports) && o.dataImports.length > 0) {
    out.dataImports = o.dataImports as NonNullable<CanonicalContent['dataImports']>
  }
  // loop-model/3 (SEMANTICS-M3.md §M3-6) — a stored base snapshot from a v3
  // document carries the trailing `kinds` array (after `dataImports`), same
  // verbatim posture.
  if (Array.isArray(o.kinds) && o.kinds.length > 0) {
    out.kinds = o.kinds as NonNullable<CanonicalContent['kinds']>
  }
  // loop-model/4 (SEMANTICS-M4.md §M4-6) — a stored base snapshot from a v4
  // document carries the trailing `time` key (after `kinds`), verbatim.
  if (o.time && typeof o.time === 'object' && !Array.isArray(o.time)) {
    out.time = o.time as NonNullable<CanonicalContent['time']>
  }
  // loop-model/5 — and a v5 one carries the trailing `timetables`, verbatim.
  if (Array.isArray(o.timetables) && o.timetables.length > 0) {
    out.timetables = o.timetables as NonNullable<CanonicalContent['timetables']>
  }
  // loop-revision/13 — and a base snapshot with phases carries the trailing
  // `phases` (after `timetables`), verbatim.
  if (Array.isArray(o.phases) && o.phases.length > 0) {
    out.phases = o.phases as NonNullable<CanonicalContent['phases']>
  }
  // loop-model/2 (SEMANTICS-M2.md §M2-8) — a stored base snapshot from a v2
  // document carries the trailing discriminator; keep it verbatim (after rrc,
  // the same key order `canonicalContent` emits) so the stored digest verifies.
  if (isModelSemanticsLabel(o.modelSemantics)) out.modelSemantics = o.modelSemantics
  return out
}

const isSortedById = (xs: { id: string }[]): boolean =>
  xs.every((x, i) => i === 0 || xs[i - 1].id <= x.id)

// ── author name / note byte truncation (§R8 / R11) ───────────────────────

/** truncate `s` to at most `max` UTF-8 bytes, at a code-point boundary. */
export function truncBytes(s: string, max: number): string {
  if (utf8ByteLength(s) <= max) return s
  let out = ''
  let bytes = 0
  for (const ch of s) {
    const b = utf8ByteLength(ch)
    if (bytes + b > max) break
    out += ch
    bytes += b
  }
  return out
}

// ── pure export planners (§R2.1 / §R6) ──────────────────────────────────

export type GraphDocInput = {
  /** the envelope schema — `loop-studio/graph` (v1) or `loop-studio/graph/2`
   *  (loop-model/2). Written by `buildFile` from the doc's `modelVersion`. */
  schema: 'loop-studio/graph' | 'loop-studio/graph/2'
  version: 1
  nodes: LoopNode[]
  edges: LoopEdge[]
  recommendedRunConfig?: RecommendedRunConfig
  /** LGR Slice 5 (`SEMANTICS-R5.md` §R5-2) — the doc's saved MANUAL frames.
   *  Absent / empty ⇒ no `frames` key in the file and no contribution to the
   *  content digest (R5-INV-2 conservative extension). */
  frames?: readonly SavedFrame[]
  /** `SEMANTICS-R8.md` §R8-2 — the doc's saved data-import source records.
   *  Absent / empty ⇒ no `dataImports` key and no digest contribution
   *  (R8-INV-2 conservative extension). */
  dataImports?: readonly ImportSourceTable[]
  /** loop-model/3 (SEMANTICS-M3.md §M3-6) — the doc's kinds table. Absent /
   *  empty ⇒ no `kinds` key and no digest contribution. */
  kinds?: readonly ResourceKindDecl[]
  /** loop-model/4 (SEMANTICS-M4.md §M4-3) — the doc's step length. Absent ⇒
   *  no `time` key and no digest contribution. */
  time?: DocTime
  /** loop-model/5 (§M5-7) — the doc's timetables. Absent / empty ⇒ no key. */
  timetables?: readonly Timetable[]
  /** SEMANTICS-R13.md §R13-2 — the doc's phases. Absent / empty ⇒ no `phases`
   *  key in the file and no contribution to the content digest (R13-INV-1). */
  phases?: readonly DocPhase[]
  workspace?: unknown
}

export type RevisionExportPlan = {
  ok: true
  /** the exact file text to download */
  text: string
  bytes: number
  /** the header the session baseline commits to AFTER a successful download
   *  dispatch (§R2.1 / Slice 1B); its `revisionId` is the current one when the
   *  content is unchanged, or a freshly-minted one when `dirty`. */
  pendingHeader: {
    projectId: string
    revisionId: string
    parentId: string | null
    role: 'revision'
    lineage: string[]
    meta: ProjectMeta
    /** #832 — the Apply provenance of the revision written, when the export
     *  writes that same revision (an unchanged one); never on a new revision */
    appliedProposal?: AppliedProposal
    /** digest of the content that was actually written (§R2.1 clarification —
     *  if the live graph changed after this was computed, the caller records
     *  THIS as the baseline and re-marks the document dirty). */
    baselineDigest: string
  }
}
export type ExportTooLarge = { ok: false; reason: 'too-large'; bytes: number; cap: number }
export type RevisionExportResult = RevisionExportPlan | ExportTooLarge

/**
 * §R2.1 — build (but do not write, do not commit) a `Project revision` file.
 * Pure: given the graph, the current project header, the `dirty` flag, the
 * author meta, and (for the dirty path) an `idFactory`, it returns the file
 * text + the header the baseline will commit to on a successful dispatch.
 * `mintId` is injected so tests can drive the id and its failure mode.
 */
export function planRevisionExport(input: {
  doc: Omit<GraphDocInput, 'schema' | 'version'>
  /** loop-model/2 (SEMANTICS-M2.md §M2-8) — the doc's model-semantics version. */
  modelVersion?: CanonModelVersion
  project: { projectId: string; revisionId: string; parentId: string | null; lineage: string[]; appliedProposal?: AppliedProposal }
  dirty: boolean
  meta: ProjectMeta
  /** #874 — the session's reference run settings (`composeRunSettings`),
   *  written as the file's `runSettings`, outside every digest */
  runSettings?: RecommendedRunConfig
  /** wall-clock for a newly-minted revision's `meta.createdAt`; the old
   *  `createdAt` is kept verbatim on the not-dirty path */
  now: string
  mint?: (p: 'rev') => string
  /** cap override — dev/E2E only, mirrors `loop-workspace/1`'s
   *  `window.__workspaceMaxBytes`; defaults to `REVISION_FILE_MAX_BYTES` */
  maxBytes?: number
}): RevisionExportResult {
  const cap = input.maxBytes ?? REVISION_FILE_MAX_BYTES
  const canon = canonicalContent(input.doc, { modelVersion: input.modelVersion })
  const baselineDigest = digestOfCanonical(canon)
  const mkId = input.mint ?? ((p: 'rev') => mintId(p))

  let revisionId = input.project.revisionId
  let parentId = input.project.parentId
  let lineage = input.project.lineage
  let meta = input.meta

  if (input.dirty) {
    revisionId = mkId('rev') // may throw SecureRandomUnavailableError — the caller aborts
    parentId = input.project.revisionId
    lineage = extendLineage(input.project.revisionId, input.project.lineage) // #873
    meta = { ...input.meta, createdAt: input.now }
  }
  // #832 — §R1 "present IFF this revision was produced by Apply": an unchanged
  // export writes the Apply revision itself, so its provenance goes with it; an
  // edited one is a new revision made by an export, which carries none
  const appliedProposal = input.dirty ? undefined : input.project.appliedProposal

  const project: ProjectPayload = {
    schema: PROJECT_SCHEMA,
    version: PROJECT_VERSION,
    projectId: input.project.projectId,
    revisionId,
    parentId,
    role: 'revision',
    ...(appliedProposal ? { appliedProposal: { proposalId: appliedProposal.proposalId, baseId: appliedProposal.baseId, baseDigest: appliedProposal.baseDigest } } : {}),
    contentDigest: baselineDigest, // §R10 integrity — the file's own content
    lineage,
    meta,
    semantics: REVISION_SEMANTICS, // SEMANTICS-R10.md §R10-6
  }
  const file = buildFile(input.doc, project, input.modelVersion, input.runSettings)
  const text = JSON.stringify(file, null, 2)
  const bytes = utf8ByteLength(text)
  if (bytes > cap) {
    return { ok: false, reason: 'too-large', bytes, cap }
  }
  return {
    ok: true,
    text,
    bytes,
    pendingHeader: {
      projectId: input.project.projectId,
      revisionId,
      parentId,
      role: 'revision',
      lineage,
      meta,
      ...(project.appliedProposal ? { appliedProposal: project.appliedProposal } : {}),
      baselineDigest,
    },
  }
}

export type ProposalExportPlan = {
  ok: true
  text: string
  bytes: number
  proposalRevisionId: string
}
export type ExportDirtyOrigin = { ok: false; reason: 'dirty-origin' }
export type ProposalExportResult = ProposalExportPlan | ExportTooLarge | ExportDirtyOrigin

/**
 * §R6 — build a `Make a proposal` file from a **non-dirty** origin revision: the
 * proposed graph at top level plus a complete `base.content` snapshot (the
 * canonical projection of that same, current revision content) and its digest.
 *
 * **`dirty === true` ⇒ `{ ok: false, reason: 'dirty-origin' }`** with nothing
 * minted and no file built: the open document differs from `project.revisionId`,
 * so that id cannot honestly be `base.revisionId`. The caller must first
 * `Export → Project revision` to pin the current content as a new revision,
 * then retry. (An implicit revision here would collide with the two-phase
 * commit transaction of §R2.1 — Slice 1B.)
 *
 * The origin session is untouched — this function only reads.
 */
export function planProposalExport(input: {
  /** the proposed content (top-level graph of the file) */
  doc: Omit<GraphDocInput, 'schema' | 'version'>
  /** loop-model/2 (SEMANTICS-M2.md §M2-8) — the doc's model-semantics version. */
  modelVersion?: CanonModelVersion
  project: { projectId: string; revisionId: string; lineage: string[] }
  /** origin dirtiness — only checked when `pinnedBase` is absent (a first
   *  `Make a proposal` from an open revision) */
  dirty: boolean
  /**
   * The **pinned** base to write verbatim. Supplied when re-exporting a
   * proposal that has since been edited: the base MUST stay the revision the
   * proposal was first authored against (§R6), not the current proposed
   * content. When absent, the base is `canonicalContent(doc)` and `dirty` is
   * enforced.
   */
  pinnedBase?: { revisionId: string; content: CanonicalContent }
  meta: ProjectMeta
  /** #874 — the session's reference run settings, written as `runSettings`,
   *  outside every digest (never in `base.content`) */
  runSettings?: RecommendedRunConfig
  now: string
  mint?: (p: 'rev') => string
  maxBytes?: number
}): ProposalExportResult {
  const cap = input.maxBytes ?? REVISION_FILE_MAX_BYTES
  const mkId = input.mint ?? ((p: 'rev') => mintId(p))
  const proposedDigest = digestOfCanonical(canonicalContent(input.doc, { modelVersion: input.modelVersion }))

  // resolve the base BEFORE minting — a dirty-origin refusal mints no id (R14.5)
  let base: ProposalBase
  if (input.pinnedBase) {
    base = {
      revisionId: input.pinnedBase.revisionId,
      contentDigest: digestOfCanonical(input.pinnedBase.content),
      content: input.pinnedBase.content,
    }
  } else {
    if (input.dirty) return { ok: false, reason: 'dirty-origin' }
    // proposed === base on first creation — projected at the SAME
    // model-semantics version as `proposedDigest` above (§M2-8), so a v2
    // origin's base digest is the v2 digest the live target will compare
    // itself against for the `exact` verdict (§R7A.2).
    const c = canonicalContent(input.doc, { modelVersion: input.modelVersion })
    base = { revisionId: input.project.revisionId, contentDigest: digestOfCanonical(c), content: c }
  }

  const proposalRevisionId = mkId('rev')

  const project: ProjectPayload = {
    schema: PROJECT_SCHEMA,
    version: PROJECT_VERSION,
    projectId: input.project.projectId,
    revisionId: proposalRevisionId,
    parentId: base.revisionId,
    role: 'proposal',
    contentDigest: proposedDigest, // the file's own (proposed) content
    base,
    // #873 — re-exporting an opened proposal: its lineage already starts with
    // the pinned base, which goes in front once, not twice
    lineage: extendLineage(base.revisionId, input.project.lineage),
    meta: { ...input.meta, createdAt: input.now },
    semantics: REVISION_SEMANTICS, // SEMANTICS-R10.md §R10-6
  }
  const file = buildFile(input.doc, project, input.modelVersion, input.runSettings)
  const text = JSON.stringify(file, null, 2)
  const bytes = utf8ByteLength(text)
  if (bytes > cap) {
    return { ok: false, reason: 'too-large', bytes, cap }
  }
  return { ok: true, text, bytes, proposalRevisionId }
}

/** The revision / proposal file envelope. `modelVersion` decides the envelope
 *  `schema` (§M2-1): a v2 document is written as `loop-studio/graph/2`, so a
 *  reader derives the same model-semantics version the digest was projected
 *  at. v0.10.0 wrote every file with the v1 string regardless — see
 *  `readRevisionSideAndProject` for how those files are read back. */
function buildFile(
  doc: Omit<GraphDocInput, 'schema' | 'version'>,
  project: ProjectPayload,
  modelVersion: CanonModelVersion | undefined,
  runSettings?: RecommendedRunConfig,
): Record<string, unknown> {
  const file: Record<string, unknown> = {
    schema: schemaForModelVersion(modelVersion),
    version: 1,
    // #827 — the document's own fields in the document's key order, as a Graph
    // JSON holds them (`serialize()`): the store's objects also carry what the
    // canvas wrote onto them (`selected`, `dragging`, `measured`) and come in
    // whatever key order they were made with, and written as given they made
    // one unchanged revision differ in bytes from one export to the next
    nodes: doc.nodes.map(toDocNode),
    edges: doc.edges.map(toDocEdge),
  }
  if (doc.recommendedRunConfig && typeof doc.recommendedRunConfig === 'object') {
    file.recommendedRunConfig = doc.recommendedRunConfig
  }
  // §R5-2.1 — `frames` after `recommendedRunConfig`, only when non-empty, so a
  // frame-free revision / proposal file is byte-identical to a pre-Slice-5 one.
  if (Array.isArray(doc.frames) && doc.frames.length > 0) file.frames = doc.frames
  // §R8-2.1 — `dataImports` after `frames`, only when non-empty, same posture.
  if (Array.isArray(doc.dataImports) && doc.dataImports.length > 0) file.dataImports = doc.dataImports
  // §M3-1 — `kinds` after `dataImports`, only when non-empty, in its read form.
  if (Array.isArray(doc.kinds) && doc.kinds.length > 0) file.kinds = canonicalKinds(doc.kinds)
  // §M4-3 — `time` after `kinds`, only when declared, in its read form.
  const time = canonicalDocTime(doc.time)
  if (time !== undefined) file.time = time
  // §M5-1 — `timetables` after `time`, only when non-empty.
  if (Array.isArray(doc.timetables) && doc.timetables.length > 0) file.timetables = doc.timetables.map(canonicalTimetable)
  // §R13-2 — `phases` after `timetables`, only when non-empty, in its read form.
  if (Array.isArray(doc.phases) && doc.phases.length > 0) file.phases = doc.phases.map(canonicalPhase)
  if (doc.workspace && typeof doc.workspace === 'object') file.workspace = doc.workspace
  // #874 (§R1 "Run settings") — reference information, just before `project`.
  // Added to the file object only: no digest above reads it.
  if (runSettings && typeof runSettings === 'object') file.runSettings = runSettings
  file.project = project
  return file
}

// re-export the shared byte helper for callers that measure elsewhere
export { utf8ByteLength }
