import { useSyncExternalStore } from 'react'

// #625 item 5 — the strips area's status line (TimelineChart renders it with the area, before any strip),
// kept for the shown strip to write its pinned reading into through a portal; the same pattern as
// ui/noticeRailStore.ts. Its cleanup clears the element only if it is still the one kept.
let statusEl: HTMLElement | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
export function stripStatusRef(el: HTMLElement | null) {
  if (!el) return
  statusEl = el
  notify()
  return () => {
    if (statusEl !== el) return
    statusEl = null
    notify()
  }
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const now = () => statusEl
/** the strips area's status line, or null while there is none (not tabbed) */
export function useStripStatusEl(): HTMLElement | null {
  return useSyncExternalStore(subscribe, now, () => null)
}
