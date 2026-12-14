import { describe, expect, it } from 'vitest'
import type { ResourceKindDecl } from '../model/kinds'
import { planRuns, readRunRule, runFindings, runGroupOf, type RunRule } from '../model/runRule'
import { deserialize } from '../model/serialize'
import type { Timetable } from '../model/timetable'
import type { LoopEdge, LoopNode } from '../model/types'
import type { DocTime } from '../model/units'
import { initSim, step } from './step'
import type { StepResult } from './types'

// SEMANTICS-M6.md — a run rule, through the real `step()`. A rule's wanted fraction comes
// from a tank here: `sig` holds 0, so (level − 0) ÷ band is the fraction asked for.
//
// The stage takes 100 feed and 300 power per run, and makes 45 product and 55 brine.

type Mode = 'pullAny' | 'pullAll'
const MV = 6
const HOUR: DocTime = { step: { value: 1, unit: 'h' } }
const WATER: ResourceKindDecl[] = [{ name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }, { name: 'CMD', factor: '1', per: 'd' }] }]

const DEMAND: Timetable = { id: 'demand', label: 'Demand', source: 'test', unit: 'CMH', timeUnit: 'h', read: 'hold', after: 'hold', end: '10', points: [['0', '50']] }

const pool = (id: string, initial: number, capacity: number | null = null, resourceType?: string): LoopNode =>
  ({ id, type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity, mode: 'pullAny', ...(resourceType ? { resourceType } : {}) } }) as unknown as LoopNode
const stage = (id: string, mode: Mode, run?: RunRule): LoopNode =>
  ({ id, type: 'converter', position: { x: 0, y: 0 }, data: { kind: 'converter', label: id, activation: 'automatic', mode, ...(run ? { run } : {}) } }) as unknown as LoopNode
const gate = (id: string): LoopNode =>
  ({ id, type: 'gate', position: { x: 0, y: 0 }, data: { kind: 'gate', label: id, activation: 'automatic', distribution: 'deterministic', mode: 'pullAny' } }) as unknown as LoopNode
const line = (id: string, source: string, target: string, flow: string, extra: Record<string, unknown> = {}): LoopEdge =>
  ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow, ...extra } }) as unknown as LoopEdge
const activator = (id: string, source: string, target: string, expr: string): LoopEdge =>
  ({ id, source, target, sourceHandle: 'state-source', targetHandle: 'state-target', type: 'loop', data: { kind: 'state', mode: 'activator', expr } }) as unknown as LoopEdge

/** a rule asking for `wanted`: `level ÷ band`, with `sig` at 0 */
const asks = (wanted: string, extra: Partial<RunRule> = {}): RunRule => ({ tank: 'sig', level: wanted, band: '1', side: 'fill', ...extra })

const plant = (mode: Mode, rule: RunRule, o: { feed?: number; power?: number; room?: number | null } = {}) => ({
  nodes: [pool('sig', 0), pool('tank', o.feed ?? 1e6), pool('panel', o.power ?? 1e6), stage('ro', mode, rule), pool('store', 0, o.room ?? null), pool('waste', 0)],
  edges: [line('feed', 'tank', 'ro', '100'), line('power', 'panel', 'ro', '300'), line('product', 'ro', 'store', '45'), line('brine', 'ro', 'waste', '55')],
})
const chain = (a: Mode, b: Mode, ruleA?: RunRule, ruleB?: RunRule, power = 1e6) => ({
  nodes: [pool('sig', 0), pool('tank', 1e6), pool('panel', power), stage('a', a, ruleA), stage('b', b, ruleB), pool('store', 0)],
  edges: [line('in', 'tank', 'a', '100'), line('mid', 'a', 'b', '100'), line('pw', 'panel', 'b', '300'), line('out', 'b', 'store', '100')],
})

type G = { nodes: LoopNode[]; edges: LoopEdge[] }
const go = (g: G, o: { kinds?: ResourceKindDecl[]; time?: DocTime; timetables?: Timetable[] } = {}): StepResult => step(g.nodes, g.edges, initSim(g.nodes, o), 1, MV, o)
const report = (g: G) => go(g).report.runs![0]!

describe('a rule sets the run', () => {
  it('a Fill rule raises the run as the tank falls, and an Empty rule as it rises', () => {
    const fill = plant('pullAny', { tank: 'sig', level: '30', band: '100', side: 'fill' })
    expect(report(fill).target).toBeCloseTo(0.3, 12)
    const nodes = fill.nodes.map((n) => (n.id === 'sig' ? pool('sig', 80) : n))
    const empty = { ...fill, nodes: nodes.map((n) => (n.id === 'ro' ? stage('ro', 'pullAny', { tank: 'sig', level: '30', band: '100', side: 'empty' }) : n)) }
    expect(report(empty).target).toBeCloseTo(0.5, 12)
  })

  it('the rule reads the step’s start state, and the run moves what it asks', () => {
    const r = go(plant('pullAny', asks('0.5')))
    expect(Object.fromEntries(r.report.events.map((e) => [e.edgeId, e.amount]))).toEqual({ feed: 50, power: 150, product: 22.5, brine: 27.5 })
  })

  it('a table asks for its share of the 100 % line, on one time base', () => {
    const table = DEMAND
    const g = {
      nodes: [pool('tank', 1e6, null, 'water'), stage('ro', 'pullAny', { table: 'demand', rated: 'feed' }), pool('store', 0, null, 'water')],
      edges: [line('feed', 'tank', 'ro', '100', { unit: 'CMH' }), line('product', 'ro', 'store', '100', { unit: 'CMH' })],
    }
    const r = go(g, { kinds: WATER, time: HOUR, timetables: [table] })
    expect(r.report.diagnostics).toEqual([])
    expect(r.report.runs![0]!.target).toBe(0.5)
    expect(r.report.runs![0]!.state).toBe('met')
  })

  it('a document with no rule has no `runs` key, at any version', () => {
    const g = { nodes: [pool('t', 10), pool('s', 0)], edges: [line('e', 't', 's', '1')] }
    expect('runs' in go(g).report).toBe(false)
  })

  it('a rule on an earlier model version is not read', () => {
    const g = plant('pullAny', asks('0.5'))
    const r = step(g.nodes, g.edges, initSim(g.nodes), 1, 5)
    expect('runs' in r.report).toBe(false)
    expect(r.report.events.find((e) => e.edgeId === 'feed')?.amount).toBe(100)
  })
})

