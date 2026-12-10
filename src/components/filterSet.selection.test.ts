import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LoopEdge, LoopNode, NodeKind } from '../model/types'
import { useFilterStore } from '../store/filterStore'
import { useGraphStore } from '../store/graphStore'
import { currentHidden, drawnEdges, dropNewlyHiddenFromSelection, newlyHidden } from './filterSet'

// #854 — what the Filter hides is not selected or deleted from the canvas. These
// pin the pieces the canvas uses: the hidden set read outside React, the
// selection dropped when the Filter's settings change, and the edges the `]` / `[`
// walk may step over.

const node = (id: string, kind: NodeKind, selected = false): LoopNode =>
  ({ id, type: kind, position: { x: 0, y: 0 }, selected, data: { kind, label: id } }) as LoopNode

const edge = (id: string, source: string, target: string, kind: 'resource' | 'state' = 'resource', selected = false): LoopEdge =>
  ({
    id,
    source,
    target,
    sourceHandle: kind === 'state' ? 'state-source' : 'out',
    targetHandle: kind === 'state' ? 'state-target' : 'in',
    type: 'loop',
    selected,
    data: kind === 'state' ? { kind: 'state', expr: '+1' } : { kind: 'resource', flow: '1' },
  }) as LoopEdge

let stop: (() => void) | null = null

beforeEach(() => {
  useFilterStore.getState().clear()
  useGraphStore.setState({
    nodes: [node('s', 'source'), node('p', 'pool', true), node('d', 'drain')],
    edges: [edge('e', 's', 'p'), edge('e2', 's', 'd'), edge('st', 'd', 's', 'state', true)],
    selectedNodeId: 'p',
    selectedEdgeId: 'st',
  })
  stop = dropNewlyHiddenFromSelection()
})

afterEach(() => {
  stop?.()
  stop = null
  useFilterStore.getState().clear()
})

const marked = () => {
  const g = useGraphStore.getState()
  return { nodes: g.nodes.filter((n) => n.selected).map((n) => n.id), edges: g.edges.filter((e) => e.selected).map((e) => e.id) }
}

describe('#854 — the hidden set outside React', () => {
  it('is null with no filter, and names the hidden node and its connections', () => {
    expect(currentHidden()).toBeNull()
    useFilterStore.getState().toggleNodeKind('pool')
    const h = currentHidden()
    expect([...(h?.nodes ?? [])]).toEqual(['p'])
    expect([...(h?.edges ?? [])]).toEqual(['e'])
  })

  it('newlyHidden lists only what the new settings add', () => {
    const before = currentHidden()
    useFilterStore.getState().toggleNodeKind('pool')
    const mid = currentHidden()
    expect(newlyHidden(mid, before)).toEqual({ nodes: ['p'], edges: ['e'] })
    useFilterStore.getState().toggleEdgeClass('state')
    expect(newlyHidden(currentHidden(), mid)).toEqual({ nodes: [], edges: ['st'] })
    expect(newlyHidden(null, mid)).toEqual({ nodes: [], edges: [] })
  })
})

describe('#854 — a selected element the Filter newly hides leaves the selection', () => {
  it('hiding a selected node clears its mark and the Inspector selection, nothing else', () => {
    useFilterStore.getState().toggleNodeKind('pool')
    const g = useGraphStore.getState()
    expect(marked()).toEqual({ nodes: [], edges: ['st'] })
    expect(g.selectedNodeId).toBeNull()
    expect(g.selectedEdgeId).toBe('st')
  })

  it('hiding a selected connection clears it too', () => {
    useFilterStore.getState().toggleEdgeClass('state')
    const g = useGraphStore.getState()
    expect(marked()).toEqual({ nodes: ['p'], edges: [] })
    expect(g.selectedEdgeId).toBeNull()
    expect(g.selectedNodeId).toBe('p')
  })

  it('a hidden node picked afterwards (by name) stays picked when the graph or another filter changes', () => {
    useFilterStore.getState().toggleNodeKind('pool')
    // the Model list picks it: selection set by id, as `reveal` does
    useGraphStore.getState().setSelection('p', null)
    useGraphStore.getState().onNodesChange([{ id: 'p', type: 'select', selected: true }])
    useGraphStore.getState().updateNodeData('d', { label: 'Drain 2' })
    useFilterStore.getState().toggleEdgeClass('state')
    expect(useGraphStore.getState().selectedNodeId).toBe('p')
    expect(marked().nodes).toEqual(['p'])
  })

  it('showing again does not change the selection', () => {
    useFilterStore.getState().toggleNodeKind('pool')
    useFilterStore.getState().toggleNodeKind('pool')
    expect(marked()).toEqual({ nodes: [], edges: ['st'] })
  })
})

describe('#854 — the ] / [ walk steps over drawn connections only', () => {
  it('drops hidden connections, keeps the list as is with no filter', () => {
    const edges = useGraphStore.getState().edges
    expect(drawnEdges(edges, null)).toBe(edges)
    useFilterStore.getState().toggleNodeKind('pool')
    expect(drawnEdges(edges, currentHidden()).map((e) => e.id)).toEqual(['e2', 'st'])
  })
})
