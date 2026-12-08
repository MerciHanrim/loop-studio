import { isResetMark, storageSession } from './storagePort'

// Issue #818, part C — what the tabs of one browser agree on around "Reset all
// Loop Studio data" and "Delete work data".
//
// Until this, a tab that stayed open through another tab's reset or deletion
// kept its diagram on screen and kept writing: preferences, the author record,
// and (before parts A and B) the diagram itself. Now every tab holds a SHARED
// Web Lock for as long as it uses storage, and the tab that resets or deletes
// takes the EXCLUSIVE one first:
//
//   every tab       asks for the shared lock; the app starts when it has it,
//                   and goes by the session mark it finds (`storagePort.ts`).
//   reset / delete  asks for the exclusive lock (it waits in the queue), tells
//                   the others "stop", lets go of its own shared lock, and
//                   changes NOTHING until the exclusive lock is granted. So the
//                   wait can be called off, and nothing happened.
//   told to stop    holds its writes back, lets go of the shared lock and asks
//                   for it again. When it is back, the mark says what happened:
//                   the same mark = nothing (cancelled, or that tab went away),
//                   writes go on; a reset's mark = the reset; another id = the
//                   deletion. No second message is needed to tell them apart.
//
//   finds a reset   a reset that began and did not finish (its tab was closed,
//   left unfinished or the browser refused a removal): the tab that finds it
//                   does NOT finish it under the shared lock, which other tabs
//                   hold too. It asks for the exclusive lock like the reset it
//                   belongs to, tells the others to stop, and removes when the
//                   storage is its own (`recover`). Until then it does not come
//                   in: no gate, no app. Where the removal is refused again,
//                   or nothing here can hold another tab back, it stays out
//                   and says so (`resetUnfinished`, `ResetUnfinishedError`).
//
// The shared lock is never QUEUED. Measured 2026-12-07 (Chromium): a shared
// request that waits behind an exclusive request stays pending after that
// exclusive request is aborted or its tab is closed, and holds up every later
// shared request, until a held lock is released. With a queued shared request a
// cancel would leave every other tab stuck. So the shared lock is asked for
// with `ifAvailable`, again a little later, and at once when another tab says
// it is done ("go").
//
// What this does not cover, and must not be described as covering: a tab of a
// build before this one (it takes no lock and checks no mark), and browsers
// other than Chromium, where none of this was measured. Where there are no Web
// Locks (or no BroadcastChannel to say "stop" with) nothing can hold another
// tab back: `exclusive` says so (`no-locks`) and the caller must not report a
// reset or a deletion made there as complete.

const NAME = 'loop-studio:session'
/** a lock of its own for the moment a personal session takes or makes the id:
 *  two tabs that start at once must end up going by the same one */
const CLAIM = 'loop-studio:session:claim'
const RETRY_MS = 100
const STOP_AGAIN_MS = 500

/** what another tab did while this one was told to stop, or behind its back */
export type OtherTabChange = 'reset' | 'deleted'

type Phase =
  /** holds no lock: has not come in yet, or was told to stop and is asking again */
  | 'out'
  /** holds the shared lock */
  | 'in'
  /** asked for the exclusive lock, which other tabs have not let go of yet */
  | 'waiting'
  /** holds the exclusive lock */
  | 'exclusive'

export type ExclusiveResult<T> =
  | { ok: true; value: T }
  /** `cancelled`: the wait was called off, nothing was changed.
   *  `no-locks`: nothing here can hold another tab back; nothing was run.
   *  `overtaken`: another tab reset or deleted first; nothing was run. */
  | { ok: false; reason: 'cancelled' | 'no-locks' | 'overtaken' }

/** A reset that began is stored and could not be finished here (the browser
 *  refused the removal again, or nothing here can hold another tab back): the
 *  personal session that was asked for does not open. */
export class ResetUnfinishedError extends Error {
  constructor() {
    super('Loop Studio: a reset of the stored data began and could not be finished; nothing stored is opened')
    this.name = 'ResetUnfinishedError'
  }
}

