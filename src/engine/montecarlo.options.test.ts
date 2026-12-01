import { describe, expect, it } from 'vitest'
import type { LoopEdge, LoopNode } from '../model/types'
import { runMonteCarlo, runMonteCarloCooperative, runMonteCarloParallel, type RunConfig } from './index'

// #641 — the Monte Carlo run options no production caller sets (`batchSize`, `progressEvery`,
// `frameBudgetMs`, `workers`, `jobSize`; the store passes only `signal` and `onProgress`) are the tests'
// seams, and are read unchecked. A bad value must be refused at entry, as `runs` and `steps` are, never
// loop or fill a wrong result.
//
// A `signal` whose `aborted` turns true after a number of reads stops a loop that would otherwise not end:
// the synchronous loop reads it once per batch, so a run that throws `AbortError` with 0 runs done after
// that many reads is a loop that never advanced.

const XY = { x: 0, y: 0 }
const nodes: LoopNode[] = [
  { id: 'S', type: 'source', position: XY, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
  { id: 'V', type: 'pool', position: XY, data: { kind: 'pool', label: 'V', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
]
const edges: LoopEdge[] = [{ id: 'e1', source: 'S', target: 'V', type: 'loop', data: { kind: 'resource', flow: '1D6' } }]
const cfg: RunConfig = { baseSeed: 1, runs: 10, steps: 5, tracked: [] }

/** a signal that reads `false` the first `n` times, then `true` */
const tripAfter = (n: number): AbortSignal => {
  let reads = 0
  return { get aborted() { return ++reads > n } } as unknown as AbortSignal
}

describe('Monte Carlo options are checked at entry', () => {
  for (const batchSize of [0, -1]) {
    it(`runMonteCarlo refuses batchSize ${batchSize} (it loops without advancing today)`, () => {
      let err: unknown
      try {
        runMonteCarlo(nodes, edges, cfg, { batchSize, signal: tripAfter(1000) })
      } catch (e) {
        err = e
      }
      // today: AbortError after 1000 batches with completedRuns 0 — the loop never moved
      expect(err).toBeInstanceOf(Error)
      expect((err as Error).name, 'refused at entry, not stopped by the signal').not.toBe('AbortError')
      expect((err as Error).message).toMatch(/batchSize must be an integer ≥ 1/)
    })
  }

  for (const batchSize of [Number.NaN, 1.5]) {
    it(`runMonteCarlo refuses batchSize ${batchSize} (it returns a wrong result today)`, () => {
      expect(() => runMonteCarlo(nodes, edges, cfg, { batchSize })).toThrow(/batchSize must be an integer ≥ 1/)
    })
  }

  for (const [name, opts] of [
    ['progressEvery 0', { progressEvery: 0 }],
    ['progressEvery NaN', { progressEvery: Number.NaN }],
    ['frameBudgetMs -1', { frameBudgetMs: -1 }],
    ['frameBudgetMs NaN', { frameBudgetMs: Number.NaN }],
    ['batchSize 0', { batchSize: 0 }],
  ] as const) {
    it(`runMonteCarloCooperative refuses ${name}`, async () => {
      await expect(runMonteCarloCooperative(nodes, edges, cfg, opts)).rejects.toThrow(/must be/)
    })
  }

  for (const [name, opts] of [
    ['workers 0', { workers: 0 }],
    ['workers NaN', { workers: Number.NaN }],
    ['jobSize 0', { jobSize: 0 }],
    ['jobSize NaN', { jobSize: Number.NaN }],
  ] as const) {
    it(`runMonteCarloParallel refuses ${name}`, async () => {
      await expect(runMonteCarloParallel(nodes, edges, cfg, opts)).rejects.toThrow(/must be/)
    })
  }

  it('the defaults and good values still run, with the same result', () => {
    const base = runMonteCarlo(nodes, edges, cfg)
    for (const batchSize of [1, 3, 64]) expect(runMonteCarlo(nodes, edges, cfg, { batchSize, progressEvery: 1 })).toEqual(base)
  })
})
