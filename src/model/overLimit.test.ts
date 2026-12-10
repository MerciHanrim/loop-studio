import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { overLimitDoc, overLimitDocText, parameterId, parameterName, referenceColumnId, tableId, tableName } from '../../test/over-limit.fixture'
import { storageSession } from '../storage/storagePort'
import { parametersFromTables, parametersWithoutTable, referencesWithoutTable } from './dataImportOrphans'
import {
  DI_LABEL_MAX,
  DI_TABLES_MAX,
  STORAGE_KEY,
  acceptOverLimitRecord,
  classifyStoredText,
  dataImportTablesLeftOut,
  deserialize,
  inspectStoredWork,
  loadFromStorage,
  overLimitOf,
  overLimitOfText,
  readStoredRecord,
  saveToStorage,
  serialize,
} from './serialize'

// issue #823 — a document with more imported tables than a document keeps (64).
// A read used to stop at the limit without a word: the document opened with the
// first 64 as if it were whole, and the next save removed the rest from the
// browser. These tests pin what a read now SAYS about such a document, that a
// saved one is held until the person chooses, and that the Parameters made from
// the tables left out keep their fields.

/** no record text is accepted: the module remembers one, across tests */
const acceptNone = () => acceptOverLimitRecord('\u0000no record')

afterEach(() => acceptNone())

describe('the tables a read leaves out for the limit alone (#823)', () => {
  it('none inside the limit, and none for a value that is not a list', () => {
    expect(dataImportTablesLeftOut(overLimitDoc(DI_TABLES_MAX).dataImports)).toEqual([])
    expect(dataImportTablesLeftOut(undefined)).toEqual([])
    expect(dataImportTablesLeftOut({})).toEqual([])
  })

  it('past the limit: each one, in file order, by id and name', () => {
    expect(dataImportTablesLeftOut(overLimitDoc(65).dataImports)).toEqual([{ sourceTableId: tableId(65), label: tableName(65) }])
    expect(dataImportTablesLeftOut(overLimitDoc(67).dataImports).map((t) => t.label)).toEqual([tableName(65), tableName(66), tableName(67)])
  })

  it('an entry a read drops on its own is not counted: 64 good tables among bad entries leave nothing out', () => {
    const good = overLimitDoc(DI_TABLES_MAX).dataImports
    const raw = [null, 'text', { sourceTableId: '' }, ...good, { ...good[0], label: 'a second table of the first id' }, { label: 'no id' }]
    expect(dataImportTablesLeftOut(raw)).toEqual([])
    // and the same list with one more good table leaves that one out, as the read does
    const more = [...raw, { sourceTableId: 'srctable_more', label: 'More', columns: [], rows: [] }]
    expect(dataImportTablesLeftOut(more)).toEqual([{ sourceTableId: 'srctable_more', label: 'More' }])
    expect(deserialize(JSON.stringify({ ...overLimitDoc(0), dataImports: more })).dataImports.map((t) => t.sourceTableId)).toEqual(good.map((t) => t.sourceTableId))
  })

  it('a name is held as a read holds it: cut at the label length, a missing one empty', () => {
    const raw = [...overLimitDoc(DI_TABLES_MAX).dataImports, { sourceTableId: 'long', label: 'x'.repeat(DI_LABEL_MAX + 9) }, { sourceTableId: 'bare' }]
    expect(dataImportTablesLeftOut(raw)).toEqual([
      { sourceTableId: 'long', label: 'x'.repeat(DI_LABEL_MAX) },
      { sourceTableId: 'bare', label: '' },
    ])
  })
})

describe('what a read says about a document past the limit (#823)', () => {
  it('the first 64 tables are read, and the rest are named, not dropped in silence', () => {
    const doc = deserialize(overLimitDocText(66))
    expect(doc.dataImports).toHaveLength(DI_TABLES_MAX)
    expect(doc.dataImports.at(-1)!.label).toBe(tableName(64))
    expect(doc.dataImportsLeftOut).toEqual([
      { sourceTableId: tableId(65), label: tableName(65) },
      { sourceTableId: tableId(66), label: tableName(66) },
    ])
  })

  it('a document inside the limit names nothing', () => {
    expect(deserialize(overLimitDocText(DI_TABLES_MAX)).dataImportsLeftOut).toEqual([])
    expect(overLimitOf(deserialize(overLimitDocText(DI_TABLES_MAX)))).toBeNull()
    expect(overLimitOfText(overLimitDocText(3))).toBeNull()
  })

  it('the count, the tables left out, and the Parameters made from THOSE tables only', () => {
    const over = overLimitOfText(overLimitDocText(66, [1, 64, 65, 66]))
    expect(over).toEqual({
      total: 66,
      tables: [
        { sourceTableId: tableId(65), label: tableName(65) },
        { sourceTableId: tableId(66), label: tableName(66) },
      ],
      parameters: [
        { id: parameterId(65), label: parameterName(65) },
        { id: parameterId(66), label: parameterName(66) },
      ],
      references: [],
      // #853 — no table holds more rows than a read keeps
      rows: [],
      rowParameters: [],
    })
  })

  it('tables left out that made no Parameter: the list of Parameters is empty', () => {
    expect(overLimitOfText(overLimitDocText(65, [1]))!.parameters).toEqual([])
  })

  it('a text that does not read is not an over-limit document: the open that follows says why', () => {
    expect(overLimitOfText('{not json')).toBeNull()
    expect(overLimitOfText('')).toBeNull()
  })

  it('the Parameter of a table left out keeps its value and its four fields', () => {
    const doc = deserialize(overLimitDocText(65))
    const p = doc.nodes.find((n) => n.id === parameterId(65))!
    expect(p.data).toMatchObject({ kind: 'parameter', label: parameterName(65), value: 65, sourceTableId: tableId(65), sourceKey: 'a', sourceColumnId: 'srccol_n', labelAutoComposed: true })
  })
})

