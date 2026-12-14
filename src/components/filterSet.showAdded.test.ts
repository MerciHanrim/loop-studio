import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { normalizeGraph } from '../model/serialize'
import type { LoopEdge, LoopNode, NodeKind } from '../model/types'
import { UNTYPED, useFilterStore, type EdgeClass } from '../store/filterStore'
import { useGraphStore } from '../store/graphStore'
import { computeHidden, selectionsHiding, showWhatIsAdded } from './filterSet'

// #892 (Lumi, 2026-12-14) — what an add creates is shown: the add takes out of the Filter exactly the
// selections that would hide it, every other selection stays, and the Filter is not part of history.

const node = (id: string, kind: NodeKind, extra: Record<string, unknown> = {}): LoopNode =>
  ({ id, type: kind, position: { x: 0, y: 0 }, data: { kind, label: id, ...extra } }) as LoopNode
const resEdge = (id: string, source: string, target: string, resourceType?: string): LoopEdge =>
  ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '1', ...(resourceType ? { resourceType } : {}) } }) as LoopEdge
const stateEdge = (id: string, source: string, target: string): LoopEdge =>
  ({ id, source, target, sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr: '>= 1' } }) as LoopEdge
const sel = (o: { kinds?: NodeKind[]; types?: string[]; classes?: EdgeClass[] }) => ({
  hiddenNodeKinds: new Set(o.kinds ?? []),
  hiddenResourceTypes: new Set(o.types ?? []),
  hiddenEdgeClasses: new Set(o.classes ?? []),
})
const filter = () => {
  const f = useFilterStore.getState()
  return { kinds: [...f.hiddenNodeKinds].sort(), types: [...f.hiddenResourceTypes].sort(), classes: [...f.hiddenEdgeClasses].sort() }
}
const hiddenNodes = () => {
  const g = useGraphStore.getState()
  return [...(computeHidden(g.nodes, g.edges, useFilterStore.getState())?.nodes ?? [])].sort()
}

describe('selectionsHiding — the selections that hide what an add made (#892)', () => {
  it('a node kind; nothing for a kind that is not hidden', () => {
    expect(selectionsHiding([node('n', 'pool')], [], sel({ kinds: ['pool', 'drain'] }))).toEqual({ nodeKinds: ['pool'], resourceTypes: [], edgeClasses: [] })
    expect(selectionsHiding([node('n', 'gate')], [], sel({ kinds: ['pool', 'drain'] }))).toEqual({ nodeKinds: [], resourceTypes: [], edgeClasses: [] })
  })

  it('a pool with no resource type is in the untyped bucket; a typed pool in its own type, normalised', () => {
    expect(selectionsHiding([node('n', 'pool')], [], sel({ types: [UNTYPED, 'Gold'] })).resourceTypes).toEqual([UNTYPED])
    expect(selectionsHiding([node('n', 'pool', { resourceType: '  Gold ' })], [], sel({ types: [UNTYPED, 'Gold'] })).resourceTypes).toEqual(['Gold'])
    // a resource type hides pools only: a new Source is not affected by it
    expect(selectionsHiding([node('n', 'source')], [], sel({ types: [UNTYPED] })).resourceTypes).toEqual([])
  })

  it('a connection: its class, and a resource connection its type', () => {
    expect(selectionsHiding([], [stateEdge('e', 'a', 'b')], sel({ classes: ['state', 'resource'] })).edgeClasses).toEqual(['state'])
    expect(selectionsHiding([], [resEdge('e', 'a', 'b', 'Mana')], sel({ classes: ['state'], types: ['Mana', 'Gold'] }))).toEqual({ nodeKinds: [], resourceTypes: ['Mana'], edgeClasses: [] })
  })
})

