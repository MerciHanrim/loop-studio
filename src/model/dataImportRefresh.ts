// docs/data-import.md §DI11/§DI-D15..D21 -- Phase 2: the pure diff + commit
// engine. Operates over the WHOLE batch of stored tables (never just the one
// being refreshed) because a label recompose can reach into a dependent
// table's Parameters (§DI10's cross-table FK label resolution). Accepts
// ONLY a `ValidatedRefreshSnapshot` (dataImportRefreshValidate.ts) -- never
// raw pasted rows -- mirroring `buildImportCommit`'s own trust-boundary
// discipline for the first import.

import { nextId } from './factory'
import { NODE_H, NODE_W, gridPositions, nodeRect, rectsOverlap, shiftUntilClear, type Rect } from './dataImportCommit'
import { snapNodePosition } from './layout/grid'
import { composeFullRowLabel } from './dataImportValidate'
import { firstByKey, groupByKey, ImportTableLookup, PathIndex, tableLookup } from './dataImportIndex'
import type { ValidatedRefreshSnapshot } from './dataImportRefreshValidate'
import { findReferences, type NodeReference } from './dataImportReferences'
import { DI_ROWS_MAX, type ImportColumn, type ImportRow, type ImportSourceTable, type ModelSemanticsVersion, type SavedFrame } from './serialize'
import type { LoopEdge, LoopNode, ParameterData } from './types'

type Point = { x: number; y: number }

function paramData(n: LoopNode): ParameterData | null {
  return n.data.kind === 'parameter' ? n.data : null
}

/** A collision-safe join key for a (string, string) pair. A plain `${a}:${b}`
 *  template is NOT one-to-one under this module's own storage contract --
 *  neither `sourceKey` (free-form spreadsheet text) nor `sourceColumnId` is
 *  ever forbidden from containing a colon, so e.g. `('a:b', 'c')` and
 *  `('a', 'b:c')` would both join to `'a:b:c'`, letting two DIFFERENT
 *  generating triples look identical (masking a real §DI-D15 duplicate, or
 *  misapplying one cell's resolution choice to another). `JSON.stringify`
 *  of the pair disambiguates unconditionally regardless of either part's
 *  content. Exported as `cellResolutionKey` for `DataImportRefreshWizard.tsx`
 *  to build the EXACT same keys `buildRefreshCommit` reads back from
 *  `RefreshResolution`'s per-cell maps -- the UI and this module must never
 *  drift onto two different encodings of the same (sourceKey,
 *  sourceColumnId) pair. */
function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b])
}
export const cellResolutionKey = pairKey

// -- the per-`number`-cell three-way (§DI11 "the complete base/local/incoming
// three-way") -- a small, NEW, isolated comparator. NOT a reuse of Project
// Revision's `classifyAgainst`/`countThreeWayConflicts` (`revision.ts`):
// that machinery classifies a WHOLE DOCUMENT via canonical-digest comparison
// -- wrong granularity, and much heavier than a per-cell number compare
// needs. Verified directly against `revision.ts` before relying on it, per
// the doc's own "proposed, not yet fully verified" note. --------------------

export type CellState = 'unchanged' | 'source-only' | 'local-only' | 'converged' | 'conflict'

export function classifyCell(base: number, local: number, incoming: number): CellState {
  if (local === base && incoming === base) return 'unchanged'
  if (local === base && incoming !== base) return 'source-only'
  if (local !== base && incoming === base) return 'local-only'
  if (local !== base && incoming !== base && local === incoming) return 'converged'
  return 'conflict'
}

// -- row / cell lifecycle (§DI11's two-phase classification, §DI-D17) -------

export type CellLifecycle =
  | { kind: 'three-way'; sourceColumnId: string; nodeId: string; state: CellState; base: number; local: number; incoming: number }
  | { kind: 'locally-deleted'; sourceColumnId: string; base: number; incoming: number }
  // a column newly mapped THIS refresh (`snapshot.newSourceColumnIds`) --
  // always materializes, never a recreate/discard choice; distinct from
  // `locally-deleted`, which is an EXISTING column that lost its node.
  | { kind: 'added-cell'; sourceColumnId: string; incoming: number }
// A cell whose column already existed, has zero matching Parameters, AND no
// stored base at all is "already-discarded" -- the user previously chose
// discard. It is NOT represented here: it is silently skipped by `diffRefresh`
// so it never resurfaces, per §DI11 phase 2 item 6.

/** A sheet-sourced `label`-role constituent change (§DI11 "label composition
 *  has a different diff unit" mechanism 1) -- always auto-appliable, never a
 *  conflict. Also produced, uniformly, when the column was REMOVED this
 *  refresh (`incoming` reads as `''`) or newly mapped (`base` reads as `''`)
 *  -- both are just the two edges of the same base/incoming text compare. */
export type LabelConstituentChange = { sourceColumnId: string; base: string; incoming: string }

/** A `foreignKey`-role cell's VALUE re-pointing to a different key (§DI11
 *  mechanism 4) -- always surfaced, never auto-applied. Only produced for a
 *  column that survives the refresh (a REMOVED foreignKey column has no
 *  accept/reject choice at all -- it is simply dropped, per the removed-
 *  column rules below). */
