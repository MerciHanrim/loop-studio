// #873 (review R2-7) — the session's lineages through the store flows. A proposal
// made from an opened proposal no longer repeats its base, round after round; a
// file whose lineage already repeats is read and re-exported unchanged as it is
// (§R2), and the next lineage composed from it (a Project revision on the dirty
// path, an Apply) carries no repeat.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalContent, digestOfCanonical } from '../model/revision'
import { useGraphStore } from './graphStore'
import { useProjectStore } from './projectStore'
import { applyPendingProposal, openPendingProposalAsDocument, routeImport, type PendingProposal } from './revisionIO'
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
let seq = 0
const mint = (p: 'proj' | 'rev') => `${p}_${String(seq++).padStart(26, '0')}`
const P = () => useProjectStore.getState()
const G = () => useGraphStore.getState()
const lineageOf = (text: string) => (JSON.parse(text).project.lineage ?? []) as string[]

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemStorage())
  seq = 0
  G().newGraph()
  G().addNodeAt('pool', { x: 0, y: 0 })
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
})

/** export a Project revision (promote, or the dirty path) and commit it; its file text */
function exportRevision(): string {
  const p = P().planRevision({ now: '2026-12-12T00:00:00Z', mint })
  if (!p.ok) throw new Error('plan revision')
  expect(P().commitRevisionExport(p.plan)).toBe('committed')
  return p.text
}
function makeProposal(): string {
  const p = P().planProposal({ now: 'p', mint })
  if (!('text' in p) || !p.ok) throw new Error('plan proposal')
  return p.text
}
async function route(text: string): Promise<PendingProposal> {
  const r = await routeImport(text)
  if (r.kind !== 'proposal') throw new Error(`routed as ${r.kind}`)
  return r
}
const addPool = (x: number) => G().addNodeAt('pool', { x, y: 200 })

describe('#873 — lineages through the store', () => {
  it('a proposal made from an opened proposal, round after round, edited or not: the base once, then its ancestors', async () => {
    exportRevision() // r0
    const r0 = P().open!.revisionId
    addPool(100)
    exportRevision() // r1, lineage [r0]
    const r1 = P().open!.revisionId
    const p1 = makeProposal()
    expect(lineageOf(p1)).toEqual([r1, r0])

    let text = p1
    for (let round = 0; round < 3; round++) {
      openPendingProposalAsDocument(await route(text))
      expect(P().open!.lineage).toEqual([r1, r0]) // the opened header, as the file says
      addPool(300 + round * 100)
      text = makeProposal()
      expect(lineageOf(text), `round ${round + 1}`).toEqual([r1, r0])
    }
    // unedited
    openPendingProposalAsDocument(await route(p1))
    expect(lineageOf(makeProposal())).toEqual([r1, r0])
  })

  it('a revision file whose lineage already repeats: read as written, and an unchanged re-export writes it as it is', async () => {
    exportRevision()
    const r0 = P().open!.revisionId
    addPool(100)
    const f = JSON.parse(exportRevision()) // r1
    f.project.lineage = [r0, r0, r0] // an older writer's repeat; outside every digest
    const text = JSON.stringify(f)
    G().newGraph()
    useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
    expect((await routeImport(text)).kind).toBe('revision')
    expect(P().open!.lineage).toEqual([r0, r0, r0])
    const again = P().planRevision({ now: 'later', mint })
    if (!again.ok) throw new Error('plan')
    expect(lineageOf(again.text)).toEqual([r0, r0, r0])
    expect(JSON.parse(again.text).project.revisionId).toBe(f.project.revisionId) // the same revision
    // the same file is planned twice the same way
    const twice = P().planRevision({ now: 'later still', mint })
    if (!twice.ok) throw new Error('plan')
    expect(twice.text).toBe(again.text)
  })

  it('from that file, a Project revision on the dirty path composes a lineage with no repeat', async () => {
    exportRevision()
    const r0 = P().open!.revisionId
    addPool(100)
    const f = JSON.parse(exportRevision())
    const r1 = f.project.revisionId as string
    f.project.lineage = [r0, r0, r0]
    G().newGraph()
    useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
    await routeImport(JSON.stringify(f))
    addPool(200)
    const r2 = exportRevision()
    expect(lineageOf(r2)).toEqual([r1, r0])
    expect(P().open!.lineage).toEqual([r1, r0])
  })

  it('from that file, an Apply composes a lineage with no repeat', async () => {
    exportRevision()
    const r0 = P().open!.revisionId
    addPool(100)
    const f = JSON.parse(exportRevision())
    const r1 = f.project.revisionId as string
    f.project.lineage = [r0, r0, r0]
    G().newGraph()
    useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
    await routeImport(JSON.stringify(f))
    // a proposal of r1 that renames its first Pool
    const pf = JSON.parse(makeProposal())
    pf.nodes[0].data.label = 'Proposed'
    pf.project.contentDigest = digestOfCanonical(canonicalContent({ nodes: pf.nodes, edges: pf.edges }))
    const res = applyPendingProposal(await route(JSON.stringify(pf)))
    expect(res.ok).toBe(true)
    expect(P().open!.parentId).toBe(r1)
    expect(P().open!.lineage).toEqual([r1, r0])
  })
})
