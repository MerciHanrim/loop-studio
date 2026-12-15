import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react'
import { create } from 'zustand'
import { useAutosaveStore, type AfterDataChange } from './autosaveStore'
import { bootRecord } from './bootRecord'
import { useI18n } from '../i18n/store'
import { defaultNodeLabel } from '../i18n/nodeDefaults'
import { relabelFramesForLocale, relabelNodesForLocale, relabelPhasesForLocale, relabelTablesForLocale } from '../i18n/templateLabels/relabel'
import { createNode, defaultData, nextId, withIdsUnconsumed } from '../model/factory'
import { dragSnap, snapDrag } from '../model/layout/dragSnap'
import { useGuideStore } from './guideStore'
import { convertLayout } from './layoutConvert'
import { GRID, snapNodePosition } from '../model/layout/grid'
import { boxesOverlap, nearestFree } from '../model/layout/place'
import { nodeBox, nodeSize } from '../components/nodes/nodeBox'

// #629 — how an edit raises the document's model version. Each setter keeps its
// own trigger (the field it changes); what version that change needs comes from
// `modelVersionNeeds` (serialize.ts), the list `serialize` refuses by, read on
// the CHANGED content only — never the whole document, where another field
// could raise it unexpectedly. Two triggers are rules of their own and say
// their number: the v2 commit-boundary latches (a committed `@` flow, an
// activator reading a Parameter), which `serialize` never refuses on.
// #765 — a `unit` on a Parameter or a Register used to be a third: it raised a
// version 1–3 document to 4 although that unit is an advisory display string
// version 1 already reads (SEMANTICS-M.md §M1.2, and the Register's unit by the
// same rules; SEMANTICS-M4.md §M4-2: a field unit is a Pool's or a resource line's).
// It is now judged like the rest, and needs nothing.

/** a version raised to `to`, never lowered: every latch is one-way */
const raisedTo = (cur: ModelSemanticsVersion, to: ModelSemanticsVersion): ModelSemanticsVersion => (to > cur ? to : cur)
/** the version the changed content alone needs (1 when it needs nothing) */
const neededBy = (changed: { nodes?: readonly LoopNode[]; edges?: readonly LoopEdge[]; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[] }): ModelSemanticsVersion =>
  minimumModelVersion({ nodes: changed.nodes ?? [], edges: changed.edges ?? [], kinds: changed.kinds, time: changed.time, timetables: changed.timetables })
/** a node edit that sets a `unit`, judged by that unit alone on that node's kind
 *  (not the rest of the node: a `run` key it may already hold is not this
 *  edit's). A Pool's needs 4; a Parameter's or a Register's needs nothing (#765);
 *  an id that names no node changes nothing, so it needs nothing either. */
const unitEditVersion = (node: LoopNode | undefined, unit: string): ModelSemanticsVersion =>
  node ? neededBy({ nodes: [{ data: { kind: node.data.kind, unit } } as unknown as LoopNode] }) : 1
/** the version the two v2 commit-boundary latches raise to */
const MODEL_LAYER_LATCH: ModelSemanticsVersion = 2
import { uniqueNodeLabel } from '../model/nodeLabel'
import { insertGraph, type GraphDocLike } from '../model/moduleGraph'
import { buildImportCommit, type ImportCommitResult, type PlacementChoice } from '../model/dataImportCommit'
import type { ValidatedImportPlan } from '../model/dataImportValidate'
import { buildRefreshCommit, parameterLabel, type RefreshCommitResult, type RefreshDiffPlan, type RefreshLabelChange, type RefreshResolution } from '../model/dataImportRefresh'
import { ImportTableLookup } from '../model/dataImportIndex'
import { hasModelLayer, hasRunRules, hasTableMeaning, hasTimetables, hasUnits } from '../model/modelVersion'
import { anyRunRule, ruleOf, runGroupOf, type RunRule } from '../model/runRule'
import { canonicalKinds, resolveKinds, type ResourceKindDecl } from '../model/kinds'
import { exportUnits, type ExportUnits } from '../model/exportUnits'
import { canonicalDocTime, type DocTime } from '../model/units'
import { canonicalTimetable, meaningOf, timetableLines, type Timetable } from '../model/timetable'
import { anyUnchecked, canonicalPhase, clearUnchecked, type DocPhase } from '../model/phases'
import { parseActivatorExpr } from '../engine'
import {
  acceptStoredWorkText,
  appliedRunSettings,
  autosaveText,
  deserialize,
  DI_LABEL_MAX,
  inspectStoredWork,
  minimumModelVersion,
  type ModelSemanticsVersion,
  normalizeGraph,
  noteOwnWorkText,
  openedAcceptedOverLimitRecord,
  saveToStorage,
  serialize,
  STORAGE_KEY,
  wouldSaveOwnChange,
} from '../model/serialize'
import { storagePort, storageSession } from '../storage/storagePort'
import {
  readTimelineSeries,
  type ImportSourceTable,
  type RecommendedRunConfig,
  type SavedFrame,
  type TimelineSeries,
} from '../model/serialize'
import { NODE_ICON_KINDS, readAccent, readIcon } from '../model/model'
import { connectKindOf, connectVerdict, drawnEdge, kindChangeVerdict, rekindedEdge, type ConnectKind, type ConnectVerdict } from '../model/connectKind'
import { endMoveVerdict, movedEdge, type EndMove, type EndMoveVerdict } from '../model/endMove'
import { reversedEdge, reverseVerdict, type ReverseVerdict } from '../model/reverse'
import type { InitialView } from '../model/templates'
import type { LoopEdge, LoopEdgeData, LoopNode, NodeKind } from '../model/types'

type XY = { x: number; y: number }
type Snapshot = { nodes: LoopNode[]; edges: LoopEdge[] }
/** docs/module-system.md §MS3 — `insertModule`'s outcome. `reason:
 *  'needs-promotion-consent'` is the one non-error refusal: the module lifts
 *  the document to a later model-semantics version (`promotedTo`: 2 for the
 *  model layer, 3 for the kinds table), and the caller re-invokes with
 *  `confirmedPromotion: true` once the user accepts that promotion. */
export type InsertModuleResult =
  | { ok: true; insertedNodeIds: string[]; promotedTo: ModelSemanticsVersion | null }
  | { ok: false; reason: 'needs-promotion-consent'; promotedTo: ModelSemanticsVersion }
  | { ok: false; reason: string; promotedTo?: undefined }
/** Issue #334 — what a user-edit action that reports a result returns when the
 *  edit lock refused it. The UI disables those entry points first, so a caller
 *  only has to return quietly on it; it is never shown as a message. */
export type LockedRefusal = { ok: false; reason: 'locked' }
/** Issue #334 — how a whole-graph load relates to the open document. Required,
 *  with no default, so a new caller has to say which one it is:
 *  - `document-boundary`: another document replaces this one (a file, a share
 *    link, a Workspace, a project revision, Open proposal as document). The
 *    history is emptied and `canvasLocked` is the NEW document's lock, written
 *    once as part of the swap.
 *  - `revision-apply`: the open document is edited in place (SEMANTICS-R.md
 *    R-INV-8 — one undo entry); refused while the edit lock is on. */
export type LoadDocOptions = (
  | {
      mode: 'document-boundary'
      canvasLocked: boolean
      /** issue #344 step 3 — the document is a revision or proposal recorded
       *  before `loop-revision/10`: its Curved labels keep their recorded
       *  (Bézier middle) place (see `recordLabels`) */
      recordLabels?: boolean
    }
  | { mode: 'revision-apply' }
) & {
  modelVersion?: ModelSemanticsVersion
  /** LGR Slice 5 — the doc's saved manual frames (already defensively read).
   *  An array (incl. `[]`) REPLACES `frameStore`; `undefined` KEEPS the
   *  current frames (a revision Apply that carries no `frames` change must not
   *  wipe them). Part of this ONE load — no per-frame undo entry (§SF11). */
  frames?: readonly SavedFrame[]
  /** `loop-revision/8` — the doc's saved data-import source records (already
   *  defensively read); same `undefined`-keeps rule as `frames`. */
  dataImports?: readonly ImportSourceTable[]
  /** loop-model/3 — the doc's kinds table (already defensively read). On a
   *  document boundary `undefined` means an empty table; on a revision Apply
   *  it keeps the current one, as `frames` does. */
  kinds?: readonly ResourceKindDecl[]
  /** loop-model/4 — the doc's step length. On a document boundary `undefined`
   *  means none; on a revision Apply it keeps the current one unless
   *  `replaceTime` says the proposal's (possibly absent) value is adopted. */
  time?: DocTime
  replaceTime?: boolean
  /** loop-model/5 — the doc's timetables. On a document boundary absent means
   *  none; on a revision Apply it keeps the current ones, as `kinds` does. */
  timetables?: readonly Timetable[]
  /** docs/run-phases.md — the doc's phases (already defensively read). On a
   *  document boundary absent means none; on a revision Apply it keeps the
   *  current ones, and an array (also `[]`) replaces them (SEMANTICS-R13.md §R13-4). */
  phases?: readonly DocPhase[]
}
/** How an opened file is read, beyond what it says itself — set by
 *  `revisionIO.routeImport` for a Project revision (see `importFile`). */
export type FileOpenOptions = {
  /** the model-semantics version the digest proved, over the declared one */
  modelVersion?: ModelSemanticsVersion
  /** a revision recorded before `loop-revision/10`: Curved labels keep their place */
  recordLabels?: boolean
}
/** #643 — the ONE `loadDoc` option list for opening a file. The app's
 *  `importFile` (workspaceIO.ts) and the `loadJSON` test hook both build their
 *  call here, so a field a file carries cannot reach one and miss the other. */
export function fileOpenOptions(parsed: ReturnType<typeof deserialize>, opts: FileOpenOptions = {}): LoadDocOptions {
  return {
    // #334 — another document: empty history, the file's own lock (#874 — from
    // the settings the open applies: `runSettings`, else `recommendedRunConfig`)
    mode: 'document-boundary',
    canvasLocked: appliedRunSettings(parsed)?.canvasLocked === true,
    recordLabels: opts.recordLabels === true,
    modelVersion: opts.modelVersion ?? parsed.modelVersion,
    frames: parsed.frames,
    dataImports: parsed.dataImports,
    kinds: parsed.kinds, // loop-model/3 — the file's table (`[]` before /graph/3)
    time: parsed.time, // loop-model/4 — the file's step length (absent before /graph/4)
    timetables: parsed.timetables, // loop-model/5 — the file's timetables (`[]` before /graph/5)
    phases: parsed.phases, // docs/run-phases.md — the file's phases
  }
}
/** a Template load (or a pasted graph) — always a document boundary */
export type LoadGraphOptions = {
  /** the Template's own `recommendedRunConfig.canvasLocked === true` */
  canvasLocked: boolean
  modelVersion?: ModelSemanticsVersion
  /** docs/mmo-multilingual-layout.md §MML3 — a menu-opened Template's framing */
  initialView?: InitialView | null
  /** docs/template-label-overlay.md §TLO12 — a bundled Template MAY ship group
   *  frames (already run through `readSavedFrames`). Absent ⇒ `frameStore` is
   *  cleared. A pasted graph never passes this. */
  frames?: readonly SavedFrame[]
  /** `loop-revision/8` — a bundled Template's saved data-import source
   *  records, if it ever ships any. Absent ⇒ cleared, same posture as `frames`. */
  dataImports?: readonly ImportSourceTable[]
  /** loop-model/3 — a bundled Template's kinds table, if one ever ships any.
   *  Absent ⇒ empty, same posture as `frames`. */
  kinds?: readonly ResourceKindDecl[]
  /** loop-model/4 — a bundled Template's step length, if one ever ships one. */
  time?: DocTime
  /** loop-model/5 — a bundled Template's timetables, if one ever ships any. */
  timetables?: readonly Timetable[]
  /** docs/run-phases.md — a bundled Template's phases. Absent ⇒ none. */
  phases?: readonly DocPhase[]
}
/** one undo-history frame: the graph, its `modelVersion`, AND an opaque sidecar
 *  (the loop-revision/1 project header at that instant), so a single undo/redo
 *  restores all of them together even across several Apply / edit steps
 *  (SEMANTICS-R.md §R7.3). `modelVersion` rides along so an insert that promoted
 *  v1 → v2 (docs/module-system.md §MS3.5) — or the leading-`@` flow commit that
 *  latches v2 — is reverted as one unit by the same Ctrl+Z that removes it. */
type HistoryEntry = {
  nodes: LoopNode[]
  edges: LoopEdge[]
  modelVersion: ModelSemanticsVersion
  /** loop-model/3 — the kinds table at that instant: a declaration and the
   *  promotion it latched undo as one unit, like the v2 latch */
  kinds: ResourceKindDecl[]
  /** loop-model/4 — the step length at that instant, undone with the edit */
  time?: DocTime
  /** loop-model/5 — the timetables at that instant */
  timetables?: Timetable[]
  /** SEMANTICS-R13.md §R13-4 — the phases at that instant: a revision Apply that
   *  takes the proposal's phases is undone, graph and phases, by one Undo */
  phases?: DocPhase[]
  /** issue #344 step 3 — the record label rule in force (`recordLabels`) */
  recordLabels?: boolean
  sidecar: unknown
  /** docs/module-system.md §MS3.5 — the one step that restores a selection: a
   *  module insert's undo brings back the selection from before the insert, its
   *  redo the inserted set. It rides on both entries of that step (the
   *  pre-insert one in `past`, the post-insert one in `future`); every other
   *  undo / redo ends with nothing selected. */
  selection?: { undo: StepSelection; redo: StepSelection }
}
/** a selection as undo / redo restore it: React Flow's `selected` flags and
 *  the ids the Inspector shows, together */
type StepSelection = { nodes: string[]; edges: string[]; nodeId: string | null; edgeId: string | null }
/** docs/large-graph-readability-saved-frames.md §SF11.1 "Move" — an opaque
 *  pre-gesture history entry handed out by `captureGestureSnapshot()` and
 *  pushed back by `pushGestureEntry()` when the gesture really moved something.
 *  Opaque on purpose: the frame layer owns the transaction, never its shape. */
export type GestureSnapshot = { readonly __gestureSnapshot: true }