describe('showWhatIsAdded — an add, then the Filter (#892)', () => {
  beforeEach(() => {
    useFilterStore.getState().clear()
    useGraphStore.getState().loadDoc(normalizeGraph({ nodes: [node('s1', 'source'), node('p1', 'pool'), node('d1', 'drain')], edges: [] }), { mode: 'document-boundary', canvasLocked: false })
  })
  afterEach(() => useFilterStore.getState().clear())

  it('a Pool added while Pool and Drain are hidden: Pool is unticked, Drain stays, and the new Pool and p1 are drawn', () => {
    useFilterStore.setState(sel({ kinds: ['pool', 'drain'] }))
    showWhatIsAdded(() => useGraphStore.getState().addNodeAt('pool', { x: 200, y: 200 }))
    const added = useGraphStore.getState().nodes.find((n) => !['s1', 'p1', 'd1'].includes(n.id))!
    expect(useGraphStore.getState().selectedNodeId).toBe(added.id)
    expect(filter()).toEqual({ kinds: ['drain'], types: [], classes: [] })
    expect(hiddenNodes()).toEqual(['d1'])
  })

  it('a kind that was not hidden: the Filter is unchanged', () => {
    useFilterStore.setState(sel({ kinds: ['drain'], types: ['Gold'] }))
    showWhatIsAdded(() => useGraphStore.getState().addNodeAt('pool', { x: 200, y: 200 }))
    expect(filter()).toEqual({ kinds: ['drain'], types: ['Gold'], classes: [] })
  })

  it('a new Pool while only the untyped bucket is ticked: the bucket is unticked', () => {
    useFilterStore.setState(sel({ types: [UNTYPED, 'Gold'] }))
    showWhatIsAdded(() => useGraphStore.getState().addNodeAt('pool', { x: 200, y: 200 }))
    expect(filter()).toEqual({ kinds: [], types: ['Gold'], classes: [] })
  })

  it('undoing the add leaves the Filter as the add left it', () => {
    useFilterStore.setState(sel({ kinds: ['pool', 'drain'] }))
    showWhatIsAdded(() => useGraphStore.getState().addNodeAt('pool', { x: 200, y: 200 }))
    useGraphStore.getState().undo()
    expect(useGraphStore.getState().nodes.map((n) => n.id).sort()).toEqual(['d1', 'p1', 's1'])
    expect(filter()).toEqual({ kinds: ['drain'], types: [], classes: [] })
  })

  it('a structure insert: what it actually added is shown, and unrelated selections stay', () => {
    // (a hidden kind must be one the graph has: #616 drops one with no node left at the first graph change)
    useFilterStore.setState(sel({ kinds: ['pool', 'drain'], types: ['Mana', 'Gold'], classes: ['state'] }))
    const module = { ...normalizeGraph({ nodes: [node('m_src', 'source'), node('m_pool', 'pool', { resourceType: 'Mana' })], edges: [resEdge('m_e', 'm_src', 'm_pool', 'Mana')] }), modelVersion: 1 as const }
    const r = showWhatIsAdded(() => useGraphStore.getState().insertModule(module, { at: { x: 400, y: 0 } }))
    expect(r.ok ? 'inserted' : r.reason).toBe('inserted')
    expect(filter()).toEqual({ kinds: ['drain'], types: ['Gold'], classes: ['state'] })
    const g = useGraphStore.getState()
    const hidden = computeHidden(g.nodes, g.edges, useFilterStore.getState())
    const inserted = g.nodes.filter((n) => !['s1', 'p1', 'd1'].includes(n.id))
    expect(inserted).toHaveLength(2)
    for (const n of inserted) expect(hidden?.nodes.has(n.id) ?? false).toBe(false)
    for (const e of g.edges) expect(hidden?.edges.has(e.id) ?? false).toBe(false)
  })

  it('a refused structure insert adds nothing and leaves the Filter as it was', () => {
    useFilterStore.setState(sel({ kinds: ['pool'], types: ['Mana'] }))
    const r = showWhatIsAdded(() => useGraphStore.getState().insertModule({ nodes: [], edges: [], modelVersion: 1 }, { at: { x: 0, y: 0 } }))
    expect(r.ok).toBe(false)
    expect(useGraphStore.getState().nodes).toHaveLength(3)
    expect(filter()).toEqual({ kinds: ['pool'], types: ['Mana'], classes: [] })
  })
})
