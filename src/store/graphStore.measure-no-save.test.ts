import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../model/serialize'
import './editPolicy'
import { useGraphStore } from './graphStore'
import { useUiStore } from './uiStore'

// #974 (Lumi, 2026-12-15: E1) — a size measurement or a selection changes nothing the work record holds (node sizes
// and `selected` are not written), so it schedules no save: opening the app, which measures every node, writes
// nothing. A batch that also carries a real change is saved as before. A scheduled save is the 400 ms timer of
// `persist()`; each case counts those timers, and the mixed cases also read the record after the timer.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v))
  }
  removeItem(k: string) {
    this.m.delete(k)
  }
  clear() {
    this.m.clear()
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null
  }
  get length() {
    return this.m.size
  }
}
let mem: MemStorage

const S = () => useGraphStore.getState()
const stored = () => JSON.parse(mem.getItem(STORAGE_KEY)!) as { nodes: { id: string; position: { x: number; y: number } }[]; edges: { id: string }[] }

/** the 400 ms save timers `persist()` starts while `fn` runs */
function savesScheduledBy(fn: () => void): number {
  const spy = vi.spyOn(globalThis, 'setTimeout')
  try {
    fn()
    return spy.mock.calls.filter((c) => c[1] === 400).length
  } finally {
    spy.mockRestore()
  }
}

let a = ''
let b = ''
let edge = ''
beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.useFakeTimers()
  useUiStore.getState().setCanvasLocked(false)
  S().newGraph()
  S().addNodeAt('source', { x: 0, y: 0 })
  S().addNodeAt('pool', { x: 320, y: 0 })
  ;[a, b] = S().nodes.map((n) => n.id)
  S().onConnect({ source: a, target: b, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
  edge = S().edges[0].id
  vi.runAllTimers() // land the setup's own save
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useUiStore.getState().setCanvasLocked(false)
})

const dims = (id: string, width = 120) => ({ type: 'dimensions' as const, id, dimensions: { width, height: 56 } })

describe('#974 — a size measurement or a selection schedules no save', () => {
  it('the first measurement of every node (what opening the app sends) schedules none', () => {
    expect(savesScheduledBy(() => S().onNodesChange([dims(a), dims(b)]))).toBe(0)
  })

  it('a node selection, and a `replace` that only flips `selected`, schedule none', () => {
    expect(savesScheduledBy(() => S().onNodesChange([{ type: 'select', id: a, selected: true }]))).toBe(0)
    const n = S().nodes.find((x) => x.id === b)!
    expect(savesScheduledBy(() => S().onNodesChange([{ type: 'replace', id: b, item: { ...n, selected: true } }]))).toBe(0)
    expect(S().nodes.find((x) => x.id === b)!.selected).toBe(true) // the selection itself still applies
  })

  it('a connection selection schedules none', () => {
    expect(savesScheduledBy(() => S().onEdgesChange([{ type: 'select', id: edge, selected: true }]))).toBe(0)
    expect(S().edges[0].selected).toBe(true)
  })

  it('with the edit lock on, a measurement and a selection still apply and schedule none', () => {
    useUiStore.getState().setCanvasLocked(true)
    expect(savesScheduledBy(() => S().onNodesChange([dims(a, 200), { type: 'select', id: a, selected: true }]))).toBe(0)
    expect(S().nodes.find((x) => x.id === a)!.selected).toBe(true)
  })
})

describe('#974 — a batch with a real change is saved, the measurement in it included', () => {
  it('a move in the same batch as a measurement and a selection: one save, and the record has the move', () => {
    expect(
      savesScheduledBy(() =>
        S().onNodesChange([dims(a), { type: 'select', id: a, selected: true }, { type: 'position', id: a, position: { x: 48, y: 32 }, dragging: false }]),
      ),
    ).toBe(1)
    vi.advanceTimersByTime(400)
    expect(stored().nodes.find((n) => n.id === a)!.position).toEqual(S().nodes.find((n) => n.id === a)!.position)
    expect(S().nodes.find((n) => n.id === a)!.position).not.toEqual({ x: 0, y: 0 })
  })

  it('a node removal in the same batch as a selection: saved, and the record has lost the node', () => {
    expect(savesScheduledBy(() => S().onNodesChange([{ type: 'select', id: b, selected: true }, { type: 'remove', id: a }]))).toBe(1)
    vi.advanceTimersByTime(400)
    expect(stored().nodes.map((n) => n.id)).toEqual([b])
  })

  it('a connection removal in the same batch as a selection: saved, and the record has lost the connection', () => {
    expect(savesScheduledBy(() => S().onEdgesChange([{ type: 'select', id: edge, selected: true }, { type: 'remove', id: edge }]))).toBe(1)
    vi.advanceTimersByTime(400)
    expect(stored().edges).toEqual([])
  })

  it('a save already waiting is not dropped by a measurement that follows it', () => {
    S().onNodesChange([{ type: 'position', id: b, position: { x: 400, y: 64 }, dragging: false }])
    S().onNodesChange([dims(b, 240)])
    vi.advanceTimersByTime(400)
    expect(stored().nodes.find((n) => n.id === b)!.position).toEqual(S().nodes.find((n) => n.id === b)!.position)
  })
})
