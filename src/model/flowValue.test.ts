import { describe, expect, it } from 'vitest'
import { initSim, step } from '../engine/step'
import { lineFlowUnit } from './engineValues'
import { flowFindings, readFlow } from './flowValue'
import { kindFindings, type ResourceKindDecl } from './kinds'
import { runWarnings } from './runWarnings'
import { TEMPLATES } from './templates'
import type { LoopEdge, LoopNode } from './types'
import type { DocTime } from './units'

// #856 — one reading of a flow, judged on the text the engine receives after the unit. The kinds check, the run
// warnings and the engine read the same value: a line the engine would run as 1 in place of what it says refuses
// the run, conserved or not, and `1e3` with a unit that converts it runs as the converted number.

const XY = { x: 0, y: 0 }
const HOUR: DocTime = { step: { value: 1, unit: 'h' } } as DocTime
const water = (conserved: boolean): ResourceKindDecl[] => [{ name: 'water', conserved, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }] as ResourceKindDecl[]
const WATER = water(true)
const pool = (id: string, initial: number, typed: boolean): LoopNode =>
  ({ id, type: 'pool', position: XY, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity: null, mode: 'pullAny', ...(typed ? { resourceType: 'water' } : {}) } }) as unknown as LoopNode
const converter = (id: string): LoopNode => ({ id, type: 'converter', position: XY, data: { kind: 'converter', label: id, activation: 'automatic', mode: 'pullAny' } }) as unknown as LoopNode
const line = (id: string, source: string, target: string, flow: string, unit?: string): LoopEdge =>
  ({ id, source, target, type: 'loop', data: { kind: 'resource', flow, ...(unit ? { unit } : {}) } }) as unknown as LoopEdge

/** Tank → Plant on `in`, Plant → Store on `out` */
function plant(inFlow: string, outFlow: string, o: { inUnit?: string; typed?: boolean } = {}) {
  const typed = o.typed ?? true
  return {
    nodes: [pool('tank', 100000, typed), converter('plant'), pool('store', 0, typed)],
    edges: [line('in', 'tank', 'plant', inFlow, o.inUnit), line('out', 'plant', 'store', outFlow)],
  }
}

/** one step through the real engine: what moved, whether the step was taken, and the diagnostics */
function oneStep(p: ReturnType<typeof plant>, kinds: ResourceKindDecl[] | undefined, modelVersion: 1 | 4 = 4) {
  const r = step(p.nodes, p.edges, initSim(p.nodes), 1, modelVersion, kinds ? { kinds, time: HOUR } : {})
  return { taken: r.state.step, tank: r.state.values.tank, store: r.state.values.store, diagnostics: r.report.diagnostics }
}

describe('readFlow: what the engine receives after the unit', () => {
  const base = lineFlowUnit(undefined, undefined, HOUR)
  const litres = lineFlowUnit('L', WATER[0], HOUR)
  const unknownUnit = lineFlowUnit('gallon', WATER[0], HOUR)

  it('a plain decimal, the empty default and the forms with their own meaning run as they are', () => {
    for (const raw of ['1000', '0', '0.25', '', 'all', '50%', '1-3', '2D6']) expect(readFlow(raw, base, HOUR, 5), raw).toMatchObject({ runs: true })
    expect(readFlow('@p', base, HOUR, 2)).toMatchObject({ runs: true })
    expect(readFlow('~t', base, HOUR, 5)).toMatchObject({ runs: true })
  })

  it('a number with a unit that resolves runs as the plain digits the conversion writes: `1e3 L` is 1', () => {
    expect(readFlow('1e3', litres, HOUR, 4)).toEqual({ runs: true, text: '1' })
    expect(readFlow('1000', litres, HOUR, 4)).toEqual({ runs: true, text: '1' })
    expect(readFlow('2.5e2', litres, HOUR, 4)).toEqual({ runs: true, text: '0.25' })
  })

  it('in the base unit, or with a unit that does not resolve, an exponent is refused with the plain number to write', () => {
    expect(readFlow('1e3', base, HOUR, 4)).toEqual({ runs: false, reason: 'plain', plain: '1000' })
    expect(readFlow('1.5e2', base, HOUR, 4)).toEqual({ runs: false, reason: 'plain', plain: '150' })
    expect(readFlow('1e3', unknownUnit, HOUR, 4)).toEqual({ runs: false, reason: 'plain', plain: '1000' })
  })

  it('a negative number is refused, with a unit too (`-2 L` converts to -0.002, which the engine cannot read)', () => {
    expect(readFlow('-2', base, HOUR, 4)).toEqual({ runs: false, reason: 'negative', plain: null })
    expect(readFlow('-2', litres, HOUR, 4)).toEqual({ runs: false, reason: 'negative', plain: null })
  })

  it('any other text the engine would run as 1 is refused: `.5`, `1,000`, `+3`, `abc`, and `@p` or `~t` before their version', () => {
    for (const raw of ['.5', '1,000', '+3', 'abc', '1 000', '5.']) expect(readFlow(raw, base, HOUR, 5), raw).toEqual({ runs: false, reason: 'unread', plain: null })
    expect(readFlow('abc', litres, HOUR, 4)).toEqual({ runs: false, reason: 'unread', plain: null })
    expect(readFlow('@p', base, HOUR, 1)).toMatchObject({ runs: false, reason: 'unread' })
    expect(readFlow('~t', base, HOUR, 4)).toMatchObject({ runs: false, reason: 'unread' })
  })
})

