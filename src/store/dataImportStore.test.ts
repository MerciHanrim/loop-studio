import { beforeEach, describe, expect, it } from 'vitest'
import type { ImportSourceTable } from '../model/serialize'
import { useDataImportStore } from './dataImportStore'
import { useGraphStore } from './graphStore'

// docs/data-import.md (`loop-revision/8`) — the storage-foundation sidecar
// store: load / snapshot, and (#634) the sharing of the tables with the
// undo sidecar.

const reset = () => {
  useGraphStore.getState().newGraph()
  useDataImportStore.getState().loadTables([])
}

const table = (): ImportSourceTable => ({
  sourceTableId: 'srctable_items',
  label: 'Items',
  columns: [{ sourceColumnId: 'srccol_w', role: 'number', header: 'weight' }],
  rows: [{ sourceKey: 'itm_a', number: { srccol_w: 10 }, label: {}, foreignKey: {} }],
})

describe('dataImportStore', () => {
  beforeEach(reset)

  it('loadTables / snapshot round-trip', () => {
    expect(useDataImportStore.getState().tables).toHaveLength(0)
    useDataImportStore.getState().loadTables([table()])
    expect(useDataImportStore.getState().tables).toHaveLength(1)
    expect(useDataImportStore.getState().snapshot()).toEqual([table()])
  })

  it('loadTables(null) clears to []', () => {
    useDataImportStore.getState().loadTables([table()])
    useDataImportStore.getState().loadTables(null)
    expect(useDataImportStore.getState().tables).toEqual([])
  })

  // #634 — the tables are shared, not copied (they used to be deep-cloned on
  // every snapshot and load). That is safe only because nothing writes a table
  // in place: `dataImportShared.test.ts` runs every writer, Undo and Redo over
  // deep-frozen tables. These pin the sharing itself.
  describe('snapshot() / loadTables() share the tables (#634)', () => {
    it('snapshot() returns the store’s own array, the same one each time', () => {
      useDataImportStore.getState().loadTables([table()])
      const a = useDataImportStore.getState().snapshot()
      const b = useDataImportStore.getState().snapshot()
      expect(a).toBe(useDataImportStore.getState().tables)
      expect(b).toBe(a)
    })

    it('loadTables() keeps the array and the tables it was given', () => {
      const list = [table(), { ...table(), sourceTableId: 'srctable_more', label: 'More' }]
      useDataImportStore.getState().loadTables(list)
      expect(useDataImportStore.getState().tables).toBe(list)
      expect(useDataImportStore.getState().tables[1]).toBe(list[1])
    })

    it('history entries hold the store’s tables; Undo puts that same array back', () => {
      const list = [table()]
      useDataImportStore.getState().loadTables(list)
      useGraphStore.getState().commitHistory('')
      useGraphStore.getState().commitHistory('')
      const past = useGraphStore.getState().past as { sidecar?: { d?: unknown } }[]
      expect(past.at(-1)!.sidecar!.d).toBe(list)
      expect(past.at(-2)!.sidecar!.d).toBe(list)
      useDataImportStore.getState().loadTables([])
      useGraphStore.getState().undo()
      expect(useDataImportStore.getState().tables).toBe(list)
    })

    it('a rename makes a new array and a new table, keeps the other table as it is, and leaves the old array untouched', () => {
      const items = table()
      const more: ImportSourceTable = { ...table(), sourceTableId: 'srctable_more', label: 'More' }
      const list = [items, more]
      useDataImportStore.getState().loadTables(list)
      expect(useGraphStore.getState().renameDataImportTable('srctable_items', 'Things')).toEqual({ ok: true })
      const now = useDataImportStore.getState().tables
      expect(now).not.toBe(list)
      expect(now[0]).not.toBe(items)
      expect(now[0].label).toBe('Things')
      expect(now[0].rows).toBe(items.rows) // the rows are shared too: a rename does not touch them
      expect(now[1]).toBe(more)
      expect(list[0]).toBe(items)
      expect(items.label).toBe('Items')
    })
  })
})
