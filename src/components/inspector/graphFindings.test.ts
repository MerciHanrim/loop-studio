import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResourceKindDecl } from '../../model/kinds'
import type { LoopEdge, LoopNode } from '../../model/types'
import type { DocTime } from '../../model/units'

// #632 part 6 — the Inspector's two whole-graph findings are worked out again only when what they read changes:
// the node ids and `data` objects in order, the connections, and for the kind findings the kinds table, the
// model version and the step length. Each test counts the calls into the real computation and checks that a
// result reused is the one a fresh call would give.

vi.mock('../../model/kinds', async (orig) => {
  const real = (await orig()) as typeof import('../../model/kinds')
  return { ...real, kindFindings: vi.fn(real.kindFindings) }
})
vi.mock('../../model/model', async (orig) => {
  const real = (await orig()) as typeof import('../../model/model')
  return { ...real, resourceTypeMismatches: vi.fn(real.resourceTypeMismatches) }
})

const kinds = await import('../../model/kinds')
const model = await import('../../model/model')
const { inspectorKindFindings, inspectorResourceMismatches } = await import('./graphFindings')
const realKinds = (await vi.importActual('../../model/kinds')) as typeof import('../../model/kinds')
const realModel = (await vi.importActual('../../model/model')) as typeof import('../../model/model')

const kindCalls = () => vi.mocked(kinds.kindFindings).mock.calls.length
const mismatchCalls = () => vi.mocked(model.resourceTypeMismatches).mock.calls.length

/** a water Pool whose connection to a Drain is marked juice: one kind conflict, one mismatch */
function graph() {
  const nodes: LoopNode[] = [
    { id: 'T', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny', resourceType: 'water' } as LoopNode['data'] },
    { id: 'D', type: 'drain', position: { x: 300, y: 0 }, data: { kind: 'drain', label: 'Tap', activation: 'automatic', mode: 'pullAny' } as unknown as LoopNode['data'] },
  ]
  const edges: LoopEdge[] = [{ id: 'e', source: 'T', target: 'D', type: 'loop', data: { kind: 'resource', flow: '1', resourceType: 'juice' } as LoopEdge['data'] }]
  const table: ResourceKindDecl[] = [{ name: 'water', conserved: false }, { name: 'juice', conserved: false }]
  return { nodes, edges, table }
}
const moved = (nodes: LoopNode[]) => nodes.map((n) => ({ ...n, position: { x: n.position.x + 40, y: n.position.y + 20 } }))
const withData = (nodes: LoopNode[], id: string, patch: Record<string, unknown>) =>
  nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } as LoopNode['data'] } : n))

beforeEach(() => {
  vi.mocked(kinds.kindFindings).mockClear()
  vi.mocked(model.resourceTypeMismatches).mockClear()
})

