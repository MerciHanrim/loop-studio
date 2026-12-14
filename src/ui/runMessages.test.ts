import { describe, expect, it } from 'vitest'
import { buildRunCsv } from '../components/timelineCsv'
import { initSim, step } from '../engine/step'
import type { RunGroupReport, RunNotice } from '../engine/types'
import { unwrapIsolates } from '../i18n/bidiIsolate'
import en from '../i18n/locales/en'
import { runNotices, type RunFindingCode } from '../model/runRule'
import { GraphFileError } from '../model/serialize'
import type { LoopEdge, LoopNode } from '../model/types'
import { importErrorMessage } from './importError'
import { fullPercent, poolAmounts, runNoticeText, runOffText, runRefusalText, runStreak, runWarningText } from './runMessages'

// SEMANTICS-M6.md — what a person reads about a run rule. The words are the catalog's,
// with each slot filled, so a test here reads as the run bar does.

const t = (key: string, params: Record<string, string | number> = {}): string =>
  unwrapIsolates(Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), (en as Record<string, string>)[key] ?? key))
const nodes = [{ id: 'ro', data: { kind: 'converter', label: 'Reverse osmosis' } }] as unknown as LoopNode[]

describe('a refusal names the stage, and says what to fix', () => {
  const cases: [RunFindingCode, RegExp][] = [
    ['group-shape', /cannot steer a group with a Gate/],
    ['unknown-tank', /reads a tank/],
    ['bad-tank', /reads a tank/],
    ['bad-tank-unit', /reads a tank/],
    ['unknown-table', /timetable/],
    ['no-step', /timetable/],
    ['no-kind', /timetable/],
    ['bad-unit', /timetable/],
    ['two-kinds', /timetable/],
    ['rated-needed', /100 % line/],
    ['rated-unused', /100 % line/],
    ['rated-missing', /100 % line/],
    ['rated-outside', /100 % line/],
    ['rated-not-a-number', /100 % line/],
    ['rated-no-time', /100 % line/],
    ['rated-zero', /100 % line/],
    ['rated-out-of-range', /100 % line/],
    ['not-a-converter', /cannot be used/],
    ['bad-rule', /cannot be used/],
  ]
  for (const [code, words] of cases) {
    it(code, () => {
      const text = runRefusalText({ code, stage: 'ro' }, nodes, t as never)
      expect(text).toMatch(words)
      expect(text).toContain('Reverse osmosis')
    })
  }

  it('a stage that is gone is named by its id', () => {
    expect(runRefusalText({ code: 'group-shape', stage: 'gone' }, [], t as never)).toContain('gone')
  })
})

describe('why a stage is off, and what a step length asks', () => {
  const off = (why: RunGroupReport['why'], wanted = 0): RunGroupReport => ({ members: ['ro'], rules: [{ stage: 'ro', wanted, target: 0 }], target: 0, decidedBy: 'ro', capped: false, moved: 0, basis: null, state: 'off', why, cause: null, pool: null, needed: null, had: null })

  it('each reason has its words, and the lowest case both numbers', () => {
    expect(runOffText(off('rule'), undefined, t as never)).toBe('The rule asks for 0.')
    expect(runOffText(off('activator'), undefined, t as never)).toBe('An activator holds this stage off.')
    expect(runOffText(off('lowest', 0.3), '0.5', t as never)).toBe('Wanted 30 %, below the lowest run of 50 %.')
  })

  it('a warning gives both numbers in the tank’s reading', () => {
    const tank = [{ id: 'store', data: { kind: 'pool', label: 'Store' } }] as unknown as LoopNode[]
    const amount = (_p: string, n: number) => `${n} m³`
    expect(runWarningText({ code: 'band-under-step', stage: 'ro', tank: 'store', band: 10, amount: 45 }, tank, t as never, amount)).toContain('The band of 10 m³ is under the 45 m³ this stage moves at Store')
    expect(runWarningText({ code: 'level-under-pull', stage: 'ro', tank: 'store', level: 270, amount: 284 }, tank, t as never, amount)).toContain('The target level of 270 m³ is under the 284 m³ taken from Store')
    expect(runWarningText({ code: 'start-under-take', stage: 'ro', taker: 'ro', tank: 'store', start: 1250, amount: 1875 }, tank, t as never, amount)).toContain('Store starts with 1250 m³, under the 1875 m³')
    expect(runWarningText({ code: 'tank-under-take', stage: 'ro', tank: 'store', capacity: 1200, amount: 1800 }, tank, t as never, amount)).toContain('Store holds at most 1200 m³, under the 1800 m³')
  })
})