describe('the Parameters whose table is not in the document (#823)', () => {
  it('names the ones made from a table that is not held, in node order, and no other', () => {
    const doc = deserialize(overLimitDocText(66, [66, 1, 65, 64]))
    expect(parametersWithoutTable(doc.nodes, doc.dataImports)).toEqual([
      { id: parameterId(66), label: parameterName(66) },
      { id: parameterId(65), label: parameterName(65) },
    ])
  })

  it('a document that holds every table names none; a Parameter from no table is never one', () => {
    const doc = deserialize(overLimitDocText(DI_TABLES_MAX))
    expect(parametersWithoutTable(doc.nodes, doc.dataImports)).toEqual([])
    expect(parametersWithoutTable(doc.nodes, [])).toEqual([
      { id: parameterId(1), label: parameterName(1) },
      { id: parameterId(64), label: parameterName(64) },
    ])
  })

  it('a table imported later under the same name has another id: it is not taken for the missing one', () => {
    const doc = deserialize(overLimitDocText(65))
    const later = [...doc.dataImports.slice(0, 63), { sourceTableId: 'srctable_new', label: tableName(65) }]
    expect(parametersWithoutTable(doc.nodes, later).map((p) => p.id)).toEqual([parameterId(64), parameterId(65)])
    expect(parametersFromTables(doc.nodes, new Set(['srctable_new']))).toEqual([])
  })
})

// Review of #823 — a table that STAYS can refer to one that is left out: a
// foreign-key column holds the id of its target table. The table is read as it
// is, so the read names each such column for the screens to show.
describe('the columns of tables that stay which refer to a table left out (#823, review)', () => {
  // T64 refers to T65 twice and to T66 once; T02 refers to T01 (both stay);
  // T66 refers to T65 (both left out)
  const REFS = [
    { from: 64, header: 'customer', to: 65, value: 'a' },
    { from: 64, header: 'payer', to: 65 },
    { from: 2, header: 'parent', to: 1, value: 'a' },
    { from: 3, header: 'region', to: 66, value: 'a' },
    { from: 66, header: 'inner', to: 65, value: 'a' },
  ]

  it('each such column is named on its own: its table, its header and the table left out, in table order then column order', () => {
    const over = overLimitOfText(overLimitDocText(66, [], REFS))!
    expect(over.references).toEqual([
      { sourceTableId: tableId(3), table: tableName(3), sourceColumnId: referenceColumnId('region'), column: 'region', refTableId: tableId(66), target: { sourceTableId: tableId(66), label: tableName(66) } },
      { sourceTableId: tableId(64), table: tableName(64), sourceColumnId: referenceColumnId('customer'), column: 'customer', refTableId: tableId(65), target: { sourceTableId: tableId(65), label: tableName(65) } },
      { sourceTableId: tableId(64), table: tableName(64), sourceColumnId: referenceColumnId('payer'), column: 'payer', refTableId: tableId(65), target: { sourceTableId: tableId(65), label: tableName(65) } },
    ])
  })

  it('a column with no value in any row is still named: the column is what refers to the table', () => {
    const over = overLimitOfText(overLimitDocText(65, [], [{ from: 1, header: 'owner', to: 65 }]))!
    expect(over.references.map((r) => [r.table, r.column, r.target.label])).toEqual([[tableName(1), 'owner', tableName(65)]])
  })

  it('no such column: the list is empty, also when a table that stays refers to another that stays', () => {
    expect(overLimitOfText(overLimitDocText(65))!.references).toEqual([])
    expect(overLimitOfText(overLimitDocText(65, [], [{ from: 2, header: 'parent', to: 1, value: 'a' }]))!.references).toEqual([])
  })

  it('the read changes nothing: the column keeps its target id and the row its reference', () => {
    const doc = deserialize(overLimitDocText(66, [], REFS))
    const t64 = doc.dataImports.find((t) => t.sourceTableId === tableId(64))!
    expect(t64.columns.filter((c) => c.role === 'foreignKey')).toEqual([
      { sourceColumnId: referenceColumnId('customer'), role: 'foreignKey', header: 'customer', refTableId: tableId(65) },
      { sourceColumnId: referenceColumnId('payer'), role: 'foreignKey', header: 'payer', refTableId: tableId(65) },
    ])
    expect(t64.rows[0].foreignKey).toEqual({ [referenceColumnId('customer')]: 'a' })
  })

  it('after the open, the document alone still names them: the columns whose table it does not hold', () => {
    const doc = deserialize(overLimitDocText(66, [], REFS))
    expect(referencesWithoutTable(doc.dataImports).map((r) => [r.table, r.column, r.refTableId])).toEqual([
      [tableName(3), 'region', tableId(66)],
      [tableName(64), 'customer', tableId(65)],
      [tableName(64), 'payer', tableId(65)],
    ])
    // and a document that holds every table it refers to names none
    expect(referencesWithoutTable(deserialize(overLimitDocText(DI_TABLES_MAX, [], [{ from: 2, header: 'parent', to: 1, value: 'a' }])).dataImports)).toEqual([])
  })

  it('a text written again from the opened document names the same columns: nothing was taken out on the way', () => {
    const doc = deserialize(overLimitDocText(66, [], REFS))
    const again = deserialize(serialize(doc))
    expect(referencesWithoutTable(again.dataImports)).toEqual(referencesWithoutTable(doc.dataImports))
    expect(referencesWithoutTable(again.dataImports)).toHaveLength(3)
  })
})

