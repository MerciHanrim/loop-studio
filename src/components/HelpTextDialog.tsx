import { useId, useRef } from 'react'
import { useT } from '../i18n'
import { useDialogFocus } from './useDialogFocus'
import { DialogScrim } from './DialogScrim'
import { Icon } from '../ui/icons'

// #644 — the one shell of Help's reading dialogs: a title, a close button and
// paragraphs of text (How a step fills and empties a Pool, How a timetable is
// read, How a run rule reads a tank). Each of those three is a thin wrapper in
// its own file that passes its catalog texts, written with literal `t()` keys
// so the catalog scan still sees every one. They were the same component written
// three times; the DOM and the accessible names are unchanged.

type Props = {
  open: boolean
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null | undefined
  /** the dialog's title, which is also its accessible name */
  title: string
  /** the body's paragraphs, in reading order */
  paragraphs: readonly string[]
}

export function HelpTextDialog({ open, onClose, returnFocusTo, title, paragraphs }: Props) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialogFocus(open, ref, onClose, returnFocusTo)
  if (!open) return null
  return (
    <DialogScrim onMouseDown={onClose}>
      <div ref={ref} className="mcdlg mcdlg--contextual-help" role="dialog" aria-modal="true" aria-labelledby={titleId} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mcdlg__head">
          <span id={titleId}>{title}</span>
          <button type="button" className="mcdlg__x" onClick={onClose} aria-label={t('dialog.close')}>
            <Icon name="close" />
          </button>
        </div>
        <div className="mcdlg__body contextual-help">
          {paragraphs.map((p, i) => (
            <p key={i} className="contextual-help__intro">
              {p}
            </p>
          ))}
        </div>
      </div>
    </DialogScrim>
  )
}
