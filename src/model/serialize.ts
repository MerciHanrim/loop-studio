import { readRoutingPayload } from './edgeRouting'
import { defaultData } from './factory'
import { canonicalPorts } from './ports'
import { readAccent, readIcon, readParameterData, readRegisterData, SOURCE_ID_MAX_BYTES, SOURCE_KEY_MAX_BYTES, utf8Len } from './model'
import type { LoopEdge, LoopNode, NodeKind, StateMode } from './types'
import { StorageHeldError, isQuotaError, storagePort, storageSession } from '../storage/storagePort'

export const STORAGE_KEY = 'loop-studio:graph:v1'

/** loop-model/2 (SEMANTICS-M2.md §M2-1) — the model-semantics version rides the
 *  `schema` string, NOT `version`: a reader that does not recognise a `schema`
 *  value already rejects the file, so a pre-`loop-model/2` client fail-closes on
 *  a v2 document with no code change. `version` stays `1` for both (the JSON
 *  envelope shape is unchanged). #629 — the strings live in ONE table,
 *  `MODEL_VERSION_SCHEMAS` (modelVersion.ts); these names read from it. */
export const SCHEMA_V1 = MODEL_VERSION_SCHEMAS[1]
export const SCHEMA_V2 = MODEL_VERSION_SCHEMAS[2]
export const SCHEMA_V3 = MODEL_VERSION_SCHEMAS[3]
export const SCHEMA_V4 = MODEL_VERSION_SCHEMAS[4]
export const SCHEMA_V5 = MODEL_VERSION_SCHEMAS[5]
export const SCHEMA_V6 = MODEL_VERSION_SCHEMAS[6]
export const SCHEMA_V7 = MODEL_VERSION_SCHEMAS[7]
const SCHEMA_VERSION = 1
/** issue #344, docs/diagram-layout.md §DL2.8 — the current layout rules: 1 =
 *  the 16 px grid with the 28 px port row. Written on every save; since #645
 *  a document with a lower (or no) `layoutVersion` opens as written. */
export const LAYOUT_VERSION = 1

import {
  HIGHEST_READABLE_MODEL_VERSION,
  MODEL_VERSION_SCHEMAS,
  hasKindsTable,
  hasRunRules,
  hasTableMeaning,
  hasTimetables,
  hasUnits,
  modelVersionForSchema,
  schemaForModelVersion,
  type ModelSemanticsVersion,
} from './modelVersion'
import { anyRunRule, readRunRule, stripRunRules } from './runRule'
import { canonicalKinds, kindsDeclareUnits, readKindsAt, type ResourceKindDecl } from './kinds'
import { canonicalDocTime, readDocTime, type DocTime } from './units'
import { anyFieldUnit, stripFieldUnits } from './engineValues'
import { canonicalTimetable, readTimetables, type Timetable } from './timetable'
import { canonicalPhase, readPhases, type DocPhase } from './phases'
import { parametersFromRows, parametersFromTables, referencesToTables, type ParameterRef, type TableReferenceRef } from './dataImportOrphans'
export type { DocPhase } from './phases'
export type { ModelSemanticsVersion } from './modelVersion'
export type { ResourceKindDecl } from './kinds'
export type { DocTime } from './units'
export type { Timetable } from './timetable'

// #629 — the read and write lookups are derived from `MODEL_VERSION_SCHEMAS`
// (modelVersion.ts); re-exported here, where their callers have always found them
export { modelVersionForSchema, schemaForModelVersion }

/**
 * Advisory execution defaults saved alongside the graph so a shared file
 * reproduces the run the author intended. NOT read by the engine — the app
 * applies the Monte-Carlo fields (`baseSeed` / `runs` / `steps` / `tracked`)
 * and `canvasLocked` on an explicit document / template load only (never on
 * localStorage restore). Separately, the app's autosave record persists the
 * *current* in-app Timeline series selection under a one-field
 * `recommendedRunConfig` `{ timelineSeries }`, purely so a plain reload restores
 * that selection (see `saveToStorage`) — this is reload state, not a change to
 * the file-level meaning of any field here. Every field is optional; an
 * unknown-shaped value is ignored on load.
 */
export type RecommendedRunConfig = {
  baseSeed?: number
  runs?: number
  steps?: number
  /** Pool ids to track; `[]` means every Pool. Filtered to the loaded graph. */
  tracked?: string[]
  /**
   * Advisory Timeline display default: the series shown when the document is
   * opened. THREE states (`docs/timeline-series-contract.md` §3):
   *
   *   - field ABSENT      ⇒ internal `auto` — the automatic default. Never
   *                         written to disk; `'auto'` is not a file value.
   *   - `'all'`           ⇒ every series, INCLUDING series added later. A
   *                         deliberate choice, and so it IS written.
   *   - `string[]`        ⇒ exactly these Pool **and** Register ids, sorted +
   *                         de-duped on write. Unknown / deleted ids are ignored
   *                         on read, not an error.
   *
   * Distinct from `tracked` (that is Monte-Carlo). A pure display preference:
   * on document / template / Workspace / Share / revision load it seeds the
   * visible set, and every graph Export writes the current value back. The
   * app's autosave record ALSO persists it — the only `recommendedRunConfig`
   * slice that does — purely so a plain reload restores it. NEVER part of the
   * GraphDoc proper, the `loop-revision/*` digest, undo, or `simulationRev`.
   * Every reader goes through `readTimelineSeries`; nothing else decides what
   * an unknown shape means.
   */
  timelineSeries?: 'all' | string[]

  /**
   * Advisory: open the document with the Canvas **edit-locked** (nodes don't
   * move / connect, nothing deletes, the Inspector is read-only — selection,
   * pan / zoom, Timeline and the simulation still work). Absent /
   * falsey ⇒ unlocked (unchanged behaviour). Like `timelineSeries` it is a
   * UI-only preference — applied on load, written back by Export, never in the
   * GraphDoc / digest / undo. The user can flip the Controls lock at any time.
   */
  canvasLocked?: boolean
}

/**
 * The in-app Timeline series selection — the three-state model of
 * `docs/timeline-series-contract.md` §3. `'auto'` exists ONLY in memory: on disk
 * it is the absence of `recommendedRunConfig.timelineSeries`.
 */
export type TimelineSeries = 'auto' | 'all' | string[]

/**
 * The ONE reader for a stored `timelineSeries` value of unknown shape. Every
 * load path (file, template, Workspace, Share, revision, the autosave record)
 * decides what a value means through this function and nowhere else, so
 * "unknown shape ⇒ auto" is a single rule rather than a rule per caller.
 *
 *   - `'all'`                         ⇒ `'all'`
 *   - a non-empty array               ⇒ its string entries, de-duped, sorted
 *   - absent / `'auto'` / empty array ⇒ `'auto'`
 *   - anything else                   ⇒ `'auto'` (fail closed, never throws)
 *
 * An array whose entries are all non-strings collapses to `'auto'` the same way
 * an empty array does: there is nothing left to select.
 */
export function readTimelineSeries(v: unknown): TimelineSeries {
  if (v === 'all') return 'all'
  if (Array.isArray(v)) {
    const ids = [...new Set(v.filter((s): s is string => typeof s === 'string'))].sort()
    return ids.length > 0 ? ids : 'auto'
  }
  return 'auto'
}

/**
 * LGR Slice 5 (`SEMANTICS-R5.md` / `docs/large-graph-readability-saved-frames.md`)
 * — a saved group frame. A labelled rectangle with an optional preset accent
 * and **no membership** (§LGR6.5). Graph-level, `loop-revision/5` **cosmetic**
 * content: it never reaches the engine, `SimState`, or the semantic digest, and
 * `frames` absent / empty ⇒ the file is byte-identical to a pre-Slice-5 file.
 * Only a MANUAL frame (drawn, or an auto frame the user promoted — §AF5 R5) is
 * ever written here; a pure suggested frame stays session-only.
 */
export const SF_FRAME_COLORS = ['slate', 'sage', 'gold', 'violet', 'rose'] as const
export type SavedFrameColor = (typeof SF_FRAME_COLORS)[number]
/** §R5-1.1 — the defensive-read caps. */
export const SF_LABEL_MAX = 120
export const SF_FRAMES_MAX = 200

export type SavedFrame = {
  id: string
  label: string
  rect: { x: number; y: number; w: number; h: number }
  color?: SavedFrameColor
}

/**
 * docs/data-import.md §DI9 / §DI11 / §DI13 (`loop-revision/8`, SEMANTICS-R8.md)
 * — the document-level import-source records a spreadsheet snapshot import
 * (Phase 1B, not built here) will write. Graph-level, like `frames`: present
 * only when non-empty. Unlike `frames`, this is `provenance`-tagged, not
 * `cosmetic` (§R8-3) — it doesn't affect the engine today, but it changes the
 * MEANING of a future refresh, so it is real document content someone might
 * git-diff or three-way-merge, not a purely presentational overlay.
 *
 * One record per bound table: its stable `sourceTableId` (never shown, never
 * user-editable — the refresh match key), its display `label` (freely
 * renameable, presentation only), its column-role configuration, and the
 * per-row base projection every future refresh diffs against. Never the full
 * original row, an unmapped/ignored column, or a source file/Sheet URL
 * (§DI-D6) — `ignored` is Phase 1B's OWN transient preview-selection state
 * (a column the user hasn't assigned a role to yet), never a role this wire
 * shape recognises: `readDataImports` drops a column carrying it exactly like
 * any other unrecognised role, so it can never reach GraphDoc content.
 */
export type ImportColumnRole = 'key' | 'number' | 'label' | 'foreignKey'

export type ImportColumn = {
  /** freshly minted once per column-role mapping (§DI9); never the header text. */
  sourceColumnId: string
  role: ImportColumnRole
  /** the CURRENT header text — display / CSV-facing only (§DI9). */
  header: string
  /** `role: 'foreignKey'` only — the `sourceTableId` this column's values
   *  reference (§DI8). */
  refTableId?: string
}

export type ImportRow = {
  sourceKey: string
  /** `sourceColumnId` -> value, one entry per mapped `number`-role column. */
  number: Record<string, number>
  /** `sourceColumnId` -> text, one entry per mapped `label`-role column. */
  label: Record<string, string>
  /** `sourceColumnId` -> the referenced table's `sourceKey`, one entry per
   *  mapped `foreignKey`-role column. */
  foreignKey: Record<string, string>
}

export type ImportSourceTable = {
  sourceTableId: string
  label: string
  columns: ImportColumn[]
  rows: ImportRow[]
}

/** §DI-D6 / defensive-read caps — generous, but bounded against a corrupted
 *  or maliciously huge file. */
export const DI_TABLES_MAX = 64
export const DI_COLUMNS_MAX = 128
export const DI_ROWS_MAX = 20_000
export const DI_LABEL_MAX = 200
export const DI_HEADER_MAX = 200

