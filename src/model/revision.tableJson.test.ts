import { describe, expect, it } from 'vitest'
import {
  KEYS_AFTER_DATA_IMPORTS,
  canonicalContent,
  canonicalJson,
  canonicalJsonWithTables,
  dataImportTableJson,
  digestOfCanonical,
  digestOfCanonicalJson,
  type DataImportTableJson,
} from './revision'
import { DI_ROWS_MAX, DI_TABLES_MAX, readDataImports, type ImportSourceTable } from './serialize'
import type { LoopNode } from './types'

// #794 — the display `dirty` digest keeps each data-import table's canonical text per table
// object and assembles the document's canonical JSON around it. It must give the bytes
// `canonicalJson(canonicalContent(doc))` gives, for every shape a writer leaves and every rule of
// the defensive read, the first time a table is seen and every time after.

const MV = 7 as const
type Doc = { nodes: LoopNode[]; edges: []; dataImports?: unknown; phases?: unknown; kinds?: unknown; time?: unknown; timetables?: unknown; frames?: unknown }

const nodes = (n: number, moved = -1): LoopNode[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `n${i}`,
    type: 'pool',
    position: { x: i === moved ? 9999 : i * 40, y: (i % 7) * 30 },
    data: { kind: 'pool', label: `Pool ${i}`, activation: 'passive', initial: i, capacity: null, mode: 'pullAny' },
  })) as unknown as LoopNode[]

function table(id: string, nNum: number, nLabel: number, nRows: number, seed = 0): ImportSourceTable {
  const num = Array.from({ length: nNum }, (_, j) => `${id}_n${String(j).padStart(2, '0')}`)
  const lab = Array.from({ length: nLabel }, (_, j) => `${id}_l${j}`)
  return {
    sourceTableId: id,
    label: `Table ${id}`,
    columns: [
      { sourceColumnId: `${id}_k`, role: 'key', header: 'key' },
      ...num.map((c, j) => ({ sourceColumnId: c, role: 'number' as const, header: `Value ${j}` })),
      ...lab.map((c, j) => ({ sourceColumnId: c, role: 'label' as const, header: `Name ${j}` })),
    ],
    rows: Array.from({ length: nRows }, (_, i) => ({
      sourceKey: `r${i}`,
      // inserted in reverse column order: the projection sorts each map's keys
      number: Object.fromEntries([...num].reverse().map((c, j) => [c, ((i * 31 + j * 7 + seed) % 1000) / 8])),
      label: Object.fromEntries(lab.map((c) => [c, `row ${i} 행 "q" \\ é`])),
      foreignKey: {},
    })),
  }
}

/** a raw table that breaks every rule the read applies inside one table */
function messyTable(): unknown {
  const t = table('messy', 3, 1, 6) as unknown as Record<string, unknown>
  const cols = t.columns as Record<string, unknown>[]
  cols.push({ sourceColumnId: 'messy_n00', role: 'number', header: 'a duplicate column id' })
  cols.push({ sourceColumnId: 'bad_role', role: 'ignored', header: 'x' })
  cols.push({ sourceColumnId: 'messy_fk', role: 'foreignKey', header: 'fk', refTableId: 'small1' })
  cols.push({ sourceColumnId: 'messy_fk2', role: 'number', header: 'refTableId on a number column', refTableId: 'small1' })
  cols.push({ sourceColumnId: '', role: 'number', header: 'no id' })
  cols.push({ sourceColumnId: 'h', role: 'label', header: 'H'.repeat(300) })
  t.label = 'L'.repeat(300)
  const rows = t.rows as Record<string, unknown>[]
  rows[0].number = { messy_n02: -0, messy_n01: NaN, messy_n00: Infinity, stray: 3, messy_l0: 4 }
  rows[1].number = { messy_n02: 2, messy_n00: 1, messy_n01: '5' }
  rows[2].foreignKey = { messy_fk: 'r1', messy_n00: 'r2', messy_fk2: 'r3' }
  rows[3].sourceKey = rows[2].sourceKey
  rows[4].label = { messy_l0: 7, h: 'ok' }
  rows.push({ sourceKey: '', number: {}, label: {}, foreignKey: {} })
  rows.push(null as unknown as Record<string, unknown>)
  rows.push({ sourceKey: 'k'.repeat(300), number: {}, label: {}, foreignKey: {} })
  return t
}

