import { classifyStoredText, documentHasContent, markStoredWorkEmptiedElsewhere, noteStoredWorkText } from '../model/serialize'
import { ResetUnfinishedError, sessionLock } from '../storage/sessionLock'
import { UNSAVED_NOTE_KEY, storageSession, tabPort } from '../storage/storagePort'
import { useAutosaveStore } from './autosaveStore'
import { emptyRecordText, flushAutosave, hasParkedSave, liveDocument, persistNow, resumeAutosave, useGraphStore } from './graphStore'
import { recommendedRunConfigForExport } from './mcStore'
import { useSessionStore } from './sessionStore'

// Issue #297 — what the Storage and privacy area DOES, once the person has
// confirmed. Every function here is called from a Confirm button and from
// nowhere else; the dialogs own the explanation, the export offer and the
// confirmation (docs/localization.md Slice 2b posture: no external effect
// before Confirm). No direction copies or deletes a document silently.

/** the open diagram as a Graph JSON text, for the export offers */
export function exportableDocument(): string {
  return useGraphStore.getState().exportJSON(recommendedRunConfigForExport())
}

/** does the open document hold anything the person made (#833: what a saved
 *  file would carry — a table, a frame, a kind, a step length, a timetable or
 *  a phase counts as much as a node)? Read when a question is about to be
 *  asked, since the frames and tables live outside the graph store. */
export function documentHasContentNow(): boolean {
  return documentHasContent(liveDocument())
}

/** does the session hold work worth warning about? The untouched sample and
 *  a document with nothing in it (#833: by `documentHasContent`, not by its
 *  nodes and connections alone) do not. */
export function sessionHasWork(): boolean {
  if (useGraphStore.getState().pristineSample) return false
  return documentHasContentNow()
}

/**
 * Personal → temporary. The port opens a fresh in-memory door; the stored
 * personal document is NOT deleted. With `carryDocument` the open diagram
 * stays open (and is now saved to memory only, the stored copy remaining);
 * without it the temporary session starts with an empty diagram.
 */
export function switchToTemporary(carryDocument: boolean): void {
  storageSession.use('temporary')
  if (carryDocument) persistNow()
  else useGraphStore.getState().newGraph()
  useSessionStore.getState().sync()
}

/**
 * Temporary → personal. The first write to the browser happens here, after
 * the confirmation: the open diagram is saved at once and replaces whatever
 * document the browser held. Settings made during the session are written
 * as they next change, like any other preference.
 */
export async function switchToPersonal(): Promise<{ ok: true } | { ok: false; reason: 'unreadable' | 'read-failed' | 'reset-unfinished' }> {
  try {
    return await openPersonalHere()
  } catch (e) {
    // a reset that another tab began is stored and could not be finished:
    // nothing is saved over it, and the temporary session goes on as it was
    if (e instanceof ResetUnfinishedError) return { ok: false, reason: 'reset-unfinished' }
    throw e
  }
}

function openPersonalHere(): Promise<{ ok: true } | { ok: false; reason: 'unreadable' | 'read-failed' }> {
  // #818 part C — with the shared lock held and the browser's id taken or made
  // (`sessionLock.personal`): from the save below on, this tab is a personal
  // one for every other tab, and a later reset or deletion elsewhere reaches
  // it. "Save in this browser" after another tab's reset is a new save: it
  // gets a new id. A reset left unfinished is finished first, with the storage
  // to this tab alone.
  return sessionLock.personal(() => {
    // #420 — the read check again: the browser may hold a record this build
    // cannot read (the person chose a temporary session on the recovery screen,
    // or it was written since). The confirmation said "replace the stored
    // diagram"; it was never meant to replace one that could not be opened.
    // Checked before the switch, so a refusal leaves the temporary session —
    // and its in-memory work — exactly as it was.
    let text: string | null
    try {
      text = storageSession.peekBrowserWork()
    } catch {
      return { ok: false, reason: 'read-failed' }
    }
    if (classifyStoredText(text).kind === 'unreadable') {
      storageSession.holdWork()
      return { ok: false, reason: 'unreadable' }
    }
    storageSession.releaseWork()
    storageSession.use('personal')
    // #818 — the record just read is the one the confirmation was about: the
    // save below replaces THAT record, and is not taken for a change another tab
    // made since this page last knew the record
    noteStoredWorkText(text)
    persistNow()
    useSessionStore.getState().sync()
    return { ok: true }
  })
}

