// #898 (Lumi, 2026-12-14: D2, D3) — what the page does the moment the root error boundary takes it.
//
// A render error may come from a value in the stores that cannot be drawn (measured: a node label that is an
// object), or from code with a sound document (measured: a layout measurement that threw). Nothing in the error
// says which, so the page treats the document as unknown:
//   - the autosave stops: the save the last change started is dropped and none is made again from this page
//     (`stopAutosaveAfterError`), and the browser's work record is held at the port, so any other write of it is
//     refused and reported (`storageSession.holdWork`, the recovery screen's hold);
//   - a running Play is paused and a running Monte Carlo batch is cancelled, so nothing goes on changing behind the
//     error screen;
//   - when the error came while the app was being drawn for the first time, this tab notes it (`noteDidNotOpen`):
//     its next start shows the recovery screen for the saved diagram instead of drawing it again. Where the note
//     cannot be written, the next start draws the diagram as usual and, should it fail again, the error screen
//     comes again; the page never reloads by itself.
//
// What this covers: errors React reports to an error boundary — thrown while rendering, in a lifecycle method or
// in an effect, anywhere under the root. It does not see an error thrown in an event handler, a timer, a promise
// or a worker: those do not unmount the page and are not handled here.
import { useMcStore } from '../store/mcStore'
import { stopAutosaveAfterError } from '../store/graphStore'
import { useSimStore } from '../store/simStore'
import { noteDidNotOpen } from '../storage/didNotOpenNote'
import { storageSession } from '../storage/storagePort'

/** each step on its own: one that throws does not keep the next from running */
function attempt(step: () => void): void {
  try {
    step()
  } catch {
    /* the page is already on the error screen: there is nobody to tell */
  }
}

export function protectAfterRenderError(duringFirstDraw: boolean): void {
  attempt(stopAutosaveAfterError)
  attempt(() => storageSession.holdWork())
  attempt(() => useSimStore.getState().pause())
  attempt(() => useMcStore.getState().cancel())
  if (duringFirstDraw) noteDidNotOpen()
}
