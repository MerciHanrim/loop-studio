// #873 (review R2-7) — every lineage this build composes anew puts the new parent
// first, keeps the older order, drops ids already listed, and only then cuts to
// LINEAGE_MAX. A lineage written again unchanged keeps what it holds (§R2).
import { describe, expect, it } from 'vitest'
import { LINEAGE_MAX, extendLineage, planProposalExport, planRevisionExport } from './revision'

const rid = (n: number) => `rev_${String(n).padStart(26, '0')}`
const PROJ = `proj_${'0'.repeat(26)}`
const B = rid(900)
const A = rid(800)
const doc = { nodes: [], edges: [] }
let seq = 0
const mint = () => rid(++seq)
const ancestors = (n: number) => Array.from({ length: n }, (_, i) => rid(i + 1))
const repeats = (ids: string[]) => ids.length - new Set(ids).size

describe('#873 — extendLineage', () => {
  it('the new parent first, the older order kept', () => {
    expect(extendLineage(B, [A, rid(1)])).toEqual([B, A, rid(1)])
    expect(extendLineage(B, [])).toEqual([B])
  })

  it('an id already listed is dropped, the first kept — the parent included', () => {
    expect(extendLineage(B, [B, A])).toEqual([B, A])
    expect(extendLineage(B, [B, B, A, B, A, rid(1)])).toEqual([B, A, rid(1)])
  })

  it('the cut comes after the repeats go: a repeat never pushes a real ancestor out', () => {
    const real = ancestors(LINEAGE_MAX - 1) // exactly fills 64 with the parent
    const doubled = real.flatMap((id) => [id, id])
    const out = extendLineage(B, [B, B, ...doubled])
    expect(out).toEqual([B, ...real])
    expect(out).toHaveLength(LINEAGE_MAX)
  })

  it('the 64 boundary: 63 older ids all stay, a 64th is cut from the tail', () => {
    expect(extendLineage(B, ancestors(LINEAGE_MAX - 1))).toHaveLength(LINEAGE_MAX)
    const over = extendLineage(B, ancestors(LINEAGE_MAX))
    expect(over).toHaveLength(LINEAGE_MAX)
    expect(over.at(-1)).toBe(rid(LINEAGE_MAX - 1))
    expect(over).not.toContain(rid(LINEAGE_MAX))
  })
})

describe('#873 — the planners compose with it', () => {
  const pinnedBase = { revisionId: B, content: { nodes: [], edges: [] } as never }

  it('a proposal re-exported from an opened proposal (lineage already starting with its base) writes the base once', () => {
    const p = planProposalExport({ doc, project: { projectId: PROJ, revisionId: rid(700), lineage: [B, A] }, pinnedBase, dirty: true, meta: {}, now: 'n', mint })
    if (!p.ok) throw new Error(p.reason)
    expect(JSON.parse(p.text).project.lineage).toEqual([B, A])
  })

  it('round after round, the proposal lineage stays the same', () => {
    let lineage = [B, A]
    for (let round = 0; round < 5; round++) {
      const p = planProposalExport({ doc, project: { projectId: PROJ, revisionId: rid(700 + round), lineage }, pinnedBase, dirty: true, meta: {}, now: 'n', mint })
      if (!p.ok) throw new Error(p.reason)
      lineage = JSON.parse(p.text).project.lineage
    }
    expect(lineage).toEqual([B, A])
  })

  it('an input that already repeats (an older file) comes out without repeats; the 64 cut after', () => {
    const real = ancestors(LINEAGE_MAX - 1)
    const p = planProposalExport({ doc, project: { projectId: PROJ, revisionId: rid(700), lineage: [B, B, B, ...real] }, pinnedBase, dirty: true, meta: {}, now: 'n', mint })
    if (!p.ok) throw new Error(p.reason)
    expect(JSON.parse(p.text).project.lineage).toEqual([B, ...real])
  })

  it('a first proposal of an open revision: its parent first, as before', () => {
    const p = planProposalExport({ doc, project: { projectId: PROJ, revisionId: B, lineage: [A] }, dirty: false, meta: {}, now: 'n', mint })
    if (!p.ok) throw new Error(p.reason)
    expect(JSON.parse(p.text).project.lineage).toEqual([B, A])
  })

  it('a Project revision on the dirty path: new parent first, an input repeat dropped', () => {
    const p = planRevisionExport({ doc, project: { projectId: PROJ, revisionId: B, parentId: A, lineage: [A, A, rid(1), A] }, dirty: true, meta: {}, now: 'n', mint })
    if (!p.ok) throw new Error('plan')
    expect(p.pendingHeader.lineage).toEqual([B, A, rid(1)])
    expect(JSON.parse(p.text).project.lineage).toEqual([B, A, rid(1)])
    expect(repeats(p.pendingHeader.lineage)).toBe(0)
  })

  it('an unchanged re-export writes the lineage it holds, repeats and all, byte for byte (§R2)', () => {
    const project = { projectId: PROJ, revisionId: B, parentId: A, lineage: [A, A, rid(1)] }
    const p1 = planRevisionExport({ doc, project, dirty: false, meta: {}, now: 'n1', mint })
    const p2 = planRevisionExport({ doc, project, dirty: false, meta: {}, now: 'n2', mint })
    if (!p1.ok || !p2.ok) throw new Error('plan')
    expect(JSON.parse(p1.text).project.lineage).toEqual([A, A, rid(1)])
    expect(p1.pendingHeader.lineage).toEqual([A, A, rid(1)])
    expect(p1.text).toBe(p2.text)
  })
})
