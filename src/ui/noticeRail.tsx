// The notice rail — one strip under the toolbar for the notes that used to lie
// OVER the canvas: the tier-1 canvas hints (top-centre), and until 2026-10 the
// first-run update notice (top-left), which was removed with the in-app release
// notes. Whatever a diagram puts in its top band was covered until
// those were closed (measured on Coffee, share connection-editing-2/23-coffee-
// replace.md §3 / §9). Lumi (2026-10-12): solve it on the product side, in the
// toolbar / panel areas, not by shrinking a diagram or moving its rows.
//
// The rail is `<NoticeRail />` in App.tsx, between the toolbar and the canvas /
// Inspector row; empty, it collapses. On desktop a note PORTALS into it — its
// logic, gating, focus return and live announcements stay where they are, only
// the place changes — and the canvas is one line shorter while a note shows.
// On the phone nothing moves: the hints keep their canvas place.

import { useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Panel } from '@xyflow/react'
import { useIsMobile } from './media'

export const NOTICE_RAIL_ID = 'notice-rail'

// #625 item 5: the rail hands its element over through its own callback ref, kept
// here (it was found by id in a layout effect after each commit). Its cleanup
// clears the element only if it is still the one kept, so a rail mounting again
// (a new element) is never undone by the old one going, and none is kept detached
let railEl: HTMLElement | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
function railRef(el: HTMLElement | null) {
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

/** the rail itself, rendered once by App.tsx; empty, it collapses (CSS `:empty`) */
export function NoticeRail() {
  return <div className="notice-rail" id={NOTICE_RAIL_ID} ref={railRef} />
}

/** the rail element to portal into, or null (the phone, or no rail mounted) */
export function useNoticeRail(): HTMLElement | null {
  const isMobile = useIsMobile()
  const rail = useSyncExternalStore(subscribe, railNow, () => null)
  return isMobile ? null : rail
}

/** a canvas note: in the rail on desktop, a `top-center` React Flow Panel where
 *  there is no rail (the phone). `className` / `role` are the note's own, so
 *  every existing selector and accessibility contract holds in both places. */
export function RailOrPanel({ className, role, children }: { className: string; role?: string; children: ReactNode }) {
  const rail = useNoticeRail()
  if (rail) return createPortal(<div className={`${className} notice-rail__item`} role={role}>{children}</div>, rail)
  return (
    <Panel position="top-center" className={className} role={role}>
      {children}
    </Panel>
  )
}
