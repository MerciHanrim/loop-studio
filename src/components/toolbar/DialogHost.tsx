import { AboutDialog } from '../AboutDialog'
import { AuthorDialog } from '../AuthorDialog'
import { ConfirmDialog } from '../ConfirmDialog'
import { ContextualHelpDialog } from '../ContextualHelpDialog'
import { ExampleNotesDialog } from '../ExampleNotesDialog'
import { StoragePrivacyDialog } from '../StoragePrivacyDialog'
import { DataImportRefreshMenu } from '../dataImport/DataImportRefreshMenu'
import { DataImportWizard } from '../dataImport/DataImportWizard'
import { TimetableImportDialog } from '../dataImport/TimetableImportDialog'
import { RunRuleHelpDialog } from '../RunRuleHelpDialog'
import { StepOrderDialog } from '../StepOrderDialog'
import { TimetableHelpDialog } from '../TimetableHelpDialog'
import { useT } from '../../i18n'
import { DialogBoundary } from '../DialogBoundary'
import { hasKindsTable, hasUnits } from '../../model/modelVersion'
import { exportProjectRevision } from '../../ui/revisionActions'
import type { ToolbarDialog } from './dialogTypes'

type Props = {
  activeDialog: ToolbarDialog
  onClose: () => void
  returnFocusTo: () => HTMLElement | null | undefined
}

// Toolbar-level host for every MODAL dialog that used to live inside
// ExportMenu / DataImportMenu / HelpMenu (review condition 3) — rendered
// unconditionally at Toolbar.tsx's own stable top level, exactly like
// `confirmNew`'s `ConfirmDialog` already is, so File/Data/Settings/Help/the
// ⋯ overflow menu can close around a dialog without unmounting it. Share's
// flow is deliberately NOT here — see `ShareSurface`/`useShareSurface`,
// since `.share-pop` is a non-modal anchored popover, not a `.mcdlg` modal.
export function DialogHost({ activeDialog, onClose, returnFocusTo }: Props) {
  const t = useT()

  const runProjectRevision = () => {
    onClose()
    const r = exportProjectRevision()
    if (!r.ok) window.alert(r.message)
  }

  return (
    <>
      <ConfirmDialog
        open={activeDialog?.kind === 'export-revision'}
        title={t('export.projectRevision.disclosure.title')}
        body={t('export.projectRevision.disclosure.body')}
        confirmLabel={t('export.projectRevision.disclosure.confirm')}
        onConfirm={runProjectRevision}
        onCancel={onClose}
        returnFocusTo={returnFocusTo}
      />
      <ConfirmDialog
        open={activeDialog?.kind === 'export-workspace'}
        title={t('export.workspace.title')}
        body={activeDialog?.kind === 'export-workspace' ? activeDialog.body : ''}
        confirmLabel={activeDialog?.kind === 'export-workspace' ? activeDialog.confirmLabel : ''}
        onConfirm={() => {
          const desc = activeDialog
          onClose()
          if (desc?.kind === 'export-workspace') desc.run()
        }}
        onCancel={onClose}
        returnFocusTo={returnFocusTo}
      />
      <AuthorDialog
        open={activeDialog?.kind === 'export-author'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      {/* #898 step 3 — the dialogs that read the open document, each in its error boundary (`DialogBoundary`) */}
      <DialogBoundary open={activeDialog?.kind === 'dataImport-wizard'} title={t('import.title')} onClose={onClose} returnFocusTo={returnFocusTo}>
        <DataImportWizard
          open={activeDialog?.kind === 'dataImport-wizard'}
          forceQuickStart={activeDialog?.kind === 'dataImport-wizard' && activeDialog.quickStart === true}
          onClose={onClose}
          returnFocusTo={returnFocusTo}
        />
      </DialogBoundary>
      <DialogBoundary open={activeDialog?.kind === 'timetable-import'} title={t('timetable.import.title')} onClose={onClose} returnFocusTo={returnFocusTo}>
        <TimetableImportDialog
          open={activeDialog?.kind === 'timetable-import'}
          onClose={onClose}
          returnFocusTo={returnFocusTo}
        />
      </DialogBoundary>
      <DialogBoundary open={activeDialog?.kind === 'dataImport-manage'} title={t('import.refresh.manageTitle')} onClose={onClose} returnFocusTo={returnFocusTo}>
        <DataImportRefreshMenu
          open={activeDialog?.kind === 'dataImport-manage'}
          onClose={onClose}
          returnFocusTo={returnFocusTo}
        />
      </DialogBoundary>
      <AboutDialog
        open={activeDialog?.kind === 'about'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      <ContextualHelpDialog
        open={activeDialog?.kind === 'contextualHelp'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      <ExampleNotesDialog
        open={activeDialog?.kind === 'exampleNotes'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      <StepOrderDialog
        open={activeDialog?.kind === 'stepOrder'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      <TimetableHelpDialog
        open={activeDialog?.kind === 'timetableHelp'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      <RunRuleHelpDialog
        open={activeDialog?.kind === 'runRule'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      {/* issue #297 - the Storage and privacy area, from Settings and from the temporary-session chip */}
      <StoragePrivacyDialog
        open={activeDialog?.kind === 'storage-privacy'}
        initialStep={activeDialog?.kind === 'storage-privacy' ? (activeDialog.step ?? 'menu') : 'menu'}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
      <ConfirmDialog
        open={activeDialog?.kind === 'module-promote'}
        // loop-model/3 — the consent names the version the insert lifts the
        // document to: the model layer (2) or the kinds table (3)
        title={t(activeDialog?.kind === 'module-promote' && hasUnits(activeDialog.to) ? 'modules.promote.title.v4' : activeDialog?.kind === 'module-promote' && hasKindsTable(activeDialog.to) ? 'modules.promote.title.v3' : 'modules.promote.title')}
        body={t(activeDialog?.kind === 'module-promote' && hasUnits(activeDialog.to) ? 'modules.promote.body.v4' : activeDialog?.kind === 'module-promote' && hasKindsTable(activeDialog.to) ? 'modules.promote.body.v3' : 'modules.promote.body')}
        confirmLabel={t('modules.promote.confirm')}
        onConfirm={() => {
          const desc = activeDialog
          onClose()
          if (desc?.kind === 'module-promote') desc.run()
        }}
        onCancel={onClose}
        returnFocusTo={returnFocusTo}
      />
      <ConfirmDialog
        open={activeDialog?.kind === 'module-frames'}
        title={t('modules.frames.title')}
        body={activeDialog?.kind === 'module-frames' ? activeDialog.body : ''}
        confirmLabel={t('modules.frames.continue')}
        onConfirm={() => {
          const desc = activeDialog
          onClose()
          if (desc?.kind === 'module-frames') desc.run()
        }}
        onCancel={onClose}
        returnFocusTo={returnFocusTo}
      />
    </>
  )
}
