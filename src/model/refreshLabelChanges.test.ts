import { describe, expect, it } from 'vitest'
import { validateRefreshSnapshot } from './dataImportRefreshValidate'
import { buildRefreshCommit, cellResolutionKey, diffRefresh, type RefreshResolution } from './dataImportRefresh'
import type { ImportColumn, ImportSourceTable } from './serialize'
import type { LoopNode } from './types'

// issue #843 - the refresh review left out the names a refresh changes. `buildRefreshCommit` now reports every
// existing Parameter whose name the commit changes (`labelChanges`, in the refreshed table and in a table that
// reads names from it through a foreign key) and every Parameter whose name the person wrote that it keeps although
// the names it was built from changed (`labelsKeptNodeIds`). The review shows exactly these, so they are pinned
// here against what the commit writes: R1a-c as reported on the issue, and the cross-table cases X1-X3.

const col = (sourceColumnId: string, role: ImportColumn['role'], header: string, refTableId?: string): ImportColumn =>
  refTableId ? { sourceColumnId, role, header, refTableId } : { sourceColumnId, role, header }

const ITEMS = 'srctable_items'
const POOL = 'srctable_pool'

function itemsTable(withNumber = true): ImportSourceTable {
  return {
    sourceTableId: ITEMS,
    label: 'Items',
    columns: [col('col_key', 'key', 'item_key'), col('col_name', 'label', 'display_name'), ...(withNumber ? [col('col_weight', 'number', 'weight')] : [])],
    rows: [
      { sourceKey: 'itm_a', number: withNumber ? { col_weight: 10 } : {}, label: { col_name: 'Ember Blade' }, foreignKey: {} },
      { sourceKey: 'itm_b', number: withNumber ? { col_weight: 3 } : {}, label: { col_name: 'Iron Charm' }, foreignKey: {} },
    ],
  }
}

function poolTable(): ImportSourceTable {
  return {
    sourceTableId: POOL,
    label: 'Pool',
    columns: [col('col_pkey', 'key', 'entry_key'), col('col_item', 'foreignKey', 'item_key', ITEMS), col('col_share', 'number', 'weight')],
    rows: [
      { sourceKey: 'ppe_a', number: { col_share: 5 }, label: {}, foreignKey: { col_item: 'itm_a' } },
      { sourceKey: 'ppe_b', number: { col_share: 7 }, label: {}, foreignKey: { col_item: 'itm_b' } },
    ],
  }
}

function param(id: string, sourceTableId: string, sourceKey: string, sourceColumnId: string, value: number, label: string, labelAutoComposed = true): LoopNode {
  return {
    id,
    type: 'parameter',
    position: { x: 0, y: 0 },
    data: { kind: 'parameter', label, value, sourceTableId, sourceKey, sourceColumnId, labelAutoComposed },
  } as LoopNode
}

const NONE: RefreshResolution = {
  confirmedAdds: new Set(),
  missingRowChoices: new Map(),
  cellChoices: new Map(),
  locallyDeletedChoices: new Map(),
  fkRepointChoices: new Map(),
}

/** Refresh `refreshingTableId` with `rows` (the header is the table's own), committed with `resolution`. */
function refresh(tables: ImportSourceTable[], refreshingTableId: string, rows: string[][], nodes: LoopNode[], resolution: RefreshResolution = NONE) {
  const table = tables.find((t) => t.sourceTableId === refreshingTableId)!
  const v = validateRefreshSnapshot(tables, refreshingTableId, [table.columns.map((c) => c.header), ...rows], 1, 0, [])
  if (!v.ok) throw new Error(`fixture snapshot failed to validate: ${JSON.stringify(v.errors)}`)
  const d = diffRefresh(tables, refreshingTableId, nodes, v.snapshot)
  if (!d.ok) throw new Error('fixture diff refused')
  const r = buildRefreshCommit(tables, d.plan, resolution, { nodes, edges: [] }, 2, { x: 0, y: 0 }, [])
  if (!r.ok) throw new Error(`fixture commit refused: ${r.reason}`)
  const labelOf = (id: string) => (r.updatedNodes.find((n) => n.id === id)?.data as { label?: string } | undefined)?.label
  return { ...r, labelOf }
}

const itemNodes = (aAuto = true) => [
  param('n_a', ITEMS, 'itm_a', 'col_weight', 10, aAuto ? 'Items · Ember Blade · weight' : 'My blade', aAuto),
  param('n_b', ITEMS, 'itm_b', 'col_weight', 3, 'Items · Iron Charm · weight'),
]

