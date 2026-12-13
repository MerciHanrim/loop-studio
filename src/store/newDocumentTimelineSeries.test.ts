import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../model/serialize'
import type { LoopEdge, LoopNode } from '../model/types'
import { sessionLock } from '../storage/sessionLock'
import { storageSession } from '../storage/storagePort'
import { FakeChannel, FakeLocks, holdAsOtherTab, settle } from '../test/fakeLocks'
import { useGraphStore } from './graphStore'
import { recommendedRunConfigForExport, useMcStore } from './mcStore'
import { useProjectStore } from './projectStore'
import { deleteWorkData, switchToTemporary } from './sessionActions'
import { useSessionStore } from './sessionStore'
import { useSimStore } from './simStore'

// #878 (reviewer's decision, 2026-12-13) — a NEW, empty document shows the automatic Timeline series
// choice: File ▸ New, "Delete work data" (personal session) and a temporary session started empty all
// go through `graphStore.newGraph`, which puts BOTH copies back — the one the chart draws
// (`simStore.timelineSeries`) and the one the autosave record and an Export carry — with no write of
// its own (`docs/timeline-series-contract.md` §3.2). Until #878 every one of them kept the previous
// document's `["p1"]` or `"all"`. Paths that keep the document, and documents that bring their own
// choice, are the controls.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