export type FkChange = { sourceColumnId: string; base: string; incoming: string }

export type RowLifecycle =
  | { kind: 'added'; sourceKey: string; number: Record<string, number>; label: Record<string, string>; foreignKey: Record<string, string> }
  | { kind: 'missing'; sourceKey: string; dependents: readonly ImportForeignKeyDependency[] }
  | {
      kind: 'present'
      sourceKey: string
      cells: readonly CellLifecycle[]
      fkChanges: readonly FkChange[]
      labelConstituentChanges: readonly LabelConstituentChange[]
    }

/** §"Removed-column defaults, per role" / §DI-D20 -- `key` can never be
 *  removed (`validateRefreshSnapshot` already refuses that pairing), so it
 *  never appears here. */
export type RemovedColumnOutcome =
  | { role: 'number'; sourceColumnId: string; nodeIds: readonly string[] }
  | { role: 'label'; sourceColumnId: string }
  | { role: 'foreignKey'; sourceColumnId: string }

/** A dependent table's row whose `foreignKey` cell would still point at a
 *  key this refresh is dropping (§"A missing lookup row..."/§DI-D21). A
 *  DATA-MODEL dependency, never a graph reference -- kept structurally
 *  separate from `findReferences` (`dataImportReferences.ts`), which only
 *  ever scans the live graph. */
export type ImportForeignKeyDependency = { dependentTableId: string; dependentSourceKey: string; sourceColumnId: string }

export function findImportForeignKeyDependents(
  tables: readonly ImportSourceTable[],
  targetTableId: string,
  targetSourceKey: string,
): ImportForeignKeyDependency[] {
  const out: ImportForeignKeyDependency[] = []
  for (const t of tables) {
    for (const col of t.columns) {
      if (col.role !== 'foreignKey' || col.refTableId !== targetTableId) continue
      for (const row of t.rows) {
        if (row.foreignKey[col.sourceColumnId] === targetSourceKey) {
          out.push({ dependentTableId: t.sourceTableId, dependentSourceKey: row.sourceKey, sourceColumnId: col.sourceColumnId })
        }
      }
    }
  }
  return out
}

/** #423 — `findImportForeignKeyDependents` for every target key at once, built
 *  with the same walk (tables, then columns, then rows), so each key's list is
 *  in the same order the per-key scan returned. */
function foreignKeyDependentsByKey(tables: readonly ImportSourceTable[], targetTableId: string): Map<string, ImportForeignKeyDependency[]> {
  const out = new Map<string, ImportForeignKeyDependency[]>()
  for (const t of tables) {
    for (const col of t.columns) {
      if (col.role !== 'foreignKey' || col.refTableId !== targetTableId) continue
      for (const row of t.rows) {
        const key = row.foreignKey[col.sourceColumnId]
        if (key === undefined) continue
        const dep = { dependentTableId: t.sourceTableId, dependentSourceKey: row.sourceKey, sourceColumnId: col.sourceColumnId }
        const list = out.get(key)
        if (list) list.push(dep)
        else out.set(key, [dep])
      }
    }
  }
  return out
}

/** §DI-D15 -- two or more ACTIVE Parameters sharing one generating triple is
 *  a data-integrity error, never a state to classify. `sourceTableId` is
 *  included so a cross-table consumer (the CSV exporter) can use the exact
 *  same shape without re-deriving it. */
export type DuplicateTripleError = { sourceTableId: string; sourceKey: string; sourceColumnId: string; nodeIds: string[] }

/** The refusal detail `buildRefreshCommit` returns when a resolution tries
 *  to unlink or delete a `missing` row still FK-referenced elsewhere. */
export type MissingRowDependencyError = { sourceKey: string; dependents: readonly ImportForeignKeyDependency[] }

/** A `label`-role cell change (or removal) on the refreshed table reaching
 *  another table's Parameter through an FK (§DI10 -- label composition
 *  never chases a target row's own FK columns transitively, so this is
 *  triggered ONLY by a `label`-role change, never a `foreignKey`-role one). */
export type CrossTableImpact = { dependentTableId: string; dependentSourceKey: string; sourceColumnId: string }

// A REAL runtime symbol (never `declare const`, which has no runtime value
// and throws when used as a computed property key -- the exact trap fixed
// in `dataImportRefreshValidate.ts`'s own `REFRESH_BRAND` earlier this
// phase). Never exported, so `RefreshDiffPlan` is unconstructable outside
// this module.
const DIFF_BRAND: unique symbol = Symbol('RefreshDiffPlan')

export type RefreshDiffPlan = {
  readonly refreshingTableId: string
  /** carried through untouched -- `resolvedColumns` / `newSourceColumnIds`
   *  are still available at commit time, so `buildRefreshCommit` never
   *  re-derives column choices from raw pairings. */
  readonly snapshot: ValidatedRefreshSnapshot
  readonly rows: readonly RowLifecycle[]
  readonly removedColumns: readonly RemovedColumnOutcome[]
  readonly crossTableLabelImpact: readonly CrossTableImpact[]
  readonly [DIFF_BRAND]: true
}

