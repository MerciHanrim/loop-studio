import { beforeEach, describe, expect, it } from 'vitest'
import './editPolicy'
import { useGraphStore } from './graphStore'
import { useFrameStore } from './frameStore'
import { useUiStore } from './uiStore'
import { nodeOnGrid } from '../model/layout/grid'
import { deserialize, LAYOUT_VERSION, serialize } from '../model/serialize'
import { convertLayout, coveredBeforeConversion, heldBeforeConversion } from './layoutConvert'
import { canonicalBox } from '../components/nodes/canonicalBox'
import type { LoopNode } from '../model/types'

// issue #344 §DL2.10 — Tidy to grid; #645 (owner's decision, 2026-12-02) — a
// pre-grid document opens with its positions as written (the one-time
// conversion of §DL2.8 is gone)

const g = () => useGraphStore.getState()
const pool = (id: string, x: number, y: number) =>
  ({ id, type: 'pool', position: { x, y }, data: { kind: 'pool', label: id, initial: 0, capacity: null, mode: 'pullAny', activation: 'passive' } }) as never
const flow = (id: string, s: string, t: string) =>
  ({ id, source: s, target: t, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1' } }) as never

/** a file as written before the grid: no `layoutVersion` */
const legacyFile = (): string => {
  const doc = JSON.parse(serialize({ nodes: [pool('a', 3, 7), pool('b', 205, 11), pool('c', 418, 260.4)], edges: [flow('e1', 'a', 'b'), flow('e2', 'b', 'c')] }))
  delete doc.layoutVersion
  return JSON.stringify(doc)
}

beforeEach(() => {
  useUiStore.getState().setCanvasLocked(false)
  g().newGraph()
})

describe('layoutVersion in the file', () => {
  it('is written on every save, and an older file reads as 0', () => {
    expect(JSON.parse(serialize({ nodes: [], edges: [] })).layoutVersion).toBe(LAYOUT_VERSION)
    expect(deserialize(legacyFile()).layoutVersion).toBe(0)
    expect(deserialize(serialize({ nodes: [], edges: [] })).layoutVersion).toBe(LAYOUT_VERSION)
  })
})

describe('a pre-grid document (#645)', () => {
  const routeOf = (id: string) => (g().edges.find((e) => e.id === id)!.data as { route?: string }).route

  it('opens with its positions as written, with no undo entry', () => {
    g().loadJSON(legacyFile())
    expect(g().nodes.map((n) => n.position)).toEqual([{ x: 3, y: 7 }, { x: 205, y: 11 }, { x: 418, y: 260.4 }])
    expect(g().canUndo).toBe(false)
  })

  it('keeps an absent route: its connections are still curves', () => {
    g().loadJSON(legacyFile())
    expect(routeOf('e1')).toBeUndefined()
    expect(routeOf('e2')).toBeUndefined()
  })

  it('is saved with the current layoutVersion and otherwise as it was read (the intended change)', () => {
    g().loadJSON(legacyFile())
    const saved = JSON.parse(serialize({ nodes: g().nodes, edges: g().edges })) as { layoutVersion: number; nodes: unknown[]; edges: unknown[] }
    expect(saved.layoutVersion).toBe(LAYOUT_VERSION)
    const read = JSON.parse(legacyFile()) as { nodes: unknown[]; edges: unknown[] }
    expect(saved.nodes).toEqual(read.nodes)
    expect(saved.edges).toEqual(read.edges)
  })

  it('is re-placed only by Tidy to grid, as one undo step', () => {
    g().loadJSON(legacyFile())
    expect(g().tidyToGrid()).toBe(3)
    for (const n of g().nodes) expect(nodeOnGrid(n.position)).toBe(true)
    expect(g().canUndo).toBe(true)
  })

  it('a Template is never moved (loadGraph)', () => {
    g().loadGraph({ nodes: [pool('t', 3, 7)], edges: [] }, { canvasLocked: false })
    expect(g().nodes[0].position).toEqual({ x: 3, y: 7 })
  })
})

describe('the re-placement (convertLayout)', () => {
  it('is deterministic and idempotent', () => {
    const d = deserialize(legacyFile())
    const a = convertLayout({ nodes: d.nodes, edges: d.edges, frames: [] })
    const b = convertLayout({ nodes: d.nodes, edges: d.edges, frames: [] })
    expect(JSON.stringify(b)).toBe(JSON.stringify(a))
    const again = convertLayout(a)
    expect(again.nodes.map((n) => n.position)).toEqual(a.nodes.map((n) => n.position))
  })
})

describe("Tidy to grid keeps a saved frame's members", () => {
  const conv = (id: string, x: number, y: number) =>
    ({ id, type: 'converter', position: { x, y }, data: { kind: 'converter', label: 'Gekaufte Nahrung (Einheiten)', mode: 'pullAny' } }) as unknown as LoopNode
  /** the current box of the Converter used below */
  const W = canonicalBox(conv('x', 0, 0)).w
  const frame = { id: 'f', label: 'F', rect: { x: 0, y: 0, w: 24 + W + 24, h: 120 } }
  const inside = (n: { position: { x: number; y: number } }, w: number, h: number, r: { x: number; y: number; w: number; h: number }) =>
    n.position.x >= r.x && n.position.y >= r.y && n.position.x + w <= r.x + r.w && n.position.y + h <= r.y + r.h

  it('decides membership by the current boxes: a member fully inside stays whole inside', () => {
    const doc = { nodes: [conv('c', 24, 24)], edges: [], frames: [frame] }
    expect(heldBeforeConversion(doc)).toEqual({ f: ['c'] })
    const t = convertLayout(doc)
    expect(inside(t.nodes[0], canonicalBox(t.nodes[0]).w, canonicalBox(t.nodes[0]).h, t.frames![0].rect)).toBe(true)
  })

  it('a node that only reached into the frame is not held, but the frame now covers it (its centre was inside)', () => {
    // the centre 10 px inside the right side, the box beyond it
    const doc = { nodes: [conv('c', frame.rect.w - W / 2 - 10, 24)], edges: [], frames: [frame] }
    expect(heldBeforeConversion(doc)).toEqual({ f: [] })
    expect(coveredBeforeConversion(doc)).toEqual({ f: ['c'] })
    const t = convertLayout(doc)
    expect(inside(t.nodes[0], canonicalBox(t.nodes[0]).w, canonicalBox(t.nodes[0]).h, t.frames![0].rect)).toBe(true)
  })

  it('a node whose centre was outside stays outside: the frame is not grown for it', () => {
    // the centre 10 px outside the right side
    const doc = { nodes: [conv('a', 24, 24), conv('c', frame.rect.w - W / 2 + 10, 24)], edges: [], frames: [frame] }
    expect(coveredBeforeConversion(doc)).toEqual({ f: ['a'] })
    const t = convertLayout(doc)
    const c = t.nodes.find((n) => n.id === 'c')!
    expect(t.frames![0].rect.x + t.frames![0].rect.w).toBeLessThanOrEqual(c.position.x)
  })

  it('keeps every frame side at least 24 px from the nodes it shows, and its own padding where it had more', () => {
    const doc = { nodes: [conv('c', 64, 40)], edges: [], frames: [{ ...frame, rect: { x: 0, y: 0, w: 64 + W + 160, h: 160 } }] }
    const t = convertLayout(doc)
    const r = t.frames![0].rect
    const n = t.nodes[0]
    const b = canonicalBox(n)
    expect(n.position.x - r.x).toBeGreaterThanOrEqual(64 - 16) // its 64 px, give or take the grid
    expect(r.x + r.w - (n.position.x + b.w)).toBeGreaterThanOrEqual(24)
    expect(r.y + r.h - (n.position.y + b.h)).toBeGreaterThanOrEqual(24)
  })

  it('keeps the 48 x 32 clearance between nodes', () => {
    const doc = { nodes: [conv('a', 0, 0), conv('b', 200, 0)], edges: [], frames: [] }
    const [a, b] = convertLayout(doc).nodes
    expect(b.position.x - (a.position.x + canonicalBox(a).w)).toBeGreaterThanOrEqual(48)
  })
})

describe('routes', () => {
  const routeOf = (id: string) => (g().edges.find((e) => e.id === id)!.data as { route?: string }).route

  it('a CURRENT document keeps an absent route: it is still a curve', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 0, 4), pool('b', 208, 4)], edges: [flow('e1', 'a', 'b')] }))
    expect(routeOf('e1')).toBeUndefined()
  })

  it('Tidy to grid re-places positions only: it never writes a route', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 3, 7), pool('b', 205, 11)], edges: [flow('e1', 'a', 'b')] }))
    g().tidyToGrid()
    expect(routeOf('e1')).toBeUndefined()
  })

  it('a new connection is created orthogonal', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 0, 4), pool('b', 208, 4)], edges: [] }))
    g().onConnect({ source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in' }, 'flow')
    expect((g().edges[0].data as { route?: string }).route).toBe('orthogonal')
  })
})