describe('a group with a Gate is refused, before any target exists (§M6-3)', () => {
  // a target does not hold a router-fed Converter's take from its Pools, so no rule may
  // reach that path: each of these must refuse the step, and move nothing
  const shapes: [string, G][] = [
    [
      'a Gate feeding the stage',
      {
        nodes: [pool('sig', 0), pool('tank', 1000), gate('g'), stage('ro', 'pullAny', asks('0.5')), pool('side', 1000), pool('store', 0)],
        edges: [line('in', 'tank', 'g', '100'), line('gr', 'g', 'ro', '100'), line('own', 'side', 'ro', '50'), line('out', 'ro', 'store', '100')],
      },
    ],
    [
      'a Gate after the stage',
      {
        nodes: [pool('sig', 0), pool('tank', 1000), stage('ro', 'pullAny', asks('0.5')), gate('g'), pool('store', 0)],
        edges: [line('in', 'tank', 'ro', '100'), line('rg', 'ro', 'g', '100'), line('out', 'g', 'store', '100')],
      },
    ],
    [
      'a Gate on the far end of a chain',
      {
        nodes: [pool('sig', 0), pool('tank', 1000), gate('g'), stage('a', 'pullAny'), stage('ro', 'pullAny', asks('0.5')), pool('store', 0)],
        edges: [line('in', 'tank', 'g', '100'), line('ga', 'g', 'a', '100'), line('ab', 'a', 'ro', '100'), line('out', 'ro', 'store', '100')],
      },
    ],
    [
      'a Gate with two supplies',
      {
        nodes: [pool('sig', 0), pool('t1', 1000), pool('t2', 1000), stage('a', 'pullAny'), stage('b', 'pullAny'), gate('g'), stage('ro', 'pullAny', asks('0.5')), pool('store', 0)],
        edges: [line('i1', 't1', 'a', '10'), line('i2', 't2', 'b', '10'), line('ag', 'a', 'g', '10'), line('bg', 'b', 'g', '10'), line('gr', 'g', 'ro', '20'), line('out', 'ro', 'store', '20')],
      },
    ],
  ]

  for (const [name, g] of shapes) {
    it(name, () => {
      const id = g.nodes.find((n) => (n.data as { run?: unknown }).run)!.id
      expect(runGroupOf(g.nodes, g.edges, id).ok).toBe(false)
      expect(runFindings(g.nodes, g.edges, [], [], undefined, MV)).toEqual([{ code: 'group-shape', stage: id }])
      const r = go(g)
      expect(r.report.events).toEqual([])
      expect(r.report.diagnostics).toHaveLength(1)
      expect(r.state.step).toBe(0)
      expect(r.state.values).toEqual(initSim(g.nodes).values)
    })
  }

  it('the refusal comes before a target is worked out', () => {
    const g = shapes[0]![1]
    expect(go(g).report.runs).toBeUndefined()
  })

  it('a chain of Converters with no Gate is accepted', () => {
    const g = chain('pullAny', 'pullAny', asks('0.5'))
    expect(runGroupOf(g.nodes, g.edges, 'a')).toEqual({ members: ['a', 'b'], ok: true })
  })
})

describe('the group’s report: the design’s boundary table (§M6-5)', () => {
  const state = (g: G) => {
    const r = report(g)
    return [r.state, r.why]
  }

  it('B1 target 0 is off, by the rule', () => {
    expect(state(plant('pullAny', asks('0')))).toEqual(['off', 'rule'])
  })

  it('B2–B4 a target at or below the engine’s floor stops, and says so', () => {
    expect(state(plant('pullAny', asks('0.0000000005')))).toEqual(['stopped', 'floor'])
    expect(state(plant('pullAll', asks('0.0000000005')))).toEqual(['stopped', 'floor'])
    expect(state(plant('pullAny', asks('0.000000001')))).toEqual(['stopped', 'floor'])
  })

  it('B5 a target just above the floor is met', () => {
    expect(state(plant('pullAny', asks('0.000000002')))).toEqual(['met', null])
  })

  it('B7, B8 feed for less than a small target: `pull any` is short, `pull all` stops', () => {
    expect(state(plant('pullAny', asks('0.000000002'), { feed: 1.5e-7 }))).toEqual(['short', 'supply'])
    const r = report(plant('pullAll', asks('0.000000002'), { feed: 1.5e-7 }))
    expect([r.state, r.why, r.cause]).toEqual(['stopped', 'pullAll', 'supply'])
  })

  it('B10–B12 either side of the ratio', () => {
    expect(state(plant('pullAny', asks('0.5'), { feed: 50 * (1 - 5e-10) }))).toEqual(['met', null])
    expect(state(plant('pullAny', asks('0.5'), { feed: 50 * (1 - 2e-9) }))).toEqual(['short', 'supply'])
    expect(state(plant('pullAll', asks('0.5'), { feed: 50 * (1 - 2e-9) }))).toEqual(['stopped', 'pullAll'])
  })

  it('B14 a target of 1 keeps today’s `pull all` tolerance', () => {
    expect(state(plant('pullAll', asks('1'), { feed: 100 * (1 - 5e-10) }))).toEqual(['met', null])
  })

  it('names the limit: what the target needed, and what was there', () => {
    const feed = report(plant('pullAny', asks('0.5'), { feed: 30 }))
    expect([feed.state, feed.why, feed.pool, feed.needed, feed.had]).toEqual(['short', 'supply', 'tank', 50, 30])
    expect(feed.moved).toBeCloseTo(0.3, 12)
    const power = report(plant('pullAny', asks('0.5'), { power: 60 }))
    expect([power.pool, power.needed, power.had]).toEqual(['panel', 150, 60])
    const room = report(plant('pullAny', asks('0.5'), { room: 9 }))
    expect([room.why, room.pool, room.needed, room.had]).toEqual(['room', 'store', 22.5, 9])
  })

  it('both short: the tighter names the limit, and on a tie supply comes first', () => {
    expect(report(plant('pullAny', asks('0.5'), { feed: 30, room: 9 })).pool).toBe('store')
    expect(report(plant('pullAny', asks('0.5'), { feed: 20, room: 9 })).why).toBe('supply')
  })

  it('a rule asking for less than 0, below its lowest run, or above 1', () => {
    const empty = plant('pullAny', { tank: 'sig', level: '0', band: '1', side: 'empty' })
    const nodes = empty.nodes.map((n) => (n.id === 'sig' ? pool('sig', 0.2) : n))
    const negative = { ...empty, nodes: nodes.map((n) => (n.id === 'ro' ? stage('ro', 'pullAny', { tank: 'sig', level: '1', band: '1', side: 'fill' }) : n)) }
    expect(report(negative).target).toBeCloseTo(0.8, 12)
    expect(state(plant('pullAny', asks('0.3', { lowest: '0.5' })))).toEqual(['off', 'lowest'])
    const capped = report(plant('pullAny', asks('1.3')))
    expect([capped.target, capped.capped, capped.state]).toEqual([1, true, 'met'])
  })

  it('an activator wins, in either mode', () => {
    for (const mode of ['pullAll', 'pullAny'] as const) {
      const g = plant(mode, asks('0.5'))
      const held = { nodes: [...g.nodes, pool('flag', 0)], edges: [...g.edges, activator('off', 'flag', 'ro', '>= 1')] }
      expect(state(held)).toEqual(['off', 'activator'])
    }
  })

  it('a met group names no limit', () => {
    const r = report(plant('pullAny', asks('0.5'), { feed: 60 }))
    expect([r.state, r.pool, r.needed, r.had]).toEqual(['met', null, null, null])
  })

  it('the basis is the largest line, and moved reads it', () => {
    const r = report(plant('pullAny', asks('0.5')))
    expect(r.basis).toBe('power')
    expect(r.moved).toBe(0.5)
  })
})