export function diffRefresh(
  tables: readonly ImportSourceTable[],
  refreshingTableId: string,
  hostNodes: readonly LoopNode[],
  snapshot: ValidatedRefreshSnapshot, // ONLY this branded type -- never raw rows
): { ok: true; plan: RefreshDiffPlan } | { ok: false; duplicateTriples: DuplicateTripleError[] } {
  // `validateRefreshSnapshot` already confirmed `refreshingTableId` names a
  // real table in `tables` -- a `ValidatedRefreshSnapshot` cannot exist
  // otherwise, so this lookup is guaranteed to succeed.
  const table = tables.find((t) => t.sourceTableId === refreshingTableId)!

  const tripleNodes = hostNodes.filter((n) => {
    const d = paramData(n)
    return d?.sourceTableId === refreshingTableId && d.sourceKey !== undefined && d.sourceColumnId !== undefined
  })

  // -- duplicate-triple guard, run FIRST, before anything else. Scans EVERY
  // Parameter tied to this table, regardless of what THIS refresh's
  // incoming data says about its row/column (a `missing` row's surviving
  // Parameters, and a column about to be `column-removed`, are both
  // included) -- never just `present`-row survivors. --------------------
  const byTriple = new Map<string, { sourceKey: string; sourceColumnId: string; nodes: LoopNode[] }>()
  for (const n of tripleNodes) {
    const d = paramData(n)!
    const key = pairKey(d.sourceKey!, d.sourceColumnId!)
    const entry = byTriple.get(key) ?? { sourceKey: d.sourceKey!, sourceColumnId: d.sourceColumnId!, nodes: [] }
    entry.nodes.push(n)
    byTriple.set(key, entry)
  }
  const duplicateTriples: DuplicateTripleError[] = []
  for (const { sourceKey, sourceColumnId, nodes } of byTriple.values()) {
    if (nodes.length < 2) continue
    duplicateTriples.push({ sourceTableId: refreshingTableId, sourceKey, sourceColumnId, nodeIds: nodes.map((n) => n.id) })
  }
  if (duplicateTriples.length > 0) return { ok: false, duplicateTriples }

  // #423 — this table's Parameters by column and by (row, column), and its
  // foreign-key dependents by key, each built once for this diff
  const nodesByColumn = groupByKey(tripleNodes, (n) => paramData(n)!.sourceColumnId)
  const nodesByCell = new PathIndex(tripleNodes, (n) => [paramData(n)!.sourceKey, paramData(n)!.sourceColumnId])
  let dependentsByKey: Map<string, ImportForeignKeyDependency[]> | null = null
  const dependentsOf = (sourceKey: string): ImportForeignKeyDependency[] => [
    ...((dependentsByKey ??= foreignKeyDependentsByKey(tables, refreshingTableId)).get(sourceKey) ?? []),
  ]

  // -- removed columns (a stored column absent from `resolvedColumns`) ----
  const resolvedIds = new Set(snapshot.resolvedColumns.map((c) => c.sourceColumnId))
  const removedColumns: RemovedColumnOutcome[] = []
  for (const c of table.columns) {
    if (resolvedIds.has(c.sourceColumnId)) continue
    if (c.role === 'number') {
      const nodeIds = (nodesByColumn.get(c.sourceColumnId) ?? []).map((n) => n.id)
      removedColumns.push({ role: 'number', sourceColumnId: c.sourceColumnId, nodeIds })
    } else if (c.role === 'label') {
      removedColumns.push({ role: 'label', sourceColumnId: c.sourceColumnId })
    } else if (c.role === 'foreignKey') {
      removedColumns.push({ role: 'foreignKey', sourceColumnId: c.sourceColumnId })
    }
    // 'key' is never removable -- `validateRefreshSnapshot` already refuses it.
  }

  // -- row existence (phase 1) + per-cell / constituent state (phase 2) ---
  const oldRowsByKey = new Map(table.rows.map((r) => [r.sourceKey, r]))
  const newRowsByKey = new Map(snapshot.rows.map((r) => [r.sourceKey, r]))
  const allKeys = new Set<string>([...oldRowsByKey.keys(), ...newRowsByKey.keys()])

  const numberColumnIds = snapshot.resolvedColumns.filter((c) => c.role === 'number').map((c) => c.sourceColumnId)
  const oldLabelColumnIds = table.columns.filter((c) => c.role === 'label').map((c) => c.sourceColumnId)
  const newLabelColumnIds = new Set(snapshot.resolvedColumns.filter((c) => c.role === 'label').map((c) => c.sourceColumnId))
  const allLabelColumnIds = new Set<string>([...oldLabelColumnIds, ...newLabelColumnIds])
  const oldFkColumnIds = table.columns.filter((c) => c.role === 'foreignKey').map((c) => c.sourceColumnId)
  const newFkColumnIds = new Set(snapshot.resolvedColumns.filter((c) => c.role === 'foreignKey').map((c) => c.sourceColumnId))

  const rows: RowLifecycle[] = []
  for (const sourceKey of allKeys) {
    const oldRow = oldRowsByKey.get(sourceKey)
    const newRow = newRowsByKey.get(sourceKey)

    if (!oldRow && newRow) {
      rows.push({ kind: 'added', sourceKey, number: { ...newRow.number }, label: { ...newRow.label }, foreignKey: { ...newRow.foreignKey } })
      continue
    }
    if (oldRow && !newRow) {
      // `missing` wins outright, regardless of whether the local node also
      // happens to be deleted (§DI-D17) -- and is checked for cross-table
      // dependents here (informational; ENFORCED at commit time by
      // `buildRefreshCommit`, symmetrically with how a graph reference is
      // only enforced by `findReferences` at commit time too, never here).
      const dependents = dependentsOf(sourceKey)
      rows.push({ kind: 'missing', sourceKey, dependents })
      continue
    }
    if (!oldRow || !newRow) continue // unreachable -- `sourceKey` came from one of the two maps

    // -- present: phase 2, per number-role cell ---------------------------
    const cells: CellLifecycle[] = []
    for (const columnId of numberColumnIds) {
      const incoming = newRow.number[columnId]
      if (incoming === undefined) continue // defensive -- `validateRefreshSnapshot` guarantees every number column has a value per row
      if (snapshot.newSourceColumnIds.has(columnId)) {
        cells.push({ kind: 'added-cell', sourceColumnId: columnId, incoming })
        continue
      }
      const matches = nodesByCell.all(sourceKey, columnId)
      const base = oldRow.number[columnId]
      if (matches.length === 0) {
        if (base === undefined) continue // already-discarded -- silently skipped, never resurfaces (§DI11 phase 2 item 6)
        cells.push({ kind: 'locally-deleted', sourceColumnId: columnId, base, incoming })
        continue
      }
      // the duplicate-triple guard above already refused the whole refresh
      // if any triple had 2+ Parameters, so exactly one match is guaranteed.
      const node = matches[0]
      const local = paramData(node)!.value
      // `base` should always be defined whenever a Parameter carries the
      // triple -- a defensive fallback to `local` covers a hand-corrupted
      // document without crashing, treating an unknown base as "no drift."
      const b = base ?? local
      cells.push({ kind: 'three-way', sourceColumnId: columnId, nodeId: node.id, state: classifyCell(b, local, incoming), base: b, local, incoming })
    }

    // -- foreignKey-role changes (surfaced, never auto-applied) -----------
    const fkChanges: FkChange[] = []
    for (const columnId of oldFkColumnIds) {
      if (!newFkColumnIds.has(columnId)) continue // removed -- no accept/reject choice, handled via `removedColumns`
      const base = oldRow.foreignKey[columnId] ?? ''
      const incoming = newRow.foreignKey[columnId] ?? ''
      if (base !== incoming) fkChanges.push({ sourceColumnId: columnId, base, incoming })
    }

    // -- label-role constituent changes (always auto-appliable) -----------
    const labelConstituentChanges: LabelConstituentChange[] = []
    for (const columnId of allLabelColumnIds) {
      const base = oldRow.label[columnId] ?? ''
      const incoming = newLabelColumnIds.has(columnId) ? (newRow.label[columnId] ?? '') : ''
      if (base !== incoming) labelConstituentChanges.push({ sourceColumnId: columnId, base, incoming })
    }

    rows.push({ kind: 'present', sourceKey, cells, fkChanges, labelConstituentChanges })
  }

  // -- cross-table label impact -- triggered ONLY by a label-role change
  // (§DI10: `resolveForeignKeyLabelTerm` never chases a target's own FK
  // columns transitively, so a `foreignKey`-role change on THIS table can
  // never affect a dependent). A removed label column is already folded
  // into `labelConstituentChanges` uniformly (its `incoming` reads `''`),
  // so this single loop covers both an ordinary text change and a removal.
  const crossTableLabelImpact: CrossTableImpact[] = []
  for (const row of rows) {
    if (row.kind !== 'present' || row.labelConstituentChanges.length === 0) continue
    crossTableLabelImpact.push(...dependentsOf(row.sourceKey))
  }

  const plan: RefreshDiffPlan = {
    refreshingTableId,
    snapshot,
    rows,
    removedColumns,
    crossTableLabelImpact,
    [DIFF_BRAND]: true,
  }
  return { ok: true, plan }
}

