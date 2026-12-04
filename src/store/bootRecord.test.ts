import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import coffeeBatch from '../../examples/coffee-roasting-batch.json?raw'
import { STORAGE_KEY } from '../model/serialize'

// #637 — the record the stores start from is read once and shared (bootRecord.ts).
// Three things hold it to that:
//  - its readers are exactly the four boot sites; a new caller (an open, a save,
//    a later read of storage) fails here, because the result is the record as it
//    was at boot, not the record now;
//  - no store changes the shared document: with it deep-frozen, the stores boot
//    to the same state and ordinary edits after the boot still work;
//  - it is kept for the session: a later call returns the boot result, even when
//    the record has changed since.

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}
let mem: MemStorage
beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.doUnmock('./bootRecord')
})

function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x)
    for (const v of Object.values(x)) deepFreeze(v)
  }
  return x
}

async function boot(text: string | null) {
  if (text === null) mem.removeItem(STORAGE_KEY)
  else mem.setItem(STORAGE_KEY, text)
  vi.resetModules()
  const port = await import('../storage/storagePort')
  port.storageSession.use('personal')
  const g = await import('./graphStore')
  const p = await import('./projectStore')
  const d = await import('./dataImportStore')
  const f = await import('./frameStore')
  const r = await import('./bootRecord')
  return { g, p, d, f, r }
}

/** a record with a graph, frames, a table and a project header, as the autosave writes it */
async function record(): Promise<string> {
  const b = await boot(null)
  b.g.useGraphStore.getState().loadJSON(coffeeBatch)
  b.f.useFrameStore.getState().addFrame({ x: 0, y: 0, w: 400, h: 300 })
  b.d.useDataImportStore.getState().loadTables([
    { sourceTableId: 'table_0', label: 'Table 0', columns: [{ sourceColumnId: 't0_key', role: 'key', header: 'Key' }], rows: [{ sourceKey: 'k', number: {}, label: {}, foreignKey: {} }] },
  ] as never)
  let n = 0
  const plan = b.p.useProjectStore.getState().planRevision({ now: '2026-12-05T00:00:00Z', mint: (k) => `${k}_${String(n++).padStart(26, '0')}` })
  if (!plan.ok) throw new Error('planRevision')
  b.p.useProjectStore.getState().commitRevisionExport(plan.plan)
  b.g.flushAutosave()
  return mem.getItem(STORAGE_KEY)!
}

const stateOf = (b: Awaited<ReturnType<typeof boot>>) => {
  const g = b.g.useGraphStore.getState()
  return {
    nodes: g.nodes,
    edges: g.edges,
    kinds: g.kinds,
    time: g.time,
    timetables: g.timetables,
    phases: g.phases,
    frames: b.f.useFrameStore.getState().frames,
    tables: b.d.useDataImportStore.getState().tables,
    open: b.p.useProjectStore.getState().open,
  }
}

describe('#637 — the boot record', () => {
  it('is read by the four boot sites only: graphStore (its creation and bootProjectHeader), dataImportStore, frameStore', () => {
    const calls: Record<string, number> = {}
    const loads: Record<string, number> = {}
    for (const [path, text] of Object.entries(SOURCES)) {
      const c = (text.match(/\bbootRecord\(/g) ?? []).length - (text.match(/\bfunction bootRecord\(/g) ?? []).length
      if (c > 0) calls[path] = c
      const l = (text.match(/\bloadFromStorage\(/g) ?? []).length - (text.match(/\bfunction loadFromStorage\(/g) ?? []).length
      if (l > 0) loads[path] = l
    }
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100) // the glob did read the sources
    expect(calls).toEqual({ './graphStore.ts': 2, './dataImportStore.ts': 1, './frameStore.ts': 1 })
    // the record is read for the stores in one place; everything else reads storage on its own terms
    expect(loads).toEqual({ './bootRecord.ts': 1 })
  })

  it('is shared without being changed: deep-frozen, the stores boot to the same state, and edits after the boot work', async () => {
    const text = await record()
    const plain = stateOf(await boot(text))
    let frozenReads = 0
    vi.doMock('./bootRecord', async (importOriginal) => {
      const m = await importOriginal<typeof import('./bootRecord')>()
      return { bootRecord: () => (frozenReads++, deepFreeze(m.bootRecord())) }
    })
    const b = await boot(text)
    // the four boot sites did take the frozen document (graphStore twice, dataImportStore, frameStore)
    expect(frozenReads).toBe(4)
    expect(Object.isFrozen(b.r.bootRecord()!.frames)).toBe(true)
    expect(stateOf(b)).toEqual(plain)
    b.g.useGraphStore.getState().addNodeAt('pool', { x: 900, y: 0 })
    b.f.useFrameStore.getState().addFrame({ x: 900, y: 0, w: 100, h: 100 })
    b.d.useDataImportStore.getState().loadTables([])
    b.g.flushAutosave()
    expect(b.g.useGraphStore.getState().nodes).toHaveLength(plain.nodes.length + 1)
    expect(b.f.useFrameStore.getState().frames).toHaveLength(plain.frames.length + 1)
    expect(b.d.useDataImportStore.getState().tables).toEqual([])
    expect((JSON.parse(mem.getItem(STORAGE_KEY)!) as { nodes: unknown[] }).nodes).toHaveLength(plain.nodes.length + 1)
  })

  it('is kept for the session: a later call gives the boot result, not the record now', async () => {
    const text = await record()
    const b = await boot(text)
    const first = b.r.bootRecord()
    mem.setItem(STORAGE_KEY, JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [], edges: [] })) // another tab
    expect(b.r.bootRecord()).toBe(first)
    expect(first!.nodes.length).toBeGreaterThan(0)
  })
})
