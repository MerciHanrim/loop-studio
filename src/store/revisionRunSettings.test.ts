// #874 (review R2-8) — run settings through the store flows. A Project revision
// and a proposal write the session's settings as `runSettings`; opening a revision
// file and "Open as a document" apply them; the Review and an Apply never do. A
// settings change moves no digest, dirty flag, revision id or undo entry. An
// unchanged re-export is byte-identical only when the file's key is complete and
// valid and no normalisation or Pool filtering changed a value.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalContent, digestOfCanonical } from '../model/revision'
import { useGraphStore } from './graphStore'
import { useMcStore } from './mcStore'
import { useProjectStore } from './projectStore'
import { applyPendingProposal, openPendingProposalAsDocument, routeImport, type PendingProposal } from './revisionIO'
import { useSimStore } from './simStore'
import { useUiStore } from './uiStore'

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
const pools = () => G().nodes.filter((n) => n.data.kind === 'pool').map((n) => n.id)

type S = { baseSeed: number; runs: number; steps: number; tracked: string[]; locked: boolean; series: 'auto' | 'all' | string[] }
function setSession(s: S) {
  useMcStore.getState().setConfig({ baseSeed: s.baseSeed, runs: s.runs, steps: s.steps, tracked: s.tracked })
  useUiStore.getState().setCanvasLocked(s.locked)
  useSimStore.getState().setTimelineSeries(s.series === 'auto' ? undefined : s.series)
}
function session(): S {
  const c = useMcStore.getState().config
  const ts = useSimStore.getState().timelineSeries
  return { baseSeed: c.baseSeed, runs: c.runs, steps: c.steps, tracked: [...c.tracked], locked: useUiStore.getState().canvasLocked, series: Array.isArray(ts) ? [...ts] : ts }
}
const OTHER: S = { baseSeed: 9, runs: 99, steps: 9, tracked: [], locked: false, series: 'auto' }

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
/** a fresh session holding OTHER settings, then the file opened */
async function openFresh(text: string): Promise<string> {
  useUiStore.getState().setCanvasLocked(false)
  G().newGraph()
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
  setSession(OTHER)
  return (await routeImport(text)).kind
}
function withKey(text: string, key: string, value: unknown): string {
  const f = JSON.parse(text)
  if (value === undefined) delete f[key]
  else f[key] = value
  return JSON.stringify(f, null, 2)
}

let A = ''
let B = ''
let MINE: S
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemStorage())
  seq = 0
  useUiStore.getState().setCanvasLocked(false)
  G().newGraph()
  G().addNodeAt('pool', { x: 0, y: 0 })
  G().addNodeAt('pool', { x: 200, y: 0 })
  ;[A, B] = pools()
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
  MINE = { baseSeed: 5, runs: 77, steps: 150, tracked: [B], locked: true, series: [A] }
})

describe('#874 — writing', () => {
  it('a Project revision and a proposal carry the session settings as `runSettings`, never `recommendedRunConfig`', () => {
    setSession({ ...MINE, locked: false })
    const r = JSON.parse(exportRevision())
    expect(r.runSettings).toEqual({ baseSeed: 5, runs: 77, steps: 150, tracked: [B], timelineSeries: [A] })
    expect('recommendedRunConfig' in r).toBe(false)
    const p = JSON.parse(makeProposal())
    expect(p.runSettings).toEqual(r.runSettings)
    expect('runSettings' in p.project.base.content).toBe(false)
  })
})