describe('a chain holds one number', () => {
  it('the smaller of two rules decides, and both stay listed', () => {
    const r = report(chain('pullAny', 'pullAny', asks('0.6'), asks('0.4')))
    expect(r.target).toBe(0.4)
    expect(r.decidedBy).toBe('b')
    expect(r.rules.map((x) => [x.stage, x.target])).toEqual([['a', 0.6], ['b', 0.4]])
    expect(r.state).toBe('met')
  })

  it('on a tie the lowest id decides', () => {
    expect(report(chain('pullAny', 'pullAny', asks('0.4'), asks('0.4'))).decidedBy).toBe('a')
  })

  it('a second member’s short power holds the group', () => {
    const r = report(chain('pullAny', 'pullAny', asks('0.5'), undefined, 60))
    expect([r.state, r.why, r.pool, r.needed, r.had]).toEqual(['short', 'supply', 'panel', 150, 60])
    expect(r.moved).toBeCloseTo(0.2, 12)
  })

  it('under `pull all` it stops', () => {
    const r = report(chain('pullAll', 'pullAll', asks('0.5'), undefined, 60))
    expect([r.state, r.why, r.cause]).toEqual(['stopped', 'pullAll', 'supply'])
    expect(report(chain('pullAny', 'pullAll', asks('0.5'), undefined, 60)).state).toBe('stopped')
  })

  it('an activator on either member holds the whole chain off', () => {
    for (const member of ['a', 'b']) {
      const g = chain('pullAny', 'pullAny', asks('0.5'))
      const held = { nodes: [...g.nodes, pool('flag', 0)], edges: [...g.edges, activator('off', 'flag', member, '>= 1')] }
      const r = go(held)
      expect([r.report.runs![0]!.state, r.report.runs![0]!.why, r.report.runs![0]!.moved]).toEqual(['off', 'activator', 0])
      expect(r.report.events).toEqual([])
    }
  })

  // #622 item 1 — this asserted only inside a loop over the step's events, so a chain that moved
  // nothing (no events) passed with no assertion run, and so did one that stopped partway. Each
  // step's amounts are now stated: the chain runs at the target 0.25 on every line, every step,
  // and the store holds the twelve steps' worth. A run above the target, below it, a stop at any
  // step, or no run at all fails.
  it('a rule on a chain runs it at the target, never above, at every step', () => {
    const g = chain('pullAny', 'pullAny', asks('0.25'))
    let st = initSim(g.nodes)
    for (let i = 0; i < 12; i++) {
      const r = step(g.nodes, g.edges, st, 1, MV)
      const moved: Record<string, number> = {}
      for (const e of r.report.events) moved[e.edgeId] = (moved[e.edgeId] ?? 0) + e.amount
      expect(Object.keys(moved).sort(), `step ${i + 1}: every line of the chain moved`).toEqual(['in', 'mid', 'out', 'pw'])
      // 0.25 of each line's flow: in 100, mid 100, pw 300, out 100
      for (const [line, want] of [['in', 25], ['mid', 25], ['pw', 75], ['out', 25]] as const) expect(moved[line], `step ${i + 1}: ${line}`).toBeCloseTo(want, 9)
      expect([r.report.runs![0]!.state, r.report.runs![0]!.moved], `step ${i + 1}: the run`).toEqual(['met', 0.25])
      st = r.state
    }
    expect(st.values.store).toBeCloseTo(300, 9)
  })
})