export type GraphDoc = {
  schema: string
  version: number
  /** issue #344, docs/diagram-layout.md §DL2.8 — which layout rules the
   *  positions follow. Written on every save (`LAYOUT_VERSION`); absent ⇒ 0, a
   *  layout from before the grid, which opens as written (#645; it was
   *  converted once on open until then). Not part of either digest (the
   *  positions themselves are). */
  layoutVersion?: number
  nodes: LoopNode[]
  edges: LoopEdge[]
  recommendedRunConfig?: RecommendedRunConfig
  /** LGR Slice 5 (`loop-revision/5`, SEMANTICS-R5.md) — the saved manual group
   *  frames. Emitted only when non-empty; absent ⇒ no frames, byte-identical to
   *  a pre-Slice-5 file. Read defensively (`readSavedFrames`). */
  frames?: SavedFrame[]
  /** `loop-revision/8` (SEMANTICS-R8.md, docs/data-import.md) — the saved
   *  spreadsheet-import source records. Emitted only when non-empty. Read
   *  defensively (`readDataImports`). */
  dataImports?: ImportSourceTable[]
  /** loop-model/3 (SEMANTICS-M3.md §M3-1) — the kinds table. Emitted only when
   *  non-empty, and then only on a `loop-studio/graph/3` document. Read
   *  defensively (`readKinds`), and not at all from an earlier schema. */
  kinds?: ResourceKindDecl[]
  /** loop-model/4 (SEMANTICS-M4.md §M4-3) — the step length (and the time unit
   *  the aggregate panels show rates per). Emitted only when declared, and
   *  then only on a `loop-studio/graph/4` document. Read defensively
   *  (`readDocTime`), and not at all from an earlier schema. */
  time?: DocTime
  /** loop-model/5 (SEMANTICS-M5.md §M5-1) — the timetables. Emitted only when
   *  non-empty, and then only on a `loop-studio/graph/5` document. Read whole:
   *  a bad table refuses the file. Not read at all from an earlier schema. */
  timetables?: Timetable[]
  /** docs/run-phases.md — the phases of a run as the author named them: a guide
   *  beside the current step, never read by the engine and in neither digest.
   *  Emitted only when non-empty, at any schema; read defensively (`readPhases`).
   *  A build from before the key drops it and runs the same. */
  phases?: DocPhase[]
  /** loop-workspace/2 extension (SEMANTICS-W2.md) — an opaque blob here; the
   *  Workspace reader validates it against the loaded graph. Absent on a plain
   *  Graph Export. */
  workspace?: unknown
  /** loop-revision/1 extension (SEMANTICS-R.md) — an opaque blob here; the
   *  revision reader validates it. On the autosave record it holds the
   *  lightweight project *header* (never `base.content`, never `workspace`) so
   *  the graph + its project lineage are one atomic `localStorage` write. */
  project?: unknown
}

/**
 * `SEMANTICS-R5.md §R5-1.1` — the defensive read of `GraphDoc.frames`. Drops a
 * bad ENTRY, never the graph. A file-clashing / missing `id` is replaced with an
 * id derived from the file itself (the clashing string is not trusted for
 * identity): a repeat of `x` becomes `x_2`, `x_3`, …; a missing id becomes
 * `frame_<position>` (1-based, in the file's `frames` array), with `_2`, `_3`, …
 * if that is taken. A derived id never takes an id any frame of the file carries,
 * a later one included, nor one already used. So every read of one file gives the
 * same ids (#619 item 4 — it was `frame_<time>_<counter>`, new on every read).
 * `label` is coerced + capped, `rect` kept verbatim (finite, positive size),
 * `color` kept only if it is a palette id. At most `SF_FRAMES_MAX` entries
 * survive. The `n` ordinal is never read — the store re-derives it from array order.
 */
export function readSavedFrames(raw: unknown): SavedFrame[] {
  if (!Array.isArray(raw)) return []
  const out: SavedFrame[] = []
  const seen = new Set<string>()
  // every id the file's frames carry, reserved before any is derived
  const carried = new Set<string>()
  for (const entry of raw) {
    const id = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined
    if (typeof id === 'string' && id !== '') carried.add(id)
  }
  const derive = (stem: string, first: string): string => {
    let id = first
    for (let k = 2; carried.has(id) || seen.has(id); k++) id = `${stem}_${k}`
    return id
  }
  for (let position = 1; position <= raw.length; position++) {
    const entry: unknown = raw[position - 1]
    if (out.length >= SF_FRAMES_MAX) break
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const e = entry as Record<string, unknown>
    const r = e.rect as Record<string, unknown> | undefined
    if (!r || typeof r !== 'object') continue
    const x = r.x
    const y = r.y
    const w = r.w
    const h = r.h
    if (
      typeof x !== 'number' || !Number.isFinite(x) ||
      typeof y !== 'number' || !Number.isFinite(y) ||
      typeof w !== 'number' || !Number.isFinite(w) || w <= 0 ||
      typeof h !== 'number' || !Number.isFinite(h) || h <= 0
    ) {
      continue
    }
    let id = typeof e.id === 'string' ? e.id : ''
    if (id === '') id = derive(`frame_${position}`, `frame_${position}`)
    else if (seen.has(id)) id = derive(id, `${id}_2`)
    seen.add(id)
    let label = typeof e.label === 'string' ? e.label : e.label == null ? '' : String(e.label)
    if (label.length > SF_LABEL_MAX) label = label.slice(0, SF_LABEL_MAX)
    const frame: SavedFrame = {
      id,
      label,
      rect: { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y, w, h },
    }
    if (typeof e.color === 'string' && (SF_FRAME_COLORS as readonly string[]).includes(e.color)) {
      frame.color = e.color as SavedFrameColor
    }
    out.push(frame)
  }
  return out
}

/** Project a live frame to the wire shape (`§R5-2.1` key order): `id`, `label`,
 *  `rect` (`x, y, w, h`), then `color` only when set. `n` / `selectedId` etc.
 *  are never emitted. */
function toDocFrame(f: SavedFrame): SavedFrame {
  const rect = { x: f.rect.x, y: f.rect.y, w: f.rect.w, h: f.rect.h }
  return f.color ? { id: f.id, label: f.label, rect, color: f.color } : { id: f.id, label: f.label, rect }
}

const IMPORT_COLUMN_ROLES: readonly ImportColumnRole[] = ['key', 'number', 'label', 'foreignKey']

/** §DI-D8 — the SAME ceilings `readParameterData` enforces on a Parameter's
 *  generating triple (`SOURCE_ID_MAX_BYTES` / `SOURCE_KEY_MAX_BYTES`,
 *  `src/model/model/parameter.ts`), applied here too. Without this, a
 *  129-byte `sourceTableId` (say) could survive in a `dataImports` table
 *  record while being dropped by `readParameterData` on any Parameter
 *  pointing at it — silently severing the exact linkage §DI9 depends on. An
 *  over-limit identifier is EXCLUDED, never truncated: truncating would
 *  produce a shorter id that might collide with, or simply no longer MATCH,
 *  a Parameter's own (independently-truncated-or-not) stored value. */
const isValidSourceId = (v: string): boolean => v !== '' && utf8Len(v) <= SOURCE_ID_MAX_BYTES
const isValidSourceKey = (v: string): boolean => v !== '' && utf8Len(v) <= SOURCE_KEY_MAX_BYTES

/**
 * `SEMANTICS-R8.md §R8-1.1` — the defensive read of `GraphDoc.dataImports`.
 * Drops a bad ENTRY (table, column, or row), never the graph — and drops
 * DETERMINISTICALLY: unlike `readSavedFrames`, a missing, clashing, or
 * OVER-LENGTH (`isValidSourceId` / `isValidSourceKey`) `sourceTableId` /
 * `sourceColumnId` / row `sourceKey` / FK-referenced `sourceKey` is never
 * minted a fresh replacement id, and never truncated. Regenerating one would
 * (a) make re-reading the SAME file twice produce a DIFFERENT canonical
 * projection and digest (the old design used `Date.now()`), breaking the
 * basic "a pure read is a pure function" property every other
 * `loop-revision/N` reader relies on, and (b) silently sever a Parameter's
 * stored generating triple from the table it names, the moment that table's
 * id happened to collide, go missing, or exceed the length ceiling —
 * exactly the linkage `docs/data-import.md` §DI9 depends on staying stable.
 * So a table missing / duplicating / over-length its `sourceTableId`, or a
 * column missing / duplicating / over-length its `sourceColumnId` WITHIN its
 * table, is dropped whole instead — the same first-occurrence-wins rule
 * already used for a duplicate row `sourceKey` below. A column with an
 * unrecognised `role` (this includes Phase 1B's own transient `ignored`
 * preview state, §DI-D6 — never a storable role) is likewise dropped whole.
 * A row's `number` / `label` / `foreignKey` values are kept only under a
 * `sourceColumnId` that resolves to a column of the matching role IN THIS
 * TABLE — a stray key naming no real column, or a wrong-typed value (a
 * `number` role's value not finite, a `label` role's value not a string, a
 * `foreignKey` role's value not a valid `sourceKey`), is dropped, not
 * coerced. At most `DI_TABLES_MAX` tables, `DI_COLUMNS_MAX` columns per
 * table, `DI_ROWS_MAX` rows per table survive.
 */
export function readDataImports(raw: unknown): ImportSourceTable[] {
  return keepDataImportTables(raw, readDataImportTable, (t) => t.sourceTableId)
}

/**
 * The rules of {@link readDataImports} that look ACROSS tables, apart from the
 * read of each one: at most `DI_TABLES_MAX` tables survive, and of a duplicated
 * `sourceTableId` the first surviving entry wins. `readOne` returns `null` for an
 * entry dropped on its own. #794 — the display `dirty` digest runs these same
 * rules, every time, over its cached per-table text.
 */
export function keepDataImportTables<T>(raw: unknown, readOne: (entry: unknown) => T | null, idOf: (t: T) => string): T[] {
  if (!Array.isArray(raw)) return []
  const out: T[] = []
  const seenTableIds = new Set<string>()
  for (const entry of raw) {
    if (out.length >= DI_TABLES_MAX) break
    const t = readOne(entry)
    if (t === null) continue
    const id = idOf(t)
    // a duplicate id → drop the later table (never regenerated, never truncated)
    if (seenTableIds.has(id)) continue
    seenTableIds.add(id)
    out.push(t)
  }
  return out
}

/** issue #823 — a table that a read leaves out because of `DI_TABLES_MAX` alone */
export type LeftOutTable = { readonly sourceTableId: string; readonly label: string }

/**
 * issue #823 — the tables of a RAW `dataImports` value that {@link readDataImports}
 * leaves out for the table limit alone: every entry that would be read on its own
 * (an object with a usable `sourceTableId`, the first of its id) after the first
 * `DI_TABLES_MAX` such entries, in file order, with its id and its label as a read
 * would hold it. `[]` for a value inside the limit.
 *
 * A read used to stop at the limit without a word, and nothing could tell a
 * document of 64 tables from one cut down to 64. Only the id and the label of an
 * entry past the limit are looked at, never its columns or rows, so a file with
 * very many tables costs one pass over the list.
 */
export function dataImportTablesLeftOut(raw: unknown): LeftOutTable[] {
  if (!Array.isArray(raw)) return []
  const out: LeftOutTable[] = []
  const seenTableIds = new Set<string>()
  for (const entry of raw) {
    // the two rules an entry is dropped by on its own (`readDataImportTable`) ...
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const e = entry as Record<string, unknown>
    const id = typeof e.sourceTableId === 'string' ? e.sourceTableId : ''
    if (!isValidSourceId(id)) continue
    // ... and the one that looks across tables (`keepDataImportTables`)
    if (seenTableIds.has(id)) continue
    seenTableIds.add(id)
    if (seenTableIds.size <= DI_TABLES_MAX) continue
    const label = typeof e.label === 'string' ? e.label : e.label == null ? '' : String(e.label)
    out.push({ sourceTableId: id, label: label.length > DI_LABEL_MAX ? label.slice(0, DI_LABEL_MAX) : label })
  }
  return out
}