type GraphStore = {
  nodes: LoopNode[]
  edges: LoopEdge[]
  selectedNodeId: string | null
  selectedEdgeId: string | null

  /** bumped only on changes that alter what a simulation computes — structure
   *  (add/remove/connect) and simulation-relevant node/edge data. NOT position,
   *  selection, or a pure `label` rename. The sim store and the Monte-Carlo
   *  store watch this (to reset / to mark results stale). */
  simulationRev: number

  /** bumped only when the WHOLE graph is (re)loaded — `newGraph`, `loadGraph`,
   *  `loadDoc` (so: doc open, template load, Share / Workspace import, revision
   *  Apply). NOT an edit. docs/large-graph-readability.md §LGR3.4 — the filter
   *  store watches this to drop its ephemeral selections on a graph swap. */
  loadRev: number

  /** bumped only when ANOTHER document opens — `newGraph`, `loadGraph`, and
   *  `loadDoc` in `document-boundary` mode (a file, a Share link, a Workspace),
   *  the moments `documentBoundarySink` fires. Unlike `loadRev`, NOT a revision
   *  Apply (an edit of this document). `mcStore` watches it: a Monte Carlo run
   *  belongs to the document it started on (review S3). */
  documentRev: number

  /** bumped only by `loadGraph` — a Templates load or a pasted graph: a
   *  whole-graph swap that carries NO viewport of its own and lands on top of
   *  another graph the user was already looking at. The Canvas watches this to
   *  re-fit the camera to the new graph once React Flow has measured it.
   *  Excluded on purpose: `newGraph` (empty canvas, nothing to fit) and
   *  `loadDoc` (file / Workspace / Share / revision import — a Workspace
   *  restores its own saved view, a plain file import keeps the camera); a
   *  share link then asks for the fit itself (`requestFit`, issue #616 item 3). */
  fitRev: number
  /** issue #616 item 3 — the last `fitRev` came from `requestFit`: the fit replaces
   *  React Flow's own first fit of the loaded nodes, which the Canvas would otherwise
   *  read as a camera the user moved (a Template's swap keeps that guard) */
  fitRequested: boolean

  /** docs/mmo-multilingual-layout.md §MML3 — a one-shot camera-framing hint set
   *  only by `loadGraph` when a Template carries `initialView` (currently just
   *  the MMO demo). The Canvas consumes it on the next `fitRev` swap instead of
   *  fit-all, then it is left in place but never re-read (a plain reload boots a
   *  fresh store with `null` here; language change / Undo / Import never call
   *  `loadGraph`). NOT part of the GraphDoc — never serialized, diffed or
   *  undone. `null` for a pasted graph or any Template without a framing. */
  pendingInitialView: InitialView | null

  /** true only while this session is still showing the untouched first-run
   *  sample (no `localStorage` graph at boot, nothing changed since). Cleared
   *  permanently by any edit / Import / Template / undo / redo / restore. A
   *  share link opens without a replace prompt only while this holds
   *  (SEMANTICS-U.md §U5.6 / D5). */
  pristineSample: boolean

  /** loop-model/2 (SEMANTICS-M2.md §M2-1) — the current document's
   *  model-semantics version. Set from the loaded `schema`, latched to `2` by
   *  the first leading-`@` `flow` commit (§M2-1.1), reset to `1` by `newGraph`.
   *  Passed to `serialize()` / autosave and to `step()` / Monte-Carlo. One-way
   *  per document: never returns to `1` except on a full new / v1 load. */
  modelVersion: ModelSemanticsVersion

  /** loop-model/3 (SEMANTICS-M3.md §M3-1) — the document's kinds table, in
   *  its read form. Set from the loaded file (`[]` before `/graph/3`), edited
   *  by `setKinds`, which latches `modelVersion` to 3 with the first non-empty
   *  table (one-way, like the v2 latch), reset by `newGraph`. Passed to
   *  `serialize()` / autosave, to `step()` / Monte Carlo and into the digests. */
  kinds: ResourceKindDecl[]

  /** loop-model/4 (SEMANTICS-M4.md §M4-3) — the document's step length, in its
   *  read form, or none. Set from the loaded file (absent before `/graph/4`),
   *  edited by `setTime`, which latches `modelVersion` to 4 (one-way), reset
   *  by `newGraph`. Passed to `serialize()` / autosave, to `step()` / Monte
   *  Carlo and into the digests (`step` only; `display` is presentation). */
  time?: DocTime

  /** loop-model/5 (SEMANTICS-M5.md) — the document's timetables, or none. Set
   *  from the loaded file (absent before `/graph/5`), replaced by
   *  `setTimetables`, which latches `modelVersion` to 5 (one-way), reset by
   *  `newGraph`. Passed to `serialize()` / autosave, to `step()` / Monte Carlo
   *  and into the digests. */
  timetables: Timetable[]

  /** docs/run-phases.md — the phases of a run as the document's author named
   *  them, or none. Set where a document begins (a file, a Template, a share
   *  link, a Workspace, the autosave) and by a revision Apply that takes the
   *  proposal's (SEMANTICS-R13.md); every undo entry carries them, so that
   *  Apply is one Undo. An inserted module keeps them. Passed to `serialize()`
   *  / autosave, into the REVISION digest, and shown beside the current step;
   *  never to `step()`, Monte Carlo or the engine digest. */
  phases: DocPhase[]

  /** issue #344 step 3 (docs/edge-routing.md §ER15.1) — the document came
   *  from a revision or proposal whose header declares semantics before
   *  `loop-revision/10`, and its Curved labels are drawn where they were
   *  recorded (the Bézier middle), not in a free slot, so the record and its
   *  Review look as they did. Ends with the first shape or bend-point edit, or
   *  Tidy to grid (each undoable); the autosaved Project header carries it as
   *  `labelLayoutVersion` (0 = this rule, 1 = the current placement). */
  recordLabels: boolean

  past: HistoryEntry[]
  future: HistoryEntry[]
  canUndo: boolean
  canRedo: boolean
  /** issue #862 — a gesture transaction is open (a node or selection drag, a keyboard move, a bend-point drag,
   *  a frame move or resize). `undo` / `redo` do nothing while it is, and the Undo / Redo controls read it:
   *  the gesture pushes its pre-gesture snapshot when it ends, and an undo or redo in between would leave that
   *  snapshot holding an edit the undo took away, which the next Undo brought back. */
  gestureOpen: boolean
  undo: () => void
  redo: () => void
  /** LGR Slice 5 (§SF11) — `frameStore` calls this BEFORE a saved-frame
   *  mutation so the graph undo history gets one entry at the §SF11.1
   *  granularity. The entry's node/edge snapshot is the current graph; its
   *  sidecar carries the current (pre-mutation) frames. A move / resize gesture
   *  is not committed here: `pushGestureEntry` pushes its one entry. */
  commitHistory: (tag: string) => void
  /** LGR Slice 5 — `frameStore` calls this AFTER a mutation so a frame-only
   *  change still schedules the autosave write (which serialises the live
   *  `frameStore.frames`). */
  notifyFrameChange: () => void

  /** §SF11.1 "Move" — the frame-move / resize gesture TRANSACTION (2026-09-20).
   *  `captureGestureSnapshot()` at pointer-down freezes the pre-gesture graph +
   *  every sidecar (saved frames included); the gesture then writes through
   *  `applyGesturePositions` / `frameStore.setRectsSilently` (no history, no
   *  `simulationRev`); `pushGestureEntry(snapshot)` at pointer-up records
   *  EXACTLY ONE entry, only when something moved; a cancelled gesture writes
   *  the origin back and pushes nothing. Never leans on the 600 ms tag
   *  coalescing — a paused drag is still one entry.
   *  Issue #862 — a captured snapshot OPENS a gesture (`gestureOpen`); `pushGestureEntry` closes it, and every
   *  end that records nothing (a cancel, no move, a lost pointer, an unmount) closes it with
   *  `releaseGestureSnapshot`. A snapshot that is no longer open (released, already pushed, or dropped by
   *  entering another document) is never pushed. */
  captureGestureSnapshot: () => GestureSnapshot
  pushGestureEntry: (snapshot: GestureSnapshot) => void
  releaseGestureSnapshot: (snapshot: GestureSnapshot) => void
  /** move the listed nodes to the given ABSOLUTE positions and replace the
   *  listed edges' manual `waypoints` — silently: no history entry, no
   *  `simulationRev` (a position is not engine content), autosave scheduled. */
  applyGesturePositions: (
    positions: Readonly<Record<string, XY>>,
    waypoints: Readonly<Record<string, readonly XY[]>>,
  ) => void
  /** issue #408 — the node POINTER drag transaction (Lumi, 2026-10-30). The
   *  Canvas opens it at `onNodeDragStart` / `onSelectionDragStart` and closes
   *  it at the matching `…DragStop`. While it is open, `onNodesChange` records
   *  no 'move' entry for the `dragging: true` changes; the close pushes
   *  EXACTLY ONE entry, the pre-drag snapshot, and only when some node's
   *  position differs from where it started. A drag back to its origin, a
   *  drag the edit lock refused, and a second start or stop for the same
   *  gesture (the node and selection callbacks overlap) record nothing extra.
   *  A `dragging: true` change that arrives with NO transaction open (another
   *  path) still commits per change, as before. */
  beginNodeDrag: () => void
  endNodeDrag: () => void
  /** issue #862 — the node drag ends as a CANCEL (the window lost focus or the page was hidden mid-drag, or the
   *  canvas went away): every node the drag moved goes back to where it started, nothing is recorded, and the
   *  transaction is closed, as a frame move does on a focus loss (#410) */
  cancelNodeDrag: () => void

  onNodesChange: (changes: NodeChange<LoopNode>[]) => void
  onEdgesChange: (changes: EdgeChange<LoopEdge>[]) => void
  /** draw a connection of the CHOSEN kind (src/model/connectKind.ts); the
   *  handles give only the faces. Refused (nothing recorded) with its reason
   *  when the kind cannot connect these ends. */
  onConnect: (conn: Connection, kind: ConnectKind) => ConnectVerdict
  /** change a connection's kind: the kind's own handles, its fields; route,
   *  bends, colour and faces kept; ONE undo step; refused with its reason */
  setEdgeKind: (id: string, kind: ConnectKind) => ConnectVerdict

  /** issue #344 §DL3 — the node lands on the grid unless `free` (Alt held at
   *  the drop); `findFree` steps on the grid to the nearest spot no node covers
   *  (the palette click, which has no drop point of its own) */
  addNodeAt: (kind: NodeKind, position: XY, opts?: { free?: boolean; findFree?: boolean }) => void
  /** issue #344 §DL2.10 — re-place the current document on the grid by the
   *  §DL2.2 rules: ONE undo entry (graph + saved
   *  frames), cosmetic (no simulation change). Returns how many nodes moved;
   *  0 ⇒ nothing changed and no entry was made. Refused while locked. */
  tidyToGrid: () => number
  /** docs/module-system.md §MS3 — merge a module (a plain graph fragment) into
   *  the open graph as ONE atomic history entry: every module node/edge id is
   *  re-issued, every `register` expr `@ref` / v2 `@param` flow is rewritten,
   *  and the whole candidate is validated FIRST — on any failure nothing
   *  changes (§MS3.6 / B4). The inserted nodes end up selected, nothing else
   *  (§MS3.3). A v1 host + v2 module needs `opts.confirmedPromotion` (the caller
   *  shows the consent dialog — §MS3.4 / MS7-2); without it the call returns
   *  `{ ok: false, reason: 'needs-v2-consent' }` and changes nothing.
   *  `recommendedRunConfig` / `frames` are not part of `GraphDocLike` — insert
   *  never touches `mcStore` or `frameStore` (§MS4a-B2 / B3). */
  insertModule: (
    module: GraphDocLike,
    opts: { at: XY; confirmedPromotion?: boolean; /** issue #344 §DL3 — Alt at the drop: the anchor is not snapped */ free?: boolean },
  ) => InsertModuleResult
  /** docs/data-import.md §DI16 Phase 1B — commit a validated multi-table
   *  import as ONE atomic history entry: every generated Parameter, every
   *  new `dataImports` table record, and any newly-created frame land
   *  together, so one Ctrl+Z reverts the whole batch. `plan` can only come
   *  from `validateDrafts` (the type is the trust boundary — see
   *  `dataImportValidate.ts`), so this action can never commit unvalidated
   *  data. Mirrors `insertModule`'s pure-build-then-apply shape:
   *  `buildImportCommit` (pure, includes its own pre-commit collision gate)
   *  runs first and can refuse with `ok:false` before anything changes. */
  commitDataImport: (plan: ValidatedImportPlan, placement: PlacementChoice) => ImportCommitResult | LockedRefusal
  /** docs/data-import.md §DI11/§DI16 Phase 2 — commit a validated refresh
   *  diff as ONE atomic history entry: every created/updated/removed node
   *  AND the refreshed table's stored record land together, so one Ctrl+Z
   *  reverts the whole batch. `plan` can only come from `diffRefresh` (the
   *  branded type is the trust boundary), and `buildRefreshCommit` (pure,
   *  includes its own referenced-node / missing-row-dependency refusal
   *  gates) runs first and can refuse with `ok:false` before anything
   *  changes. `newNodeOrigin` mirrors `commitDataImport`'s own
   *  `PlacementChoice.origin` — the current viewport centre. */
  commitRefresh: (plan: RefreshDiffPlan, resolution: RefreshResolution, newNodeOrigin: XY) => RefreshCommitResult | LockedRefusal
  /** §DI-D19 item 2 — rename a bound table's display `label` and recompose
   *  every `labelAutoComposed: true` Parameter that draws on it (this
   *  table's own, via §DI10's 4th label constituent) as ONE atomic Undo
   *  entry, however many Parameters it touches. Guards mirror
   *  `validateDrafts`'s own storage rules (`empty-table-name`/
   *  `label-too-long`) — a rename path must never store a name first import
   *  could never have produced. */
  renameDataImportTable: (id: string, newLabel: string) => { ok: true } | { ok: false; reason: 'empty-table-name' | 'label-too-long' } | LockedRefusal
  updateNodeData: (id: string, patch: Record<string, unknown>) => void
  setEdgeData: (id: string, data: LoopEdgeData) => void
  /** issue #344 step 3 (docs/diagram-layout.md §DL4, SEMANTICS-R10.md) — set a
   *  connection's shape and bend points: `route` absent = Curved, `"straight"`,
   *  `"orthogonal"` with no `waypoints` = Auto, with 1 … 64 = Manual. ONE history
   *  entry per call, never merged with the next edit; nothing when unchanged or
   *  while the edit lock is on. Cosmetic: the run is not reset. */
  setEdgeRouting: (id: string, routing: EdgeRouting) => void
  /** docs/edge-routing.md §ER18 — move one or both ends of a connection to
   *  another side or another node, keeping the connection (id, kind, every
   *  `data` field, the user's bends). Checked by `endMoveVerdict`; a refusal,
   *  the same ends, or the edit lock record nothing and leave the run. ONE
   *  history entry per applied move; a side-only move keeps the run, a node
   *  change resets it. Returns the verdict (null under the edit lock). */
  moveEdgeEnds: (id: string, move: EndMove) => EndMoveVerdict | null
  /** docs/edge-routing.md §ER19 — reverse a connection's direction, keeping
   *  every `data` field; the sides swap with the ends and the bends keep their
   *  points in reverse order. Checked by `reverseVerdict`; a refusal, a
   *  reversal that changes nothing, or the edit lock record nothing and leave
   *  the run. ONE history entry; the run is reset (a self-loop, whose node
   *  does not change, keeps it). Returns the verdict (null under the lock). */
  reverseEdge: (id: string) => ReverseVerdict | null
  /** the same change with no history entry, for a bend-point gesture between
   *  `captureGestureSnapshot` and `pushGestureEntry` */
  setEdgeRoutingSilently: (id: string, routing: EdgeRouting) => void
  /** docs/flow-colour-and-compact-nodes.md FC-2.4 — set (`#RRGGBB` in any
   *  form `readAccent` takes) or remove (`null`) the flow colour of these
   *  nodes and edges as ONE undo entry. Elements that already have it are
   *  left alone; when nothing changes, no entry. Never a simulation change. */
  setAccent: (nodeIds: readonly string[], edgeIds: readonly string[], accent: string | null) => void
  /** SEMANTICS-R12.md — set (a registered icon id) or remove (`null`) the icon of
   *  these nodes as ONE undo entry. Only the six flow kinds take one; a Parameter
   *  or Register in the list is left alone. Nodes that already have it are left
   *  alone; when nothing changes, no entry. Never a simulation change. */
  setIcon: (nodeIds: readonly string[], icon: string | null) => void
  removeNode: (id: string) => void
  removeEdge: (id: string) => void
  setSelection: (nodeId: string | null, edgeId: string | null) => void
  /** a new, empty document: a document boundary, unlocked (#334) */
  newGraph: () => void
  loadGraph: (snapshot: Snapshot, opts: LoadGraphOptions) => void
  loadDoc: (doc: { nodes: LoopNode[]; edges: LoopEdge[] }, opts: LoadDocOptions) => void
  /** issue #616 item 3 — asks the Canvas for its fit of the document now loaded (`fitRev`):
   *  the app's fit, which counts the outside names, once React Flow has measured the nodes.
   *  For a load that carries no camera of its own and should open framed: a share link. */
  requestFit: () => void
  /** TEST HOOK (#643) — the app opens a file through `importFile`; unit tests
   *  and e2e (`importGraph`, through the dev bridge) open one here,
   *  synchronously. The same `fileOpenOptions` as `importFile`, without its
   *  Workspace restore. A document boundary (#334); returns the file's
   *  `recommendedRunConfig` (if any) for the caller to apply — its lock is
   *  already applied */
  loadJSON: (text: string) => RecommendedRunConfig | undefined
  exportJSON: (recommendedRunConfig?: RecommendedRunConfig) => string
  /** loop-model/3 (SEMANTICS-M3.md §M3-1) — replace the kinds table: one undo
   *  entry, one `simulationRev` bump (a conserved kind can refuse the run).
   *  The first non-empty table promotes the document to `loop-studio/graph/3`,
   *  one-way; an emptied table leaves the version where it is. */
  setKinds: (kinds: readonly ResourceKindDecl[]) => void
  /** loop-model/4 (SEMANTICS-M4.md §M4-3) — replace the step length (or clear
   *  it): one undo entry, one `simulationRev` bump (a per-time field's engine
   *  value depends on it). A declaration promotes the document to
   *  `loop-studio/graph/4`, one-way. The caller has already shown the §M4-4
   *  impact (the Converters whose verdict changes) and holds the consent. */
  setTime: (time: DocTime | undefined) => void
  /** SEMANTICS-R15.md §R15-3 — the reader's own "I checked the phases and the
   *  timetables": takes the `unchecked` mark off every phase. One undo entry and
   *  no `simulationRev` bump (a phase is nothing the run reads, so a run under
   *  way goes on). Returns whether anything changed: `false` while the edit lock
   *  is on, and when no phase is marked. */
  confirmPhasesChecked: () => boolean
  /** loop-model/5 — replace the document's timetables: one undo entry, one
   *  `simulationRev` bump. A table promotes the document to `loop-studio/graph/5`,
   *  one-way. */
  setTimetables: (timetables: readonly Timetable[]) => void
  /** loop-model/6 — set a Converter's run rule, or remove it with `null`: one undo entry
   *  per field, one `simulationRev` bump. The first rule promotes the document to
   *  `loop-studio/graph/6`, one-way. The caller hands a rule `readRunRule` accepts, so a
   *  document never holds one that would refuse its own file. */
  setRunRule: (id: string, rule: RunRule | null) => void
  /** §M6-9 — a Pool's unit change with the rules that read in that unit, re-expressed by
   *  the caller: one undo entry, so the Pool and its rules never part. */
  changePoolUnit: (id: string, patch: Record<string, unknown>, rules: readonly { stage: string; rule: RunRule }[]) => void
}

