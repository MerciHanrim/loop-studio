import { describe, expect, it } from 'vitest'
import { gateShowsRunRefused, isRefused, refusalLine, refusalTarget, type RunRefusals } from './runRefusal'

// #627 — the run bars' one refusal line and what Show selects, for every refusal kind and in their order: a group
// that splits and rejoins first, then a line's flow (#856), then a kind finding, then a table line, then a rule. (The
// browser record covers a rule and a table line on both surfaces; a refused group and a kind finding are pinned here.)

const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? ` ${JSON.stringify(params)}` : ''}`
const NONE: RunRefusals = { refusals: [], flowRefusals: [], kindRefusals: [], timetableRefusals: [], runRefusals: [] }
const flow = { edgeId: 'line', flow: '1e3', reason: 'plain', plain: '1000' } as const
const group = { members: ['g1', 'g2'], cls: 'split-rejoin', split: 'g1', join: 'g2' } as never
const groupNoSplit = { members: ['m1', 'm2'], cls: 'multi', split: null, join: null } as never
const kindOnNode = { cls: 'broken', converterId: 'conv', kind: 'water', inRate: 1, outRate: 2, inText: '1', outText: '2', diffText: '1', approx: false, refuses: true } as never
const kindOnEdge = { cls: 'conflict', conflict: { kind: 'poolEnds', edgeId: 'edge7' }, refuses: true } as never
const table = { code: 'no-step', edgeId: 'e', tableId: 'intake' } as never
const rule = { code: 'group-shape', stage: 'ro' } as never

describe('#904 — a Gate whose chances are shown says the run picks nothing while it is refused', () => {
  const each = { refusals: [group], flowRefusals: [flow], kindRefusals: [kindOnNode], timetableRefusals: [table], runRefusals: [rule] } as const

  it('each of the five lists alone gives the line, by the run bars’ own decision, under fixed, runtime and inert chances', () => {
    for (const [list, item] of Object.entries(each)) {
      const r = { ...NONE, [list]: [item] } as RunRefusals
      expect(isRefused(r), list).toBe(true)
      for (const status of ['fixed', 'runtime', 'inert'] as const) expect(gateShowsRunRefused(status, r), `${list} ${status}`).toBe(true)
    }
  })

  it('the controls: nothing refused gives no line; a refused line out of the Gate keeps its own words alone; a Gate with no line out shows no chances', () => {
    for (const status of ['fixed', 'runtime', 'inert', 'refused', 'none'] as const) expect(gateShowsRunRefused(status, NONE), status).toBe(false)
    for (const [list, item] of Object.entries(each)) {
      const r = { ...NONE, [list]: [item] } as RunRefusals
      expect(gateShowsRunRefused('refused', r), list).toBe(false)
      expect(gateShowsRunRefused('none', r), list).toBe(false)
    }
  })
})

describe('the run refusal line and Show (#627)', () => {
  it('nothing refuses: no line, no target', () => {
    expect(isRefused(NONE)).toBe(false)
    expect(refusalLine(NONE, [], [], [], t)).toBe('')
    expect(refusalTarget(NONE)).toBeNull()
  })

  it('a refused group comes first, counted; Show selects its split, or its first member when it has none', () => {
    const r = { ...NONE, refusals: [group, groupNoSplit], flowRefusals: [flow], kindRefusals: [kindOnNode], timetableRefusals: [table], runRefusals: [rule] }
    expect(isRefused(r)).toBe(true)
    expect(refusalLine(r, [], [], [], t)).toBe('playbar.refused {"n":2}')
    expect(refusalTarget(r)).toEqual({ nodeId: 'g1', edgeId: null })
    expect(refusalTarget({ ...NONE, refusals: [groupNoSplit] })).toEqual({ nodeId: 'm1', edgeId: null })
  })

  it('then a line whose flow would run as 1 (#856), named by its ends; Show selects the line', () => {
    const r = { ...NONE, flowRefusals: [flow], kindRefusals: [kindOnNode], timetableRefusals: [table], runRefusals: [rule] }
    expect(isRefused({ ...NONE, flowRefusals: [flow] })).toBe(true)
    const nodes = [{ id: 'a', data: { label: 'Tank' } }, { id: 'b', data: { label: 'Plant' } }] as never
    const edges = [{ id: 'line', source: 'a', target: 'b' }] as never
    const line = refusalLine(r, [], nodes, edges, t)
    expect(line.startsWith('playbar.refused.flow.plain')).toBe(true)
    for (const part of ['Tank', 'Plant', '1e3', '1000']) expect(line).toContain(part)
    expect(refusalTarget(r)).toEqual({ nodeId: null, edgeId: 'line' })
  })

  it('then a kind finding, counted; Show selects its node, or its connection when it is about one', () => {
    const r = { ...NONE, kindRefusals: [kindOnNode, kindOnEdge], timetableRefusals: [table], runRefusals: [rule] }
    expect(refusalLine(r, [], [], [], t)).toBe('playbar.refused.kinds {"n":2}')
    expect(refusalTarget(r)).toEqual({ nodeId: 'conv', edgeId: null })
    expect(refusalTarget({ ...NONE, kindRefusals: [kindOnEdge] })).toEqual({ nodeId: null, edgeId: 'edge7' })
  })

  it('then a table line, named by its table; Show selects the line', () => {
    const r = { ...NONE, timetableRefusals: [table], runRefusals: [rule] }
    expect(refusalLine(r, [{ id: 'intake', label: 'Intake by tide' }] as never, [], [], t)).toContain('Intake by tide')
    expect(refusalTarget(r)).toEqual({ nodeId: null, edgeId: 'e' })
  })

  it('then a rule, named by its stage; Show selects the stage', () => {
    const r = { ...NONE, runRefusals: [rule] }
    expect(refusalLine(r, [], [{ id: 'ro', data: { label: 'RO' } }] as never, [], t)).toContain('RO')
    expect(refusalTarget(r)).toEqual({ nodeId: 'ro', edgeId: null })
  })
})
