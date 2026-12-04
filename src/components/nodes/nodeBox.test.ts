import { describe, expect, it } from 'vitest'
import { defaultData } from '../../model/factory'
import type { LoopNode, NodeKind } from '../../model/types'
import { canonicalBox } from './canonicalBox'
import { nodeBox, nodeSize } from './nodeBox'

// #633 — the one node box: React Flow's measured size, else a size set on the node, else the canonical box.

const KINDS: NodeKind[] = ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register']
const node = (kind: NodeKind, extra: Partial<LoopNode> = {}): LoopNode =>
  ({ id: kind, type: kind, position: { x: 30, y: 40 }, data: { ...defaultData(kind), label: `A ${kind} with a longer name` }, ...extra }) as LoopNode

describe('nodeSize / nodeBox', () => {
  it('the measured size wins over everything else', () => {
    const n = node('pool', { measured: { width: 56, height: 56 }, width: 300, height: 300 })
    expect(nodeSize(n)).toEqual({ w: 56, h: 56 })
    expect(nodeBox(n)).toEqual({ x: 30, y: 40, w: 56, h: 56 })
  })

  it('a size set on the node comes next', () => {
    expect(nodeSize(node('gate', { width: 210, height: 64 }))).toEqual({ w: 210, h: 64 })
  })

  it('a node not measured yet takes its canonical box, for every kind', () => {
    for (const kind of KINDS) {
      const n = node(kind)
      expect(nodeSize(n)).toEqual(canonicalBox(n))
      expect(nodeBox(n)).toEqual({ x: 30, y: 40, ...canonicalBox(n) })
    }
  })

  it('each side falls back on its own', () => {
    const n = node('register', { measured: { width: 90 } })
    expect(nodeSize(n)).toEqual({ w: 90, h: canonicalBox(n).h })
  })

  it('the canonical box follows the node data: a longer name gives a wider box', () => {
    const short = node('converter', { data: { ...defaultData('converter'), label: 'C' } })
    const long = node('converter', { data: { ...defaultData('converter'), label: 'A converter with a much longer name than fits' } })
    expect(nodeSize(long).w).toBeGreaterThan(nodeSize(short).w)
  })

  it('the box kept for a data object is the one worked out for its kind: the same data under another kind is worked out again', () => {
    const data = { ...defaultData('pool'), label: 'Shared' }
    const asPool = node('pool', { data })
    const asGate = node('gate', { data })
    expect(nodeSize(asPool)).toEqual(canonicalBox(asPool))
    expect(nodeSize(asGate)).toEqual(canonicalBox(asGate))
    expect(nodeSize(asPool)).toEqual(canonicalBox(asPool))
  })
})
