import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../i18n'
import {
  deleteWorkData,
  exportableDocument,
  resetAllData,
  switchToPersonal,
  switchToTemporary,
  type Deletion,
} from '../store/sessionActions'
import { STORAGE_WAIT_SHOW_MS } from './StorageWait'
import { useSessionStore } from '../store/sessionStore'
import { downloadText } from '../ui/download'
import { Icon } from '../ui/icons'
import { DialogScrim } from './DialogScrim'
import { useDialogFocus } from './useDialogFocus'

// Issue #297 — the `Storage and privacy` area: what this browser profile keeps,
// which kind of session is running, whether the gate is skipped next time, the
// way into the other kind of session, and the two deletions.
//
// One dialog with steps. The first step is the area itself; each action opens
// a step that explains what it covers, offers the export, and asks for the
// confirmation - nothing happens before the Confirm button (docs/localization.md
// Slice 2b). Escape on a step goes back to the area; Escape on the area closes.
//
// Two deletions, deliberately apart:
//   Delete work data          the document record only
//   Reset all Loop Studio data  every key the app stores, then a restart into the gate
//
// The "Restore automatically" box is the gate's "trust this personal browser"
// choice, seen from inside the app: the same stored key, the same meaning, and
// in the portable file the same answer - there is no such box.
//
// The dialog's own state (which step, the notice) lives in the inner component,
// which is mounted only while the dialog is open: each opening starts fresh at
// the step the opener asked for, with no effect needed to reset anything.

export type StorageStep = 'menu' | 'toTemporary' | 'copy' | 'toPersonal' | 'deleteWork' | 'resetAll'

/** the area's button that opens each step (its `data-storage-action`) */
const OPENER: Record<Exclude<StorageStep, 'menu'>, string> = {
  toTemporary: 'to-temporary',
  copy: 'copy',
  toPersonal: 'to-personal',
  deleteWork: 'delete-work',
  resetAll: 'reset-all',
}

type Props = {
  open: boolean
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null | undefined
  /** open on a confirmation step straight away (the temporary-session chip's "Save in this browser…") */
  initialStep?: StorageStep
}

const FILE_NAME = 'loop-studio-graph.json'
/** #818 part C — how long a reset or deletion waits for the other tabs before
 *  the step asks whether to keep waiting */
const LONG_WAIT_MS = 4000

export function StoragePrivacyDialog({ open, onClose, returnFocusTo, initialStep = 'menu' }: Props) {
  if (!open) return null
  return <StorageArea onClose={onClose} returnFocusTo={returnFocusTo} initialStep={initialStep} />
}