/** #853 — a table a read keeps, with more rows than a read keeps of one table:
 *  how many rows a read would take from it (`total`), how many of those are left
 *  out (the last ones, in file order), and their keys */
export type LeftOutRows = {
  readonly sourceTableId: string
  readonly label: string
  readonly total: number
  readonly leftOut: number
  readonly keys: readonly string[]
}

/**
 * #853 — the tables of a RAW `dataImports` value that {@link readDataImports}
 * keeps but cuts to `DI_ROWS_MAX` rows: every row it would read on its own (an
 * object with a valid `sourceKey`, the first of its key) after the first
 * `DI_ROWS_MAX` such rows. `[]` for a value inside the limit. A table past the
 * table limit is not looked at: {@link dataImportTablesLeftOut} names it whole.
 *
 * A read cut the rows without a word, and a refresh could write a table over
 * the limit (#853): the rows it added came last, and the next load lost them.
 */
export function dataImportRowsLeftOut(raw: unknown): LeftOutRows[] {
  if (!Array.isArray(raw)) return []
  const out: LeftOutRows[] = []
  const seenTableIds = new Set<string>()
  for (const entry of raw) {
    // the same tables, in the same order, as `keepDataImportTables` keeps
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const e = entry as Record<string, unknown>
    const id = typeof e.sourceTableId === 'string' ? e.sourceTableId : ''
    if (!isValidSourceId(id) || seenTableIds.has(id)) continue
    seenTableIds.add(id)
    if (seenTableIds.size > DI_TABLES_MAX) break
    if (!Array.isArray(e.rows) || e.rows.length <= DI_ROWS_MAX) continue
    // the row rules `readDataImportTable` applies before its cut
    const seenRowKeys = new Set<string>()
    const keys: string[] = []
    for (const rentry of e.rows) {
      if (typeof rentry !== 'object' || rentry === null || Array.isArray(rentry)) continue
      const sourceKey = (rentry as Record<string, unknown>).sourceKey
      if (typeof sourceKey !== 'string' || !isValidSourceKey(sourceKey) || seenRowKeys.has(sourceKey)) continue
      seenRowKeys.add(sourceKey)
      if (seenRowKeys.size > DI_ROWS_MAX) keys.push(sourceKey)
    }
    if (keys.length === 0) continue
    const label = typeof e.label === 'string' ? e.label : e.label == null ? '' : String(e.label)
    out.push({ sourceTableId: id, label: label.length > DI_LABEL_MAX ? label.slice(0, DI_LABEL_MAX) : label, total: seenRowKeys.size, leftOut: keys.length, keys })
  }
  return out
}

/**
 * One entry of {@link readDataImports}, read on its own: `null` when the entry
 * is not an object or its `sourceTableId` is missing or over-length. The result
 * depends on this entry alone (its id, label, columns and rows); no other table
 * and nothing else in the document is read.
 */
export function readDataImportTable(entry: unknown): ImportSourceTable | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
  const e = entry as Record<string, unknown>

  const sourceTableId = typeof e.sourceTableId === 'string' ? e.sourceTableId : ''
  // missing / over-length id → drop the table (never regenerated, never truncated)
  if (!isValidSourceId(sourceTableId)) return null

  let label = typeof e.label === 'string' ? e.label : e.label == null ? '' : String(e.label)
  if (label.length > DI_LABEL_MAX) label = label.slice(0, DI_LABEL_MAX)

  // columns — an unrecognised role, or a missing / duplicate / over-length
  // sourceColumnId, drops the whole column (same deterministic-exclusion
  // posture as the table id above — never regenerated, never truncated).
  const columns: ImportColumn[] = []
  const seenColumnIds = new Set<string>()
  const roleByColumnId = new Map<string, ImportColumnRole>()
  if (Array.isArray(e.columns)) {
    for (const centry of e.columns) {
      if (columns.length >= DI_COLUMNS_MAX) break
      if (typeof centry !== 'object' || centry === null || Array.isArray(centry)) continue
      const c = centry as Record<string, unknown>
      const role = c.role
      if (typeof role !== 'string' || !(IMPORT_COLUMN_ROLES as readonly string[]).includes(role)) continue
      const sourceColumnId = typeof c.sourceColumnId === 'string' ? c.sourceColumnId : ''
      if (!isValidSourceId(sourceColumnId) || seenColumnIds.has(sourceColumnId)) continue
      seenColumnIds.add(sourceColumnId)
      let header = typeof c.header === 'string' ? c.header : c.header == null ? '' : String(c.header)
      if (header.length > DI_HEADER_MAX) header = header.slice(0, DI_HEADER_MAX)
      const column: ImportColumn = { sourceColumnId, role: role as ImportColumnRole, header }
      // `refTableId` is unchanged by this fix — out of the four fields
      // Hanrim's review named (§DI-D8 §5), and a dangling/over-length
      // reference here is already a tolerated, harmless state (an FK
      // column matching no known table), unlike the Parameter-linkage
      // severance the four bounded fields actually risk.
      if (role === 'foreignKey' && typeof c.refTableId === 'string' && c.refTableId !== '') {
        column.refTableId = c.refTableId
      }
      columns.push(column)
      roleByColumnId.set(sourceColumnId, column.role)
    }
  }

  // rows — a value survives only under a sourceColumnId this table actually
  // declared, of the matching role, with the right runtime type.
  const rows: ImportRow[] = []
  const seenRowKeys = new Set<string>()
  if (Array.isArray(e.rows)) {
    for (const rentry of e.rows) {
      if (rows.length >= DI_ROWS_MAX) break
      if (typeof rentry !== 'object' || rentry === null || Array.isArray(rentry)) continue
      const r = rentry as Record<string, unknown>
      if (typeof r.sourceKey !== 'string' || !isValidSourceKey(r.sourceKey) || seenRowKeys.has(r.sourceKey)) continue
      seenRowKeys.add(r.sourceKey)
      const number: Record<string, number> = {}
      const rnum = r.number
      if (rnum && typeof rnum === 'object' && !Array.isArray(rnum)) {
        for (const [cid, v] of Object.entries(rnum as Record<string, unknown>)) {
          if (roleByColumnId.get(cid) === 'number' && typeof v === 'number' && Number.isFinite(v)) {
            number[cid] = Object.is(v, -0) ? 0 : v
          }
        }
      }
      const label2: Record<string, string> = {}
      const rlab = r.label
      if (rlab && typeof rlab === 'object' && !Array.isArray(rlab)) {
        for (const [cid, v] of Object.entries(rlab as Record<string, unknown>)) {
          if (roleByColumnId.get(cid) === 'label' && typeof v === 'string') label2[cid] = v
        }
      }
      const fk: Record<string, string> = {}
      const rfk = r.foreignKey
      if (rfk && typeof rfk === 'object' && !Array.isArray(rfk)) {
        for (const [cid, v] of Object.entries(rfk as Record<string, unknown>)) {
          // the FK value is itself a `sourceKey` (of the referenced table's
          // row) — same ceiling as a row's own `sourceKey`, never truncated.
          if (roleByColumnId.get(cid) === 'foreignKey' && typeof v === 'string' && isValidSourceKey(v)) fk[cid] = v
        }
      }
      rows.push({ sourceKey: r.sourceKey, number, label: label2, foreignKey: fk })
    }
  }

  return { sourceTableId, label, columns, rows }
}

/** §R8-2.1 — a row's `number` / `label` / `foreignKey` maps are projected with
 *  keys sorted by `sourceColumnId`, not in whatever insertion order the live
 *  store's object happens to hold: two documents whose values are equal but
 *  were built in a different column order must still project the SAME bytes,
 *  or their digests would differ for no real content difference. */
function sortedByKey<T>(obj: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {}
  for (const k of Object.keys(obj).sort()) out[k] = obj[k]
  return out
}

/** Project a live import-source table to the wire shape (`§R8-2.1` key
 *  order): `sourceTableId`, `label`, `columns` (each `sourceColumnId`, `role`,
 *  `header`, then `refTableId` only when set), `rows` (each `sourceKey`,
 *  `number`, `label`, `foreignKey`, each map key-sorted). */
function toDocImportSourceTable(t: ImportSourceTable): ImportSourceTable {
  return {
    sourceTableId: t.sourceTableId,
    label: t.label,
    columns: t.columns.map((c) =>
      c.refTableId
        ? { sourceColumnId: c.sourceColumnId, role: c.role, header: c.header, refTableId: c.refTableId }
        : { sourceColumnId: c.sourceColumnId, role: c.role, header: c.header },
    ),
    rows: t.rows.map((r) => ({
      sourceKey: r.sourceKey,
      number: sortedByKey(r.number),
      label: sortedByKey(r.label),
      foreignKey: sortedByKey(r.foreignKey),
    })),
  }
}

/**
 * `SEMANTICS-R8.md §R8-1` — true when a `parameter`-shaped node in the RAW,
 * pre-`normalizeGraph` file content carries any of the four provenance keys,
 * REGARDLESS of whether its value is valid. `readParameterData` (called from
 * `normalizeNode`, called from `normalizeGraph`, called from `deserialize`
 * below) drops a wrong-TYPED value before it ever reaches `data` — correct for
 * the PROJECTION (an invalid value should never appear in canonical content),
 * but wrong for CLASSIFICATION, which must go by storage shape alone (the
 * settled "presence, not validity" contract). By the time `deserialize`'s own
 * `normalizeGraph` call has run, that raw shape is gone for good — so this
 * scan must happen on the genuinely raw `obj.nodes` array, before any
 * normalisation, and its result carried alongside the (already-cleaned)
 * `nodes` / `dataImports` deserialize returns.
 */
export function hasRawParameterProvenanceKeys(nodes: unknown): boolean {
  if (!Array.isArray(nodes)) return false
  for (const n of nodes) {
    if (typeof n !== 'object' || n === null) continue
    const nn = n as Record<string, unknown>
    const data = nn.data
    if (typeof data !== 'object' || data === null || Array.isArray(data)) continue
    const d = data as Record<string, unknown>
    const kind = d.kind ?? nn.type
    if (kind !== 'parameter') continue
    if (
      d.sourceTableId !== undefined ||
      d.sourceKey !== undefined ||
      d.sourceColumnId !== undefined ||
      d.labelAutoComposed !== undefined
    ) {
      return true
    }
  }
  return false
}

/**
 * `SEMANTICS-R8.md §R8-1` — true when the RAW `dataImports` value contains at
 * least one entry that at least ATTEMPTS to be an import-source table record
 * (a non-null, non-array object) — regardless of whether `readDataImports`
 * ultimately keeps it. Same "presence, not validity" reasoning as
 * `hasRawParameterProvenanceKeys`: a `dataImports` array every one of whose
 * entries is malformed enough to be dropped entirely must still classify as
 * `loop-revision/8` content, never silently fall back to a plain document.
 */
export function hasRawDataImportTableSignal(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false
  return raw.some((e) => typeof e === 'object' && e !== null && !Array.isArray(e))
}

const FLOW_KINDS: NodeKind[] = ['pool', 'source', 'drain', 'gate', 'converter', 'end']

/** Fill in fields an older or hand-made file may be missing (e.g. `activation`
 *  before it became `automatic` by default) without overriding saved values.
 *  For `parameter` / `register` (loop-model/1) the normalised `data` is the
 *  defensive reader's output (§M1.2 / §M2 — defaults filled, incoherent hints
 *  dropped). A model node whose shape cannot be seated (§R2-1.1) is left
 *  **exactly as authored**: the graph still loads, and the downstream
 *  `readRevisionSide` / canonical projection reject the `project` payload
 *  rather than silently repairing it. */
