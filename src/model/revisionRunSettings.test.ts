// #874 (review R2-8) — a Project revision and a proposal carry the session's run
// settings as `runSettings`: reference information outside every digest, in a
// fixed field order, just before `project`. Reading picks `runSettings` when it is
// a plain object (even `{}`), otherwise `recommendedRunConfig` — never the two merged.
import { describe, expect, it } from 'vitest'
import { canonicalContent, digestOfCanonical, planProposalExport, planRevisionExport } from './revision'
import { appliedRunSettings, composeRunSettings, deserialize, type RecommendedRunConfig } from './serialize'

const rid = (n: number) => `rev_${String(n).padStart(26, '0')}`
const PROJ = `proj_${'0'.repeat(26)}`
const doc = {
  nodes: [{ id: 'p1', type: 'loop', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Gold', initial: 0 } }] as never[],
  edges: [] as never[],
}
let seq = 0
const mint = () => rid(++seq)
const RS = composeRunSettings({ baseSeed: 7, runs: 50, steps: 150, tracked: ['p1'], timelineSeries: ['p1'], canvasLocked: true })
const RS2 = composeRunSettings({ baseSeed: 7, runs: 50, steps: 40, tracked: [] })
const revision = (runSettings: RecommendedRunConfig | undefined, dirty = false) =>
  planRevisionExport({
    doc,
    project: { projectId: PROJ, revisionId: rid(1), parentId: null, lineage: [] },
    dirty,
    meta: { createdAt: 't0' },
    now: 't1',
    mint,
    ...(runSettings ? { runSettings } : {}),
  })
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  if (!r.ok) throw new Error('plan refused')
  return r as Extract<T, { ok: true }>
}

describe('#874 — composeRunSettings', () => {
  it('fixed order; the Timeline series only when not automatic, the lock only when on', () => {
    expect(Object.keys(RS)).toEqual(['baseSeed', 'runs', 'steps', 'tracked', 'timelineSeries', 'canvasLocked'])
    expect(Object.keys(RS2)).toEqual(['baseSeed', 'runs', 'steps', 'tracked'])
    expect(composeRunSettings({ baseSeed: 0, runs: 1, steps: 1, tracked: [], timelineSeries: ['b', 'a'] }).timelineSeries).toEqual(['a', 'b'])
    expect(composeRunSettings({ baseSeed: 0, runs: 1, steps: 1, tracked: [], timelineSeries: 'all', canvasLocked: false })).toEqual({
      baseSeed: 0, runs: 1, steps: 1, tracked: [], timelineSeries: 'all',
    })
  })
})

describe('#874 — the planners write runSettings outside every digest', () => {
  it('a Project revision: `runSettings` just before `project`, and the same contentDigest with or without it', () => {
    const withRs = ok(revision(RS))
    const without = ok(revision(undefined))
    const f = JSON.parse(withRs.text)
    const keys = Object.keys(f)
    expect(keys.indexOf('runSettings')).toBe(keys.indexOf('project') - 1)
    expect(f.runSettings).toEqual(RS)
    expect('recommendedRunConfig' in f).toBe(false)
    expect(f.project.contentDigest).toBe(JSON.parse(without.text).project.contentDigest)
    expect(f.project.contentDigest).toBe(digestOfCanonical(canonicalContent(doc)))
    expect(withRs.pendingHeader.baselineDigest).toBe(without.pendingHeader.baselineDigest)
  })

  it('an unchanged export with the same settings gives the same bytes; settings changed alone keep the revision id', () => {
    const a = ok(revision(RS))
    const b = ok(revision(RS))
    expect(b.text).toBe(a.text)
    const c = ok(revision(RS2))
    const fa = JSON.parse(a.text)
    const fc = JSON.parse(c.text)
    expect(fc.project.revisionId).toBe(fa.project.revisionId)
    expect(fc.project.contentDigest).toBe(fa.project.contentDigest)
    expect(fc.runSettings).toEqual(RS2)
    expect(c.text).not.toBe(a.text)
  })

  it('a proposal: `runSettings` at the top level, never in `base.content`; both digests unchanged by it', () => {
    const plan = (runSettings?: RecommendedRunConfig) =>
      planProposalExport({ doc, project: { projectId: PROJ, revisionId: rid(1), lineage: [] }, dirty: false, meta: {}, now: 'p', mint: () => rid(500), ...(runSettings ? { runSettings } : {}) })
    const withRs = JSON.parse(ok(plan(RS)).text)
    const without = JSON.parse(ok(plan()).text)
    expect(withRs.runSettings).toEqual(RS)
    expect('runSettings' in withRs.project.base.content).toBe(false)
    expect('recommendedRunConfig' in withRs.project.base.content).toBe(false)
    expect(withRs.project.contentDigest).toBe(without.project.contentDigest)
    expect(withRs.project.base.contentDigest).toBe(without.project.base.contentDigest)
  })
})

describe('#874 — reading: which settings a file open applies', () => {
  const RRC = { baseSeed: 3, runs: 11, steps: 22, tracked: ['p1'], canvasLocked: true }
  const file = (extra: Record<string, unknown>) => JSON.stringify({ schema: 'loop-studio/graph', version: 1, ...doc, ...extra })

  it('a plain-object `runSettings` is read as given and applied alone', () => {
    const parsed = deserialize(file({ runSettings: RS, recommendedRunConfig: RRC }))
    expect(parsed.runSettings).toEqual(RS)
    expect(parsed.recommendedRunConfig).toEqual(RRC) // still read, for the projection
    expect(appliedRunSettings(parsed)).toEqual(RS)
  })

  it('an empty `runSettings` {} still wins over `recommendedRunConfig`', () => {
    const parsed = deserialize(file({ runSettings: {}, recommendedRunConfig: RRC }))
    expect(appliedRunSettings(parsed)).toEqual({})
  })

  it('absent, null, an array or a string: not read, so `recommendedRunConfig` applies as before (or nothing)', () => {
    for (const bad of [undefined, null, [], 'steps=150', 5]) {
      const extra = bad === undefined ? {} : { runSettings: bad }
      const parsed = deserialize(file({ ...extra, recommendedRunConfig: RRC }))
      expect('runSettings' in parsed, String(bad)).toBe(false)
      expect(appliedRunSettings(parsed), String(bad)).toEqual(RRC)
      expect(appliedRunSettings(deserialize(file(extra))), String(bad)).toBeUndefined()
    }
  })

  it('`recommendedRunConfig` is never read as `runSettings`', () => {
    const parsed = deserialize(file({ recommendedRunConfig: RRC }))
    expect(parsed.runSettings).toBeUndefined()
  })
})
