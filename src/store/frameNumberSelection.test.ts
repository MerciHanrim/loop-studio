import { beforeEach, describe, expect, it } from 'vitest'
import { useGraphStore } from './graphStore'
import { useFrameStore } from './frameStore'

// #877 (review finding ST2; reviewer's decision, 2026-12-13).
// - An unnamed manual frame shows `Group N` where N is its place among the manual frames, always:
//   a delete renumbers the frames after it at once, and an undo, a redo or a reload (which already
//   numbered by position) shows the same numbers.
// - An undo / redo is not a document load: the selected frame stays selected when a frame with its
//   id is in the restored set, and is let go when it is not.
// - A document load (a file, a Template, New) still lets the selection go (§SF6).
// Before #877: [1, 3] after deleting the middle frame, [1, 2] after the next undo, and the undo let
// go of the selected frame even though it was still there.

const G = () => useGraphStore.getState()
const Fr = () => useFrameStore.getState()
const R = { x: 0, y: 0, w: 50, h: 50 }
const shown = () => Fr().frames.map((f) => [f.id, f.n, f.label])

describe('#877 — the frame number is the position; undo / redo keeps a surviving selection', () => {
  let f1 = ''
  let f2 = ''
  let f3 = ''
  beforeEach(() => {
    G().newGraph()
    useFrameStore.setState({ frames: [], toolArmed: false, selectedId: null, nextN: 1 })
    useGraphStore.setState({ past: [], future: [] })
    f1 = Fr().addFrame(R)
    f2 = Fr().addFrame(R)
    f3 = Fr().addFrame(R)
  })

  it('deleting the middle frame renumbers the last one at once; undo, redo and a document reload show the same numbers', () => {
    expect(shown()).toEqual([
      [f1, 1, ''],
      [f2, 2, ''],
      [f3, 3, ''],
    ])
    Fr().removeFrame(f2)
    const after = [
      [f1, 1, ''],
      [f3, 2, ''],
    ]
    expect(shown()).toEqual(after)
    expect(Fr().nextN).toBe(3)
    // an unrelated later entry, then its undo / redo: the numbers do not move
    Fr().setFrameColor(f1, 'gold')
    G().undo()
    expect(shown()).toEqual(after)
    G().redo()
    expect(shown()).toEqual(after)
    G().undo() // the colour
    // undo of the delete: the middle frame is back in its place, numbered by position
    G().undo()
    expect(shown()).toEqual([
      [f1, 1, ''],
      [f2, 2, ''],
      [f3, 3, ''],
    ])
    G().redo()
    expect(shown()).toEqual(after)
    // a reload reads the saved frames (no number) back through the document load
    const saved = Fr().snapshot()
    expect(saved.map((s) => s.id)).toEqual([f1, f3])
    expect(saved.every((s) => !('n' in s))).toBe(true)
    G().loadDoc({ nodes: [], edges: [] }, { mode: 'document-boundary', canvasLocked: false, modelVersion: 1, frames: saved })
    expect(shown()).toEqual(after)
  })

  it('a frame given its own name keeps it through the delete, undo and redo; only the unnamed ones show a number', () => {
    Fr().renameFrame(f3, 'Shop')
    Fr().removeFrame(f2)
    expect(shown()).toEqual([
      [f1, 1, ''],
      [f3, 2, 'Shop'],
    ])
    G().undo()
    expect(shown()).toEqual([
      [f1, 1, ''],
      [f2, 2, ''],
      [f3, 3, 'Shop'],
    ])
    G().redo()
    expect(Fr().frames.find((f) => f.id === f3)?.label).toBe('Shop')
  })

  it('undo / redo keeps the selected frame when it is still there', () => {
    Fr().removeFrame(f2)
    Fr().selectFrame(f3)
    Fr().setFrameColor(f1, 'sage')
    G().undo() // the colour
    expect(Fr().selectedId).toBe(f3)
    G().undo() // the delete: f3 is still there
    expect(Fr().selectedId).toBe(f3)
    G().redo()
    expect(Fr().selectedId).toBe(f3)
    G().redo()
    expect(Fr().selectedId).toBe(f3)
  })

  it('undo lets the selection go when it takes the selected frame away, and redo does not bring the selection back', () => {
    Fr().selectFrame(f3)
    G().undo() // takes back the drawing of f3
    expect(Fr().frames.map((f) => f.id)).toEqual([f1, f2])
    expect(Fr().selectedId).toBe(null)
    G().redo()
    expect(Fr().frames.map((f) => f.id)).toEqual([f1, f2, f3])
    expect(Fr().selectedId).toBe(null)
  })

  it('opening a document lets the selection go, even when that document holds a frame with the same id', () => {
    Fr().selectFrame(f3)
    const saved = Fr().snapshot()
    G().loadDoc({ nodes: [], edges: [] }, { mode: 'document-boundary', canvasLocked: false, modelVersion: 1, frames: saved })
    expect(Fr().frames.map((f) => f.id)).toEqual([f1, f2, f3])
    expect(Fr().selectedId).toBe(null)
  })

  it('a whole-graph load (a Template) lets the selection go, even when it holds a frame with the same id', () => {
    Fr().selectFrame(f2)
    const saved = Fr().snapshot()
    G().loadGraph({ nodes: [], edges: [] }, { canvasLocked: false, frames: saved })
    expect(Fr().frames.map((f) => f.id)).toEqual([f1, f2, f3])
    expect(Fr().selectedId).toBe(null)
  })

  it('the armed Frame tool is still turned off by an undo (not in this change)', () => {
    Fr().armTool()
    G().undo()
    expect(Fr().toolArmed).toBe(false)
  })
})