let saveTimer: ReturnType<typeof setTimeout> | undefined

// The lightweight loop-revision/1 project *header* (or null) that autosaves in
// the SAME `localStorage` record as the graph — one atomic write, so a graph
// and its project lineage can never come from two different moments
// (SEMANTICS-R.md review round 2). `projectStore` is the only writer, via
// `setAutosaveProjectHeader`; graphStore just carries the opaque value.
let autosaveProjectHeader: unknown = null

// The CURRENT Timeline visible-series selection (simStore, UI-only) rides in the
// SAME autosave record as the graph — the only `recommendedRunConfig` slice that
// survives a `localStorage` restore (serialize.ts), so a plain reload restores
// the selection instead of falling back to "every series shown, no collapse".
// This is reload state, not a reinterpretation of the file-level field.
// `simStore` is the only writer, via `setAutosaveTimelineSeries`; graphStore
// just carries the value so its own graph-edit saves don't drop it. Seeded from
// the boot record below. `'auto'` ⇒ the record carries no field.
let autosaveTimelineSeries: TimelineSeries = 'auto'

/** Set (or clear with `null`) the project header persisted alongside the graph,
 *  and flush it immediately with the current graph in one write. Called by
 *  `projectStore` on commit / open / clear. */
export function setAutosaveProjectHeader(header: unknown): void {
  autosaveProjectHeader = header ?? null
  writeAutosaveNow()
}

/** Persist the Timeline visible-series selection into the autosave record and
 *  flush it immediately with the current graph in one write (mirrors
 *  `setAutosaveProjectHeader`). Called by `simStore` on every legend toggle /
 *  `setTimelineSeries`, so the choice survives a plain reload even with no
 *  intervening graph edit. `'auto'` clears the field; `'all'` writes it. */
export function setAutosaveTimelineSeries(ts: TimelineSeries): void {
  autosaveTimelineSeries = Array.isArray(ts) ? [...ts] : ts
  writeAutosaveNow()
}

/** Seed the Timeline selection for a document being LOADED — updates what the
 *  next autosave will carry WITHOUT flushing a write of its own. The load
 *  itself (`loadDoc` → `persist()`) already schedules the debounced graph save,
 *  and that save picks this value up; an extra immediate write here is exactly
 *  what `docs/timeline-series-contract.md` §3.2 forbids ("loading or resolving
 *  `timelineSeries` must not cause an additional immediate autosave"). USER
 *  actions go through `setAutosaveTimelineSeries`, where the flush is right. */
export function seedAutosaveTimelineSeries(ts: TimelineSeries): void {
  autosaveTimelineSeries = Array.isArray(ts) ? [...ts] : ts
}

/** #878 (reviewer's decision, 2026-12-13) — `simStore` registers how a NEW, empty document puts its
 *  shown Timeline choice back to automatic (this store cannot import `simStore`: it imports this one).
 *  `newGraph` calls it after resetting its own copy, with no write of its own: `newGraph`'s autosave
 *  carries `auto` (no field), the §3.2 rule the load paths follow. Setting `auto` twice is the same as
 *  once. Unregistered (a bare store in a unit test) ⇒ only this store's copy is reset. */
let newDocumentTimelineSeriesSink: (() => void) | null = null
export function setNewDocumentTimelineSeriesSink(fn: (() => void) | null): void {
  newDocumentTimelineSeriesSink = fn
}

/** The raw project header from the last autosave record — read once by
 *  `projectStore` on boot, from the record the stores share (#637). */
export function bootProjectHeader(): unknown {
  return bootRecord()?.project ?? null
}

/** The Timeline visible-series selection from the last autosave record — read
 *  once by `simStore` to seed its initial `timelineSeries`. `'auto'` when the
 *  record is absent / has no `timelineSeries`. */
export function bootTimelineSeries(): TimelineSeries {
  return autosaveTimelineSeries
}

// The undo history carries opaque per-frame "sidecars" alongside the graph.
// `projectStore` registers one (the loop-revision/1 project header lineage,
// SEMANTICS-R.md §R7.3); LGR Slice 5 (`SEMANTICS-R5.md` / §SF11) registers a
// second (the saved manual `frameStore.frames`), so a single undo / redo
// restores the graph AND its saved frames together. Each is a `get`/`set`
// pair — not store state, no re-renders.
type Sidecar = { get: () => unknown; set: (h: unknown) => void }
/** LGR Slice 5 + §TLO12 — the frame sidecar also exposes a label-only remap so
 *  a locale switch can retitle the live frames without a `loadFrames` (which
 *  would reset selection / tool / ordinal). */
type FrameSidecar = Sidecar & {
  relabel: (titles: Readonly<Record<string, string>>) => void
  /** #877 — the undo / redo restore: like `set`, but a selected frame that is still in the
   *  restored set stays selected (an undo / redo is not a document load, §SF6) */
  restore: (snap: unknown) => void
}
let projectSidecar: Sidecar | null = null
let frameSidecar: FrameSidecar | null = null
/** `loop-revision/8` (SEMANTICS-R8.md) — the saved data-import source records
 *  sidecar, registered by the (Phase 1B) data-import store, same shape /
 *  purpose as `frameSidecar`. No `relabel`: these records hold user-typed /
 *  spreadsheet-sourced text, never an app-authored template label a locale
 *  switch would retitle. */
let dataImportSidecar: Sidecar | null = null
export function setHistorySidecar(s: Sidecar | null): void {
  projectSidecar = s
}
/** LGR Slice 5 — `frameStore` registers its saved-frames snapshot/restore pair
 *  (plus the §TLO12 `relabel`) here so a graph undo / redo carries the frames
 *  with it (§SF11) and a locale switch can retitle them. */
export function setFrameHistorySidecar(s: FrameSidecar | null): void {
  frameSidecar = s
}
/** `loop-revision/8` — the data-import store registers its saved-records
 *  snapshot/restore pair here so a graph undo / redo carries them with it,
 *  mirroring `setFrameHistorySidecar`. */
export function setDataImportHistorySidecar(s: Sidecar | null): void {
  dataImportSidecar = s
}
// Issue #334 — the Canvas edit lock (docs/canvas-edit-lock.md). This store
// cannot import `uiStore` (uiStore → mcStore → graphStore would be a cycle), so
// `editPolicy.ts` registers here, the way the history sidecars do: the guard
// that blocks every user edit while the canvas is locked, and the sink a
// document replacement writes the new document's lock through. Unregistered (a
// bare store in a unit test) ⇒ nothing is blocked and nothing is written.
let editGuard: () => boolean = () => false
let documentLockSink: ((locked: boolean) => void) | null = null
export function setEditGuard(fn: (() => boolean) | null): void {
  editGuard = fn ?? (() => false)
}
export function setDocumentLockSink(fn: ((locked: boolean) => void) | null): void {
  documentLockSink = fn
}
// issue #392 A — "another document" (New, a Template, a pasted graph, a file,
// a share link, a Workspace) also ends the open PROJECT: `projectStore`
// registers its `clear` here, so the chip, the next Export's lineage and the
// autosaved header agree with the record (`dropProjectHeader` alone nulled
// only what autosave writes, and the store kept showing the old revision).
// A revision Apply (`loadDoc` mode `apply`) is an edit of THIS document and
// does not fire it. Unregistered (a bare store in a unit test) ⇒ no-op.
let documentBoundarySink: (() => void) | null = null
export function setDocumentBoundarySink(fn: (() => void) | null): void {
  documentBoundarySink = fn
}
/** true while the edit lock blocks user edits; `frameStore` and `projectStore`
 *  ask before their own document changes */
export function isEditBlocked(): boolean {
  return editGuard()
}
/** select one node or one connection (or nothing) from outside the canvas, as
 *  a click on it does: the store's selection, and each element's own
 *  `selected` mark through the same `select` changes the canvas sends. Never
 *  React Flow's `setNodes` / `setEdges`: their elements are the canvas's DRAWN
 *  ones, which carry display-only state (Focus mode's `lgr-deemph` class, a
 *  filter's `hidden`), and the `replace` changes they send write that state
 *  into the document's elements (2026-10-20: a node picked from the left list
 *  under Focus stayed faded, also after Focus was turned off) */
export function selectOnly(target: { node?: string; edge?: string }): void {
  const g = useGraphStore.getState()
  g.setSelection(target.node ?? null, target.edge ?? null)
  const nodeChanges = g.nodes.filter((n) => !!n.selected !== (n.id === target.node)).map((n) => ({ id: n.id, type: 'select' as const, selected: n.id === target.node }))
  if (nodeChanges.length) g.onNodesChange(nodeChanges)
  const edgeChanges = useGraphStore.getState().edges.filter((x) => !!x.selected !== (x.id === target.edge)).map((x) => ({ id: x.id, type: 'select' as const, selected: x.id === target.edge }))
  if (edgeChanges.length) g.onEdgesChange(edgeChanges)
}
/** #334 — a React Flow `replace` change that differs from the current element
 *  ONLY in `selected` (what `setNodes((ns) => ns.map(n => ({ ...n, selected })))`
 *  produces): a selection, which the edit lock lets through */
function selectionOnlyReplace(
  c: { type: string; id?: string; item?: unknown },
  current: readonly { id: string }[],
): boolean {
  if (c.type !== 'replace' || !c.item) return false
  const cur = current.find((x) => x.id === c.id) as Record<string, unknown> | undefined
  if (!cur) return false
  const next = c.item as Record<string, unknown>
  const keys = new Set([...Object.keys(cur), ...Object.keys(next)])
  keys.delete('selected')
  for (const k of keys) if (!Object.is(cur[k], next[k])) return false
  return true
}
// (2026-10: the bundle also carried `m`, the bundled-module label tracking,
// until the bundled modules were removed.)
type SidecarBundle = { p: unknown; f: unknown; d: unknown }
const sidecarNow = (): SidecarBundle => ({
  p: projectSidecar?.get() ?? null,
  f: frameSidecar?.get() ?? null,
  d: dataImportSidecar?.get() ?? null,
})
const restoreSidecar = (sc: unknown): void => {
  const b = (sc ?? { p: null, f: null, d: null }) as SidecarBundle
  // `frameSidecar`/`dataImportSidecar` first: `projectSidecar.set` (via
  // `projectStore`'s own `persist()`) synchronously flushes an autosave
  // write immediately, reading `liveFrames()`/`liveDataImports()` at that
  // instant AND cancelling the debounced `persist()` timer already
  // scheduled by this same undo/redo -- restoring project last ensures that
  // immediate flush sees the fully-restored frames/data-imports rather than
  // a stale pre-restore value that then never gets corrected.
  frameSidecar?.restore(b.f ?? null)
  dataImportSidecar?.set(b.d ?? null)
  projectSidecar?.set(b.p ?? null)
}
/** SEMANTICS-R.md §R2 — a committed `Export → Project revision` that moved
 *  the session to another revision is the baseline of the WHOLE history, the
 *  entries taken before it included: "undo/redo never moves the `revisionId`
 *  (it moves content, which then re-derives `dirty` against the unchanged
 *  baseline)". Every entry carries the project header of its moment, which is
 *  what lets one Undo take back an Apply, graph and header (§R7.3). The export
 *  wrote no entry and left the older headers in the ones it found, so Ctrl+Z
 *  after an export put the session back on the revision before it: a plain
 *  document lost its project (and the next export began another one), an open
 *  revision went back to its parent (and the next export was a sibling of the
 *  file just written). Redo did the same from an entry undone before the
 *  export. `projectStore.commitRevisionExport` calls this with the header it
 *  committed; frames and data imports in the entries are left as they are. */
export function rebaseHistoryOnProjectHeader(header: unknown): void {
  const { past, future } = useGraphStore.getState()
  if (!past.length && !future.length) return
  const onto = (e: HistoryEntry): HistoryEntry => ({
    ...e,
    sidecar: { ...((e.sidecar ?? { p: null, f: null, d: null }) as SidecarBundle), p: header },
  })
  useGraphStore.setState({ past: past.map(onto), future: future.map(onto) })
}
/** LGR Slice 5 — the live saved manual frames, for `serialize` / autosave. The
 *  `frameStore` snapshot is already `SavedFrame`-shaped (id / label / rect /
 *  color; no `n`). `undefined` when no frames or before `frameStore` registers. */
const liveFrames = (): readonly SavedFrame[] | undefined => {
  const f = frameSidecar?.get()
  return Array.isArray(f) && f.length > 0 ? (f as SavedFrame[]) : undefined
}
/** `loop-revision/8` — the live saved data-import source records, for
 *  `serialize` / autosave, mirroring `liveFrames`. */
const liveDataImports = (): readonly ImportSourceTable[] | undefined => {
  const d = dataImportSidecar?.get()
  return Array.isArray(d) && d.length > 0 ? (d as ImportSourceTable[]) : undefined
}

/** #628 — the whole live document, as one value: what the autosave record, an
 *  Export, a Workspace file and a revision's or a proposal's content are made
 *  of. The graph's own fields, plus the saved frames and data-import records
 *  through their sidecars (`undefined` when there are none, or before their
 *  store registers; every writer reads that as no key). Code that needs only the
 *  model (the engine, a module, the Apply diagnostics) reads those fields
 *  itself: it must not be handed frames, data imports or phases. */
export type LiveDocument = Pick<GraphStore, 'nodes' | 'edges' | 'modelVersion' | 'kinds' | 'time' | 'timetables' | 'phases'> & {
  frames: readonly SavedFrame[] | undefined
  dataImports: readonly ImportSourceTable[] | undefined
}
export function liveDocument(): LiveDocument {
  const g = useGraphStore.getState()
  return {
    nodes: g.nodes,
    edges: g.edges,
    modelVersion: g.modelVersion,
    frames: liveFrames(),
    dataImports: liveDataImports(),
    kinds: g.kinds,
    time: g.time,
    timetables: g.timetables,
    phases: g.phases,
  }
}