function normalizeNode(n: LoopNode): LoopNode {
  const kind = (n.data?.kind ?? (n.type as NodeKind | undefined)) as NodeKind | undefined
  if (!kind) return n

  if (kind === 'parameter' || kind === 'register') {
    const read = kind === 'parameter' ? readParameterData(n.data) : readRegisterData(n.data)
    if (!read.ok) return n
    return { ...n, type: n.type ?? kind, data: { ...read.data } as LoopNode['data'] }
  }

  if (!FLOW_KINDS.includes(kind)) return n
  const data = { ...defaultData(kind), ...n.data, kind } as Record<string, unknown>
  // docs/flow-colour-and-compact-nodes.md FC-2.3 — the spread above would carry
  // any `accent` unchecked: keep it only in its stored form, else drop the key
  const accent = readAccent(data.accent)
  if (accent === undefined) delete data.accent
  else data.accent = accent
  // SEMANTICS-R12.md — the same for `icon`: only a registered id survives
  const icon = readIcon(data.icon)
  if (icon === undefined) delete data.icon
  else data.icon = icon
  return { ...n, type: n.type ?? kind, data: data as LoopNode['data'] }
}

/** A handle id counts as "unset" when it is null, undefined, or empty. */
const isBlankHandle = (h: string | null | undefined): boolean => h == null || h === ''
const isStateHandle = (h: string | null | undefined): boolean => h?.startsWith('state') ?? false

/**
 * Backfill an edge's handle ids and data. Older / hand-made files (and the
 * templates) may leave `sourceHandle` / `targetHandle` null or '' — those bind
 * ambiguously once a node has more than one handle per side, so they snap to the
 * side circular ports (`out` / `in`). State handles (`state-source` /
 * `state-target`) are never rewritten; a blank handle on a state edge fills to
 * its state default instead.
 */
function normalizeEdge(e: LoopEdge): LoopEdge {
  const type = e.type ?? 'loop'
  const stateEdge =
    e.data?.kind === 'state' || isStateHandle(e.sourceHandle) || isStateHandle(e.targetHandle)

  // loop-revision/3 §R3-1.1 — accepted routing intent is appended TRAILING (the
  // canonical projection orders it explicitly; this keeps the serialized file
  // key order too). A bad payload is quarantined silently here; the import path
  // re-scans raw edges via `routingReadIssues` for the user warning.
  const routing = readRoutingPayload(e.data)
  // docs/flow-colour-and-compact-nodes.md FC-2.3 — a flow colour, trailing,
  // only in its stored form (both edge kinds)
  const accent = readAccent((e.data as Record<string, unknown> | undefined)?.accent)
  // node structure (17-implementation-rules.md §4.2; SEMANTICS-R11.md §R11-1.1)
  // — the port faces, trailing, in their CANONICAL form: only valid faces that
  // differ from the kind's default. Absent means today's faces, so a file
  // without them is byte-identical on a round trip, and an explicit default
  // face normalises away.
  const ports = canonicalPorts(stateEdge ? 'state' : 'resource', (e.data as Record<string, unknown> | undefined)?.ports)

  if (stateEdge) {
    const prev = e.data?.kind === 'state' ? e.data : undefined
    return {
      ...e,
      type,
      sourceHandle: isBlankHandle(e.sourceHandle) ? 'state-source' : e.sourceHandle,
      targetHandle: isBlankHandle(e.targetHandle) ? 'state-target' : e.targetHandle,
      data: {
        kind: 'state',
        mode: prev?.mode ?? 'trigger',
        expr: prev?.expr ?? '',
        // `delay` (trigger only) is graph structure — keep it across a round-trip
        ...(typeof prev?.delay === 'number' ? { delay: prev.delay } : {}),
        // CSU / loop-state/3 (SEMANTICS-S3.md) — `timing` / `when` (`label`
        // only) are graph structure too, same precedent as `delay`: kept
        // across a round-trip as authored, whatever the string is. The engine
        // (src/engine/step.ts, via ./stateExpr) is the single source of truth
        // for validating them — fail-closed with a diagnostic, never silently
        // normalised here.
        ...(typeof prev?.timing === 'string' ? { timing: prev.timing } : {}),
        ...(typeof prev?.when === 'string' ? { when: prev.when } : {}),
        ...(routing.route ? { route: routing.route } : {}),
        ...(routing.waypoints ? { waypoints: routing.waypoints } : {}),
        ...(accent !== undefined ? { accent } : {}),
        ...(ports ? { ports } : {}),
      },
    }
  }

  const prevRes = e.data?.kind === 'resource' ? (e.data as Record<string, unknown>) : undefined
  const flow = prevRes?.flow
  return {
    ...e,
    type,
    sourceHandle: isBlankHandle(e.sourceHandle) ? 'out' : e.sourceHandle,
    targetHandle: isBlankHandle(e.targetHandle) ? 'in' : e.targetHandle,
    data: {
      kind: 'resource',
      flow: flow != null && flow !== '' ? (flow as string) : '1',
      // `resourceType` is authored graph structure (loop-model/1 §M4) — keep it
      // across a round-trip, like `delay` on a state edge. A string is kept
      // as-is here; the canonical projection normalises / drops it (§M4.1).
      ...(typeof prevRes?.resourceType === 'string' ? { resourceType: prevRes.resourceType } : {}),
      // loop-model/4 — the authored unit is graph structure too (§M4-2); kept
      // as-is, resolved by the engine against the kinds table, never here
      ...(typeof prevRes?.unit === 'string' && prevRes.unit !== '' ? { unit: prevRes.unit } : {}),
      ...(routing.route ? { route: routing.route } : {}),
      ...(routing.waypoints ? { waypoints: routing.waypoints } : {}),
      ...(accent !== undefined ? { accent } : {}),
      ...(ports ? { ports } : {}),
    } as LoopEdge['data'],
  }
}

/** Backfill a whole graph — used on file import and on template / paste load. */
export function normalizeGraph(g: { nodes: LoopNode[]; edges: LoopEdge[] }): {
  nodes: LoopNode[]
  edges: LoopEdge[]
} {
  return { nodes: g.nodes.map(normalizeNode), edges: g.edges.map(normalizeEdge) }
}

/**
 * Project a live React Flow node / edge down to just the fields the document
 * owns. React Flow writes renderer state straight back onto the objects it is
 * given — `measured` (its ResizeObserver result), plus `selected` / `dragging`
 * as the user interacts — and those objects are the very ones the store hands to
 * `serialize()`. None of that belongs in a saved or shared graph: `measured`
 * depends on viewport size, fonts and *when* RF got round to measuring, so
 * letting it through makes the same graph export to different bytes on different
 * machines and even on the same machine before vs. after the first layout pass
 * (it broke the "a locale switch changes no exported byte" invariant the moment
 * RF finished measuring). `serialize()` is the write boundary for Graph JSON,
 * Share, Workspace and the autosave, so the projection to the schema shape
 * (types.ts `LoopNode` / `LoopEdge`) happens here once. Key order matches the
 * committed example files.
 *
 * #827 — the two other places a document crosses a file use the same pair.
 * The revision and proposal writer (`buildFile` in revision.ts) wrote the
 * store's objects as given: one unchanged revision came out with different
 * bytes as the selection moved, and across a reload. And `deserialize()` took
 * each object whole, so a `selected` written into a file (every revision and
 * proposal file from v0.5.0 on has it) became the selection of whoever opened
 * it, and their Delete key removed it.
 */
export function toDocNode(n: LoopNode): LoopNode {
  return { id: n.id, type: n.type, position: n.position, data: n.data } as LoopNode
}

export function toDocEdge(e: LoopEdge): LoopEdge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    type: e.type,
    data: e.data,
  } as LoopEdge
}

/** One thing a document's content needs of its model-semantics version: the
 *  lowest version that may hold it, and the words `serialize` refuses a lower
 *  one with. */
export type ModelVersionNeed = { version: ModelSemanticsVersion; refusal: string }

/** Review M1 — what this content needs of its model-semantics version, as ONE
 *  list. `serialize` refuses a lower version with each need's own words, and a
 *  writer that picks its version from the content (`extractModule`) takes the
 *  highest (`minimumModelVersion`), so the two cannot drift apart again: the
 *  extract's hand-written ladder stopped at 6 while a table of what a line can
 *  move needs 7, and its file was refused. Each fact is read in the form it is
 *  written (the canonical kinds, step length and tables). The order is the
 *  order of the refusals. */
export function modelVersionNeeds(content: {
  nodes: readonly LoopNode[]
  edges: readonly LoopEdge[]
  kinds?: readonly ResourceKindDecl[]
  time?: DocTime
  timetables?: readonly Timetable[]
}): ModelVersionNeed[] {
  const kinds = Array.isArray(content.kinds) ? canonicalKinds(content.kinds) : []
  const tables = Array.isArray(content.timetables) ? content.timetables.map(canonicalTimetable) : []
  const needs: ModelVersionNeed[] = []
  // M3-INV-1 — an older envelope may not carry a kinds table
  if (kinds.length > 0) needs.push({ version: 3, refusal: 'a kinds table needs model-semantics version 3' })
  // M4-INV-2 — a step length, a unit list or a field unit
  if (canonicalDocTime(content.time) !== undefined || kindsDeclareUnits(kinds) || anyFieldUnit(content.nodes, content.edges)) {
    needs.push({ version: 4, refusal: 'units and a step length need model-semantics version 4' })
  }
  if (tables.length > 0) needs.push({ version: 5, refusal: 'a timetable needs model-semantics version 5' })
  // SEMANTICS-M7.md §M7-1 — an older build drops an unknown table key without a word,
  // so it would read an `available` table as a plan and lose the meaning on save
  if (tables.some((x) => x.means === 'available')) needs.push({ version: 7, refusal: 'a table of what a line can move needs model-semantics version 7' })
  if (anyRunRule(content.nodes)) needs.push({ version: 6, refusal: 'a run rule needs model-semantics version 6' })
  return needs
}

/** the lowest model-semantics version that holds this content, never below
 *  `atLeast` (an extract passes 2 for a `@param` flow, a fact `serialize` does
 *  not refuse on) */
export function minimumModelVersion(content: Parameters<typeof modelVersionNeeds>[0], atLeast: ModelSemanticsVersion = 1): ModelSemanticsVersion {
  return modelVersionNeeds(content).reduce<ModelSemanticsVersion>((v, need) => (need.version > v ? need.version : v), atLeast)
}

/** #628 — the document a file is written from: the graph, its model-semantics
 *  version and the rest of its content, the fields `liveDocument()` returns. */
