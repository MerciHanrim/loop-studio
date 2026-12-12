// #872 (review R2-6) — a whole-proposal Apply whose result is already the open
// document is refused as `no-effective-change` before any confirmation: no new
// revision, no undo entry, no simulationRev bump, no autosave write. The check
// compares the canonical content the whole Apply would leave with the live one —
// never a revision id or the applied-proposal record — and is made at the click;
// the Review model says it from the target it was given, so it follows edits.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalContent, digestOfCanonical } from '../model/revision'
import { STORAGE_KEY } from '../model/serialize'
import type { LoopNode } from '../model/types'
import { reviewModel } from '../ui/revisionActions'
import { useFrameStore } from './frameStore'
import { useGraphStore } from './graphStore'
import { useProjectStore } from './projectStore'
import { applyPendingProposal, pendingAlreadyHeld, routeImport, type PendingProposal } from './revisionIO'
import './simStore'

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}
let mem: MemStorage
let seq = 0
const mint = (p: 'proj' | 'rev') => `${p}_${String(seq++).padStart(26, '0')}`

let pid = ''
beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  seq = 0
  useGraphStore.getState().newGraph()
  useGraphStore.getState().addNodeAt('pool', { x: 0, y: 0 })
  pid = useGraphStore.getState().nodes[0].id
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
})

function promote(): void {
  const p = useProjectStore.getState().planRevision({ now: '2026-12-12T00:00:00Z', mint })
  if (!p.ok) throw new Error('promote plan')
  expect(useProjectStore.getState().commitRevisionExport(p.plan)).toBe('committed')
}

const added = { id: 'p_added', type: 'pool', position: { x: 40, y: 40 }, data: { kind: 'pool', label: 'Added', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } }

/** a proposal of the open revision: its top level renamed and one Pool added (or left as its base) */
function proposalFile(edit: boolean): string {
  const res = useProjectStore.getState().planProposal({ now: 'p', mint })
  if (!('text' in res) || !res.ok) throw new Error('proposal plan')
  const f = JSON.parse(res.text) as { nodes: Record<string, any>[]; edges: unknown[]; frames?: unknown; project: Record<string, unknown> }
  if (edit) {
    f.nodes.find((n) => n.id === pid)!.data.label = 'Renamed'
    f.nodes.push(added)
  }
  f.project.contentDigest = digestOfCanonical(canonicalContent({ nodes: f.nodes as never, edges: f.edges as never, frames: f.frames }))
  return JSON.stringify(f)
}

async function importProposal(text: string): Promise<PendingProposal> {
  const r = await routeImport(text)
  if (r.kind !== 'proposal') throw new Error(`expected proposal, got ${r.kind}`)
  return r
}

/** everything a refused Apply must leave as it was */
const snapshot = () => {
  const g = useGraphStore.getState()
  const o = useProjectStore.getState().open
  return {
    header: JSON.stringify(o),
    past: g.past.length,
    future: g.future.length,
    simulationRev: g.simulationRev,
    content: digestOfCanonical(canonicalContent({ nodes: g.nodes, edges: g.edges })),
    saved: mem.getItem(STORAGE_KEY),
  }
}

const refusedUnchanged = (p: PendingProposal) => {
  const before = snapshot()
  expect(applyPendingProposal(p)).toEqual({ ok: false, reason: 'no-effective-change' })
  // a confirmed call (the old "Apply anyway") is refused the same way
  expect(applyPendingProposal(p, { confirmed: true })).toEqual({ ok: false, reason: 'no-effective-change' })
  expect(snapshot()).toEqual(before)
}