/** THE autosave write: the live document + project header + Timeline series,
 *  one `localStorage` record. Cancels any
 *  pending debounced write (it would only rewrite the same state) and reports
 *  the outcome to `autosaveStore` — a refused write (storage quota, storage
 *  blocked) is a visible, persistent state, never a silent skip (audit ①-4). */
function writeAutosaveNow(opts: { after?: AfterDataChange } = {}): void {
  clearTimeout(saveTimer)
  saveTimer = undefined
  if (autosaveStopped) return // #898 — see `stopAutosaveAfterError`
  // #818 part C — another tab is about to reset or delete (or this one is, and
  // waits for the others): nothing is written now. The save is not kept as a
  // text either: when the wait is over and nothing happened, `resumeAutosave`
  // writes the document as it is then, through the same check as ever.
  if (storageSession.writesHeld()) {
    waitingSave = { ...waitingSave, ...opts }
    return
  }
  useAutosaveStore.getState().report(saveToStorage(liveDocument(), autosaveOptions()), opts)
}
/** #818 part C — a save that came while this page's writes were held back */
let waitingSave: { after?: AfterDataChange } | null = null
/** #898 — set once the page stopped on a render error (`stopAutosaveAfterError`) */
let autosaveStopped = false
/** #898 (Lumi, 2026-12-14: D2) — the root error screen took the page. A render error may come from a value in the
 *  stores that cannot be drawn, and nothing in the error says whether the document is still sound, so the save
 *  that the last change started is dropped, a save that waited for a hold is dropped, and no save is made from
 *  this page again: not by a later change, not on `pagehide` or when the tab is hidden (`flushAutosave`), not when
 *  a hold ends (`resumeAutosave`). The record stays the last one successfully written. The changes made since that
 *  save — one still waiting on the debounce, and every change while saves were held or refused — are only in the
 *  open page; the error screen's "Save a copy" writes them to a file. */
export function stopAutosaveAfterError(): void {
  autosaveStopped = true
  clearTimeout(saveTimer)
  saveTimer = undefined
  waitingSave = null
}
/** #818 part C — the wait is over and nothing happened: the save that waited
 *  is made now. A no-op when none waited, and while writes are still held. */
export function resumeAutosave(): void {
  if (waitingSave === null || storageSession.writesHeld()) return
  const opts = waitingSave
  waitingSave = null
  writeAutosaveNow(opts)
}
/** #879 (reviewer's decision, 2026-12-13) — is a save of this page waiting, unwritten, because its
 *  writes are held for another tab's reset or deletion (or its own, while it waits for the others)?
 *  Read at the moment it is asked: a debounced save still pending is tried first, and while writes
 *  are held that parks it, so it counts. `false` once the hold is over (the save that waited has been
 *  written, or the port was closed because the reset or deletion was made). A parked save with nothing
 *  of this page's own in it (a selection, a re-render: the text this page last read or wrote) would
 *  write nothing, so it does not count (`wouldSaveOwnChange`, the rule `saveToStorage` goes by). The
 *  leave question asks on it (`installLossWarning`); nothing is written or kept while the hold lasts. */
export function hasParkedSave(): boolean {
  if (!storageSession.writesHeld()) return false
  flushAutosave()
  if (waitingSave === null) return false
  return wouldSaveOwnChange(liveDocument(), autosaveOptions())
}
/** #818 part C — the record "Delete work data" leaves in the browser: an empty
 *  diagram with nothing beside it, written out as the autosave writes one. */
export function emptyRecordText(): string {
  return autosaveText({ nodes: [], edges: [], modelVersion: 1, frames: undefined, dataImports: undefined, kinds: [], time: undefined, timetables: [], phases: [] })
}
/** the project header and Timeline series the autosave writes beside the document */
const autosaveOptions = () => ({
  project: withLabelLayout(autosaveProjectHeader, useGraphStore.getState().recordLabels),
  timelineSeries: autosaveTimelineSeries,
})

/**
 * #795 — the Import review's question: is it certain, right now, that this
 * browser has no room for the record this Import would make? A dry run: the
 * same commit the Import makes (`buildImportCommit`, with the ids it makes
 * handed back, so the real commit numbers its ids the same way), written out
 * as the autosave would write it (`autosaveText`), set against the record the
 * browser holds now — the old record's room counts as free for its
 * replacement. When the record grows, the probe key is written with exactly
 * that growth and removed (`storagePort.probeRoom`); the saved record and every
 * other key are not touched.
 *
 * `true` only when the browser itself refused the probe for lack of room. A
 * probe that fits says nothing: another tab can take the room before the
 * Import is pressed, and the answer is never "it will be saved". A personal
 * browser only, and not while the record is held (#420); any error is `false`.
 */
export function importStorageShort(plan: ValidatedImportPlan, placement: PlacementChoice): boolean {
  return shortOfRoomFor(() => {
    const g = useGraphStore.getState()
    const existingFrames = (frameSidecar?.get() as SavedFrame[] | null) ?? []
    const existingTables = (dataImportSidecar?.get() as ImportSourceTable[] | null) ?? []
    const built = buildImportCommit(plan, placement, { nodes: g.nodes, edges: g.edges }, existingFrames, existingTables)
    if (!built.ok) return null
    // the document `commitDataImport` would leave, read the way `liveDocument` reads it
    const frames = built.createdFrames.length ? [...existingFrames, ...built.createdFrames] : existingFrames
    const tables = [...existingTables, ...built.tables]
    return {
      nodes: [...g.nodes, ...built.createdNodes],
      frames: frames.length > 0 ? frames : undefined,
      dataImports: tables.length > 0 ? tables : undefined,
    }
  })
}

/**
 * #795 — the refresh wizard's question when Refresh is pressed: is it certain,
 * right now, that this browser has no room for the record this refresh would
 * make, with the choices made and the origin its new Parameters are placed
 * from? The same dry run as `commitRefresh` (`buildRefreshCommit`, its ids
 * handed back), measured and probed as `importStorageShort` does. A refresh
 * whose record does not grow (rows deleted, values only) is not probed.
 */
export function refreshStorageShort(plan: RefreshDiffPlan, resolution: RefreshResolution, newNodeOrigin: XY): boolean {
  return shortOfRoomFor(() => {
    const g = useGraphStore.getState()
    const existingFrames = (frameSidecar?.get() as SavedFrame[] | null) ?? []
    const existingTables = (dataImportSidecar?.get() as ImportSourceTable[] | null) ?? []
    const built = buildRefreshCommit(existingTables, plan, resolution, { nodes: g.nodes, edges: g.edges }, g.modelVersion, newNodeOrigin, existingFrames)
    if (!built.ok) return null
    // the document `commitRefresh` would leave: the same node and table replacement
    const updatedById = new Map(built.updatedNodes.map((n) => [n.id, n]))
    const removedIds = new Set(built.removedNodeIds)
    const updatedTableById = new Map(built.updatedTables.map((t) => [t.sourceTableId, t]))
    const tables = existingTables.map((t) => updatedTableById.get(t.sourceTableId) ?? t)
    return {
      nodes: [...g.nodes.filter((n) => !removedIds.has(n.id)).map((n) => updatedById.get(n.id) ?? n), ...built.createdNodes],
      dataImports: tables.length > 0 ? tables : undefined,
    }
  })
}

/**
 * #843 — what the refresh review says about names: the same dry run as
 * `commitRefresh` with the choices made so far, so it lists exactly the names
 * Commit refresh changes (in this table and in a table that reads names from
 * it) and counts the names the person wrote that it keeps. `null` when that
 * commit would be refused; the refusal is told when Commit refresh is pressed.
 */
export function refreshLabelPreview(
  plan: RefreshDiffPlan,
  resolution: RefreshResolution,
  newNodeOrigin: XY,
): { changes: RefreshLabelChange[]; keptCount: number } | null {
  const g = useGraphStore.getState()
  const existingFrames = (frameSidecar?.get() as SavedFrame[] | null) ?? []
  const existingTables = (dataImportSidecar?.get() as ImportSourceTable[] | null) ?? []
  const built = buildRefreshCommit(existingTables, plan, resolution, { nodes: g.nodes, edges: g.edges }, g.modelVersion, newNodeOrigin, existingFrames)
  return built.ok ? { changes: built.labelChanges, keptCount: built.labelsKeptNodeIds.length } : null
}

/** #795 — the shared check behind both questions: `next` builds, as a dry run
 *  with its ids handed back, the parts of the live document a commit would
 *  change (`null` when the commit would be refused); the record it would make is
 *  set against the record held now, and only a growth is probed. `true` only
 *  when the browser refused the probe for lack of room. A personal browser
 *  only, and not while the record is held (#420); any error is `false`. */
function shortOfRoomFor(next: () => Partial<LiveDocument> | null): boolean {
  if (storageSession.mode() !== 'personal' || storageSession.isWorkHeld()) return false
  try {
    const parts = withIdsUnconsumed(next)
    if (parts === null) return false
    const text = autosaveText({ ...liveDocument(), ...parts }, autosaveOptions())
    const stored = storagePort.getItem(STORAGE_KEY)
    const growth = stored === null ? STORAGE_KEY.length + text.length : text.length - stored.length
    if (growth <= 0) return false
    return storagePort.probeRoom(growth) === 'no-room'
  } catch {
    return false
  }
}

/** issue #344 step 3 (§ER15.1) — the Project header of the autosave carries the
 *  label rule explicitly: `labelLayoutVersion` 0 = the record's own (legacy
 *  Curved labels), 1 = the current placement. Only a document with a header can
 *  hold the record rule; an ordinary document never gets the key. */
export const LABEL_LAYOUT_VERSION = 1
export function bootRecordLabels(header: unknown): boolean {
  if (!header || typeof header !== 'object') return false
  const h = header as { role?: unknown; labelLayoutVersion?: unknown }
  if (h.role === 'proposal') return false
  return h.labelLayoutVersion !== LABEL_LAYOUT_VERSION
}
function withLabelLayout(header: unknown, recordLabels: boolean): unknown {
  if (!header || typeof header !== 'object') return header
  return { ...(header as Record<string, unknown>), labelLayoutVersion: recordLabels ? 0 : LABEL_LAYOUT_VERSION }
}

/** Write the pending debounced autosave RIGHT NOW, if there is one. Called on
 *  `pagehide` and when the tab goes hidden: the 400 ms debounce otherwise
 *  loses an edit made just before a close / reload / app switch (reproduced:
 *  an edit 150 ms before a reload was gone). A no-op when nothing is pending. */
export function flushAutosave(): void {
  if (saveTimer !== undefined) writeAutosaveNow()
  // #879 — and a save that waited for a hold now over but was not resumed yet is written too (a
  // no-op when none waited, and while writes are still held: a held save is never written here)
  resumeAutosave()
}

/** Issue #297 — write the live document NOW, pending or not: the first write
 *  of a session that just became personal (the person confirmed that the open
 *  diagram is to be saved in this browser), and the seed of a temporary
 *  session that took the open diagram along. */
export function persistNow(): void {
  writeAutosaveNow()
}

/** #818 — start-up, every store in place: the text this page's document is
 *  written as, before the person changed anything. A later save that would
 *  write exactly this text has nothing of this page's own in it, so a record
 *  another tab saved meanwhile is left alone without a word. Called once by
 *  `startApp`; a temporary session keeps no such text. */
export function markAutosaveBaseline(): void {
  if (storageSession.mode() !== 'personal') return
  try {
    noteOwnWorkText(autosaveText(liveDocument(), autosaveOptions()))
  } catch {
    /* a document that cannot be written out has no baseline: the record's own text counts */
  }
}

/** #891 — start-up, after the baseline: the app started from the over-limit
 *  record the person accepted on the recovery screen ("Open without the last
 *  tables" / "… the rows past the limit"), whose confirmation says the saved
 *  diagram is then replaced. Write it once, now, through the save every edit
 *  takes: writes held for another tab wait and resume as any save does, a
 *  refused write is reported as any refusal is, and a record another tab wrote
 *  since this page read it is left alone (the #818 check). Nothing when the app
 *  started from anything else, and never in a temporary session. No history
 *  entry and no change of the document. Before this, the record was replaced
 *  only by the first save, and a document with no nodes had none until an edit
 *  (a reload showed the recovery screen again). */
export function saveAcceptedOverLimitRecord(): void {
  if (storageSession.mode() !== 'personal' || !openedAcceptedOverLimitRecord()) return
  writeAutosaveNow()
}

/** #818 — the person confirmed that THIS page's diagram replaces the record
 *  another tab saved, having been shown `expected` (and offered its download).
 *  The record is read again first, and only when it is still exactly `expected`
 *  is the live document written now, like any save.
 *
 *  #819 review — when it is not, NOTHING is written and no save is tried: a save
 *  tried here went through whenever the record had meanwhile gone back to the
 *  text this page last knew, and replaced a record the person was not shown in
 *  the question. The notice is told what the read found instead: another
 *  record (`'changed-again'`: the refusal stands, and the notice says nothing
 *  was replaced), no record (`removed`), or one this build cannot read (`held`)
 *  — the last two as `'failed'`, with the notice in that refusal's own words.
 *  The page stays in conflict until the person asks again with what is there. */
export function replaceStoredRecord(expected: string): 'replaced' | 'changed-again' | 'failed' {
  const accepted = acceptStoredWorkText(expected)
  if (!accepted.ok) {
    useAutosaveStore.getState().report(accepted)
    return accepted.reason === 'changed' ? 'changed-again' : 'failed'
  }
  writeAutosaveNow()
  const now = useAutosaveStore.getState()
  if (!now.failed) return 'replaced'
  // the record changed between the read above and the save's own read
  return now.reason === 'changed' ? 'changed-again' : 'failed'
}

/** #818 — the saved record to show the person who asks to replace it: its exact
 *  text, for the download and for the check at the confirmation. `null` when
 *  there is nothing that can be offered for replacement — no record, or one this
 *  build cannot read (#819 review) — and the notice then says which, from the
 *  read alone: no save is tried to find out. */
export function storedRecordToReplace(): string | null {
  const now = inspectStoredWork()
  if (now.ok) return now.text
  useAutosaveStore.getState().report(now)
  return null
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // `pagehide` fires for a close, a reload and a navigation (also on iOS,
  // where `beforeunload` does not); the hidden transition covers a mobile
  // app switch that never comes back. Both are allowed a synchronous
  // localStorage write.
  window.addEventListener('pagehide', flushAutosave)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAutosave()
  })
}

// ── connection shapes (issue #344 step 3, SEMANTICS-R10.md) ────────────────

export type EdgeRouting = { route?: 'orthogonal' | 'straight'; waypoints?: { x: number; y: number }[] }

/** the edges with `id`'s routing replaced, keys trailing as the reader writes
 *  them; null when nothing changes. Bend points are kept only beside
 *  `"orthogonal"` (R10-INV-3). */
function withRouting(edges: LoopEdge[], id: string, r: EdgeRouting): LoopEdge[] | null {
  const e = edges.find((x) => x.id === id)
  if (!e || !e.data) return null
  const { route: _r, waypoints: _w, accent, ...rest } = e.data as LoopEdgeData & EdgeRouting & { accent?: unknown }
  const wps = r.route === 'orthogonal' && r.waypoints && r.waypoints.length > 0 ? r.waypoints.map((p) => ({ x: p.x, y: p.y })) : undefined
  // `normalizeEdge`'s order: … route, waypoints, accent
  const data = {
    ...rest,
    ...(r.route ? { route: r.route } : {}),
    ...(wps ? { waypoints: wps } : {}),
    ...(accent !== undefined ? { accent } : {}),
  } as LoopEdgeData
  if (JSON.stringify(data) === JSON.stringify(e.data)) return null
  return edges.map((x) => (x.id === id ? { ...x, data } : x))
}

