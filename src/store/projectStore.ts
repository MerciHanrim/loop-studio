import { create } from 'zustand'
import { applyDiagnostics, chosenResultDoc, splitEngineChanges, type UnitMisread } from '../model/applyDiagnostics'
import { markUnchecked } from '../model/phases'
import {
  AUTHOR_NAME_KEY,
  AUTHOR_NAME_MAX_BYTES,
  AUTHOR_NOTE_MAX_BYTES,
  HEX64,
  extendLineage,
  buildSelectiveApply,
  canonicalContent,
  canonicalJson,
  canonicalJsonWithTables,
  computeThreeWay,
  countThreeWayConflicts,
  dataImportTableJson,
  digestOfCanonical,
  digestOfCanonicalJson,
  InvalidRevisionContentError,
  readProjectMeta,
  validateResultGraph,
  isProjectId,
  isRevisionId,
  mintId,
  phaseTimingSplit,
  planProposalExport,
  planRevisionExport,
  recordKeepsLabels,
  truncBytes,
  type AppliedProposal,
  type CanonicalContent,
  type DataImportTableJson,
  type HunkSelection,
  type ProjectMeta,
  type ProjectPayload,
  type ProjectRole,
  type ProposalBase,
  type ProposalExportResult,
  type RevisionExportPlan,
} from '../model/revision'
import type { LoopEdge, LoopNode } from '../model/types'
import type { DocPhase, DocTime, ImportSourceTable, ModelSemanticsVersion, ResourceKindDecl, SavedFrame, Timetable } from '../model/serialize'
import { bootProjectHeader, isEditBlocked, liveDocument, rebaseHistoryOnProjectHeader, setAutosaveProjectHeader, setDocumentBoundarySink, setHistorySidecar, useGraphStore } from './graphStore'
import { useDataImportStore } from './dataImportStore'
import { useFrameStore } from './frameStore'
import { runSettingsForExport } from './mcStore'
import type { ReviewTarget } from './reviewTarget'
import { storagePort } from '../storage/storagePort'

// SEMANTICS-R.md §R2 / §R3 / §R6 / §R10 — the OPEN revision, the `dirty` flag,
// and the two-phase Export transaction. Slice 1B (+ review round 2). NO UI.
//
// Consistency rules locked in review round 2:
//  • The Export / Proposal DECISION uses a digest computed *at that instant*,
//    never the debounced display `dirty`.
//  • A pending export plan is single-use: `planId` + identity binding; a stale
//    or double `commitRevisionExport` is a no-op.
//  • The project header autosaves *inside the graph record* (graphStore), so a
//    header can never attach to a graph from another moment.

const TOOL = `loop-studio/${__APP_VERSION__}`

export type OpenProject = {
  projectId: string
  revisionId: string
  parentId: string | null
  role: ProjectRole
  lineage: string[]
  meta: ProjectMeta
  /** digest of the content this revision represents (the last committed /
   *  opened content). `dirty` compares the live graph against this. */
  baselineDigest: string
  /** set on a revision produced by Apply (§R7.1) — provenance only */
  appliedProposal?: AppliedProposal
  /** set only while `role === 'proposal'` — the pinned base the proposal was
   *  first authored against; re-export keeps THIS, not the edited content (§R6) */
  pinnedBase?: { revisionId: string; content: CanonicalContent }
}

export type ApplyClassification = 'exact' | 'divergent' | 'unknown'
/** #420 — the node an `invalid-target` refusal names */
export type InvalidTargetNode = { id: string; label: string; kind: string }
/** #420 — Review / Apply onto an open document that cannot be projected */
export type InvalidTargetRefusal = { ok: false; reason: 'invalid-target'; node?: InvalidTargetNode }

export type ApplyFailReason =
  | 'wrong-project'
  | 'no-target'
  | 'target-is-proposal'
  /** the proposal's model-semantics version differs from the open document's
   *  (v1 ↔ v2). A cross-version merge is undefined by SEMANTICS-M2, so it is
   *  refused before anything changes — never auto-promoted or auto-downgraded. */
  | 'version-mismatch'
  | 'needs-confirmation'
  | 'payload-invalid'
  | 'target-moved'
  | 'invalid-selection'
  | 'no-effective-change'
  /** #334 — the Canvas edit lock is on; the Review UI disables Apply first */
  | 'locked'
  /** #420 — the OPEN document cannot be projected (`InvalidRevisionContentError`,
   *  e.g. a node of an unknown kind), so it cannot be compared with the
   *  proposal. Refused before any classification or change; `node` names the
   *  cause when one node is it. */
  | 'invalid-target'
export type ApplyResult =
  | { ok: true; classification: ApplyClassification; newRevisionId: string; partial?: boolean }
  | {
      ok: false
      reason: ApplyFailReason
      /** the class computed at THIS call (for the confirmation copy) */
      classification?: ApplyClassification
      /** the target digest at THIS call — the caller passes it back as
       *  `expectTargetDigest` so the confirmed apply runs on the same snapshot */
      targetDigest?: string
      /** `invalid-selection` — one short line (dependency / endpoint) */
      detail?: string
      /** `invalid-selection` (#855) — Parameters taken without the imported
       *  tables they depend on, and those tables (for the dialog's own words) */
      needsTables?: { hunks: string[]; tables: { id: string; label: string }[] }
      /** `invalid-selection` (#871) — lines taken without a node one of their
       *  ends needs, and those nodes */
      needsNodes?: { edge: string; nodes: string[] }[]
      /** `invalid-selection` (#857) — connections whose kind change is taken
       *  apart, and the fields that do not match the result's kind */
      kindSplits?: { edge: string; fields: string[] }[]
      /** `invalid-selection` from full-graph validation — the concrete reasons */
      reasons?: string[]
      /** `invalid-selection` (#558) — the values whose unit the result would
       *  read another way than the side they came from */
      unitMisreads?: UnitMisread[]
      /** `invalid-target` — the node of the open document that cannot be projected */
      node?: InvalidTargetNode
    }

/** Everything `commitRevisionExport` needs to verify a plan is still current
 *  and to land the right baseline. Returned by `planRevision`. */
export type PendingRevisionPlan = {
  planId: number
  projectId: string
  /** the revision this plan was derived from (`null` when it PROMOTES) */
  baseRevisionId: string | null
  /** `open.baselineDigest` at plan time (`null` when it promotes) */
  baseBaselineDigest: string | null
  /** digest of the content that was written into the file */
  exportedSnapshotDigest: string
  /** the header to adopt on commit */
  pendingHeader: RevisionExportPlan['pendingHeader']
  bytes: number
}

