import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoopEdge, LoopNode } from '../model/types'
import { runMonteCarlo, runMonteCarloParallel, type RunConfig } from './index'
import { runRange } from './montecarlo'

// #935 — when runs are refused, the parallel driver fails with the lowest-numbered refused run, the one the
// synchronous reference names, whatever order the workers answer in (SEMANTICS-B2.md §MC3.1). A scripted
// Worker stands in for the inline worker chunk: every worker answers `init` at once with `ready`, and each
// job waits until the test answers it, with the run's real values (`runRange` on a graph nothing refuses) or
// with a refusal of a run the test names (an error carrying `run`, as mc.worker.ts sends it).

const h = vi.hoisted(() => {
  type Job = { worker: Scripted; startRun: number; endRun: number }
  const state = { workers: [] as Scripted[], jobs: [] as Job[] }
  class Scripted {
    onmessage: ((ev: { data: unknown }) => void) | null = null
    onerror: ((ev: { message: string }) => void) | null = null
    terminated = false
    constructor() {
      state.workers.push(this)
    }
    postMessage(msg: { type: string; startRun?: number; endRun?: number }) {
      if (msg.type === 'init') queueMicrotask(() => this.send({ type: 'ready' }))
      else if (msg.type === 'job') state.jobs.push({ worker: this, startRun: msg.startRun!, endRun: msg.endRun! })
    }
    send(data: unknown) {
      if (!this.terminated) this.onmessage?.({ data })
    }
    terminate() {
      this.terminated = true
    }
  }
  return { state, Scripted }
})
vi.mock('./mc.worker.ts?worker&inline', () => ({ default: h.Scripted }))

