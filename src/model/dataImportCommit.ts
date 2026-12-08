// docs/data-import.md -- Phase 1B: the pure candidate builder. Accepts ONLY
// a `ValidatedImportPlan` (never a raw draft) -- validation already ran and
// normalised everything this function reads. Mirrors `insertGraph()`'s own
// separation: pure compute here, one atomic store action
// (`graphStore.commitDataImport`) applies the result.

import { nextId } from './factory'
import {
  composeFullRowLabel,
  overDocumentTableLimit,
  resolveForeignKeyLabelTerm,
  type ValidatedImportPlan,
  type ValidatedRow,
  type ValidatedTable,
} from './dataImportValidate'
import { ImportTableLookup } from './dataImportIndex'

/** #423 — the batch's tables, or one lookup over them built for the operation */
type TableSet = readonly ValidatedTable[] | ImportTableLookup<ValidatedTable>
import { validateResultGraph } from './revision'
import { DI_TABLES_MAX, type ImportSourceTable, type SavedFrame } from './serialize'
import type { LoopEdge, LoopNode } from './types'
import { snapNodePosition, snapRectOutward } from './layout/grid'

export type PlacementChoice =
  | { kind: 'none'; origin: { x: number; y: number } }
  | { kind: 'framePerTable'; origin: { x: number; y: number } }
  | { kind: 'existingFrame'; frameId: string }

/** A typed code, never a free-text English string — the UI translates each
 *  into EN/KO/JA; `detail` carries the values a translated message
 *  interpolates (a table label, a frame id, and so on). */
export type CommitFailureCode =
  | 'document-table-limit-exceeded'
  | 'source-table-id-collision'
  | 'parameter-id-collision'
  | 'frame-placement-failed'
  | 'frame-not-found'
  | 'frame-insufficient-space'
  | 'invalid-result-graph'

export type ImportCommitResult =
  | { ok: true; createdNodes: LoopNode[]; tables: ImportSourceTable[]; createdFrames: SavedFrame[] }
  | { ok: false; reason: CommitFailureCode; detail?: Record<string, unknown> }

// `NODE_W` / `NODE_H` deliberately do NOT mirror `src/components/frames/
// autoFrames.ts`'s `CANON_NODE_W` / `CANON_NODE_H` (56 / 56, the symbol's cell): that pair is
// `autoFrames.ts`'s own canonical footprint for its frame-SUGGESTION
// algorithm over already-placed non-model nodes ("Model nodes (parameter /
// register) never take part" -- see that file's own comment), never a claim
// about real rendered pixel size. This module only ever creates `parameter`
// nodes, whose real rendered box (`.nodef` in src/index.css / `BASE_NODE_H`
// + `MAX_NODE_H.parameter` in src/components/nodes/silhouette.ts) can be up
// to 260px wide and 120px tall depending on label length -- a long imported
// label (arbitrary spreadsheet text, no length control here) can legitimately
// hit either ceiling. Budgeting the non-model 150x40 footprint here (a bug
// an earlier round missed, caught by an e2e check of REAL rendered node
// boxes rather than just their top-left position) undersizes every
// generated frame and lets a long-labelled node visually escape it. Using
// each dimension's per-kind MAX up front costs some empty space for short
// labels but guarantees no escape ever, for both frame sizing and the
// overlap/collision checks below. `src/model/*` never depends on
// `src/components/*` in this codebase, so these stay separate constants
// rather than an import.
export const NODE_W = 260
export const NODE_H = 120
const FRAME_PAD = 24
const GRID_GAP_X = 40
const GRID_GAP_Y = 24
const GRID_COLS = 4