/** how this tab's try to finish a reset that was left unfinished ended */
type Recovery = 'finished' | 'failed'

type Handlers = {
  /** a personal session was overtaken by another tab's reset or deletion: its
   *  document is dropped (the port is closed already or closes here) */
  leave: (change: OtherTabChange) => void
  /** a tab with no personal session took up the mark another tab left */
  adopt: (change: OtherTabChange) => void
  /** the shared lock is back and nothing happened: held writes were stored */
  resume: () => void
}

const defaultHandlers: Handlers = {
  leave: () => {
    storageSession.close()
    if (typeof window !== 'undefined') window.location.reload()
  },
  adopt: () => {},
  resume: () => {},
}

let phase: Phase = 'out'
let started = false
/** told to stop (or waited for the exclusive lock itself): when the shared
 *  lock is back, the mark is compared with the one this tab went by */
let stopped = false
let asking = false
let inFlight = false
let retryTimer: ReturnType<typeof setTimeout> | undefined
let releaseShared: (() => void) | null = null
let channel: BroadcastChannel | null = null
let unwatch: (() => void) | null = null
let handlers: Handlers = defaultHandlers
const subscribers = new Set<() => void>()
let inWaiters: Array<() => void> = []
/** `start` waits here: for the tab to come in, or to be kept out (below) */
let startWaiters: Array<() => void> = []
/** did the first entry finish a reset that had been cut short? */
let finishedResetAtStart = false
/** a reset that had been cut short could not be finished when this tab came:
 *  it stays out, holds no lock, and reads nothing stored */
let unfinishedAtStart = false
/** how many resets or deletions of other tabs this tab has taken up */
let changesSeen = 0

/** the browser refused a lock request outright (an origin it gives no locks
 *  to): from then on this page is one without locks */
let refused = false

function locks(): LockManager | null {
  if (refused || typeof navigator === 'undefined' || typeof BroadcastChannel === 'undefined') return null
  return navigator.locks ?? null
}

function setPhase(next: Phase): void {
  phase = next
  if (next === 'in') {
    const waiters = inWaiters
    inWaiters = []
    for (const resolve of waiters) resolve()
    startSettled()
  }
  for (const fn of subscribers) fn()
}

function startSettled(): void {
  const waiters = startWaiters
  startWaiters = []
  for (const resolve of waiters) resolve()
}

function post(type: 'stop' | 'go'): void {
  try {
    channel?.postMessage({ type })
  } catch {
    /* a closed channel: the retry timer of the other tabs does the rest */
  }
}

/**
 * A reset that began and did not finish is stored, and this tab holds the
 * shared lock (or there are no locks). The removal is made with the storage to
 * this tab alone, like the reset it belongs to: the exclusive lock is asked
 * for, the other tabs are told to stop, this tab's own shared lock goes, and
 * the keys are removed only when the exclusive lock is granted
 * (`storageSession.finishUnfinishedReset`). Two tabs that find the same reset
 * are served one after the other, and the second finds it finished.
 *
 * `failed`: the browser refused a removal again (the mark still says "began"),
 * or nothing here can hold another tab back, and then nothing is removed, as a
 * reset is not made there. Afterwards this tab holds no lock: the caller asks
 * for the shared one again, or stays out.
 */
function recover(withWork: boolean): Promise<Recovery> {
  const lm = locks()
  if (!lm) return Promise.resolve<Recovery>('failed')
  let how: Recovery = 'failed'
  let stopAgain: ReturnType<typeof setInterval> | undefined
  const request = lm.request(NAME, { mode: 'exclusive' }, () => {
    clearInterval(stopAgain)
    try {
      storageSession.finishUnfinishedReset(withWork)
      how = 'finished'
    } catch {
      /* a removal the browser refuses: the mark still says "began" */
    }
  })
  // as in `exclusive`: the request is in the queue, now the others are told,
  // again while it waits, and this tab's own shared lock goes
  post('stop')
  stopAgain = setInterval(() => post('stop'), STOP_AGAIN_MS)
  const release = releaseShared
  releaseShared = null
  release?.()
  return request
    .then(
      () => {},
      () => {
        /* a request the browser will not take: nothing was removed */
      },
    )
    .then(() => {
      clearInterval(stopAgain)
      post('go')
      return how
    })
}

