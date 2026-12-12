import { applyDiagnostics, chosenResultDoc, splitEngineChanges, type ApplyDiagnostics, type DiagDoc } from '../model/applyDiagnostics'
import {
  buildSelectiveApply,
  canonicalContent,
  computeThreeWay,
  defaultGraphChoices,
  digestOfCanonical,
  graphStructureIssues,
  phaseTimingSplit,
  readRevisionSideAndProject,
  recordKeepsLabels,
  type CanonicalContent,
  type HunkSelection,
  type PhaseTimingApply,
  type ProjectPayload,
  type ProposalBase,
  type ThreeWayPlan,
} from '../model/revision'
import { appliedRunSettings, deserialize, type DocPhase, type DocTime, type ImportSourceTable, type ModelSemanticsVersion, type ResourceKindDecl, type SavedFrame, type Timetable } from '../model/serialize'
import type { LoopEdge, LoopNode } from '../model/types'
import { t } from '../i18n'
// #628 — loaded for their sidecars: `liveDocument()` reads the saved frames and
// data-import records through them, so the live target always carries both
import './dataImportStore'
import './frameStore'
import { liveDocument, useGraphStore } from './graphStore'
import { useMcStore } from './mcStore'
import { classifyProposalOn, proposalAlreadyHeld, useProjectStore, type ApplyResult } from './projectStore'
import { reviewTargetOf, type ReviewTarget } from './reviewTarget'
import { importFile, type ImportOutcome, type Viewport } from './workspaceIO'

// SEMANTICS-R.md §R10 — one file input, routed. Import ≠ Apply: a proposal for
// the open project opens a non-destructive Review (Slice 1C); it changes
// nothing here. Everything else loads exactly as `loop-workspace/1` does, plus
// the `projectStore` header for a revision file.

export type RouteResult =
  /** plain Graph / Workspace file — loaded as today; open project cleared.
   *  `structuralWarning` is set when the graph carries an edge the structural
   *  rules reject (e.g. an edge touching a `parameter` / `register`): the graph
   *  still loads and the engine ignores those edges (SEMANTICS-M.md §M1.3). */
  | { kind: 'graph' | 'workspace'; outcome: ImportOutcome; structuralWarning?: string }
  /** a Project **revision** file — graph (+ workspace) loaded, projectStore adopts its header.
   *  `legacyV2Recovered`: the file was a v0.10.0 export of a v2 document (v1
   *  envelope, v2 digest) and was loaded as v2 by digest proof — see
   *  `readRevisionSideAndProject`. */
  | { kind: 'revision'; outcome: ImportOutcome; project: ProjectPayload; structuralWarning?: string; legacyV2Recovered: boolean }
  /** a Project **proposal** file — NOTHING mutated; hand off to the Review UI (1C).
   *  `modelVersion` is the version the proposed content is to be read at
   *  (declared, or `2` when legacy-recovered) — every consumer of
   *  `proposedText` MUST go through `proposedGraph`, never `deserialize` alone. */
  | {
      kind: 'proposal'
      project: ProjectPayload
      base: ProposalBase
      sameProject: boolean
      proposedText: string
      modelVersion: ModelSemanticsVersion
      legacyV2Recovered: boolean
    }
  /** the file had a `project` key that failed validation — graph/workspace still loaded, project ignored */
  | { kind: 'project-dropped'; outcome: ImportOutcome; warning: string }

function rawProjectOf(text: string): unknown {
  try {
    const o = JSON.parse(text) as { project?: unknown }
    return o && typeof o === 'object' ? o.project : undefined
  } catch {
    return undefined
  }
}

/**
 * #834 — the reading half of `routeImport`: it changes nothing, so a surface can
 * learn before asking anything whether the file can be opened at all and whether
 * it would replace the open document. Throws exactly where `routeImport` does.
 */
