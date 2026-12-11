import { describe, expect, it } from 'vitest'
import { createNodeDragEnd } from './nodeDragEnd'

// issue #862 — the node drag's end, once per gesture: React Flow's stop or a seen release records; a focus loss,
// a hidden page or the canvas going away cancel; every end removes the listeners and the pending timer, so no
// path leaves the drag (and Undo / Redo with it) open.

function rig() {
  const win = new EventTarget()
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const pending: { fn: () => void; live: boolean }[] = []
  const ends: boolean[] = []
  let aborts = 0
  let stopFromAbort: (() => void) | null = null
  const d = createNodeDragEnd(
    {
      win,
      doc,
      defer: (fn) => {
        const p = { fn, live: true }
        pending.push(p)
        return () => void (p.live = false)
      },
    },
    (cancel) => ends.push(cancel),
    () => {
      aborts++
      stopFromAbort?.() // React Flow's stop, sent by the ended pointer drag
    },
  )
  const flush = () => pending.splice(0).forEach((p) => p.live && p.fn())
  const fire = (t: EventTarget, type: string) => t.dispatchEvent(new Event(type))
  return { win, doc, d, ends, flush, fire, pending, aborts: () => aborts, setStopFromAbort: (f: () => void) => (stopFromAbort = f) }
}

describe('the node drag end (#862)', () => {
  it("React Flow's stop ends the drag as it is, once; the release seen afterwards adds nothing", () => {
    const r = rig()
    r.d.arm()
    r.d.arm() // the selection start of the same gesture
    r.fire(r.win, 'pointerup')
    r.d.stop()
    r.d.stop()
    r.flush()
    expect(r.ends).toEqual([false])
    expect(r.d.open).toBe(false)
  })

  it('a release seen with no stop from React Flow (the node deleted mid-drag) ends it once the deferred check runs', () => {
    const r = rig()
    r.d.arm()
    r.fire(r.win, 'pointerup')
    expect(r.ends).toEqual([])
    r.flush()
    expect(r.ends).toEqual([false])
  })

  it("a focus loss cancels: React Flow's drag is ended first, its stop counts as the cancel, and nothing more ends", () => {
    const r = rig()
    r.setStopFromAbort(() => r.d.stop())
    r.d.arm()
    r.fire(r.win, 'blur')
    expect(r.aborts()).toBe(1)
    expect(r.ends).toEqual([true])
    r.fire(r.win, 'pointerup')
    r.flush()
    r.fire(r.win, 'blur')
    expect(r.ends).toEqual([true])
    expect(r.aborts()).toBe(1)
  })

  it('a focus loss with no stop from React Flow still cancels', () => {
    const r = rig()
    r.d.arm()
    r.fire(r.win, 'blur')
    expect(r.ends).toEqual([true])
  })

  it('the page hidden cancels; the page shown does not', () => {
    const r = rig()
    r.d.arm()
    r.fire(r.doc, 'visibilitychange')
    expect(r.ends).toEqual([])
    r.doc.visibilityState = 'hidden'
    r.fire(r.doc, 'visibilitychange')
    expect(r.ends).toEqual([true])
  })

  it('the canvas going away mid-drag cancels, and the pending check is dropped', () => {
    const r = rig()
    r.d.arm()
    r.fire(r.win, 'pointerup') // a release whose deferred check has not run yet
    r.d.dispose()
    expect(r.ends).toEqual([true])
    r.flush()
    expect(r.ends).toEqual([true])
    r.d.dispose()
    expect(r.ends).toEqual([true])
  })

  it('after any end no listener is left: events and a dispose do nothing until the next drag, which ends on its own', () => {
    const r = rig()
    r.d.arm()
    r.d.stop()
    r.doc.visibilityState = 'hidden'
    for (const t of ['pointerup', 'pointercancel', 'blur']) r.fire(r.win, t)
    r.fire(r.doc, 'visibilitychange')
    r.flush()
    r.d.dispose()
    expect(r.ends).toEqual([false])
    expect(r.aborts()).toBe(0)
    r.d.arm()
    r.fire(r.win, 'pointercancel')
    r.flush()
    expect(r.ends).toEqual([false, false])
  })

  it('without a drag nothing ends', () => {
    const r = rig()
    r.fire(r.win, 'pointerup')
    r.fire(r.win, 'blur')
    r.d.stop()
    r.d.dispose()
    r.flush()
    expect(r.ends).toEqual([])
    expect(r.pending.length).toBe(0)
  })
})