// Issue #586 (engine revision 17; SEMANTICS-E.md §E19). A target a document states at or under
// the floor is no run (§M6-5, B2 to B4 above, on a stage alone). A chain runs at one number, so
// the floor is the group's: the chain stops as a whole, before anything is taken. On revision 16
// the member with the target took its inputs, and what the member before it handed over, and
// made nothing: the group read `met` and 2,000 units a step were gone at rates of 10^12.
describe('the floor of a stated target is the group’s (issue #586)', () => {
  type Rule = ReturnType<typeof asks>
  /** tank → a → b → store, b also takes from panel; every rate times 10^scale */
  const big = (scale: number, a: Mode, b: Mode, ruleA?: Rule, ruleB?: Rule) => {
    const rate = (k: number) => String(BigInt(k) * 10n ** BigInt(scale))
    return {
      nodes: [pool('sig', 0), pool('tank', 10 ** (scale + 4)), pool('panel', 10 ** (scale + 4)), stage('a', a, ruleA), stage('b', b, ruleB), pool('store', 0)],
      edges: [line('in', 'tank', 'a', rate(1)), line('mid', 'a', 'b', rate(1)), line('pw', 'panel', 'b', rate(3)), line('out', 'b', 'store', rate(1))],
    }
  }
  /** three in a row: tank → a → b → c → store */
  const three = (ruleA?: Rule, ruleB?: Rule, ruleC?: Rule) => ({
    nodes: [pool('sig', 0), pool('tank', 1e6), pool('panel', 1e6), stage('a', 'pullAny', ruleA), stage('b', 'pullAny', ruleB), stage('c', 'pullAny', ruleC), pool('store', 0)],
    edges: [line('in', 'tank', 'a', '100'), line('ab', 'a', 'b', '100'), line('pw', 'panel', 'b', '300'), line('bc', 'b', 'c', '100'), line('out', 'c', 'store', '100')],
  })
  /** the exact amount each line moved, off the step's record */
  const moved = (r: StepResult) => Object.fromEntries((r.report.moves ?? []).map((m) => [m.edgeId, `${m.num}/${m.den}`]))
  /** the whole group stood still: no move in the record, no event, nobody fired, every Pool as it was */
  const stoodStill = (g: G, name: string) => {
    const r = go(g)
    expect(moved(r), `${name}: the record`).toEqual({})
    expect(r.report.events, `${name}: the events`).toEqual([])
    expect(r.report.fired, `${name}: who fired`).toEqual([])
    expect(r.state.values, `${name}: the Pools`).toEqual(initSim(g.nodes).values)
    const run = r.report.runs![0]!
    expect([run.state, run.why, run.moved], `${name}: the group's report`).toEqual(['stopped', 'floor', 0])
    expect(r.report.notices, `${name}: the notice of a stopped group`).toMatchObject([{ kind: 'runHeld', state: 'stopped' }])
  }

  for (const wanted of ['0.0000000005', '0.000000001']) {
    it(`a chain whose second member states ${wanted} stands still, in either mode of either member`, () => {
      for (const [a, b] of [['pullAny', 'pullAny'], ['pullAll', 'pullAny'], ['pullAny', 'pullAll'], ['pullAll', 'pullAll']] as const) {
        stoodStill(chain(a, b, undefined, asks(wanted)), `${a} → ${b}`)
        stoodStill(chain(a, b, asks('0.5'), asks(wanted)), `${a} (asks 0.5) → ${b}`)
      }
    })

    it(`a chain whose FIRST member states ${wanted} stands still too`, () => {
      stoodStill(chain('pullAny', 'pullAny', asks(wanted)), 'a states it')
      stoodStill(chain('pullAny', 'pullAny', asks(wanted), asks('0.5')), 'a states it, b asks 0.5')
    })

    it(`three in a row, the target of ${wanted} on any one of them: all three stand still`, () => {
      stoodStill(three(asks(wanted)), 'on the first')
      stoodStill(three(undefined, asks(wanted)), 'on the second')
      stoodStill(three(undefined, undefined, asks(wanted)), 'on the third')
    })

    it(`at rates of 10^12 a chain with ${wanted} takes nothing (it took 2,000 units and more a step and made nothing)`, () => {
      stoodStill(big(12, 'pullAny', 'pullAny', undefined, asks(wanted)), 'rates of 10^12')
      stoodStill(big(12, 'pullAll', 'pullAny', asks('0.5'), asks(wanted)), 'rates of 10^12, `pull all` first')
    })
  }

  it('just above the floor the chain runs, every line at the target: nothing of the group floor reaches it', () => {
    const r = go(chain('pullAny', 'pullAny', undefined, asks('0.000000002')))
    expect(moved(r)).toEqual({ in: '1/5000000', mid: '1/5000000', pw: '3/5000000', out: '1/5000000' })
    expect([r.report.runs![0]!.state, r.report.runs![0]!.why]).toEqual(['met', null])
    expect(r.state.values.store).toBe(2e-7)
    const large = go(big(12, 'pullAny', 'pullAny', undefined, asks('0.000000002')))
    expect(moved(large)).toEqual({ in: '2000/1', mid: '2000/1', pw: '6000/1', out: '2000/1' })
    expect(large.state.values.store).toBe(2000)
  })

  it('no member of a chain takes anything it makes nothing of, at any of the three targets', () => {
    for (const wanted of ['0.0000000005', '0.000000001', '0.000000002']) {
      for (const g of [chain('pullAny', 'pullAny', undefined, asks(wanted)), chain('pullAny', 'pullAny', asks(wanted)), three(undefined, asks(wanted)), big(12, 'pullAny', 'pullAny', undefined, asks(wanted))]) {
        const moves = go(g).report.moves ?? []
        for (const n of g.nodes) {
          if (n.data.kind !== 'converter') continue
          const takes = moves.some((m) => m.to === n.id)
          const makes = moves.some((m) => m.from === n.id)
          expect([n.id, wanted, takes, makes], 'takes and makes go together').toEqual([n.id, wanted, makes, makes])
        }
      }
    }
  })

  it('a stage on its own at the floor is as it was: nothing moves, and it says so', () => {
    for (const wanted of ['0.0000000005', '0.000000001']) {
      stoodStill(plant('pullAny', asks(wanted)), 'alone')
      stoodStill(plant('pullAll', asks(wanted)), 'alone, `pull all`')
    }
  })
})