describe('a notice says what held the stage, and for how long', () => {
  const held = (state: 'short' | 'stopped', why: 'supply' | 'room' = 'supply'): RunNotice => ({ kind: 'runHeld', group: 'ro', label: 'RO', state, limit: { why, pool: 'Feed', poolId: 'feed', needed: 50, had: 30 }, reason: null })
  const plain = (_pool: string, base: number) => String(base)

  it('short and stopped, supply and room', () => {
    expect(runNoticeText(held('short'), 3, t as never, plain)).toBe('RO ran below its target: Feed held 30 of the 50 it needed. Steps in a row: 3.')
    expect(runNoticeText(held('short', 'room'), 1, t as never, plain)).toBe('RO ran below its target: Feed had room for 30 of 50. Steps in a row: 1.')
    expect(runNoticeText(held('stopped'), 2, t as never, plain)).toBe('RO did not run: Feed held 30 of the 50 it needed. Steps in a row: 2.')
    expect(runNoticeText(held('stopped', 'room'), 2, t as never, plain)).toBe('RO did not run: Feed had room for 30 of 50. Steps in a row: 2.')
  })

  it('reads a Pool’s amounts in the unit it is authored in', () => {
    const feed = { id: 'feed', data: { kind: 'pool', label: 'Feed', resourceType: 'water', unit: 'L' } } as unknown as LoopNode
    const kinds = [{ name: 'water', conserved: false, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }] as never
    expect(runNoticeText(held('short'), 1, t as never, poolAmounts([feed], kinds, undefined))).toBe('RO ran below its target: Feed held 30000 L of the 50000 L it needed. Steps in a row: 1.')
  })

  it('a Pool in no unit reads in its kind’s base unit, and with no kind as a bare number', () => {
    const named = { id: 'a', data: { kind: 'pool', label: 'A', resourceType: 'water' } } as unknown as LoopNode
    const bare = { id: 'b', data: { kind: 'pool', label: 'B' } } as unknown as LoopNode
    const amount = poolAmounts([named, bare], [{ name: 'water', conserved: false, baseUnit: 'm³' }] as never, undefined)
    expect(amount('a', 12.5)).toBe('12.5 m³')
    expect(amount('b', 12.5)).toBe('12.5')
  })

  it('cuts an amount to six figures, and never writes one with an exponent', () => {
    const amount = poolAmounts([], [], undefined)
    expect(amount('x', 1234.56789)).toBe('1234.57')
    expect(amount('x', 0.00000005)).toBe('0.00000005')
    expect(fullPercent(0.0000000005)).toBe('0.00000005')
  })

  it('the engine’s floor has no Pool to name', () => {
    expect(runNoticeText({ kind: 'runHeld', group: 'ro', label: 'RO', state: 'stopped', limit: null, reason: 'floor' }, 4, t as never, plain)).toBe('RO did not run: its target is too small to move anything. Steps in a row: 4.')
  })

  it('#901 — a line at rate 0 that held the group is said as such, not as the floor', () => {
    expect(runNoticeText({ kind: 'runHeld', group: 'ro', label: 'RO', state: 'stopped', limit: null, reason: 'zeroRate' }, 2, t as never, plain)).toBe('RO did not run: a connection it needs ran at a rate of 0 this step. Steps in a row: 2.')
  })

  it('#901 — a stop with no reason found says only that the stage did not run: not the floor, not a line at 0', () => {
    const text = runNoticeText({ kind: 'runHeld', group: 'ro', label: 'RO', state: 'stopped', limit: null, reason: null }, 3, t as never, plain)
    expect(text).toBe('RO did not run this step. Steps in a row: 3.')
    expect(text).not.toMatch(/too small|rate of 0/)
  })

  it('#901 — a `short` with no reason found says it ran below its target: not the floor, and not that it did not run', () => {
    const text = runNoticeText({ kind: 'runHeld', group: 'ro', label: 'RO', state: 'short', limit: null, reason: null }, 2, t as never, plain)
    expect(text).toBe('RO ran below its target this step. Steps in a row: 2.')
    expect(text).not.toMatch(/too small|rate of 0|did not run/)
  })

  it('#901 — a `short` report with no limit makes a notice with no reason, and its words are not the floor’s', () => {
    // never observed from a step; built here as a report, the way the step would hand it over
    const report: RunGroupReport = { members: ['ro'], rules: [{ stage: 'ro', wanted: 0.5, target: 0.5 }], target: 0.5, decidedBy: 'ro', capped: false, moved: 0.2, basis: 'feed', state: 'short', why: null, cause: null, pool: null, needed: null, had: null }
    const nodes = [{ id: 'ro', type: 'converter', position: { x: 0, y: 0 }, data: { kind: 'converter', label: 'RO' } }] as unknown as LoopNode[]
    const notices = runNotices([report], nodes)
    expect(notices).toEqual([{ kind: 'runHeld', group: 'ro', label: 'RO', state: 'short', limit: null, reason: null }])
    const text = runNoticeText(notices[0]!, 1, t as never, plain)
    expect(text).toBe('RO ran below its target this step. Steps in a row: 1.')
    expect(text).not.toMatch(/too small/)
  })

  it('#901 — each reason has its own words, and only its own', () => {
    const say = (state: 'short' | 'stopped', reason: 'floor' | 'zeroRate' | null) => runNoticeText({ kind: 'runHeld', group: 'ro', label: 'RO', state, limit: null, reason }, 1, t as never, plain)
    const words = (s: string) => [/too small/.test(s), /rate of 0/.test(s), /did not run this step/.test(s), /below its target this step/.test(s)]
    expect([say('stopped', 'floor'), say('stopped', 'zeroRate'), say('stopped', null), say('short', null)].map(words)).toEqual([
      [true, false, false, false],
      [false, true, false, false],
      [false, false, true, false],
      [false, false, false, true],
    ])
  })

  it('a rule above a full run', () => {
    expect(runNoticeText({ kind: 'runCapped', group: 'ro', label: 'RO', wanted: 1.3 }, 1, t as never, plain)).toBe('The run rule on RO asks for 130 % of a full run, and it stops at 100 %.')
  })

  it('the words never say a target was filled exactly', () => {
    expect(Object.entries(en as Record<string, string>).filter(([k, v]) => k.startsWith('playbar.diag.run') && /exact|filled/i.test(v))).toEqual([])
  })
})

