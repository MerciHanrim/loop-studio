import { beforeEach, describe, expect, it } from 'vitest'
import { diffRefresh, type RefreshResolution } from '../model/dataImportRefresh'
import { validateRefreshSnapshot } from '../model/dataImportRefreshValidate'
import type { ImportSourceTable } from '../model/serialize'
import { useDataImportStore } from './dataImportStore'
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

// #895 — a flow that reads a Parameter holding a negative value is refused the same way, however the value got
// there: a file, the Parameter's own field, or a data refresh. The Parameter keeps the negative value it was given.
describe('#895 — a flow that reads a negative Parameter', () => {
  /** a Pool of 100 drained over `@p`, with `p` holding `value` (loop-model/2, no kinds) */
  const drained = (value: number, paramData: Record<string, unknown> = {}) =>
    JSON.stringify({
      schema: 'loop-studio/graph/2',
      version: 1,
      nodes: [
        { id: 'p', type: 'parameter', position: { x: 0, y: 200 }, data: { kind: 'parameter', label: 'Rate', value, ...paramData } },
        { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'From', activation: 'passive', initial: 100, capacity: null, mode: 'pullAny' } },
        { id: 'b', type: 'drain', position: { x: 300, y: 0 }, data: { kind: 'drain', label: 'To', activation: 'automatic', mode: 'pullAny' } },
      ],
      edges: [{ id: 'e', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow: '@p' } }],
    })
  const refusal = (value: number) => ({ edgeId: 'e', flow: '@p', reason: 'negativeParam', plain: null, param: 'p', value })

  it('a file with p = -2 opens refused, Step moves nothing, and the Parameter keeps -2', async () => {
    await importFile(drained(-2))
    expect(useSimStore.getState().flowRefusals).toEqual([refusal(-2)])
    useSimStore.getState().advance()
    expect(useSimStore.getState()).toMatchObject({ stepIndex: 0, values: { a: 100 } })
    expect((useGraphStore.getState().nodes.find((n) => n.id === 'p')!.data as { value: number }).value).toBe(-2)
    // Monte Carlo does not start either
    await useMcStore.getState().run()
    expect(useMcStore.getState().status).toBe('idle')
  })

  it('the Parameter field: -3 refuses, 0 and 2 lift it, and 2 moves 2 a step', async () => {
    await importFile(drained(2))
    expect(useSimStore.getState().flowRefusals).toEqual([])
    // what the Parameter's Value field calls
    const setValue = (value: number) => useGraphStore.getState().updateNodeData('p', { value })
    setValue(-3)
    expect(useSimStore.getState().flowRefusals).toEqual([refusal(-3)])
    setValue(0)
    expect(useSimStore.getState().flowRefusals).toEqual([])
    setValue(2)
    expect(useSimStore.getState().flowRefusals).toEqual([])
    useSimStore.getState().advance()
    expect(useSimStore.getState()).toMatchObject({ stepIndex: 1, values: { a: 98 } })
  })

  it('a data refresh that brings -3 into the Parameter refuses the run (the refresh commit is a graph change like any other)', async () => {
    const table: ImportSourceTable = {
      sourceTableId: 'srctable_rates',
      label: 'Rates',
      columns: [
        { sourceColumnId: 'col_key', role: 'key', header: 'key' },
        { sourceColumnId: 'col_rate', role: 'number', header: 'rate' },
      ],
      rows: [{ sourceKey: 'drain', number: { col_rate: 2 }, label: {}, foreignKey: {} }],
    }
    useDataImportStore.getState().loadTables([table])
    await importFile(drained(2, { sourceTableId: table.sourceTableId, sourceKey: 'drain', sourceColumnId: 'col_rate', labelAutoComposed: false }))
    useDataImportStore.getState().loadTables([table])
    expect(useSimStore.getState().flowRefusals).toEqual([])
    const snap = validateRefreshSnapshot([table], table.sourceTableId, [['key', 'rate'], ['drain', '-3']], 1, 0, [])
    expect(snap.ok).toBe(true)
    if (!snap.ok) return
    const diff = diffRefresh([table], table.sourceTableId, useGraphStore.getState().nodes, snap.snapshot)
    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    const none: RefreshResolution = { confirmedAdds: new Set(), missingRowChoices: new Map(), cellChoices: new Map(), locallyDeletedChoices: new Map(), fkRepointChoices: new Map() }
    const result = useGraphStore.getState().commitRefresh(diff.plan, none, { x: 0, y: 0 })
    expect(result.ok).toBe(true)
    expect((useGraphStore.getState().nodes.find((n) => n.id === 'p')!.data as { value: number }).value).toBe(-3)
    expect(useSimStore.getState().flowRefusals).toEqual([refusal(-3)])
  })
})
