import { useSyncExternalStore } from 'react'
import { useIsMobile } from './media'

// The notice rail's element, kept for the notes that portal into it (noticeRail.tsx renders the rail and
// the notes). A module of its own so that noticeRail.tsx exports only components (#712).

// #625 item 5: the rail hands its element over through its own callback ref, kept
// here (it was found by id in a layout effect after each commit). Its cleanup
// clears the element only if it is still the one kept, so a rail mounting again
// (a new element) is never undone by the old one going, and none is kept detached
let railEl: HTMLElement | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
export function railRef(el: HTMLElement | null) {
  if (!el) return
  railEl = el
  notify()
  return () => {
    if (railEl !== el) return
    railEl = null
    notify()
  }
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const railNow = () => railEl

/** the rail element to portal into, or null (the phone, or no rail mounted) */
export function useNoticeRail(): HTMLElement | null {
  const isMobile = useIsMobile()
  const rail = useSyncExternalStore(subscribe, railNow, () => null)
  return isMobile ? null : rail
}
