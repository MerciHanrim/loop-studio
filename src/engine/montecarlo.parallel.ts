// Parallel Monte-Carlo driver (SEMANTICS-B2.md §MC7.1). Workers return only raw
// per-run trajectories; the main thread de-interleaves them by run index and
// calls the SAME `aggregateRuns` the synchronous reference uses, so the result
// is byte-identical for any worker count or job size (I11).
//
// Falls back to `runMonteCarloCooperative` (byte-identical to the sync
// reference, but it yields to the event loop) when Workers are unavailable or
// cannot be constructed (e.g. module workers blocked on `file://`), so the UI
// stays responsive. A worker that errors *during* a run fails the whole call —
// never a silent partial. #935 — when runs are refused, the call fails with the
// lowest-numbered refused run, the one the synchronous reference names, whatever
// order the workers answer in (SEMANTICS-B2.md §MC3.1).

import type { LoopEdge, LoopNode } from '../model/types'
import {
  abortError,
  aggregateRuns,
  checkRunOptions,
  prepareRun,
  runMonteCarloCooperative,
  runSeed,
  type MonteCarloResult,
  type RunConfig,
  type RunOptions,
} from './montecarlo'

export type ParallelOptions = RunOptions & {
  /** worker pool size, an integer ≥ 1 (`checkRunOptions`); default
   *  `defaultWorkerCount()`. 1 ⇒ synchronous. */
  workers?: number
  /** run indices per job, an integer ≥ 1 (`checkRunOptions`); default
   *  ≈ runs / (workers · 4), at least 1. */
  jobSize?: number
}

export const cpuCount = (): number =>
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4

/** Modest default: min(4, cores-1). Only an explicit `options.workers` (an
 *  advanced setting) goes higher — a big pool costs spawn time + memory and
 *  rarely helps the small runs the UI defaults to. */
export const defaultWorkerCount = (): number => Math.min(4, Math.max(1, cpuCount() - 1))

/**
 * True if this environment should use Workers. `false` when there is no DOM
 * `Worker` (vitest / SSR) and when the page has an **opaque origin**
 * (`file://` double-click) — inlined blob / data module Workers are unreliable
 * there across browsers, so portable single-file builds take the synchronous
 * path. A portable file *served over http* still uses Workers. The frozen spec
 * and the sync core are unchanged either way (SEMANTICS-B2.md).
 */
export function canUseWorkers(): boolean {
  if (typeof Worker === 'undefined') return false
  try {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return false
  } catch {
    /* no `location` — fine */
  }
  return true
}

