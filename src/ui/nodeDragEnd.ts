// issue #862 — the end of the canvas's node / selection POINTER drag, once per gesture.
//
// React Flow ends a drag when the page sees the button come up (d3-drag listens for `mouseup` on the window) and
// then calls its drag stop. Two ways leave that stop out, and with it the drag's undo transaction open and Undo /
// Redo held (`graphStore.gestureOpen`):
//   - the dragged node is deleted mid-drag: React Flow sees the release but sends no stop (measured, #862 D1);
//   - the window loses focus or the page is hidden while the button is down, and the release happens elsewhere:
//     the page never sees it, and React Flow keeps moving the node with the pointer, no button held, until the
//     next click (measured on head 01f4a3ee, `scratch/i862/drag-end-paths-run-1.txt`).
// So: a release the page sees ends the drag after React Flow's own handling (its stop, when it comes, has run);
// a focus loss or a hidden page CANCELS it, as a frame move does (#410: the app never learned where the pointer
// was let go): React Flow's own drag is ended first (`abortPointer`), then the drag ends as a cancel; and so does
// `dispose` (the canvas going away). Every end removes the listeners and the pending timer.

export type NodeDragEndTargets = {
  win: EventTarget
  doc: EventTarget & { readonly visibilityState: string }
  defer: (fn: () => void) => () => void
}

export type NodeDragEnd = {
  /** a drag starts (the node and selection starts of one gesture both call it: the first one counts) */
  arm: () => void
  /** React Flow's drag stop: the drag ends as it is */
  stop: () => void
  /** the canvas goes away mid-drag: the drag ends as a cancel */
  dispose: () => void
  readonly open: boolean
}

/**
 * `end(cancel)` runs once per armed drag: `cancel` false = record what is there, true = put it back.
 * `abortPointer` ends React Flow's own pointer drag (its stop may call `stop`, which then ends as a cancel).
 */
export function createNodeDragEnd(
  t: NodeDragEndTargets,
  end: (cancel: boolean) => void,
  abortPointer: () => void,
): NodeDragEnd {
  let open = false
  let cancel = false
  let clearTimer: (() => void) | null = null

  // `{ capture: true }`, not `true`: Node's EventTarget (the unit tests) reads only `options.capture` on removal
  const CAPTURE = { capture: true }
  const unlisten = () => {
    t.win.removeEventListener('pointerup', onRelease, CAPTURE)
    t.win.removeEventListener('pointercancel', onRelease, CAPTURE)
    t.win.removeEventListener('blur', onLoss)
    t.doc.removeEventListener('visibilitychange', onLoss)
  }
  const finish = () => {
    if (!open) return
    open = false
    unlisten()
    clearTimer?.()
    clearTimer = null
    const c = cancel
    cancel = false
    end(c)
  }
  function onRelease() {
    if (!clearTimer) clearTimer = t.defer(finish)
  }
  function onLoss(e: Event) {
    if (e.type === 'visibilitychange' && t.doc.visibilityState !== 'hidden') return
    if (!open) return
    cancel = true
    abortPointer()
    finish()
  }

  return {
    arm: () => {
      if (open) return
      open = true
      cancel = false
      t.win.addEventListener('pointerup', onRelease, CAPTURE)
      t.win.addEventListener('pointercancel', onRelease, CAPTURE)
      t.win.addEventListener('blur', onLoss)
      t.doc.addEventListener('visibilitychange', onLoss)
    },
    stop: finish,
    dispose: () => {
      if (!open) return
      cancel = true
      finish()
    },
    get open() {
      return open
    },
  }
}
