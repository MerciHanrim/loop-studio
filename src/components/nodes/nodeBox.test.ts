import { afterEach, describe, expect, it } from 'vitest'
import { defaultData } from '../../model/factory'
import type { LoopNode, NodeKind } from '../../model/types'
import { useUiStore } from '../../store/uiStore'
import { canonicalBox } from './canonicalBox'
import { nodeBox, nodeSize } from './nodeBox'
import { CELL } from './symbol'

// #633 — the one node box: React Flow's measured size, else a size set on the node, else the size the
// node structure draws an unmeasured node at (the symbol cell; the canonical box in `?nodes=inside`).

const KINDS: NodeKind[] = ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register']
const node = (kind: NodeKind, extra: Partial<LoopNode> = {}): LoopNode =>
  ({ id: kind, type: kind, position: { x: 30, y: 40 }, data: { ...defaultData(kind), label: `A ${kind} with a longer name` }, ...extra }) as LoopNode
const inside = () => useUiStore.setState({ nodeStructure: 'inside' })

afterEach(() => useUiStore.setState({ nodeStructure: 'outside' }))

describe('nodeSize / nodeBox', () => {
  it('the measured size wins over everything else, in either structure', () => {
    const n = node('pool', { measured: { width: 56, height: 56 }, width: 300, height: 300 })
    expect(nodeSize(n)).toEqual({ w: 56, h: 56 })
    expect(nodeBox(n)).toEqual({ x: 30, y: 40, w: 56, h: 56 })
    inside()
    expect(nodeSize(n)).toEqual({ w: 56, h: 56 })
  })

  it('a size set on the node comes next', () => {
    expect(nodeSize(node('gate', { width: 210, height: 64 }))).toEqual({ w: 210, h: 64 })
  })

  it('the default structure: a node not measured yet is the symbol cell, for every kind', () => {
    for (const kind of KINDS) expect(nodeBox(node(kind))).toEqual({ x: 30, y: 40, w: CELL, h: CELL })
  })

  it('the inside structure: a node not measured yet takes its canonical box, for every kind', () => {
    inside()
    for (const kind of KINDS) {
      const n = node(kind)
      expect(nodeBox(n)).toEqual({ x: 30, y: 40, ...canonicalBox(n) })
    }
  })

  it('each side falls back on its own', () => {
    expect(nodeSize(node('register', { measured: { width: 90 } }))).toEqual({ w: 90, h: CELL })
    inside()
    const n = node('register', { measured: { width: 90 } })
    expect(nodeSize(n)).toEqual({ w: 90, h: canonicalBox(n).h })
  })

  it('inside: the canonical box follows the node data, a longer name gives a wider box', () => {
    inside()
    const short = node('converter', { data: { ...defaultData('converter'), label: 'C' } })
    const long = node('converter', { data: { ...defaultData('converter'), label: 'A converter with a much longer name than fits' } })
    expect(nodeSize(long).w).toBeGreaterThan(nodeSize(short).w)
  })

  it('inside: the box kept for a data object is the one worked out for its kind; the same data under another kind is worked out again', () => {
    inside()
    const data = { ...defaultData('pool'), label: 'Shared' }
    const asPool = node('pool', { data })
    const asGate = node('gate', { data })
    expect(canonicalBox(asGate)).not.toEqual(canonicalBox(asPool))
    expect(nodeSize(asPool)).toEqual(canonicalBox(asPool))
    expect(nodeSize(asGate)).toEqual(canonicalBox(asGate))
    expect(nodeSize(asPool)).toEqual(canonicalBox(asPool))
  })
})
