// #855 — a chosen Apply never takes a Parameter apart from the imported table it
// depends on (SEMANTICS-R8.md §R8-6: the `dataImports` line swaps in the
// proposal's whole list of tables). `buildSelectiveApply` refuses it, so every
// caller is covered, not only the Review dialog.
import { describe, expect, it } from 'vitest'
import { buildSelectiveApply, canonicalContent, computeThreeWay, dataImportsDependents, tablesSplitBy, type HunkSelection } from './revision'
import type { ImportSourceTable } from './serialize'
import type { LoopNode } from './types'

const MV = 7
const pool = { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'A', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } } as unknown as LoopNode
const param = (id: string, value: number, o: { table?: string; key?: string; label?: string } = {}): LoopNode =>
  ({
    id,
    type: 'parameter',
    position: { x: 300, y: 0 },
    data: { kind: 'parameter', label: o.label ?? `Prices · ${o.key ?? 'r1'} · Price`, value, sourceTableId: o.table ?? 'T', sourceKey: o.key ?? 'r1', sourceColumnId: 'price', labelAutoComposed: true },
  }) as unknown as LoopNode
const table = (rows: Record<string, number>, id = 'T', label = 'Prices'): ImportSourceTable => ({
  sourceTableId: id,
  label,
  columns: [
    { sourceColumnId: 'key', role: 'key', header: 'Key' },
    { sourceColumnId: 'price', role: 'number', header: 'Price' },
  ],
  rows: Object.entries(rows).map(([sourceKey, v]) => ({ sourceKey, number: { price: v }, label: {}, foreignKey: {} })),
})
type Side = { nodes: LoopNode[]; dataImports?: ImportSourceTable[] }
const content = (s: Side) => canonicalContent({ nodes: s.nodes, edges: [], ...(s.dataImports ? { dataImports: s.dataImports } : {}) }, { modelVersion: MV })
const planOf = (base: Side, mine: Side, theirs: Side) => computeThreeWay(content(base), content(mine), content(theirs))
const apply = (mine: Side, theirs: Side, plan: ReturnType<typeof planOf>, selection: HunkSelection) =>
  buildSelectiveApply({ target: { nodes: mine.nodes, edges: [] }, proposedFull: { nodes: theirs.nodes, edges: [], ...(theirs.dataImports ? { dataImports: theirs.dataImports } : {}) }, plan, selection })

describe('#855 case 1 — a proposal that imports a table', () => {
  const base: Side = { nodes: [pool] }
  const theirs: Side = { nodes: [pool, param('p1', 10), param('p2', 20, { key: 'r2' })], dataImports: [table({ r1: 10, r2: 20 })] }
  const plan = planOf(base, base, theirs)

  it('every added Parameter of the new table depends on the tables line', () => {
    expect([...dataImportsDependents(plan).entries()].sort()).toEqual([
      ['p1', 'T'],
      ['p2', 'T'],
    ])
  })
  it('taking a Parameter without the tables is refused, with the table named, and nothing is built', () => {
    const res = apply(base, theirs, plan, { accept: { p1: true }, fieldChoices: {} })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.reason).toBe('invalid-selection')
    expect(res.needsTables).toEqual({ hunks: ['p1'], tables: [{ id: 'T', label: 'Prices' }] })
    expect('nodes' in res).toBe(false)
  })
  it('taken with the tables line, the Parameters and the table arrive together', () => {
    const res = apply(base, theirs, plan, { accept: { p1: true, p2: true }, fieldChoices: {}, dataImports: 'proposed' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.nodes.map((n) => n.id).sort()).toEqual(['a', 'p1', 'p2'])
    expect(res.dataImports?.map((t) => t.sourceTableId)).toEqual(['T'])
  })
  it('the tables line alone is allowed: a table with no Parameter is not a split', () => {
    expect(tablesSplitBy(plan, { accept: {}, fieldChoices: {}, dataImports: 'proposed' })).toBeNull()
    expect(apply(base, theirs, plan, { accept: {}, fieldChoices: {}, dataImports: 'proposed' }).ok).toBe(true)
  })
})

describe('#855 case 2 — a proposal that refreshes a table the document holds', () => {
  const base: Side = { nodes: [pool, param('p1', 10)], dataImports: [table({ r1: 10 })] }
  const theirs: Side = { nodes: [pool, param('p1', 20)], dataImports: [table({ r1: 20 })] }

  it('a value that equals the proposal’s row, where the document’s row differs, depends on the tables line', () => {
    const plan = planOf(base, base, theirs)
    expect([...dataImportsDependents(plan).keys()]).toEqual(['p1'])
    const res = apply(base, theirs, plan, { accept: {}, fieldChoices: { p1: { 'data.value': 'proposed' } } })
    expect(res.ok === false && res.needsTables?.tables).toEqual([{ id: 'T', label: 'Prices' }])
    // keeping the document's value is fine
    expect(apply(base, theirs, plan, { accept: {}, fieldChoices: { p1: { 'data.value': 'yours' } } }).ok).toBe(true)
  })
  it('a value the proposer tuned by hand (not the proposal’s row) depends on nothing', () => {
    const tuned: Side = { nodes: [pool, param('p1', 33)], dataImports: [table({ r1: 20 })] }
    const plan = planOf(base, base, tuned)
    expect(dataImportsDependents(plan).size).toBe(0)
    expect(apply(base, tuned, plan, { accept: {}, fieldChoices: { p1: { 'data.value': 'proposed' } } }).ok).toBe(true)
  })
  it('a value tuned by hand on a table the proposal leaves alone depends on nothing', () => {
    const tuned: Side = { nodes: [pool, param('p1', 33)], dataImports: [table({ r1: 10 })] }
    const plan = planOf(base, base, tuned)
    expect(plan.dataImports).toBeUndefined()
    expect(dataImportsDependents(plan).size).toBe(0)
  })
})

describe('#855 — the store path refuses the same way', () => {
  it('`buildSelectiveApply` is the one gate: a split selection from any caller yields the structured refusal', () => {
    const base: Side = { nodes: [pool] }
    const theirs: Side = { nodes: [pool, param('p1', 10)], dataImports: [table({ r1: 10 })] }
    const plan = planOf(base, base, theirs)
    const sel: HunkSelection = { accept: { p1: true }, fieldChoices: {}, dataImports: 'yours' }
    const res = apply(base, theirs, plan, sel)
    expect(res).toMatchObject({ ok: false, reason: 'invalid-selection', needsTables: { hunks: ['p1'] } })
    expect(tablesSplitBy(plan, sel)).toEqual({ hunks: ['p1'], tables: [{ id: 'T', label: 'Prices' }] })
  })
})
