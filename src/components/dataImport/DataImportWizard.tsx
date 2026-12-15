import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useReactFlow, useStore as useRfStore } from '@xyflow/react'
import { useLocaleDirection, useT, type MessageKey } from '../../i18n'
import type { CsvParseError } from '../../model/csv'
import { detectDelimiter, parseDelimitedText, stripBom, toCsv } from '../../model/csv'
import {
  createTableDraft,
  formatCellValueForDisplay,
  previewDraftCounts,
  overDocumentTableLimit,
  setColumnRole,
  withValidGroupBy,
  validateDrafts,
  type DraftColumnRole,
  type Issue,
  type IssueCode,
  type TableDraft,
} from '../../model/dataImportValidate'
import {
  CELL_LABEL_SEP,
  cellLabel,
  cellLabelParts,
  NODE_H,
  NODE_W,
  summarizeImportPlan,
  type CommitFailureCode,
  type PlacementChoice,
} from '../../model/dataImportCommit'
import { unlinkedAgainstImport } from '../../model/dataImportOrphans'
import { DI_COLUMNS_MAX, DI_ROWS_MAX, DI_TABLES_MAX } from '../../model/serialize'
import { useDataImportStore } from '../../store/dataImportStore'
import { useFrameStore } from '../../store/frameStore'
import { readUploadedText, type UploadProblem } from '../../ui/readUploadedText'
import { importStorageShort, useGraphStore } from '../../store/graphStore'
import { useUiStore } from '../../store/uiStore'
import { REPO_URL } from '../AboutDialog'
import { downloadCsv } from '../../ui/download'
import { contentProblemSentence } from '../../ui/contentProblemText'
import type { ContentProblem } from '../../model/revision'
import { canvasFitInsets, viewportForRect } from '../canvasFit'
import { useDialogFocus } from '../useDialogFocus'
import { useQuickStartStore } from './quickStartStore'
import { isolateAuto } from '../../i18n/bidiIsolate'
import { issueLocationText } from './issueText'
import { DialogScrim } from '../DialogScrim'
import { CrashProbe } from '../../dev/crashProbe'
import { crashInRender } from '../../dev/crashProbeArm'
import { DraftNumberInput } from '../DraftNumberInput'
import { ArrowIcon, Icon } from '../../ui/icons'

// Static lookups, not dynamic `import.issue.` + code template strings --
// scripts/check-i18n.mjs only recognises a literal call with a quoted
// string, or a `MessageKey`-typed map like these (the same pattern
// `ThemeToggle.tsx`'s `LABEL_KEY` uses), never a computed key.
const ISSUE_KEY: Record<IssueCode, MessageKey> = {
  'table-limit-exceeded': 'import.issue.table-limit-exceeded',
  'document-table-limit-exceeded': 'import.issue.document-table-limit-exceeded',
  'column-limit-exceeded': 'import.issue.column-limit-exceeded',
  'row-limit-exceeded': 'import.issue.row-limit-exceeded',
  'invalid-header-row': 'import.issue.invalid-header-row',
  'invalid-ignore-rows': 'import.issue.invalid-ignore-rows',
  'empty-table-name': 'import.issue.empty-table-name',
  'label-too-long': 'import.issue.label-too-long',
  'empty-column-header': 'import.issue.empty-column-header',
  'header-too-long': 'import.issue.header-too-long',
  'missing-source-column-id': 'import.issue.missing-source-column-id',
  'duplicate-source-table-id': 'import.issue.duplicate-source-table-id',
  'missing-key-column': 'import.issue.missing-key-column',
  'multiple-key-columns': 'import.issue.multiple-key-columns',
  'empty-key': 'import.issue.empty-key',
  'key-too-long': 'import.issue.key-too-long',
  'key-control-char': 'import.issue.key-control-char',
  'duplicate-key': 'import.issue.duplicate-key',
  'ragged-row': 'import.issue.ragged-row',
  'empty-number': 'import.issue.empty-number',
  'invalid-number': 'import.issue.invalid-number',
  'orphan-foreign-key': 'import.issue.orphan-foreign-key',
  'missing-fk-target': 'import.issue.missing-fk-target',
  'invalid-fk-target': 'import.issue.invalid-fk-target',
  'missing-group-by': 'import.issue.missing-group-by',
  'invalid-group-by': 'import.issue.invalid-group-by',
  'round-trip-mismatch': 'import.issue.round-trip-mismatch',
  'label-fallback': 'import.issue.label-fallback',
}
// #823 — `document-table-limit-exceeded` is not in this map: it is said with the
// sentence of the wizard's own check (`documentLimitText`), which takes numbers
const COMMIT_ERROR_KEY: Record<Exclude<CommitFailureCode, 'document-table-limit-exceeded'>, MessageKey> = {
  'source-table-id-collision': 'import.commitError.source-table-id-collision',
  'parameter-id-collision': 'import.commitError.parameter-id-collision',
  'frame-placement-failed': 'import.commitError.frame-placement-failed',
  'frame-not-found': 'import.commitError.frame-not-found',
  'frame-insufficient-space': 'import.commitError.frame-insufficient-space',
  'invalid-result-graph': 'import.commitError.invalid-result-graph',
}
// `CsvParseError.kind` is an internal code, never shown to the user
// untranslated -- same static-lookup discipline as ISSUE_KEY/COMMIT_ERROR_KEY.
const PARSE_ERROR_KIND_KEY: Record<CsvParseError['kind'], MessageKey> = {
  'unterminated-quote': 'import.parseErrorKind.unterminated-quote',
  'text-after-quote': 'import.parseErrorKind.text-after-quote',
  'quote-in-unquoted-field': 'import.parseErrorKind.quote-in-unquoted-field',
}

// docs/data-import.md §DI16 Phase 1B -- the CSV/TSV import wizard. Three
// steps: configure every bound table (paste/upload, delimiter, header row,
// column roles, FK targets, group-by) with the whole batch validated
// together on Next (§DI-D10 -- nothing touches the graph until every table
// is clean; §DI17 -- validation problems render INLINE on this same step,
// never on a separate screen), choose a placement destination, review the
// breakdown, then commit as ONE atomic history entry
// (`graphStore.commitDataImport`).
//
// §DI17 -- the in-tool guide: a collapsible quick start with a one-click
// example, the shared role help every role select is described by, a
// per-table count line, and the post-commit view (first Parameter
// selected, the created area framed inside the usable canvas, a one-shot
// canvas hint).

