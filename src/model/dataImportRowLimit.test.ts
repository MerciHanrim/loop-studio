import { describe, expect, it } from 'vitest'
import { validateRefreshSnapshot } from './dataImportRefreshValidate'
import { buildRefreshCommit, diffRefresh, refreshOverRowLimit, refreshRowCount, type RefreshResolution } from './dataImportRefresh'
import { canonicalContent, digestOfCanonical, planRevisionExport } from './revision'
import {
  DI_ROWS_MAX,
  DI_TABLES_MAX,
  classifyStoredText,
  dataImportRowsLeftOut,
  deserialize,
  overLimitOf,
  overLimitOfText,
  serialize,
  type ImportSourceTable,
} from './serialize'
import type { LoopNode } from './types'
import { overLimitPrompt } from '../ui/overLimitPrompt'

// #853 — a refresh carried every missing row left undecided over from the stored
// table, on top of the incoming rows, and nothing counted the sum: a table could
// be stored with more than `DI_ROWS_MAX` rows. A read keeps the first
// `DI_ROWS_MAX` rows of a table, in file order; the rows a refresh adds come
// last, so the next load dropped them without a word. These tests run at the
// real limit.

const MV = 7 as const

/** a Key + Label table of `n` rows, keys `k0`…, and optionally rows after them */
function keyLabelTable(n: number, extra: string[] = []): ImportSourceTable {
  return {
    sourceTableId: 'srctable_big',
    label: 'Big',
    columns: [
      { sourceColumnId: 'col_key', role: 'key', header: 'key' },
      { sourceColumnId: 'col_name', role: 'label', header: 'name' },
    ],
    rows: [...Array.from({ length: n }, (_, i) => `k${i}`), ...extra].map((sourceKey) => ({ sourceKey, number: {}, label: { col_name: `Row ${sourceKey}` }, foreignKey: {} })),
  }
}

/** a table whose one row refers to `k0` of the big table */
function referringTable(): ImportSourceTable {
  return {
    sourceTableId: 'srctable_ref',
    label: 'Refers',
    columns: [
      { sourceColumnId: 'col_rkey', role: 'key', header: 'ref_key' },
      { sourceColumnId: 'col_fk', role: 'foreignKey', header: 'key', refTableId: 'srctable_big' },
    ],
    rows: [{ sourceKey: 'r0', number: {}, label: {}, foreignKey: { col_fk: 'k0' } }],
  }
}

/** the plan of a refresh of the big table whose new data is the one row `kNEW` */
function planOneNewRow(tables: ImportSourceTable[]) {
  const v = validateRefreshSnapshot(tables, 'srctable_big', [['key', 'name'], ['kNEW', 'New row']], 1, 0, [])
  if (!v.ok) throw new Error(`fixture snapshot failed to validate: ${JSON.stringify(v.errors)}`)
  const d = diffRefresh(tables, 'srctable_big', [], v.snapshot)
  if (!d.ok) throw new Error('fixture diff failed')
  return d.plan
}

const resolution = (over: Partial<RefreshResolution> = {}): RefreshResolution => ({
  confirmedAdds: new Set(),
  missingRowChoices: new Map(),
  cellChoices: new Map(),
  locallyDeletedChoices: new Map(),
  fkRepointChoices: new Map(),
  ...over,
})

const commit = (tables: ImportSourceTable[], r: RefreshResolution) =>
  buildRefreshCommit(tables, planOneNewRow(tables), r, { nodes: [], edges: [] }, MV, { x: 0, y: 0 }, [])

