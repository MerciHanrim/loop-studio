import { describe, expect, it } from 'vitest'
import type { LoopEdge, LoopNode } from '../model/types'
import { initSim, step } from './index'

// #868 (review findings E2-1 and E2-3) — the engine moved a ROUNDED amount where the rules give
// an exact one:
//   E2-1. A Source line held by a capped Pool's room moved the largest double under the room.
//         With lines `a` (0.1) then `b` (5) into a capacity of 1, the Pool ended 8.3e-17 short;
//         a Converter then FIRED on that sliver, and its trigger fired a passive Source. With
//         `b` first the Pool was exactly full and nothing fired. The order of a Source's lines
//         (SEMANTICS.md §6 Phase 1: edge-creation order) changed what happened downstream.
//   E2-3. What a Pool can give was read on a grid of 2^-160: a Drain (and an End, and a
//         Converter's double path) left the bits of an amount under about 2^-107, and a Pool
//         under 2^-160 read as 0 on every line, a Gate's too (SEMANTICS-E.md §E7, §E11b).
// Now a line held by the room moves exactly the room, and the grid is 2^-1074 (every double).

const P0 = { x: 0, y: 0 }
type Act = 'automatic' | 'passive'
const pool = (id: string, initial: number, capacity: number | null = null): LoopNode => ({ id, type: 'pool', position: P0, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity, mode: 'pullAny' } })
const source = (id: string, activation: Act = 'automatic', mode: 'pushAny' | 'pushAll' = 'pushAny'): LoopNode => ({ id, type: 'source', position: P0, data: { kind: 'source', label: id, activation, mode } as LoopNode['data'] })
const conv = (id: string): LoopNode => ({ id, type: 'converter', position: P0, data: { kind: 'converter', label: id, activation: 'automatic', mode: 'pullAny' } as LoopNode['data'] })
const gate = (id: string): LoopNode => ({ id, type: 'gate', position: P0, data: { kind: 'gate', label: id, activation: 'automatic', distribution: 'deterministic', mode: 'pullAny' } as LoopNode['data'] })
const drain = (id: string): LoopNode => ({ id, type: 'drain', position: P0, data: { kind: 'drain', label: id, activation: 'automatic', mode: 'pullAny' } as LoopNode['data'] })
const end = (id: string): LoopNode => ({ id, type: 'end', position: P0, data: { kind: 'end', label: id, activation: 'automatic', mode: 'pullAny' } as LoopNode['data'] })
const res = (id: string, s: string, t: string, flow: string): LoopEdge => ({ id, type: 'loop', source: s, target: t, sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow } })
const trig = (id: string, s: string, t: string): LoopEdge => ({ id, type: 'loop', source: s, target: t, sourceHandle: 'state-out', targetHandle: 'state-in', data: { kind: 'state', mode: 'trigger', expr: '' } as LoopEdge['data'] })

/** a move's exact amount, as a fraction of two integers */
const exact = (m: { num: string; den: string }) => ({ num: BigInt(m.num), den: BigInt(m.den) })
/** k × 2^-n written out as a plain decimal, exactly (a flow is read as written; `1e-60` is
 *  refused, #856): k × 5^n digits, n of them after the point */
const dec = (k: number, n: number): string => {
  const digits = (BigInt(k) * 5n ** BigInt(n)).toString().padStart(n + 1, '0')
  return `${digits.slice(0, -n)}.${digits.slice(-n)}`.replace(/0+$/, '')
}
/** 10^-n as a plain decimal */
const tenTo = (n: number): string => `0.${'0'.repeat(n - 1)}1`

