import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './editPolicy'
import { useGraphStore } from './graphStore'
import { useUiStore } from './uiStore'

// issue #862 — Undo and Redo are held while a gesture is open (Lumi, 2026-12-11, D1–D3). A gesture takes its
// pre-gesture snapshot when it opens and pushes it when it ends; an undo or redo in between used to leave that
// snapshot holding the edit the undo took away, so after the drop the next Undo brought it back and Redo was
// gone. Now the request does nothing until the gesture ends, then Undo / Redo work as before. Every end that
// records nothing closes the gesture too, and entering another document drops it.

const S = () => useGraphStore.getState()
const label = (id: string) => S().nodes.find((n) => n.id === id)!.data.label
const pos = (id: string) => ({ ...S().nodes.find((n) => n.id === id)!.position })
const history = () => ({ past: S().past.length, future: S().future.length, canUndo: S().canUndo, canRedo: S().canRedo })
const drag = (id: string, x: number, y: number) => S().onNodesChange([{ type: 'position', id, position: { x, y }, dragging: true }])

let id = ''
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T00:00:00Z'))
  useUiStore.getState().setCanvasLocked(false)
  S().newGraph()
  S().addNodeAt('pool', { x: 0, y: 0 })
  id = S().nodes[0].id
  vi.advanceTimersByTime(1000)
  S().updateNodeData(id, { label: 'Renamed' }) // the last edit before the gesture
  vi.advanceTimersByTime(1000)
})
afterEach(() => vi.useRealTimers())

describe('Undo / Redo held while a gesture is open (#862)', () => {
  it('a node drag: Undo mid-drag changes nothing; after the drop one Undo takes back the drag only, the next the rename, and Redo gives both back', () => {
    const before = history()
    const origin = pos(id)
    S().beginNodeDrag()
    expect(S().gestureOpen).toBe(true)
    drag(id, origin.x + 48, origin.y + 32)
    S().undo()
    S().redo()
    expect(label(id), 'the request mid-drag changes nothing').toBe('Renamed')
    expect(history(), 'nor the history').toEqual(before)
    drag(id, origin.x + 128, origin.y + 64)
    S().endNodeDrag()
    expect(S().gestureOpen).toBe(false)
    expect(S().past.length).toBe(before.past + 1)
    S().undo()
    expect(pos(id), 'one Undo: the drag only').toEqual(origin)
    expect(label(id)).toBe('Renamed')
    S().undo()
    expect(label(id), 'the next: the rename').not.toBe('Renamed')
    S().redo()
    expect(label(id)).toBe('Renamed')
    S().redo()
    expect(pos(id)).toEqual({ x: origin.x + 128, y: origin.y + 64 })
    expect(S().canRedo).toBe(false)
  })

  it('a Redo mid-gesture is held too: the redo branch stays whole for after the drop', () => {
    S().undo() // the rename undone: Redo waits
    const before = history()
    expect(before.canRedo).toBe(true)
    const snap = S().captureGestureSnapshot()
    S().redo()
    expect(label(id)).not.toBe('Renamed')
    expect(history()).toEqual(before)
    S().releaseGestureSnapshot(snap)
    S().redo()
    expect(label(id)).toBe('Renamed')
  })

  it('a cancelled gesture (released): nothing recorded, the earlier Redo is kept, and Undo / Redo work at once', () => {
    S().undo()
    const before = history()
    const origin = pos(id)
    const snap = S().captureGestureSnapshot()
    S().applyGesturePositions({ [id]: { x: origin.x + 64, y: origin.y } }, {})
    S().undo()
    expect(history()).toEqual(before)
    S().applyGesturePositions({ [id]: origin }, {}) // the cancel puts the origin back
    S().releaseGestureSnapshot(snap)
    expect(S().gestureOpen).toBe(false)
    expect(history(), 'no entry, the Redo kept').toEqual(before)
    S().redo()
    expect(label(id)).toBe('Renamed')
  })

  it('a released snapshot is never pushed afterwards (a clean-up that commits after the cancel records nothing)', () => {
    const before = history()
    const snap = S().captureGestureSnapshot()
    S().releaseGestureSnapshot(snap)
    S().pushGestureEntry(snap)
    expect(history()).toEqual(before)
    S().releaseGestureSnapshot(snap) // a second release does nothing either
    expect(S().gestureOpen).toBe(false)
  })

  it('a drag that ends where it started records nothing and closes the gesture', () => {
    const before = history()
    const origin = pos(id)
    S().beginNodeDrag()
    drag(id, origin.x + 32, origin.y)
    drag(id, origin.x, origin.y)
    S().endNodeDrag()
    expect(S().gestureOpen).toBe(false)
    expect(history()).toEqual(before)
    S().undo()
    expect(label(id)).not.toBe('Renamed')
  })

  it('a node drag cancelled (focus loss, canvas gone): the nodes go back, nothing is recorded, the Redo is kept, Undo is free', () => {
    S().undo() // the rename undone: Redo waits
    const before = history()
    const origin = pos(id)
    S().beginNodeDrag()
    drag(id, origin.x + 96, origin.y + 48)
    S().cancelNodeDrag()
    expect(S().gestureOpen).toBe(false)
    expect(pos(id)).toEqual(origin)
    expect(history()).toEqual(before)
    S().endNodeDrag() // a stop arriving after the cancel records nothing
    S().cancelNodeDrag()
    expect(history()).toEqual(before)
    S().redo()
    expect(label(id)).toBe('Renamed')
  })

  it('two gestures open (a drag and a keyboard move): held until the last one ends', () => {
    const a = S().captureGestureSnapshot()
    const b = S().captureGestureSnapshot()
    S().releaseGestureSnapshot(a)
    expect(S().gestureOpen).toBe(true)
    S().undo()
    expect(label(id)).toBe('Renamed')
    S().releaseGestureSnapshot(b)
    S().undo()
    expect(label(id)).not.toBe('Renamed')
  })

  it('entering another document drops an open gesture: Undo is free again, and its snapshot is never pushed into the new history', () => {
    const snap = S().captureGestureSnapshot()
    S().beginNodeDrag()
    expect(S().gestureOpen).toBe(true)
    S().newGraph()
    expect(S().gestureOpen).toBe(false)
    S().pushGestureEntry(snap)
    S().endNodeDrag()
    expect(S().past.length).toBe(0)
    S().addNodeAt('pool', { x: 0, y: 0 })
    expect(S().canUndo).toBe(true)
    S().undo()
    expect(S().nodes.length).toBe(0)
  })

  it('under the edit lock a push records nothing but still closes the gesture', () => {
    const snap = S().captureGestureSnapshot()
    useUiStore.getState().setCanvasLocked(true)
    S().pushGestureEntry(snap)
    expect(S().gestureOpen).toBe(false)
    useUiStore.getState().setCanvasLocked(false)
    S().undo()
    expect(label(id)).not.toBe('Renamed')
  })
})