type DraftUI = {
  draft: TableDraft
  pasteText: string
  delimiter: ',' | '\t'
  delimiterAuto: boolean
  parseError: CsvParseError | null
  /** #423 / #830 — the last picked file could not be read, or is not UTF-8; cleared by the next text */
  fileProblem?: UploadProblem | null
}

const ROLE_OPTIONS: DraftColumnRole[] = ['ignored', 'key', 'number', 'label', 'foreignKey']
// A static lookup, not a dynamic `import.role.` + role template string --
// the project's i18n call-site checker (scripts/check-i18n.mjs) only
// recognises a literal call with a quoted string, or a `MessageKey`-typed
// map like this one (the same pattern `ThemeToggle.tsx`'s `LABEL_KEY`
// uses), never a computed template-literal message key.
const ROLE_LABEL_KEY: Record<DraftColumnRole, MessageKey> = {
  ignored: 'import.role.ignored',
  key: 'import.role.key',
  number: 'import.role.number',
  label: 'import.role.label',
  foreignKey: 'import.role.foreignKey',
}
const ROLE_HELP_KEY: Record<DraftColumnRole, MessageKey> = {
  key: 'import.roleHelp.key',
  label: 'import.roleHelp.label',
  number: 'import.roleHelp.number',
  foreignKey: 'import.roleHelp.foreignKey',
  ignored: 'import.roleHelp.ignored',
}
// the order the shared role help lists them in -- Key first (the one
// required choice), Ignore last
const ROLE_HELP_ORDER: DraftColumnRole[] = ['key', 'number', 'label', 'foreignKey', 'ignored']

// §DI17 -- the quick-start example. The SAME three rows the handover and
// docs/import-guide.md show, so a reader can recognise them everywhere.
export const EXAMPLE_TABLE_NAME = 'Items'
export const EXAMPLE_CSV = 'item_id,item_name,price,drop_rate\nsword,Steel Sword,4900,10\npotion,Health Potion,300,25'
const EXAMPLE_ROLES: DraftColumnRole[] = ['key', 'label', 'number', 'number']
const SAMPLE_FILE_NAME = 'loop-studio-sample.csv'
export const IMPORT_GUIDE_URL = `${REPO_URL}/blob/main/docs/import-guide.md`

// §DI17 -- post-commit view. The created batch is framed inside the USABLE
// canvas (pane minus Controls / the top-center hint slot) at a
// zoom in [IMPORT_FIT_FLOOR, IMPORT_FIT_CEIL]; a batch too large for the
// floor is never shrunk further -- the view anchors its top-left corner at
// the floor zoom instead (the "start here" a large import needs, not a
// dot). Measured constants, mirrored by e2e/data-import-guide.spec.ts: the
// top inset is the `top-center` hint slot at its tallest — the 15 px panel
// margin plus a three-line note (the "2,400 Parameters added from …" text
// wraps to three lines at the note's 360 px max width), measured at 86 px
// on the 1280×800 e2e viewport.
export const IMPORT_FIT_FLOOR = 0.5
export const IMPORT_FIT_CEIL = 1
export const IMPORT_HINT_INSET_TOP = 88
/** how far a node's outside name can reach left of the node's corner: half
 *  the name's 136 px max width less half the 56 px cell (nodeStructure.css) */
const NAME_OVERHANG = 136 / 2 - 56 / 2

function newDraftUI(): DraftUI {
  return { draft: createTableDraft(), pasteText: '', delimiter: ',', delimiterAuto: true, parseError: null }
}

/** Re-parse `pasteText` and re-derive `draft.columns` to match the header
 *  row's cell count. Column configuration is preserved by POSITION when the
 *  count is unchanged; otherwise columns reset to `'ignored'` (a column
 *  count change invalidates any prior role mapping by index). */
function reparse(ui: DraftUI): DraftUI {
  const text = stripBom(ui.pasteText)
  if (text.trim() === '') {
    return { ...ui, parseError: null, draft: withValidGroupBy({ ...ui.draft, parsedRows: [], columns: [] }) }
  }
  const delimiter = ui.delimiterAuto ? detectDelimiter(text) : ui.delimiter
  const result = parseDelimitedText(text, delimiter)
  if (!result.ok) {
    // #423 — the last good columns stay in the draft, so fixing the text brings
    // the role choices back by position; the preview is hidden meanwhile
    return { ...ui, delimiter, parseError: result.error }
  }
  const header = result.rows[Math.max(0, ui.draft.headerRowIndex - 1)] ?? []
  const columns =
    ui.draft.columns.length === header.length
      ? ui.draft.columns.map((c, i) => ({ ...c, header: header[i] ?? c.header }))
      : header.map((h) => ({ role: 'ignored' as const, header: h }))
  return {
    ...ui,
    delimiter,
    parseError: null,
    draft: withValidGroupBy({ ...ui.draft, parsedRows: result.rows, columns }),
  }
}

/** The quick-start example as a fully configured table card. */
function exampleDraftUI(): DraftUI {
  let ui = reparse({ ...newDraftUI(), pasteText: EXAMPLE_CSV })
  ui = { ...ui, draft: { ...ui.draft, label: EXAMPLE_TABLE_NAME } }
  EXAMPLE_ROLES.forEach((role, i) => {
    ui = { ...ui, draft: setColumnRole(ui.draft, i, role) }
  })
  return ui
}
const isExampleCard = (ui: DraftUI): boolean => ui.draft.label === EXAMPLE_TABLE_NAME && ui.pasteText === EXAMPLE_CSV
const nameEmpty = (ui: DraftUI) => ui.draft.label.trim() === ''
const dataEmpty = (ui: DraftUI) => ui.pasteText.trim() === ''

/** The sample file a user downloads, edits in their sheet and pastes back.
 *  `EXAMPLE_CSV` is also the text shown in the paste box (and the identity
 *  `isExampleCard` compares against), so it stays LF in the app and is written
 *  through the shared writer only for the DOWNLOAD — the same CRLF records and
 *  RFC 4180 quoting as the other five. */
function downloadSampleCsv(): void {
  // parsed with this product's own parser rather than a naive split, so the
  // constant can grow a quoted field later without this silently mangling it
  const parsed = parseDelimitedText(EXAMPLE_CSV, ',')
  downloadCsv(parsed.ok ? toCsv(parsed.rows) : EXAMPLE_CSV, SAMPLE_FILE_NAME)
}

type Step = 'tables' | 'placement' | 'review'
type Validation = ReturnType<typeof validateDrafts>

