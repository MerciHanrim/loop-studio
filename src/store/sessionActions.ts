import { classifyStoredText, noteStoredWorkText } from '../model/serialize'
import { UNSAVED_NOTE_KEY, WORK_KEY, storagePort, storageSession, tabPort } from '../storage/storagePort'
import { useAutosaveStore } from './autosaveStore'
import { flushAutosave, persistNow, useGraphStore } from './graphStore'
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

/** does the session hold work worth warning about? The untouched sample and
 *  an empty canvas do not. */
export function sessionHasWork(): boolean {
  const g = useGraphStore.getState()
  if (g.pristineSample) return false
  return g.nodes.length > 0 || g.edges.length > 0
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
export function switchToPersonal(): { ok: true } | { ok: false; reason: 'unreadable' | 'read-failed' } {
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
}

/**
 * "Delete work data": the document record only. In a personal browser the
 * record is removed and the open diagram is emptied (the autosave then holds
 * an empty diagram, not the old one). In a temporary session the browser's
 * stored record is removed and the temporary diagram is left alone: what is
 * being deleted is the previous person's exposure, not this session's work.
 * Throws what the browser throws, so the caller can say it failed.
 */
export function deleteWorkData(): void {
  // #420 — a held record (one this build could not read) is removed only here
  // and on the recovery screen's Discard, both behind their own confirmation;
  // `discardHeldWork` removes it and ends the hold
  // #818 — in a personal session this page then knows the record to be absent
  // (`noteStoredWorkText`): the autosave of the emptied canvas is its own next
  // write, not a removal another tab made
  if (storageSession.isWorkHeld()) {
    storageSession.discardHeldWork()
    noteStoredWorkText(null)
    if (storageSession.mode() === 'personal') useGraphStore.getState().newGraph()
    return
  }
  if (storageSession.mode() === 'personal') {
    storagePort.removeItem(WORK_KEY)
    noteStoredWorkText(null)
    useGraphStore.getState().newGraph()
  } else {
    storageSession.removeFromBrowser(WORK_KEY)
  }
}

/**
 * "Reset all Loop Studio data": every registered key leaves the browser's
 * storage, the port closes so that the flush on the way out stores nothing,
 * and the page reloads into the gate. Returns the keys that were present,
 * for the caller's record; the reload follows unless `reload` is false (the
 * unit tests). Throws what the browser throws, before anything closes.
 */
export function resetAllData(reload = true): string[] {
  const removed = storageSession.resetAll()
  useSessionStore.getState().sync()
  if (reload) window.location.reload()
  return removed
}

/**
 * #795 — is the autosave being refused in a personal browser right now? The
 * pending debounced write is tried first, so an edit made just before (an Undo
 * that makes the document fit again, or one that no longer fits) is counted.
 */
function personalAutosaveRefused(): boolean {
  if (storageSession.state() !== 'browser') return false
  if (droppingThisTabsChanges) return false
  flushAutosave()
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

/**
 * The loss warning: a reload or a close would lose work, and the browser's own
 * "leave this page?" dialog is the only thing that can still stop it at that
 * point. Two cases: a temporary session with work (issue #297), and a personal
 * browser whose autosave is being refused, so the record it holds is older
 * than the diagram on screen (issue #795: a full storage). `beforeunload` is
 * not fired by every browser (iOS Safari does not), so this is a warning,
 * never a guarantee; the chip, the Storage area and the autosave notice offer
 * the export before it comes to this.
 */
export function installLossWarning(target: Window = window): () => void {
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    const mode = useSessionStore.getState().mode
    // a refused write in a personal browser asks whatever the document holds:
    // the record is older than the document, and a document with no node or
    // connection (a lookup table, kinds or a step length on an empty canvas)
    // is lost the same way (Lumi's review of #795)
    const losing = mode === 'temporary' ? sessionHasWork() : mode === 'personal' && personalAutosaveRefused()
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
    const refused = personalAutosaveRefused()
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
