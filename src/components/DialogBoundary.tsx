import { Component, useId, useRef, type ReactNode } from 'react'
import { useT } from '../i18n'
import { protectAfterPanelError } from '../ui/afterRenderError'
import { appOpened } from '../ui/appOpened'
import { DialogScrim } from './DialogScrim'
import { useDialogFocus } from './useDialogFocus'
import { Icon } from '../ui/icons'

// #898 step 3 (Lumi, 2026-12-15, S3) — the error boundary for a dialog that reads the open document (Monte Carlo,
// Review, the data-import wizard, its refresh menu and wizard, timetable import). It wraps the WHOLE dialog where the
// dialog is mounted, so it also catches an error in the dialog component's own render, where it reads the document (a
// boundary inside a dialog's JSX would not: a boundary catches what is drawn inside it, not the component drawing it).
//   - After the diagram opened (`appOpened`): the dialog is replaced by a small dialog of its own, with the dialog's
//     title, Close and one line saying it stopped. Focus starts on Close; Tab stays inside; Escape, Close and a press on
//     the backdrop call the owner's close, and focus goes back to what opened the dialog (`returnFocusTo`, else what had
//     focus). The page stops saving and stops what runs, as after an error in a panel (`protectAfterPanelError`), and
//     the notice at the top says so; that holds until a reload, whatever the dialog does next.
//   - The error is forgotten when the owner closes the dialog (`open` false), so it opens again from fresh.
//   - Before the diagram opened: passed on to the root boundary, as for a panel.
// Phone and desktop use the same recovery dialog (also where Review opens as a sheet on the phone).

type Props = {
  /** the owner's own open state: false forgets the error, so the dialog opens again from fresh */
  open: boolean
  /** the dialog's own title, shown on the recovery dialog */
  title: string
  /** the owner's close, as the dialog's own Close and Escape use it */
  onClose: () => void
  /** where focus goes when the recovery dialog closes; what had focus when it appeared otherwise */
  returnFocusTo?: () => HTMLElement | null | undefined
  children: ReactNode
}
type State = { error: Error | null; passOn: boolean }

export class DialogBoundary extends Component<Props, State> {
  state: State = { error: null, passOn: false }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)), passOn: !appOpened() }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return !props.open && state.error !== null && !state.passOn ? { error: null } : null
  }

  componentDidCatch(): void {
    if (!this.state.passOn) protectAfterPanelError()
  }

  render(): ReactNode {
    const { error, passOn } = this.state
    if (error === null) return this.props.children
    if (passOn) throw error
    if (!this.props.open) return null
    return <DialogStopped title={this.props.title} onClose={this.props.onClose} returnFocusTo={this.props.returnFocusTo} />
  }
}

function DialogStopped({ title, onClose, returnFocusTo }: Pick<Props, 'title' | 'onClose' | 'returnFocusTo'>) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  useDialogFocus(true, ref, onClose, returnFocusTo, { initialFocus: () => closeRef.current })
  return (
    <DialogScrim onMouseDown={onClose}>
      <div
        ref={ref}
        className="mcdlg mcdlg--stopped"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-dialog-stopped=""
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mcdlg__head">
          <span id={titleId}>{title}</span>
          <button ref={closeRef} type="button" className="mcdlg__x" onClick={onClose} aria-label={t('dialog.close')}>
            <Icon name="close" />
          </button>
        </div>
        <div className="mcdlg__body">
          <div className="panel-error" data-panel-error="dialog">
            <p className="panel-error__text">{t('panelError.line')}</p>
          </div>
        </div>
      </div>
    </DialogScrim>
  )
}