export type SerializeDoc = {
  nodes: LoopNode[]
  edges: LoopEdge[]
  /** absent ⇒ 1 */
  modelVersion?: ModelSemanticsVersion
  /** LGR Slice 5 — the saved MANUAL frames. Absent / empty ⇒ no `frames` key,
   *  byte-identical to a pre-Slice-5 file (`SEMANTICS-R5.md` R5-INV-2). */
  frames?: readonly SavedFrame[]
  /** `loop-revision/8` — the saved data-import source records. Absent / empty
   *  ⇒ no `dataImports` key, byte-identical to a pre-R8 file (R8-INV-2). */
  dataImports?: readonly ImportSourceTable[]
  /** loop-model/3 — the kinds table. Absent / empty ⇒ no `kinds` key; a
   *  non-empty table needs `modelVersion` 3 (M3-INV-1: an older envelope may
   *  not carry one), so writing it with less is refused, never silently dropped. */
  kinds?: readonly ResourceKindDecl[]
  /** loop-model/4 — the step length. Absent ⇒ no `time` key; a declaration, a
   *  unit list or a field unit needs `modelVersion` 4 (M4-INV-2), so writing
   *  one with less is refused, never silently dropped. */
  time?: DocTime
  /** loop-model/5 — the timetables. Absent / empty ⇒ no `timetables` key; a
   *  table needs `modelVersion` 5, so writing one with less is refused. */
  timetables?: readonly Timetable[]
  /** docs/run-phases.md — the author's phases. Absent / empty ⇒ no `phases` key,
   *  the same bytes as before the key; written at any model version. */
  phases?: readonly DocPhase[]
}

/** #628 — what a file carries besides the document */
export type SerializeOptions = {
  recommendedRunConfig?: RecommendedRunConfig
  /** a Workspace file's `workspace` payload */
  workspace?: unknown
  /** a revision's or a proposal's `project` header */
  project?: unknown
}

/**
 * #833 — does this document hold anything the person made? Exactly what `serialize` would write beyond an empty
 * document: a node or connection, a saved frame, an imported table, a kind, a step length, a timetable or a
 * phase, each in the form `serialize` writes it (an empty list, an absent step length or a kinds table the read
 * drops count as nothing). A new document (`newGraph`) holds none of them. The questions before work is lost
 * (a temporary session's leave and update questions, a file or Template replacing the canvas) ask on this, not
 * on nodes and connections alone: a document holding only a table or a frame was dropped without a word.
 */
export function documentHasContent(content: Omit<SerializeDoc, 'modelVersion'>): boolean {
  const { nodes, edges, frames, dataImports, kinds, time, timetables, phases } = content
  return (
    nodes.length > 0 ||
    edges.length > 0 ||
    (Array.isArray(frames) && frames.length > 0) ||
    (Array.isArray(dataImports) && dataImports.length > 0) ||
    (Array.isArray(kinds) && canonicalKinds(kinds).length > 0) ||
    canonicalDocTime(time) !== undefined ||
    (Array.isArray(timetables) && timetables.length > 0) ||
    (Array.isArray(phases) && phases.length > 0)
  )
}

export function serialize(content: SerializeDoc, opts: SerializeOptions = {}): string {
  const { nodes, edges, modelVersion = 1, frames, dataImports, kinds, time, timetables, phases } = content
  const { recommendedRunConfig, workspace, project } = opts
  // what the content needs of the version is one list, shared with the writers
  // that pick their version from the content (`modelVersionNeeds`); a lower
  // version is refused, never written with the fact silently dropped
  for (const need of modelVersionNeeds({ nodes, edges, kinds, time, timetables })) {
    if (modelVersion < need.version) throw new Error(`${need.refusal}, not ${modelVersion}`)
  }
  const kindsOut = Array.isArray(kinds) ? canonicalKinds(kinds) : []
  const timeOut = canonicalDocTime(time)
  const tablesOut = Array.isArray(timetables) ? timetables.map(canonicalTimetable) : []
  const doc: GraphDoc = {
    schema: schemaForModelVersion(modelVersion),
    version: SCHEMA_VERSION,
    layoutVersion: LAYOUT_VERSION, // issue #344 — every save follows the current rules
    nodes: nodes.map(toDocNode),
    edges: edges.map(toDocEdge),
  }
  if (recommendedRunConfig && typeof recommendedRunConfig === 'object') {
    doc.recommendedRunConfig = recommendedRunConfig
  }
  // §R5-2.1 — `frames` after `recommendedRunConfig`, only when non-empty.
  if (Array.isArray(frames) && frames.length > 0) {
    doc.frames = frames.map(toDocFrame)
  }
  // §R8-2.1 — `dataImports` after `frames`, only when non-empty.
  if (Array.isArray(dataImports) && dataImports.length > 0) {
    doc.dataImports = dataImports.map(toDocImportSourceTable)
  }
  // §M3-1 — `kinds` after `dataImports`, only when non-empty, in its read form.
  if (kindsOut.length > 0) doc.kinds = kindsOut
  // §M4-3 — `time` after `kinds`, only when declared, in its read form.
  if (timeOut !== undefined) doc.time = timeOut
  // §M5-1 — `timetables` after `time`, only when non-empty.
  if (tablesOut.length > 0) doc.timetables = tablesOut
  // docs/run-phases.md — `phases` after `timetables`, only when non-empty.
  if (Array.isArray(phases) && phases.length > 0) doc.phases = phases.map(canonicalPhase)
  if (workspace && typeof workspace === 'object') {
    doc.workspace = workspace
  }
  if (project && typeof project === 'object') {
    doc.project = project
  }
  return JSON.stringify(doc, null, 2)
}

/** why `deserialize` rejected a file — a CODE the UI maps to a localized
 *  message (`import.error.*`). `message` keeps the historical English text
 *  for logs / tests. */
export type GraphFileErrorCode = 'invalid-json' | 'unexpected' | 'not-loop-studio' | 'missing-nodes-edges' | 'bad-node' | 'bad-edge' | 'bad-timetable' | 'bad-run-rule' | 'bad-state-mode' | 'bad-number' | 'bad-edge-value' | 'bad-label'

/** the state modes a document may carry (#645: the retired `node` is refused) */
export const STATE_MODES: readonly StateMode[] = ['trigger', 'activator', 'label']

/** issue #392 B — a node entry the canvas can draw: an object with a string
 *  `id` and a finite `position`. Anything else used to pass this reader, reach
 *  React Flow (which throws on a missing position), and sit in the autosave
 *  the next boot read again. The share-link and Workspace paths read through
 *  here too, so one gate covers them all. */
function isDrawableNodeEntry(n: unknown): boolean {
  if (!n || typeof n !== 'object' || Array.isArray(n)) return false
  const o = n as { id?: unknown; position?: unknown }
  if (typeof o.id !== 'string' || o.id === '') return false
  const p = o.position as { x?: unknown; y?: unknown } | undefined
  return !!p && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y)
}
/** #876 — a connection entry the reader can keep: a plain object (not `null`, not an array) whose `id`,
 *  `source` and `target` are non-empty strings. Nothing is made up for a missing one and no entry is
 *  dropped: anything else refuses the document. Whether an end names a node in the file is not read here.
 *  The other fields (`type`, the handles, `data`) are read as before, by normalizing and the checks after it. */
function isEdgeEntry(e: unknown): boolean {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false
  const o = e as { id?: unknown; source?: unknown; target?: unknown }
  return [o.id, o.source, o.target].every((v) => typeof v === 'string' && v !== '')
}
/** #645 — a normalized node the store can read: its `data` is present and not `null` (see `deserialize`) */
const hasNodeData = (n: LoopNode): boolean => (n as { data?: unknown }).data != null
/** a node with its rule in canonical form; a rule that does not read refuses the file */
function canonicalRuleOn(n: LoopNode): LoopNode {
  const raw = (n.data as { run?: unknown } | undefined)?.run
  if (raw === undefined) return n
  const read = readRunRule(raw)
  if (!read.ok) throw new GraphFileError('bad-run-rule', `The run rule on "${n.id}" was refused: ${read.detail}.`, undefined, n.id)
  return { ...n, data: { ...n.data, run: read.rule } } as unknown as LoopNode
}

export class GraphFileError extends Error {
  code: GraphFileErrorCode
  /** `bad-timetable` — which table and which row, for the message */
  table?: { id: string | null; row: number | null }
  /** `bad-run-rule` — the stage, for the message */
  stage?: string
  /** `bad-state-mode` — the connection and the mode it carries, for the message */
  edge?: { id: string; mode: string }
  /** `bad-number` — the Pool (its id and the label the file gives it) and the field, for the message */
  number?: BadPoolNumber
  /** `bad-edge-value` — the connection and the field, for the message */
  edgeValue?: BadEdgeValue
  /** `bad-label` — the id of the node whose label is not text, for the message */
  labelNode?: string
  constructor(code: GraphFileErrorCode, message: string, table?: { id: string | null; row: number | null }, stage?: string, edge?: { id: string; mode: string }, number?: BadPoolNumber, edgeValue?: BadEdgeValue, labelNode?: string) {
    super(message)
    this.name = 'GraphFileError'
    this.stage = stage
    this.code = code
    if (table) this.table = table
    if (edge) this.edge = edge
    if (number) this.number = number
    if (edgeValue) this.edgeValue = edgeValue
    if (labelNode !== undefined) this.labelNode = labelNode
  }
}

/** #839 / #849 — a connection's value the reader refused: which connection, and which field */
export type BadEdgeValue = { id: string; field: 'delay' | 'flow' }

/** #839 / #849 — the first connection whose value the reader cannot keep, read
 *  on the file's RAW edges, BEFORE `normalizeGraph`: normalizing drops a
 *  `delay` that is not a number, and fills a missing flow with `"1"`, so after
 *  it the bad value is already gone or replaced.
 *  - #839: a state connection's `delay` that is there and not `null` (both read
 *    as no delay, and a Workspace writes `null` for none) must be a finite
 *    number. Text (`"2"`) used to be dropped with no word, and `1e999` was
 *    stored as `null` and gone at the next start. A finite number that is not a
 *    valid delay (`1.5`, `-1`) still opens: the Inspector marks it and a step
 *    names it.
 *  - #849: a resource connection's `flow` that is there and not `null` must be
 *    text, as the app writes it. A number took the whole app off the page, and
 *    the stored record kept it, so every start after was empty. A missing,
 *    `null` or `''` flow reads as `"1"`, as before.
 *  Each field is checked only where `normalizeEdge` reads it. */
function badEdgeValue(edges: readonly unknown[]): BadEdgeValue | null {
  for (const raw of edges) {
    const e = raw as { id?: unknown; sourceHandle?: string | null; targetHandle?: string | null; data?: Record<string, unknown> | null } | null
    const d = e?.data
    if (!d || typeof d !== 'object') continue
    const stateEdge = d.kind === 'state' || isStateHandle(e.sourceHandle) || isStateHandle(e.targetHandle)
    if (d.kind === 'state' && d.delay != null && !(typeof d.delay === 'number' && Number.isFinite(d.delay))) return { id: String(e.id), field: 'delay' }
    if (!stateEdge && d.kind === 'resource' && d.flow != null && typeof d.flow !== 'string') return { id: String(e.id), field: 'flow' }
  }
  return null
}

/** #950 (reviewer's decision, 2026-12-15) — the id of the first node whose `data` holds a `label` that is not a
 *  string (`null` included), read on the RAW entries before normalizing. A label that is missing or `''` reads as
 *  before (normalizing fills a missing one with the kind's default). A `data` that is not a plain object is not
 *  read here (see the #645 comment in `deserialize`). */
function badNodeLabel(rawNodes: readonly unknown[]): string | null {
  for (const n of rawNodes) {
    const d = (n as { data?: unknown }).data
    if (!d || typeof d !== 'object' || Array.isArray(d) || !Object.prototype.hasOwnProperty.call(d, 'label')) continue
    if (typeof (d as { label?: unknown }).label !== 'string') return (n as { id: string }).id
  }
  return null
}

/** #829 — a Pool's number the reader refused: which Pool, and which of its two numbers */
export type BadPoolNumber = { id: string; label: string; field: 'initial' | 'capacity' }