describe('#874 — opening a revision file', () => {
  it('applies its runSettings: Monte Carlo config, lock and Timeline series; not dirty; empty history', async () => {
    setSession(MINE)
    const text = exportRevision()
    expect(await openFresh(text)).toBe('revision')
    expect(session()).toEqual(MINE)
    expect(P().dirty).toBe(false)
    expect(G().past).toHaveLength(0)
  })

  it('without the key, or with it as null / an array / a string: today’s behaviour (config kept, unlocked, automatic series)', async () => {
    setSession(MINE)
    const text = exportRevision()
    for (const bad of [undefined, null, [], 'steps=150']) {
      expect(await openFresh(withKey(text, 'runSettings', bad)), String(bad)).toBe('revision')
      expect(session(), String(bad)).toEqual(OTHER)
      expect(P().dirty).toBe(false)
    }
  })

  it('a field in a wrong form falls back on its own; the valid ones still apply', async () => {
    setSession(MINE)
    const text = exportRevision()
    const bad = { baseSeed: 'seven', runs: 0, steps: 120, tracked: ['ghost'], timelineSeries: 7, canvasLocked: 'yes' }
    await openFresh(withKey(text, 'runSettings', bad))
    // seed and runs kept from the session; steps applied; an emptied explicit
    // list falls to the first Pool; automatic series; unlocked
    expect(session()).toEqual({ ...OTHER, steps: 120, tracked: [A] })
  })

  it('an empty `runSettings` {} wins over `recommendedRunConfig`: nothing of the latter applies, lock and series go to defaults', async () => {
    setSession(MINE)
    const f = JSON.parse(exportRevision())
    const rrc = { baseSeed: 3, runs: 11, steps: 22, tracked: [A], canvasLocked: true, timelineSeries: 'all' }
    f.recommendedRunConfig = rrc
    f.project.contentDigest = digestOfCanonical(canonicalContent({ nodes: f.nodes, edges: f.edges, recommendedRunConfig: rrc } as never))
    f.runSettings = {}
    setSession({ ...OTHER, locked: false, series: [B] })
    useUiStore.getState().setCanvasLocked(false)
    G().newGraph()
    useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
    setSession({ ...OTHER, series: [B] })
    expect((await routeImport(JSON.stringify(f))).kind).toBe('revision')
    expect(session()).toEqual(OTHER) // Monte Carlo config kept, unlocked, automatic series
    // §R1 — `recommendedRunConfig` keeps its reader role: inside the digest, so the file opens dirty
    P().refreshDirty()
    expect(P().dirty).toBe(true)
  })

  it('both keys as objects: `runSettings` applies alone', async () => {
    setSession(MINE)
    const f = JSON.parse(exportRevision())
    const rrc = { baseSeed: 3, runs: 11, steps: 22, tracked: [A] }
    f.recommendedRunConfig = rrc
    f.project.contentDigest = digestOfCanonical(canonicalContent({ nodes: f.nodes, edges: f.edges, recommendedRunConfig: rrc } as never))
    await openFresh(JSON.stringify(f))
    expect(session()).toEqual(MINE)
  })
})

describe('#874 — a settings change moves nothing of the revision', () => {
  it('digest, dirty, revision id and undo length stay; an unchanged re-export keeps the id and writes the new settings', async () => {
    setSession(MINE)
    const text = exportRevision()
    await openFresh(text)
    const open = P().open!
    const past = G().past.length
    setSession(OTHER)
    P().refreshDirty()
    expect(P().dirty).toBe(false)
    expect(P().open!.baselineDigest).toBe(open.baselineDigest)
    expect(G().past).toHaveLength(past)
    const again = P().planRevision({ now: 'later', mint })
    if (!again.ok) throw new Error('plan')
    const f = JSON.parse(again.text)
    expect(f.project.revisionId).toBe(open.revisionId)
    expect(f.project.contentDigest).toBe(JSON.parse(text).project.contentDigest)
    expect(f.runSettings).toEqual({ baseSeed: 9, runs: 99, steps: 9, tracked: [] })
  })
})

describe('#874 — an unchanged re-export and its bytes', () => {
  const reexport = () => {
    const p = P().planRevision({ now: 'later', mint })
    if (!p.ok) throw new Error('plan')
    return p.text
  }

  it('a complete, valid key that nothing normalises: the same bytes', async () => {
    setSession(MINE)
    const text = exportRevision()
    await openFresh(text)
    expect(reexport()).toBe(text)
  })

  it('an older file without the key: the re-export adds it, so the bytes differ (same revision)', async () => {
    setSession(MINE)
    const old = withKey(exportRevision(), 'runSettings', undefined)
    await openFresh(old)
    const again = reexport()
    expect(again).not.toBe(old)
    expect(JSON.parse(again).project.revisionId).toBe(JSON.parse(old).project.revisionId)
    expect(JSON.parse(again).runSettings).toEqual({ baseSeed: 9, runs: 99, steps: 9, tracked: [] })
  })

  it('a value normalised or filtered on open: the re-export writes the cleaned value, so the bytes differ', async () => {
    setSession(MINE)
    const text = exportRevision()
    const f = JSON.parse(text)
    const dirtyKey = withKey(text, 'runSettings', { ...f.runSettings, baseSeed: -1, tracked: [B, 'ghost'] })
    await openFresh(dirtyKey)
    const again = JSON.parse(reexport())
    expect(again.runSettings.baseSeed).toBe(4294967295)
    expect(again.runSettings.tracked).toEqual([B])
    expect(JSON.stringify(again, null, 2)).not.toBe(dirtyKey)
  })
})