describe('a saved diagram past the limit is held until the person chooses (#823)', () => {
  class Mem {
    m = new Map<string, string>()
    getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
    setItem(k: string, v: string) { this.m.set(k, String(v)) }
    removeItem(k: string) { this.m.delete(k) }
    clear() { this.m.clear() }
    key(i: number) { return [...this.m.keys()][i] ?? null }
    get length() { return this.m.size }
  }
  const OVER = overLimitDocText(65)

  beforeEach(() => {
    vi.stubGlobal('localStorage', new Mem())
    storageSession.use('personal')
    storageSession.releaseWork()
  })
  afterEach(() => {
    storageSession.releaseWork()
    vi.unstubAllGlobals()
  })

  it('it is classified as not opened, with the reason and what would be left out; one inside the limit opens', () => {
    const r = classifyStoredText(OVER)
    expect(r).toMatchObject({ kind: 'unreadable', text: OVER, reason: 'too-many-tables', newer: false })
    expect(r.kind === 'unreadable' && r.overLimit).toEqual({
      total: 65,
      tables: [{ sourceTableId: tableId(65), label: tableName(65) }],
      parameters: [{ id: parameterId(65), label: parameterName(65) }],
      references: [],
      rows: [],
      rowParameters: [],
    })
    expect(classifyStoredText(overLimitDocText(DI_TABLES_MAX)).kind).toBe('ok')
  })

  it('the app does not start over it, and no save replaces it: the record stays byte for byte', () => {
    localStorage.setItem(STORAGE_KEY, OVER)
    expect(readStoredRecord().kind).toBe('unreadable')
    expect(loadFromStorage()).toBeNull() // and the record is held from here on
    const small = deserialize(overLimitDocText(2))
    expect(saveToStorage({ nodes: small.nodes, edges: small.edges, modelVersion: 1, dataImports: small.dataImports })).toEqual({ ok: false, reason: 'held' })
    expect(inspectStoredWork()).toEqual({ ok: false, reason: 'held' })
    expect(localStorage.getItem(STORAGE_KEY)).toBe(OVER)
  })

  it('accepted by the person, THAT text opens without the tables past the limit, its Parameters untouched', () => {
    localStorage.setItem(STORAGE_KEY, OVER)
    acceptOverLimitRecord(OVER)
    const r = classifyStoredText(OVER)
    expect(r.kind).toBe('ok')
    const doc = loadFromStorage()!
    expect(doc.dataImports).toHaveLength(DI_TABLES_MAX)
    expect(doc.nodes.find((n) => n.id === parameterId(65))!.data).toMatchObject({ value: 65, sourceTableId: tableId(65), sourceKey: 'a', sourceColumnId: 'srccol_n' })
    expect(localStorage.getItem(STORAGE_KEY)).toBe(OVER) // accepting writes nothing
  })

  it('only that text: another over-limit record is asked about again', () => {
    acceptOverLimitRecord(OVER)
    expect(classifyStoredText(overLimitDocText(66)).kind).toBe('unreadable')
    expect(classifyStoredText(overLimitDocText(65, [1])).kind).toBe('unreadable')
  })
})