/** #829 — the first Pool whose starting amount is not a finite number, or whose
 *  capacity is neither `null` (no limit) nor a finite number. Read AFTER
 *  `normalizeGraph`, so a file that leaves a field out has the kind's default
 *  there (`0`, `null`) and reads as it always did. */
function badPoolNumber(nodes: readonly LoopNode[]): BadPoolNumber | null {
  for (const n of nodes) {
    if (n.data?.kind !== 'pool') continue
    const d = n.data as { label?: unknown; initial?: unknown; capacity?: unknown }
    const field = !Number.isFinite(d.initial) ? 'initial' : d.capacity != null && !Number.isFinite(d.capacity) ? 'capacity' : null
    if (field) return { id: n.id, label: typeof d.label === 'string' ? d.label : '', field }
  }
  return null
}

export function deserialize(text: string): {
  nodes: LoopNode[]
  edges: LoopEdge[]
  /** loop-model/2 — the model-semantics version this file declares (from `schema`). */
  modelVersion: ModelSemanticsVersion
  /** issue #344 — the file's `layoutVersion` (0 when absent or unreadable) */
  layoutVersion: number
  recommendedRunConfig?: RecommendedRunConfig
  /** #874 (SEMANTICS-R.md §R1 "Run settings") — a Project revision's or a
   *  proposal's reference run settings, as the file holds them, when the key is
   *  a plain object (absent for any other form). Outside every digest; each
   *  field is validated when it is applied. See {@link appliedRunSettings}. */
  runSettings?: RecommendedRunConfig
  /** LGR Slice 5 — the saved manual frames, already run through `readSavedFrames`
   *  (bad entries dropped, ids resolved, labels capped). `[]` when the file has
   *  none. The store re-derives the `n` ordinal from array order. */
  frames: SavedFrame[]
  /** `loop-revision/8` — the saved data-import source records, already run
   *  through `readDataImports`. `[]` when the file has none. */
  dataImports: ImportSourceTable[]
  /** issue #823 — the tables this read left out for the table limit alone
   *  (`dataImportTablesLeftOut`); `[]` for a document inside the limit. Whoever
   *  opens the document says so before anything is replaced. */
  dataImportsLeftOut: LeftOutTable[]
  /** #853 — the tables this read cut to `DI_ROWS_MAX` rows (`dataImportRowsLeftOut`);
   *  `[]` inside the limit. Said before anything is replaced, as for tables. */
  dataImportRowsLeftOut: LeftOutRows[]
  /** loop-model/3 — the kinds table (§M3-1), already run through `readKinds`;
   *  `[]` when absent, and always `[]` for a document before `/graph/3`. */
  kinds: ResourceKindDecl[]
  /** loop-model/4 — the step length (§M4-3), already run through `readDocTime`;
   *  `undefined` when absent, and always `undefined` before `/graph/4`. */
  time?: DocTime
  /** loop-model/5 — the timetables; `[]` when absent, and always `[]` before
   *  `/graph/5`. A bad table refuses the file (§M5-2). */
  timetables: Timetable[]
  /** docs/run-phases.md — the author's phases, already run through `readPhases`;
   *  `[]` when the file has none. */
  phases: DocPhase[]
  /**`SEMANTICS-R8.md §R8-1` — true when the file's RAW, pre-defensive-read
   *  content carried a data-import provenance signal that `readDataImports` /
   *  `readParameterData` may have gone on to discard as unreadable (an
   *  invalid-typed provenance key, or a `dataImports` entry that didn't
   *  survive). `nodes` / `dataImports` above are already cleaned by the time a
   *  caller sees them, so this is the ONLY place that signal survives —
   *  `readRevisionSide` callers must thread it through explicitly (see
   *  `revisionIO.ts`) or a corrupted-but-real provenance file misclassifies as
   *  a plain (≤ v7) document, contradicting the "presence, not validity" rule
   *  the design settled on. */
  hasRawDataImportSignal: boolean
  /** raw, unvalidated — the Workspace reader checks it against the loaded graph */
  workspace?: unknown
  /** raw, unvalidated — the revision reader (loop-revision/1) validates it */
  project?: unknown
} {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new GraphFileError('invalid-json', 'This file is not valid JSON.')
  }
  if (typeof raw !== 'object' || raw === null) {
    throw new GraphFileError('unexpected', 'Unexpected file contents.')
  }
  const obj = raw as Partial<GraphDoc>
  const modelVersion = modelVersionForSchema(obj.schema)
  if (modelVersion == null) {
    // Unknown schema — including a newer `loop-studio/graph/N` a pre-N client
    // does not know (SEMANTICS-M2.md §M2-1: fail-closed, never a silent run).
    throw new GraphFileError('not-loop-studio', 'This does not look like a Loop Studio graph file.')
  }
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) {
    throw new GraphFileError('missing-nodes-edges', 'Graph file is missing its nodes or edges.')
  }
  if (!obj.nodes.every(isDrawableNodeEntry)) {
    throw new GraphFileError('bad-node', 'A node in this file has no id, no position or no data.')
  }
  // #876 (reviewer's decision, 2026-12-13) — checked on the raw entries, before anything else reads them
  // (`badEdgeValue`, `normalizeGraph`): one entry that is not a connection refuses the document whole
  if (!obj.edges.every(isEdgeEntry)) {
    throw new GraphFileError('bad-edge', 'A connection in this file has no id or is missing one of its ends.')
  }
  const rrc =
    obj.recommendedRunConfig && typeof obj.recommendedRunConfig === 'object' && !Array.isArray(obj.recommendedRunConfig)
      ? (obj.recommendedRunConfig as RecommendedRunConfig)
      : undefined
  // #874 — read as given, never merged with `recommendedRunConfig`. Not a
  // `GraphDoc` field: only Project revision / proposal files carry it.
  const rawRunSettings = (obj as Record<string, unknown>).runSettings
  const runSettings =
    rawRunSettings && typeof rawRunSettings === 'object' && !Array.isArray(rawRunSettings)
      ? (rawRunSettings as RecommendedRunConfig)
      : undefined
  const workspace =
    obj.workspace && typeof obj.workspace === 'object' && !Array.isArray(obj.workspace)
      ? obj.workspace
      : undefined
  const project =
    obj.project && typeof obj.project === 'object' && !Array.isArray(obj.project)
      ? obj.project
      : undefined
  // §R8-1 — computed on the genuinely RAW `obj.nodes` / `obj.dataImports`,
  // BEFORE `normalizeGraph` / `readDataImports` below get a chance to drop
  // anything unreadable (see `hasRawParameterProvenanceKeys`'s own doc comment).
  const hasRawDataImportSignal =
    hasRawDataImportTableSignal(obj.dataImports) || hasRawParameterProvenanceKeys(obj.nodes)
  // §M4-1 — a field's `unit` key, the unit lists and `time` are read only from
  // a `/graph/4` document; on an earlier schema the number is the base unit
  // #827 — only the document's own fields of a node and a connection are read,
  // the same ones `serialize()` writes: a file's `selected`, `dragging`,
  // `measured` (or any other key beside them) never reaches the open document
  // #839 / #849 — read on the raw edges, before normalizing changes them; refused below, after the node checks
  const badEdge = badEdgeValue(obj.edges as unknown[])
  // #950 — read on the raw nodes too; refused below, after the node checks
  const badLabel = badNodeLabel(obj.nodes as unknown[])
  const graph = normalizeGraph({ nodes: (obj.nodes as LoopNode[]).map(toDocNode), edges: (obj.edges as LoopEdge[]).map(toDocEdge) })
  // #645 (reviewer's decision, 2026-12-02) — a node left with no `data` once it is normalized refuses the
  // document. Normalizing fills a flow kind's defaults from its `type`, so this is a node with `data` missing or
  // `null` and no `type` that fills it (none, an unknown one, or a parameter / register, whose reader does not
  // make data from nothing): the store and the engine read `data.kind` on every node, and such a node used to stop the
  // load part-way (a share link applied part of it). Any other `data` (an object with an unknown kind, an
  // array, a string) still opens as written: the canvas draws it and the Inspector says it cannot be read.
  if (!graph.nodes.every(hasNodeData)) {
    throw new GraphFileError('bad-node', 'A node in this file has no id, no position or no data.')
  }
  // #950 (reviewer's decision, 2026-12-15) — a node label that is not text (an object, a number, an array, a
  // boolean, `null`) refuses the document whole, naming the node by its id. Such a file used to open: an object
  // took the page off with a render error and a number or `null` was kept and saved as it was. No text is put in
  // its place (`String({})` is "[object Object]"), as with a Pool's numbers (#829). The stored record reads
  // through here too, so one that holds such a label goes to the recovery screen.
  if (badLabel !== null) {
    throw new GraphFileError('bad-label', `The node "${badLabel}" has a label that is not text.`, undefined, undefined, undefined, undefined, undefined, badLabel)
  }
  // #829 (reviewer's decision, 2026-12-09) — a Pool's starting amount that is
  // not a finite number (a number written as text, `null`, `1e999`), or a
  // capacity that is neither `null` nor a finite number, refuses the document
  // whole, naming the Pool and the field. Such a file used to open: the canvas
  // failed to draw the Pool and took the whole app off the page, the document
  // had already replaced the stored one, and every start after that failed the
  // same way. No value is put in its place: there is no right one for `1e999`,
  // and a `0` would run as if the author had written it. The stored record
  // reads through here too, so one that already holds such a value goes to the
  // recovery screen instead of an empty page.
  const badNumber = badPoolNumber(graph.nodes)
  if (badNumber) {
    throw new GraphFileError('bad-number', `The Pool "${badNumber.id}" has ${badNumber.field === 'initial' ? 'a starting amount' : 'a capacity'} that is not a finite number.`, undefined, undefined, undefined, badNumber)
  }
  // #839 / #849 (reviewer's decision, 2026-12-11) — a connection's delay that is
  // not a finite number, or a flow that is not text, refuses the document
  // whole, naming the connection and the field (`badEdgeValue` above). No value
  // is put in its place, the same as a Pool's numbers (#829).
  if (badEdge) {
    throw new GraphFileError('bad-edge-value', badEdge.field === 'delay' ? `The connection "${badEdge.id}" has a delay that is not a finite number.` : `The connection "${badEdge.id}" has a flow that is not text.`, undefined, undefined, undefined, undefined, badEdge)
  }
  // #645 (owner's decision, 2026-12-02) — a state connection in a mode this
  // version does not read (the retired `node`, or anything else) refuses the
  // document whole, naming the connection and the mode. It used to open inert,
  // with a Convert control; now nothing reads it as another mode and nothing
  // saves it over. A missing mode still reads as `trigger` (`normalizeEdge`).
  for (const e of graph.edges) {
    const mode = e.data?.kind === 'state' ? (e.data as { mode?: unknown }).mode : undefined
    if (e.data?.kind === 'state' && !(typeof mode === 'string' && (STATE_MODES as readonly string[]).includes(mode))) {
      throw new GraphFileError('bad-state-mode', `The connection "${e.id}" has the state mode "${String(mode)}", which is not supported.`, undefined, undefined, { id: e.id, mode: String(mode) })
    }
  }
  const time = hasUnits(modelVersion) ? readDocTime(obj.time) : undefined
  // §M5-2 — a bad table refuses the file whole, with the row named: dropping a
  // row would change what the table means. Never read from an earlier schema.
  const tables = readTimetables(hasTimetables(modelVersion) ? obj.timetables : undefined, hasTableMeaning(modelVersion))
  if (!tables.ok) {
    const { code, tableId, row } = tables.problem
    throw new GraphFileError('bad-timetable', `Timetable "${tableId ?? '?'}" was refused (${code}${row !== undefined ? `, row ${row}` : ''}).`, { id: tableId, row: row ?? null })
  }
  // §M6-1 — the same for a run rule: one that cannot mean anything refuses the file.
  // A plant that quietly ran at a default would look like a result. Never read from
  // an earlier schema.
  const ruled = hasRunRules(modelVersion) ? graph.nodes.map(canonicalRuleOn) : stripRunRules(graph.nodes)
  return {
    ...(hasUnits(modelVersion) ? { ...graph, nodes: ruled } : stripFieldUnits(ruled, graph.edges)),
    modelVersion,
    layoutVersion: Number.isInteger(obj.layoutVersion) && (obj.layoutVersion as number) >= 0 ? (obj.layoutVersion as number) : 0,
    frames: readSavedFrames(obj.frames), // §R5-1.1 — [] when absent / all-bad
    dataImports: readDataImports(obj.dataImports), // §R8-1.1 — [] when absent / all-bad
    dataImportsLeftOut: dataImportTablesLeftOut(obj.dataImports), // #823 — [] inside the limit
    dataImportRowsLeftOut: dataImportRowsLeftOut(obj.dataImports), // #853 — [] inside the limit
    kinds: hasKindsTable(modelVersion) ? readKindsAt(obj.kinds, modelVersion) : [], // §M3-1 — never from an earlier schema
    ...(time !== undefined ? { time } : {}),
    timetables: tables.tables,
    phases: readPhases(obj.phases), // docs/run-phases.md — [] when absent / all-bad
    hasRawDataImportSignal,
    ...(rrc ? { recommendedRunConfig: rrc } : {}),
    ...(runSettings ? { runSettings } : {}),
    ...(workspace ? { workspace } : {}),
    ...(project ? { project } : {}),
  }
}

