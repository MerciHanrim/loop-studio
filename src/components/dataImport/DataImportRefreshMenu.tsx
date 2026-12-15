import { useId, useMemo, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { buildChangeProposalCsv } from '../../model/dataImportExportCsv'
import { isolateAuto } from '../../i18n/bidiIsolate'
import { parametersWithoutTable, referencesWithoutTable } from '../../model/dataImportOrphans'
import { DI_LABEL_MAX } from '../../model/serialize'
import { useDataImportStore } from '../../store/dataImportStore'
import { useGraphStore } from '../../store/graphStore'
import { useUiStore } from '../../store/uiStore'
import { downloadCsv } from '../../ui/download'
import { type DraftRule, escapeCancelsDraft, type FieldRead, useDraftField } from '../../ui/draftField'
import { overLimitName } from '../../ui/overLimitPrompt'
import { NameList } from '../OverLimitLists'
import { useDialogFocus } from '../useDialogFocus'
import { DataImportRefreshWizard } from './DataImportRefreshWizard'
import { DialogScrim } from '../DialogScrim'
import { DialogBoundary } from '../DialogBoundary'
import { CrashProbe } from '../../dev/crashProbe'
import { crashInRender } from '../../dev/crashProbeArm'

// docs/data-import.md §DI16 Phase 2 -- "Manage bindings…": lists every
// already-bound table with a rename field and a Refresh trigger, plus the
// change-proposal CSV export (§DI12.2) over ALL bound tables at once.

// #631 — the rename's rule (docs/draft-fields.md): set on Enter or leaving the
// field; a name the store refuses keeps its draft with the error text, shown once
// the edit is confirmed and gone when typing starts again (never while typing).
// The read refuses what `renameDataImportTable` refuses: spaces only, or over
// `DI_LABEL_MAX` characters.
const RENAME_RULE: DraftRule = { mode: 'confirm', blank: 'invalid', invalidOnConfirm: 'keep', markInvalid: 'confirmed' }
const readTableName = (text: string): FieldRead<string> =>
  text.trim() === '' ? { kind: 'blank' } : text.length > DI_LABEL_MAX ? { kind: 'invalid' } : { kind: 'value', value: text }

/**
 * One table's name field. Its draft lives here, so it goes with the field: when
 * the dialog closes (Escape, Cancel, a press outside; #615 item 4) and while the
 * Refresh wizard replaces the dialog's markup. A valid name is saved before
 * either by leaving the field, as a press on Refresh does.
 */
function TableNameField({ id, label, disabled }: { id: string; label: string; disabled: boolean }) {
  const t = useT()
  const errorId = useId()
  const renameDataImportTable = useGraphStore((s) => s.renameDataImportTable)
  const { text, invalid, edit, confirm, cancel, focus, blur } = useDraftField<string>({
    value: label,
    rule: RENAME_RULE,
    read: readTableName,
    // the read refuses what the store refuses; the edit lock disables the field
    onCommit: (v) => {
      if (v !== null) renameDataImportTable(id, v)
    },
  })
  const error = invalid && text !== null ? (text.trim() === '' ? 'import.issue.empty-table-name' : 'import.issue.label-too-long') : null
  return (
    <>
      <label>
        {t('import.refresh.renameLabel')}
        <input dir="auto"
          type="text"
          disabled={disabled}
          value={text ?? label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              confirm()
            } else if (escapeCancelsDraft(e.nativeEvent)) {
              cancel()
            }
          }}
          onFocus={focus}
          onBlur={blur}
        />
      </label>
      {error && (
        <p className="import__error" id={errorId}>
          {t(error, { max: DI_LABEL_MAX })}
        </p>
      )}
    </>
  )
}

