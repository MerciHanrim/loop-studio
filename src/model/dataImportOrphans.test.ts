// #855 — what the import wizard may say about Parameters that refer to a table
// not in the document: a same-name possibility only on a row-Key-and-name match,
// the plain fact on a row-Key match whose name cannot be compared, else nothing.
import { describe, expect, it } from 'vitest'
import { unlinkedAgainstImport } from './dataImportOrphans'
import type { LoopNode } from './types'

const param = (id: string, o: { table: string; key: string; label: string; auto?: boolean }): LoopNode =>
  ({
    id,
    type: 'parameter',
    position: { x: 0, y: 0 },
    data: { kind: 'parameter', label: o.label, value: 1, sourceTableId: o.table, sourceKey: o.key, sourceColumnId: 'c', labelAutoComposed: o.auto ?? true },
  }) as unknown as LoopNode
const made = [
  { sourceKey: 'r1', label: 'Prices · r1 · Price' },
  { sourceKey: 'r2', label: 'Prices · r2 · Price' },
]

describe('unlinkedAgainstImport', () => {
  it('a Parameter without its table, with the same row Key and automatic name, counts as a same-name match', () => {
    const nodes = [param('a', { table: 'gone', key: 'r1', label: 'Prices · r1 · Price' }), param('b', { table: 'gone', key: 'r2', label: 'Prices · r2 · Price' })]
    expect(unlinkedAgainstImport(nodes, [], made)).toEqual({ sameName: 2, keyOnly: 0 })
  })
  it('one renamed by hand matches by row Key only, even if its name still reads the same', () => {
    const nodes = [param('a', { table: 'gone', key: 'r1', label: 'My price', auto: false }), param('b', { table: 'gone', key: 'r2', label: 'Prices · r2 · Price', auto: false })]
    expect(unlinkedAgainstImport(nodes, [], made)).toEqual({ sameName: 0, keyOnly: 2 })
  })
  it('an automatic name that differs (another table name) is a row-Key match only', () => {
    const nodes = [param('a', { table: 'gone', key: 'r1', label: 'Costs · r1 · Price' })]
    expect(unlinkedAgainstImport(nodes, [], made)).toEqual({ sameName: 0, keyOnly: 1 })
  })
  it('no row Key in common, or nothing made, says nothing', () => {
    const nodes = [param('a', { table: 'gone', key: 'zz', label: 'Prices · zz · Price' })]
    expect(unlinkedAgainstImport(nodes, [], made)).toEqual({ sameName: 0, keyOnly: 0 })
    expect(unlinkedAgainstImport([param('b', { table: 'gone', key: 'r1', label: 'Prices · r1 · Price' })], [], [])).toEqual({ sameName: 0, keyOnly: 0 })
  })
  it('a Parameter whose table the document holds is never counted', () => {
    const nodes = [param('a', { table: 'held', key: 'r1', label: 'Prices · r1 · Price' })]
    expect(unlinkedAgainstImport(nodes, [{ sourceTableId: 'held' }], made)).toEqual({ sameName: 0, keyOnly: 0 })
  })
})