/**
 * How a confirmed reset or deletion ended.
 *   done        made, with every other tab of this build held back meanwhile
 *   cancelled   the wait for the other tabs was called off: nothing changed
 *   no-locks    NOT made, nothing changed: nothing here can hold another tab
 *               back (no Web Locks), and a tab that is not held back can store
 *               the deleted data again (measured 2026-12-07: a tab inside a
 *               long task answered no roll call and stored its diagram after
 *               the deletion). The caller tells the person to close the other
 *               tabs and to use the browser's own deletion of the site's data.
 *   unmarked    "Delete work data" only: the stored work was emptied, but the
 *               browser had no room for the mark that tells other tabs
 *   overtaken   another tab reset or deleted first; this tab is leaving
 */
export type DeletionOutcome = 'done' | 'cancelled' | 'no-locks' | 'unmarked' | 'overtaken'
/** a reset or deletion under way: `outcome` rejects with what the browser threw */
export type Deletion = { outcome: Promise<DeletionOutcome>; cancel: () => void }

/** the deletion itself, with the storage to this tab alone; `false`: emptied, but not marked */
function emptyStoredWork(): boolean {
  const personal = storageSession.mode() === 'personal'
  // a temporary session with nothing stored in the browser has nothing to empty
  if (!personal && !storageSession.isWorkHeld() && storageSession.peekBrowserWork() === null) return true
  const emptied = emptyRecordText()
  // #420 — a held record (one this build could not read) is replaced only here
  // and removed on the recovery screen's Discard, both behind their own
  // confirmation; the hold ends with it
  const { marked } = storageSession.emptyBrowserWork(emptied)
  if (personal) {
    // #818 — this page knows what the record now is (`noteStoredWorkText`): the
    // autosave of the emptied canvas is its own next save, not another tab's change
    noteStoredWorkText(emptied)
    useGraphStore.getState().newGraph()
  }
  return marked
}

/**
 * "Delete work data": the document record only, emptied, not removed. The
 * browser's record is replaced in one write by an empty diagram (#818 part C:
 * a record that is absent even for a moment lets another tab start on "no
 * record" and store the sample). In a personal browser the open diagram is
 * emptied too. In a temporary session the temporary diagram is left alone:
 * what is being deleted is the previous person's exposure, not this session's
 * work.
 *
 * The other tabs are told to stop first, and nothing is changed until they
 * have (`sessionLock.exclusive`): until then `cancel` leaves everything as it
 * was. Where no other tab can be held back, nothing is done (`no-locks`).
 */
export function deleteWorkData(): Deletion {
  const wait = sessionLock.exclusive(emptyStoredWork)
  return {
    cancel: wait.cancel,
    outcome: wait.result.then((r) => (r.ok ? (r.value ? 'done' : 'unmarked') : r.reason)),
  }
}

/**
 * "Reset all Loop Studio data": every registered key but the session mark
 * leaves the browser's storage, the port closes so that the flush on the way
 * out stores nothing, and the page reloads into the gate; the reload follows
 * unless `reload` is false (the unit tests). The other tabs are told to stop
 * first, and nothing is changed until they have: until then `cancel` leaves
 * everything as it was. Where no other tab can be held back, nothing is done
 * (`no-locks`). A removal the browser refuses rejects `outcome`: the reset has
 * begun then, this page stores nothing more, and the next start finishes it
 * (`storageSession.resetAll`). A reset that cannot place its mark (no room for
 * it) rejects too, and has changed nothing: the session goes on.
 */
export function resetAllData(reload = true): Deletion {
  const wait = sessionLock.exclusive(() => {
    try {
      storageSession.resetAll()
    } finally {
      useSessionStore.getState().sync()
    }
  })
  return {
    cancel: wait.cancel,
    outcome: wait.result.then((r) => {
      if (!r.ok) return r.reason
      if (reload) window.location.reload()
      return 'done'
    }),
  }
}

/**
 * #818 part C — what this tab does when another tab's reset or deletion reaches
 * it. Installed once by `startApp`.
 *
 * A personal session drops its document and reloads (`leave`): after a reset
 * the start-up choice is gone and the gate is shown; after a deletion the
 * emptied record is opened. The reload is not questioned and leaves no note,
 * like "Open the saved diagram": the person asked for this, in the other tab.
 * A temporary session keeps running; only what the Storage area shows about
 * the start-up choice is read again (`adopt`).
 *
 * A personal session with NO session mark (the browser had no room for one)
 * cannot tell a deletion from the mark. It looks at the record instead: when
 * the shared lock is back, when another tab changes the record, and when the
 * tab is shown again. A record that now is exactly the emptied one, and that
 * this page did not read or write as such, is a deletion or another tab's New:
 * the two cannot be told apart, so this tab's document is NOT dropped. The tab
 * stops saving and says so, with the choices of any save refused over another
 * tab's record (the Export first): `markStoredWorkEmptiedElsewhere`.
 */
