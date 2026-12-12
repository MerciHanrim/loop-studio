// #870 (review M2-5, M2-6) — a run rule's references in a structure's extract and insert.
//   M2-5: a selection whose run rule names a tank, or a 100 % line, outside it is refused at
//         extract, like an outside `@ref` (§MS2.4), so no structure is written that insert
//         would refuse. With the tank or the line inside, it extracts and inserts back.
//   M2-6: an insert is refused where it would change what a tank rule's level or band read
//         as (§M4-4), compared as the run reads them, not as written.
import { describe, expect, it } from 'vitest'
import type { ResourceKindDecl } from './kinds'
import { extractModule, insertGraph } from './moduleGraph'
import { planRuns, type RunRule } from './runRule'
import type { LoopEdge, LoopNode } from './types'
import type { DocTime } from './units'

const pool = (id: string, initial: number, extra: Record<string, unknown> = {}, x = 0): LoopNode =>
  ({ id, type: 'pool', position: { x, y: 0 }, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity: null, mode: 'pullAny', resourceType: 'water', ...extra } }) as unknown as LoopNode
const conv = (id: string, run: RunRule, x = 100): LoopNode =>
  ({ id, type: 'converter', position: { x, y: 0 }, data: { kind: 'converter', label: id, activation: 'automatic', mode: 'pullAny', run } }) as unknown as LoopNode
const line = (id: string, source: string, target: string, flow: string): LoopEdge =>
  ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow } }) as unknown as LoopEdge

type Doc = { nodes: LoopNode[]; edges: LoopEdge[]; modelVersion: 6; kinds: ResourceKindDecl[]; time?: DocTime }
const bare: ResourceKindDecl[] = [{ name: 'water', conserved: false, baseUnit: 'm³' }]
const withL: ResourceKindDecl[] = [{ name: 'water', conserved: false, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }]
const at = { x: 0, y: 500 }

/** sig (the rule's tank), tank → ro → store; ro's rule reads sig */
const plant = (rule: RunRule, kinds: ResourceKindDecl[], sigExtra: Record<string, unknown> = {}): Doc => ({
  nodes: [pool('sig', 0, sigExtra), pool('tank', 1e6), conv('ro', rule), pool('store', 0)],
  edges: [line('feed', 'tank', 'ro', '10'), line('product', 'ro', 'store', '10')],
  modelVersion: 6,
  kinds,
})
const oneTank = (kinds: ResourceKindDecl[]): Doc => ({ nodes: [pool('m', 5)], edges: [], modelVersion: 6, kinds })
const fill: RunRule = { tank: 'sig', level: '500', band: '1000', side: 'fill' }
const wanted = (d: { nodes: LoopNode[]; edges: LoopEdge[]; kinds?: ResourceKindDecl[] }, sig: number) =>
  planRuns(d.nodes, d.edges, undefined, d.kinds, undefined, { sig }, 5, 6).rules[0]?.wanted

