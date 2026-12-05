import { useAutosaveStore } from '../store/autosaveStore'
import { useGraphStore } from '../store/graphStore'
import { recommendedRunConfigForExport } from '../store/mcStore'
import { downloadText } from '../ui/download'
import { useT } from '../i18n'

// Audit ①-4 — a PERSISTENT banner while the autosave write is failing (the
// browser's storage quota is exhausted, or storage is blocked). It has no
// Dismiss on purpose: as long as edits are not being saved on this device the
// user must keep seeing it; it disappears by itself the moment a write
// succeeds again. The one action it offers is the way out — a file export.
// Same visual surface as BootNotice / LocaleLoadNotice.
//
// #795 — when the refusal began with the write made right after an Import, the
// same banner says it in the Import's words (the imported data is on screen,
// not saved in this browser) instead of the general ones: one notice, never two
// about the same refusal.

export function AutosaveNotice() {
  const t = useT()
  const failed = useAutosaveStore((s) => s.failed)
  const reason = useAutosaveStore((s) => s.reason)
  const afterImport = useAutosaveStore((s) => s.afterImport)
  const exportJSON = useGraphStore((s) => s.exportJSON)
  if (!failed) return null
  return (
    <div
      className="boot-notice boot-notice--autosave"
      role="alert"
      data-reason={reason ?? undefined}
      data-after-import={afterImport ? '' : undefined}
    >
      <span className="boot-notice__text">
        {t(
          reason === 'quota'
            ? afterImport
              ? 'autosave.failed.importQuota'
              : 'autosave.failed.quota'
            : reason === 'held'
              ? 'autosave.failed.held'
              : 'autosave.failed.unavailable',
        )}
      </span>
      <button
        type="button"
        className="btn btn--sm"
        onClick={() => downloadText(exportJSON(recommendedRunConfigForExport()), 'loop-studio-graph.json')}
      >
        {t('autosave.exportButton')}
      </button>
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