export function DataImportWizard({
  open,
  forceQuickStart = false,
  onClose,
  returnFocusTo,
}: {
  open: boolean
  /** docs/data-import.md §DI17 -- the Data menu's "How to prepare a
   *  spreadsheet…" entry: show the quick start expanded regardless of the
   *  persisted collapsed state (the persisted state itself is untouched). */
  forceQuickStart?: boolean
  onClose: () => void
  /** review condition 3 — resolves to the ⋯ trigger when Data was collapsed
   *  at open time, since `document.activeElement` may already have moved
   *  on by the time this dialog's own focus effect runs. */
  returnFocusTo?: () => HTMLElement | null | undefined
}) {
  const t = useT()
  const uiDir = useLocaleDirection()
  // §L9.3 — a direction-aware CHARACTER from the shared table, never a transform
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const roleHelpId = useId()
  const qsTitleId = useId()
  const qsBodyId = useId()
  const { screenToFlowPosition, setViewport } = useReactFlow()
  const paneW = useRfStore((s) => s.width)
  const paneH = useRfStore((s) => s.height)
  const setLastImportBatch = useUiStore((s) => s.setLastImportBatch)

  const [step, setStep] = useState<Step>('tables')
  const [tables, setTables] = useState<DraftUI[]>([newDraftUI()])
  const [validation, setValidation] = useState<Validation | null>(null)
  // §DI17 -- once the input changes after a failed check, the recorded
  // problems are STALE: still listed (so the user keeps the context) but no
  // longer marked as active errors, until Next re-checks.
  const [validationStale, setValidationStale] = useState(false)
  // #615 item 5 — the tables' ids in the order the last check saw them: a
  // recorded problem's `tableIndex` is a position in THAT order, so it is read
  // back through the table's id, never through today's position
  const [validatedIds, setValidatedIds] = useState<string[]>([])
  const [placementKind, setPlacementKind] = useState<'none' | 'framePerTable' | 'existingFrame'>('none')
  const [existingFrameId, setExistingFrameId] = useState<string>('')
  const [commitError, setCommitError] = useState<{ code: CommitFailureCode; detail?: Record<string, unknown> } | null>(null)
  // #795 — the browser refused the room this Import needs, on the way to the review
  const [storageShort, setStorageShort] = useState(false)
  const frames = useFrameStore((s) => s.frames)
  // review P4 (#611) — a frame is named as the canvas and the Model list name it: its
  // own name, or the catalogue's default name with its number (an untitled frame read
  // "Group 1" in English in every language here). The same rule names the frame a
  // refusal for room quotes, which carries the frame's id, since an untitled frame's
  // label is ''. A shared helper for the three places that follow this rule is a
  // later refactoring (#611).
  const frameName = (f: { label: string; n: number }) => f.label || t('canvas.frame.defaultName', { n: f.n })
  const commitErrorFrameName = (detail: Record<string, unknown> | undefined): string => {
    const f = frames.find((x) => x.id === detail?.frameId)
    return f ? frameName(f) : String(detail?.frame ?? '')
  }
  // #619 follow-up — a refused result comes from the OPEN diagram (the table is
  // checked before): name its node and the problem, as the revision export does;
  // a problem with nothing to name keeps the general text
  const openDiagramProblemText = (detail: Record<string, unknown> | undefined): string => {
    const problem = detail?.problem ? contentProblemSentence(detail.problem as ContentProblem) : null
    return problem ? t('import.commitError.openDiagram', { problem }) : t('import.commitError.invalid-result-graph')
  }
  const commitDataImport = useGraphStore((s) => s.commitDataImport)
  // #823 — the tables the document already holds count towards its limit
  const storedTableCount = useDataImportStore((s) => s.tables.length)
  // #855 — the document's tables and nodes, for the Parameters left without a table
  const storedTables = useDataImportStore((s) => s.tables)
  const hostNodes = useGraphStore((s) => s.nodes)

  // §DI17 -- quick start open/closed. `forceQuickStart` is a per-open
  // override that never writes the persisted state.
  const qsCollapsed = useQuickStartStore((s) => s.collapsed)
  // the header toggle ends the per-open override; `reset()` (every close)
  // re-arms it for the next open
  const [qsOverrideEnded, setQsOverrideEnded] = useState(false)
  const qsExpanded = (forceQuickStart && !qsOverrideEnded) || !qsCollapsed
  const summaryRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<(HTMLDivElement | null)[]>([])
  const [focusSummaryTick, setFocusSummaryTick] = useState(0)

  // §DI17 -- "Use this example" asks for ONE card to be scrolled to and
  // focused, and the request carries the generation that made it.
  const focusReqRef = useRef<{ gen: number; idx: number } | null>(null)
  const focusGenRef = useRef(0)
  const [focusGen, setFocusGen] = useState(0)

  useEffect(() => {
    // the previous import's hint retires the moment the wizard opens again
    // (its trigger goes false) -- the next commit is no longer the "first"
    if (open) setLastImportBatch(null)
  }, [open, setLastImportBatch])

  // §DI17 -- after a failed check, move focus to the summary (screen readers
  // announce it; sighted users are scrolled to it)
  useEffect(() => {
    if (focusSummaryTick > 0) summaryRef.current?.focus()
  }, [focusSummaryTick])

  // §DI17 -- the card the example landed on is scrolled to and focused INSIDE
  // the commit that created or filled it.
  //
  // It must not be a `requestAnimationFrame` from the click handler. React
  // commits the new card synchronously inside the click, so between that
  // commit and the frame there is a window -- measured at 1.4-15 ms, and only
  // bounded by how busy the main thread is -- in which the user is looking at
  // a finished card and acting on it. Whatever they did was then undone: the
  // frame pulled focus out of the role select they had tabbed to, out of the
  // `role="alert"` summary a failed check had just announced, and, worst,
  // out of the data box mid-sentence, so the rest of what they typed went
  // into the table NAME (`a,b` stayed in the data, `1,2Items` became the
  // name). A layout effect runs inside that same commit, before paint, so
  // there is no window at all and nothing stale to cancel.
  //
  // The generation is what makes the no-op path work: reusing an existing
  // example card changes no state, so an effect keyed on `tables` alone would
  // never run.
  useLayoutEffect(() => {
    const req = focusReqRef.current
    if (!req || req.gen !== focusGenRef.current) return
    focusReqRef.current = null // consumed exactly once, StrictMode included
    const card = cardRefs.current[req.idx]
    if (!card) return
    // the card is the anchor -- name field, data box and count line together --
    // so the input must not scroll itself somewhere else afterwards
    card.scrollIntoView({ block: 'nearest' })
    card.querySelector<HTMLInputElement>('.import__nameField input')?.focus({ preventScroll: true })
  }, [tables, focusGen])

  const reset = () => {
    setStep('tables')
    setTables([newDraftUI()])
    setValidation(null)
    setValidatedIds([])
    setValidationStale(false)
    setPlacementKind('none')
    setExistingFrameId('')
    setCommitError(null)
    setStorageShort(false)
    setQsOverrideEnded(false)
  }
  // #423 (Lumi, 2026-10-31) — every way of closing gives the same result: the
  // draft is discarded and the next opening is a fresh one. The wizard stays
  // mounted while closed, so Escape (the dialog hook) must reset too.
  const close = () => {
    reset()
    onClose()
  }
  useDialogFocus(open, ref, close, returnFocusTo)

  if (!open) return null

  // every input change after a failed check marks it stale (§DI17)
  const touch = () => {
    if (validation && !validation.ok) setValidationStale(true)
  }
  const updateTable = (idx: number, patch: Partial<DraftUI>) => {
    touch()
    setTables((prev) => prev.map((ui, i) => (i === idx ? reparse({ ...ui, ...patch }) : ui)))
  }
  const updateDraft = (idx: number, patch: Partial<TableDraft>) => {
    touch()
    setTables((prev) => prev.map((ui, i) => (i === idx ? { ...ui, draft: { ...ui.draft, ...patch } } : ui)))
  }
  const setRole = (tableIdx: number, columnIdx: number, role: DraftColumnRole) => {
    touch()
    setTables((prev) =>
      prev.map((ui, i) => (i === tableIdx ? { ...ui, draft: setColumnRole(ui.draft, columnIdx, role) } : ui)),
    )
  }
  const setFkTarget = (tableIdx: number, columnIdx: number, refDraftId: string) => {
    touch()
    setTables((prev) =>
      prev.map((ui, i) => {
        if (i !== tableIdx) return ui
        const columns = ui.draft.columns.slice()
        columns[columnIdx] = { ...columns[columnIdx], refDraftId: refDraftId || undefined }
        return { ...ui, draft: { ...ui.draft, columns } }
      }),
    )
  }

  const addTable = () => {
    touch()
    setTables((prev) => [...prev, newDraftUI()])
  }
  const removeTable = (idx: number) => {
    touch()
    setTables((prev) => prev.filter((_, i) => i !== idx))
  }

  /** Ask for `idx` to be scrolled to and focused by the commit this render
   *  produces. Batched with the `setTables` beside it, so both land together. */
  const focusCard = (idx: number) => {
    focusGenRef.current += 1
    focusReqRef.current = { gen: focusGenRef.current, idx }
    setFocusGen(focusGenRef.current)
  }

  // §DI17 -- "Use this example" is IDEMPOTENT: an existing example card is
  // reused (focused), an empty card is filled in place, and only otherwise
  // is a new card added -- never past DI_TABLES_MAX, never over a card the
  // user already filled.
  const exampleIdx = tables.findIndex(isExampleCard)
  const emptyIdx = tables.findIndex((ui) => nameEmpty(ui) && dataEmpty(ui))
  const exampleBlocked = exampleIdx < 0 && emptyIdx < 0 && tables.length >= DI_TABLES_MAX
  const useExample = () => {
    if (exampleIdx >= 0) return focusCard(exampleIdx)
    touch()
    if (emptyIdx >= 0) {
      setTables((prev) => prev.map((ui, i) => (i === emptyIdx ? exampleDraftUI() : ui)))
      return focusCard(emptyIdx)
    }
    if (tables.length >= DI_TABLES_MAX) return
    setTables((prev) => [...prev, exampleDraftUI()])
    focusCard(tables.length)
  }

  const pickFile = (idx: number) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv,.tsv,.txt'
    input.style.display = 'none'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      input.remove()
      // #423 — a read the browser refuses is said in the card, never an unhandled rejection.
      // #830 — a file that is not UTF-8 is refused the same way: the card keeps its text and its preview.
      if (file)
        void readUploadedText(file).then((read) =>
          updateTable(idx, read.ok ? { pasteText: read.text, fileProblem: null } : { fileProblem: read.problem }),
        )
    })
    window.addEventListener('focus', () => setTimeout(() => input.remove(), 200), { once: true })
    document.body.appendChild(input)
    input.click()
  }

  const hasParseError = tables.some((ui) => ui.parseError !== null)
  // Neither `validateDrafts()` nor its downstream errors (e.g.
  // `missing-key-column`) mean anything before a table has BOTH a name and
  // some pasted/uploaded content -- with zero parsed columns, that error is
  // a DERIVED consequence of there being no data at all, not a real
  // configuration problem. Gate `Next` on this basic completeness so the
  // real validation is never run with a table that couldn't possibly pass
  // it yet.
  const hasIncompleteTable = tables.some((ui) => nameEmpty(ui) || dataEmpty(ui))

  // #823 — the limit is on the document: the tables it already holds count. Said
  // as soon as the cards here would take it past the limit, before anything is
  // typed into them, and checked again by `validateDrafts` and by the commit.
  const overDocumentLimit = tables.length <= DI_TABLES_MAX && overDocumentTableLimit(storedTableCount, tables.length)
  const documentLimitText = (existing: number, count: number): string =>
    t('import.issue.document-table-limit-exceeded', { existing, count, max: DI_TABLES_MAX })

  const runValidate = () => {
    if (hasParseError || hasIncompleteTable) return
    const result = validateDrafts(tables.map((ui) => ui.draft), storedTableCount)
    setValidation(result)
    setValidatedIds(tables.map((ui) => ui.draft.sourceTableId))
    setValidationStale(false)
    if (result.ok) setStep('placement')
    else setFocusSummaryTick((n) => n + 1)
  }

  /** where the Import puts what it makes: the canvas centre, or the chosen frame */
  const currentPlacement = (): PlacementChoice | null => {
    if (placementKind === 'none' || placementKind === 'framePerTable') {
      const rect = document.querySelector('.canvas')?.getBoundingClientRect()
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
      const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
      return { kind: placementKind, origin: screenToFlowPosition({ x, y }) }
    }
    return existingFrameId ? { kind: 'existingFrame', frameId: existingFrameId } : null
  }

  // #795 — on the way to the review: is it certain that this browser has no
  // room left for the diagram with this Import? Asked once, here; a warning
  // only when the browser refused the probe (`importStorageShort`), never a
  // word when it fitted, since that is no promise of a save.
  const toReview = () => {
    const placement = currentPlacement()
    setStorageShort(validation?.ok && placement ? importStorageShort(validation.plan, placement) : false)
    setStep('review')
  }

  const commit = () => {
    if (!validation?.ok) return
    const placement = currentPlacement()
    if (!placement) return
    const result = commitDataImport(validation.plan, placement)
    if (!result.ok) {
      if (result.reason === 'locked') return // #334 — disabled while locked; nothing to show
      setCommitError({ code: result.reason, detail: result.detail })
      return
    }
    // §DI17 -- post-commit view: select ONLY the first Parameter (O(1),
    // whatever the batch size), frame the created area inside the usable
    // canvas, and arm the one-shot hint.
    const created = result.createdNodes
    if (created.length > 0) {
      useGraphStore.getState().setSelection(created[0].id, null)
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const n of created) {
        // one pass over the created nodes -- positions + the fixed node
        // footprint, no DOM measurement (fresh nodes are unmeasured anyway).
        // The footprint starts at the node's corner, but its outside name
        // is centred under the 56 px cell and up to 136 px wide
        // (nodeStructure.css), so it reaches NAME_OVERHANG further left
        // (measured 2026-10-20 at 1280 x 800: the first name began 12 px
        // under the left list); right and below, the footprint holds it
        if (n.position.x - NAME_OVERHANG < minX) minX = n.position.x - NAME_OVERHANG
        if (n.position.y < minY) minY = n.position.y
        if (n.position.x + NODE_W > maxX) maxX = n.position.x + NODE_W
        if (n.position.y + NODE_H > maxY) maxY = n.position.y + NODE_H
      }
      const vp = viewportForRect(
        { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        { width: paneW, height: paneH },
        canvasFitInsets(IMPORT_HINT_INSET_TOP),
        { floor: IMPORT_FIT_FLOOR, ceil: IMPORT_FIT_CEIL },
      )
      if (vp) setViewport(vp, { duration: 0 })
      setLastImportBatch({ count: created.length, firstId: created[0].id, tables: validation.plan.tables.map((tb) => tb.label) })
    }
    useQuickStartStore.getState().markFirstSuccess()
    close()
  }

  // -- issue text ---------------------------------------------------------

  const issueText = (issue: Issue): string => {
    // §DI17 -- a user cell shown inside a message is display-formatted
    // (length-capped, control characters made visible); `detail.value`
    // itself stays raw.
    const detail = { ...(issue.detail ?? {}) } as Record<string, string | number>
    // The copy is what is rendered; `issue.detail` is untouched, so nothing
    // stored, digested or exported sees the isolate.
    if (typeof detail.value === 'string')
      detail.value = isolateAuto(formatCellValueForDisplay(detail.value))
    const desc = t(ISSUE_KEY[issue.code], detail)
    if (issue.tableIndex < 0) return desc
    // the location prefix is `issueText.ts`, shared with the refresh wizard
    // since review P3: the same words and the same row count
    const ui = tables[issue.tableIndex]
    const loc = issueLocationText(t, {
      table: ui?.draft.label || `#${issue.tableIndex + 1}`,
      headerRowIndex: ui?.draft.headerRowIndex ?? 1,
      rowIndex: issue.rowIndex,
      columnIndex: issue.columnIndex,
      header: typeof issue.detail?.header === 'string' ? issue.detail.header : null,
    })
    return `${loc}: ${desc}`
  }

  // §DI17 -- inline error bookkeeping for the input step
  // #615 item 5 — each recorded problem placed by its table's id: a removed
  // table's problems are gone, and the others follow their table to its card
  // now (they were matched by position, so a removal moved them onto the next
  // card, written with that card's name). The check itself is unchanged.
  const errors = (validation && !validation.ok ? validation.errors : []).flatMap((e) => {
    if (e.tableIndex < 0) return [e]
    const now = tables.findIndex((ui) => ui.draft.sourceTableId === validatedIds[e.tableIndex])
    return now < 0 ? [] : [{ ...e, tableIndex: now }]
  })
  const activeErrors = validationStale ? [] : errors
  const badCells = new Set(activeErrors.filter((e) => e.columnIndex !== undefined).map((e) => `${e.tableIndex}:${e.rowIndex ?? 'h'}:${e.columnIndex}`))
  const errorTableCount = new Set(errors.map((e) => e.tableIndex)).size
  const cellId = (ti: number, ri: number | 'h', ci: number) => `import-cell-${ti}-${ri}-${ci}`
  const jumpTo = (issue: Issue) => {
    const ti = issue.tableIndex
    if (ti < 0) return
    const target =
      issue.columnIndex !== undefined
        ? document.getElementById(cellId(ti, issue.rowIndex ?? 'h', issue.columnIndex))
        : null
    const el = target ?? cardRefs.current[ti]?.querySelector<HTMLElement>('.import__paste') ?? null
    el?.scrollIntoView({ block: 'nearest' })
    el?.focus()
  }

  // -- counts (all from the ONE plan summary once validated) ---------------
  const planSummary = validation?.ok ? summarizeImportPlan(validation.plan, placementKind) : null
  // #855 — Parameters that name a table not in this document, against what this
  // import makes: a same-name sentence only on a row-key-and-name match, else the
  // plain fact for a row-key match, else nothing
  const unlinked =
    step === 'review' && validation?.ok && planSummary
      ? unlinkedAgainstImport(
          hostNodes,
          storedTables,
          planSummary.cells.map((cell) => ({ sourceKey: cell.row.sourceKey, label: cellLabel(validation.plan.tables, cell) })),
        )
      : null

  if (import.meta.env.DEV) crashInRender('dialog-self')
  return (
    <DialogScrim onMouseDown={close}>
      <div
        ref={ref}
        className="mcdlg mcdlg--dataimport"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mcdlg__head">
          <span id={titleId}>{t('import.title')}</span>
        </div>
        {import.meta.env.DEV ? <CrashProbe at="dialog" /> : null}
        <div className="mcdlg__body">
          {step === 'tables' && (
            <div className="import__tables">
              {/* §DI17 -- quick start */}
              <section className="import__quickstart" aria-labelledby={qsTitleId}>
                <button
                  type="button"
                  className="import__quickstartToggle"
                  aria-expanded={qsExpanded}
                  aria-controls={qsBodyId}
                  aria-label={t('import.qs.toggleAria')}
                  onClick={() => {
                    setQsOverrideEnded(true)
                    useQuickStartStore.getState().setCollapsed(qsExpanded)
                  }}
                >
                  <span id={qsTitleId}>{t('import.qs.title')}</span>
                  {qsExpanded ? <Icon name="chevron-down" /> : <ArrowIcon unit="submenu" />}
                </button>
                <div id={qsBodyId} className="import__quickstartBody" hidden={!qsExpanded}>
                  <p className="import__quickstartLead">{t('import.qs.lead')}</p>
                  <p>{t('import.qs.body')}</p>
                  <p className="import__quickstartHeading">{t('import.qs.exampleHeading')}</p>
                  <pre className="import__example" dir="ltr">{EXAMPLE_CSV}</pre>
                  {/* prose in the reader's direction: its column names are
                      Latin and open the sentence, so the chrome's plaintext
                      rule would read it ltr in an rtl locale (§L9.2) */}
                  <p className="import__quickstartMapping" dir={uiDir}>
                    {t('import.qs.mapping', {
                      key: t('import.role.key'),
                      label: t('import.role.label'),
                      number: t('import.role.number'),
                    })}
                  </p>
                  <p className="import__quickstartResult">{t('import.qs.result')}</p>
                  <div className="import__quickstartActions">
                    <button
                      type="button"
                      className="btn btn--sm btn--primary"
                      disabled={exampleBlocked}
                      title={exampleBlocked ? t('import.qs.tableLimit', { max: DI_TABLES_MAX }) : undefined}
                      onClick={useExample}
                    >
                      {t('import.qs.useExample')}
                    </button>
                    <button type="button" className="btn btn--sm" onClick={downloadSampleCsv}>
                      {t('import.qs.download')}
                    </button>
                    <a
                      className="import__guideLink"
                      href={IMPORT_GUIDE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('import.qs.fullGuideAria')}
                    >
                      {t('import.qs.fullGuide')} <ArrowIcon unit="external-link" className="menu__ext" />
                    </a>
                  </div>
                  <details>
                    <summary>{t('import.qs.sources.summary')}</summary>
                    <p>{t('import.qs.sources.sheets')}</p>
                    <p>{t('import.qs.sources.excel')}</p>
                    <p>{t('import.qs.sources.privacy')}</p>
                  </details>
                  <details>
                    <summary>{t('import.qs.notImported.summary')}</summary>
                    <p>{t('import.qs.notImported.formulas')}</p>
                    <p>{t('import.qs.notImported.list')}</p>
                    <p>{t('import.qs.limits', { tables: DI_TABLES_MAX, columns: DI_COLUMNS_MAX, rows: DI_ROWS_MAX })}</p>
                  </details>
                </div>
              </section>

              {/* §DI17 -- the shared role help, rendered ONCE; every role
                  select points at its role's line via aria-describedby */}
              <div className="import__roleHelp" id={roleHelpId}>
                <span className="import__roleHelpTitle">{t('import.roleHelp.title')}</span>
                <dl>
                  {ROLE_HELP_ORDER.map((role) => (
                    <div key={role} id={`${roleHelpId}-${role}`}>
                      <dt>{t(ROLE_LABEL_KEY[role])}</dt>
                      <dd>{t(ROLE_HELP_KEY[role])}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {/* §DI17 -- inline validation summary (no separate step) */}
              {errors.length > 0 && (
                <div
                  ref={summaryRef}
                  tabIndex={-1}
                  role={validationStale ? undefined : 'alert'}
                  className={`import__issueSummary${validationStale ? ' is-stale' : ''}`}
                >
                  {validationStale ? t('import.issueSummaryStale') : t('import.issueSummary', { n: errors.length, m: Math.max(1, errorTableCount) })}
                  {errors.some((e) => e.tableIndex < 0) && (
                    <ul className={`import__issues${validationStale ? ' is-stale' : ''}`}>
                      {errors
                        .filter((e) => e.tableIndex < 0)
                        .map((issue, i) => (
                          <li key={i}>{issueText(issue)}</li>
                        ))}
                    </ul>
                  )}
                </div>
              )}

              {overDocumentLimit && (
                <p className="import__error" role="status" data-import-notice="document-table-limit">
                  {documentLimitText(storedTableCount, tables.length)}
                </p>
              )}

              {tables.map((ui, ti) => {
                const counts = previewDraftCounts(ui.draft)
                const tableErrors = errors.filter((e) => e.tableIndex === ti)
                const keyText =
                  counts.keyCount === 1 && counts.keyHeader !== null
                    ? t('import.status.key', { header: isolateAuto(counts.keyHeader) })
                    : counts.keyCount === 0
                      ? t('import.status.keyNone')
                      : t('import.status.keyMany', { n: counts.keyCount })
                return (
                  <div
                    className="import__table"
                    // #615 item 5 — keyed by the table, not its position
                    key={ui.draft.sourceTableId}
                    ref={(el) => {
                      cardRefs.current[ti] = el
                    }}
                  >
                    <div className="import__tableHead">
                      <label className="import__nameField">
                        <span className="import__nameLabel">{t('import.tableName')}</span>
                        <input dir="auto" type="text" value={ui.draft.label} onChange={(e) => updateDraft(ti, { label: e.target.value })} />
                      </label>
                      {tables.length > 1 && (
                        <button type="button" className="btn btn--sm" onClick={() => removeTable(ti)}>
                          {t('import.removeTable')}
                        </button>
                      )}
                    </div>
                    {nameEmpty(ui) && <p className="import__error">{t('import.tableNameRequired')}</p>}
                    <textarea dir="auto"
                      className="import__paste"
                      placeholder={t('import.pastePlaceholder')}
                      aria-label={t('import.pasteAria')}
                      value={ui.pasteText}
                      onChange={(e) => updateTable(ti, { pasteText: e.target.value, fileProblem: null })}
                      rows={4}
                    />
                    {dataEmpty(ui) && <p className="import__error">{t('import.pasteDataRequired')}</p>}
                    <div className="import__settingsGroup">
                      <button type="button" className="btn btn--sm" onClick={() => pickFile(ti)}>
                        {t('import.uploadFile')}
                      </button>
                      <label>
                        {t('import.delimiter')}
                        <select
                          value={ui.delimiterAuto ? 'auto' : ui.delimiter}
                          onChange={(e) =>
                            updateTable(
                              ti,
                              e.target.value === 'auto'
                                ? { delimiterAuto: true }
                                : { delimiterAuto: false, delimiter: e.target.value as ',' | '\t' },
                            )
                          }
                        >
                          <option value="auto">{t('import.delimiterAuto')}</option>
                          <option value=",">{t('import.delimiterComma')}</option>
                          <option value={'\t'}>{t('import.delimiterTab')}</option>
                        </select>
                      </label>
                      <label>
                        {t('import.headerRow')}
                        {/* #615 item 1 — set on Enter or on leaving the field, never per
                            key: a blank no longer snaps to 1 (so 2 → cleared → 3 read
                            13), and no key on the way reparses the paste, which resets
                            the roles when the header row's cell count differs. A
                            confirmed row of another cell count still resets them. */}
                        <DraftNumberInput
                          min={1}
                          value={ui.draft.headerRowIndex}
                          allowEmpty={false}
                          commitOnConfirm
                          valid={(n) => Number.isInteger(n) && n >= 1}
                          onCommit={(n) => {
                            if (n == null) return
                            updateDraft(ti, { headerRowIndex: n })
                            updateTable(ti, {})
                          }}
                        />
                      </label>
                      <label>
                        {t('import.ignoreLastRows')}
                        <DraftNumberInput
                          min={0}
                          value={ui.draft.ignoreLastNRows}
                          allowEmpty={false}
                          commitOnConfirm
                          valid={(n) => Number.isInteger(n) && n >= 0}
                          onCommit={(n) => {
                            if (n != null) updateDraft(ti, { ignoreLastNRows: n })
                          }}
                        />
                      </label>
                    </div>
                    {ui.fileProblem && (
                      <p className="import__error" role="alert" data-import-file-error={ui.fileProblem}>
                        {ui.fileProblem === 'read' ? t('import.fileReadFailed') : t('import.fileNotUtf8')}
                      </p>
                    )}
                    {ui.parseError && (
                      <p className="import__error">
                        {t('import.parseError', {
                          kind: t(PARSE_ERROR_KIND_KEY[ui.parseError.kind]),
                          line: ui.parseError.line,
                          column: ui.parseError.column,
                        })}
                      </p>
                    )}
                    {tableErrors.length > 0 && (
                      <ul className={`import__issues${validationStale ? ' is-stale' : ''}`}>
                        {tableErrors.map((issue, i) => (
                          <li key={i}>
                            <button type="button" className="import__issueLink" title={t('import.issueJump')} onClick={() => jumpTo(issue)}>
                              {issueText(issue)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {/* #423 — not the last good table beside a parse error */}
                    {!ui.parseError && ui.draft.columns.length > 0 && (
                      <>
                        <table className="import__preview">
                          <thead>
                            <tr>
                              {ui.draft.columns.map((c, ci) => {
                                const bad = badCells.has(`${ti}:h:${ci}`)
                                return (
                                  <th
                                    key={ci}
                                    id={cellId(ti, 'h', ci)}
                                    tabIndex={-1}
                                    className={bad ? 'is-bad' : undefined}
                                    aria-invalid={bad ? true : undefined}
                                  >
                                    <div dir="auto">{c.header}</div>
                                    <select
                                      value={c.role}
                                      aria-label={t('import.roleAria', { header: c.header })}
                                      aria-describedby={`${roleHelpId}-${c.role}`}
                                      onChange={(e) => setRole(ti, ci, e.target.value as DraftColumnRole)}
                                    >
                                      {ROLE_OPTIONS.map((r) => (
                                        <option key={r} value={r}>
                                          {t(ROLE_LABEL_KEY[r])}
                                        </option>
                                      ))}
                                    </select>
                                    {c.role === 'foreignKey' && (
                                      <select value={c.refDraftId ?? ''} onChange={(e) => setFkTarget(ti, ci, e.target.value)}>
                                        <option value="">{t('import.selectTable')}</option>
                                        {tables
                                          .filter((_, oi) => oi !== ti)
                                          .map((other) => (
                                            <option key={other.draft.sourceTableId} value={other.draft.sourceTableId}>
                                              {other.draft.label || t('import.tableName')}
                                            </option>
                                          ))}
                                      </select>
                                    )}
                                  </th>
                                )
                              })}
                            </tr>
                            {ui.draft.columns.filter((c) => c.role === 'foreignKey').length >= 2 && (
                              <tr>
                                <th colSpan={ui.draft.columns.length}>
                                  {t('import.groupBy')}
                                  <select
                                    value={ui.draft.groupByColumnIndex ?? ''}
                                    onChange={(e) => updateDraft(ti, { groupByColumnIndex: e.target.value === '' ? undefined : Number(e.target.value) })}
                                  >
                                    <option value="">{t('import.selectColumn')}</option>
                                    {ui.draft.columns.map((c, ci) =>
                                      c.role === 'foreignKey' ? (
                                        <option key={ci} value={ci}>
                                          {c.header}
                                        </option>
                                      ) : null,
                                    )}
                                  </select>
                                </th>
                              </tr>
                            )}
                          </thead>
                          <tbody>
                            {ui.draft.parsedRows
                              .slice(ui.draft.headerRowIndex, ui.draft.headerRowIndex + 10)
                              .map((row, ri) => (
                                <tr key={ri}>
                                  {ui.draft.columns.map((_, ci) => {
                                    const bad = badCells.has(`${ti}:${ri}:${ci}`)
                                    return (
                                      <td
                                        key={ci}
                                        id={cellId(ti, ri, ci)}
                                        tabIndex={-1}
                                        className={bad ? 'is-bad' : undefined}
                                        aria-invalid={bad ? true : undefined}
                                        dir="auto"
                                      >
                                        {row[ci]}
                                      </td>
                                    )
                                  })}
                                </tr>
                              ))}
                          </tbody>
                        </table>
                        {/* §DI17 -- the per-table count line */}
                        <p className={`import__status${counts.keyCount === 1 ? '' : ' is-warn'}`}>
                          {keyText} · {t('import.status.counts', { cols: counts.numberColumns, rows: counts.rows, n: counts.parameters })}
                        </p>
                      </>
                    )}
                  </div>
                )
              })}
              <div className="import__tablesFoot">
                <button type="button" className="btn btn--sm import__addTable" onClick={addTable}>
                  {t('import.addTable')}
                </button>
                <details className="import__linkTables">
                  <summary>{t('import.linkTables.summary')}</summary>
                  <p>{t('import.linkTables.body')}</p>
                </details>
              </div>
              {hasParseError && <p className="import__error">{t('import.parseErrorsBlockValidation')}</p>}
            </div>
          )}

          {step === 'placement' && validation?.ok && planSummary && (
            <div className="import__placement">
              {validation.warnings.length > 0 && (
                <div className="import__warning">
                  <p>{t('import.warningsFound', { n: validation.warnings.length })}</p>
                  <ul>
                    {validation.warnings.map((issue, i) => (
                      <li key={i}>{issueText(issue)}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="import__placementHelp">{t('import.placement.frameHelp')}</p>
              <label>
                <input type="radio" checked={placementKind === 'none'} onChange={() => setPlacementKind('none')} />
                <span>
                  {t('import.placement.none')}
                  <span className="import__placementResult">{t('import.placement.noneResult', { n: planSummary.totalParameters })}</span>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  checked={placementKind === 'framePerTable'}
                  onChange={() => setPlacementKind('framePerTable')}
                />
                <span>
                  {t('import.placement.framePerTable')}
                  <span className="import__placementResult">
                    {t('import.placement.framePerTableResult', {
                      n: summarizeImportPlan(validation.plan, 'framePerTable').framesToCreate,
                    })}
                  </span>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  checked={placementKind === 'existingFrame'}
                  onChange={() => setPlacementKind('existingFrame')}
                  disabled={frames.length === 0}
                />
                <span>
                  {t('import.placement.existingFrame')}
                  {frames.length === 0 && <span className="import__placementResult">{t('import.placement.noFramesYet')}</span>}
                </span>
              </label>
              {placementKind === 'existingFrame' && (
                <select value={existingFrameId} onChange={(e) => setExistingFrameId(e.target.value)}>
                  <option value="">{t('import.selectFrame')}</option>
                  {frames.map((f) => (
                    <option key={f.id} value={f.id}>
                      {frameName(f)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {step === 'review' && validation?.ok && planSummary && (
            <div className="import__review">
              <p>
                {t('import.summary', {
                  tables: planSummary.totalTables,
                  parameters: planSummary.totalParameters,
                })}
              </p>
              <table className="import__reviewTable">
                <thead>
                  <tr>
                    <th>{t('import.review.col.table')}</th>
                    <th className="num">{t('import.review.col.rows')}</th>
                    <th className="num">{t('import.review.col.numberColumns')}</th>
                    <th className="num">{t('import.review.col.parameters')}</th>
                    <th className="num">{t('import.review.col.frames')}</th>
                  </tr>
                </thead>
                <tbody>
                  {planSummary.tables.map((tb) => (
                    <tr key={tb.sourceTableId}>
                      <td dir="auto">{tb.label}</td>
                      <td className="num" dir="ltr">{tb.rows}</td>
                      <td className="num" dir="ltr">{tb.numberColumns}</td>
                      <td className="num">{tb.lookupOnly ? t('import.review.lookupOnly') : tb.parameters}</td>
                      <td className="num" dir="ltr">{tb.frames}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>{t('import.review.total')}</td>
                    <td className="num" />
                    <td className="num" />
                    <td className="num import__reviewTotal" dir="ltr">{planSummary.totalParameters}</td>
                    <td className="num" dir="ltr">{planSummary.framesToCreate}</td>
                  </tr>
                </tfoot>
              </table>
              {planSummary.cells.length > 0 && (
                <div className="import__labelsPreview">
                  {t('import.review.labelsPreview')}
                  <ul>
                    {planSummary.cells.slice(0, 3).map((cell, i) => {
                      // §L9.3 - three independent user strings, each isolated. The
                      // separators stay VISIBLE to assistive technology: this <li>
                      // has no role and no aria-label, so its text content is what
                      // is read, and hiding them would run the three values together.
                      const parts = cellLabelParts(validation.plan.tables, cell)
                      return (
                        <li key={i}>
                          <bdi dir="auto">{parts.table}</bdi>
                          {CELL_LABEL_SEP}
                          <bdi dir="auto">{parts.row}</bdi>
                          {CELL_LABEL_SEP}
                          <bdi dir="auto">{parts.header}</bdi>
                        </li>
                      )
                    })}
                    {planSummary.cells.length > 3 && <li>{t('import.review.more', { n: planSummary.cells.length - 3 })}</li>}
                  </ul>
                </div>
              )}
              {unlinked && unlinked.sameName > 0 && (
                <p className="import__warning" data-import-unlinked="same-name">
                  {t('import.review.unlinkedSameName', { count: unlinked.sameName })}
                </p>
              )}
              {unlinked && unlinked.keyOnly > 0 && (
                <p className="import__warning" data-import-unlinked="key-only">
                  {t('import.review.unlinkedKeyOnly', { count: unlinked.keyOnly })}
                </p>
              )}
              {storageShort && (
                <p className="import__warning import__warning--storage" role="status">
                  {t('import.review.storageShort')}
                </p>
              )}
              {commitError && (
                <p className="import__error">
                  {/* review I2 — the two names a commit failure quotes (the table's,
                      the frame's) are the user's own, so they are isolated here; the
                      detail object used to be passed through whole, which no argument
                      checker could read */}
                  {commitError.code === 'invalid-result-graph'
                    ? openDiagramProblemText(commitError.detail)
                    : commitError.code === 'document-table-limit-exceeded'
                      ? documentLimitText(Number(commitError.detail?.existing ?? 0), Number(commitError.detail?.count ?? 0))
                      : t(COMMIT_ERROR_KEY[commitError.code], {
                        table: isolateAuto(String(commitError.detail?.table ?? '')),
                        frame: isolateAuto(commitErrorFrameName(commitError.detail)),
                      })}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="mcdlg__foot">
          <button type="button" className="btn" onClick={close}>
            {t('dialog.cancel')}
          </button>
          {step === 'tables' && (
            <button type="button" className="btn btn--primary" disabled={hasParseError || hasIncompleteTable} onClick={runValidate}>
              {t('import.next')}
            </button>
          )}
          {step === 'placement' && (
            <>
              <button type="button" className="btn" onClick={() => setStep('tables')}>
                {t('import.back')}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={placementKind === 'existingFrame' && !existingFrameId}
                onClick={toReview}
              >
                {t('import.next')}
              </button>
            </>
          )}
          {step === 'review' && (
            <>
              <button type="button" className="btn" onClick={() => setStep('placement')}>
                {t('import.back')}
              </button>
              <button type="button" className="btn btn--primary" onClick={commit}>
                {t('import.commit')}
              </button>
            </>
          )}
        </div>
      </div>
    </DialogScrim>
  )
}
