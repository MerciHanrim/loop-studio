import { describe, expect, it } from 'vitest'
import type { Timetable } from '../model/timetable'
import type { LoopEdge, LoopNode } from '../model/types'
import { hasKindsPanel, hasModelPanels, type ModelPanelsDoc } from './modelPanelHelpers'

// #880 (PN3) — the Inputs tab and the Kinds panel count a step length and a timetable: a document
// holding either can always reach its step row, with or without a Parameter, and once no kind is
// left. One rule for the tab and for ModelPanels itself (it was written twice, counting neither).

const node = (id: string, kind: string, data: Record<string, unknown> = {}): LoopNode =>
  ({ id, type: kind, position: { x: 0, y: 0 }, data: { kind, label: id, ...data } }) as unknown as LoopNode
const line = (data: Record<string, unknown> = {}): LoopEdge =>
  ({ id: 'fill', source: 'src', target: 'tank', type: 'loop', data: { kind: 'resource', flow: '1', ...data } }) as unknown as LoopEdge
const table: Timetable = { id: 'demand', label: 'Demand', source: '', unit: 'CMD', timeUnit: 'h', read: 'hold', end: '24', after: 'stop', points: [['0', '10']] }
const hour = { step: { value: 1, unit: 'h' as const } }

const plain = [node('src', 'source'), node('tank', 'pool')]
const edges = [line()]
const none: ModelPanelsDoc = { kinds: [], time: undefined, timetables: [] }

describe('#880 — the Inputs tab and the Kinds panel count a step length and a timetable', () => {
  it('a step length alone shows the Kinds panel and gives the tab its panels', () => {
    const doc = { ...none, time: hour }
    expect(hasKindsPanel(plain, edges, doc)).toBe(true)
    expect(hasModelPanels(plain, edges, doc)).toBe(true)
  })

  it('a timetable alone does too (a table cannot run without a step length, which is declared there)', () => {
    const doc = { ...none, timetables: [table] }
    expect(hasKindsPanel(plain, edges, doc)).toBe(true)
    expect(hasModelPanels(plain, edges, doc)).toBe(true)
  })

  it('with a Parameter the Kinds panel still shows for a step length (the tab had a panel, the step row had none)', () => {
    const nodes = [...plain, node('rate', 'parameter', { value: 2 })]
    expect(hasKindsPanel(nodes, edges, { ...none, time: hour })).toBe(true)
    expect(hasKindsPanel(nodes, edges, none)).toBe(false)
    expect(hasModelPanels(nodes, edges, none)).toBe(true)
  })

  it('controls: nodes and lines alone show nothing; a named or declared kind shows the panel as before', () => {
    expect(hasKindsPanel(plain, edges, none)).toBe(false)
    expect(hasModelPanels(plain, edges, none)).toBe(false)
    expect(hasModelPanels([], [], none)).toBe(false)
    const named = [node('src', 'source'), node('tank', 'pool', { resourceType: 'water' })]
    expect(hasKindsPanel(named, edges, none)).toBe(true)
    expect(hasKindsPanel(plain, edges, { ...none, kinds: [{ name: 'water', conserved: false }] })).toBe(true)
  })
})