describe('the kinds check and the engine read the same value', () => {
  it('`1e3 L` against 1 balances, and the engine moves 1 in and 1 out', () => {
    const p = plant('1e3', '1', { inUnit: 'L' })
    expect(flowFindings(p.nodes, p.edges, WATER, HOUR, 4)).toEqual([])
    expect(kindFindings(p.nodes, p.edges, WATER, 4, HOUR)).toEqual([])
    expect(oneStep(p, WATER)).toEqual({ taken: 1, tank: 99999, store: 1, diagnostics: [] })
  })

  it('`1e3 L` against 2 is refused by the balance, on the converted value, as the engine refuses it', () => {
    const p = plant('1e3', '2', { inUnit: 'L' })
    expect(flowFindings(p.nodes, p.edges, WATER, HOUR, 4)).toEqual([])
    expect(kindFindings(p.nodes, p.edges, WATER, 4, HOUR).map((f) => f.cls)).toEqual(['broken'])
    expect(oneStep(p, WATER)).toMatchObject({ taken: 0, tank: 100000, store: 0 })
  })

  it('`1e3` in the base unit against `1000`: refused by its own finding, not read as 1000 by the balance, and the engine moves nothing', () => {
    const p = plant('1e3', '1000')
    expect(flowFindings(p.nodes, p.edges, WATER, HOUR, 4)).toEqual([{ edgeId: 'in', flow: '1e3', reason: 'plain', plain: '1000' }])
    expect(kindFindings(p.nodes, p.edges, WATER, 4, HOUR)).toEqual([])
    const s = oneStep(p, WATER)
    expect(s).toMatchObject({ taken: 0, tank: 100000, store: 0 })
    expect(s.diagnostics).toHaveLength(1)
    for (const part of ['1e3', 'tank', 'plant', '1000']) expect(s.diagnostics[0]).toContain(part)
  })

  it('`-2` against `1`: one negative finding, no balance finding (it used to report out − in 3), and nothing moves', () => {
    const p = plant('-2', '1')
    expect(flowFindings(p.nodes, p.edges, WATER, HOUR, 4)).toEqual([{ edgeId: 'in', flow: '-2', reason: 'negative', plain: null }])
    expect(kindFindings(p.nodes, p.edges, WATER, 4, HOUR)).toEqual([])
    expect(oneStep(p, WATER)).toMatchObject({ taken: 0, tank: 100000, store: 0 })
  })

  it('`-2` on both lines: two findings, where the engine used to run 1 and 1', () => {
    const p = plant('-2', '-2')
    expect(flowFindings(p.nodes, p.edges, WATER, HOUR, 4).map((f) => [f.edgeId, f.reason])).toEqual([['in', 'negative'], ['out', 'negative']])
    expect(oneStep(p, WATER).diagnostics).toHaveLength(2)
  })

  it('the same refusal on a kind that is not conserved, and in a document with no kinds table or no version beyond 1', () => {
    for (const [label, kinds, typed, version] of [['not conserved', water(false), true, 4], ['no kinds table', undefined, false, 4], ['loop-model/1', undefined, false, 1]] as const) {
      const p = plant('1e3', '1000', { typed })
      expect(flowFindings(p.nodes, p.edges, kinds, HOUR, version), label).toHaveLength(1)
      const s = oneStep(p, kinds, version)
      expect(s, label).toMatchObject({ taken: 0, tank: 100000, store: 0 })
      expect(s.diagnostics[0], label).toContain('1e3')
      // the control: the same graph with `1000` runs under the same setting, so the refusal is this line's
      expect(oneStep(plant('1000', '1000', { typed }), kinds, version), label).toEqual({ taken: 1, tank: 99000, store: 1000, diagnostics: [] })
    }
  })

  it('every other text the engine would run as 1 refuses the step; `1000` and the empty default run', () => {
    for (const raw of ['1.5e2', '.5', '1,000', '+3', 'abc']) {
      const p = plant(raw, '1')
      expect(flowFindings(p.nodes, p.edges, undefined, HOUR, 4), raw).toHaveLength(1)
      const s = oneStep(p, undefined)
      expect(s, raw).toMatchObject({ taken: 0, tank: 100000, store: 0 })
      expect(s.diagnostics, raw).toHaveLength(1)
    }
    expect(oneStep(plant('1', '1'), undefined)).toEqual({ taken: 1, tank: 99999, store: 1, diagnostics: [] })
    expect(oneStep(plant('1000', '1000'), WATER)).toEqual({ taken: 1, tank: 99000, store: 1000, diagnostics: [] })
    expect(oneStep(plant('', ''), WATER)).toEqual({ taken: 1, tank: 99999, store: 1, diagnostics: [] })
  })

  it('a line on a Parameter is not run, so it is not read', () => {
    const p = plant('1', '1')
    p.nodes.push({ id: 'p', type: 'parameter', position: XY, data: { kind: 'parameter', label: 'p', value: 2 } } as unknown as LoopNode)
    p.edges.push(line('toParam', 'tank', 'p', 'abc'))
    expect(flowFindings(p.nodes, p.edges, WATER, HOUR, 4)).toEqual([])
  })
})

