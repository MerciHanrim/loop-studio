import { useState } from 'react'
import { useT } from '../i18n'
import { storageSession } from '../storage/storagePort'
import { usePanelErrorStore } from '../ui/panelErrorStore'
import { saveDocumentCopy } from '../ui/saveDocumentCopy'

// #898 step 2 (Lumi, 2026-12-15: S1) — once a panel stopped on an error (`PanelBoundary`), the page says it once, at
// the top with the other notices: nothing is saved in this browser from now on, the changes made from now on
// included, and the two ways on: save a copy of the document (with every change made in this page), then reload.
// It stays until the page is reloaded: saving does not start again in this page, even when the panel draws again.

export function PanelErrorNotice() {
  const t = useT()
  const stopped = usePanelErrorStore((s) => s.stopped)
  const [copyFailed, setCopyFailed] = useState(false)
  if (!stopped) return null
  const temporary = storageSession.mode() === 'temporary'
  return (
    <div className="boot-notice boot-notice--panel-error" role="alert" data-panel-error-notice="">
      <span className="boot-notice__text">
        {t(temporary ? 'panelError.notice.temporary' : 'panelError.notice')}
        {copyFailed ? (
          <span className="boot-notice__again" data-panel-error-note="copy-failed">
            {' '}
            {t('crash.copyFailed')}
          </span>
        ) : null}
      </span>
      <span className="boot-notice__actions">
        <button type="button" className="btn btn--sm" data-panel-error-action="save-copy" onClick={() => setCopyFailed(!saveDocumentCopy())}>
          {t('crash.saveCopy')}
        </button>
        <button type="button" className="btn btn--sm" data-panel-error-action="reload" onClick={() => location.reload()}>
          {t('crash.reload')}
        </button>
      </span>
    </div>
  )
}