const XY = { x: 0, y: 0 }
const nodes: LoopNode[] = [
  { id: 'S', type: 'source', position: XY, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
  { id: 'P', type: 'pool', position: XY, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
]
const edges: LoopEdge[] = [{ id: 'e1', source: 'S', target: 'P', type: 'loop', data: { kind: 'resource', flow: '1' } }]
const config = (runs: number): RunConfig => ({ baseSeed: 7, runs, steps: 3, tracked: ['P'] })

const flush = () => new Promise((r) => setTimeout(r, 0))
const job = (startRun: number) => {
  const j = h.state.jobs.find((x) => x.startRun === startRun)
  if (!j) throw new Error(`no job starting at run index ${startRun} was handed out`)
  return j
}
/** answers the job that starts at `startRun` with its real values */
async function ok(startRun: number, runs: number) {
  const j = job(startRun)
  const { values, endedAt } = runRange(nodes, edges, config(runs), ['P'], j.startRun, j.endRun)
  j.worker.send({ type: 'result', startRun: j.startRun, endRun: j.endRun, values, endedAt })
  await flush()
}
/** answers the job that starts at `startRun` with a refusal of run index `run` (inside that job) */
async function refuse(startRun: number, run: number) {
  const j = job(startRun)
  if (run < j.startRun || run >= j.endRun) throw new Error(`run index ${run} is not in the job [${j.startRun}, ${j.endRun})`)
  j.worker.send({ type: 'error', message: `run ${run + 1}, step 2: refused here`, run })
  await flush()
}
/** starts a parallel call and follows whether it has settled */
function start(runs: number, workers: number, jobSize: number, signal?: AbortSignal) {
  const s: { settled: boolean; error: Error | null; value: unknown } = { settled: false, error: null, value: null }
  const p = runMonteCarloParallel(nodes, edges, config(runs), { workers, jobSize, signal }).then(
    (v) => Object.assign(s, { settled: true, value: v }),
    (e: Error) => Object.assign(s, { settled: true, error: e }),
  )
  return { s, p }
}
const handedOut = () => h.state.jobs.map((j) => j.startRun)

beforeEach(() => {
  h.state.workers.length = 0
  h.state.jobs.length = 0
  vi.stubGlobal('Worker', h.Scripted)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('runMonteCarloParallel — the lowest refused run is named (#935, a scripted Worker)', () => {
  it('control: every job answered with its values, in any order, gives the reference result', async () => {
    const { s, p } = start(4, 4, 1)
    await flush()
    expect(handedOut()).toEqual([0, 1, 2, 3])
    for (const r of [3, 1, 0, 2]) await ok(r, 4)
    await p
    expect(s.error).toBeNull()
    expect(s.value).toEqual(runMonteCarlo(nodes, edges, config(4)))
  })

  it('a later run refused first, the earlier jobs then complete: it fails with that later run, after they are back', async () => {
    const { s, p } = start(4, 4, 1)
    await flush()
    await refuse(2, 2)
    expect(s.settled, 'still waiting for the jobs before run 3').toBe(false)
    await ok(0, 4)
    expect(s.settled, 'run 2 is not back yet').toBe(false)
    await ok(1, 4)
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker: run 3, step 2: refused here')
  })

  it('a lower refusal replaces the one first reported, and settles at once when nothing before it is out', async () => {
    const { s, p } = start(4, 4, 1)
    await flush()
    await refuse(2, 2)
    await refuse(1, 1)
    expect(s.settled, 'run 1 is still out').toBe(false)
    await refuse(0, 0)
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker: run 1, step 2: refused here')
    // job 3 (run 4) was never answered and is not waited for
    expect(h.state.workers.every((w) => w.terminated)).toBe(true)
  })

  it('a higher refusal arriving after a lower one does not replace it', async () => {
    const { s, p } = start(4, 4, 1)
    await flush()
    await refuse(1, 1)
    await refuse(3, 3)
    expect(s.settled).toBe(false)
    await ok(0, 4)
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker: run 2, step 2: refused here')
  })

  it('no job starting at or after the refused run is handed out once it is known; jobs before it still are', async () => {
    // 2 workers, 6 jobs of 1 run: workers 0 and 1 hold jobs 0 and 1
    const { s, p } = start(6, 2, 1)
    await flush()
    expect(handedOut()).toEqual([0, 1])
    await refuse(1, 1) // worker 1 is free again, but every job left starts after run 2
    expect(handedOut()).toEqual([0, 1])
    await ok(0, 6)
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker: run 2, step 2: refused here')
    expect(handedOut(), 'jobs 2–5 never handed out').toEqual([0, 1])
  })

  it('a refusal in the last job waits for an earlier job still out', async () => {
    // jobs [0,2) [2,4) [4,6) on 2 workers: job [4,6) goes out when job [0,2) is back, and refuses run index 5
    // while job [2,4) is still out
    const { s, p } = start(6, 2, 2)
    await flush()
    expect(handedOut()).toEqual([0, 2])
    await ok(0, 6) // worker 0 takes job [4,6)
    expect(handedOut()).toEqual([0, 2, 4])
    await refuse(4, 5)
    expect(s.settled, 'job [2,4) is still out').toBe(false)
    await ok(2, 6)
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker: run 6, step 2: refused here')
  })

  it('jobs of several runs: the job boundary decides what is waited for', async () => {
    // jobs [0,3) and [3,6); job [3,6) refuses its first run (index 3): job [0,3) must come back first
    let c = start(6, 2, 3)
    await flush()
    expect(handedOut()).toEqual([0, 3])
    await refuse(3, 3)
    expect(c.s.settled).toBe(false)
    await ok(0, 6)
    await c.p
    expect(c.s.error?.message).toBe('Monte-Carlo worker: run 4, step 2: refused here')

    // the same, but job [0,3) refuses its last run (index 2): that one is named
    h.state.workers.length = 0
    h.state.jobs.length = 0
    c = start(6, 2, 3)
    await flush()
    await refuse(3, 4)
    await refuse(0, 2)
    await c.p
    expect(c.s.error?.message).toBe('Monte-Carlo worker: run 3, step 2: refused here')
  })

  it('a cancel while it waits for earlier jobs ends the call at once with AbortError', async () => {
    const ac = new AbortController()
    const { s, p } = start(4, 4, 1, ac.signal)
    await flush()
    await refuse(3, 3)
    expect(s.settled).toBe(false)
    ac.abort()
    await p
    expect(s.error?.name).toBe('AbortError')
    expect(h.state.workers.every((w) => w.terminated)).toBe(true)
  })

  it('a worker crash while it waits fails at once, as before', async () => {
    const { s, p } = start(4, 4, 1)
    await flush()
    await refuse(3, 3)
    job(0).worker.onerror?.({ message: 'boom' })
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker crashed: boom')
  })

  it('an error with no run index (the worker’s own failure) fails at once, as before', async () => {
    const { s, p } = start(4, 4, 1)
    await flush()
    await refuse(3, 3)
    job(1).worker.send({ type: 'error', message: 'worker received a job before init' })
    await p
    expect(s.error?.message).toBe('Monte-Carlo worker: worker received a job before init')
  })
})
