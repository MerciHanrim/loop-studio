import { useEffect } from 'react'
import { useGraphStore } from '../store/graphStore'
import { useUiStore } from '../store/uiStore'
import { useIsMobile } from '../ui/media'
import { isCanvasFocus, isModalOpen, isTextEntryTarget, isTypingTarget, neighbourStep } from '../ui/keyboardTarget'
import { currentHidden, drawnEdges } from './filterSet'
import { selectAllDrawn, selectAllKeyAction } from './selectAll'

// docs/large-graph-readability.md §LGR4.3 - `]` / `[` step the selection through
// the drawn-edge neighbours of the node the walk started from. The origin + its
// neighbour list (sorted by id) are remembered so repeated presses rotate
// through the set; any selection change from outside this walk resets it.
type EdgeLike = { source: string; target: string }
let walk: { from: string; list: string[]; i: number } | null = null

const neighboursOf = (id: string, edges: readonly EdgeLike[]): string[] =>
  [
    ...new Set(
      edges
        .filter((e) => e.source === id || e.target === id)
        .map((e) => (e.source === id ? e.target : e.source))
        .filter((n) => n !== id),
    ),
  ].sort()

function stepConnected(dir: 1 | -1): void {
  const g = useGraphStore.getState()
  const sel = g.selectedNodeId
  if (!sel) return
  // #854 — the walk steps over what is drawn only: a connection the Filter
  // hides (one to a hidden node included) is no way to a neighbour
  const edges = drawnEdges(g.edges, currentHidden())
  const continuing =
    walk != null &&
    walk.list[walk.i] === sel &&
    walk.list.join(' ') === neighboursOf(walk.from, edges).join(' ')
  if (continuing && walk) {
    walk.i = (walk.i + dir + walk.list.length) % walk.list.length
  } else {
    const list = neighboursOf(sel, edges)
    if (list.length === 0) return
    walk = { from: sel, list, i: dir === 1 ? 0 : list.length - 1 }
  }
  const next = walk.list[walk.i]!
  g.setSelection(next, null)
  // the walk moves the whole selection: React Flow's marks follow it to the
  // neighbour (the Colour section acts on the marked set), the way a click on
  // that node would leave them
  const nodeMarks = g.nodes
    .filter((n) => !!n.selected !== (n.id === next))
    .map((n) => ({ id: n.id, type: 'select' as const, selected: n.id === next }))
  if (nodeMarks.length) g.onNodesChange(nodeMarks)
  const edgeMarks = g.edges.filter((e) => e.selected).map((e) => ({ id: e.id, type: 'select' as const, selected: false }))
  if (edgeMarks.length) g.onEdgesChange(edgeMarks)
}

/**
 * Global keyboard shortcuts. Undo/redo never fire while a text field is
 * focused, so the browser's native field undo is left untouched. On any other
 * control (a select, a checkbox, a radio, a range) they are the app's and the
 * browser's own undo is prevented (#864). The sim store resets itself off
 * graphStore.structureRev, so nothing to do here.
 */
export function Shortcuts() {
  const isMobile = useIsMobile()
  const canvasLocked = useUiStore((s) => s.canvasLocked)
  useEffect(() => {
    // docs/mobile.md §MV3a - no structural keyboard shortcuts (undo/redo) on
    // mobile; editing is desktop-only. Same when the desktop Canvas is
    // edit-locked (uiStore.canvasLocked).
    if (isMobile || canvasLocked) return
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      // #864 — a text field keeps its own undo; a select, a checkbox, a radio or a range does not have one, so
      // the key is the app's there (`isTextEntryTarget`, not the canvas keys' `isTypingTarget`)
      if (!mod || isTextEntryTarget(e.target)) return
      // #393 B — a dialog owns the keyboard (the same guard as the canvas
      // delete key): Ctrl+Z used to undo the document behind About / Monte
      // Carlo / the import wizard
      if (isModalOpen()) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        useGraphStore.getState().undo()
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault()
        useGraphStore.getState().redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isMobile, canvasLocked])

  // #937 (Lumi, 2026-12-15) — Ctrl/Cmd+A by where it lands (`selectAllKeyAction`): a text field keeps the
  // browser's select-all of its own text; the canvas selects every drawn node and connection (the same as Edit ▸
  // Select all), the edit lock included; anywhere else, and on the phone outside a field, the page's select-all is
  // prevented and nothing is selected. Selecting text by hand, and copying it, is not touched.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = selectAllKeyAction(e, { phone: isMobile })
      if (action === null || action === 'field') return
      e.preventDefault()
      if (action === 'model') selectAllDrawn()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isMobile])

  // docs/large-graph-readability.md §LGR4.3 / LGR-D5 - Focus-view keyboard:
  //   - bare `f`     : toggle the Focus view
  //   - `]` / `[`    : select the next / previous node one drawn-edge hop from
  //                    the current selection (neighbours sorted by id, cyclic)
  // Pure view controls, so NOT gated on the edit-lock; they act only while the
  // canvas has the keyboard (#422), and yield to a text field. `f` also yields to any modifier combo
  // (Ctrl/Cmd-F browser find is left alone); `[` / `]` go by the typed character, so a layout that types
  // them with AltGr or Option reaches them too (#882, `neighbourStep`). Not wired on mobile (no hardware
  // keyboard in the view/run layout).
  useEffect(() => {
    if (isMobile) return
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return
      if (isModalOpen()) return // #393 B — `f` / `[` / `]` acted on the canvas behind a dialog
      // #422 — canvas commands: only while the canvas has the keyboard, not with
      // focus in the left panel, the timeline, the status bar or another control
      if (!isCanvasFocus(e.target)) return
      const step = neighbourStep(e)
      if (step !== 0) {
        e.preventDefault()
        stepConnected(step)
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault()
        useUiStore.getState().toggleFocusMode()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isMobile])
  return null
}
