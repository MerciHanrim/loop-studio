import type { ReactNode } from 'react'
import { RailOrPanel } from '../ui/noticeRail'
import { useT } from '../i18n'
import type { ContentDir } from '../i18n/contentDirection'
import type { HintId } from '../store/hintStore'
import { Icon } from '../ui/icons'
import { useHintEligible } from './useHintEligible'

// docs/contextual-inline-help.md §CIH2 — the shared situational-hint
// mechanism. Never a modal: no backdrop, no focus trap, no Escape handling
// (Escape means other things depending on context — a hint's ✕ is its only
// dismiss path, §CIH2.3). `role="note"`, not `role="alert"` — it never
// demands attention. When a hint shows is `useHintEligible` (./useHintEligible, #712).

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