// -- buildRefreshCommit -------------------------------------------------

/** The user's per-row / per-cell / per-FK choices ONLY -- never a column
 *  choice (those already live in `plan.snapshot`, resolved before the plan
 *  ever existed). Map keys for a per-cell choice are built with
 *  `cellResolutionKey(sourceKey, sourceColumnId)` -- never a plain
 *  `${sourceKey}:${sourceColumnId}` template, which is NOT collision-free
 *  (neither part is ever forbidden from containing a colon). An entry
 *  absent from a resolution map means "not yet decided" and is handled as
 *  a safe no-op below -- an unresolved `conflict` keeps the local value, an
 *  unresolved `locally-deleted` cell is left untouched (re-prompts next
 *  refresh), an unresolved FK re-point defaults to `reject` (the doc's own
 *  explicit "not yet decided" default), and an unresolved `missing` row's
 *  stored data simply carries over unchanged. */
export type RefreshResolution = {
  confirmedAdds: ReadonlySet<string>
  missingRowChoices: ReadonlyMap<string, 'unlink' | 'delete'>
  cellChoices: ReadonlyMap<string, 'apply-incoming' | 'keep-mine'>
  locallyDeletedChoices: ReadonlyMap<string, 'recreate' | 'discard'>
  fkRepointChoices: ReadonlyMap<string, 'accept' | 'reject'>
}

