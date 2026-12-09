import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalContent, digestOfCanonical } from '../model/revision'
import { STORAGE_KEY } from '../model/serialize'
import { useGraphStore } from './graphStore'
import { useProjectStore } from './projectStore'
import { applyPendingProposal, routeImport, type PendingProposal } from './revisionIO'

// SEMANTICS-R.md §R2 — "The baseline update is not a graph-content change and
// not a normal undo entry — undo/redo never moves the `revisionId` (it moves
// content, which then re-derives `dirty` against the unchanged baseline)."
//
// Whole-code review of 2026-11-15, finding S1: every history entry carries the
// project header of its moment (that is how one Undo takes back an Apply,
// graph and header), and `Export → Project revision` moved the header without
// touching the entries taken before it. Ctrl+Z after an export put the older
// header back:
//   • a plain document, edited, exported, undone: no project any more (no
//     chip, no autosaved header, also after a reload), and the next export
//     began ANOTHER project than the file just written;
//   • revision r1, edited, exported as r2, undone: the session on r1 again,
//     and the next export a child of r1, a sibling of r2.
// Redo did the same from an entry undone before the export.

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
const G = () => useGraphStore.getState()
const P = () => useProjectStore.getState()
const live = () => digestOfCanonical(canonicalContent({ nodes: G().nodes, edges: G().edges }))
const autosaveHeader = () => {
  const raw = mem.getItem(STORAGE_KEY)
  return raw ? (JSON.parse(raw).project ?? null) : null
}
/** what the session says it is, with `dirty` re-derived as the app's debounce does */
const session = () => {
  P().refreshDirty()
  const o = P().open
  return o
    ? { project: o.projectId, revision: o.revisionId, parent: o.parentId, lineage: o.lineage, dirty: P().dirty, nodes: G().nodes.length, autosaved: autosaveHeader()?.revisionId ?? null }
    : { project: null, revision: null, parent: null, lineage: null, dirty: P().dirty, nodes: G().nodes.length, autosaved: autosaveHeader()?.revisionId ?? null }
}
const edit = (x: number) => G().addNodeAt('pool', { x, y: 0 })
let clock = 0
/** plan + commit, as Export ▸ Project revision does once the file is written */
function exportRevision(): string {
  const p = P().planRevision({ now: `2026-11-15T00:00:${String(clock++).padStart(2, '0')}Z`, mint })
  if (!p.ok) throw new Error('plan refused')
  expect(P().commitRevisionExport(p.plan)).toBe('committed')
  return P().open!.revisionId
}
/** the header the NEXT export would write, without committing it */
function nextExport() {
  const p = P().planRevision({ now: '2026-11-15T01:00:00Z', mint })
  if (!p.ok) throw new Error('plan refused')
  return { project: p.plan.pendingHeader.projectId, revision: p.plan.pendingHeader.revisionId, parent: p.plan.pendingHeader.parentId }
}

beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  seq = 0
  clock = 0
  G().newGraph()
  G().addNodeAt('pool', { x: 0, y: 0 })
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
})