export type Rect = { x: number; y: number; w: number; h: number }
type Point = { x: number; y: number }

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}
export function nodeRect(pos: Point): Rect {
  return { x: pos.x, y: pos.y, w: NODE_W, h: NODE_H }
}
export function gridPositions(count: number, origin: Point): Point[] {
  const out: Point[] = []
  for (let i = 0; i < count; i++) {
    const col = i % GRID_COLS
    const row = Math.floor(i / GRID_COLS)
    out.push({ x: origin.x + col * (NODE_W + GRID_GAP_X), y: origin.y + row * (NODE_H + GRID_GAP_Y) })
  }
  return out
}
function frameRectFor(positions: Point[]): Rect {
  const minX = Math.min(...positions.map((p) => p.x))
  const minY = Math.min(...positions.map((p) => p.y))
  const maxX = Math.max(...positions.map((p) => p.x)) + NODE_W
  const maxY = Math.max(...positions.map((p) => p.y)) + NODE_H
  return { x: minX - FRAME_PAD, y: minY - FRAME_PAD, w: maxX - minX + FRAME_PAD * 2, h: maxY - minY + FRAME_PAD * 2 }
}
/** Deterministic fixed scan order: step right one frame-width at a time;
 *  every 20 steps, wrap to a new row directly below the ORIGINAL rect.
 *  Returns `null` (never a still-overlapping rect) if the guard budget is
 *  exhausted without finding a clear spot — the caller must treat that as
 *  a hard failure of the WHOLE commit, never silently place on top of
 *  something. */
export function shiftUntilClear(rect: Rect, obstacles: Rect[]): Rect | null {
  let r = rect
  let guard = 0
  while (obstacles.some((o) => rectsOverlap(r, o))) {
    guard++
    if (guard >= 200) return null
    if (guard % 20 === 0) {
      // wrap to a new row-band directly below the ORIGINAL rect -- the
      // band number is how many 20-step wraps have happened so far
      // (guard / 20), never the raw step count itself, or each wrap would
      // jump 20 row-heights down instead of 1.
      const band = guard / 20
      r = { x: rect.x, y: rect.y + band * (rect.h + GRID_GAP_Y), w: rect.w, h: rect.h }
    } else {
      r = { ...r, x: r.x + r.w + GRID_GAP_X }
    }
  }
  return r
}

/** One generated Parameter's source cell -- a (table, row, number-column). */
export type ImportCell = { table: ValidatedTable; row: ValidatedRow; columnId: string; header: string }
type Cell = ImportCell

function allCells(tables: readonly ValidatedTable[]): Cell[] {
  const out: Cell[] = []
  for (const table of tables) {
    const numberCols = table.columns.filter((c) => c.role === 'number')
    if (numberCols.length === 0) continue
    for (const row of table.rows) {
      for (const col of numberCols) {
        if (col.sourceColumnId in row.number) out.push({ table, row, columnId: col.sourceColumnId, header: col.header })
      }
    }
  }
  return out
}

/** §DI10 destination 1 -- group a table's cells for "one frame per table (or
 *  per explicit group-by value)". Grouping key is the row's value under the
 *  group-by FK column when set; otherwise the whole table is one group. */
function groupsForTable(table: ValidatedTable, cells: Cell[]): { key: string; cells: Cell[] }[] {
  if (!table.groupByColumnId) return cells.length > 0 ? [{ key: '', cells }] : []
  const byKey = new Map<string, Cell[]>()
  for (const c of cells) {
    const gk = c.row.foreignKey[table.groupByColumnId] ?? ''
    const arr = byKey.get(gk) ?? []
    arr.push(c)
    byKey.set(gk, arr)
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, gCells]) => ({ key, cells: gCells }))
}

/** A `framePerTable` frame's title: for the whole-table case (`groupKey ===
 *  ''`), just the table's own label. For a group-by value, the group-by
 *  FK's RESOLVED label term (e.g. `"Premium Pickup"`) via the same
 *  `resolveForeignKeyLabelTerm` every other FK-derived label term in this
 *  feature uses -- never the raw stored key (`"premium_pickup"`). */
function groupFrameLabel(table: ValidatedTable, tables: TableSet, groupKey: string): string {
  if (!groupKey) return table.label
  const groupCol = table.columns.find((c) => c.sourceColumnId === table.groupByColumnId)
  if (!groupCol?.refTableId) return `${table.label} (${groupKey})` // defensive -- validateDrafts already guarantees this is set
  const { term } = resolveForeignKeyLabelTerm(tables, groupCol.refTableId, groupKey)
  return `${table.label} (${term})`
}