/** #843 - a Parameter whose name this refresh changes: the name it has, and the one the commit writes. */
export type RefreshLabelChange = { nodeId: string; tableLabel: string; sourceKey: string; before: string; after: string }

export type RefreshCommitResult =
  | {
      ok: true
      createdNodes: LoopNode[]
      updatedNodes: LoopNode[]
      removedNodeIds: string[]
      updatedTables: ImportSourceTable[]
      /** #843 - every existing Parameter, in this table or another, whose name the commit changes */
      labelChanges: RefreshLabelChange[]
      /** #843 - the Parameters whose name the person wrote, kept although the names they were built from changed */
      labelsKeptNodeIds: string[]
    }
  | { ok: false; reason: 'referenced-node'; detail: { nodeId: string; refs: NodeReference[] } }
  | { ok: false; reason: 'missing-row-dependency'; detail: MissingRowDependencyError }
  | { ok: false; reason: 'placement-failed' }
  | { ok: false; reason: 'row-limit'; detail: RefreshRowCount }

/**
 * #853 — the rows the refreshed table would hold with these choices, and what
 * could bring the count down. The incoming data is limited to `DI_ROWS_MAX`
 * rows, but a missing row left undecided is carried over from the stored
 * table, so the sum could pass the limit; a read keeps only the first
 * `DI_ROWS_MAX` rows of a table, and the rows added last were lost on the next
 * load without a word.
 */
export type RefreshRowCount = {
  /** present rows + confirmed added rows + missing rows left undecided */
  count: number
  /** the added rows ticked to be added; unticking one leaves it out */
  confirmedAdds: number
  /** the missing rows left undecided that Unlink or Delete can take out */
  removableMissing: number
  /** the missing rows another table refers to: always carried, and neither Unlink nor Delete can take them out */
  referencedMissing: number
}

export function refreshRowCount(plan: RefreshDiffPlan, resolution: Pick<RefreshResolution, 'confirmedAdds' | 'missingRowChoices'>): RefreshRowCount {
  let count = 0
  let confirmedAdds = 0
  let removableMissing = 0
  let referencedMissing = 0
  for (const row of plan.rows) {
    if (row.kind === 'present') {
      count++
    } else if (row.kind === 'added') {
      if (!resolution.confirmedAdds.has(row.sourceKey)) continue
      count++
      confirmedAdds++
    } else if (row.dependents.length > 0) {
      count++
      referencedMissing++
    } else if (!resolution.missingRowChoices.has(row.sourceKey)) {
      count++
      removableMissing++
    }
  }
  return { count, confirmedAdds, removableMissing, referencedMissing }
}

/** #853 — true when a refresh with these choices would leave the table over the row limit */
export const refreshOverRowLimit = (rows: RefreshRowCount): boolean => rows.count > DI_ROWS_MAX

function unlinkNode(n: LoopNode): LoopNode {
  const d = paramData(n)!
  const { sourceTableId: _st, sourceKey: _sk, sourceColumnId: _sc, labelAutoComposed: _la, ...rest } = d
  return { ...n, data: rest } as LoopNode
}

/** A Parameter's full label, matching `buildImportCommit`'s own format
 *  exactly (`${table.label} · ${composed row text} · ${column header}`).
 *  `null` when the triple no longer resolves to a real row/column in
 *  `tables` (defensive -- should not happen for any triple this function is
 *  asked to relabel). Exported for `graphStore.renameDataImportTable`
 *  (§DI-D19 item 2) to reuse the SAME composition this module's own
 *  cross-table recompose uses -- a table-rename cascade must never drift
 *  from what a refresh would compute for the same row/column. */
export function parameterLabel(
  tables: readonly ImportSourceTable[] | ImportTableLookup<ImportSourceTable>,
  sourceTableId: string,
  sourceKey: string,
  sourceColumnId: string,
): string | null {
  // #423 — a caller relabelling many nodes passes one lookup for the operation
  const lookup = tableLookup(tables)
  const table = lookup.table(sourceTableId)
  const row = table ? lookup.row(table, sourceKey) : undefined
  const column = table?.columns.find((c) => c.sourceColumnId === sourceColumnId)
  if (!table || !row || !column) return null
  const { text } = composeFullRowLabel(lookup, table, row)
  return `${table.label} · ${text} · ${column.header}`
}