export function DataImportRefreshMenu({
  open,
  onClose,
  returnFocusTo,
}: {
  open: boolean
  onClose: () => void
  /** review condition 3 — resolves to the ⋯ trigger when Data was collapsed
   *  at open time; see `DataImportWizard`'s same prop. */
  returnFocusTo?: () => HTMLElement | null | undefined
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()

  const tables = useDataImportStore((s) => s.tables)
  const hostNodes = useGraphStore((s) => s.nodes)
  // #823 — the Parameters that name a table this document does not hold
  const orphans = useMemo(() => (open ? parametersWithoutTable(hostNodes, tables) : []), [open, hostNodes, tables])
  const missingRefs = useMemo(() => (open ? referencesWithoutTable(tables) : []), [open, tables])
  // #334 — a rename and a refresh change the document; the CSV export does not
  const editLocked = useUiStore((s) => s.canvasLocked)

  const [refreshingId, setRefreshingId] = useState<string | null>(null)
  const [csvBlocked, setCsvBlocked] = useState(false)
  // #615 item 4 — the dialog stays mounted while closed; a rename draft (and its
  // error) left by Escape, Cancel or a press outside used to show again on the
  // next open, for the next Cancel to save. Since #631 the draft lives in each
  // name field, which a closed dialog does not render, so closing discards it;
  // leaving the field (or Enter) is what saves a rename.

  // Only ONE modal is ever active at a time: while the refresh wizard is
  // open, THIS dialog's own focus trap / Escape handler must detach --
  // otherwise both dialogs' independent `window` keydown listeners fire on
  // a single Escape (closing both at once), and the accessibility tree
  // carries two simultaneous `aria-modal="true"` elements. Passing
  // `refreshingId === null` here (rather than the raw `open` prop) ties
  // this hook's own lifecycle to whether THIS dialog is actually the
  // top-most one.
  useDialogFocus(open && refreshingId === null, ref, onClose, returnFocusTo)

  if (!open) return null

  if (refreshingId) {
    // the manage dialog's own markup is unmounted entirely while the
    // wizard is open (not just visually hidden) -- so only the wizard's
    // `role="dialog"`/`aria-modal` exists in the tree, and closing it
    // (`onClose` below) returns here, remounting the manage dialog and its
    // own focus trap fresh.
    // #898 step 3 — the wizard in its own error boundary: its recovery dialog's Close returns here, as the wizard's does
    const refreshing = tables.find((tb) => tb.sourceTableId === refreshingId)
    return (
      <DialogBoundary
        open
        title={refreshing ? t('import.refresh.title', { table: isolateAuto(refreshing.label) }) : t('import.refresh.manageTitle')}
        onClose={() => setRefreshingId(null)}
      >
        <DataImportRefreshWizard sourceTableId={refreshingId} onClose={() => setRefreshingId(null)} />
      </DialogBoundary>
    )
  }
  if (import.meta.env.DEV) crashInRender('dialog-self')

  const exportCsv = () => {
    const r = buildChangeProposalCsv(tables, hostNodes)
    if (!r.ok) {
      setCsvBlocked(true)
      return
    }
    setCsvBlocked(false)
    downloadCsv(r.csv, 'loop-studio-change-proposal.csv')
  }

  return (
    <DialogScrim onMouseDown={onClose}>
      <div ref={ref} className="mcdlg mcdlg--dataimport" role="dialog" aria-modal="true" aria-labelledby={titleId} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mcdlg__head">
          <span id={titleId}>{t('import.refresh.manageTitle')}</span>
        </div>
        {import.meta.env.DEV ? <CrashProbe at="dialog" /> : null}
        <div className="mcdlg__body">
          {tables.length === 0 ? (
            <p>{t('import.refresh.noBindings')}</p>
          ) : (
            <ul className="import__bindings">
              {tables.map((table) => (
                <li key={table.sourceTableId} className="import__binding">
                  <TableNameField id={table.sourceTableId} label={table.label} disabled={editLocked} />
                  <span>{t('import.refresh.rowCount', { n: table.rows.length })}</span>
                  <button type="button" className="btn" disabled={editLocked} onClick={() => setRefreshingId(table.sourceTableId)}>
                    {t('import.refresh.refreshButton')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="btn" disabled={tables.length === 0} onClick={exportCsv}>
            {t('import.refresh.exportCsv')}
          </button>
          {csvBlocked && <p className="import__error">{t('import.refresh.exportBlockedDuplicate')}</p>}
          {/* #823 — Parameters whose table is not in this document (a document
              opened without the tables past the limit): said here, by name.
              Nothing clears their fields or links them to another table. */}
          {orphans.length > 0 ? (
            <div className="overlimit" data-import-orphans>
              <NameList
                kind="orphans"
                head={t('import.refresh.orphans', { count: orphans.length })}
                items={orphans.map((parameter) => ({ key: parameter.id, name: overLimitName(parameter) }))}
              />
              <p className="overlimit__note">{t('import.refresh.orphansNote')}</p>
            </div>
          ) : null}
          {/* review of #823 — a table that is here and refers to one that is
              not: each such column, by table and header. The name of the table
              it refers to is not in the document any more, so it cannot be
              shown here. Nothing changes the column or its rows. */}
          {missingRefs.length > 0 ? (
            <div className="overlimit" data-import-missing-refs>
              <NameList
                kind="missing-refs"
                head={t('import.refresh.missingRefs', { count: missingRefs.length })}
                items={missingRefs.map((reference) => ({
                  key: `${reference.sourceTableId}/${reference.sourceColumnId}`,
                  name: t('import.refresh.missingRef.line', {
                    table: isolateAuto(reference.table.trim() !== '' ? reference.table : reference.sourceTableId),
                    header: isolateAuto(reference.column),
                  }),
                }))}
              />
              <p className="overlimit__note">{t('overLimit.references.note')}</p>
            </div>
          ) : null}
        </div>
        <div className="mcdlg__foot">
          {/* #615 item 4 — a press on Cancel does not take the focus first: that
              blur saved the name field's draft, so Cancel renamed the table */}
          <button type="button" className="btn" onMouseDown={(e) => e.preventDefault()} onClick={onClose}>
            {t('dialog.cancel')}
          </button>
        </div>
      </div>
    </DialogScrim>
  )
}
