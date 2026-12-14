import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './editPolicy'
import { useGraphStore } from './graphStore'
import { useUiStore } from './uiStore'

// #950 (reviewer's decision, 2026-12-15, D4) — `updateNodeData` drops a `label` that is not a string and applies
// the rest of the patch. A patch with only such a label records nothing and resets nothing (the autosave record is
// checked in a real browser, e2e/node-label-text.spec.ts). The reader refuses such a label in a file or a saved
// record (`nodeLabelRefusal.test.ts`), so the app's own code never writes one either. No UI path sends one today
// (the name field always passes text).

const S = () => useGraphStore.getState()
const data = (id: string) => S().nodes.find((n) => n.id === id)!.data as Record<string, unknown>

let id = ''
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-15T00:00:00Z'))
  useUiStore.getState().setCanvasLocked(false)
  S().newGraph()
  S().addNodeAt('pool', { x: 0, y: 0 })
  id = S().nodes[0].id
  S().updateNodeData(id, { label: 'Tank' })
  vi.advanceTimersByTime(2000) // the autosave's 400 ms, and past the history's tag window
})
afterEach(() => vi.useRealTimers())

describe('updateNodeData and a label that is not text (#950)', () => {
  it.each([
    ['an object', {}],
    ['a number', 42],
    ['an array', ['a']],
    ['true', true],
    ['null', null],
  ])('%s alone: the label stays, no history entry, no run reset', (_, value) => {
    const past = S().past.length
    const rev = S().simulationRev
    const nodes = S().nodes
    S().updateNodeData(id, { label: value } as never)
    vi.advanceTimersByTime(2000)
    expect(data(id).label).toBe('Tank')
    expect(S().past.length).toBe(past)
    expect(S().simulationRev).toBe(rev)
    expect(S().nodes, 'the node list is not even replaced').toBe(nodes)
  })

  it('with a valid change beside it: the label stays, the other change applies as one entry that Undo takes back', () => {
    const past = S().past.length
    S().updateNodeData(id, { label: {}, initial: 7 } as never)
    expect(data(id).label).toBe('Tank')
    expect(data(id).initial).toBe(7)
    expect(S().past.length).toBe(past + 1)
    S().undo()
    expect(data(id).initial).toBe(0)
    expect(data(id).label).toBe('Tank')
  })

  it('the control: a text label, the empty one included, is stored as before', () => {
    S().updateNodeData(id, { label: 'Store' })
    expect(data(id).label).toBe('Store')
    vi.advanceTimersByTime(2000)
    S().updateNodeData(id, { label: '' })
    expect(data(id).label).toBe('')
  })
})