export type PlanRevisionResult =
  | { ok: true; text: string; bytes: number; plan: PendingRevisionPlan }
  | { ok: false; reason: 'too-large'; bytes: number; cap: number }

export type PlanProposalResult = ProposalExportResult | { ok: false; reason: 'no-project' }

type ProjectState = {
  open: OpenProject | null
  dirty: boolean
  /** the currently-committable plan id, or `null` — a plan is invalidated by a
   *  newer plan, an Import/Open, or `clear()` */
  activePlanId: number | null

  refreshDirty: () => void
  planRevision: (opts?: PlanOpts) => PlanRevisionResult
  commitRevisionExport: (plan: PendingRevisionPlan) => 'committed' | 'stale' | 'no-op'
  planProposal: (opts?: PlanOpts) => PlanProposalResult
  openRevisionFromFile: (project: ProjectPayload, graphDigest: string) => void
  /** §R10.5 — adopt a proposal file's proposed content as the open document,
   *  pinning its base for re-export. Used by "Open as a document". Atomic: one
   *  `loadDoc` on the proposed graph, then the `proposal` header. */
  openProposalAsDocument: (
    project: ProjectPayload,
    base: ProposalBase,
    proposed: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion?: ModelSemanticsVersion; frames?: readonly SavedFrame[]; dataImports?: readonly ImportSourceTable[]; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[]; phases?: readonly DocPhase[] },
    /** #874 — the lock from the proposal's `runSettings`, set inside the swap
     *  (absent ⇒ unlocked, as before) */
    opts?: { canvasLocked?: boolean },
  ) => void
  /** §R7A.2 — classify a proposal against the open revision without applying
   *  (for the Review UI). Same gates as `applyProposal`. */
  classifyProposal: (input: {
    project: ProjectPayload
    base: ProposalBase
    proposed: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion?: ModelSemanticsVersion; frames?: readonly SavedFrame[]; dataImports?: readonly ImportSourceTable[]; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[]; phases?: readonly DocPhase[] }
  }) =>
    | { ok: true; classification: ApplyClassification }
    | { ok: false; reason: 'wrong-project' | 'no-target' | 'target-is-proposal' | 'version-mismatch' }
    | InvalidTargetRefusal
  /**
   * §R7 — Apply. Re-gates, re-validates the proposal payload against its own
   * digests. **Whole-proposal** (`opts.selection` absent): RE-CLASSIFIES against
   * the live target; non-`exact` needs `opts.confirmed`; a confirmed apply also
   * passes `opts.expectTargetDigest` so a target that moved since the confirm is
   * refused (`target-moved`). **Per-hunk** (`opts.selection` present, §R7.2):
   * the hunk selection IS the consent — no classification / confirmation gate;
   * `buildSelectiveApply` produces `target + accepted hunks` and an
   * `invalid-selection` (e.g. an accepted edge whose endpoint is absent) is
   * refused before anything changes. Either way: one `loadDoc` (one undo entry,
   * one `simulationRev` bump, paused/step 0), a NEW revision (fresh id,
   * `parentId` = pre-apply, `appliedProposal` recorded), and a single Undo
   * restores the pre-apply GraphDoc AND header (graphStore history sidecar).
   */
  applyProposal: (
    input: {
      project: ProjectPayload
      base: ProposalBase
      proposed: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion?: ModelSemanticsVersion; frames?: readonly SavedFrame[]; dataImports?: readonly ImportSourceTable[]; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[]; phases?: readonly DocPhase[] }
    },
    opts?: {
      now?: string
      mint?: (p: 'rev') => string
      confirmed?: boolean
      expectTargetDigest?: string
      /** §R7.2 per-hunk selective apply — when present, whole-graph
       *  classification / confirmation is skipped (the selection is consent) */
      selection?: HunkSelection
    },
  ) => ApplyResult
  /** a one-time reboot notice code (currently only: a proposal session that
   *  could not be restored, §R8 reboot rule), or `null`. The UI (`BootNotice`)
   *  maps the code to localized text (`bootNotice.<code>`). */
  bootNotice: 'proposalReboot' | null
  dismissBootNotice: () => void
  clear: () => void
  /** test/boot seam — swap the open header without touching storage */
  _setOpen: (open: OpenProject | null) => void
}

type PlanOpts = { now?: string; mint?: (p: 'proj' | 'rev') => string; maxBytes?: number }

// ── author, header (de)serialisation ───────────────────────────────────────

function readAuthor(): ProjectMeta['author'] {
  try {
    const raw = storagePort.getItem(AUTHOR_NAME_KEY)
    if (!raw) return undefined
    const v = JSON.parse(raw) as { name?: unknown; note?: unknown }
    const name = typeof v.name === 'string' ? truncBytes(v.name, AUTHOR_NAME_MAX_BYTES) : undefined
    const note = typeof v.note === 'string' ? truncBytes(v.note, AUTHOR_NOTE_MAX_BYTES) : undefined
    return name || note ? { ...(name ? { name } : {}), ...(note ? { note } : {}) } : undefined
  } catch {
    return undefined
  }
}

function headerPayload(open: OpenProject) {
  return {
    schema: 'loop-revision/1',
    version: 1,
    projectId: open.projectId,
    revisionId: open.revisionId,
    parentId: open.parentId,
    role: open.role,
    contentDigest: open.baselineDigest,
    lineage: open.lineage,
    meta: open.meta,
    ...(open.appliedProposal ? { appliedProposal: open.appliedProposal } : {}),
  }
}

function isAppliedProposalHeader(x: unknown): x is AppliedProposal {
  if (!x || typeof x !== 'object') return false
  const o = x as Record<string, unknown>
  return isRevisionId(o.proposalId) && isRevisionId(o.baseId) && typeof o.baseDigest === 'string'
}

/** validate a raw autosave `project` header (no graph cross-check here — the
 *  header travels in the SAME record as the graph, so on boot `dirty` is simply
 *  recomputed against that graph). Bad shape ⇒ null. */
