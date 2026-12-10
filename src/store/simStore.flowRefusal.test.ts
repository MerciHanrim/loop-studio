import { beforeEach, describe, expect, it } from 'vitest'
import { useGraphStore } from './graphStore'
import { useMcStore } from './mcStore'
import { useSimStore } from './simStore'
import { importFile } from './workspaceIO'

// #856 — a document opened with a flow the engine would run as 1 in place of what it says is refused before the
// run starts, with the same finding the engine refuses with; `1e3 L`, which a unit converts, runs.

function doc(inFlow: string, outFlow: string, inUnit?: string): string {
  return JSON.stringify({
    schema: 'loop-studio/graph/4',
    version: 1,
    nodes: [
      { id: 'tank', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 100000, capacity: null, mode: 'pullAny', resourceType: 'water' } },
      { id: 'conv', type: 'converter', position: { x: 300, y: 0 }, data: { kind: 'converter', label: 'Plant', activation: 'automatic', mode: 'pullAny' } },
      { id: 'store', type: 'pool', position: { x: 600, y: 0 }, data: { kind: 'pool', label: 'Store', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny', resourceType: 'water' } },
    ],
    edges: [
      { id: 'in', source: 'tank', target: 'conv', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: inFlow, ...(inUnit ? { unit: inUnit } : {}) } },
      { id: 'out', source: 'conv', target: 'store', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: outFlow } },
    ],
    kinds: [{ name: 'water', conserved: true, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }],
    time: { step: { value: 1, unit: 'h' } },
  })
}

beforeEach(() => {
  useMcStore.getState().clear()
  useSimStore.getState().reset()
  useGraphStore.getState().newGraph()
})

describe('#856 — the store refuses before the run', () => {
  it('a file with `1e3` opens refused, and Step moves nothing', async () => {
    await importFile(doc('1e3', '1000'))
    const s = useSimStore.getState()
    expect(s.flowRefusals).toEqual([{ edgeId: 'in', flow: '1e3', reason: 'plain', plain: '1000' }])
    expect(s.kindRefusals).toEqual([])
    s.advance()
    expect(useSimStore.getState()).toMatchObject({ stepIndex: 0, values: { tank: 100000, store: 0 } })
  })

  it('a file with `1e3 L` opens with nothing refused, and Step moves 1', async () => {
    await importFile(doc('1e3', '1', 'L'))
    expect(useSimStore.getState().flowRefusals).toEqual([])
    useSimStore.getState().advance()
    expect(useSimStore.getState()).toMatchObject({ stepIndex: 1, values: { tank: 99999, store: 1 } })
  })

  it('editing the flow to `-2` refuses, and back to `1000` lifts the refusal', async () => {
    await importFile(doc('1000', '1000'))
    expect(useSimStore.getState().flowRefusals).toEqual([])
    // what the Inspector's Flow field calls
    const setFlow = (flow: string) => useGraphStore.getState().setEdgeData('in', { kind: 'resource', flow })
    setFlow('-2')
    expect(useSimStore.getState().flowRefusals).toEqual([{ edgeId: 'in', flow: '-2', reason: 'negative', plain: null }])
    setFlow('1000')
    expect(useSimStore.getState().flowRefusals).toEqual([])
  })
})