/** New nodes are grid-placed from `origin` using the SAME deterministic
 *  wrapped-grid + `shiftUntilClear` machinery `buildImportCommit` already
 *  uses, checked against every existing host node's rect AND every existing
 *  frame's rect -- a refresh's new nodes must never land on top of anything
 *  already on the canvas, and must never fall inside a frame purely because
 *  the viewport happened to be centred there (§DI-D12: a refresh never
 *  auto-joins a frame). `null` when `shiftUntilClear`'s 200-attempt guard
 *  is exhausted -- `buildImportCommit` treats that as a hard failure of the
 *  WHOLE commit (`frame-placement-failed`), never a silent fall-back to the
 *  still-overlapping raw positions; this function must refuse the same way,
 *  or a refresh could silently drop a new node on top of an existing one or
 *  auto-join a frame purely because every deterministic candidate happened
 *  to be blocked. */
function placeNewNodes(count: number, origin: Point, hostNodes: readonly LoopNode[], existingFrames: readonly SavedFrame[]): Point[] | null {
  if (count === 0) return []
  const raw = gridPositions(count, origin)
  const minX = Math.min(...raw.map((p) => p.x))
  const minY = Math.min(...raw.map((p) => p.y))
  const maxX = Math.max(...raw.map((p) => p.x)) + NODE_W
  const maxY = Math.max(...raw.map((p) => p.y)) + NODE_H
  const rect: Rect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  const obstacles = [...hostNodes.map((n) => nodeRect(n.position)), ...existingFrames.map((f) => f.rect)]
  const shifted = shiftUntilClear(rect, obstacles)
  if (!shifted) return null
  const dx = shifted.x - rect.x
  const dy = shifted.y - rect.y
  const placed = raw.map((p) => ({ x: p.x + dx, y: p.y + dy }))
  // issue #344 §DL3 — on the grid (≤ 8 px), unless that would touch something
  // the scan kept clear: then the scan's own positions stand (never into a frame)
  const snapped = placed.map(snapNodePosition)
  return snapped.some((p) => obstacles.some((o) => rectsOverlap(nodeRect(p), o))) ? placed : snapped
}