function parseHeader(raw: unknown): OpenProject | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (o.schema !== 'loop-revision/1' || o.version !== 1) return null
  if (!isProjectId(o.projectId) || !isRevisionId(o.revisionId)) return null
  if (o.parentId !== null && !isRevisionId(o.parentId)) return null
  if (typeof o.contentDigest !== 'string' || !HEX64.test(o.contentDigest)) return null
  // §R8 reboot rule — a proposal session's pinned base (`pinnedBase.content`) is
  // never autosaved, so its provenance cannot be honestly restored. Drop the
  // whole header; the caller keeps the graph as a plain document and notifies.
  if (o.role === 'proposal') return null
  return {
    projectId: o.projectId,
    revisionId: o.revisionId,
    parentId: (o.parentId as string | null) ?? null,
    role: 'revision',
    lineage: Array.isArray(o.lineage) ? o.lineage.filter((x): x is string => isRevisionId(x)) : [],
    // #420 — the same reader as an imported file: only the known fields, typed,
    // author name / note truncated; an object check alone let any stored value
    // through into every later exported header
    meta: readProjectMeta(o.meta) ?? {},
    baselineDigest: o.contentDigest,
    ...(isAppliedProposalHeader(o.appliedProposal) ? { appliedProposal: o.appliedProposal } : {}),
  }
}

/** the live graph's canonical content — the whole live document (#628
 *  `liveDocument`): the on-screen saved `frames` (SEMANTICS-R5.md §R5-6: a frame
 *  edit is full revision content, it flips `dirty` and moves this digest exactly
 *  like a `label` rename), the data-import records (§R8-6), the kinds table, the
 *  step length, the timetables and the phases. Computed fresh every call (§R2,
 *  no reliance on the debounced flag). */
function liveContent() {
  const d = liveDocument()
  return canonicalContent(d, { modelVersion: d.modelVersion })
}
/** the live graph's canonical digest — see {@link liveContent}. Kept identical
 *  to `revisionIO.currentTargetDigest()`, the value Apply checks it against.
 *  Always computed in full (the Export and Apply decisions use this); it also
 *  records what it was computed from, for {@link displayDigest}. */
function liveDigest(): string {
  const d = liveDocument()
  const content = canonicalContent(d, { modelVersion: d.modelVersion })
  const digest = digestOfCanonical(content)
  lastDigest = { rest: canonicalJson(withoutTables(content)), dataImports: d.dataImports, digest }
  tableJsonCache = keptFor(d.dataImports, tableJsonCache)
  return digest
}

/**
 * #794 — the last full digest, with what it was computed from: the canonical
 * JSON of everything but the data-import tables, and the tables' own array.
 * `canonicalContent` builds its `dataImports` part from `doc.dataImports` alone
 * and no other part from it, so equal JSON of the rest and the same tables give
 * the same content, hence the same digest. The tables are compared by identity:
 * they are shared and never written in place (#634; `dataImportShared.test.ts`
 * runs every writer, Undo and Redo over deep-frozen tables), and any change
 * replaces the array.
 */
let lastDigest: { rest: string; dataImports: readonly ImportSourceTable[] | undefined; digest: string } | null = null

function withoutTables(c: CanonicalContent): CanonicalContent {
  const rest = { ...c }
  delete rest.dataImports
  return rest
}

/**
 * #794 — each data-import table entry's canonical text, kept per entry OBJECT
 * for the display digest only. An entry's text depends on that entry alone
 * (`dataImportTableJson`), and an entry is never written in place (#634, as
 * above), so an entry seen before gives the same text; a new or replaced table
 * is a new object and is read afresh. The texts are frozen strings and never
 * leave this module: {@link displayDigest} hands out only the whole digest.
 * Only the entries of the tables array last digested are kept, so the memory is
 * one text per current table: a table the undo history still holds is not
 * (a WeakMap would keep one text per renamed or refreshed table for as long as
 * the history holds it), and Undo / Redo across a table change reads that table
 * again. Emptied when no project is open.
 */
let tableJsonCache = new Map<object, DataImportTableJson | null>()

/** the entries of `tables` that `cache` holds, and nothing else */
function keptFor(tables: readonly unknown[] | undefined, cache: Map<object, DataImportTableJson | null>) {
  const next = new Map<object, DataImportTableJson | null>()
  if (cache.size === 0 || !Array.isArray(tables)) return next
  for (const entry of tables) {
    if (typeof entry !== 'object' || entry === null) continue
    const v = cache.get(entry)
    if (v !== undefined) next.set(entry, v)
  }
  return next
}

/** reads an entry's text from `kept`, or afresh, and records it in `next` */
function tableJsonInto(kept: Map<object, DataImportTableJson | null>, next: Map<object, DataImportTableJson | null>) {
  return (entry: unknown): DataImportTableJson | null => {
    if (typeof entry !== 'object' || entry === null) return dataImportTableJson(entry)
    let v = next.get(entry)
    if (v === undefined) v = kept.get(entry)
    if (v === undefined) v = dataImportTableJson(entry)
    next.set(entry, v)
    return v
  }
}

/**
 * #794 — the digest for the DISPLAY `dirty` flag only. When nothing the
 * projection reads has changed since the last digest (a selection, a node
 * measured, the refresh that follows an Undo's own check), it is that digest,
 * found by projecting everything but the tables. Otherwise the canonical text
 * is assembled from the rest and each table's cached text, the rules across
 * tables applied afresh (`canonicalJsonWithTables`): the same text, hence the
 * same digest, as a full computation, without reading the rows of a table seen
 * before. The Export / Proposal / Apply decisions never use this: they call
 * {@link liveDigest}, which computes in full.
 */
function displayDigest(): string {
  const d = liveDocument()
  const rest = canonicalContent({ ...d, dataImports: undefined }, { modelVersion: d.modelVersion })
  const restJson = canonicalJson(rest)
  if (lastDigest !== null && lastDigest.dataImports === d.dataImports && lastDigest.rest === restJson) return lastDigest.digest
  const next = new Map<object, DataImportTableJson | null>()
  const digest = digestOfCanonicalJson(canonicalJsonWithTables(rest, d.dataImports, tableJsonInto(tableJsonCache, next)))
  tableJsonCache = next
  lastDigest = { rest: restJson, dataImports: d.dataImports, digest }
  return digest
}

/** the cause last warned about by {@link dirtyAgainst}; `null` once the live
 *  content projects again */
let invalidWarned: string | null = null

/**
 * #420 — the DISPLAY dirty decision against an open header's baseline. Content
 * the canonical projection refuses (`InvalidRevisionContentError`: a node of an
 * unknown kind, a non-finite number, an unseatable model node) cannot equal the
 * baseline, which was taken from content that could be projected — so it is
 * dirty, never "unchanged". One console warning per distinct cause, not one per
 * edit (the debounced refresh runs after every change). Any other error is not
 * this case and still throws. The Export / Proposal DECISION does not use this:
 * `planRevision` / `planProposal` let the error reach their caller, which names
 * the cause.
 */