describe('findings refuse the step', () => {
  const rated = (rule: Partial<RunRule>, flow = '100', unit?: string, opts: { time?: DocTime; kinds?: ResourceKindDecl[]; tables?: Timetable[] } = {}) => {
    const table = DEMAND
    const nodes = [pool('tank', 1000, null, 'water'), stage('ro', 'pullAny', { table: 'demand', rated: 'feed', ...rule }), pool('store', 0, null, 'water'), pool('elsewhere', 0, null, 'water')]
    const edges = [line('feed', 'tank', 'ro', flow, unit ? { unit } : {}), line('product', 'ro', 'store', '100'), line('other', 'store', 'elsewhere', '1', { unit: 'CMH' })]
    return runFindings(nodes, edges, opts.tables ?? [table], opts.kinds ?? WATER, 'time' in opts ? opts.time : HOUR, MV).map((f) => f.code)
  }

  it('accepts a line with a rate unit, and an amount per time', () => {
    expect(rated({}, '100', 'CMH')).toEqual([])
  })

  it('each §M6-3 refusal', () => {
    expect(rated({ rated: 'other' }, '100', 'CMH')).toEqual(['rated-outside'])
    expect(rated({ rated: 'gone' }, '100', 'CMH')).toEqual(['rated-missing'])
    expect(rated({ rated: undefined }, '100', 'CMH')).toEqual(['rated-needed'])
    expect(rated({ table: 'gone' }, '100', 'CMH')).toEqual(['unknown-table'])
    expect(rated({}, '0', 'CMH')).toEqual(['rated-zero'])
    expect(rated({}, '0.0', 'CMH')).toEqual(['rated-zero'])
    for (const flow of ['', 'all', '50%', '1-3', '2D6', '@p', '~t']) expect(rated({}, flow, 'CMH')).toEqual(['rated-not-a-number'])
    expect(rated({}, '100')).toEqual(['rated-no-time'])
    expect(rated({}, '100', 'CMH', { time: undefined })).toEqual(['no-step'])
  })

  it('the refusals that need the rest of the document', () => {
    expect(rated({ table: undefined, tank: 'tank', level: '1', band: '1', side: 'fill' }, '100', 'CMH')).toEqual(['rated-unused'])
    expect(rated({}, '100', 'CMH', { kinds: [] })).toEqual(['bad-unit'])
    const huge = `1${'0'.repeat(400)}`
    expect(rated({}, huge, 'CMH')).toEqual(['rated-out-of-range'])
  })

  it('a table read by a line of another kind', () => {
    const power: ResourceKindDecl[] = [...WATER, { name: 'power', conserved: false, baseUnit: 'kWh', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }]
    const nodes = [pool('tank', 1000, null, 'water'), stage('ro', 'pullAny', { table: 'demand', rated: 'feed' }), pool('store', 0, null, 'water'), pool('grid', 0, null, 'power')]
    const edges = [line('feed', 'tank', 'ro', '100', { unit: 'CMH' }), line('product', 'ro', 'store', '100'), line('reads', 'grid', 'ro', '~demand')]
    expect(runFindings(nodes, edges, [DEMAND], power, HOUR, MV).map((f) => f.code)).toEqual(['two-kinds'])
  })

  it('a line with no kind', () => {
    const nodes = [pool('tank', 1000), stage('ro', 'pullAny', { table: 'demand', rated: 'feed' }), pool('store', 0)]
    const edges = [line('feed', 'tank', 'ro', '100', { unit: 'CMH' }), line('product', 'ro', 'store', '100')]
    expect(runFindings(nodes, edges, [DEMAND], WATER, HOUR, MV).map((f) => f.code)).toEqual(['no-kind'])
  })

  it('a `stop` table a rule reads ends the run before the rule is used', () => {
    const table: Timetable = { ...DEMAND, after: 'stop', end: '1' }
    const g = {
      nodes: [pool('tank', 1e6, null, 'water'), stage('ro', 'pullAny', { table: 'demand', rated: 'feed' }), pool('store', 0, null, 'water')],
      edges: [line('feed', 'tank', 'ro', '100', { unit: 'CMH' }), line('product', 'ro', 'store', '100', { unit: 'CMH' })],
    }
    const o = { kinds: WATER, time: HOUR, timetables: [table] }
    const first = step(g.nodes, g.edges, initSim(g.nodes, o), 1, MV, o)
    expect(first.state.ended).toBe(false)
    const second = step(g.nodes, g.edges, first.state, 1, MV, o)
    expect(second.state.ended).toBe(true)
    expect(second.report.notices).toEqual([{ kind: 'timetableEnded', tableId: 'demand', label: 'Demand' }])
  })

  it('a tiny rate is not refused at a short step: the test is on the exact value', () => {
    const second: DocTime = { step: { value: 1, unit: 's' } }
    expect(rated({}, '0.00000001', 'CMD', { time: second })).toEqual([])
  })

  it('a tank that is gone, or not a Pool', () => {
    const g = plant('pullAny', asks('0.5', { tank: 'gone' }))
    expect(runFindings(g.nodes, g.edges, [], [], undefined, MV)).toEqual([{ code: 'unknown-tank', stage: 'ro' }])
    const h = plant('pullAny', asks('0.5', { tank: 'ro' }))
    expect(runFindings(h.nodes, h.edges, [], [], undefined, MV)).toEqual([{ code: 'bad-tank', stage: 'ro' }])
  })

  it('a rule on a node that is not a Converter', () => {
    const n = { ...pool('t', 1), data: { ...pool('t', 1).data, run: asks('0.5') } } as unknown as LoopNode
    expect(runFindings([n], [], [], [], undefined, MV)).toEqual([{ code: 'not-a-converter', stage: 't' }])
  })

  it('a rate that is not finite refuses the step, and moves nothing', () => {
    const g = plant('pullAny', { tank: 'sig', level: '1', band: '0.' + '0'.repeat(320) + '1', side: 'fill' })
    const r = go(g)
    expect(r.report.events).toEqual([])
    expect(r.report.diagnostics).toHaveLength(1)
    expect(r.state.step).toBe(0)
  })
})