const report = (state: RunGroupReport['state']): RunGroupReport => ({ members: ['ro'], rules: [{ stage: 'ro', wanted: 0.5, target: 0.5 }], target: 0.5, decidedBy: 'ro', capped: false, moved: 0.25, basis: 'feed', state, why: null, cause: null, pool: null, needed: null, had: null })

describe('the steps in a row', () => {
  it('counts back from the head, and a met step ends it', () => {
    const series = [{}, { runs: [report('short')] }, { runs: [report('met')] }, { runs: [report('short')] }, { runs: [report('stopped')] }]
    expect(runStreak(series, 'ro')).toBe(2)
  })
  it('the current step counts as one before the series holds it', () => {
    expect(runStreak([{}], 'ro')).toBe(1)
  })

  it('a group stays one group when the rule that decides it changes, through the real `step()`', () => {
    // `sig` rises by 1 a step, so the Fill rule on `a` falls from 0.7 as the Empty rule
    // on `b` rises from 0.3: `b` decides first, then `a`. Power for 5 of the 300 a run
    // takes holds the group below either target at every step.
    const pool = (id: string, initial: number) => ({ id, type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity: null, mode: 'pullAny' } })
    const source = (id: string) => ({ id, type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: id, activation: 'automatic', mode: 'pushAny' } })
    const stage = (id: string, run: unknown) => ({ id, type: 'converter', position: { x: 0, y: 0 }, data: { kind: 'converter', label: id, activation: 'automatic', mode: 'pullAny', run } })
    const line = (id: string, from: string, to: string, flow: string) => ({ id, source: from, target: to, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow } })
    const nodes = [source('rise'), pool('sig', 3), source('grid'), pool('panel', 5), pool('tank', 1e6), stage('a', { tank: 'sig', level: '10', band: '10', side: 'fill' }), stage('b', { tank: 'sig', level: '0', band: '10', side: 'empty' }), pool('store', 0)] as unknown as LoopNode[]
    const edges = [line('up', 'rise', 'sig', '1'), line('sup', 'grid', 'panel', '5'), line('in', 'tank', 'a', '100'), line('mid', 'a', 'b', '100'), line('pw', 'panel', 'b', '300'), line('out', 'b', 'store', '100')] as unknown as LoopEdge[]

    const series: { runs?: RunGroupReport[] }[] = [{}]
    let st = initSim(nodes)
    for (let i = 0; i < 6; i++) {
      const r = step(nodes, edges, st, 1, 6)
      expect(r.report.diagnostics).toEqual([])
      series.push({ runs: r.report.runs })
      st = r.state
    }
    const reports = series.flatMap((p) => p.runs ?? [])
    expect(reports.every((r) => r.state === 'short')).toBe(true)
    expect(new Set(reports.map((r) => r.decidedBy))).toEqual(new Set(['a', 'b']))
    expect(new Set(reports.map((r) => r.members[0]))).toEqual(new Set(['a']))
    expect(runStreak(series, 'a')).toBe(6)
  })

  it('a member that is not the first does not name the group', () => {
    expect(runStreak([{ runs: [{ ...report('short'), members: ['a', 'ro'], decidedBy: 'ro' }] }], 'ro')).toBe(1)
    expect(runStreak([{ runs: [{ ...report('short'), members: ['a', 'ro'], decidedBy: 'ro' }] }, { runs: [{ ...report('short'), members: ['a', 'ro'], decidedBy: 'a' }] }], 'a')).toBe(2)
  })
})