export async function runMonteCarloParallel(
  nodes: LoopNode[],
  edges: LoopEdge[],
  config: RunConfig,
  options: ParallelOptions = {},
): Promise<MonteCarloResult> {
  checkRunOptions(options)
  const workers = Math.max(1, Math.floor(options.workers ?? defaultWorkerCount()))
  if (workers <= 1 || !canUseWorkers()) {
    return runMonteCarloCooperative(nodes, edges, config, options)
  }

  const { runs, steps } = config
  // the job size only sizes the projected footprint until `prepareRun` has
  // checked `runs`; an invalid `runs` is refused there first, as before
  const jobSize = Math.max(
    1,
    Math.floor(options.jobSize ?? (Math.ceil(runs / (workers * 4)) || 1)),
  )
  // #630 — the same checks as the local paths, in the same order; the worker
  // buffers make the over-limit text's projected footprint this path's own
  const { pools, dropped, span } = prepareRun(nodes, config, { workers, batchSize: jobSize })
  const poolCount = pools.length
  if (options.signal?.aborted) throw abortError(0)

  // lazy so importing this module never evaluates the worker chunk (vitest, SSR)
  let McWorker: new () => Worker
  try {
    ;({ default: McWorker } = await import('./mc.worker.ts?worker&inline'))
  } catch {
    return runMonteCarloCooperative(nodes, edges, config, options) // no inlined worker → sync
  }
  // #620 item 2 — a Cancel while the chunk loaded: the abort listener below is
  // added only now, and a listener added to an already aborted signal never
  // fires, so check again here. From here to `addEventListener` nothing awaits,
  // so no abort can slip in between.
  if (options.signal?.aborted) throw abortError(0)

  const poolIds = pools.map((p) => p.id)
  const store = pools.map(() => new Float64Array(runs * span)) // per-pool, run-major run*span+t
  const endedAt = new Int32Array(runs).fill(-1)
  const runSeeds = Array.from({ length: runs }, (_, i) => runSeed(config.baseSeed, i))

  const jobs: Array<{ startRun: number; endRun: number }> = []
  for (let s = 0; s < runs; s += jobSize) jobs.push({ startRun: s, endRun: Math.min(s + jobSize, runs) })

  let pool: Worker[]
  try {
    pool = Array.from({ length: Math.min(workers, jobs.length) }, () => new McWorker())
  } catch {
    return runMonteCarloCooperative(nodes, edges, config, options) // construction blocked (file://) → sync
  }

  const { progressEvery = 64, onProgress, signal } = options

  await new Promise<void>((resolve, reject) => {
    let nextJob = 0
    let doneRuns = 0
    let lastProgressAt = 0
    let settled = false
    // #935 — the lowest-numbered refused run reported so far (0-based) and its message. Once there is one, no
    // job that starts at or after it is handed out, and the call fails when every job that starts before it
    // has come back: a lower refusal replaces it, a result leaves it standing.
    let refused: { run: number; message: string } | null = null
    const jobBack = new Array<boolean>(jobs.length).fill(false)
    const onJob = new Map<Worker, number>()
    const failIfSettledBelow = (): boolean => {
      if (!refused) return false
      for (let k = 0; k < jobs.length && jobs[k].startRun < refused.run; k++) if (!jobBack[k]) return false
      const { message } = refused
      done(() => reject(new Error(`Monte-Carlo worker: ${message}`)))
      return true
    }

    const cleanup = () => {
      for (const w of pool) {
        w.onmessage = null
        w.onerror = null
        w.terminate()
      }
      signal?.removeEventListener('abort', onAbort)
    }
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      fn()
    }
    function onAbort() {
      done(() => reject(abortError(doneRuns)))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const assign = (w: Worker) => {
      if (settled || nextJob >= jobs.length) return
      // jobs go out in run order, so once a refused run is known every job still to hand out starts after it
      // unless it starts before: only those are still needed to settle which run is named
      if (refused && jobs[nextJob].startRun >= refused.run) return
      onJob.set(w, nextJob)
      w.postMessage({ type: 'job', ...jobs[nextJob++] })
    }

    for (const w of pool) {
      w.onerror = (ev: ErrorEvent) => {
        // a worker crashing mid-run fails the whole call — no partial result
        done(() => reject(new Error(`Monte-Carlo worker crashed: ${ev.message || 'unknown error'}`)))
      }
      w.onmessage = (ev: MessageEvent) => {
        if (settled) return
        const m = ev.data as
          | { type: 'ready' }
          | { type: 'error'; message: string; run?: number }
          | {
              type: 'result'
              startRun: number
              endRun: number
              values: Float64Array
              endedAt: Int32Array
            }
        if (m.type === 'ready') {
          assign(w)
          return
        }
        const job = onJob.get(w)
        if (m.type === 'error') {
          // an error with no run index (the worker's own failure, not a refused run) fails the call at once
          if (typeof m.run !== 'number' || job === undefined) {
            done(() => reject(new Error(`Monte-Carlo worker: ${m.message}`)))
            return
          }
          jobBack[job] = true
          onJob.delete(w)
          if (!refused || m.run < refused.run) refused = { run: m.run, message: m.message }
          if (!failIfSettledBelow()) assign(w)
          return
        }
        // m.type === 'result' — place strictly by run index (order-independent)
        if (job !== undefined) {
          jobBack[job] = true
          onJob.delete(w)
        }
        if (failIfSettledBelow()) return
        const { startRun, endRun, values, endedAt: ea } = m
        const local = endRun - startRun
        for (let lr = 0; lr < local; lr++) {
          const run = startRun + lr
          endedAt[run] = ea[lr]
          for (let t = 0; t < span; t++) {
            const base = (lr * span + t) * poolCount
            for (let p = 0; p < poolCount; p++) store[p][run * span + t] = values[base + p]
          }
        }
        doneRuns += local
        // a run is refused already: the call is going to fail, so no more progress is reported
        if (!refused && (doneRuns - lastProgressAt >= progressEvery || doneRuns === runs)) {
          lastProgressAt = doneRuns
          onProgress?.({
            provisional: true,
            completedRuns: doneRuns,
            totalRuns: runs,
            progress: doneRuns / runs,
          })
        }
        if (doneRuns >= runs) {
          done(resolve)
          return
        }
        assign(w)
      }
      w.postMessage({ type: 'init', nodes, edges, config, poolIds })
    }
  })

  return aggregateRuns({
    pools,
    runs,
    steps,
    store,
    endedAt,
    runSeeds,
    droppedTracked: dropped,
    config,
  })
}