describe('Tidy to grid', () => {
  it('re-places the current document as ONE undo step', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 3, 7), pool('b', 205, 11)], edges: [] }))
    expect(g().canUndo).toBe(false)
    expect(g().tidyToGrid()).toBe(2)
    for (const n of g().nodes) expect(nodeOnGrid(n.position)).toBe(true)
    expect(g().canUndo).toBe(true)
    g().undo()
    expect(g().nodes.map((n) => n.position)).toEqual([{ x: 3, y: 7 }, { x: 205, y: 11 }])
    expect(g().canUndo).toBe(false)
  })

  it('moves frames with it in the same step', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 3, 7)], edges: [], modelVersion: 1, frames: [{ id: 'f', label: 'F', rect: { x: -9, y: -21, w: 200, h: 120 } }] }))
    g().tidyToGrid()
    const rect = useFrameStore.getState().frames[0].rect
    expect(Math.abs(rect.x % 16)).toBe(0)
    g().undo()
    expect(useFrameStore.getState().frames[0].rect).toEqual({ x: -9, y: -21, w: 200, h: 120 })
  })

  it('makes no entry when nothing would move', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 32, 4)], edges: [] }))
    expect(g().tidyToGrid()).toBe(0)
    expect(g().canUndo).toBe(false)
  })

  it('is refused while the canvas is locked', () => {
    g().loadJSON(serialize({ nodes: [pool('a', 3, 7)], edges: [] }))
    useUiStore.getState().setCanvasLocked(true)
    expect(g().tidyToGrid()).toBe(0)
    expect(g().nodes[0].position).toEqual({ x: 3, y: 7 })
  })
})
