import { useSyncExternalStore } from 'react'

// Issue #808 — the top stack (App.tsx `.top-stack`): the strip in the page under the
// toolbar that holds the notices, and on the phone the update bar and the open-file card.

/** the CSS variable that carries the stack's bottom edge while it shows (index.css: a
 *  phone sheet's scrim keeps its panel below it) */
export const TOP_STACK_BOTTOM_VAR = '--top-stack-bottom'

/**
 * The stack's callback ref: while it holds something (a height above 0) its bottom edge in
 * the window is written to `--top-stack-bottom` on the root element; empty, the variable
 * is removed, so a sheet opens exactly as it did before #808. On the phone a sheet rises
 * from the bottom up to 72 % of the screen, and the stack's surfaces sit above every
 * sheet's scrim (they stay usable with a sheet open, docs/mobile.md MV8a): MEASURED at
 * 390x844, the More sheet's head and first rows were under the notices. Written again
 * when the stack or the bar above it changes size, and on a window resize. Setting a
 * variable is not `setState`, and the padding it drives is on the scrim, not in the
 * page: no observer loop.
 */
export function topStackRef(el: HTMLElement | null) {
  if (!el) return
  const root = document.documentElement
  const write = () => {
    const r = el.getBoundingClientRect()
    if (r.height > 0) root.style.setProperty(TOP_STACK_BOTTOM_VAR, `${Math.ceil(r.bottom)}px`)
    else root.style.removeProperty(TOP_STACK_BOTTOM_VAR)
  }
  write()
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(write) : null
  ro?.observe(el)
  // the bar drawn above it (desktop toolbar or phone top bar; after it in the page's order,
  // App.tsx) can change height without the stack doing so
  const bar = el.parentElement?.querySelector(':scope > .toolbar')
  if (ro && bar) ro.observe(bar)
  window.addEventListener('resize', write)
  return () => {
    ro?.disconnect()
    window.removeEventListener('resize', write)
    root.style.removeProperty(TOP_STACK_BOTTOM_VAR)
  }
}

// The slot at the end of the top stack that the
// phone's open-file card portals into: the card is rendered by the phone's top bar, which
// owns the file input, and shown in the page under the top bar instead of fixed over the
// canvas. Kept like the notice rail's element (noticeRailStore.ts): the slot hands its
// element over through its own callback ref, and its cleanup clears it only if it is
// still the one kept.

let slotEl: HTMLElement | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
export function topStackSlotRef(el: HTMLElement | null) {
  if (!el) return
  slotEl = el
  notify()
  return () => {
    if (slotEl !== el) return
    slotEl = null
    notify()
  }
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const slotNow = () => slotEl

/** the slot element to portal into, or null before it mounts */
export function useTopStackSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, slotNow, () => null)
}