describe('inspectorKindFindings', () => {
  it('works the findings out once, and a move (a new nodes array, the same data) reuses them', () => {
    const { nodes, edges, table } = graph()
    const first = inspectorKindFindings(nodes, edges, table, 3, undefined)
    expect(kindCalls()).toBe(1)
    expect(first).toEqual(realKinds.kindFindings(nodes, edges, table, 3, undefined))
    expect(first.some((f) => f.cls === 'conflict')).toBe(true)
    expect(inspectorKindFindings(nodes, edges, table, 3, undefined)).toBe(first)
    expect(inspectorKindFindings(moved(nodes), edges, table, 3, undefined)).toBe(first)
    expect(kindCalls()).toBe(1)
  })

  it('a node whose data is replaced, a new edges array, a node removed or reordered: each works them out again', () => {
    const { nodes, edges, table } = graph()
    inspectorKindFindings(nodes, edges, table, 3, undefined)
    const juice = withData(nodes, 'T', { resourceType: 'juice' })
    expect(inspectorKindFindings(juice, edges, table, 3, undefined)).toEqual([])
    expect(kindCalls()).toBe(2)
    // the same content in a new data object is still a replacement: worked out again, same answer
    const again = withData(juice, 'T', {})
    expect(inspectorKindFindings(again, edges, table, 3, undefined)).toEqual([])
    expect(kindCalls()).toBe(3)
    const water = [{ ...edges[0]!, data: { ...edges[0]!.data, resourceType: 'water' } as LoopEdge['data'] }]
    expect(inspectorKindFindings(again, water, table, 3, undefined)).toEqual(realKinds.kindFindings(again, water, table, 3, undefined))
    expect(kindCalls()).toBe(4)
    expect(inspectorKindFindings(nodes, edges, table, 3, undefined).some((f) => f.cls === 'conflict')).toBe(true)
    expect(kindCalls()).toBe(5)
    inspectorKindFindings([nodes[1]!, nodes[0]!], edges, table, 3, undefined)
    expect(kindCalls()).toBe(6)
    expect(inspectorKindFindings([nodes[0]!], [], table, 3, undefined)).toEqual(realKinds.kindFindings([nodes[0]!], [], table, 3, undefined))
    expect(kindCalls()).toBe(7)
  })

  it('a new kinds table, model version or step length works them out again', () => {
    const { nodes, edges, table } = graph()
    inspectorKindFindings(nodes, edges, table, 3, undefined)
    const table2 = [...table]
    inspectorKindFindings(nodes, edges, table2, 3, undefined)
    expect(kindCalls()).toBe(2)
    // each call below changes ONE input from the call before it
    inspectorKindFindings(nodes, edges, table2, 4, undefined)
    expect(kindCalls()).toBe(3)
    const time: DocTime = { step: { value: 1, unit: 'd' } }
    inspectorKindFindings(nodes, edges, table2, 4, time)
    expect(kindCalls()).toBe(4)
    inspectorKindFindings(nodes, edges, table2, 4, time)
    expect(kindCalls()).toBe(4)
    inspectorKindFindings(nodes, edges, table2, 4, { ...time })
    expect(kindCalls()).toBe(5)
  })
})

describe('inspectorResourceMismatches', () => {
  it('works the mismatches out once, and a move reuses them', () => {
    const { nodes, edges } = graph()
    const first = inspectorResourceMismatches(nodes, edges)
    expect(mismatchCalls()).toBe(1)
    expect(first).toEqual([{ edgeId: 'e', endpoint: 'source', nodeId: 'T', edgeType: 'juice', nodeType: 'water' }])
    expect(inspectorResourceMismatches(nodes, edges)).toBe(first)
    expect(inspectorResourceMismatches(moved(nodes), edges)).toBe(first)
    expect(mismatchCalls()).toBe(1)
  })

  it('a node whose data is replaced, a new edges array or a node removed works them out again', () => {
    const { nodes, edges } = graph()
    inspectorResourceMismatches(nodes, edges)
    expect(inspectorResourceMismatches(withData(nodes, 'T', { resourceType: 'juice' }), edges)).toEqual([])
    expect(mismatchCalls()).toBe(2)
    const water = [{ ...edges[0]!, data: { ...edges[0]!.data, resourceType: 'water' } as LoopEdge['data'] }]
    expect(inspectorResourceMismatches(nodes, water)).toEqual([])
    expect(mismatchCalls()).toBe(3)
    expect(inspectorResourceMismatches(nodes, edges)).toHaveLength(1)
    expect(mismatchCalls()).toBe(4)
    expect(inspectorResourceMismatches([nodes[1]!], edges)).toEqual([])
    expect(mismatchCalls()).toBe(5)
  })

  it('gives what the computation gives for the same graph (state lines left out)', () => {
    const { nodes, edges } = graph()
    const withState: LoopEdge[] = [...edges, { id: 's', source: 'T', target: 'D', type: 'loop', data: { kind: 'state', mode: 'trigger', resourceType: 'juice' } as unknown as LoopEdge['data'] }]
    const view = {
      resourceEdges: [{ id: 'e', source: 'T', target: 'D', resourceType: 'juice' }],
      nodeKind: (id: string) => (nodes.find((n) => n.id === id)!.data as { kind?: string }).kind,
      nodeResourceType: (id: string) => (nodes.find((n) => n.id === id)!.data as { resourceType?: unknown }).resourceType,
    }
    expect(inspectorResourceMismatches(nodes, withState)).toEqual(realModel.resourceTypeMismatches(view))
  })
})