describe('a tank rule’s explicit unit must mean what it says (§M6-3)', () => {
  // 500 L is 0.5 m³: read as m³ the same rule would ask for 500, and run at full
  const KINDS: ResourceKindDecl[] = [{ name: 'water', conserved: false, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }], rateUnits: [{ name: 'MLD', factor: '1000', per: 'd' }] }]
  const rule = (unit?: string): RunRule => ({ tank: 'sig', level: '500', band: '1000', side: 'fill', ...(unit ? { unit } : {}) })
  const doc = (run: RunRule, resourceType: string | undefined = 'water') => ({
    nodes: [pool('sig', 0, null, resourceType), pool('tank', 1e6, null, 'water'), stage('ro', 'pullAny', run), pool('store', 0, null, 'water')],
    edges: [line('feed', 'tank', 'ro', '100'), line('out', 'ro', 'store', '100')],
  })
  const o = { kinds: KINDS, time: HOUR }
  const findings = (g: G, kinds = KINDS) => runFindings(g.nodes, g.edges, [], kinds, HOUR, MV)

  /** the same rule, by way of a file */
  const fromFile = (run: RunRule) => {
    const g = doc(run)
    return deserialize(JSON.stringify({ schema: 'loop-studio/graph/6', version: 1, nodes: g.nodes, edges: g.edges, kinds: KINDS, time: HOUR }))
  }

  const refused = (r: StepResult) => {
    expect(r.report.events).toEqual([])
    expect(r.report.runs).toBeUndefined()
    expect(r.report.diagnostics).toHaveLength(1)
    expect(r.report.diagnostics[0]).toContain('unit')
    expect(r.state.step).toBe(0)
  }

  it('a unit the tank’s kind does not hold refuses the run, given straight to `step()`', () => {
    const g = doc(rule('gone'))
    expect(findings(g)).toEqual([{ code: 'bad-tank-unit', stage: 'ro' }])
    refused(go(g, o))
  })

  it('and the same rule read from a file', () => {
    const d = fromFile(rule('gone'))
    expect(runFindings(d.nodes, d.edges, [], d.kinds, d.time, MV)).toEqual([{ code: 'bad-tank-unit', stage: 'ro' }])
    refused(step(d.nodes, d.edges, initSim(d.nodes, { kinds: d.kinds, time: d.time }), 1, MV, { kinds: d.kinds, time: d.time }))
  })

  it('a rate unit on a tank is refused: a level is an amount', () => {
    expect(findings(doc(rule('MLD')))).toEqual([{ code: 'bad-tank-unit', stage: 'ro' }])
  })

  it('a tank with no declared kind has no units to name', () => {
    expect(findings(doc(rule('L'), 'unnamed'))).toEqual([{ code: 'bad-tank-unit', stage: 'ro' }])
    expect(findings(doc(rule('L')), [])).toEqual([{ code: 'bad-tank-unit', stage: 'ro' }])
  })

  it('a unit the kind holds is read in it, and the base unit by name is accepted', () => {
    expect(findings(doc(rule('L')))).toEqual([])
    const litres = go(doc(rule('L')), o).report.runs![0]!
    expect(litres.target).toBe(0.5)
    expect(findings(doc({ ...rule('m³'), level: '0.5', band: '1' }))).toEqual([])
    expect(go(doc({ ...rule('m³'), level: '0.5', band: '1' }), o).report.runs![0]!.target).toBe(0.5)
  })

  it('a file’s rule in a valid unit runs as the same rule does', () => {
    const d = fromFile(rule('L'))
    const r = step(d.nodes, d.edges, initSim(d.nodes, { kinds: d.kinds, time: d.time }), 1, MV, { kinds: d.kinds, time: d.time })
    expect(r.report.runs![0]!.target).toBe(0.5)
  })

  it('no `unit` key still reads the tank’s own unit', () => {
    expect(findings(doc(rule()))).toEqual([])
    expect(go(doc({ ...rule(), level: '0.5', band: '1' }), o).report.runs![0]!.target).toBe(0.5)
  })
})

describe('the read of a stored rule', () => {
  const bad = (raw: unknown) => readRunRule(raw).ok
  it('refuses what cannot mean anything', () => {
    expect(bad({})).toBe(false)
    expect(bad({ tank: 'a', level: '1', band: '0', side: 'fill' })).toBe(false)
    expect(bad({ tank: 'a', level: '-1', band: '1', side: 'fill' })).toBe(false)
    expect(bad({ tank: 'a', level: '1', band: '1', side: 'up' })).toBe(false)
    expect(bad({ tank: 'a', level: '1e3', band: '1', side: 'fill' })).toBe(false)
    expect(bad({ level: '1' })).toBe(false)
    expect(bad({ table: 't', lowest: '1.5' })).toBe(false)
  })
  it('reads a tank rule, a table rule, and both', () => {
    expect(bad({ tank: 'a', level: '1', band: '1', side: 'fill' })).toBe(true)
    expect(bad({ table: 't', rated: 'e' })).toBe(true)
    expect(bad({ tank: 'a', level: '1', band: '1', side: 'empty', table: 't', rated: 'e', lowest: '0.5' })).toBe(true)
  })
  it('a step’s plan takes no memory: it is a function of the values and the step', () => {
    const g = plant('pullAny', asks('0.5'))
    const a = planRuns(g.nodes, g.edges, [], [], undefined, { sig: 0 }, 1, MV)
    const b = planRuns(g.nodes, g.edges, [], [], undefined, { sig: 0 }, 1, MV)
    expect(a).toEqual(b)
  })
})

