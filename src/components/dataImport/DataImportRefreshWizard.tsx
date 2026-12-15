import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useT, type MessageKey } from '../../i18n'
import { detectDelimiter, parseDelimitedText, stripBom, type CsvParseError } from '../../model/csv'
import {
  analyzeRefreshColumns,
  pairingOptions,
  validateRefreshSnapshot,
  type ColumnAnalysis,
  type ColumnPairing,
  type NewColumnRole,
  type RefreshIssue,
  type RefreshIssueCode,
} from '../../model/dataImportRefreshValidate'
import { cellResolutionKey, diffRefresh, refreshOverRowLimit, refreshRowCount, type RefreshCommitResult, type RefreshDiffPlan, type RefreshResolution } from '../../model/dataImportRefresh'
import { formatCellValueForDisplay } from '../../model/dataImportValidate'
import { nextId } from '../../model/factory'
import { DI_ROWS_MAX, type ImportColumnRole } from '../../model/serialize'
import { useDataImportStore } from '../../store/dataImportStore'
import { refreshLabelPreview, refreshStorageShort, useGraphStore } from '../../store/graphStore'
import { readUploadedText, type UploadProblem } from '../../ui/readUploadedText'
import { useDialogFocus } from '../useDialogFocus'
import { isolateAuto } from '../../i18n/bidiIsolate'
import { DialogScrim } from '../DialogScrim'
import { CrashProbe } from '../../dev/crashProbe'
import { crashInRender } from '../../dev/crashProbeArm'
import { DraftNumberInput } from '../DraftNumberInput'
import { issueLocationText } from './issueText'

// docs/data-import.md §DI11/§DI16 Phase 2 -- the 4-step refresh wizard for
// ONE already-bound table: paste/upload -> column events (only shown when
// there are any) -> review -> commit. Mirrors `DataImportWizard.tsx`'s own
// shape (parse -> validate -> resolve -> one atomic commit).

/** The canvas point a refresh's new Parameters are placed from: the centre of the canvas on screen. */
function canvasOrigin(toFlow: (p: { x: number; y: number }) => { x: number; y: number }): { x: number; y: number } {
  const rect = document.querySelector('.canvas')?.getBoundingClientRect()
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
  return toFlow({ x, y })
}

const PARSE_ERROR_KIND_KEY: Record<CsvParseError['kind'], MessageKey> = {
  'unterminated-quote': 'import.parseErrorKind.unterminated-quote',
  'text-after-quote': 'import.parseErrorKind.text-after-quote',
  'quote-in-unquoted-field': 'import.parseErrorKind.quote-in-unquoted-field',
}
const ROLE_LABEL_KEY: Record<ImportColumnRole, MessageKey> = {
  key: 'import.role.key',
  number: 'import.role.number',
  label: 'import.role.label',
  foreignKey: 'import.role.foreignKey',
}
// Every `RefreshIssueCode` gets a translation -- the codes this trust
// boundary shares in MEANING with Phase 1B's own `IssueCode` reuse that
// domain's existing `import.issue.*` text verbatim; the genuinely
// refresh-only codes get their own `import.refreshIssue.*` entry.
const REFRESH_ISSUE_KEY: Record<RefreshIssueCode, MessageKey> = {
  'invalid-header-row': 'import.issue.invalid-header-row',
  'invalid-ignore-rows': 'import.issue.invalid-ignore-rows',
  'table-not-found': 'import.refreshIssue.table-not-found',
  'unresolved-column-event': 'import.refreshIssue.unresolved-column-event',
  'invalid-column-pairing': 'import.refreshIssue.invalid-column-pairing',
  'key-column-cannot-be-removed': 'import.refreshIssue.key-column-cannot-be-removed',
  'duplicate-column-pairing': 'import.refreshIssue.duplicate-column-pairing',
  'invalid-new-column-pairing': 'import.refreshIssue.invalid-new-column-pairing',
  'column-limit-exceeded': 'import.issue.column-limit-exceeded',
  'empty-column-header': 'import.issue.empty-column-header',
  'header-too-long': 'import.issue.header-too-long',
  'duplicate-source-column-id': 'import.refreshIssue.duplicate-source-column-id',
  'missing-key-column': 'import.issue.missing-key-column',
  'multiple-key-columns': 'import.issue.multiple-key-columns',
  'row-limit-exceeded': 'import.issue.row-limit-exceeded',
  'ragged-row': 'import.issue.ragged-row',
  'empty-key': 'import.issue.empty-key',
  'key-too-long': 'import.issue.key-too-long',
  'key-control-char': 'import.issue.key-control-char',
  'duplicate-key': 'import.issue.duplicate-key',
  'empty-number': 'import.issue.empty-number',
  'invalid-number': 'import.issue.invalid-number',
  'orphan-foreign-key': 'import.issue.orphan-foreign-key',
  'missing-foreign-key-table': 'import.issue.missing-foreign-key-table',
  'round-trip-mismatch': 'import.issue.round-trip-mismatch',
}
// `Extract<..., {ok:false}>['reason']` (not a hand-typed union) so a new
// `RefreshCommitResult` failure reason fails this map at compile time
// instead of silently falling through to the wrong message.
const COMMIT_ERROR_KEY: Record<Extract<RefreshCommitResult, { ok: false }>['reason'], MessageKey> = {
  'referenced-node': 'import.refresh.commitError.referenced-node',
  'missing-row-dependency': 'import.refresh.commitError.missing-row-dependency',
  'placement-failed': 'import.refresh.commitError.placement-failed',
  'row-limit': 'import.refresh.commitError.row-limit',
}