describe('the run CSV', () => {
  const pools = [{ id: 'tank', label: 'Tank' }]
  const series = [{ step: 0, values: { tank: 10 } }, { step: 1, values: { tank: 5 }, runs: [report('short')] }]

  it('a ruled group adds its target, moved fraction and state, and step 0 has none', () => {
    const rows = buildRunCsv(pools, series, [], [{ id: 'ro', label: 'RO' }]).trim().split('\r\n')
    expect(rows[0]).toBe('step,Tank [tank],RO (target) [ro],RO (moved) [ro],RO (state) [ro]')
    expect(rows[1]).toBe('0,10,,,')
    expect(rows[2]).toBe('1,5,0.5,0.25,short')
  })

  it('a document with no rule writes the same bytes', () => {
    expect(buildRunCsv(pools, series, [], [])).toBe(buildRunCsv(pools, series))
    expect(buildRunCsv(pools, series)).not.toContain('target')
  })
})

describe('a file with a bad rule', () => {
  it('names the stage in the user’s language, with no detail in English', () => {
    const err = new GraphFileError('bad-run-rule', 'The run rule on "ro" was refused: x.', undefined, 'ro')
    expect(importErrorMessage(err, t as never)).toBe('The run rule on ro was refused: one of its fields is missing or not valid.')
  })
})