// ── save boundary (SEMANTICS of an undo step) ───────────────────────────────
// One history entry per discrete action. Continuous actions coalesce: a node
// drag is one entry; rapid edits to the same field of the same node or
// connection are one entry while each follows the last within COALESCE_MS.
// Selection and simulation never create history.
const COALESCE_MS = 600
const HISTORY_MAX = 100

// #420 (Lumi, 2026-10-31) — the coalescing tag of a data edit is the ONE field
// it changed: confirming another field is another action, however soon after.
// A call that changes several fields at once is one action and one entry of
// its own (''), and one that changes nothing does nothing at all (null: the
// callers return before any state change, run reset or save). A field
// that only ever changes WITH another one rides on it: the first keystroke of
// a hand edit on an auto-composed Parameter label also clears
// `labelAutoComposed`, and is still typing the label.
const RIDES_ON: Record<string, string> = { labelAutoComposed: 'label' }
function fieldTag(prefix: string, id: string, changed: string[]): string | null {
  const own = changed.filter((k) => !(RIDES_ON[k] !== undefined && changed.includes(RIDES_ON[k])))
  if (own.length === 0) return null
  return own.length === 1 ? `${prefix}:${id}:${own[0]}` : ''
}

// docs/flow-colour-and-compact-nodes.md FC-2.4 — a flow colour is not a model
// change: setting, removing, undoing or redoing one never resets the run.
const accentOf = (data: unknown): unknown => (data as { accent?: unknown } | undefined)?.accent
// SEMANTICS-R12.md — a node's icon is just as visual: setting, removing,
// undoing or redoing one never resets the run either.
// #619 item 1 — and a name (SEMANTICS-W.md §W3): `label`, and the imported
// Parameter's `labelAutoComposed`, which a hand rename clears. The node data
// keys whose change keeps the run, in an edit and in its Undo / Redo alike.
const RUN_KEEPING_NODE_KEYS: ReadonlySet<string> = new Set(['label', 'labelAutoComposed', 'accent', 'icon'])
const without = (data: unknown, keys: ReadonlySet<string> | readonly string[]): string => {
  if (!data || typeof data !== 'object') return JSON.stringify(data)
  const rest = { ...(data as Record<string, unknown>) }
  for (const k of keys) delete rest[k]
  return JSON.stringify(rest)
}
/** Do the two history snapshots differ in NOTHING the engine reads? True for
 *  decoration-only differences (a flow colour; issue #344 step 3 added a
 *  connection's shape and bend points, `route` / `waypoints`, SEMANTICS-R10.md
 *  R10-INV-2; §ER18 a side), for node positions only (a frame move carrying
 *  its nodes), and for two identical graphs (a frame rename / recolour /
 *  delete commits the same `nodes` / `edges`). Undo / redo then keep
 *  `simulationRev` — §SF11.3 promises that for every frame operation (issue
 *  #391: identical snapshots and position-only ones used to fall through to
 *  the bump). #619 item 1 — and for a rename: a node's `label` and
 *  `labelAutoComposed` are not engine input (SEMANTICS-W.md §W3). */
export function onlyDecorationDiffers(
  a: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion: ModelSemanticsVersion; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[] },
  b: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion: ModelSemanticsVersion; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[] },
): boolean {
  // §ER18 — and a connection's sides (`ports`, cosmetic in SEMANTICS-R11.md):
  // undoing a side-only end move does not reset the run either
  return onlyCosmeticsDiffer(a, b, RUN_KEEPING_NODE_KEYS, ['accent', 'route', 'waypoints', 'ports'])
}

function onlyCosmeticsDiffer(
  a: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion: ModelSemanticsVersion; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[] },
  b: { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion: ModelSemanticsVersion; kinds?: readonly ResourceKindDecl[]; time?: DocTime; timetables?: readonly Timetable[] },
  nodeKeys: ReadonlySet<string>,
  edgeKeys: readonly string[],
): boolean {
  if (a.modelVersion !== b.modelVersion) return false
  // loop-model/3 — the kinds table is engine input (a conserved kind refuses
  // a run), so a table change is never decoration
  if (JSON.stringify(a.kinds ?? []) !== JSON.stringify(b.kinds ?? [])) return false
  // loop-model/4 — the step length scales every per-time field's engine value
  if (JSON.stringify(a.time?.step ?? null) !== JSON.stringify(b.time?.step ?? null)) return false
  // loop-model/5 — a table's points set what every step moves
  if (a.timetables !== b.timetables && JSON.stringify(a.timetables ?? []) !== JSON.stringify(b.timetables ?? [])) return false
  if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return false
  // a node's `position` is layout, not model (`simulationRev` never moves on
  // a drag), so it is not compared here either (#391)
  for (let i = 0; i < a.nodes.length; i++) {
    const p = a.nodes[i]!, q = b.nodes[i]!
    if (p === q) continue
    if (p.id !== q.id || p.type !== q.type) return false
    if (p.data === q.data) continue
    if (without(p.data, nodeKeys) !== without(q.data, nodeKeys)) return false
  }
  for (let i = 0; i < a.edges.length; i++) {
    const p = a.edges[i]!, q = b.edges[i]!
    if (p === q) continue
    if (
      p.id !== q.id || p.source !== q.source || p.target !== q.target ||
      (p.sourceHandle ?? null) !== (q.sourceHandle ?? null) || (p.targetHandle ?? null) !== (q.targetHandle ?? null)
    ) return false
    if (p.data === q.data) continue
    if (without(p.data, edgeKeys) !== without(q.data, edgeKeys)) return false
  }
  return true
}

/** docs/flow-colour-and-compact-nodes.md FC-5 — what a colour choice applies
 *  to: every node and edge React Flow marks `selected`; with none marked, the
 *  one `selectedNodeId` / `selectedEdgeId` the Inspector shows. The selection
 *  model itself is unchanged, and the flags never reach a document (`serialize`
 *  writes id, type, position and data only). */
export function accentTargets(s: {
  nodes: LoopNode[]
  edges: LoopEdge[]
  selectedNodeId: string | null
  selectedEdgeId: string | null
}): { nodeIds: string[]; edgeIds: string[] } {
  const nodeIds = s.nodes.filter((n) => n.selected).map((n) => n.id)
  const edgeIds = s.edges.filter((e) => e.selected).map((e) => e.id)
  if (nodeIds.length > 0 || edgeIds.length > 0) return { nodeIds, edgeIds }
  return {
    nodeIds: s.selectedNodeId != null && s.nodes.some((n) => n.id === s.selectedNodeId) ? [s.selectedNodeId] : [],
    edgeIds: s.selectedEdgeId != null && s.edges.some((e) => e.id === s.selectedEdgeId) ? [s.selectedEdgeId] : [],
  }
}
let lastTag = ''
let lastTagAt = 0

function makeSample(): Snapshot {
  return {
    nodes: [
      {
        id: 'sample-source',
        type: 'source',
        position: { x: 40, y: 150 },
        data: { ...defaultData('source'), label: 'Faucet' },
      },
      {
        id: 'sample-pool',
        type: 'pool',
        position: { x: 300, y: 130 },
        data: { ...defaultData('pool'), label: 'Gold', initial: 5 },
      },
      {
        id: 'sample-drain',
        type: 'drain',
        position: { x: 560, y: 150 },
        data: { ...defaultData('drain'), label: 'Upkeep' },
      },
    ],
    edges: [
      {
        id: 'sample-e1',
        source: 'sample-source',
        target: 'sample-pool',
        type: 'loop',
        data: { kind: 'resource', flow: '2' },
      },
      {
        id: 'sample-e2',
        source: 'sample-pool',
        target: 'sample-drain',
        type: 'loop',
        data: { kind: 'resource', flow: '1' },
      },
    ],
  }
}

/** docs/large-graph-readability.md §LGR12.3 — how many nodes carry React
 *  Flow's `selected` flag. A primitive selector: a subscriber re-renders only
 *  when the COUNT changes, never on a node move. Shared by the desktop right
 *  column (DesktopInspector) and the mobile Inspector sheet. */
export const selectSelectedNodeCount = (s: { nodes: { selected?: boolean }[] }): number =>
  s.nodes.reduce((n, x) => n + (x.selected ? 1 : 0), 0)

