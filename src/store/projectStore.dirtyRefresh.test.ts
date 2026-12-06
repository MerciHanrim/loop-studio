import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './editPolicy'
import { createTableDraft, setColumnRole, validateDrafts, type DraftColumnRole, type TableDraft } from '../model/dataImportValidate'
import { diffRefresh, type RefreshResolution } from '../model/dataImportRefresh'
import { validateRefreshSnapshot } from '../model/dataImportRefreshValidate'
import { STORAGE_KEY, serialize, type ImportSourceTable } from '../model/serialize'
import type { LoopEdge, LoopNode } from '../model/types'
import { useDataImportStore } from './dataImportStore'
import { useFrameStore } from './frameStore'
import { liveDocument, useGraphStore } from './graphStore'
import { canonicalContent, canonicalJson, dataImportTableJson } from '../model/revision'
import { useProjectStore } from './projectStore'
import { currentTargetDigest } from './revisionIO'
import { useUiStore } from './uiStore'
import { sha256Js } from '../model/workspace'

// every full digest hashes once through `sha256Js` (`digestOfCanonical`): counted, not changed
vi.mock('../model/workspace', async (importOriginal) => {
  const m = await importOriginal<typeof import('../model/workspace')>()
  return { ...m, sha256Js: vi.fn(m.sha256Js) }
})
const hashes = () => vi.mocked(sha256Js).mock.calls.length
// #794 — the display digest reads a data-import table through `dataImportTableJson`: counted, not changed
vi.mock('../model/revision', async (importOriginal) => {
  const m = await importOriginal<typeof import('../model/revision')>()
  return { ...m, dataImportTableJson: vi.fn(m.dataImportTableJson) }
})
const tableReads = () => vi.mocked(dataImportTableJson).mock.calls.length

// #794 — the DISPLAY `dirty` flag, action by action, while a project is open: after the
// debounced refresh, `dirty` says whether the live content's digest differs from the
// baseline, for content edits of every kind (nodes, lines, frames, data-import tables, the
// kinds table, the step length, timetables, run rules, phases) and for changes that are not
// content (a selection). Pinned on main before the refresh learnt to skip unchanged content.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