const PLAN = { id: 'intake', label: 'Intake', source: 'Example assumption', unit: 'CMH', timeUnit: 'h', read: 'hold', end: '6', after: 'stop', points: [['0', '10.50'], ['3', '20']] }

/** the shapes the writers leave (#634: import appends, refresh and rename replace one table,
 *  Undo / Redo give back older arrays) and the read's rules across and inside tables */
function scenarios(): [string, Doc][] {
  const n = nodes(30)
  const W = table('W', 32, 1, 200)
  const P = table('P', 4, 1, 50, 3)
  const renamed = { ...W, label: 'W renamed' }
  const refreshed = table('W', 32, 1, 200, 1)
  const small = Array.from({ length: DI_TABLES_MAX + 2 }, (_, i) => table(`small${i}`, 1, 0, 3, i))
  const dupA = table('dup', 2, 0, 5, 1)
  const dupB = table('dup', 2, 0, 5, 2)
  const big = table('big', 1, 0, DI_ROWS_MAX + 3)
  const messy = messyTable()
  return [
    ['no dataImports key', { nodes: n, edges: [] }],
    ['an empty array', { nodes: n, edges: [], dataImports: [] }],
    ['one table', { nodes: n, edges: [], dataImports: [W] }],
    ['one table, a node moved', { nodes: nodes(30, 4), edges: [], dataImports: [W] }],
    ['renamed (rows and columns shared)', { nodes: n, edges: [], dataImports: [renamed] }],
    ['refreshed (a new table)', { nodes: n, edges: [], dataImports: [refreshed] }],
    ['a second table imported', { nodes: n, edges: [], dataImports: [W, P] }],
    ['Undo to the first table alone (older objects)', { nodes: n, edges: [], dataImports: [W] }],
    ['Redo both', { nodes: n, edges: [], dataImports: [W, P] }],
    ['phases after the tables', { nodes: n, edges: [], dataImports: [W, P], phases: [{ id: 'ph1', label: 'Early', from: 1, to: 3 }] }],
    [`${DI_TABLES_MAX + 2} tables (the cap)`, { nodes: n, edges: [], dataImports: small }],
    ['the cap, the first removed (a later table now survives)', { nodes: n, edges: [], dataImports: small.slice(1) }],
    ['a duplicate id: the first wins', { nodes: n, edges: [], dataImports: [dupA, dupB] }],
    ['a duplicate id, the first removed: the second now survives', { nodes: n, edges: [], dataImports: [dupB] }],
    ['a duplicate id, the order swapped', { nodes: n, edges: [], dataImports: [dupB, dupA] }],
    ['entries the read drops, around a table', { nodes: n, edges: [], dataImports: [null, 5, 'x', [], {}, { sourceTableId: '' }, { sourceTableId: 'i'.repeat(200) }, P, P] }],
    ['the same table object twice', { nodes: n, edges: [], dataImports: [P, P] }],
    ['a table breaking the read rules inside it', { nodes: n, edges: [], dataImports: [messy, P] }],
    ['rows over the row cap', { nodes: n, edges: [], dataImports: [big] }],
    ['a table with no columns or rows', { nodes: n, edges: [], dataImports: [{ sourceTableId: 'empty', label: 'E', columns: [], rows: [] }] }],
    ['only entries the read drops', { nodes: n, edges: [], dataImports: [null, { sourceTableId: '' }] }],
    ['the first table again after all of the above', { nodes: n, edges: [], dataImports: [W] }],
  ]
}

const reference = (d: Doc) => canonicalJson(canonicalContent(d, { modelVersion: MV }))
const assembled = (d: Doc, tableJson: (e: unknown) => DataImportTableJson | null) =>
  canonicalJsonWithTables(canonicalContent({ ...d, dataImports: undefined }, { modelVersion: MV }), d.dataImports, tableJson)

/** a per-object cache of `dataImportTableJson`, as the display digest keeps one, counting reads */
function cache() {
  const m = new WeakMap<object, DataImportTableJson | null>()
  let reads = 0
  const get = (e: unknown) => {
    if (typeof e !== 'object' || e === null) return dataImportTableJson(e)
    let v = m.get(e)
    if (v === undefined) {
      reads++
      v = dataImportTableJson(e)
      m.set(e, v)
    }
    return v
  }
  return { get, reads: () => reads }
}