export const useGraphStore = create<GraphStore>((set, get) => {
  const stored = bootRecord() // #637 — the record the four boot readers share
  const boot = normalizeGraph(stored ?? makeSample())
  const bootModelVersion: ModelSemanticsVersion = stored?.modelVersion ?? 1
  autosaveProjectHeader = stored?.project ?? null
  autosaveTimelineSeries = readTimelineSeries(stored?.recommendedRunConfig?.timelineSeries)

  const persist = () => {
    clearTimeout(saveTimer)
    if (autosaveStopped) return // #898 — the page stopped on an error: nothing is saved from it again
    saveTimer = setTimeout(writeAutosaveNow, 400)
  }
  /** any full-document swap starts with "no project"; a project-aware caller
   *  (`projectStore.openRevisionFromFile`) re-sets the header right after. */
  const dropProjectHeader = () => {
    autosaveProjectHeader = null
  }

  /** One-way latch: the first edit / undo / redo / structural change ends the
   *  "pristine sample" state for the rest of the session (SEMANTICS-U.md §U5.6). */
  const clearPristine = () => {
    if (get().pristineSample) set({ pristineSample: false })
  }

  /** Snapshot the CURRENT state into history before a mutation is applied. */
  /** issue #408 — the open node pointer-drag transaction, or null */
  let dragTx: { snapshot: HistoryEntry; positions: Map<string, XY> } | null = null
  /** issue #862 — the snapshots of the gestures that are open (the node drag's included); `gestureOpen` mirrors
   *  whether there is one */
  const openGestures = new Set<object>()
  const syncGestureOpen = () => {
    const open = openGestures.size > 0
    if (get().gestureOpen !== open) set({ gestureOpen: open })
  }
  /** close a gesture; true when it was open */
  const closeGesture = (snapshot: object): boolean => {
    const was = openGestures.delete(snapshot)
    syncGestureOpen()
    return was
  }

  const commit = (tag: string) => {
    const now = Date.now()
    const coalesce = tag !== '' && tag === lastTag && now - lastTagAt < COALESCE_MS
    lastTag = tag
    lastTagAt = now
    // 'remove' coalesces only within a single tick (node + cascaded edges),
    // never across two separate deletions.
    if (tag === 'remove') queueMicrotask(() => { if (lastTag === 'remove') lastTag = '' })
    clearPristine() // any edit / load / template — even a coalesced one — ends "pristine"
    if (coalesce) return
    const { nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels } = get()
    set({
      past: [...get().past, { nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels, sidecar: sidecarNow() }].slice(-HISTORY_MAX),
      future: [], // a fresh action discards the redo branch AND its sidecars
      canUndo: true,
      canRedo: false,
    })
  }

  /** Undo / redo end with nothing selected, on the canvas as in the Inspector,
   *  except a module insert's step (§MS3.5), which restores its own selection:
   *  a history entry keeps React Flow's `selected` flags as they were when it
   *  was taken, and restoring them would leave a mark the Inspector does not
   *  show (a click then changes nothing, Delete and the arrow keys act on it)
   *  or bring back an old selection. `ids` are the elements to flag; only an
   *  element whose flag changes is copied, and the flags are never
   *  serialized, so this is no document change. */
  const flaggedOnly = <T extends { id: string; selected?: boolean }>(xs: T[], ids: readonly string[]): T[] => {
    const want = new Set(ids)
    return xs.some((x) => !!x.selected !== want.has(x.id)) ? xs.map((x) => (!!x.selected === want.has(x.id) ? x : { ...x, selected: want.has(x.id) })) : xs
  }
  /** the selection undo / redo leave on a restored entry: the step's own
   *  (§MS3.5), ids kept only for elements that entry has, else none */
  const restoredSelection = (entry: HistoryEntry, sel: StepSelection | undefined) => {
    const nodeIds = sel ? sel.nodes.filter((id) => entry.nodes.some((n) => n.id === id)) : []
    const edgeIds = sel ? sel.edges.filter((id) => entry.edges.some((e) => e.id === id)) : []
    return {
      nodes: flaggedOnly(entry.nodes, nodeIds),
      edges: flaggedOnly(entry.edges, edgeIds),
      selectedNodeId: sel?.nodeId != null && nodeIds.includes(sel.nodeId) ? sel.nodeId : null,
      selectedEdgeId: sel?.edgeId != null && edgeIds.includes(sel.edgeId) ? sel.edgeId : null,
    }
  }

  /** Signal a simulation-relevant change (structure or node/edge data). */
  const bump = () => {
    clearPristine() // covers undo / redo / structural changes that skip `commit`
    set({ simulationRev: get().simulationRev + 1 })
  }

  /** Issue #334 — entering another document (New, a Template, a file, a share
   *  link, a Workspace, a project revision, Open proposal as document). The new
   *  document's lock is written first, once, as its FINAL value: a locked
   *  Template or file stays locked throughout, a document without one unlocks;
   *  there is no unlock-then-relock. Returns the history reset for the caller's
   *  one `set` of the new graph, so Undo can never cross into the previous
   *  document. One synchronous pass: nothing renders or autosaves in between. */
  const enterDocument = (canvasLocked: boolean) => {
    documentLockSink?.(canvasLocked)
    lastTag = ''
    dragTx = null // a drag cannot cross into the previous document
    openGestures.clear() // #862 — nor can a gesture: its snapshot is never pushed, and Undo is free again
    return { past: [], future: [], canUndo: false, canRedo: false, gestureOpen: false, pristineSample: false }
  }

  return {
    commitHistory: (tag) => commit(tag),
    notifyFrameChange: () => persist(),

    captureGestureSnapshot: () => {
      const { nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels } = get()
      const entry: HistoryEntry = { nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels, sidecar: sidecarNow() }
      openGestures.add(entry) // #862 — the gesture is open until it is pushed or released
      syncGestureOpen()
      return entry as unknown as GestureSnapshot
    },
    pushGestureEntry: (snapshot) => {
      // #862 — only an open gesture records: a snapshot released (a cancel), already pushed, or dropped by
      // entering another document is stale and never enters the history
      if (!closeGesture(snapshot)) return
      if (editGuard()) return // #334 — refused while the edit lock is on
      lastTag = '' // the next node drag / edit starts its own entry
      clearPristine()
      set({
        past: [...get().past, snapshot as unknown as HistoryEntry].slice(-HISTORY_MAX),
        future: [], // a fresh action discards the redo branch AND its sidecars
        canUndo: true,
        canRedo: false,
      })
    },
    releaseGestureSnapshot: (snapshot) => {
      closeGesture(snapshot) // #862 — a gesture that ends recording nothing; a second release does nothing
    },
    beginNodeDrag: () => {
      if (editGuard()) return // #334 — a refused drag opens no transaction
      if (dragTx) return // the node and selection start callbacks of one gesture: the first wins
      const { nodes } = get()
      dragTx = {
        snapshot: get().captureGestureSnapshot() as unknown as HistoryEntry, // #862 — opens the gesture
        positions: new Map(nodes.map((n) => [n.id, { x: n.position.x, y: n.position.y }])),
      }
    },
    endNodeDrag: () => {
      const tx = dragTx
      dragTx = null
      if (!tx) return // the second stop callback of one gesture, or a drag that never opened
      const moved = get().nodes.some((n) => {
        const p = tx.positions.get(n.id)
        return !!p && (p.x !== n.position.x || p.y !== n.position.y)
      })
      const snapshot = tx.snapshot as unknown as GestureSnapshot
      if (!moved) return get().releaseGestureSnapshot(snapshot) // back at the origin: no entry
      get().pushGestureEntry(snapshot) // one entry; refused under the lock
    },
    cancelNodeDrag: () => {
      const tx = dragTx
      dragTx = null
      if (!tx) return
      // a drag moves positions only: put back each node still there that is not where it started
      const back: Record<string, XY> = {}
      for (const n of get().nodes) {
        const p = tx.positions.get(n.id)
        if (p && (p.x !== n.position.x || p.y !== n.position.y)) back[n.id] = p
      }
      get().applyGesturePositions(back, {})
      get().releaseGestureSnapshot(tx.snapshot as unknown as GestureSnapshot)
    },
    applyGesturePositions: (positions, waypoints) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const nIds = Object.keys(positions)
      const eIds = Object.keys(waypoints)
      if (nIds.length === 0 && eIds.length === 0) return
      const cur = get()
      set({
        nodes: nIds.length
          ? cur.nodes.map((n) => {
              const p = positions[n.id]
              return p ? { ...n, position: { x: p.x, y: p.y } } : n
            })
          : cur.nodes,
        edges: eIds.length
          ? cur.edges.map((e) => {
              const wp = waypoints[e.id]
              if (!wp || !e.data) return e
              return { ...e, data: { ...e.data, waypoints: wp.map((q) => ({ x: q.x, y: q.y })) } as LoopEdgeData }
            })
          : cur.edges,
      })
      persist()
    },

    nodes: boot.nodes,
    edges: boot.edges,
    selectedNodeId: null,
    selectedEdgeId: null,
    simulationRev: 0,
    loadRev: 0,
    documentRev: 0,
    fitRev: 0,
    fitRequested: false,
    pendingInitialView: null,
    pristineSample: stored == null,
    modelVersion: bootModelVersion,
    kinds: stored?.kinds ?? [],
    time: stored?.time,
    timetables: stored?.timetables ?? [],
    phases: stored?.phases ?? [],
    // issue #344 step 3 (§ER15.1) — the autosaved Project header says which
    // label rule the document had; a header written before the key existed is
    // a record from before `loop-revision/10`. A proposal session is not
    // restored (its header is dropped at boot), so it never keeps the rule.
    recordLabels: bootRecordLabels(stored?.project),
    past: [],
    future: [],
    canUndo: false,
    canRedo: false,
    gestureOpen: false,

    undo: () => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      if (openGestures.size > 0) return // #862 — held while a gesture is open; the gesture's own entry comes first
      const { past, future, nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels } = get()
      if (!past.length) return
      const prev = past[past.length - 1]
      lastTag = ''
      set({
        ...restoredSelection(prev, prev.selection?.undo),
        modelVersion: prev.modelVersion,
        kinds: prev.kinds,
        time: prev.time,
        timetables: prev.timetables ?? [],
        phases: prev.phases ?? phases,
        recordLabels: prev.recordLabels ?? false,
        past: past.slice(0, -1),
        future: [{ nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels, sidecar: sidecarNow(), ...(prev.selection ? { selection: prev.selection } : {}) }, ...future].slice(0, HISTORY_MAX),
        canUndo: past.length > 1,
        canRedo: true,
      })
      // FC-2.4 / R10-INV-2 — undoing a flow colour, a shape or a bend point is not a model change
      if (onlyDecorationDiffers({ nodes, edges, modelVersion, kinds, time, timetables },prev)) clearPristine()
      else bump()
      persist()
      restoreSidecar(prev.sidecar) // restore the project header + saved frames this entry carried
    },

    redo: () => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      if (openGestures.size > 0) return // #862 — held while a gesture is open, as `undo`
      const { past, future, nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels } = get()
      if (!future.length) return
      const next = future[0]
      lastTag = ''
      set({
        ...restoredSelection(next, next.selection?.redo),
        modelVersion: next.modelVersion,
        kinds: next.kinds,
        time: next.time,
        timetables: next.timetables ?? [],
        phases: next.phases ?? phases,
        recordLabels: next.recordLabels ?? false,
        past: [...past, { nodes, edges, modelVersion, kinds, time, timetables, phases, recordLabels, sidecar: sidecarNow(), ...(next.selection ? { selection: next.selection } : {}) }].slice(-HISTORY_MAX),
        future: future.slice(1),
        canUndo: true,
        canRedo: future.length > 1,
      })
      // FC-2.4 / R10-INV-2 — redoing a flow colour, a shape or a bend point is not a model change
      if (onlyDecorationDiffers({ nodes, edges, modelVersion, kinds, time, timetables },next)) clearPristine()
      else bump()
      persist()
      restoreSidecar(next.sidecar) // restore the project header + saved frames this entry carried
    },

    onNodesChange: (all) => {
      // #334 — while locked, selection and size measurements still apply;
      // a move, add, remove or replace does not (a `replace` that only flips
      // `selected` — React Flow's `setNodes` from a panel's reveal — is a
      // selection, and passes)
      let changes = editGuard()
        ? all.filter((c) => c.type === 'select' || c.type === 'dimensions' || selectionOnlyReplace(c, get().nodes))
        : all
      // #905 — a removal waits while a gesture is open (the #862 gesture state, as Undo and Redo): deleting the
      // dragged node mid-drag left its drag without an end and recorded the mid-drag position
      if (openGestures.size > 0) changes = changes.filter((c) => c.type !== 'remove')
      if (changes.length === 0 && all.length > 0) return
      const dragging = changes.some((c) => c.type === 'position' && c.dragging)
      const settled = changes.some((c) => c.type === 'position' && c.dragging === false)
      // issue #344 §DL3 — a pointer drag lands by the smart guides' one
      // correction (§DL3.6: port row, centre / edges, grid; Alt = free), an
      // arrow-key move on the grid; the guides show where it went
      if (dragging || settled) {
        const s = snapDrag(changes, get().nodes, nodeSize)
        changes = s.changes
        if (s.guides) {
          if (dragSnap.active) useGuideStore.getState().show(s.guides, s.faint)
          else useGuideStore.getState().flash(s.guides)
        }
      }
      const removed = changes.some((c) => c.type === 'remove')
      // 'remove' tag: a node deletion and the connected-edge deletions React Flow
      // cascades arrive as separate calls in the same tick — coalesce them into
      // one history entry so a single undo brings the node AND its edges back.
      if (removed) commit('remove')
      else if (dragging) {
        // issue #408 — inside the Canvas's drag transaction the one entry is
        // pushed at the drop (endNodeDrag), so the 600 ms tag window no longer
        // splits a paused drag; the first move still ends "pristine". With no
        // transaction open (another path sends the same change) the
        // per-change commit stands.
        if (dragTx) clearPristine()
        else commit('move')
      }
      // #974 — a size measurement or a selection changes nothing the record holds (sizes and `selected` are not
      // written), so it schedules no save: opening the app, which measures every node, writes nothing. A batch with
      // any other change is saved as before, the measurement in it included.
      const saved = changes.some((c) => !(c.type === 'select' || c.type === 'dimensions' || selectionOnlyReplace(c, get().nodes)))
      set({ nodes: applyNodeChanges(changes, get().nodes) })
      if (removed) bump()
      if (settled) lastTag = '' // end of a drag gesture
      if (saved) persist()
    },

    onEdgesChange: (all) => {
      let changes = editGuard() ? all.filter((c) => c.type === 'select' || selectionOnlyReplace(c, get().edges)) : all // #334 — see onNodesChange
      if (openGestures.size > 0) changes = changes.filter((c) => c.type !== 'remove') // #905 — see onNodesChange
      if (changes.length === 0 && all.length > 0) return
      const removed = changes.some((c) => c.type === 'remove')
      if (removed) commit('remove')
      const saved = changes.some((c) => !(c.type === 'select' || selectionOnlyReplace(c, get().edges))) // #974 — see onNodesChange
      set({ edges: applyEdgeChanges(changes, get().edges) })
      if (removed) bump()
      if (saved) persist()
    },

    onConnect: (conn, kind) => {
      if (editGuard()) return { ok: false, reason: 'missing', end: 'source', node: conn.source ?? '' } // #334 — refused while the edit lock is on
      if (!conn.source || !conn.target) return { ok: false, reason: 'missing', end: conn.source ? 'target' : 'source', node: conn.source ?? conn.target ?? '' }
      // the workbench, direction B (src/model/connectKind.ts): the KIND is the
      // one chosen, never the handle that took the press; each handle gives
      // only its face (a non-default face is stored in `data.ports`), and the
      // document keeps the kind's own plain handle ids (the kind channel).
      // docs/edge-routing.md §ER18 — the ports, the kind's state rule and the
      // drawing rule for "already connected" are checked BEFORE recording, so
      // a refused drawing leaves no undo entry and does not reset the run.
      const ends = { source: conn.source, target: conn.target, sourceHandle: conn.sourceHandle, targetHandle: conn.targetHandle }
      const v = connectVerdict(get().nodes, get().edges, kind, ends)
      if (!v.ok) return v
      commit('')
      set({ edges: addEdge(drawnEdge(nextId('e'), kind, ends), get().edges) })
      bump()
      persist()
      return v
    },

    setEdgeKind: (id, kind) => {
      if (editGuard()) return { ok: false, reason: 'missing', end: 'source', node: id }
      const v = kindChangeVerdict(get().nodes, get().edges, id, kind)
      if (!v.ok) return v
      const e = get().edges.find((x) => x.id === id)!
      if (connectKindOf(e) === kind) return v
      // one plain step: never merged with an edit to the same connection
      commit('')
      set({ edges: get().edges.map((x) => (x.id === id ? rekindedEdge(x, kind) : x)) })
      bump()
      persist()
      return v
    },

    tidyToGrid: () => {
      if (editGuard()) return 0 // #334 — refused while the edit lock is on
      const g = get()
      const frames = (frameSidecar?.get() as SavedFrame[] | null | undefined) ?? []
      const c = convertLayout({ nodes: g.nodes, edges: g.edges, frames: [...frames] })
      const moved = c.nodes.filter((n, i) => n !== g.nodes[i]).length
      const edgesChanged = c.edges.some((e, i) => e !== g.edges[i])
      const framesChanged = (c.frames ?? []).some((f, i) => f !== frames[i])
      // a record already on the grid still leaves its recorded label rule
      if (!moved && !edgesChanged && !framesChanged && !g.recordLabels) return 0
      commit('') // the pre-tidy graph + saved frames, ONE entry
      lastTag = ''
      set({ nodes: c.nodes, edges: c.edges, recordLabels: false }) // §ER15.1 — so does a tidied record
      if (framesChanged) frameSidecar?.set(c.frames)
      clearPristine()
      persist()
      return moved
    },

    addNodeAt: (kind, position, opts) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      // docs/localization.md §L3.4a — the name is resolved for the CURRENT UI
      // language at placement, then de-duplicated against the graph's display
      // names. This is the only node-creation path that localizes a name;
      // import / template / duplicate / paste keep their stored names.
      const base = defaultNodeLabel(kind, useI18n.getState().activeCatalog)
      const label = uniqueNodeLabel(
        base,
        get().nodes.map((n) => n.data.label),
      )
      if (!opts?.free) {
        const want = snapNodePosition(position)
        if (opts?.findFree) {
          // #633 — every box is the shared node box, the new node's too: it is not drawn yet, so
          // its size is the canonical box of the data it is about to be made with
          const boxes = get().nodes.map((n) => nodeBox(n))
          const { w, h } = nodeSize({ type: kind, data: { ...defaultData(kind), label } })
          position = nearestFree(want, (p) => !boxes.some((b) => boxesOverlap({ x: p.x, y: p.y, w, h }, b, GRID))) ?? want
        } else position = want
      }
      commit('')
      const node = createNode(kind, position, label)
      // the new node is THE selection, as the Inspector shows it: React Flow's
      // marks move to it (as an inserted module's do, §MS3.3), so a drag that
      // left another node marked can no longer steer what the Inspector's
      // controls act on (the Colour section follows the marked set)
      set({
        nodes: [...get().nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), { ...node, selected: true }],
        edges: get().edges.some((e) => e.selected) ? get().edges.map((e) => (e.selected ? { ...e, selected: false } : e)) : get().edges,
        selectedNodeId: node.id,
        selectedEdgeId: null,
      })
      bump()
      persist()
    },

    updateNodeData: (id, rawPatch) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      // #950 (reviewer's decision, 2026-12-15) — a `label` that is not a string is dropped and the rest of the
      // patch applies; the reader refuses such a label in a file or a saved record, so the store never writes one.
      // With nothing else in the patch nothing is recorded or saved (`fieldTag` below finds no change).
      let patch = rawPatch
      if ('label' in rawPatch && typeof (rawPatch as { label?: unknown }).label !== 'string') {
        const { label: _dropped, ...rest } = rawPatch as Record<string, unknown>
        patch = rest as typeof rawPatch
      }
      const current = get().nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined
      const changed = Object.keys(patch).filter((k) => !Object.is(current?.[k], (patch as Record<string, unknown>)[k]))
      // #420 — no field differs: nothing to record, reset or save
      const tag = fieldTag('data', id, changed)
      if (tag === null) return
      commit(tag)
      set({
        nodes: get().nodes.map((n) =>
          n.id === id ? { ...n, data: { ...n.data, ...patch } as LoopNode['data'] } : n,
        ),
      })
      // loop-model/4 (SEMANTICS-M4.md §M4-1) — a Pool authored in a unit is
      // /graph/4 content: the commit latches the version, one-way (any other
      // node's unit needs nothing, #765: `unitEditVersion`)
      if (typeof patch.unit === 'string' && patch.unit !== '' && !hasUnits(get().modelVersion)) {
        set({ modelVersion: raisedTo(get().modelVersion, unitEditVersion(get().nodes.find((n) => n.id === id), patch.unit)) })
      }
      // a pure `label` rename does not change what a simulation computes, and
      // neither does a flow colour (FC-2.4) or an icon (R12). #619 item 1 —
      // nor does `labelAutoComposed`, which the Inspector sends with the first
      // keystroke of an imported Parameter's rename (SEMANTICS-W.md §W3)
      if (Object.keys(patch).some((k) => !RUN_KEEPING_NODE_KEYS.has(k))) bump()
      persist()
    },

    setIcon: (nodeIds, icon) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const value = icon == null ? undefined : readIcon(icon)
      if (icon != null && value === undefined) return
      const nodeSet = new Set(nodeIds)
      // only the six flow kinds carry an icon; a Parameter or Register is skipped
      const applies = (n: LoopNode) =>
        nodeSet.has(n.id) && NODE_ICON_KINDS.has(n.data.kind) &&
        (n.data as { icon?: string }).icon !== value
      const { nodes } = get()
      if (!nodes.some(applies)) return
      commit('')
      set({
        nodes: nodes.map((n) => {
          if (!applies(n)) return n
          const next = { ...(n.data as Record<string, unknown>) }
          if (value === undefined) delete next.icon
          else next.icon = value
          return { ...n, data: next as LoopNode['data'] }
        }),
      })
      persist()
    },

    setAccent: (nodeIds, edgeIds, accent) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const value = accent == null ? undefined : readAccent(accent)
      if (accent != null && value === undefined) return
      const nodeSet = new Set(nodeIds)
      const edgeSet = new Set(edgeIds)
      const differs = (data: unknown) => accentOf(data) !== value
      const { nodes, edges } = get()
      if (!nodes.some((n) => nodeSet.has(n.id) && differs(n.data)) && !edges.some((e) => edgeSet.has(e.id) && differs(e.data))) {
        return
      }
      commit('')
      const recolour = <D,>(data: D): D => {
        const next = { ...(data as Record<string, unknown>) }
        if (value === undefined) delete next.accent
        else next.accent = value
        return next as D
      }
      set({
        nodes: nodes.map((n) => (nodeSet.has(n.id) && differs(n.data) ? { ...n, data: recolour(n.data) } : n)),
        edges: edges.map((e) => (edgeSet.has(e.id) && differs(e.data) ? { ...e, data: recolour(e.data) } : e)),
      })
      persist()
    },

    setEdgeData: (id, data) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const before = get().edges.find((e) => e.id === id)?.data as Record<string, unknown> | undefined
      const after = data as unknown as Record<string, unknown>
      // the Inspector passes the whole `data`: the fields are the difference
      const touched = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after)])].filter(
        (k) => !Object.is(before?.[k], after[k]),
      )
      // #420 — no field differs: nothing to record, reset or save (before, the
      // run was reset with no Undo entry to explain it)
      const tag = fieldTag('edge', id, touched)
      if (tag === null) return
      commit(tag)
      set({ edges: get().edges.map((e) => (e.id === id ? { ...e, data } : e)) })
      // loop-revision/3 §R3-3 — `route` / `waypoints` are cosmetic: they change
      // the canonical digest but NOTHING a simulation computes, so a routing-only
      // edit must not bump `simulationRev` (mirrors the pure-`label` exemption).
      // docs/flow-colour-and-compact-nodes.md FC-2.4 — so is a flow colour
      const COSMETIC = new Set(['route', 'waypoints', 'accent'])
      // loop-model/2 (SEMANTICS-M2.md §M2-1.1) — the leading-`@` commit boundary:
      // the user editing a resource-edge `flow` and committing a value whose
      // trimmed form starts with `@` (reference well-formed OR malformed) is the
      // explicit action that promotes a v1 document to v2. One-way; opening /
      // saving a stored `@…` string never triggers this (it never calls here).
      if (
        !hasModelLayer(get().modelVersion) &&
        after.kind === 'resource' &&
        typeof after.flow === 'string' &&
        after.flow.trim().startsWith('@') &&
        !Object.is(before?.flow, after.flow)
      ) {
        set({ modelVersion: raisedTo(get().modelVersion, MODEL_LAYER_LATCH) })
      }
      // docs/parameter-activator.md §PA11-D4 — the SAME one-way latch extends
      // to a state-edge `activator` whose committed `expr` is a `param-term`
      // (`>= @hard_pity - 1`, PA4). Parsed under `modelVersion: 2` to detect
      // whether the string MEANS a reference — the same asymmetry the
      // resource-`flow` check above doesn't need, because a bare leading `@`
      // has no OTHER meaning to parse under v1, while an activator's `@`
      // sits after an operator and must be parsed to tell "a param-term" from
      // "coincidentally contains an at-sign" (unreachable today, but the
      // parse is cheap and exact rather than a heuristic substring check).
      if (
        !hasModelLayer(get().modelVersion) &&
        after.kind === 'state' &&
        after.mode === 'activator' &&
        typeof after.expr === 'string' &&
        !Object.is(before?.expr, after.expr)
      ) {
        const parsedAsV2 = parseActivatorExpr(after.expr, 2)
        if (parsedAsV2.ok && parsedAsV2.rhs.kind === 'param') set({ modelVersion: raisedTo(get().modelVersion, MODEL_LAYER_LATCH) })
      }
      // loop-model/4 (SEMANTICS-M4.md §M4-1) — a connection authored in a unit
      // is /graph/4 content: the commit latches the version, one-way
      if (
        !hasUnits(get().modelVersion) &&
        after.kind === 'resource' &&
        typeof (after as { unit?: unknown }).unit === 'string' &&
        (after as { unit: string }).unit !== '' &&
        !Object.is((before as { unit?: unknown } | undefined)?.unit, (after as { unit?: unknown }).unit)
      ) {
        // judged by the unit alone, not the rest of the line's data
        set({ modelVersion: raisedTo(get().modelVersion, neededBy({ edges: [{ data: { kind: 'resource', unit: (after as { unit: string }).unit } } as unknown as LoopEdge] })) })
      }
      if (!touched.every((k) => COSMETIC.has(k))) bump()
      persist()
    },

    setEdgeRouting: (id, routing) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const next = withRouting(get().edges, id, routing)
      if (!next) return
      commit('')
      lastTag = '' // the next edit is its own entry, whatever it is
      set({ edges: next, recordLabels: false }) // §ER15.1 — an edited shape takes the current label rule
      persist()
    },
    moveEdgeEnds: (id, move) => {
      if (editGuard()) return null // #334 — refused while the edit lock is on
      const { nodes, edges } = get()
      const verdict = endMoveVerdict(nodes, edges, id, move)
      if (!verdict.ok || verdict.same) return verdict
      commit('')
      lastTag = '' // the next edit is its own entry, whatever it is
      set({
        edges: edges.map((e) => (e.id === id ? movedEdge(e, move) : e)),
        recordLabels: false, // §ER15.1 — an edited connection takes the current label rule
      })
      // a side is drawing (SEMANTICS-R11.md: `data.ports` is cosmetic); a
      // different node is a different model, as drawing a new connection is
      if (verdict.nodeChanged) bump()
      persist()
      return verdict
    },
    reverseEdge: (id) => {
      if (editGuard()) return null // #334 — refused while the edit lock is on
      const { nodes, edges } = get()
      const verdict = reverseVerdict(nodes, edges, id)
      if (!verdict.ok || verdict.same) return verdict
      commit('')
      lastTag = '' // the next edit is its own entry, whatever it is
      set({
        edges: edges.map((e) => (e.id === id ? reversedEdge(e) : e)),
        recordLabels: false, // §ER15.1 — an edited connection takes the current label rule
      })
      // which node feeds which is the model, as drawing a new connection is
      if (verdict.nodeChanged) bump()
      persist()
      return verdict
    },
    setEdgeRoutingSilently: (id, routing) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const next = withRouting(get().edges, id, routing)
      if (!next) return
      set({ edges: next, recordLabels: false })
      persist()
    },

    removeNode: (id) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      if (openGestures.size > 0) return // #905 — held while a gesture is open (the Inspector's Delete included)
      commit('')
      set({
        nodes: get().nodes.filter((n) => n.id !== id),
        edges: get().edges.filter((e) => e.source !== id && e.target !== id),
        selectedNodeId: null,
      })
      bump()
      persist()
    },

    removeEdge: (id) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      if (openGestures.size > 0) return // #905 — held while a gesture is open, as `removeNode`
      commit('')
      set({ edges: get().edges.filter((e) => e.id !== id), selectedEdgeId: null })
      bump()
      persist()
    },

    setSelection: (nodeId, edgeId) => set({ selectedNodeId: nodeId, selectedEdgeId: edgeId }),

    newGraph: () => {
      const fresh = enterDocument(false) // #334 — a new document starts unlocked
      dropProjectHeader()
      set({
        ...fresh,
        nodes: [],
        edges: [],
        selectedNodeId: null,
        selectedEdgeId: null,
        modelVersion: 1,
        kinds: [], // loop-model/3 — an empty canvas declares no kinds
        time: undefined, // loop-model/4 — and no step length
        timetables: [], // loop-model/5 — and no timetables
        phases: [], // docs/run-phases.md — and no phases
        recordLabels: false,
        loadRev: get().loadRev + 1,
        documentRev: get().documentRev + 1,
        pendingInitialView: null, // §MML3 — no menu framing survives a New
        // `newGraph` does NOT bump `fitRev`: an empty canvas has nothing to fit,
        // and every e2e `resetAll()` calls this right before an `importGraph` —
        // bumping `fitRev` here would arm the Canvas re-fit against the graph
        // that import then loads.
      })
      frameSidecar?.set([]) // §SF6 — an empty canvas has no saved frames
      dataImportSidecar?.set([]) // loop-revision/8 — an empty canvas has no import records
      // #878 — and no Timeline series choice: both copies back to automatic BEFORE the writes
      // below (the boundary sink's immediate write and `persist`), so no write carries the old
      // document's `["a"]` / `"all"`. Until #878 New kept it in the app, the record and the export.
      autosaveTimelineSeries = 'auto'
      newDocumentTimelineSeriesSink?.()
      // #392 A — AFTER the new document and its sidecars are in the store:
      // `projectStore.clear` writes the autosave at once, and that write must
      // already be the new document without a header — one complete record,
      // never the old graph with its lineage stripped (Lumi, #401 review)
      documentBoundarySink?.()
      bump()
      persist()
    },

    loadGraph: (snapshot, { canvasLocked, modelVersion = 1, initialView = null, frames, dataImports, kinds, time, timetables, phases }) => {
      // templates and pasted graphs go through the same handle/field backfill
      const { nodes, edges } = normalizeGraph(snapshot)
      const fresh = enterDocument(canvasLocked)
      dropProjectHeader()
      set({
        ...fresh,
        nodes,
        edges,
        selectedNodeId: null,
        selectedEdgeId: null,
        modelVersion,
        kinds: kinds ? canonicalKinds(kinds) : [], // loop-model/3 — a Template's table, or none
        time: canonicalDocTime(time), // loop-model/4 — a Template's step length, or none
        timetables: timetables ? timetables.map(canonicalTimetable) : [], // loop-model/5 — its timetables, or none
        phases: phases ? phases.map(canonicalPhase) : [], // docs/run-phases.md — its phases, or none
        recordLabels: false,
        loadRev: get().loadRev + 1,
        documentRev: get().documentRev + 1,
        fitRev: get().fitRev + 1,
        fitRequested: false,
        // §MML3 — a menu-opened Template's framing hint; `null` for a paste
        pendingInitialView: initialView,
      })
      // §TLO12 — a Template MAY ship group frames; a pasted graph never does.
      // `undefined` ⇒ clear, byte-identical to the pre-#4A behaviour.
      frameSidecar?.set(frames ? [...frames] : [])
      // loop-revision/8 — same posture as `frames`; no bundled Template ships
      // any yet, but a future one could.
      dataImportSidecar?.set(dataImports ? [...dataImports] : [])
      documentBoundarySink?.() // #392 A — after the document and its sidecars, see `newGraph`
      bump()
      persist()
    },

    loadJSON: (text) => {
      const parsed = deserialize(text)
      get().loadDoc({ nodes: parsed.nodes, edges: parsed.edges }, fileOpenOptions(parsed))
      return appliedRunSettings(parsed) // #874 — the settings a file open applies
    },

    requestFit: () => set({ fitRev: get().fitRev + 1, fitRequested: true }),

    /** load already-deserialized (and normalized) nodes/edges — one `bump()`.
     *  Used by `loadJSON`, the Workspace importer, the share link, the project
     *  revision paths and revision Apply, so the whole restore is a single
     *  `simulationRev` step (SEMANTICS-W.md §W5.1). `opts.mode` (#334) says
     *  whether this is another document (empty history, its own lock) or a
     *  revision Apply on this one (one undo entry, refused while locked). */
    loadDoc: (doc, opts) => {
      const { modelVersion = 1, dataImports, kinds } = opts
      const { nodes, edges } = doc
      // #645 (owner's decision) — a document opens with its positions as written,
      // whatever its `layoutVersion`: the one-time pre-grid conversion is gone.
      // Tidy to grid re-places a layout when the user asks for it.
      const frames = opts.frames
      let history: ReturnType<typeof enterDocument> | null = null
      if (opts.mode === 'document-boundary') history = enterDocument(opts.canvasLocked)
      else {
        if (editGuard()) return // #334 — a revision Apply is an edit
        commit('')
        lastTag = ''
      }
      dropProjectHeader()
      set({
        ...(history ?? {}),
        nodes,
        edges,
        selectedNodeId: null,
        selectedEdgeId: null,
        modelVersion,
        // loop-model/3 — another document brings its own table (none ⇒ empty);
        // a revision Apply replaces it only when it carries one, as `frames`
        kinds: kinds !== undefined ? canonicalKinds(kinds) : opts.mode === 'document-boundary' ? [] : get().kinds,
        // loop-model/4 — the step length, the same way: another document brings
        // its own (none ⇒ none); a revision Apply replaces it only when asked
        time: opts.mode === 'document-boundary' || opts.replaceTime ? canonicalDocTime(opts.time) : get().time,
        // loop-model/5 — the timetables, as the kinds table
        timetables: opts.timetables !== undefined ? opts.timetables.map(canonicalTimetable) : opts.mode === 'document-boundary' ? [] : get().timetables,
        // docs/run-phases.md — another document brings its own phases (none ⇒ none);
        // a revision Apply replaces them only when it carries some (§R13-4), as `kinds`
        phases: opts.phases !== undefined ? opts.phases.map(canonicalPhase) : opts.mode === 'document-boundary' ? [] : get().phases,
        // issue #344 step 3 — another document says which label rule it takes;
        // a revision Apply edits this one and keeps its rule
        recordLabels: opts.mode === 'document-boundary' ? opts.recordLabels === true : get().recordLabels,
        loadRev: get().loadRev + 1,
        documentRev: opts.mode === 'document-boundary' ? get().documentRev + 1 : get().documentRev,
        pendingInitialView: null, // §MML3 — file / Share / Workspace keeps its own camera
      })
      if (frames !== undefined) frameSidecar?.set(frames) // §SF6 — replace with the doc's saved frames
      if (dataImports !== undefined) dataImportSidecar?.set(dataImports) // loop-revision/8 — same rule
      // #392 A — another document ends the open project; a revision Apply is
      // an edit of this one. After the document and its sidecars, see `newGraph`.
      if (opts.mode === 'document-boundary') documentBoundarySink?.()
      bump()
      persist()
    },

    insertModule: (mod, opts) => {
      if (editGuard()) return { ok: false, reason: 'locked' } // #334 — the edit lock
      const g = get()
      const built = insertGraph(
        { nodes: g.nodes, edges: g.edges, modelVersion: g.modelVersion, kinds: g.kinds, time: g.time, timetables: g.timetables },
        mod,
        { at: opts.free ? opts.at : snapNodePosition(opts.at) }, // issue #344 §DL3 — the anchor on the grid
      )
      if (!built.ok) return { ok: false, reason: built.reason }
      // §MS3.4 / MS7-2 — a promotion (a v1 host + v2 module; any host + a v3
      // module, loop-model/3) is never silent. Bail (changing nothing) until
      // the caller re-invokes with the user's consent to THAT version.
      if (built.promotedTo !== null && !opts.confirmedPromotion) {
        return { ok: false, reason: 'needs-promotion-consent', promotedTo: built.promotedTo }
      }
      // §MS3.5 / B5 — ONE history entry. `commit('')` snapshots the pre-insert
      // nodes + edges + `modelVersion` + both sidecars; the single `set` below
      // binds the re-issued ids, the v2 promotion, the whole inserted set, and
      // the selection change together. One Ctrl+Z reverts all of it, the
      // selection included: the entry carries the selection from before the
      // insert (its undo) and the inserted set (its redo), flags and ids alike.
      const before = get()
      const priorSelection: StepSelection = {
        nodes: before.nodes.filter((n) => n.selected).map((n) => n.id),
        edges: before.edges.filter((e) => e.selected).map((e) => e.id),
        nodeId: before.selectedNodeId,
        edgeId: before.selectedEdgeId,
      }
      const insertedSelection: StepSelection = {
        nodes: [...built.insertedNodeIds],
        edges: [],
        nodeId: built.insertedNodeIds.length === 1 ? built.insertedNodeIds[0]! : null,
        edgeId: null,
      }
      commit('')
      const past = get().past
      set({ past: [...past.slice(0, -1), { ...past[past.length - 1]!, selection: { undo: priorSelection, redo: insertedSelection } }] })
      lastTag = ''
      const inserted = new Set(built.insertedNodeIds)
      set({
        nodes: built.nodes.map((n) =>
          inserted.has(n.id)
            ? { ...n, selected: true }
            : n.selected
              ? { ...n, selected: false } // §MS3.3 — inserted nodes, and nothing else
              : n,
        ),
        // §MS3.3 "and nothing else": a connection selected before the insert
        // is not left marked beside the inserted block
        edges: flaggedOnly(built.edges, []),
        modelVersion: built.modelVersion,
        kinds: built.kinds, // loop-model/3 — the host's table, then the module's new kinds (§MS3.4)
        time: built.time, // loop-model/4 — the host's step length, or the module's when the host had none
        timetables: built.timetables, // loop-model/5 — the host's tables, then the module's
        selectedNodeId: insertedSelection.nodeId,
        selectedEdgeId: null,
      })
      bump()
      persist()
      return { ok: true, insertedNodeIds: built.insertedNodeIds, promotedTo: built.promotedTo }
    },

    commitDataImport: (plan, placement) => {
      if (editGuard()) return { ok: false, reason: 'locked' } // #334 — the edit lock
      const g = get()
      const existingFrames = (frameSidecar?.get() as SavedFrame[] | null) ?? []
      const existingTables = (dataImportSidecar?.get() as ImportSourceTable[] | null) ?? []
      const built = buildImportCommit(plan, placement, { nodes: g.nodes, edges: g.edges }, existingFrames, existingTables)
      if (!built.ok) return built // includes the pre-commit collision gate -- nothing mutated yet
      commit('')
      lastTag = ''
      set({ nodes: [...g.nodes, ...built.createdNodes], selectedNodeId: null, selectedEdgeId: null })
      if (built.createdFrames.length) frameSidecar?.set([...existingFrames, ...built.createdFrames])
      dataImportSidecar?.set([...existingTables, ...built.tables])
      bump()
      // #795 — written at once, not after the debounce: if the browser refuses
      // the record, the notice says so right after the Import, in its own words
      writeAutosaveNow({ after: 'import' })
      return built
    },

    commitRefresh: (plan, resolution, newNodeOrigin) => {
      if (editGuard()) return { ok: false, reason: 'locked' } // #334 — the edit lock
      const g = get()
      const existingFrames = (frameSidecar?.get() as SavedFrame[] | null) ?? []
      const existingTables = (dataImportSidecar?.get() as ImportSourceTable[] | null) ?? []
      const built = buildRefreshCommit(existingTables, plan, resolution, { nodes: g.nodes, edges: g.edges }, g.modelVersion, newNodeOrigin, existingFrames)
      if (!built.ok) return built // referenced-node / missing-row-dependency refusal -- nothing mutated yet
      commit('')
      lastTag = ''
      const updatedById = new Map(built.updatedNodes.map((n) => [n.id, n]))
      const removedIds = new Set(built.removedNodeIds)
      set({
        nodes: [...g.nodes.filter((n) => !removedIds.has(n.id)).map((n) => updatedById.get(n.id) ?? n), ...built.createdNodes],
        selectedNodeId: null,
        selectedEdgeId: null,
      })
      // replace each updated table IN PLACE at its existing position --
      // never remove-then-append, which would silently reorder the
      // `dataImports` array (moving the refreshed table to the bottom of
      // the Manage-bindings list) and needlessly change the serialized
      // order / document digest for tables that didn't change at all.
      // Mirrors `renameDataImportTable`'s own `.map()` replace exactly.
      const updatedTableById = new Map(built.updatedTables.map((t) => [t.sourceTableId, t]))
      dataImportSidecar?.set(existingTables.map((t) => updatedTableById.get(t.sourceTableId) ?? t))
      bump()
      // #795 — written at once, as after an Import: if the browser refuses the
      // record, the notice says so right after the refresh, in its own words
      writeAutosaveNow({ after: 'refresh' })
      return built
    },

    renameDataImportTable: (id, newLabel) => {
      if (editGuard()) return { ok: false, reason: 'locked' } // #334 — the edit lock
      if (newLabel.trim() === '') return { ok: false, reason: 'empty-table-name' }
      if (newLabel.length > DI_LABEL_MAX) return { ok: false, reason: 'label-too-long' }
      const existingTables = (dataImportSidecar?.get() as ImportSourceTable[] | null) ?? []
      const table = existingTables.find((t) => t.sourceTableId === id)
      if (!table) return { ok: true } // no matching binding -- nothing to rename
      const renamedTable: ImportSourceTable = { ...table, label: newLabel }
      const nextTables = existingTables.map((t) => (t.sourceTableId === id ? renamedTable : t))

      const g = get()
      const updatedNodes: LoopNode[] = []
      const lookup = new ImportTableLookup(nextTables) // #423 — one lookup for every relabel of this rename
      for (const n of g.nodes) {
        if (n.data.kind !== 'parameter' || n.data.sourceTableId !== id || n.data.labelAutoComposed !== true) continue
        if (!n.data.sourceKey || !n.data.sourceColumnId) continue
        const label = parameterLabel(lookup, id, n.data.sourceKey, n.data.sourceColumnId)
        if (label === null || label === n.data.label) continue
        updatedNodes.push({ ...n, data: { ...n.data, label } })
      }

      // §DI-D19 item 2 -- the rename lands as ONE atomic Undo entry
      // regardless of whether any Parameter's label actually needed
      // recomposing: a pure-lookup table (no number column, so zero
      // Parameters) or one whose every Parameter is already hand-detached
      // still renames the BINDING itself, and that change alone must still
      // be committed and persisted -- skipping `commit()`/`persist()` here
      // left such a rename un-undoable and, worse, unsaved (an immediate
      // reload silently lost it, since `persist()` is what schedules the
      // autosave write).
      commit('')
      lastTag = ''
      if (updatedNodes.length > 0) {
        const byId = new Map(updatedNodes.map((n) => [n.id, n]))
        set({ nodes: g.nodes.map((n) => byId.get(n.id) ?? n) })
      }
      dataImportSidecar?.set(nextTables)
      // #619 item 1 — a table name, and the Parameter labels composed from it,
      // are not engine input (SEMANTICS-W.md §W3): the run is kept. `commit`
      // above records the Undo entry and ends "pristine"; `persist` saves it.
      persist()
      return { ok: true }
    },

    exportJSON: (recommendedRunConfig) => serialize(liveDocument(), { recommendedRunConfig }),

    setKinds: (next) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const kinds = canonicalKinds(next)
      const cur = get()
      if (JSON.stringify(kinds) === JSON.stringify(cur.kinds)) return
      commit('')
      lastTag = ''
      set({
        kinds,
        // §M3-1 — the first declaration promotes the document to /graph/3,
        // one-way: an emptied table does not demote it (the v2 latch's rule);
        // §M4-1 — a unit list promotes it to /graph/4 the same way
        modelVersion: raisedTo(cur.modelVersion, neededBy({ kinds })),
      })
      bump() // a conserved kind can refuse the run; the sim re-reads the table
      persist()
    },

    confirmPhasesChecked: () => {
      if (editGuard()) return false // #334 — refused while the edit lock is on
      const cur = get().phases
      if (!anyUnchecked(cur)) return false
      commit('')
      lastTag = ''
      set({ phases: clearUnchecked(cur) })
      persist()
      return true
    },

    setTime: (next) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const time = canonicalDocTime(next)
      const cur = get()
      if (JSON.stringify(time ?? null) === JSON.stringify(cur.time ?? null)) return
      commit('')
      lastTag = ''
      set({
        time,
        // §M4-1 — a step length promotes the document to /graph/4, one-way
        modelVersion: raisedTo(cur.modelVersion, neededBy({ time })),
      })
      // `display` alone is presentation, but the store does not tell the two
      // apart here: a per-time field's engine value depends on `step`, and the
      // caller changes `display` rarely; one bump is the safe reading
      bump()
      persist()
    },

    setTimetables: (next) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const timetables = next.map(canonicalTimetable)
      const cur = get()
      if (JSON.stringify(timetables) === JSON.stringify(cur.timetables)) return
      commit('')
      lastTag = ''
      // §M5-1 — a table promotes the document to /graph/5, one-way; §M7-1 — a table of
      // what a line can move, to /graph/7
      set({ timetables, modelVersion: raisedTo(cur.modelVersion ?? 1, neededBy({ timetables })) })
      bump()
      persist()
    },

    setRunRule: (id, rule) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      const node = get().nodes.find((n) => n.id === id)
      if (node?.data.kind !== 'converter') return
      const was = ((node.data as { run?: RunRule }).run ?? {}) as Record<string, unknown>
      const next = (rule ?? {}) as Record<string, unknown>
      const changed = [...new Set([...Object.keys(was), ...Object.keys(next)])].filter((k) => was[k] !== next[k])
      if (changed.length === 0) return
      commit(changed.length === 1 ? `data:${id}:run.${changed[0]}` : '')
      const ruled = (n: LoopNode): LoopNode => {
        const { run: _old, ...rest } = n.data as unknown as Record<string, unknown>
        return { ...n, data: (rule ? { ...rest, run: rule } : rest) as unknown as LoopNode['data'] }
      }
      set({
        nodes: get().nodes.map((n) => (n.id === id ? ruled(n) : n)),
        // §M6-1 — a rule promotes the document to /graph/6, one-way: judged by this
        // rule alone (not the rest of the node), and a removal raises nothing
        modelVersion: rule ? raisedTo(get().modelVersion, neededBy({ nodes: [{ data: { run: rule } } as unknown as LoopNode] })) : get().modelVersion,
      })
      bump()
      persist()
    },

    changePoolUnit: (id, patch, rules) => {
      if (editGuard()) return // #334 — refused while the edit lock is on
      commit('')
      set({
        nodes: get().nodes.map((n) => {
          if (n.id === id) return { ...n, data: { ...n.data, ...patch } as LoopNode['data'] }
          const held = rules.find((r) => r.stage === n.id)
          return held ? { ...n, data: { ...n.data, run: held.rule } as unknown as LoopNode['data'] } : n
        }),
      })
      // the same unit rule as `updateNodeData`
      if (typeof patch.unit === 'string' && patch.unit !== '' && !hasUnits(get().modelVersion)) {
        set({ modelVersion: raisedTo(get().modelVersion, unitEditVersion(get().nodes.find((n) => n.id === id), patch.unit)) })
      }
      bump()
      persist()
    },
  }
})