const g = () => useGraphStore.getState()
const frames = () => useFrameStore.getState()
const tables = () => useDataImportStore.getState().tables
const P = (x: number) => ({ x, y: 0 })
const NODES = [
  { id: 's', type: 'source', position: P(0), data: { kind: 'source', label: 'S' } },
  { id: 'p', type: 'pool', position: P(240), data: { kind: 'pool', label: 'P', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny' } },
  { id: 'c', type: 'converter', position: P(480), data: { kind: 'converter', label: 'C', activation: 'automatic', mode: 'pullAll' } },
] as unknown as LoopNode[]
const EDGES = [
  { id: 'f', type: 'loop', source: 's', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
  { id: 'a', type: 'loop', source: 'p', target: 'c', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'activator', expr: '>=1' } },
] as unknown as LoopEdge[]
const PHASES = [{ id: 'ph1', label: 'Early', from: 1, to: 3, unchecked: true }]
const PLAN = { id: 'intake', label: 'Intake', source: 'Example assumption', unit: 'CMH', timeUnit: 'h', read: 'hold', end: '6', after: 'stop', points: [['0', '10.50'], ['3', '20']] }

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
function importTable(header: string[], rows: string[][], roles: DraftColumnRole[], label: string): void {
  const v = validateDrafts([draftFrom(header, rows, roles, label)])
  expect(v.ok).toBe(true)
  if (!v.ok) return
  expect(g().commitDataImport(v.plan, { kind: 'framePerTable', origin: { x: 0, y: 400 } }).ok).toBe(true)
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
  expect(g().commitRefresh(diff.plan, resolution, { x: 400, y: 400 }).ok).toBe(true)
}
const parts = () => tables().find((t) => t.label === 'Parts')!
/** the hand-drawn frame of the fixture (the import adds one frame of its own per table) */
let handFrame = ''
const frameId = () => handFrame

/** the debounced refresh, run */
const settle = () => vi.advanceTimersByTime(300)
/** the coalescing window of the undo history, so the next edit is its own entry */
const nextEntry = () => vi.advanceTimersByTime(800)

let baseline = ''
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemStorage())
  vi.useFakeTimers()
  // ids of new frames, tables and nodes read the clock: a fixed clock makes each run the same
  vi.setSystemTime(new Date('2026-12-05T00:00:00Z'))
  useUiStore.getState().setCanvasLocked(false)
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
  g().loadJSON(serialize({ nodes: NODES, edges: EDGES, modelVersion: 7, phases: PHASES } as never))
  importTable(['key', 'cost'], [['p1', '5'], ['p2', '7']], ['key', 'number'], 'Parts')
  handFrame = frames().addFrame({ x: -100, y: -100, w: 300, h: 200 })
  nextEntry()
  // open the project the way a user does, by exporting a first revision: the commit rebases
  // the undo history onto the new header, so an Undo below never crosses back to "no project"
  let n = 0
  const p = useProjectStore.getState().planRevision({ now: '2026-12-05T00:00:00Z', mint: (k) => `${k}_${String(n++).padStart(26, '0')}` })
  if (!p.ok) throw new Error('the first revision did not plan')
  expect(useProjectStore.getState().commitRevisionExport(p.plan)).toBe('committed')
  baseline = currentTargetDigest()
  expect(useProjectStore.getState().open?.baselineDigest).toBe(baseline)
  settle()
  expect(useProjectStore.getState().dirty).toBe(false)
  expect(tables().length).toBe(1)
  expect(frames().snapshot().map((f) => f.id)).toContain(handFrame)
  expect(g().phases.length).toBe(1)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** after the refresh: the flag, and whether the live digest still equals the baseline */
function after(): { dirty: boolean; digest: 'baseline' | 'changed' } {
  settle()
  const live = currentTargetDigest()
  const dirty = useProjectStore.getState().dirty
  expect(dirty, 'the display flag agrees with the live digest').toBe(live !== baseline)
  return { dirty, digest: live === baseline ? 'baseline' : 'changed' }
}

const NOT_CONTENT: [string, () => void][] = [
  ['select a node (setSelection)', () => g().setSelection('p', null)],
  ['select a node (a React Flow select change)', () => g().onNodesChange([{ type: 'select', id: 'p', selected: true }])],
  ['select, then deselect a node', () => {
    g().onNodesChange([{ type: 'select', id: 'p', selected: true }])
    settle()
    g().onNodesChange([{ type: 'select', id: 'p', selected: false }])
  }],
  ['select a line', () => g().setSelection(null, 'f')],
  ['select a frame', () => frames().selectFrame(frameId())],
  ['a node measured by React Flow', () => g().onNodesChange([{ type: 'dimensions', id: 'p', dimensions: { width: 120, height: 60 } }])],
]

/** a node dragged by the pointer: one history entry for the gesture */
function drag(id: string, x: number, y: number): void {
  g().beginNodeDrag()
  g().onNodesChange([{ type: 'position', id, position: { x: x - 20, y }, dragging: true }])
  g().onNodesChange([{ type: 'position', id, position: { x, y }, dragging: true }])
  g().onNodesChange([{ type: 'position', id, position: { x, y }, dragging: false }])
  g().endNodeDrag()
}

const CONTENT: [string, () => void][] = [
  ['drag a node', () => drag('p', 300, 40)],
  ["rename a node", () => g().updateNodeData('p', { label: 'Q' } as never)],
  ['add a node', () => g().addNodeAt('pool', { x: 0, y: 300 })],
  ['remove a node', () => g().removeNode('c')],
  ["change a line's flow", () => g().setEdgeData('f', { ...(g().edges.find((e) => e.id === 'f')!.data as object), flow: '2' } as never)],
  ['remove a line', () => g().removeEdge('a')],
  ['add a frame', () => frames().addFrame({ x: 600, y: 0, w: 200, h: 100 })],
  ['rename a frame', () => frames().renameFrame(frameId(), 'Area')],
  ["change a frame's colour", () => frames().setFrameColor(frameId(), 'sage')],
  ['remove a frame', () => frames().removeFrame(frameId())],
  ['import a data table', () => importTable(['key', 'name'], [['w1', 'Ember']], ['key', 'label'], 'Widgets')],
  ['rename a data table', () => expect(g().renameDataImportTable(parts().sourceTableId, 'Spares')).toEqual({ ok: true })],
  ['refresh a data table', () => refresh(parts(), [['key', 'cost'], ['p1', '6'], ['p2', '7'], ['p3', '9']], ['p3'])],
  ['set the kinds table', () => g().setKinds([{ name: 'water', conserved: false }] as never)],
  ['set the step length', () => g().setTime({ step: { value: 2, unit: 'h' } } as never)],
  ['set a timetable', () => g().setTimetables([PLAN] as never)],
  ['set a run rule', () => g().setRunRule('c', { tank: 'p', level: '5', band: '3', side: 'fill' } as never)],
  ['check the phases (takes the unchecked mark off)', () => expect(g().confirmPhasesChecked()).toBe(true)],
]

describe('#794 — the display dirty flag after each action, a project open', () => {
  it.each(NOT_CONTENT)('not content: %s — stays clean', (_name, act) => {
    act()
    expect(after()).toEqual({ dirty: false, digest: 'baseline' })
  })

  it.each(CONTENT)('content: %s — dirty', (_name, act) => {
    act()
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
  })

  it.each(CONTENT)('content: %s, then Undo — clean; then Redo — dirty', (_name, act) => {
    act()
    expect(after().dirty).toBe(true)
    nextEntry()
    g().undo()
    expect(after()).toEqual({ dirty: false, digest: 'baseline' })
    g().redo()
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
  })

  it('a content edit undone by hand (rename and rename back) is clean again', () => {
    g().updateNodeData('p', { label: 'Q' } as never)
    expect(after().dirty).toBe(true)
    nextEntry()
    g().updateNodeData('p', { label: 'P' } as never)
    expect(after()).toEqual({ dirty: false, digest: 'baseline' })
  })

  it('a selection after a content edit keeps it dirty; an Undo of the edit makes it clean', () => {
    drag('p', 300, 40)
    expect(after().dirty).toBe(true)
    nextEntry()
    g().onNodesChange([{ type: 'select', id: 'p', selected: true }])
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
    g().undo()
    expect(after()).toEqual({ dirty: false, digest: 'baseline' })
  })

  it('the autosave record is still written (the test storage is live)', () => {
    g().updateNodeData('p', { label: 'Q' } as never)
    vi.advanceTimersByTime(1000)
    expect(localStorage.getItem(STORAGE_KEY)).toContain('"Q"')
  })
})

// #794 — the display digest reuses the last full one when the JSON of everything but the
// data-import tables is equal and the tables are the same array. That holds only while the
// projection builds its `dataImports` part from the tables alone and no other part from them.
describe('#794 — the projection keeps the data-import tables apart', () => {
  it('with the tables: the rest is the projection without them, and their part is theirs alone', () => {
    const d = liveDocument()
    expect(d.dataImports?.length).toBe(1)
    const opts = { modelVersion: d.modelVersion }
    const whole = canonicalContent(d, opts)
    const { dataImports, ...rest } = whole
    expect(canonicalJson(rest as typeof whole)).toBe(canonicalJson(canonicalContent({ ...d, dataImports: undefined }, opts)))
    expect(dataImports).toEqual(canonicalContent({ nodes: [], edges: [], dataImports: d.dataImports }, opts).dataImports)
    // and the same rest with other tables gives other content only in that part
    const other = canonicalContent({ ...d, dataImports: [] }, opts)
    expect(canonicalJson(other)).toBe(canonicalJson(rest as typeof whole))
  })
})

// #794 — what each refresh hashes. The refresh runs 250 ms after a graph-store change and the
// autosave 400 ms after it, so a 300 ms step counts the refresh alone.
describe('#794 — the display refresh hashes the document only when its content changed', () => {
  /** hashes during `f` */
  const during = (f: () => void): number => {
    const before = hashes()
    f()
    return hashes() - before
  }

  it.each(NOT_CONTENT)('not content: %s — no hash, still clean', (_name, act) => {
    expect(during(() => { act(); settle() })).toBe(0)
    expect(useProjectStore.getState().dirty).toBe(false)
  })

  it.each(CONTENT)('content: %s — one hash, dirty', (_name, act) => {
    act()
    expect(during(settle)).toBe(1)
    expect(useProjectStore.getState().dirty).toBe(true)
  })

  it('Undo and Redo: one hash at the keypress, none in the refresh after it', () => {
    g().updateNodeData('p', { label: 'Q' } as never)
    settle()
    nextEntry()
    expect(during(() => g().undo())).toBe(1)
    expect(useProjectStore.getState().dirty).toBe(false)
    expect(during(settle)).toBe(0)
    expect(during(() => g().redo())).toBe(1)
    expect(useProjectStore.getState().dirty).toBe(true)
    expect(during(settle)).toBe(0)
  })

  it('a selection after a content edit: no hash, still dirty', () => {
    g().updateNodeData('p', { label: 'Q' } as never)
    settle()
    expect(during(() => { g().onNodesChange([{ type: 'select', id: 'p', selected: true }]); settle() })).toBe(0)
    expect(useProjectStore.getState().dirty).toBe(true)
  })

  it('a closed project forgets the last digest: reopening the same content hashes it again', () => {
    useProjectStore.getState().clear()
    const header = { projectId: 'proj_00000000000000000000000794', revisionId: 'rev_000000000000000000000000794', parentId: null, role: 'revision' as const, lineage: [], meta: { tool: 'test', createdAt: '2026-12-05T00:00:00.000Z' }, baselineDigest: baseline }
    expect(during(() => useProjectStore.getState()._setOpen(header))).toBe(1)
    expect(useProjectStore.getState().dirty).toBe(false)
    expect(during(() => { g().setSelection('p', null); settle() })).toBe(0)
  })

  it('Export decides on a full hash, even when the display has just computed one; the refresh after its commit reuses it', () => {
    g().updateNodeData('p', { label: 'Q' } as never)
    settle()
    let n = 100
    let plan: ReturnType<ReturnType<typeof useProjectStore.getState>['planRevision']> | undefined
    expect(during(() => { plan = useProjectStore.getState().planRevision({ now: '2026-12-05T01:00:00Z', mint: (k) => `${k}_${String(n++).padStart(26, '0')}` }) })).toBeGreaterThanOrEqual(1)
    if (!plan?.ok) throw new Error('the revision did not plan')
    expect(useProjectStore.getState().commitRevisionExport(plan.plan)).toBe('committed')
    expect(useProjectStore.getState().dirty).toBe(false)
    expect(during(settle)).toBe(0)
  })
})

// #794 — the display digest keeps the canonical text of each current data-import table object, so a
// content edit reads only the tables that are new to it. Every result stays the full digest (the
// `after()` check compares the flag with a digest computed in full).
describe('#794 — the display digest reads a data-import table only when it is a new object', () => {
  /** table reads and hashes during `f` */
  const during = (f: () => void): { reads: number; hashes: number } => {
    const r = tableReads()
    const h = hashes()
    f()
    return { reads: tableReads() - r, hashes: hashes() - h }
  }
  const edit = (label: string) => () => {
    g().updateNodeData('p', { label } as never)
    settle()
    nextEntry()
  }

  it('opening the project read the table once; content edits after it read no table and still hash once each', () => {
    // the fixture opens the project by exporting a first revision; the display check at its
    // commit is the first display digest, and it read the one table
    expect(vi.mocked(dataImportTableJson).mock.calls.filter(([e]) => e === tables()[0]).length).toBe(1)
    expect(during(edit('Q'))).toEqual({ reads: 0, hashes: 1 })
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
    expect(during(edit('R'))).toEqual({ reads: 0, hashes: 1 })
    expect(during(() => { drag('p', 300, 40); settle() })).toEqual({ reads: 0, hashes: 1 })
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
  })

  // only the current tables' texts are kept (not one per table object the undo history holds),
  // so Undo or Redo back to an earlier table object reads that table again, once
  it('a rename, a refresh or an import reads only the table it made; Undo and Redo read a table only when it was replaced', () => {
    const step = (f: () => void) => during(() => { f(); settle() }).reads
    edit('Q')()
    expect(step(() => expect(g().renameDataImportTable(parts().sourceTableId, 'Spares')).toEqual({ ok: true }))).toBe(1)
    nextEntry()
    expect(step(() => refresh(tables()[0], [['key', 'cost'], ['p1', '6'], ['p2', '7']], []))).toBe(1)
    nextEntry()
    expect(step(() => importTable(['key', 'name'], [['w1', 'Ember']], ['key', 'label'], 'Widgets'))).toBe(1)
    expect(after().dirty).toBe(true)
    nextEntry()
    expect(step(() => g().undo())).toBe(0) // the import: the refreshed table is still current
    expect(step(() => g().undo())).toBe(1) // the refresh: the renamed table again
    expect(step(() => g().undo())).toBe(1) // the rename: the first table again
    expect(after()).toEqual({ dirty: true, digest: 'changed' }) // the label edit is still there
    expect(step(() => g().undo())).toBe(0) // the label: no table changed
    expect(after()).toEqual({ dirty: false, digest: 'baseline' })
    expect(step(() => g().redo())).toBe(0)
    expect(step(() => g().redo())).toBe(1)
    expect(step(() => g().redo())).toBe(1)
    expect(step(() => g().redo())).toBe(1) // the import: the new table again, the refreshed one kept
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
  })

  it('renaming a table many times keeps no earlier table: Undo back to any of them reads it again', () => {
    edit('Q')()
    const id = parts().sourceTableId
    for (let i = 1; i <= 5; i++) {
      expect(during(() => { expect(g().renameDataImportTable(id, `Spares ${i}`)).toEqual({ ok: true }); settle() }).reads).toBe(1)
      nextEntry()
    }
    for (let i = 1; i <= 5; i++) expect(during(() => { g().undo(); settle() }).reads).toBe(1)
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
  })

  it('Export decides without the kept texts: its plan reads no table text and hashes in full', () => {
    edit('Q')()
    let n = 200
    const d = during(() => {
      const p = useProjectStore.getState().planRevision({ now: '2026-12-05T02:00:00Z', mint: (k) => `${k}_${String(n++).padStart(26, '0')}` })
      expect(p.ok).toBe(true)
    })
    expect(d.reads).toBe(0)
    expect(d.hashes).toBeGreaterThanOrEqual(1)
  })

  it('a closed project empties the kept texts: the next display digest reads the table again', () => {
    edit('Q')()
    edit('R')()
    useProjectStore.getState().clear()
    const header = { projectId: 'proj_00000000000000000000000794', revisionId: 'rev_000000000000000000000000794', parentId: null, role: 'revision' as const, lineage: [], meta: { tool: 'test', createdAt: '2026-12-05T00:00:00.000Z' }, baselineDigest: baseline }
    expect(during(() => useProjectStore.getState()._setOpen(header))).toEqual({ reads: 1, hashes: 1 })
    expect(after()).toEqual({ dirty: true, digest: 'changed' })
  })
})