describe('#860 — the report reads each line at the rate the step ran it at (§M6-5)', () => {
  // the report read a line's rate as `Number(flow)`: `@p`, `2d6` and `1-3` were no rate, so a
  // group that moved its target had no basis line and read stopped, with a runHeld notice
  const param = (id: string, value: number): LoopNode => ({ id, type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: id, value } }) as unknown as LoopNode
  const pair = (feed: string, product: string, extra: LoopNode[] = []): G => ({
    nodes: [pool('sig', 0), pool('tank', 1e6), param('p', 100), param('q', 10), stage('ro', 'pullAny', asks('0.5')), pool('store', 0), ...extra],
    edges: [line('feed', 'tank', 'ro', feed), line('product', 'ro', 'store', product)],
  })
  const at = (g: G, seed: number): StepResult => step(g.nodes, g.edges, initSim(g.nodes), seed, MV)
  const moves = (r: StepResult) => Object.fromEntries(r.report.events.map((e) => [e.edgeId, e.amount]))
  /** the same document without the rule */
  const unruled = (g: G): G => ({ ...g, nodes: g.nodes.map((n) => (n.id === 'ro' ? stage('ro', 'pullAny') : n)) })
  /** the stage held off while `flag` is below 1 */
  const held = (g: G): G => ({ nodes: [...g.nodes, pool('flag', 0)], edges: [...g.edges, activator('off', 'flag', 'ro', '>= 1')] })

  it('a group on Parameter lines that moved its target reads met, with no notice', () => {
    const r = go(pair('@p', '@p'))
    expect(moves(r)).toEqual({ feed: 50, product: 50 })
    expect(r.report.runs![0]).toMatchObject({ target: 0.5, moved: 0.5, basis: 'feed', state: 'met', why: null })
    expect(r.report.notices).toEqual([])
    expect(r.report.diagnostics).toEqual([])
  })

  it('a group on dice and range lines reads met at each step’s own draw, on every seed', () => {
    for (const [feed, product] of [['2d6', '2d6'], ['1-3', '1-3'], ['2d6', '1-3']]) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const r = at(pair(feed, product), seed)
        const run = r.report.runs![0]!
        expect(run.state, `${feed} / ${product}, seed ${seed}`).toBe('met')
        expect(run.moved).toBeCloseTo(0.5, 12)
        expect(run.basis).not.toBeNull()
        expect(r.report.notices).toEqual([])
      }
    }
  })

  it('the basis is the line with the larger engine rate, whatever the text says', () => {
    // @p is 100 and @q is 10: the Parameter line is the basis over a stated 40, the stated 40 over @q
    expect(report(pair('@p', '40'))).toMatchObject({ basis: 'feed', moved: 0.5, state: 'met' })
    expect(report(pair('@q', '40'))).toMatchObject({ basis: 'product', moved: 0.5, state: 'met' })
  })

  it('a group that moved part of its target on Parameter lines reads short, naming the Pool', () => {
    const g = pair('@p', '@p')
    const r = go({ ...g, nodes: g.nodes.map((n) => (n.id === 'tank' ? pool('tank', 20) : n)) })
    expect(moves(r)).toEqual({ feed: 20, product: 20 })
    expect(r.report.runs![0]).toMatchObject({ moved: 0.2, state: 'short', why: 'supply', pool: 'tank' })
  })

  it('a percent or `all` on the lines moves nothing and reads stopped, held by a line at rate 0, beside the engine’s own words', () => {
    // the engine refuses both on a Converter's connection (#396, #471 item 5); the reason is
    // the refused line's rate of 0 (#901), not the floor
    for (const flow of ['50%', 'all']) {
      const r = go(pair(flow, flow))
      expect(r.report.events, flow).toEqual([])
      expect(r.report.runs![0]).toMatchObject({ moved: 0, basis: null, state: 'stopped', why: 'zeroRate' })
      expect(r.report.diagnostics).toHaveLength(2)
    }
  })

  it('reading the rates publishes no diagnostic of its own, while the group runs and while it is held off', () => {
    // the same document without the rule says the same words: the report adds none, even for a
    // refused line or a draw on a group the activator holds off
    for (const g of [pair('50%', '2d6'), pair('all', '@p'), held(pair('50%', '2d6')), held(pair('0d6', '1-3'))]) {
      for (const seed of [1, 2]) expect(at(g, seed).report.diagnostics).toEqual(at(unruled(g), seed).report.diagnostics)
    }
    expect(at(held(pair('50%', '2d6')), 1).report.runs![0]).toMatchObject({ state: 'off', why: 'activator' })
  })

  it('reading the rates draws nothing: a stage held off on dice and range lines has no basis, and the next step moves what it would have', () => {
    // a draw is a function of (seed, step, line), so the step after must be the one the same
    // document without the rule takes, at half the run; the held-off step itself is that one too
    const g = held(pair('2d6', '1-3'))
    const release = (r: StepResult) => ({ ...r.state, values: { ...r.state.values, flag: 1 } })
    for (const seed of [1, 2, 3, 4, 5]) {
      const r1 = at(g, seed)
      const u1 = at(unruled(g), seed)
      expect(r1.report.runs![0]).toMatchObject({ state: 'off', why: 'activator', basis: null, moved: 0 })
      expect(r1.state).toEqual(u1.state)
      const r2 = step(g.nodes, g.edges, release(r1), seed, MV)
      const u2 = step(unruled(g).nodes, unruled(g).edges, release(u1), seed, MV)
      const full = moves(u2)
      expect(Object.keys(full).sort(), `seed ${seed}: both lines run on the next step`).toEqual(['feed', 'product'])
      expect(moves(r2)).toEqual({ feed: full.feed! / 2, product: full.product! / 2 })
      expect(r2.report.runs![0]).toMatchObject({ state: 'met', moved: 0.5 })
    }
  })
})

describe('#952 — `moved` reads the record of moves, not the events (§M6-5)', () => {
  // a move at or under the display threshold (1e-9) has no event but has moved (SEMANTICS-E.md
  // §E15); the report read the events, so a group whose basis line moved only under it read
  // stopped, with `floor` and a runHeld notice, though it ran
  const TINY = '0.000000000001'
  type L = [id: string, source: string, target: string, flow: string]
  const ro = (lines: L[], o: { tank?: number; wanted?: string } = {}): G => ({
    nodes: [pool('sig', 0), pool('tank', o.tank ?? 1e6), pool('panel', 1e6), stage('ro', 'pullAny', asks(o.wanted ?? '0.5')), pool('store', 0)],
    edges: lines.map(([id, s, t, flow]) => line(id, s, t, flow)),
  })
  const tiny = (o: { tank?: number; wanted?: string } = {}) => ro([['feed', 'tank', 'ro', TINY], ['product', 'ro', 'store', TINY]], o)
  const moved = (r: StepResult) => r.report.moves!.filter((m) => m.num !== '0').map((m) => m.edgeId).sort()

  it('a group whose lines all move under the threshold reads met, with no notice', () => {
    const r = go(tiny())
    expect(r.report.events).toEqual([])
    expect(moved(r)).toEqual(['feed', 'product'])
    expect(r.state.values.store).toBeCloseTo(5e-13, 25)
    const run = r.report.runs![0]!
    expect(run).toMatchObject({ basis: 'feed', state: 'met', why: null, pool: null })
    expect(run.moved).toBeCloseTo(0.5, 12)
    expect(r.report.notices).toEqual([])
  })

  it('an input at rate 0 beside lines under the threshold: the group moved, so it reads met', () => {
    const r = go(ro([['feed', 'tank', 'ro', '0'], ['power', 'panel', 'ro', TINY], ['product', 'ro', 'store', TINY]]))
    expect(r.report.events).toEqual([])
    expect(moved(r)).toEqual(['power', 'product'])
    const run = r.report.runs![0]!
    expect(run).toMatchObject({ basis: 'power', state: 'met', why: null })
    expect(run.moved).toBeCloseTo(0.5, 12)
  })

  it('under the threshold and short of the target: short, naming the Pool', () => {
    // the tank holds a fifth of what the target needs from it: a tenth of a full run
    const r = go(tiny({ tank: 1e-13 }))
    expect(r.report.events).toEqual([])
    const run = r.report.runs![0]!
    expect(run).toMatchObject({ basis: 'feed', state: 'short', why: 'supply', pool: 'tank' })
    expect(run.moved).toBeCloseTo(0.1, 12)
  })

  it('a line above the threshold beside one under it is read as before', () => {
    const r = go(ro([['feed', 'tank', 'ro', '10'], ['product', 'ro', 'store', TINY]]))
    expect(r.report.events.map((e) => e.edgeId)).toEqual(['feed'])
    expect(r.report.runs![0]).toMatchObject({ basis: 'feed', moved: 0.5, state: 'met' })
  })

  it('a group that moved nothing still reads stopped: an empty tank, and a target at the floor', () => {
    const empty = go(tiny({ tank: 0 }))
    expect(moved(empty)).toEqual([])
    expect(empty.report.runs![0]).toMatchObject({ moved: 0, state: 'stopped', why: 'supply', pool: 'tank' })
    const floor = go(tiny({ wanted: '0.0000000005' }))
    expect(moved(floor)).toEqual([])
    expect(floor.report.runs![0]).toMatchObject({ moved: 0, state: 'stopped', why: 'floor' })
  })
})