/** §DI10 destination 3 -- a deterministic scan for a free grid-sized area
 *  strictly inside an EXISTING frame: row by row, column by column, at the
 *  node grid's own pitch (never a sub-pixel search) -- the first origin
 *  whose whole grid avoids every obstacle wins. `null` when nothing in the
 *  frame is large enough / free enough, which the caller treats as a hard
 *  refusal of the whole commit (never grows the frame, never partially
 *  places). */
function findFreeGridOrigin(frame: SavedFrame, cols: number, rowsNeeded: number, obstacles: Rect[]): Point | null {
  const neededW = cols * NODE_W + (cols - 1) * GRID_GAP_X
  const neededH = rowsNeeded * NODE_H + (rowsNeeded - 1) * GRID_GAP_Y
  const minX = frame.rect.x + FRAME_PAD
  const minY = frame.rect.y + FRAME_PAD
  const maxX = frame.rect.x + frame.rect.w - FRAME_PAD - neededW
  const maxY = frame.rect.y + frame.rect.h - FRAME_PAD - neededH
  if (maxX < minX || maxY < minY) return null
  const stepX = NODE_W + GRID_GAP_X
  const stepY = NODE_H + GRID_GAP_Y
  const EPS = 0.5 // tolerate the last step landing fractionally short of max due to float step accumulation
  for (let y = minY; y <= maxY + EPS; y += stepY) {
    for (let x = minX; x <= maxX + EPS; x += stepX) {
      const gridRect: Rect = { x, y, w: neededW, h: neededH }
      if (!obstacles.some((o) => rectsOverlap(gridRect, o))) return { x, y }
    }
  }
  return null
}

// -- docs/data-import.md §DI17 -- the ONE computation behind every count the
// wizard shows (the per-table status line after validation, the placement
// step's "N Parameters …", the review breakdown) AND behind the commit
// itself: `buildImportCommit` builds its nodes from `summarizeImportPlan(...)
// .cells`, so a number on screen can never drift from what gets created.

export type ImportPlanTableSummary = {
  sourceTableId: string
  label: string
  /** effective data rows in the validated plan */
  rows: number
  numberColumns: number
  /** rows × numberColumns -- one Parameter per (row, Number column) */
  parameters: number
  /** a table with no Number column: it enriches labels / groups, creates nothing */
  lookupOnly: boolean
  /** frames this table creates under `framePerTable` (one per group-by value,
   *  else one; a lookup-only table never gets a frame) -- 0 for other kinds */
  frames: number
}
export type ImportPlanSummary = {
  tables: ImportPlanTableSummary[]
  totalTables: number
  totalParameters: number
  lookupOnlyTables: number
  framesToCreate: number
  /** the exact cells the commit materializes, in creation order */
  cells: ImportCell[]
}

/** §DI10 -- the label one generated Parameter gets: `<table> · <row's
 *  composed label> · <column header>`. Used by the commit AND by the review
 *  step's label preview (§DI17), so the preview can never drift. */
/** docs/localization.md §L9.3 - the separator between a cell label's parts. Shared
 *  so the joined string and the per-fragment rendering cannot use different ones. */
export const CELL_LABEL_SEP = ' · '

/** The three INDEPENDENT user-authored strings behind a cell's label.
 *
 *  Primary form, because a renderer has to give each its own direction: joined,
 *  one `dir="auto"` picks a single paragraph direction for all three and reorders
 *  whichever fragment does not agree with it. */
export function cellLabelParts(
  tables: TableSet,
  cell: ImportCell,
): { table: string; row: string; header: string } {
  const { text } = composeFullRowLabel(tables, cell.table, cell.row)
  return { table: cell.table.label, row: text, header: cell.header }
}

/** The same three parts joined. This is what a created parameter node STORES as
 *  its label - a node label is a string, not markup - so it is derived from
 *  `cellLabelParts` rather than built separately. */
export function cellLabel(tables: TableSet, cell: ImportCell): string {
  const p = cellLabelParts(tables, cell)
  return [p.table, p.row, p.header].join(CELL_LABEL_SEP)
}

