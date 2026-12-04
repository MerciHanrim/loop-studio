import { beforeEach, describe, expect, it } from 'vitest'
import { diffRefresh, type RefreshResolution } from '../model/dataImportRefresh'
import { validateRefreshSnapshot } from '../model/dataImportRefreshValidate'
import { createTableDraft, setColumnRole, validateDrafts, type DraftColumnRole, type TableDraft } from '../model/dataImportValidate'
import type { ImportSourceTable } from '../model/serialize'
import { useDataImportStore } from './dataImportStore'
import { useGraphStore } from './graphStore'

// #634 — the data-import tables are never written in place: every writer (an import, a refresh, a table
// rename) makes new objects, and Undo / Redo put back the set an entry holds. These tests run the writers
// over tables that are deep-frozen (a write into one throws), and after every step check that no history
// entry's tables have changed since that entry was made, and that Undo / Redo give back the document as
// it was saved at each step.

const g = () => useGraphStore.getState()
const tables = () => useDataImportStore.getState().tables

function draftFrom(header: string[], dataRows: string[][], roles: DraftColumnRole[], label: string): TableDraft {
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

function deepFreeze(v: unknown): void {
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return
  Object.freeze(v)
  for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k])
}

type Entry = { sidecar?: { d?: unknown } }
const entries = (): Entry[] => [...(g().past as Entry[]), ...(g().future as Entry[])]

/** the tables each history entry held when it was first seen */
let seen = new WeakMap<object, string>()

/** freeze the store's tables and every entry's, and check no entry's tables changed since it was first seen */
function freezeAndCheck(): void {
  deepFreeze(tables())
  for (const e of entries()) {
    deepFreeze(e.sidecar?.d)
    const now = JSON.stringify(e.sidecar?.d ?? null)
    const before = seen.get(e)
    if (before === undefined) seen.set(e, now)
    else expect(now).toBe(before)
  }
}

function importTable(header: string[], rows: string[][], roles: DraftColumnRole[], label: string): void {
  const v = validateDrafts([draftFrom(header, rows, roles, label)])
  expect(v.ok).toBe(true)
  if (!v.ok) return
  const r = g().commitDataImport(v.plan, { kind: 'framePerTable', origin: { x: 0, y: 0 } })
  expect(r.ok).toBe(true)
}

function refresh(table: ImportSourceTable, parsed: string[][], adds: string[]): void {
  const snap = validateRefreshSnapshot(tables(), table.sourceTableId, parsed, 1, 0, [])
  expect(snap.ok).toBe(true)
  if (!snap.ok) return
  const diff = diffRefresh(tables(), table.sourceTableId, g().nodes, snap.snapshot)
  expect(diff.ok).toBe(true)
  if (!diff.ok) return
  const resolution: RefreshResolution = {
    confirmedAdds: new Set(adds),
    missingRowChoices: new Map(),
    cellChoices: new Map(),
    locallyDeletedChoices: new Map(),
    fkRepointChoices: new Map(),
  }
  const r = g().commitRefresh(diff.plan, resolution, { x: 400, y: 0 })
  expect(r.ok).toBe(true)
}

const byLabel = (label: string): ImportSourceTable => {
  const t = tables().find((x) => x.label === label)
  expect(t).toBeDefined()
  return t!
}

/** the five steps; `saved[k]` is the document as saved after step k (`saved[0]` before any) */
function runSteps(): string[] {
  const saved = [g().exportJSON()]
  const step = (f: () => void) => {
    f()
    freezeAndCheck()
    saved.push(g().exportJSON())
  }
  step(() => importTable(['key', 'name', 'weight'], [['a', 'Ember', '10'], ['b', 'Iron', '3']], ['key', 'label', 'number'], 'Widgets'))
  step(() => importTable(['key', 'cost'], [['p1', '5'], ['p2', '7']], ['key', 'number'], 'Parts'))
  step(() => expect(g().renameDataImportTable(byLabel('Widgets').sourceTableId, 'Gadgets')).toEqual({ ok: true }))
  step(() => refresh(byLabel('Parts'), [['key', 'cost'], ['p1', '6'], ['p2', '7'], ['p3', '9']], ['p3']))
  step(() => g().updateNodeData(g().nodes[0].id, { label: 'Edited' }))
  return saved
}

beforeEach(() => {
  g().newGraph()
  seen = new WeakMap()
})

describe('#634 — data-import tables over import, rename, refresh, an edit, Undo and Redo', () => {
  it('each step changes what it should, over frozen tables', () => {
    const saved = runSteps()
    expect(new Set(saved).size).toBe(saved.length) // every step changed the saved document
    expect(tables().map((t) => t.label)).toEqual(['Gadgets', 'Parts'])
    expect(byLabel('Parts').rows.map((r) => [r.sourceKey, r.number[byLabel('Parts').columns[1].sourceColumnId]])).toEqual([
      ['p1', 6],
      ['p2', 7],
      ['p3', 9],
    ])
  })

  it('Undo and Redo give back the saved document of every step, and no entry changes on the way', () => {
    const saved = runSteps()
    for (let k = saved.length - 1; k > 0; k--) {
      g().undo()
      freezeAndCheck()
      expect(g().exportJSON()).toBe(saved[k - 1])
    }
    for (let k = 1; k < saved.length; k++) {
      g().redo()
      freezeAndCheck()
      expect(g().exportJSON()).toBe(saved[k])
    }
  })

  it('an edit after Undo starts a new branch; the older entries keep their tables', () => {
    const saved = runSteps()
    g().undo()
    g().undo()
    freezeAndCheck()
    expect(g().exportJSON()).toBe(saved[3])
    expect(g().renameDataImportTable(byLabel('Gadgets').sourceTableId, 'Tools')).toEqual({ ok: true })
    freezeAndCheck()
    expect(tables().map((t) => t.label)).toEqual(['Tools', 'Parts'])
    g().undo()
    freezeAndCheck()
    expect(g().exportJSON()).toBe(saved[3])
    for (let k = 3; k > 0; k--) {
      g().undo()
      freezeAndCheck()
      expect(g().exportJSON()).toBe(saved[k - 1])
    }
  })
})