describe('the run warnings read the same amount', () => {
  const kinds = [{ name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }] as ResourceKindDecl[]
  const stage = { id: 'ro', type: 'converter', position: XY, data: { kind: 'converter', label: 'ro', activation: 'automatic', mode: 'pullAny', run: { tank: 'store', level: '1000', band: '44.9', side: 'fill' } } } as unknown as LoopNode
  const rulePlant = (flow: string, unit?: string) => ({
    nodes: [pool('feed', 0, true), stage, pool('store', 0, true)],
    edges: [line('in', 'feed', 'ro', flow, unit), line('made', 'ro', 'store', flow, unit)],
  })
  const amounts = (p: ReturnType<typeof rulePlant>) => runWarnings(p.nodes, p.edges, [], kinds, HOUR, 'ro').map((w) => [w.code, w.amount])

  it('`4.5e1 CMH` is the 45 the engine runs, as `45 CMH` is', () => {
    expect(amounts(rulePlant('45', 'CMH'))).toEqual([['band-under-step', 45]])
    expect(amounts(rulePlant('4.5e1', 'CMH'))).toEqual([['band-under-step', 45]])
  })

  it('`4.5e1` in the base unit has no amount: it is not 45 here while the engine refuses it', () => {
    const p = rulePlant('4.5e1')
    expect(amounts(p)).toEqual([])
    expect(flowFindings(p.nodes, p.edges, kinds, HOUR, 6).map((f) => f.edgeId)).toEqual(['in', 'made'])
  })
})

