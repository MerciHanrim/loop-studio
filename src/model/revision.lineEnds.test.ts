// #871 (review R2-5) — "Choose changes" and a line whose end is a node your document
// does not hold. The plan marks it (`needsNodes`: a node hunk can bring the node back;
// `missingNodes`: nothing can, a structural conflict), and `linesWithoutNodes` is the one
// rule the Review dialog and `buildSelectiveApply` use, so no caller builds such a line.
// Base: Source s, Pools p and q. Your document deleted p in every case below.
import { describe, expect, it } from 'vitest'
import { buildSelectiveApply, canonicalContent, computeThreeWay, countThreeWayConflicts, linesWithoutNodes, type HunkSelection } from './revision'
import type { LoopEdge, LoopNode } from './types'

const MV = 7
const node = (id: string, kind: 'source' | 'pool', label = id): LoopNode =>
  ({ id, type: kind, position: { x: 0, y: 0 }, data: { kind, label, activation: kind === 'source' ? 'automatic' : 'passive', ...(kind === 'pool' ? { initial: 0, capacity: null } : {}), mode: kind === 'source' ? 'pushAny' : 'pullAny' } }) as unknown as LoopNode
const line = (id: string, source: string, target: string, flow = '1'): LoopEdge =>
  ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow } }) as unknown as LoopEdge

type Side = { nodes: LoopNode[]; edges: LoopEdge[] }
const s = node('s', 'source')
const p = node('p', 'pool')
const q = node('q', 'pool')
const content = (d: Side) => canonicalContent({ nodes: d.nodes, edges: d.edges }, { modelVersion: MV })
const planOf = (base: Side, mine: Side, theirs: Side) => computeThreeWay(content(base), content(mine), content(theirs))
const apply = (mine: Side, theirs: Side, plan: ReturnType<typeof planOf>, selection: HunkSelection) =>
  buildSelectiveApply({ target: mine, proposedFull: theirs, plan, selection })
const hunk = (plan: ReturnType<typeof planOf>, id: string) => plan.hunks.find((h) => h.id === id)!
const none: HunkSelection = { accept: {}, fieldChoices: {} }

describe('A — an added line to a node your document deleted, nothing brings it back', () => {
  const base: Side = { nodes: [s, p, q], edges: [] }
  const mine: Side = { nodes: [s, q], edges: [] }
  const theirs: Side = { nodes: [s, p, q], edges: [line('e_new', 's', 'p')] }
  const plan = planOf(base, mine, theirs)

  it('is a structural conflict naming the node, and is counted as a conflict', () => {
    const h = hunk(plan, 'e_new')
    expect(h.kind).toBe('add')
    expect(h.verdict).toBe('conflict')
    expect(h.missingNodes).toEqual(['p'])
    expect(h.needsNodes).toBeUndefined()
    expect(countThreeWayConflicts(content(base), content(mine), content(theirs))).toBeGreaterThan(0)
  })
  it('taking it is refused by buildSelectiveApply, naming the line and the node, and nothing is built', () => {
    const sel = { accept: { e_new: true }, fieldChoices: {} }
    expect(linesWithoutNodes(plan, sel)).toEqual([{ edge: 'e_new', nodes: ['p'] }])
    const res = apply(mine, theirs, plan, sel)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.reason).toBe('invalid-selection')
    expect(res.needsNodes).toEqual([{ edge: 'e_new', nodes: ['p'] }])
    expect('nodes' in res).toBe(false)
  })
  it('the same for the source end: a line FROM the deleted node', () => {
    const t2: Side = { nodes: [s, p, q], edges: [line('e_from', 'p', 'q')] }
    const plan2 = planOf(base, mine, t2)
    expect(hunk(plan2, 'e_from').missingNodes).toEqual(['p'])
    expect(apply(mine, t2, plan2, { accept: { e_from: true }, fieldChoices: {} }).ok).toBe(false)
  })
})

describe('B — an added node with its added line (control)', () => {
  const base: Side = { nodes: [s, p, q], edges: [] }
  const mine: Side = { nodes: [s, q], edges: [] }
  const n = node('n', 'pool')
  const theirs: Side = { nodes: [s, p, q, n], edges: [line('e_n', 's', 'n')] }
  const plan = planOf(base, mine, theirs)

  it('the line needs the added node; both clean', () => {
    const h = hunk(plan, 'e_n')
    expect(h.verdict).toBe('clean')
    expect(h.needsNodes).toEqual(['n'])
    expect(h.missingNodes).toBeUndefined()
  })
  it('taken together it applies; the line alone is refused, and taking the node again lifts it', () => {
    expect(apply(mine, theirs, plan, { accept: { n: true, e_n: true }, fieldChoices: {} }).ok).toBe(true)
    const alone = { accept: { e_n: true }, fieldChoices: {} }
    expect(linesWithoutNodes(plan, alone)).toEqual([{ edge: 'e_n', nodes: ['n'] }])
    const res = apply(mine, theirs, plan, alone)
    expect(res.ok === false && res.needsNodes).toEqual([{ edge: 'e_n', nodes: ['n'] }])
    expect(linesWithoutNodes(plan, { accept: { e_n: true, n: true }, fieldChoices: {} })).toEqual([])
  })
})