/** the shared lock is held (or there are no locks) */
function cameIn(): void {
  if (!stopped) {
    if (!storageSession.enterSession()) {
      setPhase('in')
      return
    }
    // a reset left unfinished: this tab does not come in until it is finished
    void recover(false).then((how) => {
      if (how === 'finished') {
        finishedResetAtStart = true
        // the shared lock again; the mark is read again when it is held
        ask()
        return
      }
      unfinishedAtStart = true
      startSettled()
    })
    return
  }
  stopped = false
  const now = storageSession.readSessionMark()
  if (now === storageSession.sessionMark()) {
    storageSession.releaseWrites(true)
    setPhase('in')
    handlers.resume()
    return
  }
  follow(now)
}

/** the stored mark is not the one this tab went by: another tab reset or deleted */
function follow(now: string | null): void {
  const personal = storageSession.mode() === 'personal'
  // a mark that is gone altogether (the site's data was cleared) is a reset too
  const change: OtherTabChange = now === null || isResetMark(now) ? 'reset' : 'deleted'
  changesSeen += 1
  storageSession.releaseWrites(false)
  // From here this tab goes by the new mark. A reset that was cut short is not
  // finished here, under the shared lock. A personal tab reloads, and finishes
  // it with the storage to itself when it comes in again. A tab with no
  // personal session goes by the mark as it is: it reads nothing stored, stores
  // no start-up choice meanwhile (`storageSession.remember`), a personal
  // session it opens finishes the reset first (`personal`), and so does its
  // own reset or deletion (`exclusive`).
  storageSession.enterSession()
  if (personal) storageSession.close()
  setPhase('in')
  if (personal) handlers.leave(change)
  else handlers.adopt(change)
}

function attempt(): void {
  if (!asking || inFlight) return
  const lm = locks()
  if (!lm) {
    asking = false
    releaseShared = () => {}
    cameIn()
    return
  }
  inFlight = true
  const again = () => {
    if (!asking || inFlight) return
    clearTimeout(retryTimer)
    retryTimer = setTimeout(attempt, RETRY_MS)
  }
  lm.request(NAME, { mode: 'shared', ifAvailable: true }, (lock) => {
    inFlight = false
    if (!lock || !asking) return undefined
    asking = false
    return new Promise<void>((resolve) => {
      releaseShared = resolve
      try {
        cameIn()
      } catch {
        /* the lock stays held; a handler that threw must not let go of it */
      }
    })
  }).then(again, () => {
    // not "not available now" (that is a `null` lock) but a request the browser
    // will not take at all: asking again would keep the page from ever
    // starting. It goes on as a page without locks, where a reset or a
    // deletion is not made (`exclusive` says `no-locks`).
    inFlight = false
    refused = true
    attempt()
  })
}

function ask(): void {
  asking = true
  attempt()
}

/** another tab asks for the storage to itself */
function stop(): void {
  if (phase !== 'in' || !releaseShared) return
  stopped = true
  storageSession.holdWrites()
  const release = releaseShared
  releaseShared = null
  setPhase('out')
  release()
  ask()
}

/** the mark changed under a tab that was not told to stop: the other tab took
 *  no lock (no locks here, an older build), or this tab did not hear */
function check(): void {
  if (phase !== 'in') return
  const now = storageSession.readSessionMark()
  if (now !== storageSession.sessionMark()) follow(now)
}

/** (a page that never called `start` — the unit tests, which open the storage
 *  door directly — is not held up) */
function whenIn(): Promise<void> {
  if (phase === 'in' || !started) return Promise.resolve()
  return new Promise((resolve) => inWaiters.push(resolve))
}

