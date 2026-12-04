import { beforeEach, describe, expect, it, vi } from 'vitest'
import coffeeBatch from '../../examples/coffee-roasting-batch.json?raw'
import { STORAGE_KEY } from '../model/serialize'

// #637 — what the four stores that read the autosave record at boot (graphStore,
// dataImportStore, frameStore, projectStore) start from. Written on main before
// the change, so the same expectations hold before and after it: a readable
// record (graph, model version, kinds, time, timetables, phases, frames, tables,
// project header, Timeline series), no record, an unreadable record (held), a
// storage read the browser refuses, a temporary session, and a proposal header
// (dropped, with its notice). The record itself must be what it was after the
// boot (the proposal drop rewrites it without the header, at once). The one
// change #637 made here: the stores read the record once, not once each.

class MemStorage {
  m = new Map<string, string>()
  /** reads of the work record, counted from `boot()` on */
  reads = 0
  refuse = false
  getItem(k: string) {
    if (k === STORAGE_KEY) {
      this.reads++
      if (this.refuse) throw new Error('blocked')
    }
    return this.m.has(k) ? this.m.get(k)! : null
  }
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

/** the stores of a fresh module graph, started over `text` (null: no record) */
async function boot(text: string | null, mode: 'personal' | 'temporary' = 'personal') {
  if (text === null) mem.removeItem(STORAGE_KEY)
  else mem.setItem(STORAGE_KEY, text)
  vi.resetModules()
  const port = await import('../storage/storagePort')
  port.storageSession.use(mode)
  mem.reads = 0
  const g = await import('./graphStore')
  const p = await import('./projectStore')
  const d = await import('./dataImportStore')
  const f = await import('./frameStore')
  const s = await import('./simStore')
  return { g, p, d, f, s, port, reads: mem.reads }
}
type Booted = Awaited<ReturnType<typeof boot>>

/** what the stores hold, as far as the record decides it */
function held(b: Booted) {
  const g = b.g.useGraphStore.getState()
  const p = b.p.useProjectStore.getState()
  return {
    nodes: g.nodes,
    edges: g.edges,
    modelVersion: g.modelVersion,
    kinds: g.kinds,
    time: g.time,
    timetables: g.timetables,
    phases: g.phases,
    recordLabels: g.recordLabels,
    frames: b.f.useFrameStore.getState().frames,
    tables: b.d.useDataImportStore.getState().tables,
    open: p.open,
    dirty: p.dirty,
    bootNotice: p.bootNotice,
    timelineSeries: b.s.useSimStore.getState().timelineSeries,
  }
}

const TABLE = {
  sourceTableId: 'table_0',
  label: 'Table 0',
  columns: [
    { sourceColumnId: 't0_key', role: 'key', header: 'Key' },
    { sourceColumnId: 't0_n0', role: 'number', header: 'Number 0' },
    { sourceColumnId: 't0_l0', role: 'label', header: 'Label 0' },
  ],
  rows: [0, 1, 2].map((r) => ({ sourceKey: `key_${r}`, number: { t0_n0: r * 7 }, label: { t0_l0: `Row ${r}` }, foreignKey: {} })),
}

let seq = 0
const mint = (p: 'proj' | 'rev') => `${p}_${String(seq++).padStart(26, '0')}`

/** a record with every part the four stores read: built in the app, as the autosave writes it */
async function fullRecord() {
  const b = await boot(null)
  b.g.useGraphStore.getState().loadJSON(coffeeBatch)
  b.f.useFrameStore.getState().addFrame({ x: 0, y: 0, w: 400, h: 300 })
  b.d.useDataImportStore.getState().loadTables([TABLE] as never)
  const plan = b.p.useProjectStore.getState().planRevision({ now: '2026-12-05T00:00:00Z', mint })
  if (!plan.ok) throw new Error('planRevision')
  expect(b.p.useProjectStore.getState().commitRevisionExport(plan.plan)).toBe('committed')
  const first = b.g.useGraphStore.getState().nodes[0].id
  b.s.useSimStore.getState().setTimelineSeries([first])
  b.g.flushAutosave()
  const text = mem.getItem(STORAGE_KEY)!
  return { text, live: held(b), first }
}

describe('#637 — what the stores boot from the autosave record', () => {
  it('a readable record: every part comes back as it was written, and the record is unchanged', async () => {
    const { text, live, first } = await fullRecord()
    const doc = JSON.parse(text) as { frames?: unknown[]; dataImports?: unknown[]; project?: { role?: string }; phases?: unknown[]; timetables?: unknown[]; kinds?: unknown[] }
    // the record does carry every part (else the comparison below proves nothing)
    expect(doc.frames).toHaveLength((JSON.parse(coffeeBatch) as { frames: unknown[] }).frames.length + 1) // the file's + one added
    expect(doc.dataImports).toHaveLength(1)
    expect(doc.project?.role).toBe('revision')
    expect(doc.phases?.length).toBeGreaterThan(0)
    expect(doc.timetables?.length).toBeGreaterThan(0)
    expect(doc.kinds?.length).toBeGreaterThan(0)

    const b = await boot(text)
    const now = held(b)
    expect(now.open).not.toBeNull()
    expect(now.timelineSeries).toEqual([first])
    expect(now).toEqual(live)
    expect(b.port.storageSession.isWorkHeld()).toBe(false)
    expect(mem.getItem(STORAGE_KEY)).toBe(text)
    // #637 — once for the four stores (4 on main: one per store)
    expect(b.reads, 'reads of the record while the stores start').toBe(1)
  })

  it('no record: the sample, no frames, no tables, no header; nothing written', async () => {
    const b = await boot(null)
    const now = held(b)
    expect(b.g.useGraphStore.getState().pristineSample).toBe(true)
    expect(now.nodes.length).toBeGreaterThan(0)
    expect(now).toMatchObject({ frames: [], tables: [], open: null, dirty: false, bootNotice: null, timelineSeries: 'auto' })
    expect(b.port.storageSession.isWorkHeld()).toBe(false)
    expect(mem.getItem(STORAGE_KEY)).toBeNull()
    expect(b.reads).toBe(1)
  })

  it('an unreadable record: held, the sample, no frames, no tables, no header; the record byte-identical', async () => {
    const text = JSON.stringify({ schema: 'loop-studio/graph/99', version: 1, nodes: [], edges: [] })
    const b = await boot(text)
    expect(b.port.storageSession.isWorkHeld()).toBe(true)
    expect(b.g.useGraphStore.getState().pristineSample).toBe(true)
    expect(held(b)).toMatchObject({ frames: [], tables: [], open: null, bootNotice: null, timelineSeries: 'auto' })
    expect(mem.getItem(STORAGE_KEY)).toBe(text)
    expect(b.reads).toBe(1)
  })

  it('a storage read the browser refuses: the sample, not held, nothing thrown', async () => {
    const { text } = await fullRecord()
    mem.refuse = true
    const b = await boot(text)
    expect(b.port.storageSession.isWorkHeld()).toBe(false)
    expect(b.g.useGraphStore.getState().pristineSample).toBe(true)
    expect(held(b)).toMatchObject({ frames: [], tables: [], open: null, bootNotice: null, timelineSeries: 'auto' })
    mem.refuse = false
    expect(mem.getItem(STORAGE_KEY)).toBe(text)
  })

  it('a temporary session: the browser record is not read; the sample; the record unchanged', async () => {
    const { text } = await fullRecord()
    const b = await boot(text, 'temporary')
    expect(b.reads).toBe(0)
    expect(b.g.useGraphStore.getState().pristineSample).toBe(true)
    expect(held(b)).toMatchObject({ frames: [], tables: [], open: null, bootNotice: null, timelineSeries: 'auto' })
    expect(mem.getItem(STORAGE_KEY)).toBe(text)
  })

  it('a proposal header: dropped with its notice, the graph kept; the record rewritten at once without the header', async () => {
    const { text, live } = await fullRecord()
    const doc = JSON.parse(text) as { project: Record<string, unknown> }
    const proposal = JSON.stringify({ ...doc, project: { ...doc.project, role: 'proposal' } })
    const b = await boot(proposal)
    const now = held(b)
    expect(now).toEqual({ ...live, open: null, dirty: false, bootNotice: 'proposalReboot' })
    const after = JSON.parse(mem.getItem(STORAGE_KEY)!) as Record<string, unknown>
    expect(after.project).toBeUndefined()
    const { project: _dropped, ...rest } = JSON.parse(proposal) as Record<string, unknown>
    expect(after).toEqual(rest)
  })
})