/**
 * #420 — Review / Apply: an `InvalidRevisionContentError` from projecting the
 * OPEN document becomes the `invalid-target` refusal (naming the node when one
 * is the cause); any other error is not this case and is rethrown. Called
 * before anything changes, so a refused Apply leaves the document, its history
 * and the header exactly as they were, however often it is pressed.
 */
function invalidTarget(e: unknown): InvalidTargetRefusal {
  if (!(e instanceof InvalidRevisionContentError)) throw e
  return e.node ? { ok: false, reason: 'invalid-target', node: e.node } : { ok: false, reason: 'invalid-target' }
}

function dirtyAgainst(baselineDigest: string): boolean {
  try {
    const dirty = displayDigest() !== baselineDigest // #794 — the display flag only
    invalidWarned = null
    return dirty
  } catch (e) {
    if (!(e instanceof InvalidRevisionContentError)) throw e
    if (invalidWarned !== e.message) {
      invalidWarned = e.message
      console.warn(`Loop Studio: this diagram cannot be exported as a Project revision (${e.message}); it counts as changed since the last export.`)
    }
    return true
  }
}

function persist(open: OpenProject | null): void {
  setAutosaveProjectHeader(open ? headerPayload(open) : null)
}

/** §R7A.2 — three mutually-exclusive classes over the live target (edits
 *  included) and the proposal's `base` + proposed content. `lineage` / parent
 *  are never inputs. */
function classifyAgainst(
  o: OpenProject,
  base: ProposalBase,
  proposed: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion?: ModelSemanticsVersion; frames?: readonly SavedFrame[]; dataImports?: readonly ImportSourceTable[]; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[]; phases?: readonly DocPhase[] },
  // SEMANTICS-R5.md §R5-6 — the target carries the live saved `frames`, so a
  // frames-only local divergence flips it off `exact` and a `frames` conflict
  // feeds `nConf` (⇒ `divergent`), exactly like a `label` conflict. #625 item 5
  // — Review passes the content it subscribed to; Apply reads the stores.
  target: CanonicalContent = liveContent(),
): ApplyClassification {
  const exact =
    o.revisionId === base.revisionId && digestOfCanonical(target) === base.contentDigest
  if (exact) return 'exact'
  const nConf = countThreeWayConflicts(base.content, target, canonicalContent(proposed, { modelVersion: proposed.modelVersion }))
  return nConf >= 1 ? 'divergent' : 'unknown'
}

type ProposedDoc = { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion?: ModelSemanticsVersion; frames?: readonly SavedFrame[]; dataImports?: readonly ImportSourceTable[]; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[]; phases?: readonly DocPhase[] }

/**
 * #872 (SEMANTICS-R.md §R7A.4) — the content a whole-proposal Apply leaves, built
 * once, the way the Apply itself builds it: the proposal's nodes, edges, kinds,
 * step length, timetables and phases (the phases marked when the timing moved
 * without them, §R15-2), and its saved frames and data-import records, or the
 * document's own when the proposal carries none. The same fields as the live
 * document (`liveDocument`), and nothing else: no revision id, no applied-proposal
 * record, no other header field.
 */
function wholeApplyResult(
  proposed: ProposedDoc,
  target: { content: CanonicalContent; frames: readonly SavedFrame[]; dataImports: readonly ImportSourceTable[] },
) {
  const proposedCanon = canonicalContent(proposed, { modelVersion: proposed.modelVersion })
  const phases = proposed.phases ?? []
  return {
    nodes: proposed.nodes,
    edges: proposed.edges,
    frames: proposed.frames ?? target.frames,
    dataImports: proposed.dataImports ?? target.dataImports,
    kinds: proposed.kinds ?? [],
    time: proposed.time,
    timetables: proposed.timetables ?? [],
    phases: phaseTimingSplit(target.content, proposedCanon, { mode: 'whole' }) !== null ? markUnchecked(phases) : phases,
  }
}

/** #872 — the whole Apply would leave the document exactly as it is: its result's
 *  canonical digest equals the target's */
function wholeApplyChangesNothing(proposed: ProposedDoc, target: { content: CanonicalContent; frames: readonly SavedFrame[]; dataImports: readonly ImportSourceTable[]; modelVersion: ModelSemanticsVersion }): boolean {
  const result = canonicalContent(wholeApplyResult(proposed, target), { modelVersion: target.modelVersion })
  return digestOfCanonical(result) === digestOfCanonical(target.content)
}

/**
 * #872 — for the Review dialog: the open document already holds what the whole
 * Apply would leave, so applying it would change nothing. Judged against the
 * target the dialog subscribed to, so it follows edits made while it is open;
 * Apply judges again from the stores at the click. `false` when the document
 * cannot be projected (the dialog shows that refusal instead).
 */
export function proposalAlreadyHeld(target: ReviewTarget, proposed: ProposedDoc): boolean {
  if (target.content === null) return false
  return wholeApplyChangesNothing(proposed, { ...target, content: target.content })
}

/** §M2-1 — the Apply / classify version gate: a proposal may only be judged
 *  against, or applied onto, a document of the SAME model-semantics version.
 *  An absent `modelVersion` reads as v1 (a plain `loop-studio/graph` file). */
function sameModelVersion(proposed: { modelVersion?: ModelSemanticsVersion }, target: ModelSemanticsVersion = useGraphStore.getState().modelVersion): boolean {
  return (proposed.modelVersion ?? 1) === target
}

/** §R7A.2 — the refusals a classification answers before comparing anything:
 *  no open project, another project, a proposal open as the target, another
 *  model-semantics version. `null` when none applies. */
function classifyGate(
  o: OpenProject | null,
  project: ProjectPayload,
  proposed: { modelVersion?: ModelSemanticsVersion },
  targetVersion: ModelSemanticsVersion,
): { ok: false; reason: 'wrong-project' | 'no-target' | 'target-is-proposal' | 'version-mismatch' } | null {
  if (!o) return { ok: false, reason: 'no-target' }
  if (o.projectId !== project.projectId) return { ok: false, reason: 'wrong-project' }
  if (o.role === 'proposal') return { ok: false, reason: 'target-is-proposal' }
  if (!sameModelVersion(proposed, targetVersion)) return { ok: false, reason: 'version-mismatch' }
  return null
}

/**
 * #625 item 5 — §R7A.2 classification against a GIVEN target (the open header
 * and content Review subscribed to, `reviewTargetOf`), with the same gates and
 * the same answer `classifyProposal` gives from the stores. Pure read.
 */