function readImport(text: string) {
  const parsed = deserialize(text) // throws on a bad graph
  const raw = rawProjectOf(text)

  // The ONE structural rule shared with whole / selective Apply: no edge may be
  // incident to a `parameter` / `register` (they have no ports), and handles
  // must match the edge kind. A violation isolates the graph (the engine
  // ignores those edges) with a warning; for a `project` file it also drops the
  // header — such a graph is not a trustworthy model doc.
  const structural = graphStructureIssues(parsed.nodes, parsed.edges)
  const structuralWarning = structural.length
    ? t('import.structuralWarning', { detail: structural.join('\n') })
    : undefined
  // a file with no project header, or one whose graph breaks the structural rule, is not read further
  if (raw === undefined || structuralWarning) return { parsed, raw, structuralWarning, read: null }

  // §R2-5 — the ordered pipeline for the file's own graph: normalise →
  // defensive read (structural gate) → version predicate → version-appropriate
  // projection. A malformed model payload (§R2-5.1) never blocks the graph and
  // never enters Review / Apply.
  // §R2-5 side pipeline + §R10 `project` read in one call — including the
  // v0.10.0 legacy-envelope recovery (a declared-v1 file whose digest only
  // verifies as v2 is read as v2; see `readRevisionSideAndProject`).
  const read = readRevisionSideAndProject(
    // SEMANTICS-R5.md §R5-5.1 — `frames` is part of the side; ≥ 1 surviving
    // entry makes this a `loop-revision/5` side and its digest is verified
    // WITH `frames` projected.
    {
      nodes: parsed.nodes,
      edges: parsed.edges,
      recommendedRunConfig: parsed.recommendedRunConfig,
      frames: parsed.frames,
      // `SEMANTICS-R8.md` §R8-5.1 — `dataImports` is part of the side too;
      // ≥ 1 surviving entry (or a provenance-carrying Parameter) makes this a
      // `loop-revision/8` side, same posture as `frames`.
      dataImports: parsed.dataImports,
      // §R8-1 — `parsed.nodes` / `parsed.dataImports` above have ALREADY been
      // through one `normalizeGraph` pass inside `deserialize`, which strips a
      // wrong-typed provenance key / a malformed `dataImports` entry before
      // `readRevisionSide` ever sees them. Thread `deserialize`'s own raw-JSON
      // signal through explicitly, or a corrupted-but-real provenance file
      // misclassifies as ≤ v7 (see `readRevisionSide`'s own doc comment).
      rawDataImportSignal: parsed.hasRawDataImportSignal,
      // loop-model/3 (SEMANTICS-M3.md §M3-6) — a `/graph/3` side's kinds table
      // is projected with it, so its digest verifies with the table in.
      kinds: parsed.kinds,
      // loop-model/4 (SEMANTICS-M4.md §M4-6) — and a `/graph/4` side's step length
      time: parsed.time,
      // loop-model/5 (SEMANTICS-M5.md §M5-7) — and a `/graph/5` side's timetables
      timetables: parsed.timetables,
      // loop-revision/13 (SEMANTICS-R13.md §R13-1) — and the side's phases
      phases: parsed.phases,
    },
    raw,
    parsed.modelVersion,
  )
  return { parsed, raw, structuralWarning, read }
}

/**
 * #834 — whether opening this file would open Review (a proposal) rather than
 * replace the open document. Changes nothing; throws when the file cannot be
 * opened at all, exactly where `routeImport` would.
 */
export function importOpensReview(text: string): boolean {
  const { read } = readImport(text)
  return read != null && read.ok && read.project.role === 'proposal'
}

/**
 * Route an imported file. Throws only when the *graph* itself is invalid
 * (exactly as `deserialize` does today). A bad `project` payload never blocks
 * the graph (R-INV-10). A proposal is classified but not loaded (R-INV-11).
 */
export async function routeImport(text: string): Promise<RouteResult> {
  const { raw, structuralWarning, read: readOrNull } = readImport(text) // throws on a bad graph
  // any import invalidates a pending Export plan (§R2.1 / review round 2)
  useProjectStore.setState({ activePlanId: null })

  if (raw === undefined) {
    const outcome = await importFile(text)
    useProjectStore.getState().clear()
    return { kind: outcome.workspace ? 'workspace' : 'graph', outcome, structuralWarning }
  }

  if (structuralWarning) {
    const outcome = await importFile(text)
    useProjectStore.getState().clear()
    return { kind: 'project-dropped', outcome, warning: structuralWarning }
  }

  const read = readOrNull! // read whenever the file has a header and no structural warning (`readImport`)
  if (!read.ok) {
    const outcome = await importFile(text)
    useProjectStore.getState().clear()
    return {
      kind: 'project-dropped',
      outcome,
      warning:
        read.stage === 'side'
          ? t('import.modelLayerUnreadable', { detail: read.detail })
          : read.warning,
    }
  }
  const loaded = read.side.content

  if (read.project.role === 'proposal') {
    // §R10 step 5 / R-INV-11 — do not touch the graph / sim / undo / project.
    const openId = useProjectStore.getState().open?.projectId
    return {
      kind: 'proposal',
      project: read.project,
      base: read.proposalBase!,
      sameProject: openId != null && openId === read.project.projectId,
      proposedText: text,
      modelVersion: read.modelVersion,
      legacyV2Recovered: read.legacyV2Recovered,
    }
  }

  // a revision file — load the graph/workspace AT THE VERSION THE DIGEST
  // PROVED (the declared one, or v2 for a recovered legacy file), then adopt
  // the header. `loaded` is that same projection, so the adopted baseline
  // digest equals what `projectStore.liveDigest()` computes right after.
  // A revision opens exactly as recorded (every document does since #645, which
  // removed the pre-grid re-placement that `keepLayout` used to skip here).
  // issue #344 step 3 — a revision whose header declares semantics before
  // `loop-revision/10` keeps its recorded label places too (§ER15.1, §R10-6)
  const outcome = await importFile(text, { modelVersion: read.modelVersion, recordLabels: recordKeepsLabels(read.project) })
  useProjectStore.getState().openRevisionFromFile(read.project, digestOfCanonical(loaded))
  return { kind: 'revision', outcome, project: read.project, legacyV2Recovered: read.legacyV2Recovered }
}

