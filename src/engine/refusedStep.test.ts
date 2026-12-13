// #887 — one test for "the engine refused this step" (`stepRefused`): the step was not consumed and the run
// did not end. Play pauses on it and a Monte Carlo run fails on it (SEMANTICS-B2.md §MC3.1). Each refusal path
// of `step` is driven here and must read as refused; a finished step, an End, a `stop` table and an ended
// state must not. Then the Monte Carlo side: the review's EN4 graph (a run-rule fraction that is finite at
// step 1 and not from step 2) fails with the run, the step and the engine's reason, on both run paths.
import { describe, expect, it } from 'vitest'
import type { ResourceKindDecl } from '../model/kinds'
import { timetableFindings, type Timetable } from '../model/timetable'
import type { LoopEdge, LoopNode } from '../model/types'
import type { DocTime } from '../model/units'
import { prepareRun, runMonteCarlo, runRange } from './montecarlo'
import { initSim, step, stepRefused } from './step'
import type { SimState, StepResult } from './types'

const P = { x: 0, y: 0 }
const node = (id: string, kind: string, extra: object = {}): LoopNode =>
  ({ id, type: kind, position: P, data: { kind, label: id, activation: 'automatic', ...extra } }) as unknown as LoopNode
const pool = (id: string, initial: number, extra: object = {}): LoopNode =>
  node(id, 'pool', { activation: 'passive', initial, capacity: null, mode: 'pullAny', ...extra })
const source = (id: string) => node(id, 'source', { mode: 'pushAny' })
const gate = (id: string) => node(id, 'gate', { distribution: 'deterministic', mode: 'pullAny' })
const conv = (id: string, extra: object = {}) => node(id, 'converter', { mode: 'pullAny', ...extra })
const line = (id: string, s: string, t: string, flow: string, extra: object = {}): LoopEdge =>
  ({ id, type: 'loop', source: s, target: t, sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow, ...extra } }) as unknown as LoopEdge

type Case = { nodes: LoopNode[]; edges: LoopEdge[]; mv: number; kinds?: ResourceKindDecl[]; time?: DocTime; timetables?: Timetable[] }
const go = (c: Case, from?: SimState): { before: SimState; r: StepResult } => {
  const before = from ?? initSim(c.nodes, { kinds: c.kinds, time: c.time })
  return { before, r: step(c.nodes, c.edges, before, 1, c.mv as 1, { kinds: c.kinds, time: c.time, timetables: c.timetables }) }
}

// the review's EN4 graph (scratch probe of 2026-12-11): band 1e-301, `sig` 1.79e7 + 1e5 a step, so the run
// rule's fraction (level − sig) ÷ band is finite at step 1 and not finite from step 2
const BAD_BAND = '0.' + '0'.repeat(300) + '1'
const en4 = (band = BAD_BAND): Case => ({
  nodes: [source('src'), pool('sig', 17_900_000), pool('tank', 1e6), conv('ro', { run: { tank: 'sig', level: '0', band, side: 'fill' } }), pool('store', 0)],
  edges: [line('fill', 'src', 'sig', '100000'), line('feed', 'tank', 'ro', '10'), line('out', 'ro', 'store', '10')],
  mv: 6,
})

const WATER: ResourceKindDecl[] = [{ name: 'water', conserved: true, baseUnit: 'm³' }, { name: 'power', conserved: false, baseUnit: 'kWh' }]
const HOUR: DocTime = { step: { value: 1, unit: 'h' } }
const table = (over: Partial<Timetable> = {}): Timetable =>
  ({ id: 'intake', label: 'Intake', source: 'test', unit: 'CMH', timeUnit: 'h', read: 'hold', end: '6', after: 'stop', points: [['0', '10'], ['3', '20']], ...over }) as Timetable
const CMH: ResourceKindDecl[] = [{ name: 'water', conserved: true, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }]
const HUGE: ResourceKindDecl[] = [{ name: 'water', conserved: true, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: `1${'0'.repeat(300)}`, per: 'h' }] }]
const intake = (t: Timetable, kinds: ResourceKindDecl[] = CMH, time: DocTime = HOUR): Case => ({
  nodes: [source('src'), pool('tank', 0, { activation: 'automatic', resourceType: 'water' })],
  edges: [line('in', 'src', 'tank', `~${t.id}`)],
  mv: 5,
  kinds,
  time,
  timetables: [t],
})
// timetable.test.ts "stop": steps of 2 h, end 5 h — steps 0–2 and 2–4 run, 4–6 passes the end: the run ends
const stopsAt2 = () => intake(table({ end: '5' }), CMH, { step: { value: 2, unit: 'h' } })