describe('E2-1 — a Source line held by the room moves exactly the room', () => {
  // the review's probe: Q (capacity 1) topped by S0 through a (0.1) and b (5); C runs
  // P -7-> C -1-> Q and its trigger fires the passive Source X into Z
  const nodes: LoopNode[] = [pool('Q', 0, 1), pool('P', 1), pool('Z', 0), source('S0'), conv('C'), source('X', 'passive')]
  const rest: LoopEdge[] = [res('c', 'P', 'C', '7'), res('d', 'C', 'Q', '1'), res('x', 'X', 'Z', '10'), trig('t', 'C', 'X')]
  const a = res('a', 'S0', 'Q', '0.1')
  const b = res('b', 'S0', 'Q', '5')

  for (const [label, lines] of [
    ['a then b', [a, b]],
    ['b then a', [b, a]],
  ] as const) {
    it(`${label}: Q is exactly full, C never fires, Z stays 0 over three steps`, () => {
      const edges = [...lines, ...rest]
      let s = initSim(nodes)
      for (let t = 1; t <= 3; t++) {
        const r = step(nodes, edges, s, 1, 2)
        expect(r.state.values.Q).toBe(1)
        expect(r.state.values.P).toBe(1)
        expect(r.state.values.Z).toBe(0)
        expect(r.report.fired).not.toContain('C')
        expect((r.report.moves ?? []).filter((m) => m.edgeId === 'c' || m.edgeId === 'd')).toEqual([])
        if (t === 1) {
          // the moves into Q add up to exactly 1: the room, not the double under it
          const into = (r.report.moves ?? []).filter((m) => m.to === 'Q').map(exact)
          const den = into.reduce((l, m) => (m.den > l ? m.den : l), 1n)
          expect(into.reduce((sum, m) => sum + m.num * (den / m.den), 0n)).toBe(den)
        }
        s = r.state
      }
    })
  }

  it('a then b: the split follows the lines\' order (§6), a 0.1 and b the exact rest', () => {
    const r = step(nodes, [a, b, ...rest], initSim(nodes), 1, 2)
    expect((r.report.moves ?? []).map((m) => [m.edgeId, m.shown])).toEqual([['a', 0.1], ['b', 0.9]])
    // b's exact amount is 1 − 0.1 (the double), which no double equals
    const mb = exact((r.report.moves ?? []).find((m) => m.edgeId === 'b')!)
    expect(mb.num * 10n).not.toBe(9n * mb.den)
  })

  it('a push all Source into a room it fills exactly: the Pool reads full, and no more is pushed next step', () => {
    const n = [pool('Q', 0.1, 1), source('S', 'automatic', 'pushAll')]
    const e = [res('s', 'S', 'Q', '0.9')]
    const r = step(n, e, initSim(n), 1, 2)
    expect(r.state.values.Q).toBe(1)
    const r2 = step(n, e, r.state, 1, 2)
    expect(r2.state.values.Q).toBe(1)
    expect(r2.report.moves ?? []).toEqual([])
  })

  it('tiny capacities: filled through two lines, exactly full and never past it', () => {
    // 3 × 2^-1074, the first line 2^-1074
    const c = 3 * 2 ** -1074
    const n = [pool('Q', 0, c), source('S')]
    const r = step(n, [res('s1', 'S', 'Q', dec(1, 1074)), res('s2', 'S', 'Q', '1')], initSim(n), 1, 2)
    expect(r.report.diagnostics).toEqual([])
    expect(r.state.values.Q).toBe(c)
    // 1e-40 (not a binary fraction), the first line 10^-41: the room left is no double
    const n2 = [pool('Q', 0, 1e-40), source('S')]
    const r2 = step(n2, [res('s1', 'S', 'Q', tenTo(41)), res('s2', 'S', 'Q', '1')], initSim(n2), 1, 2)
    expect(r2.report.diagnostics).toEqual([])
    expect(r2.state.values.Q).toBe(1e-40)
  })
})

describe('E2-3 — every amount a Pool holds can be moved, down to the smallest double', () => {
  const G160 = 2 ** -160
  const AMOUNTS: [string, number][] = [
    ['1e-40', 1e-40],
    ['1e-47', 1e-47],
    ['the double under 2^-160', G160 * (1 - 2 ** -53)],
    ['2^-160', G160],
    ['the double over 2^-160', G160 * (1 + 2 ** -52)],
    ['1e-49', 1e-49],
    ['1e-60', 1e-60],
    ['2^-1022 (the smallest normal)', 2 ** -1022],
    ['5e-324 (the smallest double)', 2 ** -1074],
  ]

  for (const [label, x] of AMOUNTS) {
    it(`${label}: a Drain (all and 1), an End and a Gate line each move all of it, nothing below 0`, () => {
      for (const flow of ['all', '1']) {
        const nd = [pool('P', x), drain('D')]
        const r = step(nd, [res('e', 'P', 'D', flow)], initSim(nd), 1, 2)
        expect(r.state.values.P).toBe(0)
        const m = (r.report.moves ?? []).find((mv) => mv.edgeId === 'e')!
        expect(m.shown).toBe(x)
      }
      const ne = [pool('P', x), end('E')]
      const re = step(ne, [res('e', 'P', 'E', 'all')], initSim(ne), 1, 2)
      expect(re.state.values.P).toBe(0)
      const ng = [pool('P', x), pool('Q', 0), gate('G')]
      const rg = step(ng, [res('e', 'P', 'G', '1'), res('f', 'G', 'Q', '1')], initSim(ng), 1, 2)
      expect(rg.state.values.P).toBe(0)
      expect(rg.state.values.Q).toBe(x) // conserved: what left P is in Q
    })
  }

  it('what is not taken stays: a part under 2^-160 is moved and the rest kept, exactly', () => {
    // 3 × 2^-200 through a Gate line of 2^-200: 2^-200 moves, 2 × 2^-200 stays
    const ng = [pool('P', 3 * 2 ** -200), pool('Q', 0), gate('G')]
    const r = step(ng, [res('e', 'P', 'G', dec(1, 200)), res('f', 'G', 'Q', '1')], initSim(ng), 1, 2)
    expect(r.report.diagnostics).toEqual([])
    expect(r.state.values.Q).toBe(2 ** -200)
    expect(r.state.values.P).toBe(2 * 2 ** -200)
    // 5 × 2^-1074 into a Drain line of 2 × 2^-1074: 3 × 2^-1074 stays
    const nd = [pool('P', 5 * 2 ** -1074), drain('D')]
    const rd = step(nd, [res('e', 'P', 'D', dec(2, 1074))], initSim(nd), 1, 2)
    expect(rd.report.diagnostics).toEqual([])
    expect(rd.state.values.P).toBe(3 * 2 ** -1074)
  })

  it('a Pool untouched by any line keeps a tiny amount as it is, step after step', () => {
    const n = [pool('P', 2 ** -1074), pool('R', 1e-49), pool('Q', 0), source('S')]
    let s = initSim(n)
    for (let t = 1; t <= 3; t++) {
      const r = step(n, [res('s', 'S', 'Q', '1')], s, 1, 2)
      expect(r.state.values.P).toBe(2 ** -1074)
      expect(r.state.values.R).toBe(1e-49)
      s = r.state
    }
  })
})
