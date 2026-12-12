import { describe, expect, it } from 'vitest'
import type { LoopEdge, LoopNode } from '../model/types'
import { initSim, runMonteCarlo, step } from './index'
import type { SimState, StepResult } from './index'

// #869 (review findings E2-2 and M2-4) — an amount near the largest double (about 1.8e308)
// threw "rational: not finite" from the engine, and the run surfaces had no answer for it:
//   D1. A Pool holding exactly the largest double could not give it through a Gate: the
//       rounding of an exact amount looked at the double above it, which is Infinity.
//   D2. A result past the largest double (two Pools of it into one, a label `+S` that doubles
//       it) is refused whole: the step, the values and the trigger queue stay as they were,
//       nothing is recorded as moved, and a structured notice names the Pool, or the line
//       when the amount passes through a router.

const P0 = { x: 0, y: 0 }
const M = Number.MAX_VALUE
const pool = (id: string, initial: number, capacity: number | null = null): LoopNode => ({ id, type: 'pool', position: P0, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity, mode: 'pullAny' } })
const source = (id: string): LoopNode => ({ id, type: 'source', position: P0, data: { kind: 'source', label: id, activation: 'automatic', mode: 'pushAny' } as LoopNode['data'] })
const gate = (id: string): LoopNode => ({ id, type: 'gate', position: P0, data: { kind: 'gate', label: id, activation: 'automatic', distribution: 'deterministic', mode: 'pullAny' } as LoopNode['data'] })
const drain = (id: string): LoopNode => ({ id, type: 'drain', position: P0, data: { kind: 'drain', label: id, activation: 'automatic', mode: 'pullAny' } as LoopNode['data'] })
const res = (id: string, s: string, t: string, flow: string): LoopEdge => ({ id, type: 'loop', source: s, target: t, sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow } })
const label = (id: string, s: string, t: string, expr: string): LoopEdge => ({ id, type: 'loop', source: s, target: t, sourceHandle: 'state-out', targetHandle: 'state-in', data: { kind: 'state', mode: 'label', expr } as LoopEdge['data'] })
/** 10^n written out (a flow is read as written; `1e308` is refused, #856) */
const tenPow = (n: number) => `1${'0'.repeat(n)}`

const stepOf = (nodes: LoopNode[], edges: LoopEdge[], s: SimState = initSim(nodes)): StepResult => step(nodes, edges, s, 1, 2)
const refusal = (r: StepResult) => r.report.notices.find((x) => x.kind === 'rangeExceeded')

/** the refused step left everything as it was: the same step, values and queue, nothing moved */
function expectRefusedWhole(r: StepResult, before: SimState) {
  expect(r.state.step).toBe(before.step)
  expect(r.state.values).toEqual(before.values)
  expect(r.state.triggerQueue).toEqual(before.triggerQueue)
  expect(r.state.ended).toBe(before.ended)
  expect(r.report.events).toEqual([])
  expect(r.report.fired).toEqual([])
  expect(r.report.stateEvents).toEqual([])
  expect(r.report.moves ?? []).toEqual([])
}

describe('D1 — a Pool holding exactly the largest double gives it (big controls run as before)', () => {
  it('Pool of MAX -all-> Gate -1-> Pool moves exactly MAX', () => {
    const nodes = [pool('P', M), pool('Q', 0), gate('G')]
    const r = stepOf(nodes, [res('e1', 'P', 'G', 'all'), res('e2', 'G', 'Q', '1')])
    expect(refusal(r)).toBeUndefined()
    expect(r.state.step).toBe(1)
    expect(r.state.values).toEqual({ P: 0, Q: M })
  })

  it('the same into a Pool capped at MAX', () => {
    const r = stepOf([pool('P', M), pool('Q', 0, M), gate('G')], [res('e1', 'P', 'G', 'all'), res('e2', 'G', 'Q', '1')])
    expect(refusal(r)).toBeUndefined()
    expect(r.state.values).toEqual({ P: 0, Q: M })
  })

  it('a capacity of MAX takes what fits from 0.6 MAX + 0.6 MAX; the rest stays where it was', () => {
    const r = stepOf([pool('P', 0.6 * M), pool('Q', 0.6 * M, M), gate('G')], [res('e1', 'P', 'G', 'all'), res('e2', 'G', 'Q', '1')])
    expect(refusal(r)).toBeUndefined()
    expect(r.state.values.Q).toBe(M)
    expect(r.state.values.P / M).toBeCloseTo(0.2, 12) // what the room did not take: 0.6 MAX − (MAX − 0.6 MAX)
  })

  it('a Drain and a 50% line read a Pool of MAX', () => {
    expect(stepOf([pool('P', M), drain('D')], [res('e', 'P', 'D', 'all')]).state.values.P).toBe(0)
    expect(stepOf([pool('P', M), drain('D')], [res('e', 'P', 'D', '50%')]).state.values.P).toBe(M / 2)
  })

  it('a label whose exact result fits runs: +S at 0.4 MAX, and +S then -S at 0.9 MAX', () => {
    expect(stepOf([pool('P', 0.4 * M)], [label('s', 'P', 'P', '+S')]).state.values.P).toBe(0.8 * M)
    const both = stepOf([pool('P', 0.9 * M), pool('R', 0.9 * M)], [label('a', 'R', 'P', '+S'), label('b', 'R', 'P', '-S')])
    expect(refusal(both)).toBeUndefined()
    expect(both.state.values.P).toBe(0.9 * M)
  })

  it('a label past MAX into a capacity of MAX is clamped by the capacity, not refused', () => {
    const r = stepOf([pool('P', 0.9 * M, M)], [label('s', 'P', 'P', '+S')])
    expect(refusal(r)).toBeUndefined()
    expect(r.state.values.P).toBe(M)
  })
})