describe('undo / redo after Export ▸ Project revision never moves the revision (§R2, S1)', () => {
  it('a plain document, edited, exported: Undo keeps the project the export began, and marks it unsaved', () => {
    edit(200)
    const r1 = exportRevision()
    const project = P().open!.projectId
    expect(session()).toMatchObject({ project, revision: r1, parent: null, dirty: false, nodes: 2, autosaved: r1 })

    G().undo() // the edit made BEFORE the export
    // was: no project at all, and an autosave record with no header
    expect(session()).toMatchObject({ project, revision: r1, parent: null, dirty: true, nodes: 1, autosaved: r1 })
    // was: another project, with no parent
    expect(nextExport()).toMatchObject({ project, parent: r1 })

    G().redo()
    expect(session()).toMatchObject({ project, revision: r1, dirty: false, nodes: 2, autosaved: r1 })
    expect(nextExport(), 'not dirty: the same revision again').toMatchObject({ project, revision: r1 })
  })

  it('revision r1, edited, exported as r2: Undo stays on r2 (was: back on r1)', () => {
    const r1 = exportRevision()
    edit(200)
    const r2 = exportRevision()
    expect(r2).not.toBe(r1)
    G().undo()
    expect(session()).toMatchObject({ revision: r2, parent: r1, dirty: true, nodes: 1, autosaved: r2 })
    G().redo()
    expect(session()).toMatchObject({ revision: r2, parent: r1, dirty: false, nodes: 2, autosaved: r2 })
  })

  it('two edits, export r2, one Undo: the next export is a child of r2 (was: of r1, a sibling of r2)', () => {
    const r1 = exportRevision()
    edit(200)
    edit(400)
    const r2 = exportRevision()
    G().undo()
    expect(session()).toMatchObject({ revision: r2, dirty: true, nodes: 2 })
    const next = nextExport()
    expect(next.parent).toBe(r2)
    expect(next.revision).not.toBe(r2)
    expect(next.revision).not.toBe(r1)
  })

  it('an entry undone BEFORE the export: Redo across the export stays on the new revision too', () => {
    const r1 = exportRevision()
    edit(200) // A
    edit(400) // B
    G().undo() // at A, unsaved; B waits in the redo branch with r1's header
    const r2 = exportRevision() // A is r2
    expect(session()).toMatchObject({ revision: r2, parent: r1, dirty: false, nodes: 2 })
    G().redo() // B
    // was: r1 again, shown as unsaved, with r2 nowhere in the session
    expect(session()).toMatchObject({ revision: r2, parent: r1, dirty: true, nodes: 3, autosaved: r2 })
    G().undo() // A, the content r2 was written from
    expect(session()).toMatchObject({ revision: r2, dirty: false, nodes: 2 })
    G().undo() // before A
    expect(session()).toMatchObject({ revision: r2, dirty: true, nodes: 1 })
  })

  it('an edit made AFTER the export and undone: the revision stands, saved again (unchanged)', () => {
    const r1 = exportRevision()
    edit(200)
    expect(session()).toMatchObject({ revision: r1, dirty: true })
    G().undo()
    expect(session()).toMatchObject({ revision: r1, dirty: false, nodes: 1 })
  })

  it('a long walk: three edits, export, then every Undo and Redo keeps the id, the parent and the lineage; only `dirty` follows the content', () => {
    const r1 = exportRevision()
    edit(200)
    edit(400)
    edit(600)
    const r2 = exportRevision()
    const at = { project: P().open!.projectId, revision: r2, parent: r1, lineage: P().open!.lineage }
    const exported = live()
    // ↓ undo, ↑ redo: down to the first content, up to the last, and a few turns between
    const walk = ['u', 'u', 'u', 'r', 'r', 'u', 'r', 'r', 'u', 'u', 'u', 'r', 'u', 'r', 'r', 'r'] as const
    const seen: number[] = []
    for (const [i, move] of walk.entries()) {
      if (move === 'u') G().undo()
      else G().redo()
      const s = session()
      seen.push(s.nodes)
      expect({ project: s.project, revision: s.revision, parent: s.parent, lineage: s.lineage }, `after move ${i + 1} (${move})`).toEqual(at)
      expect(s.dirty, `dirty after move ${i + 1} (${move}), ${s.nodes} nodes`).toBe(live() !== exported)
      expect(s.autosaved, `the autosaved header after move ${i + 1}`).toBe(r2)
    }
    // the walk did move the content, all the way down and back up
    expect(seen).toEqual([3, 2, 1, 2, 3, 2, 3, 4, 3, 2, 1, 2, 1, 2, 3, 4])
    expect(session()).toMatchObject({ ...at, dirty: false, nodes: 4 })
    expect(nextExport(), 'back on the exported content: the same revision again').toMatchObject({ revision: r2 })
  })

  it('two exports with edits between them: every Undo is on the LAST revision', () => {
    const r1 = exportRevision()
    edit(200)
    const r2 = exportRevision()
    edit(400)
    const r3 = exportRevision()
    expect(P().open).toMatchObject({ revisionId: r3, parentId: r2 })
    G().undo() // r2's content
    expect(session()).toMatchObject({ revision: r3, parent: r2, dirty: true, nodes: 2 })
    G().undo() // r1's content
    expect(session()).toMatchObject({ revision: r3, parent: r2, dirty: true, nodes: 1 })
    expect(nextExport().parent).toBe(r3)
    G().redo()
    G().redo()
    expect(session()).toMatchObject({ revision: r3, parent: r2, dirty: false, nodes: 3 })
    expect(r1).not.toBe(r3)
  })

  it('an unchanged re-export changes nothing in the session, the history included', () => {
    const r1 = exportRevision()
    edit(200)
    G().undo() // saved again; the edit waits in the redo branch
    const before = { past: G().past, future: G().future }
    expect(exportRevision(), 'not dirty: the same revision').toBe(r1)
    expect(G().past).toBe(before.past)
    expect(G().future).toBe(before.future)
    G().redo()
    expect(session()).toMatchObject({ revision: r1, dirty: true, nodes: 2 })
  })
})

