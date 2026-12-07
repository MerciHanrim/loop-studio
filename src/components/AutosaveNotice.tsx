import { useRef } from 'react'
import { peekStoredWorkText } from '../model/serialize'
import { useAutosaveStore } from '../store/autosaveStore'
import { persistNow, replaceStoredRecord, useGraphStore } from '../store/graphStore'
import { recommendedRunConfigForExport } from '../store/mcStore'
import { openSavedDiagram } from '../store/sessionActions'
import { downloadText, savedDiagramFileName } from '../ui/download'
import { useT } from '../i18n'
import { ConfirmDialog } from './ConfirmDialog'

// Audit ①-4 — a PERSISTENT banner while the autosave write is failing (the
// browser's storage quota is exhausted, or storage is blocked). It has no
// Dismiss on purpose: as long as edits are not being saved on this device the
// user must keep seeing it; it disappears by itself the moment a write
// succeeds again. The one action it offers is the way out — a file export.
// Same visual surface as BootNotice / LocaleLoadNotice.
//
// #795 — when the refusal began with the write made right after an Import or a
// refresh of imported data, the same banner says it in that change's words (the
// data is in the current document, not saved in this browser) instead of the
// general ones: one notice, never two about the same refusal.

//
// #818 — two more refusals, both about ANOTHER TAB of this browser: it saved the
// record since this tab last read or wrote it (`changed`), or removed it
// (`removed`), and this tab has changes of its own. Nothing is written over the
// other tab's record. For `changed` the person chooses, here: export; replace
// the saved diagram with this tab's (confirmed, with the saved one offered as a
// download first, and checked once more at the confirmation); or open the
// saved diagram (confirmed, with the export offered first; the page reloads).
// For `removed` there is nothing to choose between: the export, and the text
// says to reload.

export function AutosaveNotice() {
  const t = useT()
  const failed = useAutosaveStore((s) => s.failed)
  const reason = useAutosaveStore((s) => s.reason)
  const after = useAutosaveStore((s) => s.after)
  const changedAgain = useAutosaveStore((s) => s.changedAgain)
  const exportJSON = useGraphStore((s) => s.exportJSON)
  // the confirmation that is open, if any. It is kept in the store beside the
  // refusal it was opened on, and ends with it (`autosaveStore.report`), so a
  // later refusal never finds an old question open
  const asking = useAutosaveStore((s) => s.asking)
  const setAsking = useAutosaveStore((s) => s.setAsking)
  const keepRef = useRef<HTMLButtonElement>(null)
  const openRef = useRef<HTMLButtonElement>(null)
  if (!failed) return null
  const choosing = reason === 'changed'
  const ask = choosing ? asking : null
  const exportNow = () => downloadText(exportJSON(recommendedRunConfigForExport()), 'loop-studio-graph.json')
  const startKeep = () => {
    let seen: string | null = null
    try {
      seen = peekStoredWorkText()
    } catch {
      /* storage cannot be read: handled as "no record to replace" below */
    }
    if (seen === null) {
      // removed meanwhile (or unreadable storage): let the save say what is there now
      persistNow()
      return
    }
    useAutosaveStore.getState().setChangedAgain(false)
    setAsking({ kind: 'keep', seen })
  }
  const confirmKeep = (seen: string) => {
    setAsking(null)
    if (replaceStoredRecord(seen) === 'changed-again') useAutosaveStore.getState().setChangedAgain(true)
  }
  return (
    <div
      className={`boot-notice boot-notice--autosave${choosing ? ' boot-notice--choices' : ''}`}
      role="alert"
      data-reason={reason ?? undefined}
      data-after={after ?? undefined}
    >
      <span className="boot-notice__text">
        {t(
          reason === 'quota'
            ? after === 'import'
              ? 'autosave.failed.importQuota'
              : after === 'refresh'
                ? 'autosave.failed.refreshQuota'
                : 'autosave.failed.quota'
            : reason === 'held'
              ? 'autosave.failed.held'
              : reason === 'changed'
                ? 'autosave.failed.changed'
                : reason === 'removed'
                  ? 'autosave.failed.removed'
                  : 'autosave.failed.unavailable',
        )}
        {choosing && changedAgain ? (
          <span className="boot-notice__again" data-autosave-again>
            {' '}
            {t('autosave.changed.again')}
          </span>
        ) : null}
      </span>
      {choosing ? (
        <span className="boot-notice__actions">
          <button type="button" className="btn btn--sm" data-autosave-action="export" onClick={exportNow}>
            {t('autosave.exportButton')}
          </button>
          <button type="button" className="btn btn--sm" data-autosave-action="keep" ref={keepRef} onClick={startKeep}>
            {t('autosave.changed.keep')}
          </button>
          <button type="button" className="btn btn--sm" data-autosave-action="open" ref={openRef} onClick={() => setAsking({ kind: 'open' })}>
            {t('autosave.changed.open')}
          </button>
        </span>
      ) : (
        <button type="button" className="btn btn--sm" onClick={exportNow}>
          {t('autosave.exportButton')}
        </button>
      )}
      <ConfirmDialog
        open={ask?.kind === 'keep'}
        title={t('autosave.changed.keepTitle')}
        body={t('autosave.changed.keepBody')}
        confirmLabel={t('autosave.changed.keepConfirm')}
        extraAction={{
          label: t('recovery.download'),
          onClick: () => {
            if (ask?.kind === 'keep') downloadText(ask.seen, savedDiagramFileName())
          },
        }}
        onConfirm={() => {
          if (ask?.kind === 'keep') confirmKeep(ask.seen)
        }}
        onCancel={() => setAsking(null)}
        returnFocusTo={() => keepRef.current}
      />
      <ConfirmDialog
        open={ask?.kind === 'open'}
        title={t('autosave.changed.openTitle')}
        body={t('autosave.changed.openBody')}
        confirmLabel={t('autosave.changed.openConfirm')}
        extraAction={{ label: t('autosave.exportButton'), onClick: exportNow }}
        onConfirm={() => openSavedDiagram()}
        onCancel={() => setAsking(null)}
        returnFocusTo={() => openRef.current}
      />
    </div>
  )
}

// Issue #795 — said once after a reload of this tab: the tab was left while the
// autosave was being refused, so the changes made then are not in the diagram
// this page opened. Dismissible (it reports something that already happened);
// when the autosave is still refused, the notice above stays beside it.
export function EarlierUnsavedNotice() {
  const t = useT()
  const shown = useAutosaveStore((s) => s.earlierUnsaved)
  const dismiss = useAutosaveStore((s) => s.dismissEarlierUnsaved)
  if (!shown) return null
  return (
    <div className="boot-notice boot-notice--earlier-unsaved" role="status">
      <span className="boot-notice__text">{t('autosave.earlierUnsaved')}</span>
      <button type="button" className="btn btn--sm" onClick={dismiss}>
        {t('bootNotice.dismiss')}
      </button>
    </div>
  )
}