// ── docs/template-label-overlay.md §TLO11 + §TLO12 — official-template label /
// frame-title locale switch. (2026-10: a bundled-MODULE label pass,
// §MLS4.3, ran after it until the bundled modules were removed.)
// When the UI language changes, re-seed the OFFICIAL bundled-template node
// labels AND frame titles (only a string that is EXACTLY one of that id's
// shipped-locale strings) in
// the live graph and in every undo/redo snapshot, so a switch never leaves a
// half-translated document and an undo cannot bring the old language back.
// String-only: no history entry, no `simulationRev` / `loadRev` / `fitRev` /
// `pristineSample` change, no recommended-config touch. Idempotent — a
// re-select or a same-locale boot writes nothing. Three change axes are
// judged independently: `liveNodesChanged`, `liveFramesChanged`,
// `historyChanged` (nodes OR the frame sidecar in any past/future entry). A
// history-only diff still commits the new `past` / `future`; autosave (which
// stores the LIVE doc only) fires once, and only when something LIVE changed.
//
// #858 — not while a Project revision or proposal header is open (changed or
// not): those strings are revision content, so a re-seed would mark the
// revision changed with nothing to undo and turn an exact proposal into
// `unknown`. The document and its history keep the text they hold; closing the
// header re-seeds nothing, and the next switch after it re-seeds as above. The
// language is still recorded first, so that next switch starts from it. The
// header is restored at module load, before the boot-time switch to the stored
// language, so that switch is held the same way.
let lastLocaleForLabels = useI18n.getState().activeLocale
useI18n.subscribe((s) => {
  if (s.activeLocale === lastLocaleForLabels) return
  lastLocaleForLabels = s.activeLocale
  if (projectSidecar?.get() != null) return
  const loc = s.activeLocale

  const g = useGraphStore.getState()

  // live nodes — the Template pass keeps the same array reference when it
  // changes nothing
  const nodes = relabelNodesForLocale(g.nodes, loc)
  const liveNodesChanged = nodes !== g.nodes

  // live frames (via the sidecar — `relabelFramesForLocale` keeps the ref when
  // unchanged, so identity is a safe "changed?" signal)
  const curFrames = (frameSidecar?.get() as SavedFrame[] | null) ?? []
  const relFrames = relabelFramesForLocale(curFrames, loc)
  const liveFramesChanged = relFrames !== curFrames

  // live tables: their names follow the language as node labels do
  const timetables = relabelTablesForLocale(g.timetables, loc)
  const liveTablesChanged = timetables !== g.timetables

  // live phases (docs/run-phases.md): their names too, here and in every history entry below
  const phases = relabelPhasesForLocale(g.phases, loc)
  const livePhasesChanged = phases !== g.phases

  // history — remap both the node labels and the frame sidecar of every entry
  const remap = (h: HistoryEntry): HistoryEntry => {
    const n = relabelNodesForLocale(h.nodes, loc)
    const sc = h.sidecar as { p: unknown; f: unknown; d?: unknown } | null | undefined
    const f0 = (sc?.f as SavedFrame[] | null) ?? null
    const f1 = f0 ? relabelFramesForLocale(f0, loc) : f0
    const nChg = n !== h.nodes
    const fChg = f1 !== f0
    const t = h.timetables ? relabelTablesForLocale(h.timetables, loc) : h.timetables
    const tChg = t !== h.timetables
    const ph = h.phases ? relabelPhasesForLocale(h.phases, loc) : h.phases
    const phChg = ph !== h.phases
    if (!nChg && !fChg && !tChg && !phChg) return h
    return {
      ...h,
      ...(nChg ? { nodes: n } : {}),
      ...(tChg ? { timetables: t } : {}),
      ...(phChg ? { phases: ph } : {}),
      ...(fChg ? { sidecar: { ...(sc ?? { p: null, f: null, d: null }), f: f1 } } : {}),
    }
  }
  const past = g.past.map(remap)
  const future = g.future.map(remap)
  const pastChanged = past.some((h, i) => h !== g.past[i])
  const futureChanged = future.some((h, i) => h !== g.future[i])
  const historyChanged = pastChanged || futureChanged

  if (!liveNodesChanged && !liveFramesChanged && !liveTablesChanged && !livePhasesChanged && !historyChanged) return

  // live frame titles: a label-only remap — no undo entry, no autosave here
  if (liveFramesChanged) {
    const titles: Record<string, string> = {}
    for (const f of relFrames) titles[f.id] = f.label
    frameSidecar?.relabel(titles)
  }

  if (liveNodesChanged || liveTablesChanged || livePhasesChanged || historyChanged) {
    useGraphStore.setState({
      ...(liveNodesChanged ? { nodes } : {}),
      ...(liveTablesChanged ? { timetables } : {}),
      ...(livePhasesChanged ? { phases } : {}),
      ...(pastChanged ? { past } : {}),
      ...(futureChanged ? { future } : {}),
    })
  }

  // persist once — autosave stores the LIVE doc, so a history-only remap needs
  // no write.
  if (liveNodesChanged || liveFramesChanged || liveTablesChanged || livePhasesChanged) writeAutosaveNow()
})