describe('C — the proposal changed the deleted node and added a line to it', () => {
  const base: Side = { nodes: [s, p, q], edges: [] }
  const mine: Side = { nodes: [s, q], edges: [] }
  const theirs: Side = { nodes: [s, node('p', 'pool', 'Renamed'), q], edges: [line('e_new', 's', 'p')] }
  const plan = planOf(base, mine, theirs)

  it('the line needs p, which "take theirs" on p brings back whole', () => {
    expect(hunk(plan, 'p').yours).toBeNull()
    expect(hunk(plan, 'e_new').needsNodes).toEqual(['p'])
    expect(hunk(plan, 'e_new').verdict).toBe('clean')
  })
  it('the line without p is refused; with "take theirs" on p it applies with p back', () => {
    expect(apply(mine, theirs, plan, { accept: { e_new: true }, fieldChoices: {} }).ok).toBe(false)
    const res = apply(mine, theirs, plan, { accept: { e_new: true }, fieldChoices: { p: { 'data.label': 'proposed' } } })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.nodes.map((x) => x.id).sort()).toEqual(['p', 'q', 's'])
    expect(res.edges.map((e) => `${e.source}->${e.target}`)).toEqual(['s->p'])
  })
})

describe('D — the proposal moved a line end to the deleted node', () => {
  const base: Side = { nodes: [s, p, q], edges: [line('e', 's', 'q')] }
  const mine: Side = { nodes: [s, q], edges: [line('e', 's', 'q')] }
  const theirs: Side = { nodes: [s, p, q], edges: [line('e', 's', 'p')] }
  const plan = planOf(base, mine, theirs)

  it('the target field is a conflict naming p; the line stays where it is by default', () => {
    const h = hunk(plan, 'e')
    expect(h.kind).toBe('change')
    expect(h.missingNodes).toEqual(['p'])
    expect(h.fields!.find((f) => f.field === 'target')!.verdict).toBe('conflict')
    expect(h.verdict).toBe('conflict')
  })
  it('"take theirs" on the target is refused; keeping mine applies nothing new', () => {
    const res = apply(mine, theirs, plan, { accept: {}, fieldChoices: { e: { target: 'proposed' } } })
    expect(res.ok === false && res.needsNodes).toEqual([{ edge: 'e', nodes: ['p'] }])
    expect(linesWithoutNodes(plan, { accept: {}, fieldChoices: { e: { target: 'yours' } } })).toEqual([])
  })
})

describe('E — the proposal changed a line your document deleted with p', () => {
  const base: Side = { nodes: [s, p, q], edges: [line('e', 's', 'p')] }
  const mine: Side = { nodes: [s, q], edges: [] }
  const theirs: Side = { nodes: [s, p, q], edges: [line('e', 's', 'p', '5')] }
  const plan = planOf(base, mine, theirs)

  it('the change of the deleted line names p, which nothing brings back', () => {
    const h = hunk(plan, 'e')
    expect(h.yours).toBeNull()
    expect(h.missingNodes).toEqual(['p'])
  })
  it('"take theirs" (which re-adds the whole line) is refused, naming p', () => {
    const sel = { accept: {}, fieldChoices: { e: { 'data.flow': 'proposed' as const } } }
    expect(linesWithoutNodes(plan, sel)).toEqual([{ edge: 'e', nodes: ['p'] }])
    const res = apply(mine, theirs, plan, sel)
    expect(res.ok === false && res.needsNodes).toEqual([{ edge: 'e', nodes: ['p'] }])
  })
  it('when the proposal also changed p, "take theirs" on p and on the line applies', () => {
    const t2: Side = { nodes: [s, node('p', 'pool', 'Renamed'), q], edges: [line('e', 's', 'p', '5')] }
    const plan2 = planOf(base, mine, t2)
    expect(hunk(plan2, 'e').needsNodes).toEqual(['p'])
    expect(hunk(plan2, 'e').missingNodes).toBeUndefined()
    const res = apply(mine, t2, plan2, { accept: {}, fieldChoices: { e: { 'data.flow': 'proposed' }, p: { 'data.label': 'proposed' } } })
    expect(res.ok).toBe(true)
  })
})

describe('controls — lines whose ends your document holds are not touched', () => {
  it('an added line between two nodes you kept: no marks, applies as before', () => {
    const base: Side = { nodes: [s, q], edges: [] }
    const theirs: Side = { nodes: [s, q], edges: [line('e', 's', 'q')] }
    const plan = planOf(base, base, theirs)
    const h = hunk(plan, 'e')
    expect(h.verdict).toBe('clean')
    expect(h.needsNodes).toBeUndefined()
    expect(h.missingNodes).toBeUndefined()
    expect(apply(base, theirs, plan, { accept: { e: true }, fieldChoices: {} }).ok).toBe(true)
  })
  it('an empty selection is sound', () => {
    const base: Side = { nodes: [s, p, q], edges: [] }
    const plan = planOf(base, { nodes: [s, q], edges: [] }, { nodes: [s, p, q], edges: [line('e_new', 's', 'p')] })
    expect(linesWithoutNodes(plan, none)).toEqual([])
  })
})