describe('#794 — canonical JSON assembled from per-table text', () => {
  it.each(scenarios())('%s: the same bytes and digest as the full projection, read afresh', (_name, doc) => {
    const ref = reference(doc)
    const got = assembled(doc, dataImportTableJson)
    expect(got).toBe(ref)
    expect(digestOfCanonicalJson(got)).toBe(digestOfCanonical(canonicalContent(doc, { modelVersion: MV })))
  })

  it('one cache across every shape in turn, then all of them again: the same bytes each time; the second round reads no table', () => {
    const c = cache()
    const all = scenarios()
    for (const [name, doc] of all) expect(assembled(doc, c.get), name).toBe(reference(doc))
    const firstRound = c.reads()
    expect(firstRound).toBeGreaterThan(0)
    for (const [name, doc] of all) expect(assembled(doc, c.get), `${name}, again`).toBe(reference(doc))
    expect(c.reads()).toBe(firstRound)
  })

  it('a table edit by a writer is a new object, read afresh; the tables it did not touch are not read again', () => {
    const c = cache()
    const W = table('W', 4, 1, 20)
    const P = table('P', 2, 0, 10)
    const doc = (t: unknown[]) => ({ nodes: nodes(3), edges: [] as [], dataImports: t })
    expect(assembled(doc([W, P]), c.get)).toBe(reference(doc([W, P])))
    expect(c.reads()).toBe(2)
    const renamed = { ...W, label: 'Renamed' }
    expect(assembled(doc([renamed, P]), c.get)).toBe(reference(doc([renamed, P])))
    expect(c.reads()).toBe(3)
    expect(assembled(doc([W, P]), c.get)).toBe(reference(doc([W, P]))) // Undo
    expect(c.reads()).toBe(3)
  })

  it('the top-level keys after `dataImports` are the ones canonicalContent writes after it, in its order', () => {
    const doc: Doc = {
      nodes: nodes(2),
      edges: [],
      frames: [{ id: 'f1', label: 'Area', rect: { x: 0, y: 0, w: 100, h: 50 } }],
      dataImports: [table('T', 1, 0, 2)],
      kinds: [{ name: 'water', conserved: false }],
      time: { step: { value: 2, unit: 'h' } },
      timetables: [PLAN],
      phases: [{ id: 'ph1', label: 'Early', from: 1, to: 3 }],
    }
    const keys = Object.keys(canonicalContent(doc, { modelVersion: MV }))
    const at = keys.indexOf('dataImports')
    expect(at).toBeGreaterThan(0)
    expect(keys.slice(at + 1)).toEqual([...KEYS_AFTER_DATA_IMPORTS])
    expect(assembled(doc, dataImportTableJson)).toBe(reference(doc))
    // and with any of them missing
    for (const k of ['kinds', 'time', 'timetables', 'phases'] as const) {
      const less = { ...doc, [k]: undefined }
      expect(assembled(less, dataImportTableJson), `without ${k}`).toBe(reference(less))
    }
  })

  it('a table text is frozen, and is the same text the full JSON holds for that table', () => {
    const W = table('W', 2, 1, 3)
    const t = dataImportTableJson(W)!
    expect(Object.isFrozen(t)).toBe(true)
    expect(() => {
      ;(t as { json: string }).json = 'x'
    }).toThrow()
    const whole = JSON.parse(reference({ nodes: [], edges: [], dataImports: [W] })) as { dataImports: unknown[] }
    expect(t.json).toBe(JSON.stringify(whole.dataImports[0]))
    expect(t.sourceTableId).toBe('W')
  })

  it('an entry the read drops on its own gives null; the read of the whole array is unchanged', () => {
    for (const e of [null, 5, 'x', [], {}, { sourceTableId: '' }, { sourceTableId: 'i'.repeat(200) }]) expect(dataImportTableJson(e)).toBeNull()
    const raw = scenarios().find(([n]) => n === 'entries the read drops, around a table')![1].dataImports
    expect(readDataImports(raw).map((t) => t.sourceTableId)).toEqual(['P'])
  })
})
