import { useRef, useState } from 'react'
import { useAutosaveStore } from '../store/autosaveStore'
import { useMcStore } from '../store/mcStore'
import { selectUpdateReady, usePwaStore } from '../store/pwaStore'
import { exportableDocument, startUpdateReload, updateLossNow } from '../store/sessionActions'
import type { UpdateLoss } from '../store/sessionActions'
import { useSessionStore } from '../store/sessionStore'
import { useSimStore } from '../store/simStore'
import { downloadText } from '../ui/download'
import { useT } from '../i18n'
import { ConfirmDialog } from './ConfirmDialog'

// docs/pwa.md §P4.2 — shown ONLY while a service worker is actually waiting and
// the user hasn't dismissed it for this deploy. Applying an update reloads the
// page, which resets the live run and drops an unexported Monte-Carlo result —
// the bar says so. A run in progress asks once more, now via the in-app
// ConfirmDialog (docs/localization.md Slice 2b): `apply()` runs only from the
// Confirm click; Cancel / Escape / backdrop keep the run and never reload.
//
// Issue #297 — in a temporary session the reload also loses the diagram, which
// is saved nowhere. Such a session with work asks first, and says to export;
// a run in progress is asked about after that, as before.
//
// Issue #835 — the bar says the diagram is saved only in a personal browser
// whose autosave is working; otherwise it says the latest changes are not.
// A personal browser whose autosave is refused asks first too, with the Export
// in the question. Each question is judged again when it is confirmed. A
// confirmed loss is not asked about a second time by the browser, for the one
// reload the update starts (`startUpdateReload`).

/** a loss the person confirmed in the app, carried to the reload */
type Confirmed = { loss: UpdateLoss; exported: boolean }

export function PwaUpdateBar() {
  const t = useT()
  const show = usePwaStore(selectUpdateReady)
  const apply = usePwaStore((s) => s.apply)
  const dismiss = usePwaStore((s) => s.dismiss)
  const personal = useSessionStore((s) => s.mode === 'personal')
  const refused = useAutosaveStore((s) => s.failed)
  const saved = personal && !refused
  const [confirmRunning, setConfirmRunning] = useState(false)
  const [confirmTemporary, setConfirmTemporary] = useState(false)
  const [confirmUnsaved, setConfirmUnsaved] = useState(false)
  const updateBtnRef = useRef<HTMLButtonElement>(null)
  // the loss confirmed before the run question, kept for its Confirm
  const confirmedRef = useRef<Confirmed | null>(null)
  // an Export was made from the open unsaved-changes question: the confirm no
  // longer says "without exporting" (Lumi's review of #840)
  const [exported, setExported] = useState(false)

  if (!show && !confirmRunning && !confirmTemporary && !confirmUnsaved) return null

  const applyNow = (confirmed: Confirmed | null) => {
    // register-sw messages the waiting worker + reloads once
    apply(confirmed ? () => startUpdateReload(confirmed.loss, confirmed.exported) : undefined)
  }

  const proceed = (confirmed: Confirmed | null) => {
    const running =
      useSimStore.getState().status === 'running' || useMcStore.getState().status === 'running'
    if (!running) {
      applyNow(confirmed)
      return
    }
    confirmedRef.current = confirmed
    setConfirmRunning(true)
  }

  /** a loss question confirmed: what is lost is judged again now */
  const confirmLoss = (exported: boolean) => {
    const loss = updateLossNow()
    proceed(loss ? { loss, exported } : null)
  }

  const onUpdate = () => {
    const loss = updateLossNow()
    if (loss === 'temporary') {
      setConfirmTemporary(true)
      return
    }
    if (loss === 'unsaved') {
      setExported(false)
      setConfirmUnsaved(true)
      return
    }
    proceed(null)
  }

  return (
    <>
      {show ? (
        <div className="pwa-update" role="status">
          <span className="pwa-update__text">{t(saved ? 'pwa.text' : 'pwa.textUnsaved')}</span>
          <span className="pwa-update__actions">
            <button ref={updateBtnRef} type="button" className="btn btn--sm" onClick={onUpdate}>
              {t('pwa.update')}
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={dismiss}>
              {t('pwa.dismiss')}
            </button>
          </span>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmTemporary}
        title={t('session.temporary.updateTitle')}
        body={t('session.temporary.updateBody')}
        confirmLabel={t('session.temporary.updateConfirm')}
        onConfirm={() => {
          setConfirmTemporary(false)
          confirmLoss(false)
        }}
        onCancel={() => setConfirmTemporary(false)}
        returnFocusTo={() => updateBtnRef.current}
      />

      <ConfirmDialog
        open={confirmUnsaved}
        title={t('session.temporary.updateTitle')}
        body={t('pwa.unsaved.body')}
        confirmLabel={t(exported ? 'pwa.update' : 'session.temporary.updateConfirm')}
        extraAction={{
          label: t('autosave.exportButton'),
          onClick: () => {
            setExported(true)
            downloadText(exportableDocument(), 'loop-studio-graph.json')
          },
        }}
        onConfirm={() => {
          setConfirmUnsaved(false)
          confirmLoss(exported)
        }}
        onCancel={() => setConfirmUnsaved(false)}
        returnFocusTo={() => updateBtnRef.current}
      />

      <ConfirmDialog
        open={confirmRunning}
        title={t('pwa.running.title')}
        body={t('pwa.running.body')}
        confirmLabel={t('pwa.running.confirm')}
        onConfirm={() => {
          setConfirmRunning(false)
          applyNow(confirmedRef.current)
        }}
        onCancel={() => {
          confirmedRef.current = null
          setConfirmRunning(false)
        }}
        returnFocusTo={() => updateBtnRef.current}
      />
    </>
  )
}