describe('M2-5 — extract refuses a run rule that names something outside the selection', () => {
  it('the tank outside: refused, naming the rule holder and the tank', () => {
    const r = extractModule(plant(fill, bare), ['tank', 'ro', 'store'])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.dangling).toEqual([{ from: 'ro', targetId: 'sig' }])
    expect(r.reason).toContain('ro → sig')
  })

  it('the 100 % line outside (its far end not selected): refused, naming the line', () => {
    const d = plant({ table: 'demand', rated: 'feed' }, bare)
    const r = extractModule(d, ['ro', 'store'])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.dangling).toEqual([{ from: 'ro', targetId: 'feed' }])
    expect(r.reason).toContain('ro → feed')
  })

  it('both outside: both are listed', () => {
    const r = extractModule(plant({ ...fill, rated: 'feed' }, bare), ['ro', 'store'])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.dangling).toEqual([{ from: 'ro', targetId: 'sig' }, { from: 'ro', targetId: 'feed' }])
  })

  it('control: with the tank selected it extracts, and the structure inserts back with the rule on the new ids', () => {
    const src = plant(fill, bare)
    const ex = extractModule(src, ['sig', 'tank', 'ro', 'store'])
    expect(ex.ok).toBe(true)
    if (!ex.ok) return
    const ins = insertGraph(src, { nodes: ex.nodes, edges: ex.edges, modelVersion: 6, kinds: ex.kinds }, { at })
    expect(ins.ok).toBe(true)
    if (!ins.ok) return
    const ro = ins.nodes.find((n) => n.id === ins.idMap.ro)!
    expect((ro.data as unknown as { run: RunRule }).run.tank).toBe(ins.idMap.sig)
  })

  it('control: with the 100 % line fully inside it extracts, and inserts back with the line on its new id', () => {
    const src = plant({ tank: 'sig', level: '1', band: '1', side: 'fill', rated: 'feed' }, bare)
    const ex = extractModule(src, ['sig', 'tank', 'ro', 'store'])
    expect(ex.ok).toBe(true)
    if (!ex.ok) return
    expect(ex.edges.map((e) => e.id)).toContain('feed')
    const ins = insertGraph(src, { nodes: ex.nodes, edges: ex.edges, modelVersion: 6, kinds: ex.kinds }, { at })
    expect(ins.ok).toBe(true)
    if (!ins.ok) return
    const ro = ins.nodes.find((n) => n.id === ins.idMap.ro)!
    const rated = (ro.data as unknown as { run: RunRule }).run.rated!
    expect(ins.insertedEdgeIds).toContain(rated)
    expect(rated).not.toBe('feed')
  })

  it('control: a node with no run rule, alone, extracts as before', () => {
    expect(extractModule(plant(fill, bare), ['store']).ok).toBe(true)
  })
})

describe('M2-6 — an insert that changes what a tank rule reads is refused', () => {
  it('the host tank\'s unit L is undeclared (read as m³); a structure that declares L is refused, naming the level and the band', () => {
    const host = plant(fill, bare, { unit: 'L' })
    const before = wanted(host, 100)
    const r = insertGraph(host, oneTank(withL), { at })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.reason).toBe('The structure was not inserted, because it would change what these fields move: ro.run.level, ro.run.band.')
    // what the host's rule asks is as it was (the host is untouched by a refused insert)
    expect(wanted(host, 100)).toBe(before)
    expect(before).toBeCloseTo(0.4, 12)
  })

  it('a rule in the structure whose tank unit only the host declares is refused the same way', () => {
    const mod = plant(fill, bare, { unit: 'L' })
    const r = insertGraph(oneTank(withL), mod, { at })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.reason).toContain('ro.run.level, ro.run.band')
  })

  it('control: the host already declares L the same way, so the rule reads the same and the insert goes ahead', () => {
    const host = plant(fill, withL, { unit: 'L' })
    const r = insertGraph(host, oneTank(withL), { at })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(wanted({ nodes: r.nodes, edges: r.edges, kinds: r.kinds }, 100)).toBe(wanted(host, 100))
  })

  it('control: a level written in L and one written as the same amount in m³ both insert next to a structure that declares L', () => {
    const inL = plant({ tank: 'sig', unit: 'L', level: '500', band: '1000', side: 'fill' }, withL)
    const inBase = plant({ tank: 'sig', level: '0.5', band: '1', side: 'fill' }, withL)
    for (const host of [inL, inBase]) {
      const r = insertGraph(host, oneTank(withL), { at })
      expect(r.ok).toBe(true)
    }
    expect(wanted(inL, 0.1)).toBeCloseTo(wanted(inBase, 0.1)!, 12)
  })

  it('control: a tank in the base unit is not touched by a structure that declares L', () => {
    expect(insertGraph(plant(fill, bare), oneTank(withL), { at }).ok).toBe(true)
  })

  it('control: a rule whose own unit the host cannot read (refused at run) is not compared', () => {
    const host = plant({ ...fill, unit: 'L' }, bare)
    expect(insertGraph(host, oneTank(withL), { at }).ok).toBe(true)
  })
})
