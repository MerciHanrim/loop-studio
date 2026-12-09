import { create } from 'zustand'

// docs/pwa.md §P4 — state behind the `.pwa-update` bar. Populated only by
// `src/pwa/register-sw.ts` (Production / PWA-test build); in every other build
// `registerPwa()` is never called and `waitingWorker` stays null.
//
// The store tracks the WAITING service-worker object itself, not just a flag, so
// a Dismiss can be scoped to that exact worker: `markWaiting(sameWorker)` keeps
// an existing Dismiss, only a DIFFERENT worker clears it (a new deploy).

type PwaStore = {
  /** the service worker currently installed and WAITING, or null */
  waitingWorker: ServiceWorker | null
  /** the worker the user dismissed the bar for (bar hidden while this === waitingWorker) */
  dismissedWorker: ServiceWorker | null
  /** #837 — this page was controlled when it started and the controller has changed since: a newer worker is
   *  active (another tab applied the update, or this page's own reload did not happen), and the page still runs
   *  the code it loaded with. Only a reload brings the new version; it stays true until then. */
  outdated: boolean
  /** #837 — the bar was dismissed while the page was outdated (or for the waiting worker that then became active) */
  outdatedDismissed: boolean
  /** set by register-sw: hand off to the waiting worker + reload on controllerchange;
   *  `beforeReload` (#835) runs right before that reload, and never when there is none */
  applyFn: ((beforeReload?: () => void) => void) | null

  /** a worker is waiting. Same object ⇒ keep any Dismiss; a new object ⇒ show afresh. */
  markWaiting: (worker: ServiceWorker) => void
  /** the waiting worker vanished / moved on — resync, hide the bar */
  clearWaiting: () => void
  /** #837 — the controller of a page that started controlled has changed: the page is outdated. The worker it
   *  waited for is the active one now, so it is no longer waiting; a Dismiss of that worker carries over. */
  markOutdated: () => void
  /** hide the bar for the CURRENT waiting worker; a later deploy re-shows it */
  dismiss: () => void
  /** Update clicked (and confirmed, where the bar asks first) */
  apply: (beforeReload?: () => void) => void
  setApplyFn: (fn: (beforeReload?: () => void) => void) => void
}

export const usePwaStore = create<PwaStore>((set, get) => ({
  waitingWorker: null,
  dismissedWorker: null,
  outdated: false,
  outdatedDismissed: false,
  applyFn: null,

  markWaiting: (worker) =>
    set((s) =>
      s.waitingWorker === worker
        ? s // same worker: no change, an existing Dismiss stays
        : { waitingWorker: worker, dismissedWorker: null }, // new worker: un-dismiss
    ),
  clearWaiting: () => set({ waitingWorker: null }),
  markOutdated: () =>
    set((s) =>
      s.outdated
        ? s
        : {
            outdated: true,
            outdatedDismissed: s.waitingWorker != null && s.dismissedWorker === s.waitingWorker,
            waitingWorker: null,
          },
    ),
  dismiss: () => set((s) => ({ dismissedWorker: s.waitingWorker, outdatedDismissed: s.outdated || s.outdatedDismissed })),
  apply: (beforeReload) => get().applyFn?.(beforeReload),
  setApplyFn: (fn) => set({ applyFn: fn }),
}))

/** the bar shows while a worker is waiting and it is not the dismissed one, or (#837) while this page is
 *  outdated and that was not dismissed */
export const selectUpdateReady = (s: PwaStore): boolean =>
  (s.waitingWorker != null && s.waitingWorker !== s.dismissedWorker) || (s.outdated && !s.outdatedDismissed)