describe('#901 — a group a line at rate 0 held says so; `floor` is the target at the floor (§M6-5)', () => {
  // the report gave `floor` to every group that moved nothing with no Pool short, so a range
  // line that drew 0, or a rate a Converter refuses, read "its target is too small"
  type L = [id: string, dir: 'in' | 'out', flow: string]
  const ro = (lines: L[], wanted = '0.5'): G => ({
    nodes: [pool('sig', 0), pool('tank', 1e6), stage('ro', 'pullAny', asks(wanted)), pool('store', 0)],
    edges: lines.map(([id, dir, flow]) => (dir === 'in' ? line(id, 'tank', 'ro', flow) : line(id, 'ro', 'store', flow))),
  })
  const source = (id: string): LoopNode =>
    ({ id, type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: id, activation: 'automatic', mode: 'pushAny' } }) as unknown as LoopNode
  /** the lines of `lines` that drew 0 on `seed`, read with no Converter: a draw is a function of
   *  (seed, step, line id, flow), so the same lines from a Source into a Pool move what they drew */
  const drewZero = (lines: L[], seed: number): string[] => {
    const nodes = lines.flatMap(([id]) => [source(`${id}-from`), pool(`${id}-to`, 0)])
    const r = step(nodes, lines.map(([id, , flow]) => line(id, `${id}-from`, `${id}-to`, flow)), initSim(nodes), seed, MV)
    const drew = new Set(r.report.events.map((e) => e.edgeId))
    return lines.map(([id]) => id).filter((id) => !drew.has(id))
  }
  const at = (g: G, seed: number) => step(g.nodes, g.edges, initSim(g.nodes), seed, MV)

  it('one input and one output on `0-2`: a draw of 0 on either stops the stage and is its reason; every other seed meets', () => {
    const lines: L[] = [['feed', 'in', '0-2'], ['product', 'out', '0-2']]
    const seen = { feed: 0, product: 0, both: 0, none: 0 }
    for (let seed = 1; seed <= 40; seed++) {
      const zero = drewZero(lines, seed)
      const r = at(ro(lines), seed)
      const run = r.report.runs![0]!
      if (zero.length === 0) {
        seen.none++
        expect(run, `seed ${seed}`).toMatchObject({ state: 'met', why: null })
      } else {
        if (zero.length === 2) seen.both++
        else seen[zero[0] as 'feed' | 'product']++
        expect(run, `seed ${seed}, drew 0: ${zero}`).toMatchObject({ moved: 0, state: 'stopped', why: 'zeroRate', pool: null })
        expect(r.report.notices).toEqual([{ kind: 'runHeld', group: 'ro', label: 'ro', state: 'stopped', limit: null, reason: 'zeroRate' }])
      }
    }
    // each way a draw of 0 can fall is among the seeds, so the test is not of one of them only
    expect(Object.values(seen).every((n) => n > 0), JSON.stringify(seen)).toBe(true)
  })

  it('two inputs on `0-2`: a draw of 0 on one is not the reason, the stage meets; it stops, held by them, only when both drew 0', () => {
    const lines: L[] = [['feed', 'in', '0-2'], ['power', 'in', '0-2'], ['product', 'out', '45'], ['brine', 'out', '55']]
    const seen = { one: 0, both: 0 }
    for (let seed = 1; seed <= 40; seed++) {
      const zero = drewZero(lines.slice(0, 2), seed)
      const run = at(ro(lines), seed).report.runs![0]!
      if (zero.length === 2) {
        seen.both++
        expect(run, `seed ${seed}`).toMatchObject({ moved: 0, state: 'stopped', why: 'zeroRate' })
      } else {
        if (zero.length === 1) seen.one++
        expect(run, `seed ${seed}, drew 0: ${zero}`).toMatchObject({ state: 'met', why: null })
      }
    }
    expect(seen.one > 0 && seen.both > 0, JSON.stringify(seen)).toBe(true)
  })

  it('a Parameter at 0 on a line holds the group the same way', () => {
    const g = ro([['feed', 'in', '@p'], ['product', 'out', '10']])
    const p = { id: 'p', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'p', value: 0 } } as unknown as LoopNode
    expect(report({ ...g, nodes: [...g.nodes, p] })).toMatchObject({ moved: 0, state: 'stopped', why: 'zeroRate' })
  })

  it('a target at or under the floor reads floor, with or without a line at 0, and a Pool short still names it', () => {
    expect(report(ro([['feed', 'in', '10'], ['product', 'out', '10']], '0.0000000001'))).toMatchObject({ state: 'stopped', why: 'floor' })
    expect(report(ro([['feed', 'in', '0'], ['product', 'out', '10']], '0.0000000001'))).toMatchObject({ state: 'stopped', why: 'floor' })
    const r = go(plant('pullAny', asks('0.5'), { feed: 0 }))
    expect(r.report.runs![0]).toMatchObject({ state: 'stopped', why: 'supply', pool: 'tank' })
    expect(r.report.notices[0]).toMatchObject({ kind: 'runHeld', reason: null, limit: { why: 'supply', poolId: 'tank' } })
  })

  it('a group that moved, however little, is not held by a line at 0 beside it (#952)', () => {
    const r = go(ro([['feed', 'in', '0'], ['power', 'in', '0.000000000001'], ['product', 'out', '0.000000000001']]))
    expect(r.report.runs![0]).toMatchObject({ state: 'met', why: null })
    expect(r.report.notices).toEqual([])
  })
})
