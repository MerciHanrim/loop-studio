import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useT } from '../i18n'
import { useDialogFocus } from './useDialogFocus'
import { DialogScrim } from './DialogScrim'

// A themed replacement for window.confirm() — same Warm Mineral Lab surface,
// keyboard support, and focus handling as the other app dialogs.
//
// docs/localization.md Slice 2b contract:
//  - the caller does NO external effect (share URL, clipboard, download,
//    import, GraphDoc swap) until `onConfirm` fires;
//  - Cancel / Escape / backdrop are the same cancel path (`onCancel`);
//  - focus is trapped while open and returns to the trigger on close
//    (`useDialogFocus`); initial focus lands on **Cancel** (first in the
//    foot) so Enter never fires a destructive confirm by accident;
//  - `title` / `body` / labels are live values — a locale switch while the
//    dialog is open re-renders them in the new locale;
//  - user-activation work (clipboard, download) runs inside the caller's
//    `onConfirm`, which is invoked from the Confirm button's click event;
//  - `onConfirm` fires at most once per open — a rapid double-click on
//    Confirm runs the caller's effect exactly once (`firedRef` below).

type Props = {
  open: boolean
  title: string
  body: string
  /** the confirm button's text; it is the primary button. The other button is
   *  Cancel (`dialog.cancel`), and a mousedown on the scrim cancels too. #644
   *  removed the `cancelLabel` / `confirmPrimary` / `dismissOnBackdrop`
   *  options, which no caller passed. */
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  /** element to restore focus to after the dialog closes */
  returnFocusTo?: () => HTMLElement | null | undefined
  /** #818 — one more button between Cancel and Confirm, for the thing worth
   *  doing BEFORE confirming (download what is about to be replaced, export
   *  what is about to be dropped). It does not close the dialog and may be
   *  pressed more than once; Cancel stays first, so the initial focus is
   *  unchanged. */
  extraAction?: { label: string; onClick: () => void }
  /** #823 — what the confirmation is about, when one sentence cannot hold it
   *  (lists of names): drawn under the body, inside the dialog's scrolling part.
   *  The dialog is still described by `body`. */
  details?: ReactNode
  /** #834 — a second paragraph after the body (a warning that holds only now,
   *  such as a stopped autosave); the dialog is described by both */
  note?: string
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  returnFocusTo,
  extraAction,
  details,
  note,
}: Props) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  const noteId = useId()
  // Two clicks landing in the same synchronous tick (a rapid double-click)
  // both close over the same pre-update render — a `useState` busy flag set
  // by the first click's handler hasn't re-rendered yet when the second
  // click's handler checks it, so both would fire `onConfirm`. `firedRef` is
  // checked/set synchronously instead, and reset whenever the dialog isn't
  // open — covering both "just closed" and "never opened yet". The reset
  // itself runs in an effect, not during render: mutating a ref while
  // rendering can apply even to a render that gets thrown away (a
  // concurrent/interrupted render), which could clear the guard while the
  // dialog is still actually open on screen. An effect only runs after
  // React has committed that `open` really is `false`.
  const firedRef = useRef(false)
  useEffect(() => {
    if (!open) firedRef.current = false
  }, [open])
  // #823 — Cancel by name, not by being the first control: `details` may hold a
  // list box that takes focus and sits before the foot
  useDialogFocus(open, ref, onCancel, returnFocusTo, { initialFocus: () => cancelRef.current })
  if (!open) return null

  return (
    <DialogScrim onMouseDown={onCancel}>
      <div
        ref={ref}
        className="mcdlg mcdlg--confirm"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={note ? `${bodyId} ${noteId}` : bodyId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mcdlg__head">
          <span id={titleId}>{title}</span>
        </div>
        <div className="mcdlg__body">
          <p id={bodyId} className="mcdlg__note">
            {body}
          </p>
          {note ? (
            <p id={noteId} className="mcdlg__note" data-confirm-note>
              {note}
            </p>
          ) : null}
          {details}
        </div>
        <div className="mcdlg__foot">
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>
            {t('dialog.cancel')}
          </button>
          {extraAction ? (
            <button type="button" className="btn" data-confirm-extra onClick={extraAction.onClick}>
              {extraAction.label}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              if (firedRef.current) return
              firedRef.current = true
              onConfirm()
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </DialogScrim>
  )
}