describe('D2 — a result past the largest double refuses the step whole and names the cause', () => {
  it('two Pools of MAX into one Gate -> Pool: Q is named, nothing moves', () => {
    const nodes = [pool('A', M), pool('B', M), pool('Q', 0), gate('G')]
    const before = initSim(nodes)
    const r = stepOf(nodes, [res('a', 'A', 'G', 'all'), res('b', 'B', 'G', 'all'), res('g', 'G', 'Q', '1')], before)
    expect(refusal(r)).toEqual({ kind: 'rangeExceeded', poolId: 'Q', label: 'Q', line: null })
    expectRefusedWhole(r, before)
  })

  it('0.5 MAX + 0.75 MAX into one Pool, and MAX into a Pool already at MAX', () => {
    const half = [pool('A', M / 2), pool('B', 0.75 * M), pool('Q', 0), gate('G')]
    const r1 = stepOf(half, [res('a', 'A', 'G', 'all'), res('b', 'B', 'G', 'all'), res('g', 'G', 'Q', '1')])
    expect(refusal(r1)?.poolId).toBe('Q')
    expectRefusedWhole(r1, initSim(half))
    const full = [pool('P', M), pool('Q', M), gate('G')]
    const r2 = stepOf(full, [res('e1', 'P', 'G', 'all'), res('e2', 'G', 'Q', '1')])
    expect(refusal(r2)?.poolId).toBe('Q')
    expectRefusedWhole(r2, initSim(full))
  })

  it('through a chain of Gates the line that would carry it is named, with its ends', () => {
    const nodes = [pool('A', M), pool('B', M), pool('Q', 0), gate('G'), gate('H')]
    const r = stepOf(nodes, [res('a', 'A', 'G', 'all'), res('b', 'B', 'G', 'all'), res('g', 'G', 'H', '1'), res('h', 'H', 'Q', '1')])
    expect(refusal(r)).toEqual({ kind: 'rangeExceeded', poolId: null, label: '', line: { edgeId: 'g', from: 'G', to: 'H' } })
    expectRefusedWhole(r, initSim(nodes))
  })

  it('a label +S at 0.9 MAX is refused; a self-doubling label stops at the step it would pass MAX', () => {
    const one = [pool('P', 0.9 * M)]
    const r = stepOf(one, [label('s', 'P', 'P', '+S')])
    expect(refusal(r)?.poolId).toBe('P')
    expectRefusedWhole(r, initSim(one))

    const nodes = [pool('P', 1e300)]
    const edges = [label('s', 'P', 'P', '+S')]
    let s = initSim(nodes)
    let refusedAt = 0
    for (let t = 1; t <= 40 && refusedAt === 0; t++) {
      const x = stepOf(nodes, edges, s)
      if (refusal(x)) {
        expectRefusedWhole(x, s)
        refusedAt = t
      } else s = x.state
    }
    expect(refusedAt).toBe(28) // 1e300 × 2^27 ≈ 1.34e308 still fits; × 2^28 does not
    expect(s.step).toBe(27)
    expect(s.values.P).toBe(1e300 * 2 ** 27)
  })

  it('a Source that adds 1e308 each step is refused at step 2, after step 1 ran', () => {
    const nodes = [source('S'), pool('P', 0)]
    const edges = [res('e', 'S', 'P', tenPow(308))]
    const one = stepOf(nodes, edges)
    expect(refusal(one)).toBeUndefined()
    expect(one.state.values.P).toBe(1e308)
    const two = stepOf(nodes, edges, one.state)
    expect(refusal(two)?.poolId).toBe('P')
    expectRefusedWhole(two, one.state)
  })

  it('a validation error is still thrown, not turned into a refusal', () => {
    expect(() => stepOf([pool('P', 1, Infinity)], [])).toThrow()
  })
})

describe('Monte Carlo — a refused step fails the run instead of reading as a finished one', () => {
  it('a run that passes MAX at step 2 throws, naming the run, the step and the Pool', () => {
    expect(() => runMonteCarlo([source('S'), pool('P', 0)], [res('e', 'S', 'P', tenPow(308))], { baseSeed: 1, runs: 2, steps: 5, tracked: [] })).toThrow(/run 1, step 2: P /)
  })

  it('the MAX Gate control completes', () => {
    const r = runMonteCarlo([pool('P', M), pool('Q', 0), gate('G')], [res('e1', 'P', 'G', 'all'), res('e2', 'G', 'Q', '1')], { baseSeed: 1, runs: 2, steps: 3, tracked: [] })
    expect(r.completedRuns).toBe(2)
  })
})