// one graph per refusal path of `step` (src/engine/step.ts): each returns the state it was given, ended false.
// The pattern is that path's own wording, so each case is shown to take its path and not another
const REFUSALS: [string, RegExp, () => { before: SimState; r: StepResult }][] = [
  ['a split that meets again (#471)', /^Can't run: resources split at "g0" and meet again at "C"\./, () => go({
    nodes: [pool('a', 100), gate('g0'), gate('g1'), gate('g2'), conv('C'), pool('x', 0), pool('y', 0)],
    edges: [line('e0', 'a', 'g0', '40'), line('h1', 'g0', 'g1', '1'), line('h2', 'g0', 'g2', '1'), line('k1', 'g1', 'C', '10'), line('k2', 'g1', 'y', '10'), line('k3', 'g2', 'C', '10'), line('o1', 'C', 'x', '20')],
    mv: 2,
  })],
  ['a conserved-kind finding (loop-model/3)', /^Can't run: the connection from "ro" to "evap" has no kind, so the balance of Converter "ro" cannot be computed/, () => go({
    nodes: [pool('sea', 1000, { resourceType: 'water' }), pool('power', 1000, { resourceType: 'power' }), conv('ro'), pool('permeate', 0, { resourceType: 'water' }), pool('brine', 0, { resourceType: 'water' }), node('evap', 'drain', { mode: 'pullAny' })],
    edges: [line('f', 'sea', 'ro', '100'), line('p', 'power', 'ro', '30'), line('o1', 'ro', 'permeate', '45'), line('o2', 'ro', 'brine', '53'), line('o3', 'ro', 'evap', '2')],
    mv: 3,
    kinds: WATER,
  })],
  ['a flow the engine cannot read (#856)', /^Can't run: the flow "1e3" from "s" to "a" is not a number the engine reads/, () => go({ nodes: [source('s'), pool('a', 0)], edges: [line('e', 's', 'a', '1e3')], mv: 1 })],
  ['a run-rule finding (loop-model/6)', /^Can't run "C": its run rule names a tank this document does not hold\./, () => go({
    nodes: [pool('a', 10), conv('C', { run: { tank: 'nowhere', level: '1', band: '1', side: 'fill' } }), pool('b', 0)],
    edges: [line('i', 'a', 'C', '1'), line('o', 'C', 'b', '1')],
    mv: 6,
  })],
  ['a timetable finding (loop-model/5)', /^Can't run: the line from "src" to "tank" names a timetable this document does not hold/, () => go({ ...intake(table()), timetables: [] })],
  ['a table amount that is not finite (loop-model/5)', /^Can't run: the line from "src" to "tank" reads a timetable with a value out of range/, () => {
    const c = intake(table({ points: [['0', '1' + '0'.repeat(60)]] }), HUGE)
    // the table itself is sound: the refusal is the step's plan (`applyTimetables(...).notFinite`), not a finding
    expect(timetableFindings(c.nodes, c.edges, c.timetables, c.kinds, c.time)).toEqual([])
    return go(c)
  }],
  ['a run-rule fraction that is not finite, part-way (EN4)', /^Can't run "ro": its run rule asks for a fraction out of range\. Nothing moved\.$/, () => {
    const c = en4()
    const s1 = go(c).r.state
    expect(s1.step).toBe(1) // step 1 is worked out
    return go(c, s1)
  }],
  ['an amount past the largest double (#869)', /^rangeExceeded Q$/, () => go({
    nodes: [pool('A', Number.MAX_VALUE), pool('B', Number.MAX_VALUE), pool('Q', 0), gate('G')],
    edges: [line('a', 'A', 'G', 'all'), line('b', 'B', 'G', 'all'), line('g', 'G', 'Q', '1')],
    mv: 2,
  })],
]

describe('stepRefused: every refusal path of step', () => {
  it.each(REFUSALS)('%s: the step is not consumed, the run has not ended, nothing moved, and the engine says why', (_name, why, run) => {
    const { before, r } = run()
    expect(stepRefused(before.step, r.state)).toBe(true)
    expect(r.state.step).toBe(before.step)
    expect(r.state.ended).toBe(false)
    expect(r.state.values).toEqual(before.values)
    expect(r.report.events).toEqual([])
    const said = [...r.report.diagnostics, ...r.report.notices.flatMap((n) => (n.kind === 'rangeExceeded' ? [`rangeExceeded ${n.label}`] : []))]
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(why)
  })
})

