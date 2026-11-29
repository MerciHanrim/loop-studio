import { useEffect, useState, type ReactNode } from 'react'
import { RailOrPanel } from '../ui/noticeRail'
import { useT } from '../i18n'
import type { ContentDir } from '../i18n/contentDirection'
import { useHintStore, usePointerHeld, type HintId } from '../store/hintStore'
import { Icon } from '../ui/icons'

// docs/contextual-inline-help.md §CIH2 — the shared situational-hint
// mechanism. Never a modal: no backdrop, no focus trap, no Escape handling
// (Escape means other things depending on context — a hint's ✕ is its only
// dismiss path, §CIH2.3). `role="note"`, not `role="alert"` — it never
// demands attention.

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

type HintNoteProps = {
  id: HintId
  trigger: boolean
  ready?: boolean
  children: ReactNode
}

/** docs/localization.md §L9.3 — the canvas shape renders inside a subtree PR A
 *  pinned to `direction: ltr`, so anything written in it has to opt back into
 *  the reader's direction. The component cannot know what its children are:
 *  both current callers pass catalog prose, and a future one passing a user
 *  value would inherit the pin in silence. So the direction is the caller's to
 *  state, and there is no default to fall back on. */
type CanvasHintNoteProps = HintNoteProps & { dir: ContentDir }

/** The canvas shape — a `top-center` `<Panel>`, same slot `lgr-focus-hint` /
 *  `lgr-suggest-note` use (§CIH2.3a decides who wins when more than one
 *  wants it; this component only renders what its caller already gated). */
export function CanvasHintNote({ id, trigger, ready, children, dir }: CanvasHintNoteProps) {
  const { eligible, close } = useHintEligible(id, trigger, ready)
  const t = useT()
  if (!eligible) return null
  // the notice rail (src/ui/noticeRail.tsx): under the toolbar on desktop, the
  // top-centre Panel where there is no rail (the phone)
  return (
    <RailOrPanel className="hint-note" role="note">
      <span dir={dir}>{children}</span>
      <button type="button" className="hint-note__x" aria-label={t('hint.close')} onClick={close}>
        <Icon name="close" />
      </button>
    </RailOrPanel>
  )
}

/** The dialog / sheet-embedded shape — a plain inline block, for a hint that
 *  lives inside an already-open Monte Carlo dialog, Review overlay, or a
 *  mobile sheet row rather than on the canvas. */
export function InlineHintNote({ id, trigger, ready, children }: HintNoteProps) {
  const { eligible, close } = useHintEligible(id, trigger, ready)
  const t = useT()
  if (!eligible) return null
  return (
    <div className="hint-note hint-note--inline" role="note">
      <span>{children}</span>
      <button type="button" className="hint-note__x" aria-label={t('hint.close')} onClick={close}>
        <Icon name="close" />
      </button>
    </div>
  )
}
