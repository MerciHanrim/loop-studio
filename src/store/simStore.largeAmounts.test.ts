import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoopEdge, LoopNode } from '../model/types'

// #869 (D2, D3) — a step the engine refuses whole (an amount past the largest double) stops
// Play and consumes no step; an error the engine throws (one no refusal covers) stops the run
// too: Play pauses, nothing is committed, the step and the values stay, and `stepError` holds
// the text the run bars word. Before, the throw escaped the animation loop and Play stayed
// `running` at the same step with nothing on screen.

const boom = { on: false }
vi.mock('../engine', async (orig) => {
  const real = (await orig()) as Record<string, unknown> & { step: (...a: unknown[]) => unknown }
  return {
    ...real,
    step: (...a: unknown[]) => {
      if (boom.on) throw new Error('engine fault for the test')
      return real.step(...a)
    },
  }
})

await import('./editPolicy')
const { useGraphStore } = await import('./graphStore')
const { useSimStore } = await import('./simStore')
const { useUiStore } = await import('./uiStore')

const S = () => useSimStore.getState()
const G = () => useGraphStore.getState()
const P0 = { x: 0, y: 0 }
const nodes: LoopNode[] = [
  { id: 'S', type: 'source', position: P0, data: { kind: 'source', label: 'Mint', activation: 'automatic', mode: 'pushAny' } as LoopNode['data'] },
  { id: 'P', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Vault', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
]
// 1e308 a step: step 1 runs, step 2 would pass the largest double
const edges: LoopEdge[] = [{ id: 'e', type: 'loop', source: 'S', target: 'P', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: `1${'0'.repeat(308)}` } }]

beforeEach(() => {
  boom.on = false
  useUiStore.getState().setCanvasLocked(false)
  G().loadJSON(JSON.stringify({ schema: 'loop-studio/graph/7', nodes, edges }))
  S().reset()
})

describe('a refused step stops Play and consumes no step (#869 D2)', () => {
  it('step 1 runs; at step 2 Play pauses, the step and the values stay, and the notice names the Pool', () => {
    useSimStore.setState({ status: 'running' })
    expect(S().advance()).toBe('committed')
    expect(S().status).toBe('running')
    expect(S().stepIndex).toBe(1)
    expect(S().values?.P).toBe(1e308)
    const points = S().series.length

    expect(S().advance()).toBe('committed')
    expect(S().status).toBe('paused')
    expect(S().stepIndex).toBe(1)
    expect(S().values?.P).toBe(1e308)
    expect(S().series.length).toBe(points) // no new point for a step that did not run
    expect(S().notices).toEqual([{ kind: 'rangeExceeded', poolId: 'P', label: 'Vault', line: null }])
    expect(S().steadyState).toBe(false)
    expect(S().stepError).toBeNull()
  })

  it('a manual Step at the refusal stays at the same step', () => {
    S().stepOnce()
    expect(S().stepIndex).toBe(1)
    S().stepOnce()
    expect(S().stepIndex).toBe(1)
    expect(S().status).toBe('paused')
    expect(S().notices.map((x) => x.kind)).toEqual(['rangeExceeded'])
  })
})

describe('an engine error stops the run instead of leaving Play running (#869 D3)', () => {
  it('Play: the advance fails, Play pauses, the step and the values stay, stepError says why', () => {
    useSimStore.setState({ status: 'running' })
    expect(S().advance()).toBe('committed')
    const values = S().values
    boom.on = true
    expect(S().advance()).toBe('failed')
    expect(S().status).toBe('paused')
    expect(S().stepIndex).toBe(1)
    expect(S().values).toBe(values)
    expect(S().stepError).toBe('engine fault for the test')
    expect(S().activeTransitionId).toBeNull()
    expect(S().transition).toBeNull()
  })

  it('Step: nothing is committed and no transition is left armed', () => {
    boom.on = true
    S().stepOnce()
    expect(S().stepIndex).toBe(0)
    expect(S().stepError).toBe('engine fault for the test')
    expect(S().activeTransitionId).toBeNull()
    expect(S().transition).toBeNull()
  })

  it('the next good step clears the error, and Reset clears it too', () => {
    boom.on = true
    S().stepOnce()
    boom.on = false
    S().stepOnce()
    expect(S().stepIndex).toBe(1)
    expect(S().stepError).toBeNull()

    boom.on = true
    S().stepOnce()
    expect(S().stepError).not.toBeNull()
    S().reset()
    expect(S().stepError).toBeNull()
  })
})