type EventChoice = { kind: 'rename' | 'matched'; incomingColumnIndex: number } | { kind: 'column-removed' }
type NewColumnChoice = { sourceColumnId: string; role: NewColumnRole; refTableId?: string }

const NEW_ROLE_OPTIONS: NewColumnRole[] = ['number', 'label', 'foreignKey']

type Step = 'paste' | 'events' | 'review'

export function DataImportRefreshWizard({ sourceTableId, onClose }: { sourceTableId: string; onClose: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialogFocus(true, ref, onClose)
  const { screenToFlowPosition } = useReactFlow()

  const tables = useDataImportStore((s) => s.tables)
  const hostNodes = useGraphStore((s) => s.nodes)
  const commitRefresh = useGraphStore((s) => s.commitRefresh)

  const table = tables.find((tb) => tb.sourceTableId === sourceTableId)

  const [step, setStep] = useState<Step>('paste')
  const [pasteText, setPasteText] = useState('')
  const [delimiter, setDelimiter] = useState<',' | '\t'>(',')
  const [delimiterAuto, setDelimiterAuto] = useState(true)
  const [parseError, setParseError] = useState<CsvParseError | null>(null)
  /** #423 — the last picked file could not be read; cleared by the next text */
  const [fileProblem, setFileProblem] = useState<UploadProblem | null>(null)
  const [parsedRows, setParsedRows] = useState<string[][]>([])
  const [headerRowIndex, setHeaderRowIndex] = useState(1)
  const [ignoreLastNRows, setIgnoreLastNRows] = useState(0)

  const [analysis, setAnalysis] = useState<ColumnAnalysis | null>(null)
  const [eventChoices, setEventChoices] = useState<Record<string, EventChoice>>({})
  const [newColumnChoices, setNewColumnChoices] = useState<Record<number, NewColumnChoice>>({})
  const [showMapMore, setShowMapMore] = useState(false)

  const [issues, setIssues] = useState<RefreshIssue[] | null>(null)
  const [plan, setPlan] = useState<RefreshDiffPlan | null>(null)
  const [duplicateError, setDuplicateError] = useState(false)

  const [confirmedAdds, setConfirmedAdds] = useState<Set<string>>(new Set())
  const [missingRowChoices, setMissingRowChoices] = useState<Map<string, 'unlink' | 'delete'>>(new Map())
  const [cellChoices, setCellChoices] = useState<Map<string, 'apply-incoming' | 'keep-mine'>>(new Map())
  const [locallyDeletedChoices, setLocallyDeletedChoices] = useState<Map<string, 'recreate' | 'discard'>>(new Map())
  const [fkRepointChoices, setFkRepointChoices] = useState<Map<string, 'accept' | 'reject'>>(new Map())
  const [commitError, setCommitError] = useState<RefreshCommitResult | null>(null)
  // #615 — the input the kept Column changes / Review choices were made for
  const columnsChosenFor = useRef<string | null>(null)
  const reviewChosenFor = useRef<string | null>(null)
  // #795 — Refresh was pressed and the browser refused the room this refresh
  // needs: the warning shows in place of the review, holding the canvas origin
  // measured at that press, which "Refresh anyway" commits with
  const [storageWarnAt, setStorageWarnAt] = useState<{ x: number; y: number } | null>(null)
  const warnBackRef = useRef<HTMLButtonElement>(null)
  const commitRef = useRef<HTMLButtonElement>(null)
  const warnWasShown = useRef(false)
  const warnShown = storageWarnAt !== null
  // the pressed button leaves with the review, so focus goes to the warning's
  // Back; Back returns it to the refresh button
  useEffect(() => {
    if (warnShown) warnBackRef.current?.focus()
    else if (warnWasShown.current) commitRef.current?.focus()
    warnWasShown.current = warnShown
  }, [warnShown])
  const warnTextId = useId()

  const headers = useMemo(() => parsedRows[Math.max(0, headerRowIndex - 1)] ?? [], [parsedRows, headerRowIndex])

  // #843 — the names Commit refresh changes and the names it keeps, for the review: the commit's own dry run with
  // the choices made so far, again whenever a choice, the diagram or the stored tables change
  const labelPreview = useMemo(
    () =>
      plan && hostNodes && tables
        ? refreshLabelPreview(plan, { confirmedAdds, missingRowChoices, cellChoices, locallyDeletedChoices, fkRepointChoices }, canvasOrigin(screenToFlowPosition))
        : null,
    [plan, confirmedAdds, missingRowChoices, cellChoices, locallyDeletedChoices, fkRepointChoices, hostNodes, tables, screenToFlowPosition],
  )
  // #853 — the rows the table would hold with the choices made so far; over the limit, the review says so and
  // Commit refresh stays disabled (the commit refuses it too)
  const rowCount = useMemo(() => (plan ? refreshRowCount(plan, { confirmedAdds, missingRowChoices }) : null), [plan, confirmedAdds, missingRowChoices])
  const overRowLimit = rowCount !== null && refreshOverRowLimit(rowCount)

  if (!table) return null

  /** review P3 — a refresh issue line as the first import wizard writes its
   *  own (`DataImportWizard` `issueText`): the description with the cell as
   *  typed, display-formatted and isolated, behind the shared location prefix
   *  (the table, the row as a line of the pasted text, the column and its
   *  header). It used to be the description alone, and two codes had no
   *  `{value}` to show, so their line was "text unavailable (…)". */
  const refreshIssueText = (issue: RefreshIssue): string => {
    // the copy is what is rendered; `issue.detail` itself stays raw
    const detail = { ...(issue.detail ?? {}) } as Record<string, string | number>
    if (typeof detail.value === 'string') detail.value = isolateAuto(formatCellValueForDisplay(detail.value))
    const desc = t(REFRESH_ISSUE_KEY[issue.code], detail)
    const loc = issueLocationText(t, {
      table: table.label,
      headerRowIndex,
      rowIndex: issue.rowIndex,
      columnIndex: issue.incomingColumnIndex,
      header: typeof issue.detail?.header === 'string' ? issue.detail.header : null,
    })
    return `${loc}: ${desc}`
  }

  const reparse = (text: string, auto: boolean, manualDelim: ',' | '\t') => {
    const stripped = stripBom(text)
    if (stripped.trim() === '') {
      setParseError(null)
      setParsedRows([])
      return
    }
    const d = auto ? detectDelimiter(stripped) : manualDelim
    if (auto) setDelimiter(d)
    const result = parseDelimitedText(stripped, d)
    if (!result.ok) {
      setParseError(result.error)
      return
    }
    setParseError(null)
    setParsedRows(result.rows)
  }

  const pickFile = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv,.tsv,.txt'
    input.style.display = 'none'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      input.remove()
      // #423 — a read the browser refuses is said here, never an unhandled rejection.
      // #830 — a file that is not UTF-8 is refused the same way: the text box and the plan keep what they had.
      if (file)
        void readUploadedText(file).then((read) => {
          if (!read.ok) return setFileProblem(read.problem)
          setFileProblem(null)
          setPasteText(read.text)
          reparse(read.text, delimiterAuto, delimiter)
        })
    })
    window.addEventListener('focus', () => setTimeout(() => input.remove(), 200), { once: true })
    document.body.appendChild(input)
    input.click()
  }

  // #615 — Back → Next keeps what was chosen while its input is the same.
  // The Column changes choices point at incoming columns by index, and the
  // analysis is the stored columns against the incoming header row alone: so
  // they are kept while both are cell for cell the same, and reset otherwise.
  // The Review choices are kept while the plan's whole input is the same as
  // when the plan they were made on was built: the data rows, the header row,
  // Ignore last N rows and the column pairings (`runValidateAndDiff`).
  const columnsInputKey = () => JSON.stringify([table.columns, parsedRows[Math.max(0, headerRowIndex - 1)] ?? []])

  const goToEventsOrReview = () => {
    const a = analyzeRefreshColumns(table, parsedRows, headerRowIndex)
    const key = columnsInputKey()
    const keep = analysis !== null && columnsChosenFor.current === key
    columnsChosenFor.current = key
    setAnalysis(a)
    if (!keep) {
      setEventChoices({})
      setNewColumnChoices({})
      setShowMapMore(false)
    }
    if (a.events.length > 0) {
      setStep('events')
    } else {
      runValidateAndDiff(a, keep ? eventChoices : {}, keep ? newColumnChoices : {})
    }
  }

  const buildPairings = (a: ColumnAnalysis, choices: Record<string, EventChoice>, newCols: Record<number, NewColumnChoice>): ColumnPairing[] => {
    const out: ColumnPairing[] = []
    for (const ev of a.events) {
      if (ev.kind === 'unrecognized-header') continue
      const choice = choices[ev.sourceColumnId]
      if (!choice) continue
      if (choice.kind === 'column-removed') out.push({ kind: 'column-removed', sourceColumnId: ev.sourceColumnId })
      // #831 — the choice says which: a repeated header's column may be `matched` to one of its candidates or `rename`d
      else out.push({ kind: ev.kind === 'missing-header' ? 'rename' : choice.kind, sourceColumnId: ev.sourceColumnId, incomingColumnIndex: choice.incomingColumnIndex })
    }
    for (const [idx, nc] of Object.entries(newCols)) {
      out.push({ kind: 'new-column', sourceColumnId: nc.sourceColumnId, incomingColumnIndex: Number(idx), role: nc.role, ...(nc.refTableId ? { refTableId: nc.refTableId } : {}) })
    }
    return out
  }

  const runValidateAndDiff = (a: ColumnAnalysis, choices: Record<string, EventChoice>, newCols: Record<number, NewColumnChoice>) => {
    const pairings = buildPairings(a, choices, newCols)
    const v = validateRefreshSnapshot(tables, sourceTableId, parsedRows, headerRowIndex, ignoreLastNRows, pairings)
    if (!v.ok) {
      setIssues(v.errors)
      setPlan(null)
      setDuplicateError(false)
      setStep('events')
      return
    }
    const d = diffRefresh(tables, sourceTableId, hostNodes, v.snapshot)
    if (!d.ok) {
      setIssues(null)
      setPlan(null)
      setDuplicateError(true)
      setStep('review')
      return
    }
    setIssues(null)
    setDuplicateError(false)
    setPlan(d.plan)
    const key = JSON.stringify([parsedRows, headerRowIndex, ignoreLastNRows, pairings])
    if (reviewChosenFor.current !== key) {
      reviewChosenFor.current = key
      setConfirmedAdds(new Set())
      setMissingRowChoices(new Map())
      setCellChoices(new Map())
      setLocallyDeletedChoices(new Map())
      setFkRepointChoices(new Map())
    }
    setCommitError(null)
    setStep('review')
  }

  const continueFromEvents = () => runValidateAndDiff(analysis!, eventChoices, newColumnChoices)

  // #831 — the incoming columns already chosen: by the other stored columns' events (all of them when `except` is
  // null) and by the new columns being mapped
  const takenIncomingIndexes = (except: string | null): Set<number> => {
    const out = new Set<number>(Object.keys(newColumnChoices).map(Number))
    for (const [id, c] of Object.entries(eventChoices)) if (id !== except && c.kind !== 'column-removed') out.add(c.incomingColumnIndex)
    return out
  }
  // #831 — what tells two columns of one name apart besides their place: the stored column's value in the first
  // stored row, the incoming column's in the first data row (shown as text; isolated where the message reads it)
  const shown = (v: string): string => (v === '' ? '—' : formatCellValueForDisplay(v))
  const storedFirstValue = (sourceColumnId: string): string => {
    const col = table.columns.find((c) => c.sourceColumnId === sourceColumnId)
    const r = table.rows[0]
    if (!col || !r) return '—'
    if (col.role === 'key') return shown(r.sourceKey)
    if (col.role === 'number') return shown(r.number[sourceColumnId] === undefined ? '' : String(r.number[sourceColumnId]))
    if (col.role === 'label') return shown(r.label[sourceColumnId] ?? '')
    if (col.role === 'foreignKey') return shown(r.foreignKey[sourceColumnId] ?? '')
    return '—'
  }
  const incomingFirstValue = (idx: number): string => shown(parsedRows[Math.max(0, headerRowIndex - 1) + 1]?.[idx] ?? '')

  const setNewColumnRole = (incomingColumnIndex: number, role: NewColumnRole | '') => {
    setNewColumnChoices((prev) => {
      const next = { ...prev }
      if (role === '') {
        delete next[incomingColumnIndex]
      } else {
        const existing = next[incomingColumnIndex]
        next[incomingColumnIndex] = { sourceColumnId: existing?.sourceColumnId ?? nextId('srccol'), role, refTableId: role === 'foreignKey' ? existing?.refTableId : undefined }
      }
      return next
    })
  }
  const setNewColumnFkTarget = (incomingColumnIndex: number, refTableId: string) => {
    setNewColumnChoices((prev) => {
      const existing = prev[incomingColumnIndex]
      if (!existing) return prev
      return { ...prev, [incomingColumnIndex]: { ...existing, refTableId: refTableId || undefined } }
    })
  }

  const resolutionNow = (): RefreshResolution => ({ confirmedAdds, missingRowChoices, cellChoices, locallyDeletedChoices, fkRepointChoices })

  // #795 — asked once, when Refresh is pressed: with the choices made and the
  // canvas origin of that moment. Only a room the browser refused stops the
  // refresh for the warning; a room that fits, or one that cannot be told, goes
  // straight on, and nothing says it will be saved.
  const commit = () => {
    if (!plan) return
    const origin = canvasOrigin(screenToFlowPosition)
    if (refreshStorageShort(plan, resolutionNow(), origin)) {
      setStorageWarnAt(origin)
      return
    }
    apply(origin)
  }

  const apply = (origin: { x: number; y: number }) => {
    if (!plan) return
    const result = commitRefresh(plan, resolutionNow(), origin)
    if (!result.ok) {
      setStorageWarnAt(null)
      if (result.reason === 'locked') return // #334 — disabled while locked; nothing to show
      setCommitError(result)
      return
    }
    onClose()
  }

  const counts = plan
    ? plan.rows.reduce(
        (acc, row) => {
          if (row.kind === 'added') acc.added++
          else if (row.kind === 'missing') acc.missing++
          else {
            for (const cell of row.cells) {
              if (cell.kind === 'three-way' && (cell.state === 'source-only' || cell.state === 'converged')) acc.changed++
              else if (cell.kind === 'three-way' && cell.state === 'conflict') acc.conflicts++
              else if (cell.kind === 'locally-deleted') acc.locallyDeleted++
              else if (cell.kind === 'added-cell') acc.newColumnValues++
            }
            acc.fkRepoints += row.fkChanges.length
          }
          return acc
        },
        { added: 0, missing: 0, changed: 0, conflicts: 0, locallyDeleted: 0, fkRepoints: 0, newColumnValues: 0 },
      )
    : null

  if (import.meta.env.DEV) crashInRender('dialog-self')
  return (
    <DialogScrim onMouseDown={onClose}>
      <div ref={ref} className="mcdlg mcdlg--dataimport" role="dialog" aria-modal="true" aria-labelledby={titleId} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mcdlg__head">
          <span id={titleId}>{t('import.refresh.title', { table: isolateAuto(table.label) })}</span>
        </div>
        {import.meta.env.DEV ? <CrashProbe at="dialog" /> : null}
        <div className="mcdlg__body">
          {step === 'paste' && (
            <div className="import__table">
              <textarea dir="auto"
                className="import__paste"
                placeholder={t('import.pastePlaceholder')}
                value={pasteText}
                onChange={(e) => {
                  setFileProblem(null)
                  setPasteText(e.target.value)
                  reparse(e.target.value, delimiterAuto, delimiter)
                }}
                rows={6}
              />
              {fileProblem && (
                <p className="import__error" role="alert" data-import-file-error={fileProblem}>
                  {fileProblem === 'read' ? t('import.fileReadFailed') : t('import.fileNotUtf8')}
                </p>
              )}
              <div className="import__row">
                <button type="button" className="btn" onClick={pickFile}>
                  {t('import.uploadFile')}
                </button>
                <label>
                  {t('import.delimiter')}
                  <select
                    value={delimiterAuto ? 'auto' : delimiter}
                    onChange={(e) => {
                      if (e.target.value === 'auto') {
                        setDelimiterAuto(true)
                        reparse(pasteText, true, delimiter)
                      } else {
                        setDelimiterAuto(false)
                        setDelimiter(e.target.value as ',' | '\t')
                        reparse(pasteText, false, e.target.value as ',' | '\t')
                      }
                    }}
                  >
                    <option value="auto">{t('import.delimiterAuto')}</option>
                    <option value=",">{t('import.delimiterComma')}</option>
                    <option value={'\t'}>{t('import.delimiterTab')}</option>
                  </select>
                </label>
                <label>
                  {t('import.headerRow')}
                  {/* #615 item 1 — set on Enter or on leaving the field, a whole
                      number ≥ 1; a blank no longer snaps to 1 (2 → cleared → 3 read 13) */}
                  <DraftNumberInput
                    min={1}
                    value={headerRowIndex}
                    allowEmpty={false}
                    commitOnConfirm
                    valid={(n) => Number.isInteger(n) && n >= 1}
                    onCommit={(n) => {
                      if (n != null) setHeaderRowIndex(n)
                    }}
                  />
                </label>
                <label>
                  {t('import.ignoreLastRows')}
                  <DraftNumberInput
                    min={0}
                    value={ignoreLastNRows}
                    allowEmpty={false}
                    commitOnConfirm
                    valid={(n) => Number.isInteger(n) && n >= 0}
                    onCommit={(n) => {
                      if (n != null) setIgnoreLastNRows(n)
                    }}
                  />
                </label>
              </div>
              {parseError && (
                <p className="import__error">
                  {t('import.parseError', { kind: t(PARSE_ERROR_KIND_KEY[parseError.kind]), line: parseError.line, column: parseError.column })}
                </p>
              )}
            </div>
          )}

          {step === 'events' && analysis && (
            <div className="import__issues">
              <h3>{t('import.refresh.columnEvents.title')}</h3>
              {analysis.events.filter((e) => e.kind !== 'unrecognized-header').length === 0 ? (
                <p>{t('import.refresh.columnEvents.none')}</p>
              ) : (
                <ul>
                  {analysis.events.map((ev, i) => {
                    if (ev.kind === 'unrecognized-header') return null
                    const choice = eventChoices[ev.sourceColumnId]
                    const position = table.columns.findIndex((c) => c.sourceColumnId === ev.sourceColumnId) + 1
                    const role = table.columns[position - 1]?.role ?? 'ignored'
                    // #831 — the incoming columns no other choice has taken, each with its place and first value, so
                    // two columns of one name can be told apart; a column already in use is not offered
                    const options = pairingOptions(analysis, headers.length, takenIncomingIndexes(ev.sourceColumnId))
                    return (
                      <li key={i}>
                        <p>{ev.kind === 'missing-header' ? t('import.refresh.columnEvents.missingHeader', {
                                header: isolateAuto(ev.header),
                                role: t(ROLE_LABEL_KEY[ev.role]),
                              }) : t('import.refresh.columnEvents.ambiguousMatch', {
                                header: isolateAuto(ev.header),
                                count: table.columns.filter((c) => c.header === ev.header).length,
                                incoming: ev.candidateIncomingColumnIndexes.length,
                              })}</p>
                        <p data-stored-column={position}>
                          {t('import.refresh.columnEvents.storedColumn', { position, role: t(ROLE_LABEL_KEY[role]), value: isolateAuto(storedFirstValue(ev.sourceColumnId)) })}
                        </p>
                        <select
                          value={choice ? (choice.kind === 'column-removed' ? 'removed' : String(choice.incomingColumnIndex)) : ''}
                          onChange={(e) => {
                            const v = e.target.value
                            setEventChoices((prev) => {
                              const next = { ...prev }
                              if (v === '') delete next[ev.sourceColumnId]
                              else if (v === 'removed') next[ev.sourceColumnId] = { kind: 'column-removed' }
                              else {
                                const idx = Number(v)
                                const matched = ev.kind === 'ambiguous-match' && ev.candidateIncomingColumnIndexes.includes(idx)
                                next[ev.sourceColumnId] = { kind: matched ? 'matched' : 'rename', incomingColumnIndex: idx }
                              }
                              return next
                            })
                          }}
                        >
                          <option value="">{t('import.refresh.columnEvents.unresolved')}</option>
                          {options.map((idx) => (
                            <option key={idx} value={idx}>
                              {t('import.refresh.columnEvents.incomingOption', { header: isolateAuto(headers[idx] ?? ''), position: idx + 1, value: isolateAuto(incomingFirstValue(idx)) })}
                            </option>
                          ))}
                          {role !== 'key' && <option value="removed">{t('import.refresh.columnEvents.removedOption')}</option>}
                        </select>
                      </li>
                    )
                  })}
                </ul>
              )}

              {analysis.events.some((e) => e.kind === 'unrecognized-header') && (
                <div className="import__row">
                  <button type="button" className="btn" onClick={() => setShowMapMore((v) => !v)}>
                    {t('import.refresh.columnEvents.mapMore')}
                  </button>
                  {showMapMore && (
                    <ul>
                      {analysis.events.map((ev, i) => {
                        if (ev.kind !== 'unrecognized-header') return null
                        // #831 — a column chosen above for a stored column is not offered again as a new one
                        if (takenIncomingIndexes(null).has(ev.incomingColumnIndex) && !newColumnChoices[ev.incomingColumnIndex]) return null
                        const nc = newColumnChoices[ev.incomingColumnIndex]
                        return (
                          <li key={i}>
                            <p>{t('import.refresh.columnEvents.unrecognized', { header: isolateAuto(ev.header) })}</p>
                            <select value={nc?.role ?? ''} onChange={(e) => setNewColumnRole(ev.incomingColumnIndex, e.target.value as NewColumnRole | '')}>
                              <option value="">{t('import.refresh.columnEvents.doNotMap')}</option>
                              {NEW_ROLE_OPTIONS.map((r) => (
                                <option key={r} value={r}>
                                  {t(ROLE_LABEL_KEY[r])}
                                </option>
                              ))}
                            </select>
                            {nc?.role === 'foreignKey' && (
                              <select value={nc.refTableId ?? ''} onChange={(e) => setNewColumnFkTarget(ev.incomingColumnIndex, e.target.value)}>
                                <option value="">{t('import.refresh.columnEvents.fkTarget')}</option>
                                {tables
                                  .filter((tb) => tb.sourceTableId !== sourceTableId)
                                  .map((tb) => (
                                    <option key={tb.sourceTableId} value={tb.sourceTableId}>
                                      {tb.label}
                                    </option>
                                  ))}
                              </select>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )}

              {issues && issues.length > 0 && (
                <ul className="import__error">
                  {issues.map((issue, i) => (
                    <li key={i}>{refreshIssueText(issue)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {step === 'review' && warnShown && (
            <p id={warnTextId} className="import__warning import__warning--storage" role="status" data-refresh-storage-short>
              {t('import.refresh.storageShort')}
            </p>
          )}

          {step === 'review' && !warnShown && (
            <div className="import__review">
              {duplicateError && <p className="import__error">{t('import.refresh.duplicateTripleError')}</p>}
              {plan && counts && (
                <>
                  {overRowLimit && rowCount && (
                    <div className="import__error" data-refresh-row-limit>
                      <p>{t('import.refresh.review.rowLimit', { count: rowCount.count, max: DI_ROWS_MAX })}</p>
                      {rowCount.confirmedAdds > 0 && <p data-refresh-row-limit-way="adds">{t('import.refresh.review.rowLimitAdds', { n: rowCount.confirmedAdds })}</p>}
                      {rowCount.removableMissing > 0 && <p data-refresh-row-limit-way="missing">{t('import.refresh.review.rowLimitMissing', { n: rowCount.removableMissing })}</p>}
                      {/* rows another table refers to: counted, never offered Unlink or Delete */}
                      {rowCount.referencedMissing > 0 && <p data-refresh-row-limit-way="referenced">{t('import.refresh.review.rowLimitReferenced', { n: rowCount.referencedMissing })}</p>}
                    </div>
                  )}
                  <ul>
                    {counts.added > 0 && <li>{t('import.refresh.review.added', { n: counts.added })}</li>}
                    {counts.missing > 0 && <li>{t('import.refresh.review.missing', { n: counts.missing })}</li>}
                    {counts.changed > 0 && <li>{t('import.refresh.review.changed', { n: counts.changed })}</li>}
                    {counts.conflicts > 0 && <li>{t('import.refresh.review.conflicts', { n: counts.conflicts })}</li>}
                    {counts.locallyDeleted > 0 && <li>{t('import.refresh.review.locallyDeleted', { n: counts.locallyDeleted })}</li>}
                    {counts.fkRepoints > 0 && <li>{t('import.refresh.review.fkRepoints', { n: counts.fkRepoints })}</li>}
                    {counts.newColumnValues > 0 && <li>{t('import.refresh.review.newColumnValues', { n: counts.newColumnValues })}</li>}
                    {labelPreview && labelPreview.changes.length > 0 && (
                      <li data-refresh-names="changed">{t('import.refresh.review.namesChanged', { n: labelPreview.changes.length })}</li>
                    )}
                    {labelPreview && labelPreview.keptCount > 0 && (
                      <li data-refresh-names="kept">{t('import.refresh.review.namesKept', { n: labelPreview.keptCount })}</li>
                    )}
                  </ul>

                  {labelPreview && labelPreview.changes.length > 0 && (
                    <details className="import__nameChanges">
                      <summary>{t('import.refresh.review.namesList')}</summary>
                      <ul>
                        {labelPreview.changes.map((c) => (
                          <li key={c.nodeId}>
                            {t('import.refresh.review.nameChange', {
                              table: isolateAuto(c.tableLabel),
                              key: isolateAuto(c.sourceKey),
                              before: isolateAuto(c.before),
                              after: isolateAuto(c.after),
                            })}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <ul className="import__issues">
                    {plan.rows.map((row) => {
                      if (row.kind === 'added') {
                        return (
                          <li key={row.sourceKey}>
                            <label>
                              <input type="checkbox" checked={confirmedAdds.has(row.sourceKey)} onChange={(e) => setConfirmedAdds((prev) => { const n = new Set(prev); if (e.target.checked) n.add(row.sourceKey); else n.delete(row.sourceKey); return n })} />
                              <bdi dir="auto">{row.sourceKey}</bdi> — {t('import.refresh.review.confirmAdd')}
                            </label>
                          </li>
                        )
                      }
                      if (row.kind === 'missing') {
                        const blocked = row.dependents.length > 0
                        return (
                          <li key={row.sourceKey}>
                            <p dir="auto">{row.sourceKey}</p>
                            {blocked ? (
                              <p className="import__error">{t('import.refresh.review.missingBlocked', { table: isolateAuto(tables.find((tb) => tb.sourceTableId === row.dependents[0].dependentTableId)?.label ?? row.dependents[0].dependentTableId) })}</p>
                            ) : (
                              <select value={missingRowChoices.get(row.sourceKey) ?? ''} onChange={(e) => setMissingRowChoices((prev) => { const n = new Map(prev); const v = e.target.value; if (v === 'unlink' || v === 'delete') n.set(row.sourceKey, v); else n.delete(row.sourceKey); return n })}>
                                <option value="">{t('import.refresh.review.missingChoiceNone')}</option>
                                <option value="unlink">{t('import.refresh.review.missingChoiceUnlink')}</option>
                                <option value="delete">{t('import.refresh.review.missingChoiceDelete')}</option>
                              </select>
                            )}
                          </li>
                        )
                      }
                      // present
                      const conflictCells = row.cells.filter((c) => c.kind === 'three-way' && c.state === 'conflict')
                      const deletedCells = row.cells.filter((c) => c.kind === 'locally-deleted')
                      if (conflictCells.length === 0 && deletedCells.length === 0 && row.fkChanges.length === 0) return null
                      return (
                        <li key={row.sourceKey}>
                          <p dir="auto">{row.sourceKey}</p>
                          {conflictCells.map((c) => c.kind === 'three-way' ? (
                            <div key={c.sourceColumnId} className="import__row">
                              <label>
                                <input
                                  type="radio"
                                  name={cellResolutionKey(row.sourceKey, c.sourceColumnId)}
                                  checked={cellChoices.get(cellResolutionKey(row.sourceKey, c.sourceColumnId)) === 'apply-incoming'}
                                  onChange={() => setCellChoices((prev) => new Map(prev).set(cellResolutionKey(row.sourceKey, c.sourceColumnId), 'apply-incoming'))}
                                />
                                {t('import.refresh.review.cellChoiceApplyIncoming', { value: c.incoming })}
                              </label>
                              <label>
                                <input
                                  type="radio"
                                  name={cellResolutionKey(row.sourceKey, c.sourceColumnId)}
                                  checked={(cellChoices.get(cellResolutionKey(row.sourceKey, c.sourceColumnId)) ?? 'keep-mine') === 'keep-mine'}
                                  onChange={() => setCellChoices((prev) => new Map(prev).set(cellResolutionKey(row.sourceKey, c.sourceColumnId), 'keep-mine'))}
                                />
                                {t('import.refresh.review.cellChoiceKeepMine', { value: c.local })}
                              </label>
                            </div>
                          ) : null)}
                          {deletedCells.map((c) => c.kind === 'locally-deleted' ? (
                            <div key={c.sourceColumnId} className="import__row">
                              <label>
                                <input
                                  type="radio"
                                  name={`ld:${cellResolutionKey(row.sourceKey, c.sourceColumnId)}`}
                                  checked={locallyDeletedChoices.get(cellResolutionKey(row.sourceKey, c.sourceColumnId)) === 'recreate'}
                                  onChange={() => setLocallyDeletedChoices((prev) => new Map(prev).set(cellResolutionKey(row.sourceKey, c.sourceColumnId), 'recreate'))}
                                />
                                {t('import.refresh.review.locallyDeletedChoiceRecreate', { value: c.incoming })}
                              </label>
                              <label>
                                <input
                                  type="radio"
                                  name={`ld:${cellResolutionKey(row.sourceKey, c.sourceColumnId)}`}
                                  checked={locallyDeletedChoices.get(cellResolutionKey(row.sourceKey, c.sourceColumnId)) === 'discard'}
                                  onChange={() => setLocallyDeletedChoices((prev) => new Map(prev).set(cellResolutionKey(row.sourceKey, c.sourceColumnId), 'discard'))}
                                />
                                {t('import.refresh.review.locallyDeletedChoiceDiscard')}
                              </label>
                            </div>
                          ) : null)}
                          {row.fkChanges.map((c) => (
                            <div key={c.sourceColumnId} className="import__row">
                              <label>
                                <input
                                  type="radio"
                                  name={`fk:${cellResolutionKey(row.sourceKey, c.sourceColumnId)}`}
                                  checked={fkRepointChoices.get(cellResolutionKey(row.sourceKey, c.sourceColumnId)) === 'accept'}
                                  onChange={() => setFkRepointChoices((prev) => new Map(prev).set(cellResolutionKey(row.sourceKey, c.sourceColumnId), 'accept'))}
                                />
                                {t('import.refresh.review.fkChoiceAccept', { value: isolateAuto(c.incoming) })}
                              </label>
                              <label>
                                <input
                                  type="radio"
                                  name={`fk:${cellResolutionKey(row.sourceKey, c.sourceColumnId)}`}
                                  checked={(fkRepointChoices.get(cellResolutionKey(row.sourceKey, c.sourceColumnId)) ?? 'reject') === 'reject'}
                                  onChange={() => setFkRepointChoices((prev) => new Map(prev).set(cellResolutionKey(row.sourceKey, c.sourceColumnId), 'reject'))}
                                />
                                {t('import.refresh.review.fkChoiceReject', { value: isolateAuto(c.base) })}
                              </label>
                            </div>
                          ))}
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}
              {commitError && !commitError.ok && <p className="import__error">{t(COMMIT_ERROR_KEY[commitError.reason])}</p>}
            </div>
          )}
        </div>
        <div className="mcdlg__foot">
          <button type="button" className="btn" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          {step === 'paste' && (
            <button type="button" className="btn btn--primary" disabled={parseError !== null || parsedRows.length === 0} onClick={goToEventsOrReview}>
              {t('import.next')}
            </button>
          )}
          {step === 'events' && (
            <>
              <button type="button" className="btn" onClick={() => setStep('paste')}>
                {t('import.back')}
              </button>
              <button type="button" className="btn btn--primary" onClick={continueFromEvents}>
                {t('import.next')}
              </button>
            </>
          )}
          {step === 'review' && warnShown && (
            <>
              {/* #795 — Back to the review, every choice kept; nothing applied */}
              <button ref={warnBackRef} type="button" className="btn" aria-describedby={warnTextId} onClick={() => setStorageWarnAt(null)}>
                {t('import.back')}
              </button>
              <button type="button" className="btn btn--primary" aria-describedby={warnTextId} onClick={() => storageWarnAt && apply(storageWarnAt)}>
                {t('import.refresh.refreshAnyway')}
              </button>
            </>
          )}
          {step === 'review' && !warnShown && (
            <>
              <button type="button" className="btn" onClick={() => setStep(analysis && analysis.events.length > 0 ? 'events' : 'paste')}>
                {t('import.back')}
              </button>
              <button ref={commitRef} type="button" className="btn btn--primary" disabled={!plan || overRowLimit} onClick={commit}>
                {t('import.refresh.commit')}
              </button>
            </>
          )}
        </div>
      </div>
    </DialogScrim>
  )
}
