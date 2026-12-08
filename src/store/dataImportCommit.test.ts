import { beforeEach, describe, expect, it } from 'vitest'
import { createTableDraft, setColumnRole, validateDrafts, type DraftColumnRole, type TableDraft } from '../model/dataImportValidate'
import { useDataImportStore } from './dataImportStore'
import { useFrameStore } from './frameStore'
import { useGraphStore } from './graphStore'

// docs/data-import.md §DI16 Phase 1B -- `graphStore.commitDataImport`: ONE
// atomic history entry across nodes, frames, and the `dataImports` sidecar
// (mirrors `insertModule`'s own §MS3.5 discipline).

const g = () => useGraphStore.getState()

function draftFrom(header: string[], dataRows: string[][], roles: DraftColumnRole[], label = 'T'): TableDraft {
  let d = createTableDraft()
  d.label = label
  d.parsedRows = [header, ...dataRows]
  d.headerRowIndex = 1
  d.columns = header.map((h) => ({ role: 'ignored' as const, header: h }))
  roles.forEach((r, i) => {
    d = setColumnRole(d, i, r)
  })
  return d
}

beforeEach(() => {
  g().newGraph()
})

describe('commitDataImport -- one atomic transaction', () => {
  it('adds ONE history entry covering nodes, the new frame, and the new dataImports table', () => {
    const pastBefore = g().past.length
    const tablesBefore = useDataImportStore.getState().tables.length
    const framesBefore = useFrameStore.getState().frames.length

    const d = draftFrom(['k', 'n'], [['a', '1'], ['b', '2']], ['key', 'number'], 'Widgets')
    const v = validateDrafts([d])
    expect(v.ok).toBe(true)
    if (!v.ok) return

    const r = g().commitDataImport(v.plan, { kind: 'framePerTable', origin: { x: 0, y: 0 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    expect(g().past.length).toBe(pastBefore + 1) // ONE entry, not three
    expect(g().nodes).toHaveLength(2)
    expect(useDataImportStore.getState().tables).toHaveLength(tablesBefore + 1)
    expect(useFrameStore.getState().frames).toHaveLength(framesBefore + 1)
  })

  it('one undo removes the nodes, the frame, AND the dataImports record together; redo restores all three', () => {
    const d = draftFrom(['k', 'n'], [['a', '1']], ['key', 'number'], 'Widgets')
    const v = validateDrafts([d])
    if (!v.ok) throw new Error('expected ok')

    const nodesBefore = g().nodes.length
    const r = g().commitDataImport(v.plan, { kind: 'framePerTable', origin: { x: 0, y: 0 } })
    expect(r.ok).toBe(true)
    expect(g().nodes.length).toBe(nodesBefore + 1)
    expect(useDataImportStore.getState().tables).toHaveLength(1)
    expect(useFrameStore.getState().frames).toHaveLength(1)

    g().undo()
    expect(g().nodes.length).toBe(nodesBefore)
    expect(useDataImportStore.getState().tables).toHaveLength(0)
    expect(useFrameStore.getState().frames).toHaveLength(0)

    g().redo()
    expect(g().nodes.length).toBe(nodesBefore + 1)
    expect(useDataImportStore.getState().tables).toHaveLength(1)
    expect(useFrameStore.getState().frames).toHaveLength(1)
  })

  it('a refused commit (sourceTableId collision) changes NOTHING -- no history entry, no mutation', () => {
    const d = draftFrom(['k', 'n'], [['a', '1']], ['key', 'number'], 'Widgets')
    const v = validateDrafts([d])
    if (!v.ok) throw new Error('expected ok')
    // pre-seed a colliding table id via a first successful commit, then try to
    // replay the SAME plan again (same minted sourceTableId) -- must refuse.
    const first = g().commitDataImport(v.plan, { kind: 'none', origin: { x: 0, y: 0 } })
    expect(first.ok).toBe(true)

    const pastBefore = g().past.length
    const nodesBefore = g().nodes.length
    const tablesBefore = useDataImportStore.getState().tables.length

    const second = g().commitDataImport(v.plan, { kind: 'none', origin: { x: 200, y: 200 } })
    expect(second.ok).toBe(false)
    expect(g().past.length).toBe(pastBefore) // no new history entry
    expect(g().nodes.length).toBe(nodesBefore)
    expect(useDataImportStore.getState().tables).toHaveLength(tablesBefore)
  })
})

// issue #823 — the 64-table limit is the DOCUMENT's. It was counted over one
// import's own tables, so a document that held 64 took a 65th, every refresh
// was then refused, and the next load dropped the 65th table without a word.
describe('the table limit counts the tables the document already holds (#823)', () => {
  const one = (label: string) => draftFrom(['k', 'n'], [['a', '1']], ['key', 'number'], label)
  /** `n` one-row tables in the document, from one valid import */
  const hold = (n: number) => {
    const v = validateDrafts(Array.from({ length: n }, (_, i) => one(`T${i + 1}`)))
    if (!v.ok) throw new Error('expected the batch to be valid')
    const r = g().commitDataImport(v.plan, { kind: 'none', origin: { x: 0, y: 0 } })
    if (!r.ok) throw new Error('expected the batch to be committed')
  }
  const held = () => useDataImportStore.getState().tables.length

  it('validateDrafts refuses the table that would be the 65th, and says the three numbers', () => {
    const v = validateDrafts([one('T65')], 64)
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.errors).toEqual([{ code: 'document-table-limit-exceeded', tableIndex: -1, detail: { existing: 64, count: 1, max: 64 } }])
  })

  it('validateDrafts passes what still fits: 63 held and one more, 60 held and four more', () => {
    expect(validateDrafts([one('A')], 63).ok).toBe(true)
    expect(validateDrafts([one('A'), one('B'), one('C'), one('D')], 60).ok).toBe(true)
    expect(validateDrafts([one('A'), one('B'), one('C'), one('D'), one('E')], 60).ok).toBe(false)
  })

  it('with nothing held the import’s own limit is unchanged: 64 pass, 65 are refused under the old code', () => {
    expect(validateDrafts(Array.from({ length: 64 }, (_, i) => one(`T${i + 1}`))).ok).toBe(true)
    const v = validateDrafts(Array.from({ length: 65 }, (_, i) => one(`T${i + 1}`)))
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.errors.map((e) => e.code)).toEqual(['table-limit-exceeded'])
  })

  it('the commit refuses a plan that was valid for fewer tables, and nothing changes', () => {
    hold(64)
    // valid on its own: the check the wizard ran did not know of the 64
    const v = validateDrafts([one('T65')])
    if (!v.ok) throw new Error('expected the draft to be valid on its own')
    const pastBefore = g().past.length
    const nodesBefore = g().nodes.length

    const r = g().commitDataImport(v.plan, { kind: 'none', origin: { x: 400, y: 400 } })
    expect(r).toEqual({ ok: false, reason: 'document-table-limit-exceeded', detail: { existing: 64, count: 1, max: 64 } })
    expect(held()).toBe(64)
    expect(g().nodes.length).toBe(nodesBefore)
    expect(g().past.length).toBe(pastBefore)
  })

  it('the 64th table is still taken: 63 held and one more', () => {
    hold(63)
    const v = validateDrafts([one('T64')], held())
    if (!v.ok) throw new Error('expected the 64th to be valid')
    expect(g().commitDataImport(v.plan, { kind: 'none', origin: { x: 400, y: 400 } }).ok).toBe(true)
    expect(held()).toBe(64)
  })
})