describe('#874 — proposals', () => {
  /** r0 holds Pools A, B; the proposal renames A, made with `made` settings.
   *  `keys` rewrites its settings keys (`undefined` drops one); a
   *  `recommendedRunConfig` is content, so the proposal's digest covers it. */
  async function proposalMadeWith(made: S, keys?: { runSettings?: unknown; recommendedRunConfig?: Record<string, unknown> }): Promise<string> {
    exportRevision()
    setSession(made)
    const pf = JSON.parse(makeProposal())
    pf.nodes[0].data.label = 'Proposed'
    if (keys) {
      if ('runSettings' in keys && keys.runSettings !== undefined) pf.runSettings = keys.runSettings
      else delete pf.runSettings
      if (keys.recommendedRunConfig) pf.recommendedRunConfig = keys.recommendedRunConfig
    }
    pf.project.contentDigest = digestOfCanonical(
      canonicalContent({ nodes: pf.nodes, edges: pf.edges, ...(pf.recommendedRunConfig ? { recommendedRunConfig: pf.recommendedRunConfig } : {}) } as never),
    )
    return JSON.stringify(pf, null, 2)
  }
  const RRC = { baseSeed: 3, runs: 11, steps: 22, tracked: [] as string[], timelineSeries: 'all', canvasLocked: true }

  it('the Review and an Apply keep the session settings', async () => {
    const prop = await proposalMadeWith(MINE)
    const mine: S = { baseSeed: 1, runs: 10, steps: 40, tracked: [A], locked: false, series: 'all' }
    setSession(mine)
    const p = await route(prop)
    expect(session()).toEqual(mine) // routing to the Review applied nothing
    const res = applyPendingProposal(p)
    expect(res.ok).toBe(true)
    expect(session()).toEqual(mine)
  })

  it('"Open as a document" applies the proposal’s runSettings, the lock included', async () => {
    const prop = await proposalMadeWith(MINE)
    setSession(OTHER)
    openPendingProposalAsDocument(await route(prop))
    expect(session()).toEqual(MINE)
    expect(G().past).toHaveLength(0)
  })

  // the same rule as a file open (`appliedRunSettings`) — Lumi's three cases
  it('"Open as a document", only `recommendedRunConfig`: it applies, as a file open would', async () => {
    const prop = await proposalMadeWith(MINE, { recommendedRunConfig: RRC })
    expect('runSettings' in JSON.parse(prop)).toBe(false)
    setSession({ ...OTHER, series: [B] })
    openPendingProposalAsDocument(await route(prop))
    expect(session()).toEqual({ baseSeed: 3, runs: 11, steps: 22, tracked: [], locked: true, series: 'all' })
  })

  it('"Open as a document", both keys with `runSettings` {}: {} wins — Monte Carlo config kept, unlocked, automatic series', async () => {
    const prop = await proposalMadeWith(MINE, { runSettings: {}, recommendedRunConfig: RRC })
    const before: S = { ...OTHER, series: [B] }
    setSession(before)
    openPendingProposalAsDocument(await route(prop))
    expect(session()).toEqual({ ...before, locked: false, series: 'auto' })
  })

  it('"Open as a document", neither key: Monte Carlo config kept, the lock and the series to their defaults', async () => {
    const prop = await proposalMadeWith(MINE, {})
    const f = JSON.parse(prop)
    expect('runSettings' in f || 'recommendedRunConfig' in f).toBe(false)
    const before: S = { ...OTHER, locked: true, series: [B] }
    setSession(before)
    openPendingProposalAsDocument(await route(prop))
    expect(session()).toEqual({ ...before, locked: false, series: 'auto' })
  })

  it('a revision file and "Open as a document" apply the same settings for the same keys', async () => {
    const cases: Array<{ runSettings?: unknown; recommendedRunConfig?: Record<string, unknown> }> = [
      { recommendedRunConfig: RRC },
      { runSettings: {}, recommendedRunConfig: RRC },
      {},
      { runSettings: { steps: 120, canvasLocked: true }, recommendedRunConfig: RRC },
    ]
    for (const keys of cases) {
      // the proposal file opened as a document
      useUiStore.getState().setCanvasLocked(false)
      G().newGraph()
      G().addNodeAt('pool', { x: 0, y: 0 })
      G().addNodeAt('pool', { x: 200, y: 0 })
      useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
      const prop = await proposalMadeWith(MINE, keys)
      setSession({ ...OTHER, series: [B] })
      openPendingProposalAsDocument(await route(prop))
      const viaProposal = session()
      // a revision file with the same keys, opened from the same session
      const f = JSON.parse(exportRevision())
      delete f.runSettings
      if (keys.runSettings !== undefined) f.runSettings = keys.runSettings
      if (keys.recommendedRunConfig) {
        f.recommendedRunConfig = keys.recommendedRunConfig
        f.project.contentDigest = digestOfCanonical(canonicalContent({ nodes: f.nodes, edges: f.edges, recommendedRunConfig: keys.recommendedRunConfig } as never))
      }
      useUiStore.getState().setCanvasLocked(false)
      G().newGraph()
      useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
      setSession({ ...OTHER, series: [B] })
      await routeImport(JSON.stringify(f))
      expect(session(), JSON.stringify(keys)).toEqual(viaProposal)
    }
  })
})