/** A routed proposal awaiting a Review-panel decision. */
export type PendingProposal = Extract<RouteResult, { kind: 'proposal' }>

/** the proposed graph carried by a routed proposal (deserialised once).
 *  LGR Slice 5 — `frames` rides along so a whole-proposal Apply / "Open as a
 *  document" adopts the proposal's saved frames atomically (`SEMANTICS-R5.md`
 *  §R5-6); `deserialize` always yields an array (`[]` when the file has none).
 *  `modelVersion` is the ROUTED one (`p.modelVersion`), never re-derived from
 *  the text: for a v0.10.0 legacy proposal the text declares v1 while the
 *  digest proved v2. The single reader every proposal consumer (classify /
 *  three-way / Apply / Open-as-document / the Review model) goes through. */
export function proposedGraph(
  p: PendingProposal,
): {
  nodes: LoopNode[]
  edges: LoopEdge[]
  modelVersion: ModelSemanticsVersion
  frames: SavedFrame[]
  dataImports: ImportSourceTable[]
  /** loop-model/3 — the proposal's kinds table (`[]` before `/graph/3`) */
  kinds: ResourceKindDecl[]
  /** loop-model/4 — the proposal's step length (absent before `/graph/4`) */
  time?: DocTime
  /** loop-model/5 — the proposal's timetables (`[]` before `/graph/5`) */
  timetables: Timetable[]
  /** loop-revision/13 — the proposal's phases (`[]` when it has none) */
  phases: DocPhase[]
} {
  const { nodes, edges, frames, dataImports, kinds, time, timetables, phases } = deserialize(p.proposedText)
  return { nodes, edges, modelVersion: p.modelVersion, frames, dataImports, kinds, ...(time !== undefined ? { time } : {}), timetables, phases }
}

/** §R7A.2 — classify without applying, for the Review UI. #625 item 5 — the
 *  Review dialog passes the target it subscribed to (`reviewTargetOf`); without
 *  one, the stores are read. */
export function classifyPendingProposal(p: PendingProposal, target?: ReviewTarget) {
  const input = { project: p.project, base: p.base, proposed: proposedGraph(p) }
  return target ? classifyProposalOn(target, input) : useProjectStore.getState().classifyProposal(input)
}

/** #872 — for the Review UI: the open document already holds what the whole
 *  Apply would leave (`proposalAlreadyHeld`). Against the target the dialog
 *  subscribed to; without one, the stores are read. Pure read. */
export function pendingAlreadyHeld(p: PendingProposal, target?: ReviewTarget): boolean {
  const live = () => {
    const d = liveDocument()
    // none and an empty list read the same in revision content
    return reviewTargetOf(useProjectStore.getState().open, { ...d, frames: d.frames ?? [], dataImports: d.dataImports ?? [] })
  }
  return proposalAlreadyHeld(target ?? live(), proposedGraph(p))
}

/** §R7A.3 — the per-hunk three-way plan (`base` vs the LIVE target vs the
 *  proposal), for the Review UI's hunk list. Pure read; nothing mutated. */
export function threeWayForPending(p: PendingProposal, live: CanonicalContent = liveTargetContent()): ThreeWayPlan {
  const proposed = proposedGraph(p)
  // SEMANTICS-R5.md §R5-6 — the LIVE target must carry the on-screen saved
  // frames so the `frames` hunk verdict (noop / clean / conflict) is right.
  return computeThreeWay(p.base.content, live, canonicalContent(proposed, { modelVersion: proposed.modelVersion }))
}

/** the open document as revision content: what a proposal is compared with and applied onto */
function liveTargetContent(): CanonicalContent {
  // #628 — the whole live document: frames, data imports, kinds, step length,
  // timetables and phases are content too
  const d = liveDocument()
  return canonicalContent(d, { modelVersion: d.modelVersion })
}