export function installOtherTabChanges(target: Window = window, doc: Document = document): () => void {
  const leave = () => {
    droppingThisTabsChanges = true
    storageSession.close()
    target.location.reload()
  }
  const emptiedElsewhere = (): void => {
    if (storageSession.mode() !== 'personal' || storageSession.sessionMark() != null) return
    if (markStoredWorkEmptiedElsewhere(emptyRecordText())) useAutosaveStore.getState().report({ ok: false, reason: 'changed' })
  }
  sessionLock.setHandlers({
    leave,
    adopt: () => {
      storageSession.readRemembered()
      useSessionStore.getState().sync()
    },
    resume: () => {
      emptiedElsewhere()
      resumeAutosave()
    },
  })
  const offWork = storageSession.onOtherTabWorkChange(emptiedElsewhere)
  const onVisible = () => {
    if (doc.visibilityState === 'visible') emptiedElsewhere()
  }
  doc.addEventListener('visibilitychange', onVisible)
  return () => {
    offWork()
    doc.removeEventListener('visibilitychange', onVisible)
  }
}

/**
 * #795 — is the autosave being refused in a personal browser right now? The
 * pending debounced write is tried first, so an edit made just before (an Undo
 * that makes the document fit again, or one that no longer fits) is counted.
 */
export function personalAutosaveRefused(): boolean {
  if (storageSession.state() !== 'browser') return false
  if (droppingThisTabsChanges) return false
  flushAutosave()
  return useAutosaveStore.getState().failed
}

/**
 * #834 — the same question, asked so that a refusal that has ended counts: when
 * the write is refused, it is tried once more (room may have been made since,
 * and the refused flag clears only on a write that succeeds). False when that
 * write is kept.
 */
export function autosaveRefusedNow(): boolean {
  if (!personalAutosaveRefused()) return false
  persistNow()
  return useAutosaveStore.getState().failed
}

/** #818 — set by `openSavedDiagram`, for the reload it starts: the person chose,
 *  in a confirmation that offered the export, to drop this tab's changes, so
 *  the leave question and the "left while not saved" note have nothing to add. */
let droppingThisTabsChanges = false

/**
 * #818 — "Open the saved diagram", confirmed: the autosave of this tab is being
 * refused because another tab saved the record since, and the person chose the
 * saved diagram over this tab's changes. The page reloads, so the record is read
 * by the same start-up path as ever; nothing is written on the way out (the
 * pending save, if any, is refused like the one before it).
 */
export function openSavedDiagram(reload: () => void = () => window.location.reload()): void {
  droppingThisTabsChanges = true
  reload()
}

/** #835 — what applying an update would lose, asked about in the app first:
 *  the diagram of a temporary session with work, or the changes a personal
 *  browser could not save since its autosave was refused. */
export type UpdateLoss = 'temporary' | 'unsaved'

/**
 * #835 — what applying an update would lose right now, judged when Update is
 * pressed and again when the question is confirmed. The pending autosave is
 * tried first (`personalAutosaveRefused`), as the leave question does.
 */
export function updateLossNow(): UpdateLoss | null {
  const mode = useSessionStore.getState().mode
  if (mode === 'temporary') return sessionHasWork() ? 'temporary' : null
  return mode === 'personal' && personalAutosaveRefused() ? 'unsaved' : null
}

/** #835 — how long the reload an update starts may take to begin before it is
 *  taken as failed, and the leave question and the note come back */
export const UPDATE_RELOAD_MS = 10_000

/** #835 — the one reload an update starts after the person confirmed, in the
 *  app, what it loses: `passed` once the leave question was let through for it;
 *  `keepNote` false when the unsaved changes were confirmed lost without an
 *  Export, so the next start does not say it again. */
let updateReload: { passed: boolean; keepNote: boolean; timer: ReturnType<typeof setTimeout> } | null = null

/**
 * #835 — called by the update path right before it reloads the page, and only
 * when the person confirmed the loss in the app: that reload is not asked about
 * a second time by the browser. It covers that one reload only: the first leave
 * question after it is let through, and if the page is still here after
 * `UPDATE_RELOAD_MS` (the reload did not happen), everything is as before. The
 * "left while not saved" note is skipped only for unsaved changes confirmed
 * lost without an Export; after an Export the note stays, since it says to open
 * the exported file.
 */