/**
 * #874 (SEMANTICS-R.md §R1 "Run settings") — the run settings a file open
 * applies: the file's `runSettings` when it is a plain object (even `{}`), and
 * only then; otherwise its `recommendedRunConfig`, as before. The two are never
 * merged, and `recommendedRunConfig` is never read as `runSettings`.
 */
export function appliedRunSettings(parsed: {
  runSettings?: RecommendedRunConfig
  recommendedRunConfig?: RecommendedRunConfig
}): RecommendedRunConfig | undefined {
  return parsed.runSettings ?? parsed.recommendedRunConfig
}

/**
 * #874 — the `runSettings` a Project revision or a proposal writes, from the
 * session's values, by an explicit field list in a fixed order (`baseSeed`,
 * `runs`, `steps`, `tracked`, then `timelineSeries` when it is not automatic,
 * then `canvasLocked` only when locked), so the bytes are fixed for a given state.
 */
export function composeRunSettings(s: {
  baseSeed: number
  runs: number
  steps: number
  tracked: readonly string[]
  timelineSeries?: 'all' | readonly string[]
  canvasLocked?: boolean
}): RecommendedRunConfig {
  return {
    baseSeed: s.baseSeed,
    runs: s.runs,
    steps: s.steps,
    tracked: [...s.tracked],
    ...(s.timelineSeries === 'all' ? { timelineSeries: 'all' as const } : {}),
    ...(Array.isArray(s.timelineSeries) ? { timelineSeries: [...s.timelineSeries].sort() } : {}),
    ...(s.canvasLocked === true ? { canvasLocked: true } : {}),
  }
}

/** the outcome of one autosave write. `quota` = the browser refused the
 *  record for size (`QuotaExceededError` — the per-origin localStorage limit,
 *  which differs by browser); `unavailable` = storage is blocked or absent
 *  (private mode, a policy, no `localStorage` at all). */
export type SaveToStorageResult =
  | { ok: true }
  /** #818 — `changed` = another tab saved a record since this page last read or
   *  wrote it, and this page has changes of its own: nothing was written, the
   *  other tab's record is as it was; `removed` = the same, but the record is
   *  gone (deleted or reset in another tab) */
  | { ok: false; reason: 'quota' | 'unavailable' | 'held' | 'changed' | 'removed' }


/** The text of an autosave record, exactly as `saveToStorage` writes it: the
 *  document, the project header, and the Timeline series choice — `'all'` is a
 *  deliberate choice and is written; `'auto'` (and the legacy "nothing"
 *  spellings, undefined / []) write no field at all. #795 — also what the
 *  Import review measures, so the two can never disagree on the format. */
export function autosaveText(
  doc: SerializeDoc,
  opts: { project?: unknown; timelineSeries?: TimelineSeries | readonly string[] } = {},
): string {
  const { project, timelineSeries } = opts
  const rrc: RecommendedRunConfig | undefined =
    timelineSeries === 'all'
      ? { timelineSeries: 'all' }
      : Array.isArray(timelineSeries) && timelineSeries.length > 0
        ? { timelineSeries: [...timelineSeries] }
        : undefined
  return serialize(doc, { recommendedRunConfig: rrc, project })
}

/** Autosave record — the graph and, atomically in the same write, the
 *  lightweight `project` header (or nothing) and the current Timeline series
 *  selection (as a one-field `recommendedRunConfig` `{ timelineSeries }` for
 *  `'all'` or an explicit list, or NOTHING for `'auto'` — the automatic default
 *  is never written) so a plain reload restores it. One `localStorage.setItem`.
 *  The Monte-Carlo fields and `canvasLocked` are deliberately NOT persisted
 *  here — they apply on an explicit document / template load only.
 *
 *  Never throws; the RESULT says whether the record was written. A failure
 *  leaves whatever record was there before (the last good save) untouched —
 *  the caller (`graphStore`) reports it to `autosaveStore` so the UI can say
 *  so, instead of the old silent swallow (audit ①-4). */
export function saveToStorage(
  /** the whole current document (frames, data-import records, kinds, step
   *  length, timetables, phases), atomically in the same write */
  doc: SerializeDoc,
  opts: {
    /** the lightweight `project` header, or nothing */
    project?: unknown
    /** the current Timeline series selection */
    timelineSeries?: TimelineSeries | readonly string[]
  } = {},
): SaveToStorageResult {
  try {
    // The change check right before the write, personal session only: is the
    // browser's record still what this page last read or wrote?
    const personal = storageSession.mode() === 'personal'
    const text = autosaveText(doc, opts)
    if (personal) {
      const current = storagePort.getItem(STORAGE_KEY)
      const known = knownWorkText()
      // `conflicted()` — #819 review: once a save was refused over another tab's
      // record, the refusal does not end by itself when the record happens to be
      // back at the text this page knew (the other tab saved, then saved the old
      // text again). It ends by the person's confirmed choice, or with nothing
      // of this page's own left to save.
      if (current !== known || conflicted()) {
        // #420 review — another tab (perhaps a NEWER version) saved a record
        // this build cannot read: hold it and refuse, instead of overwriting
        // work this page never saw
        if (current !== null && classifyStoredText(current).kind === 'unreadable') {
          storageSession.holdWork()
          return { ok: false, reason: 'held' }
        }
        // #818 — another tab saved, deleted or reset the record since. Until
        // this, a record this build can read was overwritten (last writer wins),
        // and a click that only selected a node was enough to do it.
        // (Not known — no read or write since the door was opened — is not a
        // change: that first write goes through, as before.)
        if (known !== undefined) {
          // nothing of this page's own to save: the other tab's record stays as
          // it is, and there is nothing to say (unless the record was emptied
          // under a page that could not be told by the mark: #818 part C)
          if (text === (ownWorkText ?? known) && !(staleOnScreen && conflicted())) return { ok: true }
          // this page has changes of its own: they are not written over the
          // other tab's record, and the refusal is reported, for the person to
          // choose (`autosaveStore`, `AutosaveNotice`)
          conflict = true
          return { ok: false, reason: current === null ? 'removed' : 'changed' }
        }
      } else if (text === current) {
        // #818 — the record already holds exactly this text (a selection, a
        // measurement: `persist()` without a change of the document)
        ownWorkText = text
        return { ok: true }
      }
    }
    storagePort.setItem(STORAGE_KEY, text)
    if (personal) setKnownWorkText(text, text)
    return { ok: true }
  } catch (e) {
    // #420 — `held`: the record this write would replace could not be read,
    // and is kept until the person chooses; the refusal is reported, not hidden
    if (e instanceof StorageHeldError) return { ok: false, reason: 'held' }
    return { ok: false, reason: isQuotaError(e) ? 'quota' : 'unavailable' }
  }
}

export function loadFromStorage():
  | {
      nodes: LoopNode[]
      edges: LoopEdge[]
      modelVersion: ModelSemanticsVersion
      /** issue #344 — 0 for an autosave written before the grid */
      layoutVersion: number
      recommendedRunConfig?: RecommendedRunConfig
      frames: SavedFrame[]
      dataImports: ImportSourceTable[]
      kinds: ResourceKindDecl[]
      time?: DocTime
      timetables?: Timetable[]
      phases?: DocPhase[]
      project?: unknown
    }
  | null {
  const r = readStoredRecord()
  if (r.kind === 'ok') return r.doc
  // #420 — the defence behind the boot screen: stores that start over a record
  // they cannot read must never replace it, whatever path got them here
  if (r.kind === 'unreadable') storageSession.holdWork()
  return null
}


/** #420 — what is in the work record, told apart: nothing, a document, text this
 *  build cannot read (kept as it is, with the reason and whether a newer
 *  version wrote it), or a read the browser refused (storage blocked). */
export type StoredRecordRead =
  | { kind: 'none' }
  | { kind: 'ok'; doc: ReturnType<typeof deserialize> }
  // #898 — `did-not-open` is never a reader's answer: the boot module shows a record that reads as one, after this
  // tab's last start stopped on a render error before the app was drawn (`src/main.tsx`)
  | { kind: 'unreadable'; text: string; reason: GraphFileErrorCode | 'too-many-tables' | 'too-many-rows' | 'did-not-open'; newer: boolean; overLimit?: OverLimitRead }
  | { kind: 'read-failed' }

/** issue #823 — a record that reads, but holds more imported tables than a read
 *  keeps: how many it holds, the ones a read would leave out, and the Parameters
 *  that came from those. */
export type OverLimitRead = {
  total: number
  tables: LeftOutTable[]
  parameters: ParameterRef[]
  /** review of #823 — the foreign-key columns of the tables that STAY which
   *  refer to one of the tables left out, each with that table's name: one
   *  entry per column */
  references: OverLimitReference[]
  /** #853 — the tables a read keeps but cuts to `DI_ROWS_MAX` rows */
  rows: LeftOutRows[]
  /** #853 — the Parameters made from the rows a read leaves out */
  rowParameters: ParameterRef[]
}
/** a foreign-key column of a table that stays, and the table left out it refers to */
export type OverLimitReference = TableReferenceRef & { readonly target: LeftOutTable }