/** SEMANTICS-R13.md §R13-6 — for the Review UI: would the Apply about to be made leave
 *  the phase names and the timing they describe on different sides
 *  (`phaseTimingSplit`)? Pure read. */
export function phaseTimingForPending(p: PendingProposal, apply: PhaseTimingApply): ReturnType<typeof phaseTimingSplit> {
  const proposed = proposedGraph(p)
  return phaseTimingSplit(liveTargetContent(), canonicalContent(proposed, { modelVersion: proposed.modelVersion }), apply)
}

/** #558 — the graph-level lines "choose changes" starts with (`defaultGraphChoices`),
 *  against the live target. Pure read. */
export function defaultGraphChoicesForPending(
  p: PendingProposal,
  plan: ThreeWayPlan,
  live: CanonicalContent = liveTargetContent(),
): ReturnType<typeof defaultGraphChoices> {
  const proposed = proposedGraph(p)
  return defaultGraphChoices(plan, live, canonicalContent(proposed, { modelVersion: proposed.modelVersion }))
}

/** #558 — what a chosen Apply with this selection would do besides what its lines
 *  say (`applyDiagnostics`): the same findings the Apply refuses or allows with.
 *  `null` when the selection cannot be built at all (the Apply names that). `result`
 *  is the document the selection would make and `theirs` the proposal's own, for the
 *  names the findings are worded with. Pure read. */
export function diagnosticsForPending(p: PendingProposal, plan: ThreeWayPlan, selection: HunkSelection): { findings: ApplyDiagnostics; result: DiagDoc; theirs: DiagDoc } | null {
  const proposed = proposedGraph(p)
  const g = useGraphStore.getState()
  const built = buildSelectiveApply({ target: { nodes: g.nodes, edges: g.edges }, proposedFull: proposed, plan, selection })
  if (!built.ok) return null
  const live: DiagDoc = { nodes: g.nodes, edges: g.edges, kinds: g.kinds, time: g.time, timetables: g.timetables, modelVersion: g.modelVersion }
  const theirs: DiagDoc = { nodes: proposed.nodes, edges: proposed.edges, kinds: proposed.kinds, time: proposed.time, timetables: proposed.timetables, modelVersion: g.modelVersion }
  const chosen = chosenResultDoc(live, built)
  return { findings: applyDiagnostics({ target: live, proposed: theirs, result: chosen.result, taken: chosen.taken, changed: splitEngineChanges(plan, selection) }), result: chosen.result, theirs }
}

/** the live target digest a hunk selection is being built against — passed back
 *  to `applyProposal` as `expectTargetDigest` so a moved target is rejected
 *  (`target-moved`) instead of silently re-using a stale selection. Includes the
 *  live saved `frames` (SEMANTICS-R5.md §R5-6 — a frame edit flips `dirty` and
 *  moves this digest, exactly like a `label` rename); it must stay identical to
 *  `projectStore`'s `liveDigest()`, which is what Apply checks it against. */
export function currentTargetDigest(): string {
  return digestOfCanonical(liveTargetContent())
}

/** §R7 — whole-proposal Apply. `confirmed` is the §R7A.4 consent (required for
 *  every non-`exact` class); `expectTargetDigest` pins the snapshot the
 *  confirmation was shown against. Re-gates / re-validates / re-classifies. */
export function applyPendingProposal(
  p: PendingProposal,
  opts: { confirmed?: boolean; expectTargetDigest?: string; selection?: HunkSelection } = {},
): ApplyResult {
  return useProjectStore.getState().applyProposal(
    { project: p.project, base: p.base, proposed: proposedGraph(p) },
    { confirmed: opts.confirmed, expectTargetDigest: opts.expectTargetDigest, selection: opts.selection },
  )
}

/** §R10.5 — "Open as a document": adopt the proposed content, no apply, no new
 *  revision, base pinned for re-export. */
export function openPendingProposalAsDocument(p: PendingProposal): void {
  // #874 (SEMANTICS-R.md §R1 "Run settings") — another document: the
  // proposal's run settings apply here, and only here (never in the Review or
  // an Apply), by the SAME rule as a file open (`appliedRunSettings`): its
  // `runSettings` when a plain object, else its `recommendedRunConfig`. The
  // lock is set inside the one swap; the Monte Carlo config and the Timeline
  // series right after it. With neither, the Monte Carlo config stays as it
  // was, and the series and the lock go to their defaults, as a file open does.
  const applied = appliedRunSettings(deserialize(p.proposedText))
  useProjectStore.getState().openProposalAsDocument(p.project, p.base, proposedGraph(p), { canvasLocked: applied?.canvasLocked === true })
  useMcStore.getState().applyRecommended(applied)
}

export type { Viewport }
