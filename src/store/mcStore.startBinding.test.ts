import { beforeEach, describe, expect, it } from 'vitest'
import { semanticDigest } from '../model/workspace'
import { useGraphStore } from './graphStore'
import { MC_DEFAULT_CONFIG, useMcStore } from './mcStore'

// #643 — which graph a Monte Carlo result belongs to, read from what the app itself uses:
// `resultGraphDigest` (minted from the graph the run executed on, and what a Workspace export
// binds the result with), `stale` (the mark the Timeline and the export read) and
// `lastThroughput.rev` (the rev the next estimate is matched against). #407's rule: a run copies
// the graph and `simulationRev` when it starts, and an edit while it runs is not cancelled — the
// result stays the START graph's and lands stale.

function seedGraph() {
  const g = useGraphStore.getState()
  g.newGraph()
  g.addNodeAt('source', { x: 0, y: 0 })
  g.addNodeAt('pool', { x: 200, y: 0 })
  const [s, p] = useGraphStore.getState().nodes
  useGraphStore.getState().onConnect({ source: s.id, target: p.id, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
  const e = useGraphStore.getState().edges[0]
  useGraphStore.getState().setEdgeData(e.id, { kind: 'resource', flow: '1-3' })
  useGraphStore.getState().updateNodeData(p.id, { initial: 100 })
  return { poolId: p.id }
}

/** the digest a run at this moment would mint, the way `run()` mints it */
const digestNow = () => {
  const g = useGraphStore.getState()
  return semanticDigest({ nodes: g.nodes, edges: g.edges, kinds: g.kinds, time: g.time, timetables: g.timetables }, g.modelVersion)
}

/** A run edited while the runner itself is still running. The cooperative runner (vitest has
 *  no Worker) yields through a MessageChannel, and Node handles the messages a port receives
 *  while it drains in the same pass, so a test's own timer or message comes only after the
 *  last batch: an edit made then lands while the digest is awaited, not between batches. The
 *  edit is therefore made from the store's progress report, which the runner sends between
 *  two batches. Returns the completed runs at the edit. */
const LONG = { runs: 5_000, steps: 5 }
async function runEditedMidway(edit: () => void): Promise<number> {
  let at = -1
  const stop = useMcStore.subscribe((s) => {
    if (at >= 0 || s.status !== 'running' || s.completedRuns === 0) return
    at = s.completedRuns
    edit()
  })
  try {
    await useMcStore.getState().run()
  } finally {
    stop()
  }
  return at
}

beforeEach(() => {
  useMcStore.getState().clear()
  useMcStore.getState().setConfig(MC_DEFAULT_CONFIG)
})

describe('a result is told by its start: digest, stale mark, throughput rev', () => {
  it('an edit while it runs: the digest and the rev are the START graph\'s, not the document\'s, and the result is stale', async () => {
    const { poolId } = seedGraph()
    useMcStore.getState().setConfig({ ...LONG, tracked: [poolId] })
    const revAtStart = useGraphStore.getState().simulationRev
    const digestAtStart = await digestNow()

    const at = await runEditedMidway(() => useGraphStore.getState().updateNodeData(poolId, { initial: 5 }))
    expect(at, 'the edit landed between two batches').toBeGreaterThan(0)
    expect(at).toBeLessThan(LONG.runs)
    expect(await digestNow(), 'the edit changed the graph the digest covers').not.toBe(digestAtStart)

    const s = useMcStore.getState()
    expect(s.status).toBe('done')
    expect(s.result!.series[poolId].mean[0], 'computed on the start graph').toBe(100)
    expect(s.resultGraphDigest).toBe(digestAtStart)
    expect(s.lastThroughput?.rev).toBe(revAtStart)
    expect(s.lastThroughput?.rev).not.toBe(useGraphStore.getState().simulationRev)
    expect(s.stale).toBe(true)
  })

  it('no edit: the digest and the rev are the document\'s, and the result is current', async () => {
    const { poolId } = seedGraph()
    useMcStore.getState().setConfig({ ...LONG, tracked: [poolId] })
    await useMcStore.getState().run()
    const s = useMcStore.getState()
    expect(s.resultGraphDigest).toBe(await digestNow())
    expect(s.lastThroughput?.rev).toBe(useGraphStore.getState().simulationRev)
    expect(s.stale).toBe(false)
  })

  it('a later run at the current rev takes the document\'s digest and rev and clears the mark', async () => {
    const { poolId } = seedGraph()
    useMcStore.getState().setConfig({ ...LONG, tracked: [poolId] })
    const digestAtStart = await digestNow()
    const at = await runEditedMidway(() => useGraphStore.getState().updateNodeData(poolId, { initial: 5 }))
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(LONG.runs)
    expect(useMcStore.getState()).toMatchObject({ stale: true, resultGraphDigest: digestAtStart })

    await useMcStore.getState().run()
    const s = useMcStore.getState()
    expect(s.result!.series[poolId].mean[0], 'computed on the document').toBe(5)
    expect(s.resultGraphDigest).toBe(await digestNow())
    expect(s.resultGraphDigest).not.toBe(digestAtStart)
    expect(s.lastThroughput?.rev).toBe(useGraphStore.getState().simulationRev)
    expect(s.stale).toBe(false)
  })

  it('an edit the engine does not read (a rename) while it runs: same rev, current result', async () => {
    const { poolId } = seedGraph()
    useMcStore.getState().setConfig({ ...LONG, tracked: [poolId] })
    const revAtStart = useGraphStore.getState().simulationRev
    const digestAtStart = await digestNow()
    const at = await runEditedMidway(() => useGraphStore.getState().updateNodeData(poolId, { label: 'Renamed' }))
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(LONG.runs)
    const s = useMcStore.getState()
    expect(s.lastThroughput?.rev).toBe(revAtStart)
    expect(s.resultGraphDigest).toBe(digestAtStart)
    expect(s.stale).toBe(false)
  })

  it('a restored result: current until an edit, which marks it stale', async () => {
    const { poolId } = seedGraph()
    useMcStore.getState().setConfig({ runs: 40, steps: 5, tracked: [poolId] })
    await useMcStore.getState().run()
    const { result, resultGraphDigest } = useMcStore.getState()
    useMcStore.getState().clear()
    useMcStore.getState().restoreResult({ result: result!, resultGraphDigest: resultGraphDigest!, stale: false })
    expect(useMcStore.getState()).toMatchObject({ status: 'done', stale: false, resultGraphDigest })
    useGraphStore.getState().updateNodeData(poolId, { initial: 7 })
    expect(useMcStore.getState().stale).toBe(true)
  })
})