/** issue #823 — the same for a document just read (`null` inside the limit) */
export function overLimitOf(doc: Pick<ReturnType<typeof deserialize>, 'nodes' | 'dataImports' | 'dataImportsLeftOut' | 'dataImportRowsLeftOut'>): OverLimitRead | null {
  // #853 — the same for a table cut to `DI_ROWS_MAX` rows
  if (doc.dataImportsLeftOut.length === 0 && doc.dataImportRowsLeftOut.length === 0) return null
  const leftOut = new Map(doc.dataImportsLeftOut.map((t) => [t.sourceTableId, t]))
  const leftOutIds = new Set(leftOut.keys())
  return {
    total: doc.dataImports.length + doc.dataImportsLeftOut.length,
    tables: doc.dataImportsLeftOut,
    parameters: parametersFromTables(doc.nodes, leftOutIds),
    references: referencesToTables(doc.dataImports, leftOutIds).map((r) => ({ ...r, target: leftOut.get(r.refTableId)! })),
    rows: doc.dataImportRowsLeftOut,
    rowParameters: parametersFromRows(doc.nodes, new Map(doc.dataImportRowsLeftOut.map((t) => [t.sourceTableId, new Set(t.keys)]))),
  }
}

/** issue #823 — the same for a file's or a link's text, before it is opened.
 *  `null` also for a text that does not read: the open that follows says why. */
export function overLimitOfText(text: string): OverLimitRead | null {
  try {
    return overLimitOf(deserialize(text))
  } catch {
    return null
  }
}

/** issue #823 — the one over-limit record text the person chose, on the recovery
 *  screen and after its confirmation, to open without the tables past the limit.
 *  Kept in memory only: after a reload the record is asked about again for as
 *  long as it still holds them. */
let acceptedOverLimitText: string | null = null

/** issue #823 — open THIS record text without the tables past the limit. The
 *  record itself is not written here; #891 — the app writes it once it has
 *  started from it (`saveAcceptedOverLimitRecord` in `graphStore`), through the
 *  save every edit takes. */
export function acceptOverLimitRecord(text: string): void {
  acceptedOverLimitText = text
}

/** #891 — is the record this page last read exactly the over-limit text the
 *  person accepted on the recovery screen? So right after the app starts from
 *  it; not when another tab wrote another record before the app read it. */
export function openedAcceptedOverLimitRecord(): boolean {
  return acceptedOverLimitText !== null && knownWorkText() === acceptedOverLimitText
}

/** #420 — classify a work-record text (store-free; also used on the browser's
 *  record from a temporary session, before switching back to personal) */
export function classifyStoredText(text: string | null): Exclude<StoredRecordRead, { kind: 'read-failed' }> {
  // only an ABSENT key is "no record": a key holding an empty string is a record
  // this build cannot read, and is protected like any other (#420 review)
  if (text === null) return { kind: 'none' }
  try {
    const doc = deserialize(text)
    // #823 — a record with more imported tables than a read keeps is not opened
    // as if it were whole: it is held like a record that cannot be read, until
    // the person chooses. Opened as it was, the first save removed the tables
    // past the limit from the browser without a word. #853 — the same for a
    // table with more rows than a read keeps.
    const overLimit = text === acceptedOverLimitText ? null : overLimitOf(doc)
    if (overLimit) return { kind: 'unreadable', text, reason: overLimit.tables.length > 0 ? 'too-many-tables' : 'too-many-rows', newer: false, overLimit }
    return { kind: 'ok', doc }
  } catch (e) {
    const reason: GraphFileErrorCode = e instanceof GraphFileError ? e.code : 'unexpected'
    let newer = false
    try {
      const schema = (JSON.parse(text) as { schema?: unknown }).schema
      const m = typeof schema === 'string' ? /^loop-studio\/graph\/(\d+)$/.exec(schema) : null
      // #629 — above the highest version the table reads. A hand-written copy of
      // that number had stayed at 4 through /graph/5 and /6, so an unreadable
      // /5 or /6 record was called newer.
      newer = m != null && Number(m[1]) > HIGHEST_READABLE_MODEL_VERSION
    } catch {
      newer = false
    }
    return { kind: 'unreadable', text, reason, newer }
  }
}

/** #420 review — the browser work record as this page last read or wrote it
 *  (personal session only); `undefined` before the first read. `saveToStorage`
 *  compares the record with it right before writing. */
let lastKnownWorkText: string | null | undefined
/** #818 — the text this page would write for its document as it was when it
 *  last read or wrote the record: the page has changes of its own exactly when
 *  the text it would write now differs. Usually the record's own text; apart
 *  from it only when the reader normalised an older record at start-up
 *  (`noteOwnWorkText`). `undefined` = not established: the record's text counts. */
let ownWorkText: string | undefined
/** #818 — the opening of the port's door (`storageSession.opening`) the two
 *  values above were established in. They say nothing about a later opening (a
 *  session switched to temporary and back; each unit test opens the door anew). */
let baselineOpening = -1
/** #819 review — a save of this page's own changes was refused over a record
 *  another tab saved or removed (or the person's confirmed replacement found the
 *  record changed once more). While set, no save of this page's own changes is
 *  written, WHATEVER the record holds now — also when it is back at the text
 *  this page last knew. Ends only where this page establishes the record anew:
 *  the confirmed replacement that finds the record as the person saw it
 *  (`acceptStoredWorkText`), this page's own deletion or switch
 *  (`noteStoredWorkText`), a new read. Belongs to the same opening as the rest. */
let conflict = false
/** #818 part C — the record was emptied in another tab while this page shows
 *  what it read before (`markStoredWorkEmptiedElsewhere`). While set, a save
 *  is refused also when the page has nothing of its own in it, so that the
 *  notice stays. Ends where the conflict ends. */
let staleOnScreen = false

/** the record as this page last read or wrote it in THIS opening of the door;
 *  `undefined` = not known */
function knownWorkText(): string | null | undefined {
  return baselineOpening === storageSession.opening() ? lastKnownWorkText : undefined
}
function conflicted(): boolean {
  return conflict && baselineOpening === storageSession.opening()
}
function setKnownWorkText(text: string | null, own: string | undefined): void {
  lastKnownWorkText = text
  ownWorkText = own
  baselineOpening = storageSession.opening()
  conflict = false
  staleOnScreen = false
}

/** #879 — would a save of `doc` now carry something of this page's own? The rule `saveToStorage`
 *  goes by: the text it would write differs from the text this page last read or wrote (or, not
 *  established in this opening, from the record's text). Reads only; writes nothing. A document that
 *  cannot be written out, or a record that cannot be read, counts as a change: asking is the safe
 *  side. */
export function wouldSaveOwnChange(doc: SerializeDoc, opts: { project?: unknown; timelineSeries?: TimelineSeries | readonly string[] } = {}): boolean {
  try {
    const text = autosaveText(doc, opts)
    const own = baselineOpening === storageSession.opening() ? (ownWorkText ?? lastKnownWorkText) : undefined
    if (own !== undefined) return text !== own
    return text !== storagePort.getItem(STORAGE_KEY)
  } catch {
    return true
  }
}

/** #818 — start-up, personal session, every store in place: the text the
 *  document just read from the record is written as. Called once by the app
 *  (`markAutosaveBaseline` in `graphStore`). */
export function noteOwnWorkText(text: string): void {
  if (storageSession.mode() === 'personal' && knownWorkText() !== undefined) ownWorkText = text
}

/** #818 — this page itself just established what the browser's work record is,
 *  outside `readStoredRecord` and `saveToStorage`: it removed the record
 *  ("Delete work data": `null`), or it read it for the confirmed switch from a
 *  temporary session to this browser. The save that follows is this page's own
 *  next write over THAT record, not a change made by another tab. */
export function noteStoredWorkText(text: string | null): void {
  if (storageSession.mode() !== 'personal') return
  setKnownWorkText(text, undefined)
}

/** #818 part C — a personal session with no session mark (the browser had no
 *  room for one) cannot tell another tab's "Delete work data" from the mark. It
 *  asks here instead: does the browser's work record now hold exactly `emptied`
 *  (the record a deletion leaves), while this page last read or wrote something
 *  else? That is a deletion, or another tab's New: the two cannot be told
 *  apart, so nothing of this page is dropped. The page goes into conflict as
 *  after a refused save, and stays refused also with nothing of its own to
 *  save (`staleOnScreen`): the diagram it shows is no longer the stored one,
 *  and the person is told until they choose. `true` when that is so. A read;
 *  never throws (`false`). */
export function markStoredWorkEmptiedElsewhere(emptied: string): boolean {
  try {
    if (storageSession.mode() !== 'personal') return false
    const known = knownWorkText()
    if (known === undefined || known === emptied) return false
    if (storagePort.getItem(STORAGE_KEY) !== emptied) return false
    conflict = true
    staleOnScreen = true
    return true
  } catch {
    return false
  }
}

/** #818 — the browser's work record right now, for the person's choice after a
 *  refused save: what "Download the saved diagram" downloads, and what the
 *  confirmed replacement is checked against. A READ: nothing is written, and no
 *  save is tried to find out. The record can be offered for replacement only
 *  when it is there and this build can read it; otherwise the answer is the
 *  refusal a save would meet now:
 *  - `removed`: no record;
 *  - `held`: a record this build cannot read (a newer version wrote it, or it
 *    is damaged). It is held as at any save (#420), and never offered: once its
 *    text were the known text, the next save would pass the unreadable check
 *    and write over it (#819 review);
 *  - `unavailable`: the browser refused the read.
 *  Never throws. */
export function inspectStoredWork():
  | { ok: true; text: string }
  | { ok: false; reason: 'removed' | 'held' | 'unavailable' } {
  try {
    if (storageSession.mode() !== 'personal') return { ok: false, reason: 'unavailable' }
    const current = storagePort.getItem(STORAGE_KEY)
    if (current === null) return { ok: false, reason: 'removed' }
    if (classifyStoredText(current).kind === 'unreadable') {
      storageSession.holdWork()
      return { ok: false, reason: 'held' }
    }
    return { ok: true, text: current }
  } catch (e) {
    return { ok: false, reason: e instanceof StorageHeldError ? 'held' : 'unavailable' }
  }
}

/** #818 — the person confirmed that THIS page's diagram replaces the record
 *  another tab saved, having seen `expected`. Read again first
 *  (`inspectStoredWork`): only when the record is still exactly `expected` is it
 *  accepted (`ok`), and the save that follows may replace it. Otherwise nothing
 *  is accepted, the answer is the refusal as it stands now (`changed`: another
 *  readable record), and this page stays in conflict: no later save of its own
 *  changes is written until the person has been shown the record as it is then
 *  and confirmed again, also when the record has meanwhile gone back to the text
 *  this page last knew (#819 review). Never writes, never throws. */
export function acceptStoredWorkText(
  expected: string,
): { ok: true } | { ok: false; reason: 'changed' | 'removed' | 'held' | 'unavailable' } {
  const now = inspectStoredWork()
  if (now.ok && now.text === expected) {
    setKnownWorkText(expected, knownWorkText() === undefined ? undefined : ownWorkText)
    return { ok: true }
  }
  // a baseline of this opening is what the conflict is kept against; without one
  // (a temporary session, a door just opened) there is nothing to keep
  if (knownWorkText() !== undefined) conflict = true
  return now.ok ? { ok: false, reason: 'changed' } : now
}

/** #420 — read the work record through the port and classify it. Never throws. */
export function readStoredRecord(): StoredRecordRead {
  let text: string | null
  try {
    text = storagePort.getItem(STORAGE_KEY)
  } catch {
    return { kind: 'read-failed' }
  }
  // #818 — `own` undefined: until `noteOwnWorkText`, the record's own text counts
  if (storageSession.mode() === 'personal') setKnownWorkText(text, undefined)
  return classifyStoredText(text)
}
