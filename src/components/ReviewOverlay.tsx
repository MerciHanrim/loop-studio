import { useMemo, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import type { UnitLine } from '../model/applyDiagnostics'
import { kindsDiff, type KindsDiffRow } from '../model/kindsDiff'
import { anyUnchecked } from '../model/phases'
import { dataImportsDependents, digestOfCanonical, edgeKindFields, edgeKindSplits, linesWithoutNodes, tablesSplitBy, type DataImportsHunk, type FramesHunk, type HunkSelection, type PhasesHunk, type ProposalHunk, type ThreeWayPlan } from '../model/revision'
import type { TimeUnit } from '../model/units'
import { useDataImportStore } from '../store/dataImportStore'
import { snapshotFrames, useFrameStore } from '../store/frameStore'
import { useGraphStore } from '../store/graphStore'
import { useProjectStore, type ApplyClassification, type ApplyFailReason } from '../store/projectStore'
import { useReviewStore } from '../store/reviewStore'
import { reviewTargetOf } from '../store/reviewTarget'
import {
  applyPendingProposal,
  defaultGraphChoicesForPending,
  diagnosticsForPending,
  openPendingProposalAsDocument,
  phaseTimingForPending,
  threeWayForPending,
  type PendingProposal,
} from '../store/revisionIO'
import { diagnosticLines, LINE_TITLE, unitMisreadTexts } from '../ui/applyDiagnosticsText'
import { useSimStore } from '../store/simStore'
import { useUiStore } from '../store/uiStore'
import { useIsMobile } from '../ui/media'
import { invalidTargetText, reviewModel, type ReviewModel } from '../ui/revisionActions'
import { ConfirmDialog } from './ConfirmDialog'
import { useDialogFocus } from './useDialogFocus'
import { useArrowGlyph, useT, type MessageKey } from '../i18n'
import { isolateAuto, isolateLtr } from '../i18n/bidiIsolate'
import { MobileSheet } from './mobile/MobileSheet'
import { InlineHintNote } from './HintNote'
import { Icon } from '../ui/icons'
import { DialogBoundary } from './DialogBoundary'
import { CrashProbe } from '../dev/crashProbe'
import { crashInRender } from '../dev/crashProbeArm'

type TFn = ReturnType<typeof useT>

// SEMANTICS-R.md §R7 / §R7A / §R10.5 — the non-destructive Review surface. The
// desktop dialog and the mobile sheet render the SAME body and use the SAME
// apply rules (revisionActions + projectStore). Importing a proposal only opens
// this; nothing in the graph / sim / undo / project moves until Apply or "Open
// as a document".

// `invalid-target` (#420) is not keyed here: its text names the node, see
// `invalidTargetText`
const GATE_KEY: Record<Exclude<ReviewModel['gate'], 'ok' | 'invalid-target'>, MessageKey> = {
  'wrong-project': 'review.gate.wrongProject',
  'no-target': 'review.gate.noTarget',
  'target-is-proposal': 'review.gate.targetIsProposal',
  'version-mismatch': 'review.gate.versionMismatch',
}

const CLASS_KEY: Record<NonNullable<ReviewModel['classification']>, MessageKey> = {
  exact: 'review.class.exact',
  divergent: 'review.class.divergent',
  unknown: 'review.class.unknown',
}

function DiffSummary({ m }: { m: ReviewModel }) {
  const t = useT()
  const n = m.diff.summary.nodes
  const e = m.diff.summary.edges
  if (m.diff.summary.empty) return <p className="review__diff">{t('review.diff.none')}</p>
  const part = (label: string, s: { added: number; removed: number; changed: number }) =>
    s.added || s.removed || s.changed ? (
      <span className="review__diff-part">
        {label}: {s.added ? `+${s.added} ` : ''}
        {s.removed ? `−${s.removed} ` : ''}
        {s.changed ? `~${s.changed}` : ''}
      </span>
    ) : null
  return (
    <p className="review__diff">
      {part(t('review.diff.nodes'), n)}
      {part(t('review.diff.edges'), e)}
      {m.diff.summary.runConfigChanged ? (
        <span className="review__diff-part">{t('review.diff.runConfig')}</span>
      ) : null}
      {/* SEMANTICS-R5.md §R5-6 — the graph-level saved `frames` array (cosmetic) */}
      {m.diff.summary.framesChanged ? (
        <span className="review__diff-part">{t('review.diff.frames')}</span>
      ) : null}
      {/* #855 / SEMANTICS-R8.md §R8-6 — the imported tables (a proposal that changed only them used to read "No graph changes") */}
      {m.diff.summary.dataImportsChanged ? (
        <span className="review__diff-part" data-diff="data-imports">{t('review.diff.dataImports')}</span>
      ) : null}
      {/* SEMANTICS-R13.md §R13-5 — the graph-level engine keys have no hunk, but a
          difference in one is named here (a proposal that changed only its timetables
          used to read "No graph changes") */}
      {m.diff.summary.timetablesChanged ? (
        <span className="review__diff-part" data-diff="timetables">{t('panels.timetables.title')}</span>
      ) : null}
      {m.diff.summary.stepLengthChanged ? (
        <span className="review__diff-part" data-diff="step-length">{t('panels.time.title')}</span>
      ) : null}
      {m.diff.summary.kindsChanged ? (
        <span className="review__diff-part" data-diff="kinds">{t('panels.kinds.title')}</span>
      ) : null}
      {/* §R13-4 — the phases of a run (docs/run-phases.md) */}
      {m.diff.summary.phasesChanged ? (
        <span className="review__diff-part" data-diff="phases">{t('review.diff.phases')}</span>
      ) : null}
    </p>
  )
}

// ── per-hunk selection (§R7.2) ───────────────────────────────────────────

const shortVal = (v: unknown): string => {
  if (v === undefined) return '—'
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > 40 ? `${s.slice(0, 39)}…` : s
}

/** default: pre-accept everything that applies cleanly; leave conflicts and
 *  no-ops for the user (a conflict left unset means "keep mine"). A clean node
 *  `remove` is pre-accepted only when every one of its `dependents` is itself a
 *  `remove` hunk — then those removals are pre-accepted too (visible rows, no
 *  hidden cascade). If any dependent is a retarget, the node `remove` is left
 *  for the user to handle deliberately; a `blockedBy` node is never accepted. */
function defaultSelection(plan: ThreeWayPlan, graph: Pick<HunkSelection, 'kinds' | 'time' | 'timetables' | 'phases'>): HunkSelection {
  const byId = new Map(plan.hunks.map((h) => [h.id, h]))
  const accept: Record<string, boolean> = {}
  const fieldChoices: Record<string, Record<string, 'proposed' | 'yours'>> = {}
  for (const h of plan.hunks) {
    if (h.kind === 'change') {
      const fc: Record<string, 'proposed' | 'yours'> = {}
      for (const f of h.fields ?? []) if (f.verdict === 'clean') fc[f.field] = 'proposed'
      if (Object.keys(fc).length) fieldChoices[h.id] = fc
    } else if (h.verdict === 'clean' && !h.blockedBy?.length) {
      const deps = h.dependents ?? []
      const allRemovable = deps.every((d) => byId.get(d)?.kind === 'remove')
      if (h.kind === 'remove' && h.elementType === 'node' && !allRemovable) continue
      accept[h.id] = true
      if (h.kind === 'remove' && h.elementType === 'node') for (const d of deps) accept[d] = true
    }
  }
  // SEMANTICS-R5.md §R5-6 — pre-accept a CLEAN `frames` hunk (target still at
  // base); leave a `conflict` (a third array) for the user; `noop` is nothing.
  const frames: HunkSelection['frames'] = plan.frames?.verdict === 'clean' ? 'proposed' : 'yours'
  // #855 — the imported tables, the same way: a CLEAN line is pre-accepted. A
  // conflicting one is left unchecked (taking it replaces the person's own
  // tables), and so is every Parameter that depends on it, so the defaults are
  // never a selection the Apply refuses.
  const dataImports: HunkSelection['dataImports'] = plan.dataImports?.verdict === 'clean' ? 'proposed' : 'yours'
  const seeded: HunkSelection = { accept, fieldChoices, frames, dataImports, ...graph }
  const split = tablesSplitBy(plan, seeded)
  for (const id of split?.hunks ?? []) {
    delete accept[id]
    delete fieldChoices[id]
  }
  // #871 — nor a line whose end needs a node the defaults do not take (a line
  // nothing can complete is a conflict, never seeded): leave the line too
  for (const { edge } of linesWithoutNodes(plan, seeded)) {
    delete accept[edge]
    delete fieldChoices[edge]
  }
  // #857 — nor a connection's kind change taken apart (a conflict on one of its
  // fields, the clean ones ticked): keep every field of the kind change, so the
  // defaults are never a selection the Apply refuses. Independent fields stay ticked.
  for (const { edge } of edgeKindSplits(plan, seeded)) {
    const h = byId.get(edge)
    const fc = fieldChoices[edge]
    if (!h || !fc) continue
    for (const f of edgeKindFields(h)) delete fc[f]
    if (!Object.keys(fc).length) delete fieldChoices[edge]
  }
  // #558 / SEMANTICS-R13.md §R13-6 — the kinds table, the step length, the
  // timetables and the phases: a CLEAN one is pre-accepted, and the phases only
  // when the timing those defaults leave is the proposal's (`defaultGraphChoices`)
  return seeded
}

function selectionCount(sel: HunkSelection): number {
  let n = Object.values(sel.accept).filter(Boolean).length
  for (const fc of Object.values(sel.fieldChoices)) n += Object.values(fc).filter((c) => c === 'proposed').length
  for (const unit of [sel.frames, sel.dataImports, sel.phases, sel.kinds, sel.time, sel.timetables]) if (unit === 'proposed') n += 1
  return n
}

/** the names both sides do not hold alike: added, removed or changed, in the proposal's order first */
function changedNames<T>(yours: readonly T[] | null, theirs: readonly T[] | null, id: (x: T) => string, name: (x: T) => string): string {
  const mine = new Map((yours ?? []).map((x) => [id(x), x]))
  const other = new Map((theirs ?? []).map((x) => [id(x), x]))
  const out: string[] = []
  for (const [k, x] of other) if (JSON.stringify(mine.get(k)) !== JSON.stringify(x)) out.push(name(x))
  for (const [k, x] of mine) if (!other.has(k)) out.push(name(x))
  return out.join(', ')
}

const TIME_UNIT_WORD: Record<TimeUnit, MessageKey> = { s: 'panels.time.unit.s', min: 'panels.time.unit.min', h: 'panels.time.unit.h', d: 'panels.time.unit.d' }

/** #558 (SEMANTICS-R14.md §R14-2) — the kinds table, the step length and the
 *  timetables: one row each, with the mechanics of the `frames` row. Checked ⇒
 *  take the proposal's WHOLE unit; unchecked ⇒ keep the target's. The row says
 *  what differs, so a table is not taken blind. */
function UnitHunkRows({ plan, sel, onUnit }: { plan: ThreeWayPlan; sel: HunkSelection; onUnit: (line: UnitLine, choice: 'proposed' | 'yours') => void }) {
  const t = useT()
  const stepText =(time: { step: { value: number; unit: TimeUnit } } | null) => (time ? `${time.step.value} ${t(TIME_UNIT_WORD[time.step.unit])}` : t('panels.time.none'))
  const rows: { line: UnitLine; verdict: string; text: string; detail?: KindsDiffRow[] }[] = []
  const k = plan.kinds
  if (k && k.verdict !== 'noop') {
    rows.push({
      line: 'kinds',
      verdict: k.verdict,
      text: t('review.hunk.kindsTake', { names: isolateAuto(changedNames(k.yours, k.proposed, (x) => x.name, (x) => x.name)) }),
      // what a number would mean under each table: a kind's base unit, and what one of each of its units is worth
      detail: kindsDiff(k.yours, k.proposed),
    })
  }
  const s = plan.time
  if (s && s.verdict !== 'noop') rows.push({ line: 'time', verdict: s.verdict, text: t('review.hunk.timeTake', { yours: isolateAuto(stepText(s.yours)), theirs: isolateAuto(stepText(s.proposed)) }) })
  const tt = plan.timetables
  if (tt && tt.verdict !== 'noop') rows.push({ line: 'timetables', verdict: tt.verdict, text: t('review.hunk.timetablesTake', { names: isolateAuto(changedNames(tt.yours, tt.proposed, (x) => x.id, (x) => x.label)) }) })
  return (
    <>
      {rows.map((r) => (
        <li key={`graph:${r.line}`} className={`review__hunk review__hunk--${r.verdict}`}>
          <div>
            <label className="review__hunk-head">
              <input type="checkbox" data-hunk={r.line} checked={sel[r.line] === 'proposed'} onChange={(e) => onUnit(r.line, e.target.checked ? 'proposed' : 'yours')} />
              <span>
                {t(LINE_TITLE[r.line])} {r.text}
                {r.verdict === 'conflict' ? <span className="review__hunk-tag">{t('review.hunk.bothChanged')}</span> : null}
              </span>
            </label>
            {r.detail && r.detail.length > 0 ? (
              <div className="review__fields" data-testid="review-kinds-detail">
                {r.detail.map((d) => (
                  <div key={`${d.kind}:${d.what}:${d.what === 'unit' ? d.unit : ''}`} className="review__field-row" data-kinds-row={d.what}>
                    <span className="review__kinds-name">
                      <bdi dir="auto">{d.kind}</bdi>
                      {d.what === 'baseUnit' ? ` · ${t('panels.kinds.baseUnit')}` : d.what === 'conserved' ? ` · ${t('panels.kinds.conserved')}` : null}
                      {d.what === 'unit' ? (
                        <>
                          {' · 1 '}
                          <bdi dir="auto">{d.unit}</bdi>
                        </>
                      ) : null}
                    </span>
                    <span className="review__field-vals">
                      <ValueChange from={kindsValue(d, d.yours)} to={kindsValue(d, d.theirs)} />
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </li>
      ))}
    </>
  )
}

/** a value as it is and as the proposal has it. The one place the review draws that
 *  arrow, for a field of a node or a line and for a row of the kinds table alike. */
function ValueChange({ from, to }: { from: string; to: string }) {
  // §L9.3 — a direction-aware CHARACTER from the shared table, never a transform
  // `before-after` and NOT `graph-relation`: this arrow says a value changed from
  // one thing to another, which is reading flow, not an edge in the model graph
  const beforeAfter = useArrowGlyph('before-after')
  return (
    <>
      <code dir="auto">{from}</code> {beforeAfter} <code dir="auto">{to}</code>
    </>
  )
}

/** one side of a kinds-table difference as the review prints a value: a missing one is a dash */
function kindsValue(d: KindsDiffRow, side: string | boolean | null): string {
  if (d.what === 'kind') return side ? d.kind : shortVal(undefined)
  return side === null ? shortVal(undefined) : shortVal(side)
}

/** SEMANTICS-R13.md §R13-4 — the single graph-level `phases` hunk, as the
 *  `frames` one: checked ⇒ take the proposal's WHOLE list (or clear it);
 *  unchecked ⇒ keep the target's. Never a per-phase choice. */
function PhasesHunkRow({ h, sel, onPhases }: { h: PhasesHunk; sel: HunkSelection; onPhases: (choice: 'proposed' | 'yours') => void }) {
  const t = useT()
  const yours = h.yours?.length ?? 0
  const theirs = h.proposed?.length ?? 0
  const yoursMarked = anyUnchecked(h.yours ?? [])
  const theirsMarked = anyUnchecked(h.proposed ?? [])
  return (
    <div>
      <label className="review__hunk-head">
        <input type="checkbox" data-hunk="phases" checked={sel.phases === 'proposed'} onChange={(e) => onPhases(e.target.checked ? 'proposed' : 'yours')} />
        <span>
          {t('review.hunk.phasesTitle')}{' '}
          {theirs === 0 ? t('review.hunk.phasesClear', { yours }) : t('review.hunk.phasesTake', { yours, theirs })}
          <span className="review__field-tag">{t('review.diff.phases')}</span>
          {/* SEMANTICS-R15.md §R15-5 — the mark is part of the phases: say when taking them brings it, or takes it off */}
          {theirsMarked && !yoursMarked ? <span className="review__hunk-tag" data-phase-mark="brings">{t('review.hunk.phasesMarked')}</span> : null}
          {!theirsMarked && yoursMarked ? <span className="review__hunk-tag" data-phase-mark="clears">{t('review.hunk.phasesUnmarked')}</span> : null}
          {h.verdict === 'conflict' ? <span className="review__hunk-tag">{t('review.hunk.bothChanged')}</span> : null}
        </span>
      </label>
    </div>
  )
}

/** SEMANTICS-R5.md §R5-6 — the single graph-level saved-`frames` hunk. One
 *  checkbox: checked ⇒ take the proposal's WHOLE array (or clear it); unchecked
 *  ⇒ keep the target's. Never a per-entry choice (§R5-D7). */
function FramesHunkRow({
  h,
  sel,
  onFrames,
}: {
  h: FramesHunk
  sel: HunkSelection
  onFrames: (choice: 'proposed' | 'yours') => void
}) {
  const t = useT()
  const yours = h.yours?.length ?? 0
  const theirs = h.proposed?.length ?? 0
  return (
    <div>
      <label className="review__hunk-head">
        <input
          type="checkbox"
          checked={sel.frames === 'proposed'}
          onChange={(e) => onFrames(e.target.checked ? 'proposed' : 'yours')}
        />
        <span>
          {t('review.hunk.framesTitle')}{' '}
          {theirs === 0
            ? t('review.hunk.framesClear', { yours })
            : t('review.hunk.framesTake', { yours, theirs })}
          <span className="review__field-tag">{t('review.diff.frames')}</span>
          {h.verdict === 'conflict' ? (
            <span className="review__hunk-tag">{t('review.hunk.bothChanged')}</span>
          ) : null}
        </span>
      </label>
    </div>
  )
}

/** #855 / SEMANTICS-R8.md §R8-6 — the single graph-level imported-tables line.
 *  Checked ⇒ take the proposal's WHOLE list of tables; unchecked ⇒ keep the
 *  document's. The line names the tables it brings in, changes and, since the
 *  whole list is replaced, the ones it would remove, before it is checked. */
function DataImportsHunkRow({ h, sel, onDataImports }: { h: DataImportsHunk; sel: HunkSelection; onDataImports: (choice: 'proposed' | 'yours') => void }) {
  const t = useT()
  const mine = new Map((h.yours ?? []).map((x) => [x.sourceTableId, x]))
  const theirs = new Map((h.proposed ?? []).map((x) => [x.sourceTableId, x]))
  const brings = [...theirs.values()].filter((x) => !mine.has(x.sourceTableId)).map((x) => x.label)
  const changes = [...theirs.values()].filter((x) => mine.has(x.sourceTableId) && JSON.stringify(mine.get(x.sourceTableId)) !== JSON.stringify(x)).map((x) => x.label)
  const removes = [...mine.values()].filter((x) => !theirs.has(x.sourceTableId)).map((x) => x.label)
  return (
    <div>
      <label className="review__hunk-head">
        <input type="checkbox" data-hunk="data-imports" checked={sel.dataImports === 'proposed'} onChange={(e) => onDataImports(e.target.checked ? 'proposed' : 'yours')} />
        <span>
          {t('review.hunk.dataImportsTitle')}
          <span className="review__field-tag">{t('review.diff.dataImports')}</span>
          {h.verdict === 'conflict' ? <span className="review__hunk-tag">{t('review.hunk.bothChanged')}</span> : null}
        </span>
      </label>
      {brings.length ? <div className="review__hunk-dep" data-tables="brings">{t('review.hunk.dataImportsBrings', { names: isolateAuto(brings.join(', ')) })}</div> : null}
      {changes.length ? <div className="review__hunk-dep" data-tables="changes">{t('review.hunk.dataImportsChanges', { names: isolateAuto(changes.join(', ')) })}</div> : null}
      {removes.length ? <div className="review__hunk-dep review__hunk-dep--blocked" data-tables="removes">{t('review.hunk.dataImportsRemoves', { names: isolateAuto(removes.join(', ')) })}</div> : null}
    </div>
  )
}

function HunkList({
  plan,
  sel,
  onToggleAccept,
  onField,
  onFrames,
  onDataImports,
  onPhases,
  onUnit,
}: {
  plan: ThreeWayPlan
  sel: HunkSelection
  onToggleAccept: (id: string, v: boolean) => void
  onField: (id: string, field: string, choice: 'proposed' | 'yours') => void
  onFrames: (choice: 'proposed' | 'yours') => void
  onDataImports: (choice: 'proposed' | 'yours') => void
  onPhases: (choice: 'proposed' | 'yours') => void
  onUnit: (line: UnitLine, choice: 'proposed' | 'yours') => void
}) {
  const t = useT()
  const actionable = plan.hunks.filter(
    (h) => h.verdict !== 'noop' || (h.fields ?? []).some((f) => f.verdict !== 'noop'),
  )
  const framesRow = plan.frames && plan.frames.verdict !== 'noop' ? plan.frames : null
  const tablesRow = plan.dataImports && plan.dataImports.verdict !== 'noop' ? plan.dataImports : null
  const phasesRow = plan.phases && plan.phases.verdict !== 'noop' ? plan.phases : null
  const unitRows = [plan.kinds, plan.time, plan.timetables].some((u) => u && u.verdict !== 'noop')
  // #855 — the table each Parameter line needs, named on the line
  const needs = dataImportsDependents(plan)
  const tableLabel = (id: string) => plan.dataImports?.proposed?.find((x) => x.sourceTableId === id)?.label ?? id
  // #871 — the nodes each taken line still lacks, recomputed on every choice
  const lacking = new Map(linesWithoutNodes(plan, sel).map((l) => [l.edge, l.nodes]))
  // #857 — the connections whose kind change the choices take apart, recomputed on every choice
  const kindSplit = new Map(edgeKindSplits(plan, sel).map((s) => [s.edge, s.fields]))
  if (!actionable.length && !framesRow && !tablesRow && !phasesRow && !unitRows) return <p className="review__stamp">{t('review.hunks.none')}</p>
  return (
    <ul className="review__hunks">
      {actionable.map((h) => (
        <li key={`${h.elementType}:${h.id}`} className={`review__hunk review__hunk--${h.verdict}`}>
          <HunkRow
            h={h}
            sel={sel}
            onToggleAccept={onToggleAccept}
            onField={onField}
            needsTable={needs.has(h.id) ? tableLabel(needs.get(h.id)!) : null}
            lacksNodes={h.elementType === 'edge' ? (lacking.get(h.id) ?? null) : null}
            kindSplit={h.elementType === 'edge' ? (kindSplit.get(h.id) ?? null) : null}
          />
        </li>
      ))}
      {framesRow ? (
        <li key="graph:frames" className={`review__hunk review__hunk--${framesRow.verdict}`}>
          <FramesHunkRow h={framesRow} sel={sel} onFrames={onFrames} />
        </li>
      ) : null}
      {tablesRow ? (
        <li key="graph:dataImports" className={`review__hunk review__hunk--${tablesRow.verdict}`}>
          <DataImportsHunkRow h={tablesRow} sel={sel} onDataImports={onDataImports} />
        </li>
      ) : null}
      {/* #558 — in the order one leans on the next: units, step length, timetables, then the phases that count its steps */}
      <UnitHunkRows plan={plan} sel={sel} onUnit={onUnit} />
      {phasesRow ? (
        <li key="graph:phases" className={`review__hunk review__hunk--${phasesRow.verdict}`}>
          <PhasesHunkRow h={phasesRow} sel={sel} onPhases={onPhases} />
        </li>
      ) : null}
    </ul>
  )
}

function HunkRow({
  h,
  sel,
  onToggleAccept,
  onField,
  needsTable,
  lacksNodes,
  kindSplit,
}: {
  h: ProposalHunk
  sel: HunkSelection
  onToggleAccept: (id: string, v: boolean) => void
  onField: (id: string, field: string, choice: 'proposed' | 'yours') => void
  /** #855 — the label of the imported table this Parameter line depends on */
  needsTable: string | null
  /** #871 — an edge line the selection takes: the nodes its ends still lack */
  lacksNodes: string[] | null
  /** #857 — a connection whose kind change the choices take apart: its fields that must go together */
  kindSplit: string[] | null
}) {
  const t = useT()
  // #871 — a line's ends: a node nothing brings back makes it untakeable; a node
  // another line brings back is named while the selection takes this line without it
  const missing = h.missingNodes ?? []
  const lackedNeeds = (lacksNodes ?? []).filter((n) => !missing.includes(n))
  const needs = (
    <>
      {needsTable !== null ? (
        <div className="review__hunk-dep" data-needs-table="">
          {t('review.hunk.needsTable', { name: isolateAuto(needsTable) })}
        </div>
      ) : null}
      {missing.length ? (
        <div className="review__hunk-dep review__hunk-dep--blocked" data-missing-node="">
          {t('review.hunk.missingNode', { nodes: isolateLtr(missing.join(', ')) })}
        </div>
      ) : null}
      {lackedNeeds.length ? (
        <div className="review__hunk-dep review__hunk-dep--blocked" data-needs-node="">
          {t('review.hunk.needsNode', { nodes: isolateLtr(lackedNeeds.join(', ')) })}
        </div>
      ) : null}
      {kindSplit?.length ? (
        <div className="review__hunk-dep review__hunk-dep--blocked" data-kind-split="">
          {t('review.hunk.kindSplit', { fields: isolateLtr(kindSplit.join(', ')) })}
        </div>
      ) : null}
    </>
  )
  /** a "take theirs" that would put a line on a node nothing brings back */
  const cannotTake = (field: string, proposed: unknown): boolean =>
    missing.length > 0 && (h.yours === null || ((field === 'source' || field === 'target') && missing.includes(proposed as string)))
  if (h.kind !== 'change') {
    const blocked = !!h.blockedBy?.length
    return (
      <div>
        <label className="review__hunk-head">
          <input
            type="checkbox"
            checked={!!sel.accept[h.id]}
            disabled={h.verdict === 'noop' || blocked || missing.length > 0}
            onChange={(e) => onToggleAccept(h.id, e.target.checked)}
          />
          <span>
            {h.kind === 'add' ? t('review.hunk.add') : t('review.hunk.remove')} {h.elementType}{' '}
            <code dir="ltr">{h.id}</code>
            {h.verdict === 'conflict' && !blocked && !missing.length ? (
              <span className="review__hunk-tag">{t('review.hunk.bothChanged')}</span>
            ) : null}
          </span>
        </label>
        {h.dependents?.length ? (
          <div className="review__hunk-dep">
            {t('review.hunk.alsoRemove')} {h.dependents.map((e) => <code key={e} dir="ltr">{e}</code>)}
          </div>
        ) : null}
        {blocked ? (
          <div className="review__hunk-dep review__hunk-dep--blocked">
            {t('review.hunk.cantRemove')} {h.blockedBy!.map((e) => <code key={e} dir="ltr">{e}</code>)}{' '}
            {t('review.hunk.toThisNode')}
          </div>
        ) : null}
        {needs}
      </div>
    )
  }
  return (
    <div>
      <div className="review__hunk-head">
        {t('review.hunk.change')} {h.elementType} <code dir="ltr">{h.id}</code>
        {h.yours === null ? (
          <span className="review__hunk-tag">{t('review.hunk.youDeleted')}</span>
        ) : null}
      </div>
      <div className="review__fields">
        {(h.fields ?? [])
          .filter((f) => f.verdict !== 'noop')
          .map((f) => {
            const choice = (sel.fieldChoices[h.id] ?? {})[f.field] ?? 'yours'
            return (
              <div key={f.field} className={`review__field-row review__field-row--${f.verdict}`}>
                <span className="review__field-name" dir="ltr">
                  {f.field} <span className="review__field-tag" dir="ltr">{f.tag}</span>
                </span>
                {f.verdict === 'conflict' ? (
                  <span className="review__field-vals">
                    {t('review.field.base')} <code dir="auto">{shortVal(f.base)}</code> ·{' '}
                    {t('review.field.yours')} <code dir="auto">{shortVal(f.yours)}</code> ·{' '}
                    {t('review.field.theirs')} <code dir="auto">{shortVal(f.proposed)}</code>
                  </span>
                ) : (
                  <span className="review__field-vals">
                    <ValueChange from={shortVal(f.yours)} to={shortVal(f.proposed)} />
                  </span>
                )}
                <span className="review__field-choice">
                  <label>
                    <input
                      type="radio"
                      name={`${h.id}:${f.field}`}
                      checked={choice === 'proposed'}
                      disabled={cannotTake(f.field, f.proposed)}
                      onChange={() => onField(h.id, f.field, 'proposed')}
                    />
                    {t('review.field.takeTheirs')}
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={`${h.id}:${f.field}`}
                      checked={choice === 'yours'}
                      onChange={() => onField(h.id, f.field, 'yours')}
                    />
                    {t('review.field.keepMine')}
                  </label>
                </span>
              </div>
            )
          })}
      </div>
      {needs}
    </div>
  )
}

const FAIL_KEY: Record<
  Exclude<ApplyFailReason, 'needs-confirmation' | 'target-moved' | 'no-effective-change' | 'locked' | 'invalid-target'>,
  MessageKey
> = {
  'wrong-project': 'review.fail.wrongProject',
  'no-target': 'review.fail.noTarget',
  'target-is-proposal': 'review.fail.targetIsProposal',
  'version-mismatch': 'review.fail.versionMismatch',
  'payload-invalid': 'review.fail.payloadInvalid',
  'invalid-selection': 'review.fail.invalidSelection',
}

/** the §R7A whole-proposal confirmation copy — was `confirmationText()` */
function confirmText(t: TFn, m: ReviewModel): string {
  return t(m.classification === 'unknown' ? 'review.confirm.unknown' : 'review.confirm.default')
}

const EMPTY_SELECTION: HunkSelection = { accept: {}, fieldChoices: {} }

/** #625 item 5 — the dialog is mounted only while a proposal is pending, so the
 *  document subscriptions below cost nothing while Review is closed */
export function ReviewOverlay() {
  const t = useT()
  const pending = useReviewStore((s) => s.pending)
  const close = useReviewStore((s) => s.close)
  // #898 step 3 — an error in Review (its own render included) shows the recovery dialog (`DialogBoundary`), on the
  // phone too, where Review is a sheet
  return pending ? (
    <DialogBoundary open title={t('review.title')} onClose={close}>
      <ReviewDialog pending={pending} />
    </DialogBoundary>
  ) : null
}

function ReviewDialog({ pending }: { pending: PendingProposal }) {
  const t = useT()
  const close = useReviewStore((s) => s.close)
  const isMobile = useIsMobile()
  // #334 — an Apply edits the open document, so it waits for the edit lock to
  // be lifted; Open as a document (another document) stays available
  const editLocked = useUiStore((s) => s.canvasLocked)
  const dialogRef = useRef<HTMLDivElement>(null)
  // set once the store has told us a non-`exact` apply needs consent — carries
  // the class + the target digest THAT decision was made against (§R7A.4)
  const [armed, setArmed] = useState<{ cls: ApplyClassification; digest: string | null } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [mode, setMode] = useState<'whole' | 'hunks'>('whole')
  // #625 item 5 — the person's hunk choices, kept with the default selection they
  // were made on (`seeded` below): a recomputed plan brings its own defaults back
  const [picked, setPicked] = useState<{ on: HunkSelection | null; sel: HunkSelection } | null>(null)
  // the proposal the view was last reset for (a new one starts the view over)
  const [resetFor, setResetFor] = useState(pending)
  // #420 — "Open as a document" while Apply is refused for an open document
  // that cannot be projected asks first: it replaces that document for good
  const [confirmOpenDoc, setConfirmOpenDoc] = useState(false)
  const { fitView } = useReactFlow()

  // Recompute the model against the LIVE document on every change to what it is
  // judged against, so a target edited / swapped while this is open is reflected
  // immediately. #625 item 5 — the dialog subscribes to exactly that (the open
  // header and the document's revision content: nodes, edges, the saved frames
  // and data-import records, kinds, step length, timetables, phases, model
  // version) and passes it in as `target`; the store re-checks everything again
  // at the click regardless (authoritative).
  const open = useProjectStore((s) => s.open)
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const kinds = useGraphStore((s) => s.kinds)
  const time = useGraphStore((s) => s.time)
  const timetables = useGraphStore((s) => s.timetables)
  const phases = useGraphStore((s) => s.phases)
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const frames = useFrameStore((s) => s.frames)
  const dataImports = useDataImportStore((s) => s.tables)
  const target = useMemo(
    () => reviewTargetOf(open, { nodes, edges, frames: snapshotFrames(frames), dataImports, kinds, time, timetables, phases, modelVersion }),
    [open, nodes, edges, frames, dataImports, kinds, time, timetables, phases, modelVersion],
  )
  const model = useMemo(() => reviewModel(pending, target), [pending, target])
  const live = target.content
  const planCtx = useMemo(
    () =>
      model.gate === 'ok' && live
        ? (() => {
            const plan = threeWayForPending(pending, live)
            return { plan, digest: digestOfCanonical(live), graph: defaultGraphChoicesForPending(pending, plan, live) }
          })()
        : null,
    [pending, model.gate, live],
  )
  const openRev = open?.revisionId ?? null
  const plan = planCtx?.plan ?? null
  const graphDefaults = planCtx?.graph ?? null

  // a new proposal: no confirmation armed, no error, the whole view, no replace
  // confirmation — adjusted during render, so nothing is drawn with the old ones
  if (resetFor !== pending) {
    setResetFor(pending)
    setArmed(null)
    setErr(null)
    setMode('whole')
    setConfirmOpenDoc(false)
  }

  // the selection each (re)computed plan starts with; the person's choices hold
  // until the plan is computed again (a hunk unchecked by hand is then checked
  // again — the behaviour as it was, recorded as an observation in #625)
  const seeded = useMemo(() => (plan && graphDefaults ? defaultSelection(plan, graphDefaults) : null), [plan, graphDefaults])
  const sel: HunkSelection = picked && picked.on === seeded ? picked.sel : (seeded ?? EMPTY_SELECTION)
  const setSel = (next: (s: HunkSelection) => HunkSelection) =>
    setPicked((p) => ({ on: seeded, sel: next(p && p.on === seeded ? p.sel : (seeded ?? EMPTY_SELECTION)) }))

  // #558 — what the selection would do besides what its lines say: a value read in
  // another unit (refused), a run the checks would newly refuse, a table read under
  // the open document's definition. Recomputed with every choice.
  const diagnostics = useMemo(
    () => (pending && plan && mode === 'hunks' ? diagnosticsForPending(pending, plan, sel) : null),
    [pending, plan, mode, sel],
  )
  const diagLines = useMemo(() => (diagnostics ? diagnosticLines(diagnostics, t) : []), [diagnostics, t])
  // #855 — Parameters taken without the imported table they depend on: the same
  // rule `buildSelectiveApply` refuses with, shown before the Apply is pressed
  const tablesSplit = useMemo(() => (plan && mode === 'hunks' ? tablesSplitBy(plan, sel) : null), [plan, mode, sel])
  // #871 — lines taken without a node one of their ends needs: named on the line's
  // own row (HunkList), and the Apply stays off, by the rule `buildSelectiveApply` uses
  const linesLacking = useMemo(() => (plan && mode === 'hunks' ? linesWithoutNodes(plan, sel) : []), [plan, mode, sel])
  // #857 — a connection's kind change taken apart: named on its row, Apply off, the rule `buildSelectiveApply` uses
  const kindSplits = useMemo(() => (plan && mode === 'hunks' ? edgeKindSplits(plan, sel) : []), [plan, mode, sel])
  const selectionRefused =
    diagLines.some((l) => l.kind === 'refuse') || tablesSplit !== null || linesLacking.length > 0 || kindSplits.length > 0

  // #423 — the desktop dialog keeps the shared dialog contract: focus moves in,
  // Tab stays inside, the page behind is inert, and Escape goes to the top
  // dialog only (the replace confirmation over Review closes alone). The phone's
  // sheet has its own hook in MobileSheet.
  useDialogFocus(!isMobile, dialogRef, close)

  const canApply = model.gate === 'ok'

  const afterMutation = () => {
    useSimStore.getState().pause()
    requestAnimationFrame(() => fitView({ duration: 0 }))
    close()
  }

  const doApply = () => {
    setErr(null)
    const res = applyPendingProposal(
      pending,
      armed ? { confirmed: true, expectTargetDigest: armed.digest ?? undefined } : {},
    )
    if (res.ok) {
      afterMutation()
      return
    }
    if (res.reason === 'locked') return // #334 — Apply is disabled while locked
    if (res.reason === 'invalid-target') {
      // #420 — refused before anything changed; pressing again refuses again
      setArmed(null)
      setErr(invalidTargetText(res.node))
      return
    }
    if (res.reason === 'needs-confirmation' || res.reason === 'target-moved') {
      // arm (or re-arm) against the snapshot the store just evaluated
      setArmed({ cls: res.classification ?? 'divergent', digest: res.targetDigest ?? null })
      if (res.reason === 'target-moved') {
        setErr(t('review.err.targetMoved'))
      }
      return
    }
    setArmed(null)
    if (res.reason === 'no-effective-change') {
      // #872 — the store judged the content as it is at the click
      setErr(t('review.class.alreadyHeld'))
      return
    }
    setErr(
      res.reason in FAIL_KEY
        ? t(FAIL_KEY[res.reason as keyof typeof FAIL_KEY])
        : t('review.err.generic', { reason: res.reason }),
    )
  }

  const doApplySelected = () => {
    setErr(null)
    const res = applyPendingProposal(pending, {
      selection: sel,
      expectTargetDigest: planCtx?.digest,
    })
    if (res.ok) {
      afterMutation()
      return
    }
    if (res.reason === 'locked') return // #334 — Apply is disabled while locked
    if (res.reason === 'invalid-target') {
      setErr(invalidTargetText(res.node)) // #420 — refused before anything changed
      return
    }
    if (res.reason === 'target-moved') {
      // planCtx/sel already re-seed from the fresh plan (deps below) — just say so
      setErr(t('review.err.targetMovedList'))
      return
    }
    if (res.reason === 'no-effective-change') {
      setErr(t('review.err.noEffect'))
      return
    }
    if (res.reason === 'invalid-selection' && res.unitMisreads?.length && diagnostics) {
      // #558 — the store's own gate, should the button have been reached anyway
      setErr(unitMisreadTexts(res.unitMisreads, [diagnostics.result, diagnostics.theirs], t).map((x) => x.text).join(' '))
      return
    }
    if (res.reason === 'invalid-selection' && res.needsTables) {
      // #855 — the store's own refusal, should the button have been reached anyway
      setErr(t('review.err.needsTables', { names: isolateAuto(res.needsTables.tables.map((x) => x.label).join(', ')) }))
      return
    }
    if (res.reason === 'invalid-selection') {
      // `res.reasons` / `res.detail` are structural specifics from the model
      // layer (English) — kept verbatim; the generic phrasing is localized.
      setErr((res.reasons?.length ? res.reasons.join(' ') : res.detail) ?? t('review.fail.invalidSelection'))
      return
    }
    setErr(
      res.reason in FAIL_KEY
        ? t(FAIL_KEY[res.reason as keyof typeof FAIL_KEY])
        : t('review.err.generic', { reason: res.reason }),
    )
  }

  const setField = (id: string, field: string, choice: 'proposed' | 'yours') =>
    setSel((s) => ({ ...s, fieldChoices: { ...s.fieldChoices, [id]: { ...(s.fieldChoices[id] ?? {}), [field]: choice } } }))
  // SEMANTICS-R5.md §R5-6 — the atomic graph-level `frames` choice
  const setFramesChoice = (choice: 'proposed' | 'yours') => setSel((s) => ({ ...s, frames: choice }))
  const setDataImportsChoice = (choice: 'proposed' | 'yours') => setSel((s) => ({ ...s, dataImports: choice }))
  // SEMANTICS-R13.md §R13-4 — the atomic graph-level `phases` choice
  const setPhasesChoice = (choice: 'proposed' | 'yours') => setSel((s) => ({ ...s, phases: choice }))
  // #558 — the atomic kinds table / step length / timetables choices
  const setUnitChoice = (line: UnitLine, choice: 'proposed' | 'yours') => setSel((s) => ({ ...s, [line]: choice }))
  // §R13-6 — would the Apply about to be made leave the phase names and the timing
  // they describe on different sides? Said before the Apply, never a gate.
  const phaseSplit =
    canApply && pending
      ? phaseTimingForPending(pending, mode === 'whole' ? { mode: 'whole' } : { mode: 'hunks', phases: sel.phases, timetables: sel.timetables, time: sel.time })
      : null
  const toggleAccept = (id: string, v: boolean) =>
    setSel((s) => {
      const accept = { ...s.accept, [id]: v }
      // a node removal drags its `remove`-kind dependents along; retarget
      // dependents are left for the user to resolve field-by-field
      const h = plan?.hunks.find((x) => x.id === id)
      if (h?.kind === 'remove' && h.elementType === 'node') {
        for (const dep of h.dependents ?? []) {
          if (plan?.hunks.find((x) => x.id === dep)?.kind === 'remove') accept[dep] = v
        }
      }
      return { ...s, accept }
    })

  const openDocNow = () => {
    setConfirmOpenDoc(false)
    openPendingProposalAsDocument(pending)
    afterMutation()
  }
  // #420 — with Apply refused for an open document that cannot be projected,
  // "Open as a document" is the one way forward, and it replaces that document
  // with no Undo back to it: ask first. Every other gate keeps opening at once.
  const doOpenDoc = () => {
    if (model.gate === 'invalid-target') setConfirmOpenDoc(true)
    else openDocNow()
  }

  if (import.meta.env.DEV) crashInRender('dialog-self')
  const body = (
    <div className="review__body">
      {import.meta.env.DEV ? <CrashProbe at="dialog" /> : null}
      {/* docs/contextual-inline-help.md §CIH3 #3 — first-open orientation for
          a surface the guided tour deliberately skips (§GT11); one insertion
          point covers both the desktop dialog and the mobile sheet below,
          since both render this same `body`. */}
      <InlineHintNote id="review-first-open" trigger={true}>
        {t('hint.review.body')}
      </InlineHintNote>
      <p className="review__by">
        {model.authorName ? (
          <>
            {t('review.byPrefix')} <strong dir="auto">{model.authorName}</strong>
          </>
        ) : (
          t('review.byAnon')
        )}{' '}
        <span className="review__unverified">{t('review.unverified')}</span>
      </p>
      {model.authorNote ? <p className="review__note" dir="auto">“{model.authorNote}”</p> : null}
      {model.createdAt ? (
        <p className="review__stamp">{t('review.fileSays', { stamp: model.createdAt })}</p>
      ) : null}
      {!model.sameProject && model.gate !== 'no-target' ? (
        <p className="review__stamp">{t('review.differentProject')}</p>
      ) : null}

      <DiffSummary m={model} />

      {model.gate === 'ok' ? (
        model.alreadyHeld ? (
          // #872 — in place of the class line: nothing would change
          <p className="review__class review__class--held" role="status" data-testid="review-already-held">
            {t('review.class.alreadyHeld')}
          </p>
        ) : model.classification ? (
          <p className={`review__class review__class--${model.classification}`}>
            {t(CLASS_KEY[model.classification])}
          </p>
        ) : null
      ) : (
        <p className="review__class review__class--blocked">
          {model.gate === 'invalid-target' ? invalidTargetText(model.invalidNode) : t(GATE_KEY[model.gate])}
        </p>
      )}
      <ConfirmDialog
        open={confirmOpenDoc}
        title={t('review.openDoc.replace.title')}
        body={t('review.openDoc.replace.body')}
        confirmLabel={t('review.action.openAsDoc')}
        onConfirm={openDocNow}
        onCancel={() => setConfirmOpenDoc(false)}
      />

      {armed ? (
        <p className="review__warn">{confirmText(t, { ...model, classification: armed.cls })}</p>
      ) : null}
      {err ? <p className="review__warn">{err}</p> : null}

      {canApply && mode === 'hunks' && plan ? (
        <div className="review__pick">
          <HunkList
            plan={plan}
            sel={sel}
            onToggleAccept={toggleAccept}
            onField={setField}
            onFrames={setFramesChoice}
            onDataImports={setDataImportsChoice}
            onPhases={setPhasesChoice}
            onUnit={setUnitChoice}
          />
        </div>
      ) : null}
      {canApply && mode === 'hunks' && tablesSplit ? (
        <p className="review__warn" role="status" data-testid="review-tables-needed">
          {t('review.err.needsTables', { names: isolateAuto(tablesSplit.tables.map((x) => x.label).join(', ')) })}
        </p>
      ) : null}
      {/* #558 — right under the lines they are about, and outside their scrolling box so
          that a long list cannot scroll them away: what this selection would do besides
          what the lines say. A refusing one also disables the Apply. */}
      {canApply && mode === 'hunks' && diagLines.length > 0 ? (
        <ul className="review__diag" data-testid="review-diagnostics" role="status">
          {diagLines.map((l) => (
            <li key={l.key} className={`review__diag-line review__diag-line--${l.kind}`} data-diag={l.kind}>
              {l.text}
            </li>
          ))}
        </ul>
      ) : null}

      {/* §R13-6 — the phase names and the timing would come from different sides */}
      {phaseSplit ? (
        <p className="review__warn review__phase-notice" role="status" data-testid="review-phase-notice" data-split={phaseSplit}>
          {t(phaseSplit === 'timing-only' ? 'review.phases.timingOnly' : 'review.phases.phasesOnly')}
        </p>
      ) : null}

      <div className="review__actions">
        {canApply && mode === 'whole' ? (
          <button type="button" className="btn btn--primary" onClick={doApply} disabled={editLocked || !!model.alreadyHeld}>
            {armed ? t('review.action.applyAnyway') : t('review.action.applyProposal')}
          </button>
        ) : null}
        {canApply && mode === 'hunks' ? (
          <button type="button" className="btn btn--primary" onClick={doApplySelected} disabled={editLocked || selectionRefused}>
            {t('review.action.applySelected', { count: selectionCount(sel) })}
          </button>
        ) : null}
        {canApply && !model.diff.summary.empty ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setErr(null)
              setArmed(null)
              setMode((m) => (m === 'whole' ? 'hunks' : 'whole'))
            }}
          >
            {mode === 'whole' ? t('review.action.chooseChanges') : t('review.action.wholeProposal')}
          </button>
        ) : null}
        <button type="button" className="btn" onClick={doOpenDoc}>
          {t('review.action.openAsDoc')}
        </button>
        <button type="button" className="btn btn--ghost" onClick={close}>
          {t('review.action.cancel')}
        </button>
      </div>
      <p className="review__foot">
        {t(mode === 'hunks' ? 'review.foot.hunks' : 'review.foot.whole', {
          parent: isolateLtr(openRev ? shortId(openRev) : '—'),
        })}
      </p>
    </div>
  )

  if (isMobile) {
    return (
      <MobileSheet title={t('review.title')} onClose={close} className="sheet--review">
        {body}
      </MobileSheet>
    )
  }

  return (
    <div className="review-scrim" onMouseDown={close}>
      <div
        ref={dialogRef}
        className="review"
        role="dialog"
        aria-modal="true"
        aria-label={t('review.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="review__head">
          <span className="review__title">{t('review.title')}</span>
          <button type="button" className="btn btn--icon" onClick={close} aria-label={t('review.close')}>
            <Icon name="close" />
          </button>
        </div>
        {body}
      </div>
    </div>
  )
}

function shortId(id: string): string {
  return id.replace(/^rev_/, '').slice(0, 6).toLowerCase()
}