export function startUpdateReload(loss: UpdateLoss, exported: boolean): void {
  if (updateReload) clearTimeout(updateReload.timer)
  const timer = setTimeout(() => {
    updateReload = null
  }, UPDATE_RELOAD_MS)
  updateReload = { passed: false, keepNote: loss !== 'unsaved' || exported, timer }
}

/**
 * The loss warning: a reload or a close would lose work, and the browser's own
 * "leave this page?" dialog is the only thing that can still stop it at that
 * point. Three cases: a temporary session with work (issue #297), a personal
 * browser whose autosave is being refused, so the record it holds is older
 * than the diagram on screen (issue #795: a full storage), and a personal
 * browser with a save parked while its writes are held for a reset or a
 * deletion (issue #879). `beforeunload` is
 * not fired by every browser (iOS Safari does not), so this is a warning,
 * never a guarantee; the chip, the Storage area and the autosave notice offer
 * the export before it comes to this.
 */
export function installLossWarning(target: Window = window): () => void {
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    // #835 — the reload of an update whose loss was confirmed in the app: asked
    // once already, so the browser does not ask again, for that reload only
    if (updateReload && !updateReload.passed) {
      updateReload.passed = true
      return
    }
    const mode = useSessionStore.getState().mode
    // a refused write in a personal browser asks whatever the document holds:
    // the record is older than the document, and a document with no node or
    // connection (a lookup table, kinds or a step length on an empty canvas)
    // is lost the same way (Lumi's review of #795)
    // #879 — or a save that cannot be written now: this page's writes are held for another tab's
    // reset or deletion (or its own, while it waits for the others), and leaving would lose it. Read
    // at this moment (`hasParkedSave`); a page that follows a reset or deletion that was made has its
    // port closed, holds nothing, and reloads without a question
    const losing = mode === 'temporary' ? sessionHasWork() : mode === 'personal' && (personalAutosaveRefused() || hasParkedSave())
    if (!losing) return
    e.preventDefault()
    // the legacy spelling some browsers still require to show the dialog
    e.returnValue = ''
  }
  target.addEventListener('beforeunload', onBeforeUnload)
  return () => target.removeEventListener('beforeunload', onBeforeUnload)
}

/**
 * #795 — the note this tab leaves for its own next load. When the page is left
 * (`pagehide`: a reload, a close, a navigation) or hidden (a phone or tablet
 * may discard a hidden tab and load it again later) while the autosave of a
 * personal browser is being refused, the tab notes it in `sessionStorage`
 * through `tabPort`; the next start-up of the same tab finds it
 * (`takeUnsavedNote`) and says that the last changes were not saved. When the
 * autosave writes again before the page is left, a note this page wrote is
 * taken back. `sessionStorage` has its own room, so the note is written with
 * `localStorage` full; where it cannot be written (storage blocked), there is
 * nothing more to do and nothing is thrown.
 */
export function installUnsavedNote(target: Window = window, doc: Document = document): () => void {
  let noted = false
  const check = () => {
    // #835 — unsaved changes confirmed lost in the update question, with no
    // Export: the reload it starts leaves no note (one left earlier is taken back)
    const refused = personalAutosaveRefused() && (updateReload === null || updateReload.keepNote)
    if (refused === noted) return
    try {
      if (refused) tabPort.setItem(UNSAVED_NOTE_KEY, useAutosaveStore.getState().reason ?? '')
      else tabPort.removeItem(UNSAVED_NOTE_KEY)
      noted = refused
    } catch {
      /* this tab's storage is unavailable too: nothing can be noted */
    }
  }
  const onHidden = () => {
    if (doc.visibilityState === 'hidden') check()
  }
  target.addEventListener('pagehide', check)
  doc.addEventListener('visibilitychange', onHidden)
  return () => {
    target.removeEventListener('pagehide', check)
    doc.removeEventListener('visibilitychange', onHidden)
  }
}

/**
 * #795 — at start-up, behind the gate: was this tab last left while the
 * autosave was being refused? The note is read once and removed, so it is said
 * once; the answer goes to `autosaveStore.earlierUnsaved`, which the notice
 * reads. A temporary session reads nothing (`tabPort` finds nothing there).
 */
export function takeUnsavedNote(): boolean {
  let found = false
  try {
    found = tabPort.getItem(UNSAVED_NOTE_KEY) !== null
    if (found) tabPort.removeItem(UNSAVED_NOTE_KEY)
  } catch {
    /* this tab's storage is unavailable: there is no note to find */
  }
  if (found) useAutosaveStore.setState({ earlierUnsaved: true })
  return found
}
