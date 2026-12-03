import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoopEdge, LoopNode } from '../model/types'
import { CELL_LIMIT, runMonteCarlo, runMonteCarloCooperative, runMonteCarloParallel, type RunConfig } from './index'

// #630 — the parallel driver checks a config with the same `prepareRun` as the local paths. Under vitest there
// is no DOM `Worker`, so `runMonteCarloParallel` falls back to the cooperative path before its own checks and the
// other tests never reach them. Here a stub `Worker` makes the driver believe Workers exist, so its own checks
// run (no case below gets as far as loading the worker chunk or constructing a Worker).
//
// The paths keep their own order and their own projected footprint:
// - the cooperative path throws `AbortError` before any check; the sync path and the parallel driver check first;
// - the over-limit text reports the footprint with the path's buffers: workers 1 × batch 64 on the local paths,
//   the worker count × job size on the parallel driver (~80 vs ~90 MB for the config below).
// A row whose error differs from the cooperative path's is one the parallel driver's own checks produced.

const XY = { x: 0, y: 0 }
const nodes: LoopNode[] = [
  { id: 'S', type: 'source', position: XY, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
  { id: 'P', type: 'pool', position: XY, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
]
const edges: LoopEdge[] = [{ id: 'e1', source: 'S', target: 'P', type: 'loop', data: { kind: 'resource', flow: '1' } }]
const over: RunConfig = { baseSeed: 1, runs: Math.ceil(CELL_LIMIT / 2) + 1, steps: 1, tracked: ['P'] } // 5,000,002 cells

const aborted = () => {
  const ac = new AbortController()
  ac.abort()
  return ac.signal
}
const error = async (p: Promise<unknown>): Promise<Error> => {
  try {
    await p
  } catch (e) {
    return e as Error
  }
  throw new Error('expected a refusal')
}

let constructed = 0
beforeEach(() => {
  constructed = 0
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        constructed++
      }
    },
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  expect(constructed, 'no case constructs a Worker').toBe(0)
})

describe('runMonteCarloParallel — its own checks (a stub Worker)', () => {
  it('checks runs and steps before an abort, where the cooperative path aborts first', async () => {
    for (const [config, text] of [
      [{ baseSeed: 1, runs: 0, steps: 3, tracked: [] }, 'runs must be an integer ≥ 1 (got 0)'],
      [{ baseSeed: 1, runs: 4, steps: 1.5, tracked: [] }, 'steps must be an integer ≥ 1 (got 1.5)'],
    ] as [RunConfig, string][]) {
      const par = await error(runMonteCarloParallel(nodes, edges, config, { workers: 4, signal: aborted() }))
      expect(par.message).toBe(text)
      expect(() => runMonteCarlo(nodes, edges, config, { signal: aborted() })).toThrow(text)
      const coop = await error(runMonteCarloCooperative(nodes, edges, config, { signal: aborted() }))
      expect(coop.name).toBe('AbortError')
    }
  })

  it('refuses an over-limit config with its own projected footprint; the local paths report theirs', async () => {
    const cells = 'runs 2500001 × (steps 1 + 1) × 1 tracked Pool(s) = 5,000,002 cells'
    const par = await error(runMonteCarloParallel(nodes, edges, over, { workers: 4 }))
    expect(par.message).toContain(cells)
    expect(par.message).toContain('(~90 MB projected)') // + 4 workers × 156251 runs × 2 steps of buffers
    expect(() => runMonteCarlo(nodes, edges, over)).toThrow('(~80 MB projected)')
    const coop = await error(runMonteCarloCooperative(nodes, edges, over))
    expect(coop.message).toContain(cells)
    expect(coop.message).toContain('(~80 MB projected)')
    // a small explicit job size makes the parallel buffers negligible
    const small = await error(runMonteCarloParallel(nodes, edges, over, { workers: 3, jobSize: 1000 }))
    expect(small.message).toContain('(~80 MB projected)')
  })

  it('an over-limit config with an aborted signal: the parallel driver refuses it, the cooperative path aborts', async () => {
    const par = await error(runMonteCarloParallel(nodes, edges, over, { workers: 4, signal: aborted() }))
    expect(par.message).toContain('(~90 MB projected)')
    const coop = await error(runMonteCarloCooperative(nodes, edges, over, { signal: aborted() }))
    expect(coop.name).toBe('AbortError')
  })

  it('a valid config with an aborted signal is an AbortError before the worker chunk loads', async () => {
    const e = await error(runMonteCarloParallel(nodes, edges, { baseSeed: 1, runs: 4, steps: 3, tracked: [] }, { workers: 4, signal: aborted() }))
    expect(e.name).toBe('AbortError')
    expect((e as Error & { completedRuns?: number }).completedRuns).toBe(0)
  })
})
