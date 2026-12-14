import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './editPolicy'
import { useGraphStore } from './graphStore'
import { useUiStore } from './uiStore'

// issue #905 — a removal waits while a gesture is open (Lumi, 2026-12-14, D1–D4), with the gesture state #862
// introduced. Deleting the dragged node mid-drag recorded the mid-drag position and left the drag without an end:
// Ctrl+Z brought the node back at the release point, and it then followed the pointer with no button down. Every
// removal path of the store refuses while a gesture is open (React Flow's `remove` changes, which the canvas key
// sends, and `removeNode` / `removeEdge`, which the Inspector's Delete buttons call): nothing changes and nothing is
// recorded. After the gesture ends (a drop, a cancel, a released snapshot) the same calls delete as before.

const S = () => useGraphStore.getState()
const ids = () => S().nodes.map((n) => n.id)
const edgeIds = () => S().edges.map((e) => e.id)
const history = () => ({ past: S().past.length, future: S().future.length })
const drag = (id: string, x: number, y: number) => S().onNodesChange([{ type: 'position', id, position: { x, y }, dragging: true }])

let a = ''
let b = ''
let edge = ''
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-14T00:00:00Z'))
  useUiStore.getState().setCanvasLocked(false)
  S().newGraph()
  S().addNodeAt('pool', { x: 0, y: 0 })
  S().addNodeAt('pool', { x: 300, y: 0 })
  ;[a, b] = ids()
  S().onConnect({ source: a, target: b, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
  edge = edgeIds()[0]
  vi.advanceTimersByTime(1000)
})
afterEach(() => vi.useRealTimers())

/** every removal path of the store, at once */
function removeAll() {
  S().onNodesChange([{ type: 'remove', id: a }])
  S().onEdgesChange([{ type: 'remove', id: edge }])
  S().removeNode(b)
  S().removeEdge(edge)
}

describe('removals wait while a gesture is open (#905)', () => {
  it('during a node drag: no path removes a node or a connection, nothing is recorded, and the drag still ends as one entry', () => {
    const before = history()
    S().beginNodeDrag()
    expect(S().gestureOpen).toBe(true)
    drag(a, 48, 32)
    const moved = { ...S().nodes.find((n) => n.id === a)!.position } // where the drag put it, after the snap
    expect(moved).not.toEqual({ x: 0, y: 0 })
    removeAll()
    expect(ids()).toEqual([a, b])
    expect(edgeIds()).toEqual([edge])
    expect(history()).toEqual(before)
    S().endNodeDrag()
    expect(S().gestureOpen).toBe(false)
    expect(history()).toEqual({ past: before.past + 1, future: 0 })
    expect(S().nodes.find((n) => n.id === a)!.position).toEqual(moved)
  })

  it('during any other open gesture (a captured snapshot: an arrow-key move, a bend or a frame): the same', () => {
    const before = history()
    const snap = S().captureGestureSnapshot()
    removeAll()
    expect(ids()).toEqual([a, b])
    expect(edgeIds()).toEqual([edge])
    expect(history()).toEqual(before)
    S().releaseGestureSnapshot(snap)
  })

  it('a removal is held, not queued: after the gesture nothing is removed until a new request', () => {
    S().beginNodeDrag()
    removeAll()
    S().endNodeDrag()
    expect(ids()).toEqual([a, b])
    expect(edgeIds()).toEqual([edge])
  })

  it('after the drop, the key-up or a cancel, each path removes again, as one entry that Undo brings back', () => {
    for (const end of ['drop', 'cancel', 'release'] as const) {
      S().newGraph()
      S().addNodeAt('pool', { x: 0, y: 0 })
      S().addNodeAt('pool', { x: 300, y: 0 })
      ;[a, b] = ids()
      S().onConnect({ source: a, target: b, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
      edge = edgeIds()[0]
      vi.advanceTimersByTime(1000)
      if (end === 'release') S().releaseGestureSnapshot(S().captureGestureSnapshot())
      else {
        S().beginNodeDrag()
        drag(a, 48, 32)
        if (end === 'drop') S().endNodeDrag()
        else S().cancelNodeDrag()
      }
      expect(S().gestureOpen, end).toBe(false)
      vi.advanceTimersByTime(1000)
      const before = history()
      S().onNodesChange([{ type: 'remove', id: a }])
      S().onEdgesChange([{ type: 'remove', id: edge }])
      expect(ids(), end).toEqual([b])
      expect(edgeIds(), end).toEqual([])
      expect(history().past, end).toBe(before.past + 1)
      S().undo()
      expect(ids(), end).toEqual([a, b])
      expect(edgeIds(), end).toEqual([edge])
      vi.advanceTimersByTime(1000)
      S().removeNode(b)
      expect(ids(), end).toEqual([a])
      S().undo()
      S().removeEdge(edge)
      expect(edgeIds(), end).toEqual([])
    }
  })

  it('the control: with no gesture open, selection and size changes pass as before and a removal deletes', () => {
    S().onNodesChange([{ type: 'select', id: a, selected: true }])
    expect(S().nodes.find((n) => n.id === a)!.selected).toBe(true)
    S().onNodesChange([{ type: 'remove', id: a }])
    expect(ids()).toEqual([b])
  })

  it('during a gesture, a selection change in the same call still applies; only the removal is held', () => {
    S().beginNodeDrag()
    S().onNodesChange([
      { type: 'select', id: b, selected: true },
      { type: 'remove', id: b },
    ])
    expect(ids()).toEqual([a, b])
    expect(S().nodes.find((n) => n.id === b)!.selected).toBe(true)
    S().endNodeDrag()
  })
})