describe('#853 — a refresh never stores more rows than a table holds', () => {
  it('a refresh that leaves exactly the limit is committed, the added row included', () => {
    // DI_ROWS_MAX - 1 stored rows, all missing from the new data and left undecided, + the one new row ticked
    const tables = [keyLabelTable(DI_ROWS_MAX - 1)]
    const r = commit(tables, resolution({ confirmedAdds: new Set(['kNEW']) }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const rows = r.updatedTables[0]!.rows
    expect(rows).toHaveLength(DI_ROWS_MAX)
    expect(rows[rows.length - 1]!.sourceKey).toBe('kNEW')
  })

  it('one row over is refused, with the count and what can bring it down; nothing is built', () => {
    const tables = [keyLabelTable(DI_ROWS_MAX)]
    const r = commit(tables, resolution({ confirmedAdds: new Set(['kNEW']) }))
    expect(r).toEqual({ ok: false, reason: 'row-limit', detail: { count: DI_ROWS_MAX + 1, confirmedAdds: 1, removableMissing: DI_ROWS_MAX, referencedMissing: 0 } })
  })

  it('unticking the added row, or Unlink / Delete on one missing row, brings it back to the limit', () => {
    const tables = [keyLabelTable(DI_ROWS_MAX)]
    expect(commit(tables, resolution()).ok).toBe(true)
    expect(commit(tables, resolution({ confirmedAdds: new Set(['kNEW']), missingRowChoices: new Map([['k5', 'unlink']]) })).ok).toBe(true)
    expect(commit(tables, resolution({ confirmedAdds: new Set(['kNEW']), missingRowChoices: new Map([['k5', 'delete']]) })).ok).toBe(true)
  })

  it('a missing row another table refers to is counted as staying, and never counted as one Unlink or Delete can take out', () => {
    const tables = [keyLabelTable(DI_ROWS_MAX), referringTable()]
    const plan = planOneNewRow(tables)
    const count = refreshRowCount(plan, resolution({ confirmedAdds: new Set(['kNEW']) }))
    expect(count).toEqual({ count: DI_ROWS_MAX + 1, confirmedAdds: 1, removableMissing: DI_ROWS_MAX - 1, referencedMissing: 1 })
    expect(refreshOverRowLimit(count)).toBe(true)
    const r = buildRefreshCommit(tables, plan, resolution({ confirmedAdds: new Set(['kNEW']) }), { nodes: [], edges: [] }, MV, { x: 0, y: 0 }, [])
    expect(r).toMatchObject({ ok: false, reason: 'row-limit' })
  })

  it('the review count and the commit agree at the boundary', () => {
    const tables = [keyLabelTable(DI_ROWS_MAX)]
    const plan = planOneNewRow(tables)
    for (const confirmed of [new Set<string>(), new Set(['kNEW'])]) {
      const res = resolution({ confirmedAdds: confirmed })
      const over = refreshOverRowLimit(refreshRowCount(plan, res))
      const built = buildRefreshCommit(tables, plan, res, { nodes: [], edges: [] }, MV, { x: 0, y: 0 }, [])
      expect(built.ok).toBe(!over)
    }
  })
})

/** a Parameter bound to a row of the big table */
const parameterOf = (id: string, sourceKey: string): LoopNode =>
  ({
    id,
    type: 'parameter',
    position: { x: 0, y: 0 },
    data: { kind: 'parameter', label: `P ${sourceKey}`, value: 1, sourceTableId: 'srctable_big', sourceKey, sourceColumnId: 'col_n', labelAutoComposed: true },
  }) as unknown as LoopNode

const docText = (dataImports: unknown[], nodes: LoopNode[] = []) => {
  const text = serialize({ nodes: [], edges: [], modelVersion: MV })
  return JSON.stringify({ ...JSON.parse(text), nodes, dataImports })
}

describe('#853 — a document over the row limit says so before it opens', () => {
  it('names each table a read cuts, with its count, the count left out and their keys', () => {
    const rows = dataImportRowsLeftOut([keyLabelTable(DI_ROWS_MAX, ['x1', 'x2', 'x3'])])
    expect(rows).toEqual([{ sourceTableId: 'srctable_big', label: 'Big', total: DI_ROWS_MAX + 3, leftOut: 3, keys: ['x1', 'x2', 'x3'] }])
  })

  it('says nothing for a table at exactly the limit', () => {
    expect(dataImportRowsLeftOut([keyLabelTable(DI_ROWS_MAX)])).toEqual([])
  })

  it('counts only rows a read would take: a duplicate key and a row without a valid key past the limit are not rows left out', () => {
    const t = keyLabelTable(DI_ROWS_MAX, ['x1']) as unknown as { rows: unknown[] }
    t.rows.push({ sourceKey: 'k0', number: {}, label: {}, foreignKey: {} }, { sourceKey: '', number: {}, label: {}, foreignKey: {} }, null)
    expect(dataImportRowsLeftOut([t])).toMatchObject([{ total: DI_ROWS_MAX + 1, leftOut: 1, keys: ['x1'] }])
  })

  it('does not look at a table past the table limit, which is named whole', () => {
    const small = Array.from({ length: DI_TABLES_MAX }, (_, i) => ({ ...keyLabelTable(1), sourceTableId: `small${i}` }))
    expect(dataImportRowsLeftOut([...small, keyLabelTable(DI_ROWS_MAX + 1)])).toEqual([])
  })

  it('the over-limit read lists the rows and the Parameters made from them, and only those', () => {
    const text = docText([keyLabelTable(DI_ROWS_MAX, ['x1'])], [parameterOf('p_kept', 'k7'), parameterOf('p_cut', 'x1')])
    const over = overLimitOfText(text)
    expect(over).not.toBeNull()
    expect(over!.tables).toEqual([])
    expect(over!.rows).toMatchObject([{ sourceTableId: 'srctable_big', total: DI_ROWS_MAX + 1, leftOut: 1 }])
    expect(over!.rowParameters).toEqual([{ id: 'p_cut', label: 'P x1' }])
    // the read itself still keeps the first DI_ROWS_MAX rows, in file order
    expect(deserialize(text).dataImports[0]!.rows).toHaveLength(DI_ROWS_MAX)
  })

  it('a stored record over the row limit is held for the recovery screen, as one over the table limit is', () => {
    const text = docText([keyLabelTable(DI_ROWS_MAX, ['x1'])])
    const read = classifyStoredText(text)
    expect(read).toMatchObject({ kind: 'unreadable', reason: 'too-many-rows', newer: false })
    expect(read.kind === 'unreadable' && read.overLimit?.rows).toHaveLength(1)
    expect(classifyStoredText(docText([keyLabelTable(DI_ROWS_MAX)])).kind).toBe('ok')
  })

  it('a document inside both limits has no over-limit read', () => {
    expect(overLimitOf(deserialize(docText([keyLabelTable(DI_ROWS_MAX)])))).toBeNull()
  })
})

// review of #890 — over both limits (a table past the 64th, and a table that stays
// with more than DI_ROWS_MAX rows), the lists named the tables and the rows, but
// the question and the confirmation said only that the tables were left out:
// confirmed, the rows went too. Now the words before the choice say both.
describe('#853, review of #890 — over both limits, the question says the tables and the rows are left out', () => {
  const small = Array.from({ length: DI_TABLES_MAX }, (_, i) => ({ ...keyLabelTable(1), sourceTableId: `small${i}`, label: `Small ${i}` }))
  // the big table first, so it is one of the 64 that open; the 64th small table is the 65th table
  const both = () => docText([keyLabelTable(DI_ROWS_MAX, ['x1']), ...small])

  it('the over-limit read holds both lists', () => {
    const over = overLimitOfText(both())!
    expect(over.tables.map((table) => table.sourceTableId)).toEqual([`small${DI_TABLES_MAX - 1}`])
    expect(over.rows).toMatchObject([{ sourceTableId: 'srctable_big', leftOut: 1 }])
  })

  it.each(['file', 'link'] as const)('the %s question names both before the choice, with both limits', (source) => {
    const head = overLimitPrompt(overLimitOfText(both())!, source).split('\n')[0]!
    expect(head).toContain(`holds ${DI_TABLES_MAX + 1} imported tables, and this version opens at most ${DI_TABLES_MAX} in one diagram.`)
    expect(head).toContain(`Some of the tables that would open also hold more rows than this version reads: at most ${DI_ROWS_MAX} rows in one table.`)
    expect(head).toMatch(/Open it without the tables and the rows listed below\?$/)
  })

  it('over one limit only, the question stays the one for that limit', () => {
    const tablesOnly = overLimitPrompt(overLimitOfText(docText([keyLabelTable(DI_ROWS_MAX), ...small]))!, 'file').split('\n')[0]!
    expect(tablesOnly).toMatch(/Open it without the tables listed below\?$/)
    const rowsOnly = overLimitPrompt(overLimitOfText(docText([keyLabelTable(DI_ROWS_MAX, ['x1'])]))!, 'file').split('\n')[0]!
    expect(rowsOnly).toMatch(/Open it without the rows past the limit\?$/)
  })
})

describe('#853 R2-4 — a revision file at the limit reads back with every row, and its digest is the digest of what is read', () => {
  it('a refresh to exactly the limit, exported and read again: the same rows, and the file digest equals the read digest', () => {
    const tables = [keyLabelTable(DI_ROWS_MAX - 1)]
    const r = commit(tables, resolution({ confirmedAdds: new Set(['kNEW']) }))
    if (!r.ok) throw new Error('the refresh was refused')
    const doc = { nodes: [] as LoopNode[], edges: [], dataImports: r.updatedTables }
    const exported = planRevisionExport({
      doc,
      modelVersion: MV,
      project: { projectId: 'proj_1', revisionId: 'rev_1', parentId: null, lineage: [] },
      dirty: false,
      meta: { tool: 'test', createdAt: '2026-12-11T00:00:00.000Z' },
      now: '2026-12-11T00:00:00.000Z',
      mint: () => 'rev_2',
    } as never)
    if (!exported.ok) throw new Error('the revision export was refused')
    const file = JSON.parse(exported.text) as { dataImports: { rows: { sourceKey: string }[] }[]; project: { contentDigest: string } }
    const read = deserialize(exported.text)
    expect(file.dataImports[0]!.rows).toHaveLength(DI_ROWS_MAX)
    expect(read.dataImports[0]!.rows.map((row) => row.sourceKey)).toEqual(file.dataImports[0]!.rows.map((row) => row.sourceKey))
    expect(read.dataImportRowsLeftOut).toEqual([])
    expect(overLimitOfText(exported.text)).toBeNull()
    const readDigest = digestOfCanonical(canonicalContent({ nodes: read.nodes, edges: read.edges, dataImports: read.dataImports }, { modelVersion: MV }))
    expect(file.project.contentDigest).toBe(readDigest)
  })
})