// ── an Apply in the history (§R7.3: one Undo takes back graph AND header) ──
const extraPool = {
  id: 'p_added',
  type: 'pool',
  position: { x: 40, y: 40 },
  data: { kind: 'pool', label: 'Added', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' },
}
/** a proposal on the open revision that adds one Pool, applied */
async function applyAddedPool(): Promise<void> {
  const res = P().planProposal({ now: 'p', mint })
  if (!('text' in res) || !res.ok) throw new Error('proposal plan')
  const f = JSON.parse(res.text) as Record<string, unknown>
  ;(f.nodes as unknown[]).push(extraPool)
  ;(f.project as Record<string, unknown>).contentDigest = digestOfCanonical(canonicalContent({ nodes: f.nodes as never, edges: f.edges as never }))
  const routed = await routeImport(JSON.stringify(f))
  if (routed.kind !== 'proposal') throw new Error(`expected proposal, got ${routed.kind}`)
  const r = applyPendingProposal(routed as PendingProposal)
  if (!r.ok) throw new Error(`apply failed: ${r.reason}`)
}

describe('an Apply and an export in one history', () => {
  it('with no export after it, an Apply is undone and redone with its header, as before', async () => {
    const r0 = exportRevision()
    await applyAddedPool()
    const rA = P().open!.revisionId
    expect(rA).not.toBe(r0)
    G().undo()
    expect(P().open).toMatchObject({ revisionId: r0 })
    expect(P().open!.appliedProposal).toBeUndefined()
    G().redo()
    expect(P().open).toMatchObject({ revisionId: rA, parentId: r0 })
    expect(P().open!.appliedProposal).toBeDefined()
  })

  it('an export AFTER the Apply is the baseline of the Apply’s entry too: undoing past it stays on the exported revision', async () => {
    const r0 = exportRevision()
    await applyAddedPool()
    const rA = P().open!.revisionId
    edit(200)
    const rB = exportRevision()
    expect(P().open).toMatchObject({ revisionId: rB, parentId: rA })
    G().undo() // the edit
    expect(session()).toMatchObject({ revision: rB, parent: rA, dirty: true })
    G().undo() // the Apply's content goes, the exported revision stays
    expect(G().nodes.some((n) => n.id === 'p_added')).toBe(false)
    expect(session()).toMatchObject({ revision: rB, parent: rA, dirty: true })
    expect(nextExport().parent).toBe(rB)
    G().redo()
    G().redo()
    expect(session()).toMatchObject({ revision: rB, parent: rA, dirty: false })
    expect(r0).not.toBe(rB)
  })

  it('an Apply undone, then an unchanged re-export: Redo is still that Apply, header and record', async () => {
    const r0 = exportRevision()
    await applyAddedPool()
    const rA = P().open!.revisionId
    G().undo() // on r0, saved
    expect(exportRevision(), 'not dirty: r0 again').toBe(r0)
    G().redo()
    expect(P().open).toMatchObject({ revisionId: rA, parentId: r0 })
    expect(P().open!.appliedProposal).toBeDefined()
    expect(G().nodes.some((n) => n.id === 'p_added')).toBe(true)
  })
})

// #832 — `appliedProposal` (§R1: "present IFF this revision was produced by Apply") goes where the revision goes:
// into the file of that same revision, into the session and its record after the export, and back in when that file
// is opened. A new revision made by an export is not made by Apply and carries none.
describe('the Apply provenance across an export, a history move and a file open (#832)', () => {
  /** plan + commit, returning the file's own `project` header */
  function exportFile(): { text: string; header: Record<string, unknown> } {
    const p = P().planRevision({ now: `2026-11-15T00:00:${String(clock++).padStart(2, '0')}Z`, mint })
    if (!p.ok) throw new Error('plan refused')
    expect(P().commitRevisionExport(p.plan)).toBe('committed')
    return { text: p.text, header: JSON.parse(p.text).project }
  }
  const plan = () => {
    const p = P().planRevision({ now: '2026-11-15T02:00:00Z', mint })
    if (!p.ok) throw new Error('plan refused')
    return p
  }
  const applied = () => P().open?.appliedProposal ?? null
  const stored = () => autosaveHeader()?.appliedProposal ?? null
  async function appliedRevision() {
    const r0 = exportRevision()
    await applyAddedPool()
    const prov = applied()
    expect(prov).not.toBeNull()
    expect(stored()).toEqual(prov)
    return { r0, rA: P().open!.revisionId, prov: prov! }
  }

  it('A: an unchanged export of the Apply revision writes it, and the session and its record keep it', async () => {
    const { r0, rA, prov } = await appliedRevision()
    const { header } = exportFile()
    expect(header).toMatchObject({ revisionId: rA, parentId: r0, appliedProposal: prov })
    expect(Object.keys(header).indexOf('appliedProposal')).toBe(Object.keys(header).indexOf('role') + 1) // §R1 order
    expect(applied()).toEqual(prov)
    expect(stored()).toEqual(prov)
    expect(exportFile().header.appliedProposal, 'and again, unchanged').toEqual(prov)
  })

  it('B: after that export, Undo leaves the Apply and Redo brings it back with its provenance', async () => {
    const { r0, rA, prov } = await appliedRevision()
    exportFile()
    G().undo()
    expect(P().open).toMatchObject({ revisionId: r0 })
    expect(applied()).toBeNull()
    expect(stored()).toBeNull()
    G().redo()
    expect(P().open).toMatchObject({ revisionId: rA })
    expect(applied()).toEqual(prov)
    expect(stored()).toEqual(prov)
  })

  it('C: an edit undone, an unchanged export, then the edit redone and undone: the provenance stays throughout', async () => {
    const { rA, prov } = await appliedRevision()
    edit(300)
    G().undo()
    exportFile()
    expect(applied()).toEqual(prov)
    G().redo()
    expect(P().open).toMatchObject({ revisionId: rA })
    expect(applied()).toEqual(prov)
    G().undo()
    expect(applied()).toEqual(prov)
    expect(stored()).toEqual(prov)
  })

  it('D: an edited export is a new revision: no provenance in its file or the session, and none comes back on Undo', async () => {
    const { rA } = await appliedRevision()
    edit(300)
    const { header } = exportFile()
    expect(header).toMatchObject({ parentId: rA })
    expect(header.revisionId).not.toBe(rA)
    expect('appliedProposal' in header).toBe(false)
    expect(applied()).toBeNull()
    expect(stored()).toBeNull()
    G().undo()
    G().redo()
    expect(P().open).toMatchObject({ revisionId: header.revisionId })
    expect(applied()).toBeNull()
  })

  it('E: opening the Apply revision file keeps its provenance in the session and the record; its unchanged export writes it again', async () => {
    const { rA, prov } = await appliedRevision()
    const { text } = exportFile()
    G().newGraph()
    useProjectStore.setState({ open: null })
    const routed = await routeImport(text)
    expect(routed.kind).toBe('revision')
    expect(P().open).toMatchObject({ revisionId: rA })
    expect(applied()).toEqual(prov)
    expect(stored()).toEqual(prov)
    expect(exportFile().header.appliedProposal).toEqual(prov)
  })

  it('E: a file whose provenance is not valid opens without one', async () => {
    await appliedRevision()
    const { text } = exportFile()
    const f = JSON.parse(text)
    f.project.appliedProposal = { proposalId: 'not-an-id', baseId: 'rev_x', baseDigest: 7 }
    G().newGraph()
    useProjectStore.setState({ open: null })
    expect((await routeImport(JSON.stringify(f))).kind).toBe('revision')
    expect(applied()).toBeNull()
    expect(stored()).toBeNull()
  })

  it('a plain revision (no Apply) never gains a provenance from an export', () => {
    exportRevision()
    expect('appliedProposal' in exportFile().header).toBe(false)
    expect(applied()).toBeNull()
  })

  describe('a plan gone stale before its commit leaves the provenance as the session has it', () => {
    it('superseded by a later plan after an edit: the old plan does nothing, the session keeps it', async () => {
      const { rA, prov } = await appliedRevision()
      const first = plan() // the Apply revision, unchanged: it would write the provenance
      expect(JSON.parse(first.text).project.appliedProposal).toEqual(prov)
      edit(300)
      const second = plan() // a new revision: none
      expect(JSON.parse(second.text).project.appliedProposal).toBeUndefined()
      expect(P().commitRevisionExport(first.plan)).toBe('stale')
      expect(P().open).toMatchObject({ revisionId: rA })
      expect(applied()).toEqual(prov)
      expect(stored()).toEqual(prov)
    })

    it('the Apply undone after the plan: the plan is stale, the session is the revision before, with none', async () => {
      const { r0, rA, prov } = await appliedRevision()
      const p = plan()
      G().undo()
      expect(P().commitRevisionExport(p.plan)).toBe('stale')
      expect(P().open).toMatchObject({ revisionId: r0 })
      expect(applied()).toBeNull()
      expect(stored()).toBeNull()
      G().redo()
      expect(P().open).toMatchObject({ revisionId: rA })
      expect(applied()).toEqual(prov)
    })

    it('planned before the Apply: the plan is stale and does not take the Apply revision’s provenance away', async () => {
      const r0 = exportRevision()
      const p = plan() // r0, no provenance
      await applyAddedPool()
      const prov = applied()
      expect(prov).not.toBeNull()
      expect(P().commitRevisionExport(p.plan)).toBe('stale')
      expect(P().open!.revisionId).not.toBe(r0)
      expect(applied()).toEqual(prov)
      expect(stored()).toEqual(prov)
    })

    it('a file opened after the plan: the plan is stale and the opened revision keeps its own provenance', async () => {
      const { prov } = await appliedRevision()
      const { text } = exportFile()
      G().newGraph()
      useProjectStore.setState({ open: null })
      exportRevision() // another project, no provenance
      const p = plan()
      await routeImport(text)
      expect(applied()).toEqual(prov)
      expect(P().commitRevisionExport(p.plan)).toBe('stale')
      expect(applied()).toEqual(prov)
      expect(stored()).toEqual(prov)
    })

    it('edited after an unchanged plan, then committed: the file written is the Apply revision, so the session keeps it and is dirty', async () => {
      const { rA, prov } = await appliedRevision()
      const p = plan()
      edit(300)
      expect(P().commitRevisionExport(p.plan)).toBe('committed')
      expect(P().open).toMatchObject({ revisionId: rA })
      expect(applied()).toEqual(prov)
      expect(session().dirty).toBe(true)
      const next = exportFile().header // the edit becomes a new revision: none
      expect(next.parentId).toBe(rA)
      expect('appliedProposal' in next).toBe(false)
      expect(applied()).toBeNull()
    })
  })
})