function StorageArea({ onClose, returnFocusTo, initialStep }: Required<Pick<Props, 'onClose' | 'initialStep'>> & Pick<Props, 'returnFocusTo'>) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const mode = useSessionStore((s) => s.mode)
  const remembered = useSessionStore((s) => s.remembered)
  const build = useSessionStore((s) => s.build)
  const setRemembered = useSessionStore((s) => s.setRemembered)
  const [step, setStep] = useState<StorageStep>(initialStep)
  /** what the last deletion did. `done` shows on the area; `partial` too, as a
   *  warning (the stored work was emptied, but other tabs could not be told);
   *  `failed` shows on the step it failed on. */
  const [notice, setNotice] = useState<{ kind: 'done' | 'partial' | 'failed'; text: string } | null>(null)
  /**
   * #818 part C — a confirmed reset or deletion that waits for the other tabs to
   * stop. Nothing is changed while it waits, so it can be called off.
   *   quiet    just confirmed: the step looks as it did, its buttons disabled.
   *            Nearly every wait ends here, within a few milliseconds.
   *   waiting  it lasts: the step says so, and offers Cancel
   *   long     it still lasts: the step says what may hold it up, and offers
   *            "Keep waiting" and Cancel. There is no "delete anyway": a tab
   *            that has not stopped can store the data again.
   */
  const [wait, setWait] = useState<{ cancel: () => void; stage: 'quiet' | 'waiting' | 'long' } | null>(null)
  // (set in the effect too: a StrictMode development render runs the cleanup
  // once on a dialog that stays, and "not alive" would swallow every outcome)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (!wait || wait.stage === 'long') return
    const id = setTimeout(
      () => setWait((w) => (w ? { ...w, stage: w.stage === 'quiet' ? 'waiting' : 'long' } : w)),
      wait.stage === 'quiet' ? STORAGE_WAIT_SHOW_MS : LONG_WAIT_MS,
    )
    return () => clearTimeout(id)
  }, [wait])
  const waiting = wait !== null && wait.stage !== 'quiet'

  const back = () => {
    // Escape or a press on the backdrop while it waits calls the wait off, and
    // the step stays: its answer (nothing was changed) arrives there
    if (wait) {
      wait.cancel()
      return
    }
    setStep('menu')
    setNotice((n) => (n?.kind === 'failed' ? null : n))
  }
  useDialogFocus(true, ref, step === 'menu' ? onClose : back, returnFocusTo)
  // #613 item 3 — `useDialogFocus` moves focus when the dialog opens only. A step change
  // replaces the body under the focused button, and focus fell to the page (MEASURED: <body>
  // after Enter on Delete work data, and again after Cancel). Into a step: its first control,
  // where opening on that step puts it (the export offer). Back on the area: the button that
  // opened the step, also after a deletion that went through.
  // #818 part C — the same when a step's foot changes under the focus: into the wait (its
  // Cancel, or "Keep waiting" once that is offered) and back out of it.
  const shown = useRef({ step, waiting })
  useEffect(() => {
    const from = shown.current
    shown.current = { step, waiting }
    const d = ref.current
    if ((from.step === step && from.waiting === waiting) || !d) return
    // (the area's Close when the opening button is not shown for this session's mode)
    const opener = step === 'menu' && from.step !== 'menu' ? d.querySelector<HTMLElement>(`[data-storage-action="${OPENER[from.step]}"]`) : null
    ;(opener ?? d.querySelector<HTMLElement>('.mcdlg__foot button:not(:disabled)'))?.focus()
  }, [step, waiting])

  const temporary = mode === 'temporary'
  const portable = build === 'portable'
  const exportNow = () => downloadText(exportableDocument(), FILE_NAME)

  /** follow a confirmed reset or deletion to its end (`sessionActions`) */
  const follow = (deletion: Deletion, kind: 'deleteWork' | 'resetAll') => {
    setNotice(null)
    setWait({ cancel: deletion.cancel, stage: 'quiet' })
    deletion.outcome.then(
      (outcome) => {
        if (!alive.current) return
        setWait(null)
        // `cancelled`: nothing was changed, the step is as before the Confirm.
        // `overtaken`: another tab reset or deleted first, and this page is leaving.
        if (outcome === 'cancelled' || outcome === 'overtaken') return
        if (outcome === 'no-locks') {
          // nothing was done, and nothing is reported as done: another open tab
          // could not have been kept from storing the data again
          setNotice({ kind: 'failed', text: t('storage.delete.noLocks') })
          return
        }
        // a reset that went through: the page is reloading into the gate
        if (kind === 'resetAll') return
        setNotice(outcome === 'done' ? { kind: 'done', text: t('storage.delete.workDone') } : { kind: 'partial', text: t('storage.delete.workUnmarked') })
        setStep('menu')
      },
      () => {
        if (!alive.current) return
        setWait(null)
        // a deletion that failed is never reported as done: the step stays, says
        // so, and says the data may still be there (Lumi, 2026-10-04; #423 — a
        // removal the browser refuses can come after others went through, and
        // the page is not reloaded: the reload is the success path only)
        setNotice({ kind: 'failed', text: t(kind === 'deleteWork' ? 'storage.delete.workFailed' : 'storage.delete.allFailed') })
      },
    )
  }

  const steps: Record<Exclude<StorageStep, 'menu'>, { title: string; body: string; confirm: string; run: () => void }> = {
    toTemporary: {
      title: t('storage.switch.toTemporaryTitle'),
      body: t('storage.switch.toTemporaryBody'),
      confirm: t('storage.switch.toTemporaryConfirm'),
      run: () => {
        switchToTemporary(false)
        onClose()
      },
    },
    copy: {
      title: t('storage.switch.copyTitle'),
      body: t('storage.switch.copyBody'),
      confirm: t('storage.switch.copyConfirm'),
      run: () => {
        switchToTemporary(true)
        onClose()
      },
    },
    toPersonal: {
      title: t('storage.switch.toPersonalTitle'),
      body: t('storage.switch.toPersonalBody'),
      confirm: t('storage.switch.toPersonalConfirm'),
      run: () => {
        // #420 — refused while the browser holds a diagram that could not be
        // read: say so and stay in the temporary session, nothing written
        // (#818 part C — the switch waits for the lock that keeps two tabs from
        // taking the browser's session id at once: asynchronous, a moment)
        switchToPersonal().then(
          (r) => {
            if (!alive.current) return
            if (!r.ok) {
              // `reset-unfinished`: a reset another tab began could not be
              // finished here; nothing was saved, and the reset's own failure
              // text says what may still be stored and what to do
              const text =
                r.reason === 'unreadable' ? 'storage.switch.unreadable' : r.reason === 'reset-unfinished' ? 'storage.delete.allFailed' : 'storage.switch.readFailed'
              setNotice({ kind: 'failed', text: t(text) })
              return
            }
            onClose()
          },
          () => {
            if (alive.current) setNotice({ kind: 'failed', text: t('storage.switch.readFailed') })
          },
        )
      },
    },
    deleteWork: {
      title: t('storage.delete.workTitle'),
      body: temporary
        ? `${t('storage.delete.workBody')} ${t('storage.delete.workKeepsTemporary')}`
        : `${t('storage.delete.workBody')} ${t('storage.delete.workCanvas')}`,
      confirm: t('storage.delete.workConfirm'),
      run: () => follow(deleteWorkData(), 'deleteWork'),
    },
    resetAll: {
      title: t('storage.delete.allTitle'),
      body: t('storage.delete.allBody'),
      confirm: t('storage.delete.allConfirm'),
      run: () => follow(resetAllData(), 'resetAll'),
    },
  }

  return (
    <DialogScrim onMouseDown={step === 'menu' ? onClose : back}>
      <div
        ref={ref}
        className="mcdlg mcdlg--storage"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-storage-step={step}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {step === 'menu' ? (
          <>
            <div className="mcdlg__head">
              <span id={titleId}>{t('storage.title')}</span>
              <button type="button" className="mcdlg__x" onClick={onClose} aria-label={t('dialog.close')}>
                <Icon name="close" />
              </button>
            </div>
            <div className="mcdlg__body storage">
              <section className="storage__section">
                <h3 className="storage__h">{t('storage.mode.label')}</h3>
                <p className="storage__mode" data-storage-mode={mode}>
                  {t(temporary ? 'storage.mode.temporary' : 'storage.mode.personal')}
                </p>
              </section>
              <p className="storage__text">{t('storage.statement')}</p>
              <p className="storage__sub">{t('storage.notSecurity')}</p>

              <section className="storage__section">
                <h3 className="storage__h">{t('storage.restore.label')}</h3>
                {portable ? (
                  <p className="storage__sub">{t('storage.restore.portable')}</p>
                ) : (
                  <>
                    <label className="storage__toggle">
                      <input
                        type="checkbox"
                        data-storage-toggle="restore"
                        checked={remembered === 'personal'}
                        disabled={temporary}
                        onChange={(e) => setRemembered(e.currentTarget.checked ? 'personal' : null)}
                      />
                      <span>{t('gate.personal.remember')}</span>
                    </label>
                    <p className="storage__sub">{remembered === 'personal' ? t('storage.restore.on') : t('storage.restore.off')}</p>
                    {temporary ? (
                      <label className="storage__toggle">
                        <input
                          type="checkbox"
                          data-storage-toggle="always-temporary"
                          checked={remembered === 'temporary'}
                          onChange={(e) => setRemembered(e.currentTarget.checked ? 'temporary' : null)}
                        />
                        <span>{t('gate.temporary.remember')}</span>
                      </label>
                    ) : null}
                  </>
                )}
              </section>

              <section className="storage__section storage__actions">
                {temporary ? (
                  <button type="button" className="btn" data-storage-action="to-personal" onClick={() => setStep('toPersonal')}>
                    {t('storage.switch.toPersonal')}
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn" data-storage-action="to-temporary" onClick={() => setStep('toTemporary')}>
                      {t('storage.switch.toTemporary')}
                    </button>
                    <button type="button" className="btn" data-storage-action="copy" onClick={() => setStep('copy')}>
                      {t('storage.switch.copyToTemporary')}
                    </button>
                  </>
                )}
                <button type="button" className="btn" data-storage-action="delete-work" onClick={() => setStep('deleteWork')}>
                  {t('storage.delete.work')}
                </button>
                <button type="button" className="btn" data-storage-action="reset-all" onClick={() => setStep('resetAll')}>
                  {t('storage.delete.all')}
                </button>
              </section>
              {notice?.kind === 'done' ? (
                <p className="storage__done" role="status" data-storage-notice="done">
                  {notice.text}
                </p>
              ) : null}
              {notice?.kind === 'partial' ? (
                <p className="storage__failed" role="alert" data-storage-notice="partial">
                  {notice.text}
                </p>
              ) : null}
            </div>
            <div className="mcdlg__foot">
              <button type="button" className="btn" onClick={onClose}>
                {t('dialog.close')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="mcdlg__head">
              <span id={titleId}>{steps[step].title}</span>
            </div>
            <div className="mcdlg__body storage">
              {wait && waiting ? (
                <p className="storage__wait" role="status" data-storage-wait={wait.stage}>
                  {t(wait.stage === 'long' ? 'storage.delete.waitingLong' : 'storage.delete.waiting')}
                </p>
              ) : (
                <p className="storage__text">{steps[step].body}</p>
              )}
              {notice?.kind === 'failed' ? (
                <p className="storage__failed" role="alert" data-storage-notice="failed">
                  {notice.text}
                </p>
              ) : null}
            </div>
            {wait && waiting ? (
              <div className="mcdlg__foot mcdlg__foot--spread">
                {wait.stage === 'long' ? (
                  <button type="button" className="btn" data-storage-wait-action="keep" onClick={() => setWait({ ...wait, stage: 'waiting' })}>
                    {t('storage.delete.keepWaiting')}
                  </button>
                ) : null}
                <button type="button" className="btn" data-storage-wait-action="cancel" onClick={wait.cancel}>
                  {t('dialog.cancel')}
                </button>
              </div>
            ) : (
              <div className="mcdlg__foot mcdlg__foot--spread">
                <button type="button" className="btn" data-storage-export="" disabled={wait !== null} onClick={exportNow}>
                  {t('storage.export')}
                </button>
                <button type="button" className="btn" onClick={back}>
                  {t('dialog.cancel')}
                </button>
                <button type="button" className="btn btn--primary" data-storage-confirm="" disabled={wait !== null} onClick={steps[step].run}>
                  {steps[step].confirm}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </DialogScrim>
  )
}