const NODES = [
  { id: 'p1', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'P1', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  { id: 'p2', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'P2', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
] as unknown as LoopNode[]
const EDGES = [] as LoopEdge[]

let mem: MemStorage
let locks: FakeLocks
const graph = () => useGraphStore.getState()
const sim = () => useSimStore.getState()
const record = () => {
  const raw = mem.getItem(STORAGE_KEY)
  return raw ? JSON.parse(raw) : null
}
/** every graph-record write while `fn` runs and the debounced save after it lands */
function writesDuring(fn: () => void): Array<Record<string, unknown>> {
  const spy = vi.spyOn(mem, 'setItem')
  fn()
  vi.advanceTimersByTime(400)
  const out = spy.mock.calls.filter(([k]) => k === STORAGE_KEY).map(([, v]) => JSON.parse(v as string))
  spy.mockRestore()
  return out
}
const loadTwoPools = () => graph().loadDoc({ nodes: NODES, edges: EDGES }, { mode: 'document-boundary', canvasLocked: false })

/** the previous document's choices the paths must not carry over */
const CHOICES = [
  { label: 'an explicit list', set: ['p1'] as string[] | 'all', want: ['p1'] },
  { label: '"all"', set: 'all' as const, want: 'all' },
]

beforeEach(async () => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.useFakeTimers()
  useMcStore.getState().clear()
  graph().newGraph()
  vi.runAllTimers()
  mem.m.clear()
  storageSession.use('personal')
  useSessionStore.getState().sync()
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
  locks = new FakeLocks()
  vi.stubGlobal('navigator', { locks })
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  sessionLock.__resetForTests()
  await sessionLock.start()
  loadTwoPools()
  useMcStore.getState().applyRecommended({})
  vi.runAllTimers()
})
afterEach(() => {
  sessionLock.__resetForTests()
  FakeChannel.closeAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('#878 — the three ways to a new, empty document reset the series choice', () => {
  it.each(CHOICES)('File ▸ New after $label: automatic in the app, no field in any write, none in an Export', ({ set, want }) => {
    sim().setTimelineSeries(set)
    expect(sim().timelineSeries).toEqual(want)
    expect(record().recommendedRunConfig.timelineSeries).toEqual(want) // the user setter wrote it at once

    const writes = writesDuring(() => graph().newGraph())
    expect(graph().nodes).toHaveLength(0)
    expect(sim().timelineSeries).toBe('auto')
    expect(writes.length).toBeGreaterThan(0)
    for (const w of writes) expect(w).not.toHaveProperty('recommendedRunConfig')
    expect(record()).not.toHaveProperty('recommendedRunConfig')
    expect(recommendedRunConfigForExport()).not.toHaveProperty('timelineSeries')
  })

  it.each(CHOICES)('Delete work data (personal session) after $label: automatic, and the emptied record has no field', async ({ set }) => {
    sim().setTimelineSeries(set)
    expect(await deleteWorkData().outcome).toBe('done')
    vi.advanceTimersByTime(400)
    expect(graph().nodes).toHaveLength(0)
    expect(sim().timelineSeries).toBe('auto')
    expect(record()).not.toHaveProperty('recommendedRunConfig')
    expect(recommendedRunConfigForExport()).not.toHaveProperty('timelineSeries')
  })

  it.each(CHOICES)('a temporary session started EMPTY after $label: automatic, no field', ({ set }) => {
    sim().setTimelineSeries(set)
    switchToTemporary(false)
    vi.advanceTimersByTime(400)
    expect(graph().nodes).toHaveLength(0)
    expect(sim().timelineSeries).toBe('auto')
    expect(recommendedRunConfigForExport()).not.toHaveProperty('timelineSeries')
  })

  it('with a Project open, the boundary\'s immediate write (projectStore.clear) already has no field either', () => {
    sim().setTimelineSeries('all')
    useProjectStore.setState({ open: { header: { id: 'r1' } } as never, dirty: false })
    const writes = writesDuring(() => graph().newGraph())
    expect(useProjectStore.getState().open).toBeNull()
    expect(writes.length).toBeGreaterThan(0)
    for (const w of writes) expect(w).not.toHaveProperty('recommendedRunConfig')
  })
})

describe('#878 — the reset cannot bring the old value back', () => {
  it('two News in a row stay automatic; the reset itself adds no write beyond New\'s own', () => {
    sim().setTimelineSeries('all')
    const twice = writesDuring(() => {
      graph().newGraph()
      graph().newGraph()
    })
    expect(sim().timelineSeries).toBe('auto')
    for (const w of twice) expect(w).not.toHaveProperty('recommendedRunConfig')
    // from the same two-Pool document: New after "all" writes exactly as often as New after automatic
    loadTwoPools()
    vi.advanceTimersByTime(400)
    const fromAuto = writesDuring(() => graph().newGraph()).length
    loadTwoPools()
    sim().setTimelineSeries('all') // the user setter's own immediate write lands before the count starts
    vi.advanceTimersByTime(400)
    const fromAll = writesDuring(() => graph().newGraph()).length
    expect(fromAuto).toBeGreaterThan(0)
    expect(fromAll).toBe(fromAuto)
  })

  it('the next choice in the new document is stored normally (the sink does not pin automatic)', () => {
    sim().setTimelineSeries(['p1'])
    graph().newGraph()
    loadTwoPools()
    sim().setTimelineSeries(['p2'])
    vi.advanceTimersByTime(400)
    expect(sim().timelineSeries).toEqual(['p2'])
    expect(record().recommendedRunConfig.timelineSeries).toEqual(['p2'])
  })

  it('a later reload reads automatic (the record the boot reads has no field)', () => {
    sim().setTimelineSeries('all')
    graph().newGraph()
    vi.advanceTimersByTime(400)
    const raw = mem.getItem(STORAGE_KEY)!
    expect(JSON.parse(raw)).not.toHaveProperty('recommendedRunConfig')
  })
})

describe('#878 controls — paths that keep the document, and documents that bring their own choice', () => {
  it('a temporary session that CARRIES the document keeps the choice', () => {
    sim().setTimelineSeries('all')
    switchToTemporary(true)
    vi.advanceTimersByTime(400)
    expect(graph().nodes).toHaveLength(2)
    expect(sim().timelineSeries).toBe('all')
    expect(recommendedRunConfigForExport().timelineSeries).toBe('all')
  })

  it('Delete work data in a temporary session with nothing stored keeps the open document and its choice', async () => {
    switchToTemporary(true)
    sim().setTimelineSeries(['p1'])
    expect(await deleteWorkData().outcome).toBe('done')
    expect(graph().nodes).toHaveLength(2)
    expect(sim().timelineSeries).toEqual(['p1'])
  })

  it('Delete work data cancelled while another tab holds on changes nothing: the document and its choice stay', async () => {
    sim().setTimelineSeries('all')
    const otherTab = holdAsOtherTab(locks, 'loop-studio:session', 'shared')
    await otherTab.granted
    const d = deleteWorkData()
    await settle()
    d.cancel()
    expect(await d.outcome).toBe('cancelled')
    await settle()
    expect(graph().nodes).toHaveLength(2)
    expect(sim().timelineSeries).toBe('all')
    expect(recommendedRunConfigForExport().timelineSeries).toBe('all')
  })

  it('a file with its own choice still brings it, and a file without one still means automatic', () => {
    sim().setTimelineSeries('all')
    loadTwoPools()
    useMcStore.getState().applyRecommended({ timelineSeries: ['p2'] })
    expect(sim().timelineSeries).toEqual(['p2'])
    sim().setTimelineSeries('all')
    loadTwoPools()
    useMcStore.getState().applyRecommended({})
    expect(sim().timelineSeries).toBe('auto')
  })

  it('New after a file\'s choice resets it too, and a file opened after New brings its own', () => {
    useMcStore.getState().applyRecommended({ timelineSeries: 'all' })
    graph().newGraph()
    expect(sim().timelineSeries).toBe('auto')
    loadTwoPools()
    useMcStore.getState().applyRecommended({ timelineSeries: ['p1'] })
    vi.advanceTimersByTime(400)
    expect(sim().timelineSeries).toEqual(['p1'])
    expect(record().recommendedRunConfig.timelineSeries).toEqual(['p1'])
  })
})
