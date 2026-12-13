// #857 (review R2-2) — "Choose changes" and a connection whose kind the proposal changes
// (a flow made a condition, or a condition made a flow). Taking the kind change gives the
// proposal's connection: a key only the other kind carries, which the proposal drops, is
// removed (`dropsDataKey`), tied to the result's kind. A selection whose fields cannot make
// a connection of either kind (`edgeKindSplits`) is refused by `buildSelectiveApply`, the
// rule the Review dialog uses for its row note and Apply. Independent fields (`label`,
// `ports`, `accent`) stay selectable on their own.
// Base: Source s, Pool p, Converter c, s -> p (flow 1), and one connection p -> c under test.
import { describe, expect, it } from 'vitest'
import { buildSelectiveApply, canonicalContent, computeThreeWay, edgeKindFields, edgeKindSplits, validateResultGraph, type HunkSelection, type ProposalHunk } from './revision'
import { normalizeGraph } from './serialize'
import type { LoopEdge, LoopNode } from './types'

const MV = 7
const P = (x: number) => ({ x, y: 0 })
const s = { id: 's', type: 'source', position: P(0), data: { kind: 'source', label: 'S' } } as unknown as LoopNode
const p = { id: 'p', type: 'pool', position: P(240), data: { kind: 'pool', label: 'P', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny' } } as unknown as LoopNode
const c = { id: 'c', type: 'converter', position: P(480), data: { kind: 'converter', label: 'C', activation: 'automatic', mode: 'pullAll' } } as unknown as LoopNode
const edge = (id: string, sh: string, th: string, data: Record<string, unknown>, source = 'p', target = 'c'): LoopEdge =>
  ({ id, type: 'loop', source, target, sourceHandle: sh, targetHandle: th, data }) as unknown as LoopEdge
const f = edge('f', 'out', 'in', { kind: 'resource', flow: '1' }, 's', 'p')
// the shapes `setEdgeKind` gives (recorded in the study's real-dialog run)
const flowX = edge('x', 'out', 'in', { kind: 'resource', flow: '2' })
const condX = edge('x', 'state-source', 'state-target', { kind: 'state', mode: 'activator', expr: '', ports: { source: 'right', target: 'left' } })
const condA = edge('a', 'state-source', 'state-target', { kind: 'state', mode: 'activator', expr: '>=1' })
const flowA = edge('a', 'out', 'in', { kind: 'resource', flow: '1', ports: { source: 'bottom', target: 'top' } })

type Side = { nodes: LoopNode[]; edges: LoopEdge[] }
/** a document as the editor holds it: normalized on load (`normalizeGraph`), so only the selection can un-normalize it */
const side = (e: LoopEdge): Side => normalizeGraph({ nodes: [s, p, c], edges: [f, e] })
const content = (d: Side) => canonicalContent({ nodes: d.nodes, edges: d.edges }, { modelVersion: MV })
const planOf = (mine: LoopEdge, theirs: LoopEdge) => computeThreeWay(content(side(mine)), content(side(mine)), content(side(theirs)))
type Plan = ReturnType<typeof planOf>
const hunkOf = (plan: Plan, id: string): ProposalHunk => plan.hunks.find((h) => h.id === id)!
const fieldsOf = (plan: Plan, id: string) => (hunkOf(plan, id).fields ?? []).map((x) => x.field)
/** take `take` of the hunk's fields (all of them by default), keep the rest */
const choose = (plan: Plan, id: string, take?: (field: string) => boolean): HunkSelection => ({
  accept: {},
  fieldChoices: { [id]: Object.fromEntries(fieldsOf(plan, id).map((x) => [x, !take || take(x) ? 'proposed' : 'yours'])) },
})
const apply = (mine: LoopEdge, theirs: LoopEdge, plan: Plan, selection: HunkSelection) =>
  buildSelectiveApply({ target: side(mine), proposedFull: side(theirs), plan, selection })
/** the built connection, after checking the result passes the store's own validation (normalized, valid kind) */
function built(mine: LoopEdge, theirs: LoopEdge, plan: Plan, selection: HunkSelection, id: string): LoopEdge {
  const res = apply(mine, theirs, plan, selection)
  if (!res.ok) throw new Error(`refused: ${res.detail}`)
  const valid = validateResultGraph(res.nodes, res.edges)
  if (!valid.ok) throw new Error(`invalid: ${valid.reasons.join(' ')}`)
  return res.edges.find((e) => e.id === id)!
}
/** the connection's graph fields, as the editor holds that edge (normalized) */
const strip = (raw: LoopEdge) => {
  const e = side(raw).edges.find((x) => x.id === raw.id)!
  return { source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data: e.data }
}

describe.each([
  ['flow -> condition', flowX, condX, 'x'],
  ['condition -> flow', condA, flowA, 'a'],
] as const)('%s', (_name, mine, theirs, id) => {
  const plan = planOf(mine, theirs)

  it('every field taken gives the proposal’s connection (what the whole Apply leaves, in canonical content)', () => {
    expect(edgeKindSplits(plan, choose(plan, id))).toEqual([])
    const res = apply(mine, theirs, plan, choose(plan, id))
    if (!res.ok) throw new Error(`refused: ${res.detail}`)
    expect(validateResultGraph(res.nodes, res.edges)).toEqual({ ok: true })
    // the whole Apply leaves the proposal's edges; a chosen Apply writes the canonical
    // `delay: 0` onto a new condition, which the projection reads the same as no delay
    expect(content({ nodes: res.nodes, edges: res.edges })).toEqual(content(side(theirs)))
    const e = res.edges.find((x) => x.id === id)!
    const { delay: _delay, ...data } = e.data as Record<string, unknown>
    expect({ ...strip(e), data }).toEqual(strip(theirs))
  })
  it('every field kept: nothing to refuse, the connection stays yours', () => {
    const keep = choose(plan, id, () => false)
    expect(edgeKindSplits(plan, keep)).toEqual([])
    expect(strip(built(mine, theirs, plan, keep, id))).toEqual(strip(mine))
  })
  it('the kind change taken whole with `ports` kept is a valid partial choice: the proposal’s kind, your stored faces (none: the kind’s default)', () => {
    const sel = choose(plan, id, (x) => x !== 'data.ports')
    expect(edgeKindSplits(plan, sel)).toEqual([])
    const e = built(mine, theirs, plan, sel, id)
    expect(e.data?.kind).toBe(theirs.data?.kind)
    expect((e.data as Record<string, unknown>).ports).toBeUndefined()
  })
  it('`ports` taken alone (independent field) is a valid choice: your kind stays, the faces stored for that kind', () => {
    const sel = choose(plan, id, (x) => x === 'data.ports')
    expect(edgeKindSplits(plan, sel)).toEqual([])
    const e = built(mine, theirs, plan, sel, id)
    expect(e.data?.kind).toBe(mine.data?.kind)
    // the proposal's faces are this kind's defaults here (setEdgeKind kept the drawn faces), so nothing is stored
    expect((e.data as Record<string, unknown>).ports).toBeUndefined()
  })
  it.each([
    ['data.kind kept', (x: string) => x !== 'data.kind'],
    ['data.kind alone', (x: string) => x === 'data.kind'],
    ['sourceHandle kept', (x: string) => x !== 'sourceHandle'],
    ['the handles alone', (x: string) => x === 'sourceHandle' || x === 'targetHandle'],
  ])('a split kind change (%s) is refused before anything is built, naming the connection and its fields', (_split, take) => {
    const sel = choose(plan, id, take)
    const splits = edgeKindSplits(plan, sel)
    expect(splits.map((x) => x.edge)).toEqual([id])
    expect(splits[0].fields).toContain('data.kind')
    const res = apply(mine, theirs, plan, sel)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.reason).toBe('invalid-selection')
    expect(res.kindSplits).toEqual(splits)
    expect('edges' in res).toBe(false)
  })
  it('the kind fields are the handles, data.kind and the kind’s data; ports is not one of them', () => {
    const kf = edgeKindFields(hunkOf(plan, id))
    expect(kf).toEqual(expect.arrayContaining(['sourceHandle', 'targetHandle', 'data.kind']))
    expect(kf).not.toContain('data.ports')
  })
})

describe('the other kind’s key left in place is a split, named on its own', () => {
  it('flow -> condition with data.flow kept: the condition would still carry a flow', () => {
    const plan = planOf(flowX, condX)
    const sel = choose(plan, 'x', (x) => x !== 'data.flow')
    expect(edgeKindSplits(plan, sel)).toEqual([{ edge: 'x', fields: ['data.kind', 'data.flow'] }])
    expect(apply(flowX, condX, plan, sel).ok).toBe(false)
  })
  it('condition -> flow with data.expr kept: the flow would still carry a condition', () => {
    const plan = planOf(condA, flowA)
    const sel = choose(plan, 'a', (x) => x !== 'data.expr')
    const splits = edgeKindSplits(plan, sel)
    expect(splits).toHaveLength(1)
    expect(splits[0].fields).toEqual(expect.arrayContaining(['data.kind', 'data.expr']))
    expect(apply(condA, flowA, plan, sel).ok).toBe(false)
  })
})

describe('controls — no kind change', () => {
  it('condition -> trigger (same kind): every field taken applies as before', () => {
    const trigA = edge('a', 'state-source', 'state-target', { kind: 'state', mode: 'trigger', expr: '' })
    const plan = planOf(condA, trigA)
    expect(fieldsOf(plan, 'a')).not.toContain('data.kind')
    expect(edgeKindSplits(plan, choose(plan, 'a'))).toEqual([])
    expect(strip(built(condA, trigA, plan, choose(plan, 'a'), 'a'))).toEqual(strip(trigA))
  })
  it('a flow amount change alone applies, and the label stays selectable on its own', () => {
    const relabelled = edge('x', 'out', 'in', { kind: 'resource', flow: '3', label: 'L' })
    const plan = planOf(flowX, relabelled)
    expect(edgeKindSplits(plan, choose(plan, 'x', (x) => x === 'data.flow'))).toEqual([])
    expect(built(flowX, relabelled, plan, choose(plan, 'x', (x) => x === 'data.flow'), 'x').data).toEqual({ kind: 'resource', flow: '3' })
  })
  it('a hunk without a kind change keeps today’s rule: a required key the diff drops is not removed', () => {
    // a malformed plan: data.flow dropped on a connection that stays a flow
    const plan = planOf(flowX, flowX)
    const forged = {
      ...plan,
      hunks: [{ kind: 'change', elementType: 'edge', id: 'x', verdict: 'clean', yours: content(side(flowX)).edges.find((e) => e.id === 'x')!, fields: [{ field: 'data.flow', base: '2', proposed: undefined, yours: '2', verdict: 'clean', tag: 'engine' }] }],
    } as unknown as Plan
    const res = apply(flowX, flowX, forged, { accept: {}, fieldChoices: { x: { 'data.flow': 'proposed' } } })
    expect(res.ok && res.edges.find((e) => e.id === 'x')!.data).toEqual({ kind: 'resource', flow: '2' })
  })
})
