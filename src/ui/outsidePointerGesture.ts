import { PAN_SLOP } from './panSlop'

/**
 * #884 (Lumi, 2026-12-13) — a touch or pen pan outside an open menu closes it.
 *
 * Menus and popovers close on a `mousedown` outside (`toolbar/useOutsideDismiss.ts`), and a TAP reaches them
 * that way: the browser follows a tap with compatibility mouse events, and that `mousedown` carries the
 * browser's own press count (`detail`), which keeps the second press of a double tap from closing what the
 * first opened. A touch PAN never produces a `mousedown` (MEASURED with emulated touch on main `1cfe7a3d`:
 * `pointerdown` → `pointermove` … 94 px → `pointerup`), so the menu stayed open while the canvas moved.
 *
 * So, for a pointer that is not a mouse: a press outside the surface arms; that same pointer (its
 * `pointerId`) then moving past `PAN_SLOP`, or being cancelled by the browser (`pointercancel`: it took the
 * gesture to scroll), dismisses — once. Its `pointerup` without such a move is a tap, left to the
 * `mousedown` path and its double-tap rule. Only the first armed pointer is followed: another finger never
 * re-arms, moves or closes anything. A press inside the surface (scrolling a long menu) arms nothing.
 * Nothing here prevents an event's default or captures a pointer: it only listens.
 *
 * `target` is the document in the app (an EventTarget, so the unit tests run without a DOM). Returns the
 * cleanup, which removes the listeners and drops the tracked pointer.
 */
export type OutsideGesturePointer = Event & { pointerType: string; pointerId: number; clientX: number; clientY: number }

export function watchOutsidePointerGesture(target: EventTarget, isInside: (e: Event) => boolean, onDismiss: () => void): () => void {
  let tracked: { id: number; x: number; y: number } | null = null
  const opts = { capture: true } as const

  const onDown = (ev: Event) => {
    const e = ev as OutsideGesturePointer
    if (e.pointerType === 'mouse') return // the mouse keeps its `mousedown` path
    if (tracked) return // one gesture at a time: another finger is not followed
    if (isInside(e)) return
    tracked = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }
  const onMove = (ev: Event) => {
    const e = ev as OutsideGesturePointer
    if (!tracked || e.pointerId !== tracked.id) return
    if (Math.hypot(e.clientX - tracked.x, e.clientY - tracked.y) < PAN_SLOP) return
    tracked = null // dismiss once per gesture
    onDismiss()
  }
  const onUp = (ev: Event) => {
    const e = ev as OutsideGesturePointer
    if (tracked && e.pointerId === tracked.id) tracked = null // a tap: the `mousedown` that follows decides
  }
  const onCancel = (ev: Event) => {
    const e = ev as OutsideGesturePointer
    if (!tracked || e.pointerId !== tracked.id) return
    tracked = null
    onDismiss()
  }

  target.addEventListener('pointerdown', onDown, opts)
  target.addEventListener('pointermove', onMove, opts)
  target.addEventListener('pointerup', onUp, opts)
  target.addEventListener('pointercancel', onCancel, opts)
  return () => {
    tracked = null
    target.removeEventListener('pointerdown', onDown, opts)
    target.removeEventListener('pointermove', onMove, opts)
    target.removeEventListener('pointerup', onUp, opts)
    target.removeEventListener('pointercancel', onCancel, opts)
  }
}
