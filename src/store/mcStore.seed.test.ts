import { beforeEach, describe, expect, it } from 'vitest'
import { useGraphStore } from './graphStore'
import { MC_DEFAULT_CONFIG, recommendedRunConfigForExport, useMcStore } from './mcStore'

// issue #863 — the Monte Carlo base seed follows the PlayBar Seed's rule (SEMANTICS-B1.md §B1.3; Lumi,
// 2026-12-11, D1): an integer is wrapped once with `>>> 0`, a fraction or a non-finite value is refused and
// the seed kept. Until then 5000000000 was stored and run as typed, and every reader of the exported file
// wrapped it to 705032704. A file's reader is unchanged (D2).

const M = () => useMcStore.getState()

beforeEach(() => {
  M().clear()
  M().setConfig(MC_DEFAULT_CONFIG)
})

describe('setConfig keeps the base seed a uint32 (#863)', () => {
  it.each([
    [5000000000, 705032704],
    [4294967295, 4294967295],
    [4294967296, 0],
    [-5, 4294967291],
    [1e10, 1410065408],
    [0, 0],
    [42, 42],
  ])('%d is stored as %d', (typed, stored) => {
    M().setConfig({ baseSeed: typed })
    expect(M().config.baseSeed).toBe(stored)
  })

  it.each([3.7, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('%d is refused: the seed is kept', (typed) => {
    M().setConfig({ baseSeed: 77 })
    M().setConfig({ baseSeed: typed })
    expect(M().config.baseSeed).toBe(77)
  })

  it('a refused seed does not take the other fields of the same patch with it', () => {
    M().setConfig({ baseSeed: 77 })
    M().setConfig({ baseSeed: 3.5, runs: 40, steps: 6 })
    expect(M().config).toMatchObject({ baseSeed: 77, runs: 40, steps: 6 })
  })

  it('the file written after a typed 5000000000 holds the seed the store holds, and reads back as the same seed', () => {
    M().setConfig({ baseSeed: 5000000000 })
    const rrc = recommendedRunConfigForExport()
    expect(rrc.baseSeed).toBe(705032704)
    M().setConfig({ baseSeed: 1 })
    M().applyRecommended(rrc)
    expect(M().config.baseSeed).toBe(705032704)
  })

  it('the reader keeps its rule for a file that already holds a seed above 2^32 - 1 (D2)', () => {
    useGraphStore.getState().newGraph()
    M().applyRecommended({ baseSeed: 5000000000 })
    expect(M().config.baseSeed).toBe(705032704)
  })
})
