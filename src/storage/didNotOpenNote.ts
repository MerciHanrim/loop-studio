// #898 — this tab's note that its last start stopped on a render error before the app was drawn
// (`DID_NOT_OPEN_KEY`, one tab, `sessionStorage`). No store is imported here: the boot module reads the note before
// any store exists.
import { DID_NOT_OPEN_KEY, storageSession, tabPort } from './storagePort'

/** the root error boundary: the error came while the app was being drawn for the first time. Written in a
 *  personal session only (a temporary one has no saved diagram to keep from drawing). Nothing is thrown where this
 *  tab's storage cannot be written: the next start then draws the diagram as usual. */
export function noteDidNotOpen(): void {
  try {
    if (storageSession.mode() === 'personal') tabPort.setItem(DID_NOT_OPEN_KEY, '1')
  } catch {
    /* nothing can be noted */
  }
}

/** the boot module: did this tab's last start stop before the app was drawn? Taken when read, so a later start goes
 *  on as usual. `false` whenever this tab's storage cannot be read. */
export function takeDidNotOpenNote(): boolean {
  try {
    if (tabPort.getItem(DID_NOT_OPEN_KEY) === null) return false
    tabPort.removeItem(DID_NOT_OPEN_KEY)
    return true
  } catch {
    return false
  }
}