export const sessionLock = {
  /** can a reset or a deletion here hold other tabs back at all? */
  usable(): boolean {
    return locks() !== null
  },

  /**
   * This tab comes in: called once by the boot module, before anything stored
   * is read. Resolves when the shared lock is held (at once where there are no
   * locks); `finishedReset` says that a reset which had been cut short was
   * finished on the way in, with the storage to this tab alone.
   *
   * `resetUnfinished`: such a reset is stored and could NOT be finished. The
   * tab did not come in and holds no lock; the caller opens neither the gate
   * nor the app, and reads nothing stored.
   */
  async start(): Promise<{ finishedReset: boolean; resetUnfinished: boolean }> {
    if (!started) {
      started = true
      if (locks()) {
        channel = new BroadcastChannel(NAME)
        channel.onmessage = (m: MessageEvent<{ type?: unknown } | null>) => {
          const type = m.data?.type
          if (type === 'stop') stop()
          else if (type === 'go' && asking && !inFlight) {
            clearTimeout(retryTimer)
            attempt()
          }
        }
      }
      unwatch = storageSession.onOtherTabMarkChange(check)
      storageSession.onOvertaken(() => handlers.leave(isResetMark(storageSession.readSessionMark()) ? 'reset' : 'deleted'))
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check()
        })
      }
      ask()
    }
    if (phase !== 'in' && !unfinishedAtStart) await new Promise<void>((resolve) => startWaiters.push(resolve))
    return { finishedReset: finishedResetAtStart, resetUnfinished: unfinishedAtStart }
  },

  /** resolves when this tab holds the shared lock (again) */
  whenIn,

  /** is this tab waiting for another tab's reset or deletion (to start, or to
   *  go on)? Not the tab that resets or deletes: that one shows its own wait. */
  waiting(): boolean {
    return started && phase === 'out'
  },
  /** how many resets or deletions of other tabs this tab has taken up so far.
   *  A choice made before one of them and stored after it would bring back what
   *  that reset removed: the caller compares the count (the boot module). */
  changes(): number {
    return changesSeen
  },
  /** `fn` is called whenever `waiting()` may have changed. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void {
    subscribers.add(fn)
    return () => subscribers.delete(fn)
  },

  /** what the app does when another tab's reset or deletion reaches this tab */
  setHandlers(next: Partial<Handlers>): void {
    handlers = { ...handlers, ...next }
  },

  /**
   * Open a personal session: `open` runs with the shared lock held and no other
   * tab doing the same at this moment, right after this tab took or made the
   * browser's id (`storageSession.claimSession`).
   *
   * Where a reset that began and did not finish is stored (its mark may be in
   * the work record's key, which is looked at only now), nothing is claimed:
   * this tab finishes that reset first, with the storage to itself (`recover`),
   * then takes an id, and `open` is told (`finishedReset`). Where the reset
   * cannot be finished, `open` is not called and `ResetUnfinishedError` is
   * thrown: nothing stored is opened.
   */
  async personal<T>(open: (finishedReset: boolean) => T): Promise<T> {
    let finishedReset = false
    for (;;) {
      await whenIn()
      const lm = locks()
      // (`!started`: the unit tests that open the storage door directly)
      if (!lm || !started) {
        // nothing here can hold another tab back: a reset is not finished here
        if (storageSession.claimSession()) throw new ResetUnfinishedError()
        return open(finishedReset)
      }
      let ran = false
      let unfinished = false
      try {
        const done = await lm.request(CLAIM, { mode: 'exclusive' }, () => {
          // told to stop while this waited: not now, another tab has the storage
          if (phase !== 'in') return null
          if (storageSession.claimSession()) {
            unfinished = true
            return null
          }
          ran = true
          return { value: open(finishedReset) }
        })
        if (done) return done.value
      } catch (e) {
        // what `open` threw is the caller's; a request the browser will not
        // take makes this a page without locks, and the next round opens
        if (ran) throw e
        refused = true
      }
      // (told to stop meanwhile: the next round looks again)
      if (!unfinished || phase !== 'in') continue
      // out from among the tabs, like a tab that resets: its own writes wait
      stopped = true
      storageSession.holdWrites()
      setPhase('out')
      const how = await recover(true)
      // what waited was asked for before the reset was finished (a start-up
      // choice): it goes with the rest
      storageSession.releaseWrites(false)
      ask()
      await whenIn()
      if (how === 'failed') throw new ResetUnfinishedError()
      finishedReset = true
    }
  },

  /**
   * Run `run` with the storage to this tab alone: "Reset all" and "Delete work
   * data". Nothing is changed before `run`, so `cancel` during the wait leaves
   * everything as it was, in this tab and in the others. `run` is synchronous:
   * the lock is let go of when it returns. What `run` throws, `result` rejects
   * with, after the other tabs were let back in.
   */
  exclusive<T>(run: () => T): { result: Promise<ExclusiveResult<T>>; cancel: () => void } {
    const lm = locks()
    if (!lm || !started) return { result: Promise.resolve({ ok: false, reason: 'no-locks' }), cancel: () => {} }
    const abort = new AbortController()
    let outcome: ExclusiveResult<T> = { ok: false, reason: 'cancelled' }
    let threw = false
    let thrown: unknown
    let stopAgain: ReturnType<typeof setInterval> | undefined
    /** called off before this tab even asked */
    let calledOff = false
    /** this tab let go of its shared lock and has to come in again */
    let left = false

    const result = whenIn()
      .then(() => {
        if (calledOff) return undefined
        // this tab's own writes wait too, from here until it is back among the others
        stopped = true
        storageSession.holdWrites()
        setPhase('waiting')
        const request = lm.request(NAME, { mode: 'exclusive', signal: abort.signal }, () => {
          clearInterval(stopAgain)
          setPhase('exclusive')
          // two tabs asked: the one served second finds the first one's mark
          if (storageSession.readSessionMark() !== storageSession.sessionMark()) {
            outcome = { ok: false, reason: 'overtaken' }
            return
          }
          try {
            // a reset that another tab began and did not finish (this tab goes
            // by its mark: it has no personal session) comes first, now that
            // the storage is this tab's own. A deletion must not put its id
            // over that mark and leave the rest of the reset undone. What the
            // browser refuses here comes out like what `run` throws.
            storageSession.finishUnfinishedReset(storageSession.mode() === 'personal')
            outcome = { ok: true, value: run() }
          } catch (e) {
            threw = true
            thrown = e
          }
        })
        // the request is in the queue: now the others are told, and this tab's
        // own shared lock, which the request waits for like any other, goes
        post('stop')
        // said again while it waits: a tab that came in just before the request
        // and after the message would otherwise never hear it
        stopAgain = setInterval(() => post('stop'), STOP_AGAIN_MS)
        const release = releaseShared
        releaseShared = null
        left = true
        release?.()
        return request
      })
      .catch((e: unknown) => {
        // an aborted wait is `cancelled`; a request the browser refuses means
        // that locks cannot be used here after all
        if (!(e instanceof DOMException && e.name === 'AbortError')) outcome = { ok: false, reason: 'no-locks' }
      })
      .then(() => {
        clearInterval(stopAgain)
        if (left) {
          // back among the tabs: the shared lock again (the mark is compared
          // when it is held, like in a tab that was told to stop), and the
          // others may go on
          setPhase('out')
          ask()
          post('go')
        } else if (phase === 'waiting') {
          // the request was never made: this tab still holds its shared lock
          stopped = false
          storageSession.releaseWrites(true)
          setPhase('in')
          post('go')
        }
        if (threw) throw thrown
        return outcome
      })
    return {
      result,
      cancel: () => {
        calledOff = true
        if (phase === 'waiting') abort.abort()
      },
    }
  },

  /** TESTS ONLY: as a page that has not started */
  __resetForTests(): void {
    clearTimeout(retryTimer)
    releaseShared?.()
    releaseShared = null
    channel?.close()
    channel = null
    unwatch?.()
    unwatch = null
    phase = 'out'
    started = false
    stopped = false
    asking = false
    inFlight = false
    handlers = defaultHandlers
    inWaiters = []
    startWaiters = []
    finishedResetAtStart = false
    unfinishedAtStart = false
    changesSeen = 0
    refused = false
  },
}