export function classifyProposalOn(
  target: ReviewTarget,
  input: Parameters<ProjectState['classifyProposal']>[0],
): ReturnType<ProjectState['classifyProposal']> {
  const o = target.open
  const refused = classifyGate(o, input.project, input.proposed, target.modelVersion)
  if (refused || !o) return refused ?? { ok: false, reason: 'no-target' }
  if (target.content === null) return invalidTarget(target.error) // #420
  try {
    return { ok: true, classification: classifyAgainst(o, input.base, input.proposed, target.content) }
  } catch (e) {
    return invalidTarget(e)
  }
}

// ── store ──────────────────────────────────────────────────────────────────

let planSeq = 0

// §R8 reboot rule — a `role:"proposal"` session cannot be restored from the
// autosave header alone: its provenance (`pinnedBase.content`) is deliberately
// NOT persisted (frozen loop-revision/1). On reboot the header is dropped, the
// graph is kept as a plain document, and a one-time notice (`bootNotice:
// 'proposalReboot'`, rendered by `BootNotice` via `t('bootNotice.…')`) is shown.

export const useProjectStore = create<ProjectState>((set, get) => {
  const rawBoot = bootProjectHeader()
  const open = parseHeader(rawBoot)
  const proposalDropped =
    !open &&
    !!rawBoot &&
    typeof rawBoot === 'object' &&
    (rawBoot as Record<string, unknown>).schema === 'loop-revision/1' &&
    (rawBoot as Record<string, unknown>).role === 'proposal'
  if (proposalDropped) setAutosaveProjectHeader(null) // don't keep re-trying on every boot
  // #420 — a stored document that cannot be projected still boots, with its
  // valid header kept and marked dirty (it was a module-load throw: no app)
  const dirty = open ? dirtyAgainst(open.baselineDigest) : false

  // #420 — normalised again here, at the one place an export's header meta is
  // built: whatever `open.meta` was set from, the file carries only the known,
  // typed, bounded fields (and a valid meta passes through unchanged)
  const authoredMeta = (base: ProjectMeta): ProjectMeta => ({
    ...(readProjectMeta(base) ?? {}),
    tool: TOOL,
    ...(readAuthor() ? { author: readAuthor() } : {}),
  })

  return {
    open,
    dirty,
    activePlanId: null,
    bootNotice: proposalDropped ? 'proposalReboot' : null,

    dismissBootNotice: () => set({ bootNotice: null }),

    refreshDirty: () => {
      const o = get().open
      const d = o ? dirtyAgainst(o.baselineDigest) : false // #420 — invalid content is dirty
      if (d !== get().dirty) set({ dirty: d })
    },

    _setOpen: (o) => set({ open: o, dirty: o ? dirtyAgainst(o.baselineDigest) : false }),

    planRevision: (opts = {}) => {
      const now = opts.now ?? new Date().toISOString()
      const mkId = opts.mint ?? mintId
      const g = useGraphStore.getState()
      const snapDigest = liveDigest() // §R5-6 — includes the on-screen saved frames
      const o = get().open
      const isDirty = o != null && snapDigest !== o.baselineDigest

      // keep the display flag consistent with the decision just made
      if (get().dirty !== isDirty) set({ dirty: isDirty })

      let projectId: string
      let baseRevisionId: string | null
      let baseBaselineDigest: string | null
      let pr

      if (!o) {
        // PROMOTE — mint a project + its root revision (may throw
        // SecureRandomUnavailableError; the caller aborts)
        projectId = mkId('proj')
        baseRevisionId = null
        baseBaselineDigest = null
        pr = planRevisionExport({
          doc: liveDocument(), // #628 — the whole live document
          modelVersion: g.modelVersion,
          project: { projectId, revisionId: mkId('rev'), parentId: null, lineage: [] },
          dirty: false,
          meta: authoredMeta({ createdAt: now }),
          runSettings: runSettingsForExport(), // #874 — reference only, outside the digest
          now,
          mint: () => mkId('rev'),
          maxBytes: opts.maxBytes,
        })
      } else {
        projectId = o.projectId
        baseRevisionId = o.revisionId
        baseBaselineDigest = o.baselineDigest
        pr = planRevisionExport({
          doc: liveDocument(), // #628 — the whole live document
          modelVersion: g.modelVersion,
          // #832 — the open revision's Apply provenance: written when the export is that same revision
          project: { projectId: o.projectId, revisionId: o.revisionId, parentId: o.parentId, lineage: o.lineage, appliedProposal: o.appliedProposal },
          dirty: isDirty,
          meta: authoredMeta(o.meta),
          runSettings: runSettingsForExport(), // #874 — reference only, outside the digest
          now,
          mint: () => mkId('rev'),
          maxBytes: opts.maxBytes,
        })
      }

      if (!pr.ok) return pr // { ok:false, reason:'too-large', ... } — activePlanId untouched

      const planId = ++planSeq
      set({ activePlanId: planId }) // supersedes any earlier plan
      return {
        ok: true,
        text: pr.text,
        bytes: pr.bytes,
        plan: {
          planId,
          projectId,
          baseRevisionId,
          baseBaselineDigest,
          exportedSnapshotDigest: pr.pendingHeader.baselineDigest,
          pendingHeader: pr.pendingHeader,
          bytes: pr.bytes,
        },
      }
    },

    commitRevisionExport: (plan) => {
      if (plan.planId !== get().activePlanId) return 'stale' // superseded / double / from another session
      set({ activePlanId: null }) // consume — a repeat call is a no-op below

      const o = get().open
      if (plan.baseRevisionId === null) {
        // a PROMOTE plan — only valid while still anonymous
        if (o !== null) return 'stale'
      } else {
        // identity + baseline must be exactly what the plan was built against
        if (
          !o ||
          o.projectId !== plan.projectId ||
          o.revisionId !== plan.baseRevisionId ||
          o.baselineDigest !== plan.baseBaselineDigest
        ) {
          return 'stale'
        }
      }

      const h = plan.pendingHeader
      const next: OpenProject = {
        projectId: h.projectId,
        revisionId: h.revisionId,
        parentId: h.parentId,
        role: 'revision',
        lineage: h.lineage,
        meta: h.meta,
        baselineDigest: plan.exportedSnapshotDigest, // the digest of what was WRITTEN
        // #832 — what the file says: the Apply revision written unchanged keeps its provenance, a new one has none
        ...(h.appliedProposal ? { appliedProposal: h.appliedProposal } : {}),
      }
      set({ open: next })
      persist(next)
      // §R2 — the session moved to another revision: the history's entries
      // follow it, or an Undo (or a Redo) across this export would bring back
      // the header of the revision before it. An unchanged re-export commits
      // the same revision and changes nothing in the session, the history
      // included (an Apply undone before it is still redone as that Apply).
      if (!o || o.revisionId !== next.revisionId) rebaseHistoryOnProjectHeader(next)
      get().refreshDirty() // §R2.1 — if the live graph moved on, it's dirty again
      return 'committed'
    },

    planProposal: (opts = {}) => {
      const o = get().open
      if (!o) return { ok: false, reason: 'no-project' }
      const now = opts.now ?? new Date().toISOString()
      const mkId = opts.mint ?? mintId
      const g = useGraphStore.getState()
      const snapDigest = liveDigest() // §R5-6 — includes the on-screen saved frames
      const isDirty = snapDigest !== o.baselineDigest
      if (get().dirty !== isDirty) set({ dirty: isDirty })

      return planProposalExport({
        modelVersion: g.modelVersion,
        doc: liveDocument(), // #628 — the whole live document
        project: { projectId: o.projectId, revisionId: o.revisionId, lineage: o.lineage },
        dirty: isDirty,
        // §R6 — re-exporting an edited proposal keeps the ORIGINAL pinned base,
        // not the current (edited) content; the dirty-origin gate is skipped.
        pinnedBase: o.role === 'proposal' ? o.pinnedBase : undefined,
        meta: authoredMeta(o.meta),
        runSettings: runSettingsForExport(), // #874 — reference only, outside the digest
        now,
        mint: () => mkId('rev'),
        maxBytes: opts.maxBytes,
      })
      // no session mutation — the origin revision is untouched (§R6)
    },

    openRevisionFromFile: (project, graphDigest) => {
      const next: OpenProject = {
        projectId: project.projectId,
        revisionId: project.revisionId,
        parentId: project.parentId,
        role: 'revision',
        lineage: project.lineage ?? [],
        meta: project.meta ?? {},
        baselineDigest: graphDigest,
        // #832 — a valid provenance the reader kept (`isAppliedProposal`) stays with the revision it names
        ...(project.appliedProposal ? { appliedProposal: project.appliedProposal } : {}),
      }
      set({ open: next, dirty: false, activePlanId: null }) // any pending export plan is now stale
      persist(next)
    },

    openProposalAsDocument: (project, base, proposed, opts = {}) => {
      // §R10.5 — one atomic swap: load the proposed graph, then adopt a
      // `proposal` header that PINS the original base for §R6 re-export.
      // #334 — another document: the history starts empty (Undo never returns
      // to the previous document). #874 — it takes the lock of the settings the
      // caller applies (`appliedRunSettings` of the proposal), unlocked when none.
      // LGR Slice 5 — adopt the proposal's saved frames too (`[]` when it has
      // none ⇒ a clean replace); part of the same one `loadDoc`.
      // §M2-1 — the proposal's OWN model-semantics version is preserved (a v2
      // proposal opens as a v2 document); never the target's, never a reset.
      useGraphStore.getState().loadDoc(
        { nodes: proposed.nodes, edges: proposed.edges },
        {
          mode: 'document-boundary',
          canvasLocked: opts.canvasLocked === true,
          // issue #344 step 3 — a proposal whose header declares semantics
          // before `loop-revision/10` keeps its recorded label places (§ER15.1)
          recordLabels: recordKeepsLabels(project),
          modelVersion: proposed.modelVersion ?? 1,
          frames: proposed.frames,
          dataImports: proposed.dataImports,
          kinds: proposed.kinds, // loop-model/3 — the proposal's own table
          time: proposed.time, // loop-model/4 — and its step length
          timetables: proposed.timetables, // loop-model/5 — and its timetables
          phases: proposed.phases, // docs/run-phases.md — and its phases
        },
      )
      const digest = digestOfCanonical(canonicalContent(proposed, { modelVersion: proposed.modelVersion }))
      const next: OpenProject = {
        projectId: project.projectId,
        revisionId: project.revisionId,
        parentId: project.parentId,
        role: 'proposal',
        lineage: project.lineage ?? [],
        meta: project.meta ?? {},
        baselineDigest: digest,
        pinnedBase: { revisionId: base.revisionId, content: base.content },
      }
      set({ open: next, dirty: false, activePlanId: null })
      persist(next)
    },

    classifyProposal: ({ project, base, proposed }) => {
      const o = get().open
      const refused = classifyGate(o, project, proposed, useGraphStore.getState().modelVersion)
      if (refused || !o) return refused ?? { ok: false, reason: 'no-target' }
      try {
        return { ok: true, classification: classifyAgainst(o, base, proposed) }
      } catch (e) {
        return invalidTarget(e) // #420 — the open document cannot be compared
      }
    },

    applyProposal: ({ project, base, proposed }, opts = {}) => {
      // Everything is re-checked HERE, at the click — never trust the class the
      // Review panel computed when it opened (the target may have been edited or
      // swapped since).

      // #334 — an Apply edits the open document; refused while the edit lock
      // is on, before any check or mutation
      if (isEditBlocked()) return { ok: false, reason: 'locked' }

      // §R7A.1 gates
      const o = get().open
      if (!o) return { ok: false, reason: 'no-target' }
      if (o.projectId !== project.projectId) return { ok: false, reason: 'wrong-project' }
      if (o.role === 'proposal') return { ok: false, reason: 'target-is-proposal' }
      // §M2-1 — whole AND per-hunk: a v1 ↔ v2 merge is undefined by the spec,
      // so it is refused HERE, before any classification / mutation. The
      // resulting document keeps the (identical) version of both sides.
      if (!sameModelVersion(proposed)) return { ok: false, reason: 'version-mismatch' }

      // §R6 / §R10 — the proposal payload must still hash to its own digests
      const proposedCanon = canonicalContent(proposed, { modelVersion: proposed.modelVersion })
      if (
        digestOfCanonical(base.content) !== base.contentDigest ||
        (project.contentDigest != null && digestOfCanonical(proposedCanon) !== project.contentDigest)
      ) {
        return { ok: false, reason: 'payload-invalid' }
      }

      // #420 — the open document must project before anything is decided or
      // changed; a refusal here leaves the graph, its history and the header
      // as they were (the later `liveContent()` of a per-hunk Apply reads the
      // same, already-projected state)
      let targetDigest: string
      let classification: ApplyClassification
      try {
        targetDigest = liveDigest()
        classification = classifyAgainst(o, base, proposed)
      } catch (e) {
        return invalidTarget(e)
      }
      const g = useGraphStore.getState()

      // ── build the resulting graph ──
      let resultNodes: LoopNode[]
      let resultEdges: LoopEdge[]
      // LGR Slice 5 (§R5-6) — `frames` is ONE atomic cosmetic hunk: a
      // whole-proposal Apply adopts the proposal's saved frames wholesale;
      // a per-hunk selective Apply leaves the target's frames untouched
      // (`undefined` ⇒ `loadDoc` keeps them).
      let resultFrames: readonly SavedFrame[] | undefined
      // `SEMANTICS-R8.md` §R8-6 — `dataImports` is ONE atomic provenance hunk,
      // identical mechanics to `resultFrames` throughout this function.
      let resultDataImports: readonly ImportSourceTable[] | undefined
      // loop-model/3 — the kinds table: a whole-proposal Apply adopts the
      // proposal's; a per-hunk Apply takes it only when its line is accepted (#558)
      let resultKinds: readonly ResourceKindDecl[] | undefined
      // loop-model/4 — the step length, the same way
      let resultTime: DocTime | undefined
      // loop-model/5 — the timetables, the same way
      let resultTimetables: readonly Timetable[] | undefined
      // SEMANTICS-R13.md §R13-4 — `phases` is ONE atomic hunk, the mechanics of
      // `resultFrames`: a whole Apply adopts the proposal's; a per-hunk Apply
      // takes them only when the hunk is accepted (`undefined` ⇒ kept)
      let resultPhases: readonly DocPhase[] | undefined
      let adoptTime = false
      let partial = false
      if (opts.selection) {
        // §R7.2 / §R7A.4 — per-hunk: the selection is the consent, no
        // classification / whole-loss confirmation gate.

        // freshness — the selection was made against ONE three-way result; a
        // target that moved since must not silently reuse it (review round 2).
        if (opts.expectTargetDigest != null && opts.expectTargetDigest !== targetDigest) {
          return { ok: false, reason: 'target-moved', targetDigest }
        }
        const plan = computeThreeWay(base.content, liveContent(), proposedCanon)
        const built = buildSelectiveApply({
          target: { nodes: g.nodes, edges: g.edges },
          // carries `frames` / `dataImports` — the atomic hunk sources (§R5-6 / §R8-6)
          proposedFull: proposed,
          plan,
          selection: opts.selection,
        })
        if (!built.ok) {
          return {
            ok: false,
            reason: 'invalid-selection',
            detail: built.detail,
            ...(built.needsTables ? { needsTables: built.needsTables } : {}),
            ...(built.needsNodes ? { needsNodes: built.needsNodes } : {}),
            ...(built.kindSplits ? { kindSplits: built.kindSplits } : {}),
          }
        }
        // the picked field combination must yield a valid GraphDoc — normalize
        // must not need to repair it (review round 2)
        const valid = validateResultGraph(built.nodes, built.edges)
        if (!valid.ok) return { ok: false, reason: 'invalid-selection', reasons: valid.reasons }
        // SEMANTICS-R5.md §R5-6 / SEMANTICS-R8.md §R8-6 — selecting the hunk
        // yields the proposal's whole array (`[]` = clear); `undefined` ⇒
        // keep the target's.
        resultFrames = built.frames
        resultDataImports = built.dataImports
        resultPhases = built.phases
        // #558 — the kinds table, the step length and the timetables, each
        // taken only when its line was (`undefined` ⇒ kept)
        resultKinds = built.kinds
        resultTimetables = built.timetables
        if (built.time !== undefined) {
          resultTime = built.time ?? undefined
          adoptTime = true
        }
        // #558 — a value whose unit the result would read another way than the
        // side it came from is refused: the document would hold a different
        // number and nothing in it would say so. The review shows the same
        // finding before the click; this is the gate itself.
        const live = { nodes: g.nodes, edges: g.edges, kinds: g.kinds, time: g.time, timetables: g.timetables, modelVersion: g.modelVersion }
        const chosen = chosenResultDoc(live, built)
        const diagnostics = applyDiagnostics({
          target: live,
          proposed: { nodes: proposed.nodes, edges: proposed.edges, kinds: proposed.kinds ?? [], time: proposed.time, timetables: proposed.timetables ?? [], modelVersion: g.modelVersion },
          result: chosen.result,
          taken: chosen.taken,
          changed: splitEngineChanges(plan, opts.selection),
        })
        if (diagnostics.unitMisreads.length > 0) return { ok: false, reason: 'invalid-selection', unitMisreads: diagnostics.unitMisreads }
        // SEMANTICS-R15.md §R15-2 — this selection leaves the phase names and the
        // timing on different sides. The review said so before the click; the
        // phases of the result carry the mark, so that the document still says it
        // afterwards. Kept phases are marked too: it is their timing that moved.
        if (phaseTimingSplit(liveContent(), proposedCanon, { mode: 'hunks', phases: opts.selection.phases, timetables: opts.selection.timetables, time: opts.selection.time }) !== null) {
          resultPhases = markUnchecked(resultPhases ?? g.phases)
        }
        // an effective no-op mints no revision / undo entry / simulationRev bump.
        // The `frames` / `dataImports` swaps count: compare the WHOLE resulting
        // content (nodes + edges + the effective frames + dataImports) against
        // the live target.
        const resultDigest = digestOfCanonical(
          canonicalContent(
            {
              nodes: built.nodes,
              edges: built.edges,
              frames: resultFrames ?? useFrameStore.getState().snapshot(),
              dataImports: resultDataImports ?? useDataImportStore.getState().snapshot(),
              kinds: chosen.result.kinds,
              time: chosen.result.time,
              timetables: chosen.result.timetables,
              phases: resultPhases ?? g.phases,
            },
            { modelVersion: g.modelVersion },
          ),
        )
        if (resultDigest === targetDigest) {
          return { ok: false, reason: 'no-effective-change' }
        }
        resultNodes = built.nodes
        resultEdges = built.edges
        partial = true
      } else {
        // #872 — the whole Apply's result, built once (`wholeApplyResult`); the
        // same value is the no-op check below and what is loaded
        const live = { content: liveContent(), frames: useFrameStore.getState().snapshot(), dataImports: useDataImportStore.getState().snapshot(), modelVersion: g.modelVersion }
        const whole = wholeApplyResult(proposed, live)
        // an effective no-op mints no revision / undo entry / simulationRev bump,
        // as for a chosen Apply: checked against the content as it is NOW, before
        // the confirmation, whatever the class (an `exact` target included)
        if (wholeApplyChangesNothing(proposed, live)) return { ok: false, reason: 'no-effective-change' }
        // §R7 whole-proposal: re-classify, gate the confirmation
        if (classification !== 'exact') {
          if (opts.expectTargetDigest != null && opts.expectTargetDigest !== targetDigest) {
            return { ok: false, reason: 'target-moved', classification, targetDigest }
          }
          if (!opts.confirmed) {
            return { ok: false, reason: 'needs-confirmation', classification, targetDigest }
          }
        }
        resultNodes = whole.nodes
        resultEdges = whole.edges
        resultFrames = proposed.frames // adopt the proposal's saved frames atomically (none ⇒ `loadDoc` keeps the document's, as `whole.frames` says)
        resultDataImports = proposed.dataImports // same, for the data-import records
        resultKinds = whole.kinds // loop-model/3 — and the kinds table
        resultTime = whole.time // loop-model/4 — and the step length (none ⇒ cleared)
        resultTimetables = whole.timetables // loop-model/5 — and the timetables
        // loop-revision/13 — and the phases (none ⇒ cleared). SEMANTICS-R15.md
        // §R15-2 — the proposer moved the timing and left the phases: they come
        // with the mark. A proposal whose own phases carry it brings it as
        // content; one without it, taken whole, leaves none (§R15-3).
        resultPhases = whole.phases
        adoptTime = true
      }

      const now = opts.now ?? new Date().toISOString()
      const mkId = opts.mint ?? mintId

      const preHeader = o

      // §R7.3 — exactly one loadDoc ⇒ one simulationRev bump, sim paused@0, one
      // undo entry. The history sidecar captures `preHeader` on that frame, so a
      // single Undo restores the pre-apply graph AND this header together.
      // §M2-1 — the target's model-semantics version is kept (equal to the
      // proposal's, by the gate above); `postGraphDigest` below is projected at
      // that same version, so `dirty` is false right after an Apply.
      useGraphStore.getState().loadDoc(
        { nodes: resultNodes, edges: resultEdges },
        { mode: 'revision-apply', modelVersion: g.modelVersion, frames: resultFrames, dataImports: resultDataImports, kinds: resultKinds, timetables: resultTimetables, phases: resultPhases,...(adoptTime ? { time: resultTime, replaceTime: true } : {}) },
      )
      // the new baseline is the WHOLE post-apply content — `frameStore` /
      // `dataImportStore` now hold the effective values (swapped when
      // `resultFrames` / `resultDataImports` were set, kept otherwise), so read
      // them back here (SEMANTICS-R5.md §R5-6 / SEMANTICS-R8.md §R8-6).
      const postGraphDigest = digestOfCanonical(
        canonicalContent(
          {
            nodes: resultNodes,
            edges: resultEdges,
            frames: useFrameStore.getState().snapshot(),
            dataImports: useDataImportStore.getState().snapshot(), kinds: useGraphStore.getState().kinds, // loop-model/3 — the table is content too
            time: useGraphStore.getState().time, // loop-model/4 — and the step length
            timetables: useGraphStore.getState().timetables, // loop-model/5 — and the timetables
            phases: useGraphStore.getState().phases, // loop-revision/13 — and the phases
          },
          { modelVersion: g.modelVersion },
        ),
      )

      // §R7.1 — a brand-new revision derived from the target
      const meta: ProjectMeta = { ...preHeader.meta, tool: TOOL, createdAt: now }
      const applier = readAuthor()
      if (applier) meta.author = applier
      else delete meta.author

      const postHeader: OpenProject = {
        projectId: preHeader.projectId,
        revisionId: mkId('rev'),
        parentId: preHeader.revisionId,
        role: 'revision',
        lineage: extendLineage(preHeader.revisionId, preHeader.lineage), // #873
        meta,
        baselineDigest: postGraphDigest,
        appliedProposal: {
          proposalId: project.revisionId,
          baseId: base.revisionId,
          baseDigest: base.contentDigest,
        },
      }
      set({ open: postHeader, dirty: false, activePlanId: null })
      persist(postHeader)
      return { ok: true, classification, newRevisionId: postHeader.revisionId, ...(partial ? { partial: true } : {}) }
    },

    clear: () => {
      set({ open: null, dirty: false, activePlanId: null })
      persist(null)
    },
  }
})

