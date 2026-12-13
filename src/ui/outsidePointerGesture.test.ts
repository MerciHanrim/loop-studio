import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watchOutsidePointerGesture } from './outsidePointerGesture'
import { PAN_SLOP } from './panSlop'

// #884 — the outside touch / pen gesture that closes a menu. The unit tests run without a DOM: the document
// is a plain EventTarget and a pointer event a plain Event carrying the fields the module reads. The browser
// behaviour (emulated touch) is covered by e2e/touch-pan-dismiss.spec.ts.

type P = { type: string; id?: number; kind?: string; x?: number; y?: number; inside?: boolean }
const INSIDE = Symbol('inside')
const ptr = ({ type, id = 1, kind = 'touch', x = 100, y = 100, inside = false }: P) =>
  Object.assign(new Event(type, { cancelable: true }), { pointerType: kind, pointerId: id, clientX: x, clientY: y, [INSIDE]: inside })

let doc: EventTarget
let dismiss: ReturnType<typeof vi.fn<() => void>>
let stop: () => void
const isInside = (e: Event) => (e as unknown as Record<symbol, boolean>)[INSIDE] === true
const fire = (p: P) => {
  const e = ptr(p)
  doc.dispatchEvent(e)
  return e
}
beforeEach(() => {
  doc = new EventTarget()
  dismiss = vi.fn<() => void>()
  stop = watchOutsidePointerGesture(doc, isInside, dismiss)
})

describe('a touch or pen press outside', () => {
  it('dismisses once the same pointer moves past PAN_SLOP', () => {
    fire({ type: 'pointerdown' })
    fire({ type: 'pointermove', x: 100 + PAN_SLOP - 1 })
    expect(dismiss, 'under the slop: not yet').not.toHaveBeenCalled()
    fire({ type: 'pointermove', x: 100 + PAN_SLOP })
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('dismisses only once in one gesture: later moves, the cancel and the lift add nothing', () => {
    fire({ type: 'pointerdown' })
    fire({ type: 'pointermove', x: 140 })
    fire({ type: 'pointermove', x: 180 })
    fire({ type: 'pointercancel' })
    fire({ type: 'pointerup' })
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('a tap (lift under the slop) does not dismiss here: the mousedown path decides', () => {
    fire({ type: 'pointerdown' })
    fire({ type: 'pointermove', x: 103, y: 102 })
    fire({ type: 'pointerup' })
    expect(dismiss).not.toHaveBeenCalled()
    fire({ type: 'pointermove', x: 300 })
    expect(dismiss, 'the lift dropped the tracked pointer').not.toHaveBeenCalled()
  })

  it('a pointercancel (the browser took the gesture) dismisses', () => {
    fire({ type: 'pointerdown' })
    fire({ type: 'pointercancel' })
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('works for a pen as for a finger', () => {
    fire({ type: 'pointerdown', kind: 'pen' })
    fire({ type: 'pointermove', kind: 'pen', x: 130 })
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('never prevents the default of any event it sees', () => {
    const evs = [fire({ type: 'pointerdown' }), fire({ type: 'pointermove', x: 130 }), fire({ type: 'pointerup' }), fire({ type: 'pointercancel' })]
    expect(evs.map((e) => e.defaultPrevented)).toEqual([false, false, false, false])
  })
})

describe('only the tracked pointerId', () => {
  it("another finger's moves, lift and cancel neither dismiss nor drop the tracked one", () => {
    fire({ type: 'pointerdown', id: 1 })
    fire({ type: 'pointerdown', id: 2, x: 300 })
    fire({ type: 'pointermove', id: 2, x: 400 })
    fire({ type: 'pointercancel', id: 2 })
    fire({ type: 'pointerup', id: 2 })
    expect(dismiss).not.toHaveBeenCalled()
    fire({ type: 'pointermove', id: 1, x: 130 })
    expect(dismiss, 'the first finger is still followed').toHaveBeenCalledTimes(1)
  })

  it('a second finger does not re-arm while the first is held (its move counts from nowhere)', () => {
    fire({ type: 'pointerdown', id: 1, x: 100 })
    fire({ type: 'pointerdown', id: 2, x: 500 })
    fire({ type: 'pointermove', id: 1, x: 103 })
    fire({ type: 'pointerup', id: 1 })
    fire({ type: 'pointermove', id: 2, x: 600 })
    expect(dismiss).not.toHaveBeenCalled()
  })
})

describe('what does not arm', () => {
  it('a mouse press (the mouse keeps its mousedown path)', () => {
    fire({ type: 'pointerdown', kind: 'mouse' })
    fire({ type: 'pointermove', kind: 'mouse', x: 200 })
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('a press inside the surface: scrolling a long menu keeps it open', () => {
    fire({ type: 'pointerdown', inside: true })
    fire({ type: 'pointermove', x: 200 })
    fire({ type: 'pointercancel' })
    expect(dismiss).not.toHaveBeenCalled()
  })
})

describe('cleanup', () => {
  it('removes every listener and drops the tracked pointer (the menu closed or unmounted)', () => {
    fire({ type: 'pointerdown' })
    stop()
    fire({ type: 'pointermove', x: 200 })
    fire({ type: 'pointercancel' })
    fire({ type: 'pointerdown', id: 3 })
    fire({ type: 'pointermove', id: 3, x: 300 })
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('a pointer armed before a stop is not followed by a new watch', () => {
    fire({ type: 'pointerdown' })
    stop()
    const again = vi.fn()
    stop = watchOutsidePointerGesture(doc, isInside, again)
    fire({ type: 'pointermove', x: 200 })
    expect(again).not.toHaveBeenCalled()
  })

  it('the removal uses the capture flag it added with (a listener removed with the wrong flag would stay)', () => {
    const t = new EventTarget()
    const add = vi.spyOn(t, 'addEventListener')
    const remove = vi.spyOn(t, 'removeEventListener')
    watchOutsidePointerGesture(t, () => false, () => {})()
    const sig = (c: unknown[]) => `${c[0] as string}:${JSON.stringify(c[2])}`
    expect(remove.mock.calls.map(sig).sort()).toEqual(add.mock.calls.map(sig).sort())
    expect(add.mock.calls.map((c) => c[0]).sort()).toEqual(['pointercancel', 'pointerdown', 'pointermove', 'pointerup'])
  })
})