/** SEMANTICS-M4.md §M4-6 — the open document's unit table, read when an export
 *  is written */
/** loop-model/5 (SEMANTICS-M5.md §M5-6) — the lines of the document that read a
 *  table, as the Timeline CSV names them: base unit per step, under the line's kind */
export function documentTableLines(): { edgeId: string; label: string; unit?: string; available?: boolean }[] {
  const { nodes, edges, kinds, timetables, modelVersion } = useGraphStore.getState()
  if (!hasTimetables(modelVersion)) return []
  const edgeKind = resolveKinds(nodes, edges).edgeKind
  return timetableLines(edges).map(({ edge, tableId }) => {
    const unit = kinds.find((k) => k.name === edgeKind.get(edge.id))?.baseUnit
    const table = timetables.find((t) => t.id === tableId)
    // SEMANTICS-M7.md §M7-3 — the first column says what the table means
    const available = hasTableMeaning(modelVersion) && table !== undefined && meaningOf(table) === 'available'
    return { edgeId: edge.id, label: table?.label ?? tableId, ...(unit ? { unit } : {}), ...(available ? { available } : {}) }
  })
}

/** loop-model/6 (SEMANTICS-M6.md §M6-5) — the groups that hold a rule, as the Timeline
 *  CSV names them: by the group's first member */
export function documentRunRules(): { id: string; label: string }[] {
  const { nodes, edges, modelVersion } = useGraphStore.getState()
  if (!hasRunRules(modelVersion) || !anyRunRule(nodes)) return []
  const first = new Set(nodes.filter((n) => ruleOf(n) !== null).map((n) => runGroupOf(nodes, edges, n.id).members[0]!))
  return [...first].sort().map((id) => ({ id, label: nodes.find((n) => n.id === id)?.data.label ?? id }))
}

export function documentExportUnits(): ExportUnits {
  const { nodes, kinds } = useGraphStore.getState()
  return exportUnits(nodes, kinds)
}
