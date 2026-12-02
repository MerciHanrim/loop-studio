import { beforeEach, describe, expect, it } from 'vitest'
import './editPolicy'
import { useGraphStore } from './graphStore'
import { useUiStore } from './uiStore'
import { serialize } from '../model/serialize'
import type { ModelSemanticsVersion } from '../model/modelVersion'
import type { LoopEdge, LoopNode } from '../model/types'

// #629 — every edit that raises the document's model version, from each starting version. Each setter keeps
// its own trigger; the version comes from what the CHANGED content needs (`modelVersionNeeds`), except two
// explicit rules: the v2 commit-boundary latches. A version never goes down, and an undo restores the one before.
// #765 — a Parameter's or a Register's `unit` used to raise a version 1–3 document to 4 although nothing needs it
// (an advisory hint since loop-model/1); it raises nothing now.

const g = () => useGraphStore.getState()
const P = (x: number) => ({ x, y: 0 })
const NODES = [
  { id: 's', type: 'source', position: P(0), data: { kind: 'source', label: 'S' } },
  { id: 'p', type: 'pool', position: P(240), data: { kind: 'pool', label: 'P', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny' } },
  { id: 'c', type: 'converter', position: P(480), data: { kind: 'converter', label: 'C', activation: 'automatic', mode: 'pullAll' } },
  { id: 'k', type: 'parameter', position: P(720), data: { kind: 'parameter', label: 'K', value: 2 } },
  { id: 'r', type: 'register', position: P(960), data: { kind: 'register', label: 'R', expr: '@p' } },
] as unknown as LoopNode[]
const EDGES = [
  { id: 'f', type: 'loop', source: 's', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
  { id: 'a', type: 'loop', source: 'p', target: 'c', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'activator', expr: '>=1' } },
] as unknown as LoopEdge[]
const edge = (id: string, patch: Record<string, unknown>) => g().setEdgeData(id, { ...(g().edges.find((e) => e.id === id)!.data as object), ...patch } as never)
const KINDS = [{ name: 'water', conserved: false }]
const KINDS_UNITS = [{ name: 'water', conserved: true, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }]
const TIME = { step: { value: 1, unit: 'h' } }
const PLAN = { id: 't', label: 'T', unit: '', timeUnit: 'h', read: 'hold', after: 'repeat', end: '2', points: [['0', '1'], ['1', '2']] }

/** each trigger, and the version it raises a document to */
const TRIGGERS: [string, () => void, ModelSemanticsVersion][] = [
  ['a committed `@` flow (v2 latch)', () => edge('f', { flow: '@k' }), 2],
  ['a malformed `@` flow (v2 latch)', () => edge('f', { flow: '@ x' }), 2],
  ['an activator reading a Parameter (v2 latch)', () => edge('a', { expr: '>= @k' }), 2],
  ['a unit on a resource line', () => edge('f', { unit: 'L' }), 4],
  ["a Pool's unit", () => g().updateNodeData('p', { unit: 'L' } as never), 4],
  ["a Pool's unit (with its rules)", () => g().changePoolUnit('p', { unit: 'L' } as never, []), 4],
  ['a kinds table', () => g().setKinds(KINDS as never), 3],
  ['a kinds table with units', () => g().setKinds(KINDS_UNITS as never), 4],
  ['a step length', () => g().setTime(TIME as never), 4],
  ['a timetable', () => g().setTimetables([PLAN] as never), 5],
  ['a table of what a line can move', () => g().setTimetables([{ ...PLAN, means: 'available' }] as never), 7],
  ['a run rule', () => g().setRunRule('c', { tank: 'p', level: '5', band: '3', side: 'fill' } as never), 6],
]
/** edits that raise nothing */
const NEUTRAL: [string, () => void][] = [
  ['a plain flow', () => edge('f', { flow: '2' })],
  ['an activator with a number', () => edge('a', { expr: '>=3' })],
  ["a Pool's label", () => g().updateNodeData('p', { label: 'Q' } as never)],
  // #765 — an advisory hint: it needs nothing, at any version
  ["a Parameter's unit", () => g().updateNodeData('k', { unit: 'gold' } as never)],
  ["a Register's unit", () => g().updateNodeData('r', { unit: 'gold' } as never)],
]

beforeEach(() => {
  useUiStore.getState().setCanvasLocked(false)
  g().newGraph()
})
const open = (v: ModelSemanticsVersion) => {
  g().loadJSON(serialize(NODES, EDGES, undefined, undefined, undefined, v))
  expect(g().modelVersion).toBe(v)
}

describe('#629 — what raises the model version', () => {
  for (const v of [1, 2, 3, 4, 5, 6, 7] as ModelSemanticsVersion[]) {
    it(`from version ${v}: each trigger raises to what it needs, never lower; an undo restores ${v}`, () => {
      for (const [name, act, to] of TRIGGERS) {
        g().newGraph()
        open(v)
        act()
        expect(g().modelVersion, name).toBe(Math.max(v, to))
        expect(() => g().exportJSON(), name).not.toThrow()
        g().undo()
        expect(g().modelVersion, `${name}, undone`).toBe(v)
      }
      for (const [name, act] of NEUTRAL) {
        g().newGraph()
        open(v)
        act()
        expect(g().modelVersion, name).toBe(v)
      }
    })
  }

  it('#765 — a unit typed on a Parameter or a Register keeps a version-1 document at version 1, saved with the unit, which reopens', () => {
    open(1)
    g().updateNodeData('k', { unit: 'g' } as never) // the Inspector commits each keystroke
    g().updateNodeData('k', { unit: 'gold' } as never)
    g().updateNodeData('r', { unit: 'kKRW/day' } as never)
    const saved = g().exportJSON()
    expect(JSON.parse(saved).schema).toBe('loop-studio/graph')
    g().newGraph()
    g().loadJSON(saved)
    expect(g().modelVersion).toBe(1)
    const unitOf = (id: string) => (g().nodes.find((n) => n.id === id)!.data as { unit?: string }).unit
    expect([unitOf('k'), unitOf('r')]).toEqual(['gold', 'kKRW/day'])
  })

  it('emptying what raised the version does not lower it', () => {
    open(1)
    g().setKinds(KINDS as never)
    g().setKinds([])
    expect(g().modelVersion).toBe(3)
    g().setTimetables([{ ...PLAN, means: 'available' }] as never)
    g().setTimetables([])
    expect(g().modelVersion).toBe(7)
    g().setRunRule('c', { tank: 'p', level: '5', band: '3', side: 'fill' } as never)
    g().setRunRule('c', null)
    expect(g().modelVersion).toBe(7)
  })

  // Lumi's review of #764's first head: a Pool unit edit judged the whole node, so a `run` key the Pool already
  // held raised the document to 6; a rule removal judged the rest of the node. On a document loaded at a low
  // version with other content (`loadGraph` takes the graph as given), each edit must raise only for what IT set.
  const withPool = (data: Record<string, unknown>) => NODES.map((n) => (n.id === 'p' ? ({ ...n, data: { ...n.data, ...data } } as LoopNode) : n))
  const withConverter = (data: Record<string, unknown>) => NODES.map((n) => (n.id === 'c' ? ({ ...n, data: { ...n.data, ...data } } as LoopNode) : n))
  const RULE = { tank: 'p', level: '5', band: '3', side: 'fill' }

  it("a Pool's unit is judged by the unit alone: a `run` key the Pool already holds does not raise it past 4", () => {
    for (const edit of [() => g().updateNodeData('p', { unit: 'L' } as never), () => g().changePoolUnit('p', { unit: 'L' } as never, [])]) {
      g().newGraph()
      g().loadGraph({ nodes: withPool({ run: RULE }), edges: EDGES }, { canvasLocked: false, modelVersion: 1 })
      expect((g().nodes.find((n) => n.id === 'p')!.data as { run?: unknown }).run).toEqual(RULE) // the other content is there
      edit()
      expect(g().modelVersion).toBe(4)
    }
  })

  it('a rule removal raises nothing, and a rule is judged by itself, whatever else the document holds', () => {
    // a version-1 document whose Converter already holds a rule and whose Pool holds a unit
    g().loadGraph({ nodes: withConverter({ run: RULE }).map((n) => (n.id === 'p' ? ({ ...n, data: { ...n.data, unit: 'L' } } as LoopNode) : n)), edges: EDGES }, { canvasLocked: false, modelVersion: 1 })
    g().setRunRule('c', null)
    expect(g().modelVersion).toBe(1)
    g().setRunRule('c', RULE as never)
    expect(g().modelVersion).toBe(6)
  })

  it('a setter judges only what it changed, not the rest of the document', () => {
    // a document holding a Pool unit at version 1 (`loadGraph` takes the graph as given; the file reader would
    // drop the unit): a kinds table raises it to 3, what the TABLE needs — the Pool's unit, which would need 4,
    // is not the table's to judge
    g().loadGraph({ nodes: NODES.map((n) => (n.id === 'p' ? ({ ...n, data: { ...n.data, unit: 'L' } } as LoopNode) : n)), edges: EDGES }, { canvasLocked: false, modelVersion: 1 })
    expect(g().modelVersion).toBe(1)
    g().setKinds(KINDS as never)
    expect(g().modelVersion).toBe(3)
  })
})