// #895 — a flow that reads a Parameter holding a negative value refuses the run as its literal does (#856):
// the finding, the kinds check and the engine agree, and a value of 0 or 2 under the same graph runs
describe('a flow that reads a negative Parameter', () => {
  const param = (value: unknown): LoopNode => ({ id: 'p', type: 'parameter', position: XY, data: { kind: 'parameter', label: 'Rate', value } }) as unknown as LoopNode
  /** Tank → Plant and Plant → Store, both reading `@p` */
  const reads = (value: unknown, flow = '@p') => {
    const p = plant(flow, flow)
    return { nodes: [...p.nodes, param(value)], edges: p.edges }
  }

  it('-2 and -0.5: one finding per line, naming the Parameter and its value; the balance adds nothing; nothing moves', () => {
    for (const v of [-2, -0.5]) {
      const g = reads(v)
      expect(flowFindings(g.nodes, g.edges, WATER, HOUR, 4)).toEqual([
        { edgeId: 'in', flow: '@p', reason: 'negativeParam', plain: null, param: 'p', value: v },
        { edgeId: 'out', flow: '@p', reason: 'negativeParam', plain: null, param: 'p', value: v },
      ])
      expect(kindFindings(g.nodes, g.edges, WATER, 4, HOUR)).toEqual([])
      const r = oneStep(g, WATER)
      expect({ taken: r.taken, tank: r.tank, store: r.store }).toEqual({ taken: 0, tank: 100000, store: 0 })
      expect(r.diagnostics).toEqual([
        'Can\'t run: the flow "@p" from "tank" to "plant" reads the Parameter "Rate", which is ' + v + '. A flow is 0 or more, so nothing moved.',
        'Can\'t run: the flow "@p" from "plant" to "store" reads the Parameter "Rate", which is ' + v + '. A flow is 0 or more, so nothing moved.',
      ])
    }
  })

  it('the controls under the same graph: 0 moves nothing with no finding, 2 moves 2 in and 2 out', () => {
    for (const [v, moved] of [[0, 0], [2, 2]] as const) {
      const g = reads(v)
      expect(flowFindings(g.nodes, g.edges, WATER, HOUR, 4)).toEqual([])
      expect(kindFindings(g.nodes, g.edges, WATER, 4, HOUR)).toEqual([])
      const r = oneStep(g, WATER)
      expect({ taken: r.taken, tank: r.tank, store: r.store, diagnostics: r.diagnostics }).toEqual({ taken: 1, tank: 100000 - moved, store: moved, diagnostics: [] })
    }
  })

  it('also with no kinds table: the finding does not depend on a conserved kind', () => {
    const g = reads(-2)
    const p = { nodes: g.nodes.map((n) => (n.data.kind === 'pool' ? ({ ...n, data: { ...n.data, resourceType: undefined } } as LoopNode) : n)), edges: g.edges }
    expect(flowFindings(p.nodes, p.edges, undefined, undefined, 4).map((f) => f.reason)).toEqual(['negativeParam', 'negativeParam'])
    expect(oneStep(p, undefined).taken).toBe(0)
  })

  it('only a single reference to a live Parameter with a finite negative value: a missing node, a non-finite value and a v1 `@p` keep their own rules', () => {
    // no node `q`: 0 plus the reference diagnostic (SEMANTICS-M2.md §M2-3), not this finding
    expect(flowFindings(reads(-2, '@q').nodes, reads(-2, '@q').edges, WATER, HOUR, 4)).toEqual([])
    // a non-finite value: 0 plus its diagnostic
    expect(flowFindings(reads(Number.NaN).nodes, reads(Number.NaN).edges, WATER, HOUR, 4)).toEqual([])
    // at version 1 `@p` is no reference: text the engine cannot read (#856's `unread`)
    expect(flowFindings(reads(-2).nodes, reads(-2).edges, undefined, undefined, 1).map((f) => f.reason)).toEqual(['unread', 'unread'])
  })
})

describe('the bundled documents', () => {
  it('no bundled Template has a line the engine would run as 1, so none is refused or changes', () => {
    for (const t of TEMPLATES) expect(flowFindings(t.graph.nodes, t.graph.edges, t.kinds, t.time, t.modelVersion ?? 1), t.id).toEqual([])
  })
})