describe('#843 the names a refresh changes, in the refreshed table', () => {
  it('R1a: names only - every changed name is listed with its table, row key, old and new name, as the commit writes it', () => {
    const r = refresh([itemsTable()], ITEMS, [['itm_a', 'Flame Blade', '10'], ['itm_b', 'Steel Charm', '3']], itemNodes())
    expect(r.labelChanges).toEqual([
      { nodeId: 'n_a', tableLabel: 'Items', sourceKey: 'itm_a', before: 'Items · Ember Blade · weight', after: 'Items · Flame Blade · weight' },
      { nodeId: 'n_b', tableLabel: 'Items', sourceKey: 'itm_b', before: 'Items · Iron Charm · weight', after: 'Items · Steel Charm · weight' },
    ])
    expect(r.labelsKeptNodeIds).toEqual([])
    expect(r.labelOf('n_a')).toBe('Items · Flame Blade · weight')
    expect(r.labelOf('n_b')).toBe('Items · Steel Charm · weight')
  })

  it('R1b: one name and one number - the name is listed once, the number is not a name change', () => {
    const r = refresh([itemsTable()], ITEMS, [['itm_a', 'Flame Blade', '12'], ['itm_b', 'Iron Charm', '3']], itemNodes())
    expect(r.labelChanges.map((c) => [c.nodeId, c.after])).toEqual([['n_a', 'Items · Flame Blade · weight']])
    expect(r.labelsKeptNodeIds).toEqual([])
    expect((r.updatedNodes.find((n) => n.id === 'n_a')!.data as { value: number }).value).toBe(12)
  })

  it('R1c: a name the person wrote is kept and counted, never listed; the other name changes', () => {
    const r = refresh([itemsTable()], ITEMS, [['itm_a', 'Flame Blade', '10'], ['itm_b', 'Steel Charm', '3']], itemNodes(false))
    expect(r.labelChanges.map((c) => c.nodeId)).toEqual(['n_b'])
    expect(r.labelsKeptNodeIds).toEqual(['n_a'])
    expect(r.labelOf('n_a')).toBeUndefined()
  })

  it('a name the person wrote is not counted when the name it was built from does not change', () => {
    const r = refresh([itemsTable()], ITEMS, [['itm_a', 'Ember Blade', '10'], ['itm_b', 'Steel Charm', '3']], itemNodes(false))
    expect(r.labelChanges.map((c) => c.nodeId)).toEqual(['n_b'])
    expect(r.labelsKeptNodeIds).toEqual([])
  })

  it('a refresh that changes only numbers lists no name and keeps none', () => {
    const r = refresh([itemsTable()], ITEMS, [['itm_a', 'Ember Blade', '11'], ['itm_b', 'Iron Charm', '4']], itemNodes(false))
    expect(r.labelChanges).toEqual([])
    expect(r.labelsKeptNodeIds).toEqual([])
  })
})

describe('#843 the names a refresh changes in another table, through its foreign key', () => {
  const poolNodes = (aAuto = true) => [
    param('p_a', POOL, 'ppe_a', 'col_share', 5, aAuto ? 'Pool · Ember Blade · weight' : 'My pool entry', aAuto),
    param('p_b', POOL, 'ppe_b', 'col_share', 7, 'Pool · Iron Charm · weight'),
  ]

  it('X1: one Items name changed - its own Parameter and the Pool Parameter that reads it are both listed', () => {
    const r = refresh([itemsTable(), poolTable()], ITEMS, [['itm_a', 'Flame Blade', '10'], ['itm_b', 'Iron Charm', '3']], [...itemNodes(), ...poolNodes()])
    expect(r.labelChanges).toEqual([
      { nodeId: 'n_a', tableLabel: 'Items', sourceKey: 'itm_a', before: 'Items · Ember Blade · weight', after: 'Items · Flame Blade · weight' },
      { nodeId: 'p_a', tableLabel: 'Pool', sourceKey: 'ppe_a', before: 'Pool · Ember Blade · weight', after: 'Pool · Flame Blade · weight' },
    ])
    expect(r.labelsKeptNodeIds).toEqual([])
    expect(r.labelOf('p_a')).toBe('Pool · Flame Blade · weight')
  })

  it('X2: the Pool Parameter written by the person is kept and counted; the Items Parameter is listed', () => {
    const r = refresh([itemsTable(), poolTable()], ITEMS, [['itm_a', 'Flame Blade', '10'], ['itm_b', 'Iron Charm', '3']], [...itemNodes(), ...poolNodes(false)])
    expect(r.labelChanges.map((c) => c.nodeId)).toEqual(['n_a'])
    expect(r.labelsKeptNodeIds).toEqual(['p_a'])
    expect(r.labelOf('p_a')).toBeUndefined()
  })

  it('X3: a lookup table with no Parameters of its own - only the other table\'s Parameters are listed', () => {
    const r = refresh([itemsTable(false), poolTable()], ITEMS, [['itm_a', 'Flame Blade'], ['itm_b', 'Steel Charm']], poolNodes())
    expect(r.labelChanges.map((c) => [c.nodeId, c.tableLabel, c.sourceKey, c.after])).toEqual([
      ['p_a', 'Pool', 'ppe_a', 'Pool · Flame Blade · weight'],
      ['p_b', 'Pool', 'ppe_b', 'Pool · Steel Charm · weight'],
    ])
    expect(r.labelsKeptNodeIds).toEqual([])
  })

  it('a re-pointed foreign key changes the name only when the re-point is accepted', () => {
    const tables = [itemsTable(), poolTable()]
    const rows = [['ppe_a', 'itm_b', '5'], ['ppe_b', 'itm_b', '7']]
    const rejected = refresh(tables, POOL, rows, poolNodes())
    expect(rejected.labelChanges).toEqual([])
    const accept: RefreshResolution = { ...NONE, fkRepointChoices: new Map([[cellResolutionKey('ppe_a', 'col_item'), 'accept']]) }
    const accepted = refresh(tables, POOL, rows, poolNodes(), accept)
    expect(accepted.labelChanges.map((c) => [c.nodeId, c.after])).toEqual([['p_a', 'Pool · Iron Charm · weight']])
  })
})
