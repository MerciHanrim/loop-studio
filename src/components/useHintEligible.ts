import { useEffect, useState } from 'react'
import { useHintStore, usePointerHeld, type HintId } from '../store/hintStore'

// docs/contextual-inline-help.md §CIH2 — when a situational hint shows. The hint notes themselves are in
// HintNote.tsx; this hook is a module of its own so that file exports only components (#712).

/** `trigger` is the hint's OWN situational condition (an empty canvas, Focus
 *  and Filter both still off) — once shown, it going false means the
 *  situation resolved, and the note is gone for good this mount (§CIH3 #4's
 *  "auto-clear"), even if `trigger` later becomes true again. `ready` is
 *  everything else that only SCHEDULES the display (tier/cooldown/priority,
 *  §CIH2.3a, or — for a Canvas-mounted hint that lives for the whole session
 *  — the tour being idle): it purely shows/hides without ever burning the
 *  one-time opportunity, so a hint due to a large graph doesn't get
 *  permanently silenced just because the tour happened to start while it was
 *  up. Defaults to always-ready, for callers (Monte Carlo, Review) whose
 *  whole host dialog unmounts between opens, so there is nothing to gate.
 *
 *  Shows the first time `trigger && ready`, provided `seen[id]` was NOT
 *  already set at mount — captured once, never re-read live, since the very
 *  `markSeen` call below would otherwise flip the live selector and hide the
 *  note on the same tick it appeared. `seen[id]` is recorded the instant it
 *  first shows (§CIH2.1a), not on ✕. */
export function useHintEligible(
  id: HintId,
  trigger: boolean,
  ready: boolean = true,
): { eligible: boolean; close: () => void } {
  const markSeen = useHintStore((s) => s.markSeen)
  const [alreadySeenAtMount] = useState(() => Boolean(useHintStore.getState().seen[id]))
  const [shown, setShown] = useState(false)
  const [closedThisInstance, setClosedThisInstance] = useState(false)
  // a hint's FIRST appearance waits for the pointer to be released (hintStore
  // `usePointerHeld`): on desktop the note enters the rail and moves the pane's
  // top edge, which must never happen inside a gesture. Only the appearance is
  // held back — a shown note stays while the pointer presses its own close button
  const held = usePointerHeld()

  // #625 item 5: the show and the close are decided during render (they were an
  // effect), from the same inputs; recording it as seen writes the stored key,
  // so that stays an effect, after the commit that shows it
  if (!closedThisInstance) {
    if (shown) {
      if (!trigger) setClosedThisInstance(true)
    } else if (trigger && ready && !alreadySeenAtMount && !held) {
      setShown(true)
    }
  }
  useEffect(() => {
    if (shown) markSeen(id)
  }, [shown, id, markSeen])

  return { eligible: shown && ready && !closedThisInstance, close: () => setClosedThisInstance(true) }
}