describe('#872 — re-applying content the document already holds', () => {
  it('R: a whole Apply, then the same proposal again: refused, nothing changes; the Review model says so', async () => {
    promote()
    const p = await importProposal(proposalFile(true))
    expect(applyPendingProposal(p).ok).toBe(true) // exact: applies
    const rev = useProjectStore.getState().open!.revisionId
    expect(pendingAlreadyHeld(p)).toBe(true)
    expect(reviewModel(p)).toMatchObject({ gate: 'ok', classification: 'unknown', alreadyHeld: true })
    refusedUnchanged(p)
    expect(useProjectStore.getState().open!.revisionId).toBe(rev)
  })

  it('S: every line taken with a chosen Apply, then the whole proposal: refused', async () => {
    promote()
    const p = await importProposal(proposalFile(true))
    const res = applyPendingProposal(p, { selection: { accept: { p_added: true }, fieldChoices: { [pid]: { 'data.label': 'proposed' } } } })
    expect(res.ok).toBe(true)
    refusedUnchanged(p)
  })

  it('T: the same content made by hand, with no Apply and no applied-proposal record: refused', async () => {
    promote()
    const p = await importProposal(proposalFile(true))
    useGraphStore.getState().updateNodeData(pid, { label: 'Renamed' })
    useGraphStore.getState().loadDoc(
      { nodes: [...useGraphStore.getState().nodes, added as unknown as LoopNode], edges: useGraphStore.getState().edges },
      { mode: 'revision-apply' },
    )
    expect(useProjectStore.getState().open!.appliedProposal).toBeUndefined()
    expect(pendingAlreadyHeld(p)).toBe(true)
    refusedUnchanged(p)
  })

  it('U: a proposal identical to its base, on that exact base: refused (it used to mint a revision with no confirmation)', async () => {
    promote()
    const p = await importProposal(proposalFile(false))
    expect(reviewModel(p)).toMatchObject({ classification: 'exact', alreadyHeld: true })
    refusedUnchanged(p)
  })

  it('V (control): applied, then changed by the reviewer: the confirmation is asked, and the Apply mints a revision', async () => {
    promote()
    const p = await importProposal(proposalFile(true))
    expect(applyPendingProposal(p).ok).toBe(true)
    useGraphStore.getState().updateNodeData(pid, { label: 'Mine' })
    expect(pendingAlreadyHeld(p)).toBe(false)
    expect(reviewModel(p).alreadyHeld).toBeUndefined()
    // the reviewer renamed the Pool the proposal renamed: a field conflict
    expect(applyPendingProposal(p)).toMatchObject({ ok: false, reason: 'needs-confirmation', classification: 'divergent' })
    const before = snapshot()
    const res = applyPendingProposal(p, { confirmed: true })
    expect(res.ok).toBe(true)
    const after = snapshot()
    expect(after.header).not.toBe(before.header)
    expect(after.past).toBe(before.past + 1)
    expect(after.simulationRev).toBe(before.simulationRev + 1)
  })

  it('a first Apply is unchanged: exact applies with no confirmation, and is not "already held"', async () => {
    promote()
    const p = await importProposal(proposalFile(true))
    expect(pendingAlreadyHeld(p)).toBe(false)
    expect(applyPendingProposal(p)).toMatchObject({ ok: true, classification: 'exact' })
  })

  it('judged at the call, from the content as it is then: an edit lifts it, its Undo brings it back (Redo kept)', async () => {
    promote()
    const p = await importProposal(proposalFile(true))
    expect(applyPendingProposal(p).ok).toBe(true)
    useGraphStore.getState().updateNodeData(pid, { label: 'Mine' })
    expect(pendingAlreadyHeld(p)).toBe(false)
    expect(applyPendingProposal(p)).toMatchObject({ reason: 'needs-confirmation' })
    useGraphStore.getState().undo()
    expect(useGraphStore.getState().future.length).toBe(1)
    expect(pendingAlreadyHeld(p)).toBe(true)
    refusedUnchanged(p) // the Redo entry is still there (`future` compared)
  })

  it('the comparison covers what the whole Apply changes: saved frames count, and a proposal with none keeps the document’s', async () => {
    useFrameStore.getState().loadFrames([{ id: 'f1', label: 'Mine', rect: { x: 0, y: 0, w: 50, h: 50 } }])
    promote()
    const { project, base } = await importProposal(proposalFile(false))
    const g = useGraphStore.getState()
    const P = useProjectStore.getState()
    // the same nodes and edges, no frames field: the whole Apply would keep the frame ⇒ nothing changes
    expect(P.applyProposal({ project: { ...project, contentDigest: undefined } as never, base, proposed: { nodes: g.nodes, edges: g.edges } })).toEqual({ ok: false, reason: 'no-effective-change' })
    // an explicit empty list clears it ⇒ a real change, applied (the exact base needs no confirmation)
    expect(P.applyProposal({ project: { ...project, contentDigest: undefined } as never, base, proposed: { nodes: g.nodes, edges: g.edges, frames: [] } }, { mint })).toMatchObject({ ok: true, classification: 'exact' })
    expect(useFrameStore.getState().snapshot()).toEqual([])
  })
})