export function buildRefreshCommit(
  tables: readonly ImportSourceTable[],
  plan: RefreshDiffPlan, // the ONE branded result of `diffRefresh`
  resolution: RefreshResolution,
  host: { nodes: LoopNode[]; edges: LoopEdge[] },
  modelVersion: ModelSemanticsVersion,
  newNodeOrigin: Point,
  existingFrames: readonly SavedFrame[],
): RefreshCommitResult {
  const refreshingTableId = plan.refreshingTableId
  const oldTable = tables.find((t) => t.sourceTableId === refreshingTableId)!

  // -- refusal gates, checked BEFORE anything is built ---------------------
  for (const row of plan.rows) {
    if (row.kind !== 'missing' || row.dependents.length === 0) continue
    if (resolution.missingRowChoices.has(row.sourceKey)) {
      return { ok: false, reason: 'missing-row-dependency', detail: { sourceKey: row.sourceKey, dependents: row.dependents } }
    }
  }
  // #853 — never a table a read would cut: the review says so and keeps Commit
  // disabled; this refuses every other caller the same way
  const rowCount = refreshRowCount(plan, resolution)
  if (refreshOverRowLimit(rowCount)) return { ok: false, reason: 'row-limit', detail: rowCount }
  const tripleNodes = host.nodes.filter((n) => paramData(n)?.sourceTableId === refreshingTableId)
  // #423 — built once for this commit: this table's Parameters by row key, and
  // every node by id (the first node with an id, as `find` returned)
  const tripleNodesByKey = groupByKey(tripleNodes, (n) => paramData(n)!.sourceKey)
  const nodesOfKey = (sourceKey: string) => tripleNodesByKey.get(sourceKey) ?? []
  const nodeById = firstByKey(host.nodes, (n) => n.id)
  for (const row of plan.rows) {
    if (row.kind !== 'missing' || resolution.missingRowChoices.get(row.sourceKey) !== 'delete') continue
    const nodeIds = nodesOfKey(row.sourceKey).map((n) => n.id)
    for (const nodeId of nodeIds) {
      const refs = findReferences(host.nodes, host.edges, modelVersion, nodeId)
      if (refs.length > 0) return { ok: false, reason: 'referenced-node', detail: { nodeId, refs } }
    }
  }

  const updatedNodesById = new Map<string, LoopNode>()
  const removedNodeIds: string[] = []
  const unlinkedThisCommit = new Set<string>()
  const removedThisCommit = new Set<string>()
  const newRows: ImportRow[] = []
  const pending: { sourceKey: string; sourceColumnId: string; value: number }[] = []

  const oldRowsByKey = new Map(oldTable.rows.map((r) => [r.sourceKey, r]))
  // #619 item 3 -- the role of every column the refreshed table keeps
  const keptRole = new Map(plan.snapshot.resolvedColumns.map((c) => [c.sourceColumnId, c.role]))
  const keptValues = <V>(values: Record<string, V>, role: ImportColumn['role']): Record<string, V> => {
    const out: Record<string, V> = {}
    for (const [sourceColumnId, v] of Object.entries(values)) if (keptRole.get(sourceColumnId) === role) out[sourceColumnId] = v
    return out
  }
  const newRowsByKey = new Map(plan.snapshot.rows.map((r) => [r.sourceKey, r]))

  // -- bulk-unlink every Parameter under a removed `number`-role column ----
  for (const rc of plan.removedColumns) {
    if (rc.role !== 'number') continue
    for (const nodeId of rc.nodeIds) {
      const node = nodeById.get(nodeId)
      if (!node) continue
      updatedNodesById.set(nodeId, unlinkNode(node))
      unlinkedThisCommit.add(nodeId)
    }
  }

  for (const row of plan.rows) {
    if (row.kind === 'added') {
      if (!resolution.confirmedAdds.has(row.sourceKey)) continue // not yet confirmed -- excluded entirely, reappears as `added` next refresh
      newRows.push({ sourceKey: row.sourceKey, number: { ...row.number }, label: { ...row.label }, foreignKey: { ...row.foreignKey } })
      for (const [sourceColumnId, value] of Object.entries(row.number)) pending.push({ sourceKey: row.sourceKey, sourceColumnId, value })
      continue
    }

    if (row.kind === 'missing') {
      const choice = resolution.missingRowChoices.get(row.sourceKey)
      const ownedNodeIds = nodesOfKey(row.sourceKey).map((n) => n.id)
      if (choice === 'unlink') {
        for (const nodeId of ownedNodeIds) {
          const node = nodeById.get(nodeId)
          if (!node) continue
          updatedNodesById.set(nodeId, unlinkNode(node))
          unlinkedThisCommit.add(nodeId)
        }
        continue // row + base dropped entirely
      }
      if (choice === 'delete') {
        for (const nodeId of ownedNodeIds) {
          removedNodeIds.push(nodeId)
          removedThisCommit.add(nodeId)
        }
        continue
      }
      // unresolved -- no-op: the row's stored data carries over unchanged, but
      // only under the columns this refresh keeps (#619 item 3, "Column-level
      // events": a removed column's prior values are dropped). Copied whole,
      // a removed column's value stayed in the stored table, its read-back
      // dropped it, and the next refresh of any other table was refused.
      const carried = oldRowsByKey.get(row.sourceKey)
      if (carried) {
        newRows.push({
          sourceKey: carried.sourceKey,
          number: keptValues(carried.number, 'number'),
          label: keptValues(carried.label, 'label'),
          foreignKey: keptValues(carried.foreignKey, 'foreignKey'),
        })
      }
      continue
    }

    // present
    const newRow = newRowsByKey.get(row.sourceKey)!

    const number: Record<string, number> = {}
    for (const cell of row.cells) {
      if (cell.kind === 'added-cell') {
        number[cell.sourceColumnId] = cell.incoming
        pending.push({ sourceKey: row.sourceKey, sourceColumnId: cell.sourceColumnId, value: cell.incoming })
        continue
      }
      if (cell.kind === 'locally-deleted') {
        const choice = resolution.locallyDeletedChoices.get(pairKey(row.sourceKey, cell.sourceColumnId))
        if (choice === 'recreate') {
          number[cell.sourceColumnId] = cell.incoming
          pending.push({ sourceKey: row.sourceKey, sourceColumnId: cell.sourceColumnId, value: cell.incoming })
        } else if (choice === 'discard') {
          // omitted -- this cell's base-projection entry is dropped
        } else {
          number[cell.sourceColumnId] = cell.base // unresolved -- no-op, re-prompts next refresh
        }
        continue
      }
      // three-way
      if (cell.state === 'local-only') {
        number[cell.sourceColumnId] = cell.base // base does not move
        continue
      }
      number[cell.sourceColumnId] = cell.incoming // every other state moves base to incoming
      if (cell.state === 'source-only' || cell.state === 'converged') {
        const node = nodeById.get(cell.nodeId)!
        updatedNodesById.set(cell.nodeId, { ...node, data: { ...paramData(node)!, value: cell.incoming } })
      } else if (cell.state === 'conflict') {
        const choice = resolution.cellChoices.get(pairKey(row.sourceKey, cell.sourceColumnId)) ?? 'keep-mine'
        if (choice === 'apply-incoming') {
          const node = nodeById.get(cell.nodeId)!
          updatedNodesById.set(cell.nodeId, { ...node, data: { ...paramData(node)!, value: cell.incoming } })
        }
      }
    }

    const fkChangeByColumn = new Map(row.fkChanges.map((c) => [c.sourceColumnId, c]))
    const foreignKey: Record<string, string> = {}
    for (const col of plan.snapshot.resolvedColumns) {
      if (col.role !== 'foreignKey') continue
      const change = fkChangeByColumn.get(col.sourceColumnId)
      if (!change) {
        const v = newRow.foreignKey[col.sourceColumnId]
        if (v !== undefined) foreignKey[col.sourceColumnId] = v
        continue
      }
      // doc's own explicit default for "not yet decided": reject (base stays put)
      const choice = resolution.fkRepointChoices.get(pairKey(row.sourceKey, col.sourceColumnId)) ?? 'reject'
      // issue #822 - an empty side of the change is a cell with NO reference, and no
      // entry is stored for it, the way the snapshot readers and `readDataImports`
      // hold an empty cell. Written as an empty text, the tables held here differed
      // from what a load returns, and the batch-wide round-trip gate then refused
      // the refresh of every OTHER table until a reload.
      const kept = choice === 'accept' ? change.incoming : change.base
      if (kept !== '') foreignKey[col.sourceColumnId] = kept
    }

    const label: Record<string, string> = {}
    for (const col of plan.snapshot.resolvedColumns) {
      if (col.role !== 'label') continue
      const v = newRow.label[col.sourceColumnId]
      if (v !== undefined) label[col.sourceColumnId] = v
    }

    newRows.push({ sourceKey: row.sourceKey, number, label, foreignKey })
  }

  // -- label recompose, in the doc's own fixed 4-step order ----------------
  // 1. the refreshed table's OWN final record, built above as `newRows`.
  const refreshedTable: ImportSourceTable = {
    sourceTableId: refreshingTableId,
    label: oldTable.label,
    columns: plan.snapshot.resolvedColumns.map((c) => ({ ...c })),
    rows: newRows,
  }
  // 2. splice it into the whole batch -- everything else unchanged.
  const postRefreshTables: ImportSourceTable[] = tables.map((t) => (t.sourceTableId === refreshingTableId ? refreshedTable : t))
  // #423 — one lookup over the post-refresh batch for every relabel below
  const postLookup = new ImportTableLookup(postRefreshTables)

  // 3/4. compose against `postRefreshTables` (NEVER the stale pre-refresh
  // `tables`) and apply as `updatedNodes` -- this table's own Parameters
  // first, then every cross-table dependent.
  // #843 - each name changed is recorded for the review, and each name the person
  // wrote is counted as kept when the name composed from the same row changes.
  const preLookup = new ImportTableLookup(tables)
  const labelChanges: RefreshLabelChange[] = []
  const labelsKeptNodeIds: string[] = []
  const recompose = (n: LoopNode, sourceTableId: string) => {
    const d = paramData(n)!
    if (!d.sourceKey || !d.sourceColumnId) return
    const label = parameterLabel(postLookup, sourceTableId, d.sourceKey, d.sourceColumnId)
    if (label === null) return
    if (d.labelAutoComposed !== true) {
      if (d.labelAutoComposed === false && label !== parameterLabel(preLookup, sourceTableId, d.sourceKey, d.sourceColumnId)) labelsKeptNodeIds.push(n.id)
      return
    }
    if (label === d.label) return // no actual text change -- leave the node out of `updatedNodes` entirely unless something else already touched it
    const base = updatedNodesById.get(n.id) ?? n
    updatedNodesById.set(n.id, { ...base, data: { ...paramData(base)!, label } })
    labelChanges.push({ nodeId: n.id, tableLabel: postLookup.table(sourceTableId)?.label ?? sourceTableId, sourceKey: d.sourceKey, before: d.label ?? '', after: label })
  }
  for (const n of tripleNodes) {
    if (unlinkedThisCommit.has(n.id) || removedThisCommit.has(n.id)) continue
    recompose(n, refreshingTableId)
  }

  const impactedPairs = new Set(plan.crossTableLabelImpact.map((i) => pairKey(i.dependentTableId, i.dependentSourceKey)))
  if (impactedPairs.size > 0) {
    for (const n of host.nodes) {
      const d = paramData(n)
      if (!d || d.sourceTableId === refreshingTableId) continue // this table's own nodes handled above
      if (!d.sourceTableId || !d.sourceKey) continue
      if (!impactedPairs.has(pairKey(d.sourceTableId, d.sourceKey))) continue
      recompose(n, d.sourceTableId)
    }
  }

  // -- materialize every pending cell (added confirmations, added-cell,
  // recreated locally-deleted cells) -- grid-placed together, clear of
  // every existing node and every existing frame (§DI-D12). -------------
  const positions = placeNewNodes(pending.length, newNodeOrigin, host.nodes, existingFrames)
  if (positions === null) return { ok: false, reason: 'placement-failed' } // nothing has been applied yet -- this is a pure function; returning here commits nothing
  const createdNodes: LoopNode[] = pending.map((p, i) => {
    const label = parameterLabel(postLookup, refreshingTableId, p.sourceKey, p.sourceColumnId) ?? p.sourceKey
    return {
      id: nextId('parameter'),
      type: 'parameter',
      position: positions[i],
      data: {
        kind: 'parameter',
        label,
        value: p.value,
        sourceTableId: refreshingTableId,
        sourceKey: p.sourceKey,
        sourceColumnId: p.sourceColumnId,
        labelAutoComposed: true,
      },
    } as LoopNode
  })

  return {
    ok: true,
    createdNodes,
    updatedNodes: [...updatedNodesById.values()],
    removedNodeIds,
    updatedTables: [refreshedTable],
    labelChanges,
    labelsKeptNodeIds,
  }
}
