import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../i18n'
import { DI_ROWS_MAX, DI_TABLES_MAX, type StoredRecordRead } from '../model/serialize'
import { storageSession } from '../storage/storagePort'
import { downloadText, savedDiagramFileName } from '../ui/download'
import { ConfirmDialog } from './ConfirmDialog'
import { OverLimitLists } from './OverLimitLists'

// #420 item (3) — the recovery screen: drawn by the boot module (`src/main.tsx`)
// INSTEAD of the app when the personal session's saved diagram cannot be read,
// or when storage cannot be read at all. Like the storage gate it imports no
// store, so while it is on screen nothing exists that could write: no autosave,
// no New / Template / import, no share link (the address keeps it). The record
// is also held at the storage port (`storageSession.holdWork`), so a write that
// somehow ran would be refused and reported, not silently done.
//
// Choices (Lumi, 2026-10-31):
//  - Download the saved diagram — the exact stored text; never deletes;
//  - Try again — reads the record again in place; readable ⇒ the app starts
//    with it, still unreadable ⇒ the screen stays and says so;
//  - Continue in a temporary session — the app starts in memory; the saved
//    diagram stays as it is (switching back to personal reads it again first);
//  - Discard the saved diagram — only after its own confirmation;
//  - for a diagram a newer version wrote: Reopen the app (a reload may bring
//    that version).
// Storage that cannot be read at all gets Try again and the temporary session
// only: there is nothing to download or discard.
//
// #898 (Lumi, 2026-12-14) — a saved diagram that reads, but that this tab's last
// start stopped on a render error before the app was drawn (`did-not-open`, from
// the boot module): the same choices as an unreadable one, so the error does not
// come back at every start. Try again opens it again.
//
// issue #823 (Lumi, 2026-12-08) — a saved diagram that READS, but holds more
// imported tables than a document keeps, comes here too (`over-limit`). Opened
// as it was, the tables past the limit were left out and the next save removed
// them from the browser, without a word. The screen names how many it holds,
// the tables that would be left out and the Parameters made from them, keeps
// Download and the temporary session, and adds one choice: open without the
// last tables — behind its own confirmation, which shows the same names again.
// Those Parameters are not touched: they keep their values and the id of the
// table they came from. There is no Try again here: the record reads the same
// every time, and a change from another tab arrives by itself.

export type RecoveryOutcome = 'start' | 'temporary'

type Props = {
  /** what boot read: an unreadable record, or a read the browser refused */
  initial: Extract<StoredRecordRead, { kind: 'unreadable' | 'read-failed' }>
  /** read the record again (the boot module's reader) */
  reread: () => StoredRecordRead
  /** #420 review — remove the held record ONLY if it is still exactly
   *  `expected` (the text this screen showed): `null` when removed, otherwise
   *  what is there now, untouched (another tab may have saved meanwhile).
   *  Throws what the browser throws. */
  discardIfUnchanged: (expected: string) => StoredRecordRead | null
  /** #823 — accept the over-limit record for opening without the tables past
   *  the limit, ONLY if it is still exactly `expected`: `null` when accepted,
   *  otherwise what is there now, with nothing accepted. Writes nothing. */
  openWithoutExtraIfUnchanged: (expected: string) => StoredRecordRead | null
  onDone: (outcome: RecoveryOutcome) => void
}