export function summarizeImportPlan(plan: ValidatedImportPlan, placementKind: PlacementChoice['kind'] = 'none'): ImportPlanSummary {
  const cells = allCells(plan.tables)
  const tables: ImportPlanTableSummary[] = plan.tables.map((table) => {
    const numberColumns = table.columns.filter((c) => c.role === 'number').length
    const tableCells = cells.filter((c) => c.table === table)
    const frames = placementKind === 'framePerTable' ? groupsForTable(table, tableCells).length : 0
    return {
      sourceTableId: table.sourceTableId,
      label: table.label,
      rows: table.rows.length,
      numberColumns,
      parameters: tableCells.length,
      lookupOnly: numberColumns === 0,
      frames,
    }
  })
  return {
    tables,
    totalTables: tables.length,
    totalParameters: cells.length,
    lookupOnlyTables: tables.filter((t) => t.lookupOnly).length,
    framesToCreate: tables.reduce((n, t) => n + t.frames, 0),
    cells,
  }
}

export function buildImportCommit(
  plan: ValidatedImportPlan,
  placement: PlacementChoice,
  host: { nodes: LoopNode[]; edges: LoopEdge[] },
  existingFrames: readonly SavedFrame[],
  existingTables: readonly ImportSourceTable[],
): ImportCommitResult {
  // issue #823 — the document's table limit, at the commit itself. The wizard
  // says it earlier (`validateDrafts`), but the tables held can change between
  // that check and this press, and nothing else stands between a 65th table
  // and a load that drops it.
  if (overDocumentTableLimit(existingTables.length, plan.tables.length)) {
    return {
      ok: false,
      reason: 'document-table-limit-exceeded',
      detail: { existing: existingTables.length, count: plan.tables.length, max: DI_TABLES_MAX },
    }
  }

  // -- pre-commit collision gate (defense in depth, not an expected path) --
  const existingSourceTableIds = new Set(existingTables.map((t) => t.sourceTableId))
  for (const t of plan.tables) {
    if (existingSourceTableIds.has(t.sourceTableId)) {
      return { ok: false, reason: 'source-table-id-collision', detail: { sourceTableId: t.sourceTableId } }
    }
  }

  // §DI17 -- the same cell list the wizard's counts are computed from
  const cells = summarizeImportPlan(plan, placement.kind).cells
  // #423 — one lookup for every cell label and group-frame title below
  const lookup = new ImportTableLookup(plan.tables)
  const hostNodeIds = new Set(host.nodes.map((n) => n.id))
  const mintedIds = new Set<string>()
  const ids: string[] = []
  for (let i = 0; i < cells.length; i++) {
    const id = nextId('parameter')
    if (hostNodeIds.has(id) || mintedIds.has(id)) {
      return { ok: false, reason: 'parameter-id-collision', detail: { id } }
    }
    mintedIds.add(id)
    ids.push(id)
  }

  // -- placement --------------------------------------------------------
  let positions: Point[] = []
  const createdFrames: SavedFrame[] = []

  if (placement.kind === 'none') {
    positions = gridPositions(cells.length, placement.origin)
  } else if (placement.kind === 'framePerTable') {
    const hostObstacles = host.nodes.map((n) => nodeRect(n.position))
    const existingFrameObstacles = existingFrames.map((f) => f.rect)
    const placedThisBatch: Rect[] = []
    let cursor = { ...placement.origin }
    const posByCell = new Map<Cell, Point>()
    for (const table of plan.tables) {
      const tableCells = cells.filter((c) => c.table === table)
      for (const group of groupsForTable(table, tableCells)) {
        const groupPositions = gridPositions(group.cells.length, cursor)
        const initialRect = frameRectFor(groupPositions)
        const rect = shiftUntilClear(initialRect, [...hostObstacles, ...existingFrameObstacles, ...placedThisBatch])
        if (!rect) {
          // The deterministic scan exhausted its budget without finding a
          // clear spot — refuse the WHOLE commit (nothing has been applied
          // yet; `createdFrames` / `positions` built so far are discarded
          // with this early return), never place on top of something.
          return { ok: false, reason: 'frame-placement-failed', detail: { table: table.label } }
        }
        const dx = rect.x - initialRect.x
        const dy = rect.y - initialRect.y
        const finalPositions = groupPositions.map((p) => ({ x: p.x + dx, y: p.y + dy }))
        group.cells.forEach((c, i) => posByCell.set(c, finalPositions[i]))
        placedThisBatch.push(rect)
        createdFrames.push({ id: nextId('frame'), label: groupFrameLabel(table, lookup, group.key), rect })
        cursor = { x: placement.origin.x, y: rect.y + rect.h + GRID_GAP_Y }
      }
    }
    positions = cells.map((c) => posByCell.get(c)!)
  } else {
    // existingFrame
    const target = existingFrames.find((f) => f.id === placement.frameId)
    if (!target) return { ok: false, reason: 'frame-not-found', detail: { frameId: placement.frameId } }
    const usableW = target.rect.w - FRAME_PAD * 2
    const cols = Math.max(1, Math.floor((usableW + GRID_GAP_X) / (NODE_W + GRID_GAP_X)))
    const rowsNeeded = Math.ceil(cells.length / cols)
    // review P4 (#611) — the id too: an untitled frame's label is '', and the wizard
    // names it the way the canvas does, which needs the frame's number
    if (usableW < NODE_W) return { ok: false, reason: 'frame-insufficient-space', detail: { frame: target.label, frameId: target.id } }
    const hostObstacles = host.nodes.map((n) => nodeRect(n.position))
    const origin = findFreeGridOrigin(target, cols, rowsNeeded, hostObstacles)
    if (!origin) return { ok: false, reason: 'frame-insufficient-space', detail: { frame: target.label, frameId: target.id } }
    const candidate: Point[] = []
    for (let i = 0; i < cells.length; i++) {
      const col = i % cols
      const row = Math.floor(i / cols)
      candidate.push({ x: origin.x + col * (NODE_W + GRID_GAP_X), y: origin.y + row * (NODE_H + GRID_GAP_Y) })
    }
    positions = candidate
  }
  // issue #344 §DL3 — every imported node lands on the grid (≤ 8 px: inside
  // the 24 px frame padding and the 300 / 144 px pitch, so no overlap and no
  // node outside its frame); a created frame snaps outward to the grid
  positions = positions.map(snapNodePosition)
  for (let i = 0; i < createdFrames.length; i++) createdFrames[i] = { ...createdFrames[i], rect: snapRectOutward(createdFrames[i].rect) }

  // -- build the Parameter nodes -----------------------------------------
  const createdNodes: LoopNode[] = cells.map((cell, i) => {
    const label = cellLabel(lookup, cell)
    return {
      id: ids[i],
      type: 'parameter',
      position: positions[i],
      data: {
        kind: 'parameter',
        label,
        value: cell.row.number[cell.columnId],
        sourceTableId: cell.table.sourceTableId,
        sourceKey: cell.row.sourceKey,
        sourceColumnId: cell.columnId,
        labelAutoComposed: true,
      },
    } as LoopNode
  })

  const check = validateResultGraph([...host.nodes, ...createdNodes], host.edges)
  // #619 follow-up — the imported Parameters are checked before this point, so a
  // refusal here comes from the OPEN diagram; `problem` lets the wizard name it
  if (!check.ok) return { ok: false, reason: 'invalid-result-graph', detail: { reasons: check.reasons, problem: check.problem } }

  const tables: ImportSourceTable[] = plan.tables.map((t) => ({
    sourceTableId: t.sourceTableId,
    label: t.label,
    columns: t.columns.map((c) =>
      c.refTableId
        ? { sourceColumnId: c.sourceColumnId, role: c.role, header: c.header, refTableId: c.refTableId }
        : { sourceColumnId: c.sourceColumnId, role: c.role, header: c.header },
    ),
    rows: t.rows.map((r) => ({ sourceKey: r.sourceKey, number: { ...r.number }, label: { ...r.label }, foreignKey: { ...r.foreignKey } })),
  }))

  return { ok: true, createdNodes, tables, createdFrames }
}