describe('stepRefused: what is not a refusal', () => {
  it('a step that is worked out advances the count', () => {
    const c: Case = { nodes: [source('s'), pool('a', 0)], edges: [line('e', 's', 'a', '1')], mv: 1 }
    const { before, r } = go(c)
    expect(r.state.step).toBe(before.step + 1)
    expect(stepRefused(before.step, r.state)).toBe(false)
  })
  it('a step that moves nothing but is worked out (an empty Pool) is not refused', () => {
    const c: Case = { nodes: [pool('a', 0), node('d', 'drain', { mode: 'pullAny' })], edges: [line('e', 'a', 'd', '1')], mv: 1 }
    const { before, r } = go(c)
    expect(r.report.events).toEqual([])
    expect(stepRefused(before.step, r.state)).toBe(false)
  })
  it('an End ends the run: not refused', () => {
    const c: Case = { nodes: [source('s'), pool('p', 1), node('fin', 'end')], edges: [line('a', 's', 'p', '1'), line('b', 'p', 'fin', '1')], mv: 1 }
    const { before, r } = go(c)
    expect(r.state.ended).toBe(true)
    expect(stepRefused(before.step, r.state)).toBe(false)
  })
  it('a `stop` table ends the run without consuming the step: not refused', () => {
    const c = stopsAt2()
    let st = initSim(c.nodes, { kinds: c.kinds, time: c.time })
    let r = go(c, st).r
    for (let i = 0; i < 3 && !r.state.ended; i++) {
      st = r.state
      r = go(c, st).r
    }
    expect(r.state.ended).toBe(true)
    expect(r.state.step).toBe(st.step) // the step was not consumed
    expect(r.report.notices).toEqual([{ kind: 'timetableEnded', tableId: 'intake', label: 'Intake' }])
    expect(stepRefused(st.step, r.state)).toBe(false)
  })
  it('an ended state stays ended: not refused', () => {
    const c: Case = { nodes: [source('s'), pool('p', 1), node('fin', 'end')], edges: [line('a', 's', 'p', '1'), line('b', 'p', 'fin', '1')], mv: 1 }
    const ended = go(c).r.state
    const again = go(c, ended).r
    expect(stepRefused(ended.step, again.state)).toBe(false)
  })
})

describe('#887 — a Monte Carlo run that reaches a refused step fails', () => {
  const REASON = /^run 1, step 2: Can't run "ro": its run rule asks for a fraction out of range\. Nothing moved\.$/
  const cfg = { baseSeed: 1, runs: 3, steps: 5, tracked: [] as string[], modelVersion: 6 as const }

  it('EN4 through runMonteCarlo: the error names the run, the step and the engine’s reason; no result', () => {
    const c = en4()
    expect(() => runMonteCarlo(c.nodes, c.edges, cfg)).toThrow(REASON)
  })

  it('EN4 through runRange, the path a Worker runs: the same error', () => {
    const c = en4()
    const ids = prepareRun(c.nodes, cfg).pools.map((p) => p.id)
    expect(() => runRange(c.nodes, c.edges, cfg, ids, 0, 3)).toThrow(REASON)
  })

  it('a later run index names its own run', () => {
    const c = en4()
    const ids = prepareRun(c.nodes, cfg).pools.map((p) => p.id)
    expect(() => runRange(c.nodes, c.edges, cfg, ids, 1, 3)).toThrow(/^run 2, step 2: /)
  })

  it('a table amount that is not finite fails the run at the step it is refused', () => {
    const c = intake(table({ points: [['0', '1' + '0'.repeat(60)]] }), HUGE)
    expect(() => runMonteCarlo(c.nodes, c.edges, { ...cfg, modelVersion: 5, kinds: c.kinds, time: c.time, timetables: c.timetables })).toThrow(/^run 1, step 1: .*out of range/)
  })

  it('#869 keeps its own wording', () => {
    const nodes = [pool('A', Number.MAX_VALUE), pool('B', Number.MAX_VALUE), pool('Q', 0), gate('G')]
    const edges = [line('a', 'A', 'G', 'all'), line('b', 'B', 'G', 'all'), line('g', 'G', 'Q', '1')]
    expect(() => runMonteCarlo(nodes, edges, { ...cfg, modelVersion: 2 })).toThrow(/^run 1, step 1: Q would pass the largest number a run can hold$/)
  })

  it('control: the same graph with a band of 1 completes, every step worked out', () => {
    const c = en4('1')
    const r = runMonteCarlo(c.nodes, c.edges, cfg)
    expect(r.completedRuns).toBe(3)
    expect(Array.from(r.series.sig.mean)).toEqual([17_900_000, 18_000_000, 18_100_000, 18_200_000, 18_300_000, 18_400_000])
  })

  it('control: a run an End ends, and one a `stop` table ends, complete and are counted as ended', () => {
    const endNodes = [source('s'), pool('p', 1), node('fin', 'end')]
    const endEdges = [line('a', 's', 'p', '1'), line('b', 'p', 'fin', '1')]
    const byEnd = runMonteCarlo(endNodes, endEdges, { ...cfg, modelVersion: 1 })
    expect(byEnd.completedRuns).toBe(3)
    expect(byEnd.endedRuns.atOrBeforeStep.at(-1)).toBe(3)
    const c = stopsAt2()
    const byTable = runMonteCarlo(c.nodes, c.edges, { ...cfg, modelVersion: 5, kinds: c.kinds, time: c.time, timetables: c.timetables })
    expect(byTable.completedRuns).toBe(3)
    expect(byTable.endedRuns.atOrBeforeStep.at(-1)).toBe(3)
  })
})