// issue #392 A — every document boundary in graphStore (New, Template, paste,
// file, share link, Workspace) ends the open project; the revision paths that
// open or replace a project set `open` AFTER their `loadDoc`, so the clear
// never undoes them (`routeImport` clears explicitly as well — harmless twice).
setDocumentBoundarySink(() => {
  if (useProjectStore.getState().open) useProjectStore.getState().clear()
})

// keep the DISPLAY `dirty` flag fresh as the graph is edited — debounced,
// latest-wins (a late timer from an older edit is discarded), only while a
// project is open. The Export/Proposal DECISION never depends on this.
let dirtyGen = 0
let dirtyTimer: ReturnType<typeof setTimeout> | undefined
// #794 — with no project open nothing reads the last digest or the tables' texts:
// drop them, so they do not keep a closed document's data-import tables in memory
useProjectStore.subscribe((s) => {
  if (s.open) return
  lastDigest = null
  tableJsonCache = new Map()
})
useGraphStore.subscribe(() => {
  if (!useProjectStore.getState().open) return
  const gen = ++dirtyGen
  clearTimeout(dirtyTimer)
  dirtyTimer = setTimeout(() => {
    if (gen !== dirtyGen) return // a newer edit already scheduled a fresher check
    useProjectStore.getState().refreshDirty()
  }, 250)
})

// §R7.3 — every undo-history frame carries the project header that was current
// when it was captured (graphStore sidecar). `get` hands graphStore the live
// header to store on a frame; `set` restores the header a frame carries when
// undo/redo lands on it. Plain edits capture the unchanged header (restoring it
// is a no-op); only an Apply frame differs from its neighbour, so only crossing
// an Apply actually moves the header — for ANY sequence of applies + edits +
// undo/redo, with no global bookkeeping.
setHistorySidecar({
  get: () => useProjectStore.getState().open,
  set: (h) => {
    const open = (h ?? null) as OpenProject | null
    useProjectStore.setState({
      open,
      // #420 — undo/redo onto a state that cannot be projected restores the
      // header too and marks it dirty; a throw here came after the graph and
      // the history had moved, and left the header and `dirty` behind
      dirty: open ? dirtyAgainst(open.baselineDigest) : false,
    })
    persist(open)
  },
})