export function RecoveryScreen({ initial, reread, discardIfUnchanged, openWithoutExtraIfUnchanged, onDone }: Props) {
  const t = useT()
  // what the record is NOW, as far as this screen knows: the boot read, then
  // every re-read (another tab may make it readable, or remove it)
  const [read, setRead] = useState<StoredRecordRead>(initial)
  const [stillUnreadable, setStillUnreadable] = useState(false)
  const [changed, setChanged] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmOpenWithout, setConfirmOpenWithout] = useState(false)
  const [discardFailed, setDiscardFailed] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const leadId = useId()

  const unreadable = read.kind === 'unreadable' ? read : null
  /** #823 — set when the record reads but holds more tables than a document keeps */
  const overLimit = unreadable?.overLimit ?? null
  /** #853 — over the row limit alone: the screen speaks of rows, not tables */
  const rowsOnly = overLimit !== null && overLimit.tables.length === 0
  /** #853, review of #890 — over both limits: the lead, the button and the
   *  confirmation say the tables AND the rows are left out, before it is confirmed */
  const bothOver = overLimit !== null && overLimit.tables.length > 0 && overLimit.rows.length > 0
  // #420 review — what the screen shows; `readable` / `gone` only after another
  // tab changed the record while the screen was open
  // #898 — a record that reads, which this tab's last start could not draw (a render error before the app was
  // drawn): the same choices; Try again opens it again
  const didNotOpen = unreadable?.reason === 'did-not-open'
  const state = unreadable
    ? overLimit
      ? 'over-limit'
      : didNotOpen
        ? 'did-not-open'
        : 'unreadable'
    : read.kind === 'read-failed'
      ? 'storage-error'
      : read.kind === 'ok'
        ? 'readable'
        : 'gone'

  // focus on the heading, as on the storage gate: the explanation is read
  // first and no choice is favoured
  useEffect(() => {
    headingRef.current?.focus({ focusVisible: false })
  }, [state])

  const tryAgain = () => {
    if (didNotOpen) {
      // #898 — the person chose to open it again; should it fail again, the error screen comes again
      onDone('start')
      return
    }
    const r = reread()
    if (r.kind === 'ok' || r.kind === 'none') {
      onDone('start')
      return
    }
    setRead(r)
    setChanged(false)
    // an over-limit record is not one that "still could not be read"
    setStillUnreadable(!(r.kind === 'unreadable' && r.overLimit))
  }

  /** #420 review — the record is no longer what this screen showed: show what
   *  is there NOW. Still unreadable (other text) or a refused read: that state,
   *  with the "it changed" note. Readable now, or gone: that state too —
   *  Download / Discard disappear, and Try again starts the app with it (or
   *  as a first run). Nothing is started or removed behind the person's back. */
  const showChanged = (now: StoredRecordRead) => {
    // a confirmation was for the record as it WAS shown
    setConfirmDiscard(false)
    setConfirmOpenWithout(false)
    setRead(now)
    setStillUnreadable(false)
    setChanged(now.kind === 'unreadable' || now.kind === 'read-failed')
  }

  /** the text this screen is about, or null when it shows another state */
  const shownText = read.kind === 'unreadable' ? read.text : null

  // another tab writing the record while this screen is open: update at once
  useEffect(
    () =>
      storageSession.onOtherTabWorkChange(() => {
        const now = reread()
        if (now.kind === 'unreadable' && now.text === shownText) return
        showChanged(now)
      }),
    [shownText, reread],
  )

  const download = () => {
    if (shownText === null) return
    // the file is what is stored NOW, and only if it is still what the screen
    // shows; otherwise the screen catches up first
    const now = reread()
    if (now.kind !== 'unreadable' || now.text !== shownText) {
      showChanged(now)
      return
    }
    downloadText(now.text, savedDiagramFileName())
  }

  const doDiscard = () => {
    setConfirmDiscard(false)
    if (shownText === null) return
    let now: StoredRecordRead | null
    try {
      now = discardIfUnchanged(shownText)
    } catch {
      setDiscardFailed(true)
      return
    }
    if (now === null) {
      onDone('start')
      return
    }
    showChanged(now) // nothing was deleted: the record changed after it was shown
  }

  /** #823 — the confirmed "open without the last tables": only for the record
   *  the confirmation showed. Changed meanwhile ⇒ nothing is opened, and the
   *  screen shows what is there now. */
  const doOpenWithout = () => {
    setConfirmOpenWithout(false)
    if (shownText === null) return
    const now = openWithoutExtraIfUnchanged(shownText)
    if (now === null) {
      onDone('start')
      return
    }
    showChanged(now)
  }

  const TITLE = {
    unreadable: 'recovery.title',
    'did-not-open': 'recovery.didNotOpen.title',
    'over-limit': 'recovery.overLimit.title',
    'storage-error': 'recovery.storageError.title',
    readable: 'recovery.changedTitle',
    gone: 'recovery.changedTitle',
  } as const
  const LEAD = {
    unreadable: 'recovery.body',
    'did-not-open': 'recovery.didNotOpen.body',
    'storage-error': 'recovery.storageError.body',
    readable: 'recovery.nowReadable',
    gone: 'recovery.nowGone',
  } as const

  return (
    <main className="gate recovery" data-recovery={state}>
      <section className="gate__card" aria-labelledby={titleId} aria-describedby={leadId}>
        <h1 id={titleId} className="gate__title" ref={headingRef} tabIndex={-1}>
          {t(rowsOnly ? 'recovery.overLimit.rows.title' : TITLE[state])}
        </h1>
        <p id={leadId} className="gate__lead">
          {overLimit
            ? rowsOnly
              ? t('recovery.overLimit.rows.body', { max: DI_ROWS_MAX })
              : bothOver
                ? t('recovery.overLimit.both.body', { total: overLimit.total, max: DI_TABLES_MAX, rowsMax: DI_ROWS_MAX })
                : t('recovery.overLimit.body', { total: overLimit.total, max: DI_TABLES_MAX })
            : state !== 'over-limit'
              ? t(LEAD[state])
              : null}
        </p>
        {overLimit ? <OverLimitLists over={overLimit} /> : null}
        {unreadable?.newer ? <p className="gate__note" data-recovery-note="newer">{t('recovery.newer')}</p> : null}
        {stillUnreadable ? (
          <p className="gate__note" role="status" data-recovery-note="still">
            {t('recovery.stillUnreadable')}
          </p>
        ) : null}
        {changed ? (
          <p className="gate__note" role="status" data-recovery-note="changed">
            {/* #823 review — the over-limit screen has no Try again, so its note does not name one */}
            {t(overLimit ? 'recovery.overLimit.changed' : 'recovery.changed')}
          </p>
        ) : null}
        {discardFailed ? (
          <p className="gate__note" role="alert" data-recovery-note="discard-failed">
            {t('recovery.discard.failed')}
          </p>
        ) : null}

        <div className="recovery__actions">
          {unreadable ? (
            <button type="button" className="btn gate__btn" onClick={download}>
              {t('recovery.download')}
            </button>
          ) : null}
          {overLimit ? (
            <button type="button" className="btn gate__btn" data-recovery-action="open-without" onClick={() => setConfirmOpenWithout(true)}>
              {rowsOnly
                ? t('recovery.overLimit.rows.open')
                : bothOver
                  ? t('recovery.overLimit.both.open', { count: overLimit.tables.length })
                  : t('recovery.overLimit.open', { count: overLimit.tables.length })}
            </button>
          ) : (
            <button type="button" className="btn gate__btn" onClick={tryAgain}>
              {t('recovery.retry')}
            </button>
          )}
          {unreadable?.newer ? (
            <button type="button" className="btn gate__btn" onClick={() => location.reload()}>
              {t('recovery.reopen')}
            </button>
          ) : null}
          <button type="button" className="btn gate__btn" onClick={() => onDone('temporary')}>
            {t('recovery.temporary')}
          </button>
          {unreadable ? (
            <button type="button" className="btn gate__btn" onClick={() => setConfirmDiscard(true)}>
              {t('recovery.discard')}
            </button>
          ) : null}
        </div>
        {/* "leaves the saved diagram as it is": not said when there is none */}
        {state !== 'gone' ? <p className="gate__sub">{t('recovery.temporary.sub')}</p> : null}
      </section>
      <ConfirmDialog
        open={confirmDiscard}
        title={t('recovery.discard.title')}
        body={t('recovery.discard.body')}
        confirmLabel={t('recovery.discard.confirm')}
        onConfirm={doDiscard}
        onCancel={() => setConfirmDiscard(false)}
      />
      {/* #823 — the names again, where the choice is confirmed; Download sits
          beside it, for the diagram as it is stored now */}
      <ConfirmDialog
        open={confirmOpenWithout && overLimit !== null}
        title={t(rowsOnly ? 'recovery.overLimit.rows.confirm.title' : bothOver ? 'recovery.overLimit.both.confirm.title' : 'recovery.overLimit.confirm.title')}
        body={
          rowsOnly
            ? t('recovery.overLimit.rows.confirm.body', { max: DI_ROWS_MAX })
            : bothOver
              ? t('recovery.overLimit.both.confirm.body', { max: DI_TABLES_MAX, rowsMax: DI_ROWS_MAX })
              : t('recovery.overLimit.confirm.body', { max: DI_TABLES_MAX })
        }
        confirmLabel={t('recovery.overLimit.confirm.confirm')}
        onConfirm={doOpenWithout}
        onCancel={() => setConfirmOpenWithout(false)}
        extraAction={{ label: t('recovery.download'), onClick: download }}
        details={overLimit ? <OverLimitLists over={overLimit} /> : null}
      />
    </main>
  )
}
