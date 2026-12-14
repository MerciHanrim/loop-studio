import { buildKind } from './buildKind'

// The one door to browser storage (issue #297).
//
// Every read and write of what Loop Studio keeps in this browser profile goes
// through `storagePort`. Behind the door sits a SESSION, and the session is
// what decides whether this browser profile is reached at all:
//
//   gate      the page has started and nobody has said yet whether this is a
//             personal browser or a shared one. EVERY call throws. Nothing is
//             read, nothing is written, until the gate is answered. The only
//             things that may be read before that are the one non-sensitive
//             mode key, through `storageSession.readRemembered()`, and the
//             session mark (#818 part C), through `storageSession.enterSession()`;
//             the only thing that may be written is the mode key, through
//             `storageSession.remember()`. One exception, which reads no
//             value: a reset that the person confirmed and that was cut short
//             is finished there, with the storage to this tab alone
//             (`finishUnfinishedReset`, called by `sessionLock` under the
//             exclusive lock); where it cannot be finished, the page stops
//             before the gate and reads nothing more.
//   browser   a personal browser: the port is a straight pass-through to
//             `localStorage` - same keys, same values, same exceptions.
//   memory    a temporary session: the same keys and values, held in a Map that
//             lives as long as the page. Nothing the previous person left is
//             read, nothing is left for the next one. A crash or a forced close
//             needs no clean-up step, because nothing was ever stored.
//   closed    after "Reset all Loop Studio data", until the page reloads: reads
//             find nothing and writes are dropped, so the autosave flush that
//             runs on `pagehide` cannot store the document again. Also, since
//             #818 part C, in a tab that another tab's reset or deletion
//             overtook, until that tab reloads.
//
// The rule is enforced, not requested: `npm run check:storage-port` fails on any
// use of `localStorage`, `sessionStorage`, `indexedDB` or `document.cookie`
// outside this file and the port's one other door, `themeBoot.js` (issue
// #302): a classic script inlined into <head> that reads the mode key and, only
// in a remembered personal browser, the theme, before the first paint. Both
// doors are scanned by the check and seen by the run-time trap in
// `e2e/storage-port-runtime.spec.ts`.
//
// What the port deliberately does NOT do in the `browser` state:
//   - catch errors. `localStorage` throws when storage is unavailable (private
//     mode, a policy, a file:// origin in some browsers) and when the quota is
//     exceeded, and callers tell those apart - the autosave reports "quota"
//     versus "unavailable". The port throws exactly what the browser throws.
//   - cache the `localStorage` object. It is looked up on every call, so a test
//     that replaces the global is honoured.

/**
 * Every key Loop Studio stores, with what kind of thing it holds. A key that is
 * not listed here cannot be passed to the port: the type is the registry.
 *
 *   mode        which kind of session this browser profile asked to start
 *               without being asked again (issue #297). Written only on an
 *               explicit choice, never read as a sign that a person was here.
 *   work        the document - diagram, frames, imported data, project lineage
 *   personal    something the person typed about themselves
 *   preference  how the app is set up in this browser
 *   onboarding  which first-run guidance has already been shown
 *   probe       never kept: written and removed in the same call by
 *               `storagePort.probeRoom`, the only door to it (it is not a
 *               `StorageKey`), to learn whether the browser has room
 *   session     the session mark (issue #818, part C): which reset or deletion
 *               the stored data last went through. A random id, or the mark a
 *               reset leaves; it names nobody and holds nothing of the work.
 *               Not a `StorageKey` either: only `storageSession` reads and
 *               writes it, and "Reset all" keeps it (as the mark).
 *
 * The keys earlier versions wrote and nothing reads or writes any more are in
 * `RETIRED_STORAGE_KEYS`, outside this registry and its type.
 */
export const STORAGE_KEYS = {
  'loop-studio:storage-mode': 'mode',
  'loop-studio:graph:v1': 'work',
  'loop-studio:author': 'personal',
  'loop-studio:theme': 'preference',
  'loop-studio/ui-locale/1': 'preference',
  'loop-studio:canvas-locked': 'preference',
  'loop-studio:focus-mode': 'preference',
  'loop-studio:filter-panel': 'preference',
  'loop-studio:activity-overlay': 'preference',
  'loop-studio:inputs-panel': 'preference',
  'loop-studio:summary-panel': 'preference',
  'loop-studio:kinds-panel': 'preference',
  'loop-studio:recent-accents': 'preference',
  'loop-studio/guided-tour/1': 'onboarding',
  'loop-studio/contextual-help/1': 'onboarding',
  'loop-studio/import-quickstart/1': 'onboarding',
  'loop-studio:capacity-probe': 'probe',
  'loop-studio:session': 'session',
} as const

/** #795 — the probe key: "Reset all" removes it with the others, and only
 *  `storagePort.probeRoom` writes it */
export const CAPACITY_PROBE_KEY = 'loop-studio:capacity-probe' satisfies keyof typeof STORAGE_KEYS

/**
 * #818 part C — the session mark. Every tab goes by the mark it found when it
 * came in; a tab whose mark is no longer the stored one has been overtaken by a
 * reset or a deletion in another tab, and stores nothing more.
 *
 *   id:<13>     set when a personal session starts on no mark or on a reset
 *               mark, and replaced by a new one at every "Delete work data"
 *   reset:<10>  "Reset all" began: everything else Loop Studio stores is to be
 *               removed. A tab that finds it finishes the removal.
 *   clean:<10>  that removal is complete. Kept, so that a tab which was open
 *               during the reset can tell that it happened.
 *
 * All three are 16 units long: one replaces another in a storage that has no
 * room left (measured 2026-12-07, Chromium: a same-length replacement is taken
 * where a new key is refused).
 */
export const SESSION_KEY = 'loop-studio:session' satisfies keyof typeof STORAGE_KEYS
const MARK_ID = 'id:'
const MARK_RESETTING = 'reset:'
const MARK_RESET_DONE = 'clean:'
const MARK_LENGTH = 16
const MARK_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
/** not a secret and not an identity: only unlikely to be made twice, which
 *  `Math.random` is enough for (the secure source is kept to the share
 *  encryption and the revision ids: `check:share-crypto`) */
function randomTail(length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) out += MARK_ALPHABET[Math.floor(Math.random() * MARK_ALPHABET.length)]
  return out
}
const newIdMark = () => MARK_ID + randomTail(MARK_LENGTH - MARK_ID.length)
const isUnfinishedReset = (mark: string | null | undefined): mark is string => typeof mark === 'string' && mark.startsWith(MARK_RESETTING)
/** #818 part C — is this mark the one a reset leaves (begun or complete)? */
export const isResetMark = (mark: string | null | undefined): boolean =>
  typeof mark === 'string' && (mark.startsWith(MARK_RESETTING) || mark.startsWith(MARK_RESET_DONE))

/** a key the port's `getItem` / `setItem` / `removeItem` take: every registered key but the probe and the session mark */
export type StorageKey = Exclude<keyof typeof STORAGE_KEYS, typeof CAPACITY_PROBE_KEY | typeof SESSION_KEY>

/**
 * Keys an earlier version stored and no code reads or writes any more. They are
 * not `StorageKey`s, so the port cannot be asked for one; "Reset all Loop Studio
 * data" still removes them, so a browser that ran the earlier version is left
 * with nothing of Loop Studio's after a reset.
 *
 *   loop-studio/whats-new/*  which in-app release note a profile was told about,
 *                            and which it opened (issue #296). The in-app notes
 *                            were removed in 2026-10.
 *   loop-studio:minimap-collapsed  whether the graph minimap was folded. The
 *                            minimap was removed in 2026-10 (v0.30.0); a stored
 *                            value is ignored.
 */
export const RETIRED_STORAGE_KEYS = ['loop-studio/whats-new/announced/1', 'loop-studio/whats-new/opened/1', 'loop-studio:minimap-collapsed'] as const

/**
 * #795 — what Loop Studio keeps for ONE TAB only, in `sessionStorage`: gone when
 * the tab closes, never seen by another tab, never the person's work or a
 * preference. Its own registry and its own door (`tabPort`), apart from
 * `STORAGE_KEYS`.
 *
 *   loop-studio:unsaved-at-unload  the page was left (a reload, a close, a
 *               navigation) while the autosave was being refused, so the next
 *               load of THIS tab can say that the last changes were not saved.
 *               `sessionStorage` has its own room: with `localStorage` full to
 *               the last unit this note is still written and still read after
 *               a reload of the same tab, where a new `localStorage` key is
 *               refused (measured 2026-12-05 in Chromium 151, Chrome 158 and
 *               Edge 158).
 *   loop-studio:did-not-open  #898 — the page stopped on a render error while the
 *               app was being drawn for the first time, in a personal session:
 *               the next start of THIS tab shows the recovery screen for the
 *               saved diagram instead of drawing it again (taken when read).
 *               Where it cannot be written, the next start draws the diagram
 *               as usual, and an error there shows the error screen again.
 */
export const TAB_STORAGE_KEYS = {
  'loop-studio:unsaved-at-unload': 'note',
  'loop-studio:did-not-open': 'note',
} as const
export type TabStorageKey = keyof typeof TAB_STORAGE_KEYS
export const UNSAVED_NOTE_KEY = 'loop-studio:unsaved-at-unload' satisfies TabStorageKey
/** #898 — this tab's last start stopped on a render error before the app was drawn: its next start shows the
 *  recovery screen for the saved diagram instead of drawing it again. Holds `1`, no text. */
export const DID_NOT_OPEN_KEY = 'loop-studio:did-not-open' satisfies TabStorageKey

/** the one key that may be read before the gate and written by a temporary session */
export const STORAGE_MODE_KEY = 'loop-studio:storage-mode' satisfies StorageKey
/** the document record: the one key "Delete work data" removes */
export const WORK_KEY = 'loop-studio:graph:v1' satisfies StorageKey

/** `personal`: this browser is trusted, stored work is restored; `temporary`: no
 *  stored work, author information or preference is read or stored - the mode
 *  key itself is the one exception, written only when the person asked */
export type StorageMode = 'personal' | 'temporary'
export const isStorageMode = (v: unknown): v is StorageMode => v === 'personal' || v === 'temporary'

export type StorageSessionState = 'gate' | 'browser' | 'memory' | 'closed'

/** thrown by every call made before the gate was answered. A caller that
 *  catches storage errors treats it like unavailable storage, which is the
 *  safe reading: nothing stored is seen and nothing is stored. */
export class StorageGateError extends Error {
  constructor(op: string, key: string) {
    super(`Loop Studio: storage ${op} of "${key}" before the storage gate was answered`)
    this.name = 'StorageGateError'
  }
}

/** #420 — thrown by a write or removal of the browser's work record while it is
 *  HELD: a record was found that this build could not read, and nothing may
 *  replace it until the person chose (download / try again / discard). The
 *  autosave reports it as a visible failure (`held`), never a silent skip. */
export class StorageHeldError extends Error {
  constructor(op: string) {
    super(`Loop Studio: the saved diagram could not be read and is kept as it is; storage ${op} refused`)
    this.name = 'StorageHeldError'
  }
}

/** #818 part C — thrown by a write or removal of the browser's work record while
 *  this page's writes are held back (`storageSession.holdWrites`): another tab
 *  is about to reset or delete. The autosave does not come this far: it waits
 *  (`writeAutosaveNow` in `graphStore`) and runs its own check afterwards. */
export class StorageWaitError extends Error {
  constructor(op: string) {
    super(`Loop Studio: another tab is resetting or deleting stored data; storage ${op} of the work record waits`)
    this.name = 'StorageWaitError'
  }
}

let state: StorageSessionState = 'gate'
/** #420 — the browser's work record is held (see `StorageHeldError`). Applies to
 *  the BROWSER record only: a temporary session's in-memory writes go on. */
let workHeld = false
/** #818 part C — the session mark this page goes by; `undefined` until it came
 *  in (`storageSession.enterSession`), and in the unit tests that open the door
 *  directly: then no write is checked against it. */
let myMark: string | null | undefined
/** #818 part C — this page's writes to the browser wait (see `holdWrites`) */
let writesHeld = false
/** the writes that waited: key → text, or null for a removal. Never the work record. */
let heldWrites = new Map<StorageKey, string | null>()
/** a start-up choice (`storageSession.remember`) that waited with them */
let heldRemember: { mode: StorageMode | null } | null = null
/** called (in a task of its own) after a write found another tab's mark */
let onOvertaken: (() => void) | null = null

/**
 * The stored session mark. `withWork`: where there is no mark of its own, also
 * look at the work record's key, where a reset that found no room for a mark
 * wrote it (`placeResetMark`). The work record is the person's document, so
 * this is asked only where the document may be read: a personal session.
 */
function readMark(withWork: boolean): string | null {
  const own = localStorage.getItem(SESSION_KEY)
  if (own !== null || !withWork) return own
  const work = localStorage.getItem(WORK_KEY)
  return work !== null && work.length === MARK_LENGTH && isUnfinishedReset(work) ? work : null
}

/**
 * Every key but the mark leaves the browser's storage; `present`: the keys that
 * were there. `markInWork`: the reset's mark is in the work record's key and
 * nowhere else (`placeResetMark`). That key then goes LAST: the others first
 * (which makes the room), then the mark under its own key, and only then the
 * work record's key, so that a removal cut short at any point leaves a mark to
 * finish it by.
 */
function removeAllButMark(present?: string[], markInWork?: string): void {
  for (const key of [...Object.keys(STORAGE_KEYS), ...RETIRED_STORAGE_KEYS]) {
    if (key === SESSION_KEY || (markInWork !== undefined && key === WORK_KEY)) continue
    if (present && localStorage.getItem(key) !== null) present.push(key)
    localStorage.removeItem(key)
  }
  if (markInWork === undefined) return
  localStorage.setItem(SESSION_KEY, markInWork)
  present?.push(WORK_KEY)
  localStorage.removeItem(WORK_KEY)
}

/** a reset that began (`mark`) and did not finish: the removal is made again
 *  from the start, without reading a value, and the mark says so. `inWork`: the
 *  mark is in the work record's key only. Returns the mark that is stored
 *  afterwards. Throws what the browser throws; the mark then still says
 *  "began". The caller has the storage to itself (`finishUnfinishedReset`). */
function finishReset(mark: string, inWork: boolean): string {
  removeAllButMark(undefined, inWork ? mark : undefined)
  const done = MARK_RESET_DONE + mark.slice(MARK_RESETTING.length)
  localStorage.setItem(SESSION_KEY, done)
  return done
}

/**
 * The first step of a reset: the mark, before anything is removed, so that a
 * reset cut short (the tab closed, the browser killed) can be finished by the
 * next tab that comes in. Two places, in this order:
 *   - the mark's own key: taken whenever a mark is there (same length) or the
 *     storage has room. Answer `own`.
 *   - no mark and no room: the work record's own key. A shorter value in a key
 *     that is there is always taken (measured 2026-12-07), the record is what a
 *     reset removes anyway, and the room it frees takes the mark under its own
 *     key right after (`own`); where even that is refused the mark stays in the
 *     work record's key (`work`) until the removal has made the room.
 * With neither (no room, no mark, no work record) there is nowhere to say that
 * the reset began, and a reset that cannot say so does not begin: a removal cut
 * short would leave nothing to finish it by. The browser's refusal is thrown,
 * and nothing was changed. So is what the browser throws when storage cannot be
 * written at all.
 */
function placeResetMark(mark: string): 'own' | 'work' {
  let noRoom: unknown
  try {
    localStorage.setItem(SESSION_KEY, mark)
    return 'own'
  } catch (e) {
    if (!isQuotaError(e)) throw e
    noRoom = e
  }
  if (localStorage.getItem(WORK_KEY) === null) throw noRoom
  localStorage.setItem(WORK_KEY, mark)
  try {
    localStorage.setItem(SESSION_KEY, mark)
    return 'own'
  } catch {
    return 'work'
  }
}

/** #818 part C — a personal session's page: is the stored mark still the one it
 *  goes by? When it is not, another tab reset or deleted without this page
 *  having been told to stop (the second line of defence; the first is the
 *  lock): the port closes, nothing more of this page is stored, and the page is
 *  told in a task of its own. */
function stillMine(): boolean {
  if (myMark === undefined || readMark(true) === myMark) return true
  state = 'closed'
  const told = onOvertaken
  if (told) setTimeout(told, 0)
  return false
}

/** #818 part C — may this write to the browser go through now? `false`: it was
 *  kept for later, or dropped because another tab's reset or deletion overtook
 *  this page. */
function mayWriteNow(key: StorageKey, value: string | null, op: string): boolean {
  if (writesHeld) {
    if (key === WORK_KEY) throw new StorageWaitError(op)
    heldWrites.set(key, value)
    return false
  }
  return stillMine()
}
/** #818 — counts `storageSession.use` calls (see `storageSession.opening`) */
let opening = 0
const refuseHeld = (key: StorageKey, op: string) => {
  if (workHeld && key === WORK_KEY) throw new StorageHeldError(op)
}
/** the temporary session's storage: same keys, same strings, page-lifetime only */
let memory = new Map<string, string>()

/** whether a storage error is the browser refusing for lack of room: the
 *  DOMException name across engines, and the legacy numeric codes (22 =
 *  Chromium / WebKit QUOTA_EXCEEDED_ERR, 1014 = Firefox NS_ERROR_DOM_QUOTA_REACHED) */
export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const err = e as { name?: unknown; code?: unknown }
  return err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014
}

/** what `storagePort.probeRoom` learned: `no-room` only when the browser itself
 *  refused for lack of room; `unknown` whenever nothing certain was learned */
export type RoomProbe = 'room' | 'no-room' | 'unknown'
/** what the mode key said when it was last read or written on this page */
let rememberedCache: StorageMode | null | undefined

export const storagePort = {
  /** the stored string, or `null` when the key is absent. Throws when storage is
   *  unavailable, and before the gate is answered. */
  getItem(key: StorageKey): string | null {
    switch (state) {
      case 'gate':
        throw new StorageGateError('read', key)
      case 'browser':
        // #818 part C — a write of this page that is waiting reads as written
        if (writesHeld && heldWrites.has(key)) return heldWrites.get(key) ?? null
        return localStorage.getItem(key)
      case 'memory':
        return memory.get(key) ?? null
      case 'closed':
        return null
    }
  },
  /** Throws when storage is unavailable or the quota is exceeded, and before the
   *  gate is answered. A temporary session's write never fails: it is a Map. */
  setItem(key: StorageKey, value: string): void {
    switch (state) {
      case 'gate':
        throw new StorageGateError('write', key)
      case 'browser':
        refuseHeld(key, 'write')
        if (!mayWriteNow(key, String(value), 'write')) return
        localStorage.setItem(key, value)
        return
      case 'memory':
        memory.set(key, String(value))
        return
      case 'closed':
        return
    }
  },
  /** Throws when storage is unavailable, and before the gate is answered. */
  removeItem(key: StorageKey): void {
    switch (state) {
      case 'gate':
        throw new StorageGateError('remove', key)
      case 'browser':
        refuseHeld(key, 'removal')
        if (!mayWriteNow(key, null, 'removal')) return
        localStorage.removeItem(key)
        return
      case 'memory':
        memory.delete(key)
        return
      case 'closed':
        return
    }
  },
  /**
   * #795 — whether `units` more UTF-16 units fit in this browser's storage RIGHT
   * NOW, learned the only way that holds in every browser: by writing them. The
   * probe key (its name counted in `units`) is written with a value of the rest,
   * and removed again in the same call whatever happened (a success, a refusal,
   * any other error). Nothing else is touched: the saved record and every other
   * key stay exactly as they were (measured 2026-12-05, Chromium 151, Chrome 158,
   * Edge 158: the browser refuses at exactly the unit, and a refused write
   * leaves nothing). Another tab of this origin is sent a `storage` event for
   * the write and one for the removal, of the probe key only.
   *
   * A personal browser only: a temporary session, a closed port, or too few
   * units to measure with a key of its own (fewer than the key's name) learn
   * nothing and write nothing (`unknown`). `no-room` only when the browser
   * itself refused for lack of room. A `room` answer holds for this moment and
   * this many units only. Throws before the gate is answered.
   *
   * A removal that fails after a write that landed turns `room` into `unknown`:
   * the key left behind holds the very room the answer was about (Lumi
   * 2026-12-05). Such a key is cleared by the next probe — its write replaces
   * the key, and its removal takes the key away whether that write landed or
   * was refused, so the answer is about the storage with the key gone — and by
   * Reset all.
   */
  probeRoom(units: number): RoomProbe {
    if (state === 'gate') throw new StorageGateError('probe', CAPACITY_PROBE_KEY)
    if (state !== 'browser') return 'unknown'
    const valueLength = units - CAPACITY_PROBE_KEY.length
    if (!Number.isInteger(valueLength) || valueLength < 0) return 'unknown'
    // #818 part C — the probe is a write and a removal: while this page's writes
    // wait for another tab, and after another tab's reset or deletion overtook
    // it, nothing is written and nothing is learned
    if (writesHeld || !stillMine()) return 'unknown'
    let verdict: RoomProbe = 'unknown'
    try {
      localStorage.setItem(CAPACITY_PROBE_KEY, 'x'.repeat(valueLength))
      verdict = 'room'
    } catch (e) {
      verdict = isQuotaError(e) ? 'no-room' : 'unknown'
    }
    try {
      localStorage.removeItem(CAPACITY_PROBE_KEY)
    } catch {
      // the key may hold the room just measured: say nothing certain. A refused write left nothing, so a
      // `no-room` stands.
      if (verdict === 'room') verdict = 'unknown'
    }
    return verdict
  },
}

/**
 * #795 — the door to this tab's own notes (`TAB_STORAGE_KEYS`), behind the same
 * session as `storagePort`: shut before the gate (every call throws), a
 * straight pass-through to `sessionStorage` in a personal browser. A temporary
 * session reads nothing and writes nothing here (it leaves nothing behind, and
 * its writes never fail, so it has nothing to note), but it may take back a
 * note the personal session before it wrote in this tab; after a reset the
 * door is shut like the other. Throws what the browser throws.
 */
export const tabPort = {
  getItem(key: TabStorageKey): string | null {
    if (state === 'gate') throw new StorageGateError('read', key)
    return state === 'browser' ? sessionStorage.getItem(key) : null
  },
  setItem(key: TabStorageKey, value: string): void {
    if (state === 'gate') throw new StorageGateError('write', key)
    if (state === 'browser') sessionStorage.setItem(key, value)
  },
  removeItem(key: TabStorageKey): void {
    if (state === 'gate') throw new StorageGateError('remove', key)
    if (state === 'browser' || state === 'memory') sessionStorage.removeItem(key)
  },
}

/**
 * The session behind the port: the ONLY code that changes the port's state, and
 * the only code that touches the mode key before the gate or from a temporary
 * session. Everything here that reaches `localStorage` directly says so.
 */
export const storageSession = {
  /** which door the port currently opens on */
  state(): StorageSessionState {
    return state
  },
  /** the kind of session running, or null before the gate and after a reset */
  mode(): StorageMode | null {
    return state === 'browser' ? 'personal' : state === 'memory' ? 'temporary' : null
  },

  /**
   * Answer the gate, or switch sessions later. `personal` opens the browser
   * door; `temporary` opens a FRESH in-memory store (a switch into a temporary
   * session starts from nothing, whatever was in memory before). The callers
   * that switch mid-session are the confirmation flows in the Settings area,
   * which have already asked what the switch does to the document.
   */
  use(mode: StorageMode): void {
    if (state === 'closed') throw new Error('Loop Studio: the storage session was reset; reload the page')
    memory = new Map()
    state = mode === 'personal' ? 'browser' : 'memory'
    opening += 1
  },

  /** #818 — which opening of the door this is: goes up with every `use`. What a
   *  page remembers about the browser's work record (the text it last read or
   *  wrote, `src/model/serialize.ts`) belongs to one opening; after another
   *  `use` (a session switch) it is not known again until read or written. */
  opening(): number {
    return opening
  },

  /**
   * The mode this browser profile asked to be started in without the gate, or
   * null when it never said (the gate is shown), when the value is not a mode,
   * when storage cannot be read, and ALWAYS in the portable file, which shows
   * the gate every time whatever a stored value says.
   *
   * Reads `localStorage` directly, in every state: this is the one read the
   * gate is allowed before it is answered, and it reads nothing else.
   */
  readRemembered(): StorageMode | null {
    if (buildKind() === 'portable') return (rememberedCache = null)
    // #818 part C — this page goes by a reset that began and is not finished:
    // the choice is one of the keys that reset removes, and is not read
    if (isUnfinishedReset(myMark)) return (rememberedCache = null)
    try {
      const v = localStorage.getItem(STORAGE_MODE_KEY)
      return (rememberedCache = isStorageMode(v) ? v : null)
    } catch {
      return (rememberedCache = null)
    }
  },

  /**
   * What the last `readRemembered()` or `remember()` on this page established,
   * WITHOUT touching storage again: the Settings area shows it, and a
   * temporary session must not read the browser's storage a second time for
   * it. `undefined` until the boot has read it.
   */
  remembered(): StorageMode | null | undefined {
    return rememberedCache
  },

  /**
   * Remember a mode (the person ticked the box), or forget it (`null`). Writes
   * `localStorage` directly, in every state: a temporary session may store this
   * one non-sensitive key and nothing else. A no-op in the portable file, which
   * never remembers a mode. Best effort: storage that cannot be written leaves
   * the gate in place next time, which is the safe outcome.
   */
  remember(mode: StorageMode | null): void {
    if (buildKind() === 'portable') return
    // #818 part C — the mode key is one of "every key" a reset removes, so this
    // write follows the same two rules as a write through the port:
    //   - while this page's writes wait for another tab, the choice waits with
    //     them (`heldRemember`): it is written when nothing happened, and
    //     dropped when a reset or a deletion did (`releaseWrites`). It was made
    //     before that reset, and must not come back after it.
    //   - a personal session that another tab's reset or deletion overtook
    //     writes nothing more (`stillMine`).
    // A page with no personal session (the gate, a temporary session) goes by
    // no stored data, so nothing overtakes it: a choice made there after
    // another tab's reset is a new choice, and is written.
    //   - a page that goes by a reset which began and is not finished stores no
    //     choice: finishing that reset removes every key, this one included.
    if (writesHeld) {
      heldRemember = { mode }
      return
    }
    if (isUnfinishedReset(myMark)) {
      rememberedCache = null
      return
    }
    if (state === 'browser' && !stillMine()) return
    try {
      if (mode === null) localStorage.removeItem(STORAGE_MODE_KEY)
      else localStorage.setItem(STORAGE_MODE_KEY, mode)
      rememberedCache = mode
    } catch {
      /* unwritable storage: nothing is remembered, the gate returns */
      rememberedCache = null
    }
  },

  /** #420 — hold the browser's work record: every write and removal of it is
   *  refused (`StorageHeldError`) until `releaseWork` or `discardHeldWork`. */
  holdWork(): void {
    workHeld = true
  },
  /** #420 — the record was read again and is readable (or gone): writes go on */
  releaseWork(): void {
    workHeld = false
  },
  isWorkHeld(): boolean {
    return workHeld
  },
  /** #420 — the person confirmed Discard on the recovery screen: the held record
   *  leaves the browser's storage, and the hold ends. Throws what the browser
   *  throws, before the hold ends.
   *  #818 part C — a removal like any other: while this page's writes wait for
   *  another tab it throws `StorageWaitError` and removes nothing; after
   *  another tab's reset or deletion overtook this page it removes nothing,
   *  the port closes and the answer is `false` (the hold stays: that record is
   *  no longer this page's to remove). `true`: removed. */
  discardHeldWork(): boolean {
    if (writesHeld) throw new StorageWaitError('removal')
    if (!stillMine()) return false
    localStorage.removeItem(WORK_KEY)
    workHeld = false
    return true
  },
  /** #420 review — call `fn` when ANOTHER tab of this origin changes the
   *  browser's work record (or clears storage): the browser's `storage` event,
   *  which never fires for this page's own writes. Returns the unsubscribe. */
  onOtherTabWorkChange(fn: () => void): () => void {
    if (typeof window === 'undefined') return () => {}
    const onEvent = (e: StorageEvent) => {
      if (e.key === WORK_KEY || e.key === null) fn()
    }
    window.addEventListener('storage', onEvent)
    return () => window.removeEventListener('storage', onEvent)
  },
  /** #420 — the browser's work record, read straight from `localStorage` whatever
   *  the session (a temporary session switching back to personal checks it
   *  before writing). Throws what the browser throws. */
  peekBrowserWork(): string | null {
    return localStorage.getItem(WORK_KEY)
  },

  // ── #818 part C: the session mark, and what a page does around another tab's
  //    reset or deletion. The lock and the messages between tabs are in
  //    `sessionLock.ts`; everything that touches storage is here.

  /** the mark this page goes by; `undefined` before it came in */
  sessionMark(): string | null | undefined {
    return myMark
  },
  /** the mark the browser holds right now. Storage that cannot be read tells
   *  nothing: the answer is then the mark this page goes by. */
  readSessionMark(): string | null {
    try {
      return readMark(state === 'browser')
    } catch {
      return myMark ?? null
    }
  },
  /**
   * The page comes in (it holds the shared lock, or there are no locks), or it
   * takes up the mark another tab left: from here it goes by the mark that is
   * stored. Before the gate this reads the mark's own key and no other, and it
   * changes nothing.
   *
   * `true`: that mark is a reset that began and did not finish. Nothing is
   * removed here: other tabs may hold the shared lock too, and a removal is
   * made with the storage to one tab alone, like the reset it belongs to. The
   * caller (`sessionLock`) asks for the exclusive lock and finishes there
   * (`finishUnfinishedReset`); until then the page reads nothing stored.
   */
  enterSession(): boolean {
    try {
      const mark = readMark(state === 'browser')
      myMark = mark
      return isUnfinishedReset(mark)
    } catch {
      /* storage cannot be read: no mark to go by, as before part C */
    }
    return false
  },
  /**
   * A reset that began and did not finish is finished: every key but the mark
   * is removed again, without reading a value, and the mark turns to
   * "complete". ONLY with the storage to this page alone (the exclusive lock:
   * `sessionLock`), so that no other tab writes while keys are removed.
   * `withWork`: the work record's key may be looked at for the mark (a personal
   * session is opening or open); before the gate only the mark's own key is.
   *
   * `true`: finished here. `false`: no reset is unfinished (another tab
   * finished it first), and nothing was changed. Throws what the browser throws
   * when it refuses a removal: the mark then still says "began", and the caller
   * must not let the page go on to the gate or the app.
   */
  finishUnfinishedReset(withWork: boolean): boolean {
    const own = localStorage.getItem(SESSION_KEY)
    if (isUnfinishedReset(own)) {
      myMark = finishReset(own, false)
      return true
    }
    if (own !== null || !withWork) return false
    const mark = readMark(true)
    if (!isUnfinishedReset(mark)) return false
    myMark = finishReset(mark, true)
    return true
  },
  /**
   * A personal session is about to open (the caller holds the lock that keeps
   * two tabs from doing this at once): the browser gets an id where it has no
   * mark or a finished reset's, and this page goes by it. With no room for one,
   * the page goes by what is there.
   *
   * `true`: a reset that began and did not finish is stored, under the mark's
   * own key or in the work record's key (which may be looked at now). Nothing
   * is claimed and nothing is removed; the caller finishes that reset with the
   * storage to itself first (`sessionLock.personal`).
   */
  claimSession(): boolean {
    try {
      const mark = readMark(true)
      if (isUnfinishedReset(mark)) return true
      myMark = mark
      if (mark === null || isResetMark(mark)) {
        const id = newIdMark()
        localStorage.setItem(SESSION_KEY, id)
        myMark = id
      }
    } catch {
      /* no room for an id, or storage cannot be used: the page goes by what it read */
    }
    return false
  },
  /** call `fn` after a write of this page found another tab's mark and the port
   *  closed (the second line of defence, behind the lock) */
  onOvertaken(fn: (() => void) | null): void {
    onOvertaken = fn
  },
  /** call `fn` when ANOTHER tab changes the session mark (or clears storage, or
   *  writes a reset mark into the work record's key). Returns the unsubscribe. */
  onOtherTabMarkChange(fn: () => void): () => void {
    if (typeof window === 'undefined') return () => {}
    const onEvent = (e: StorageEvent) => {
      if (e.key === SESSION_KEY || e.key === null || (e.key === WORK_KEY && isUnfinishedReset(e.newValue))) fn()
    }
    window.addEventListener('storage', onEvent)
    return () => window.removeEventListener('storage', onEvent)
  },

  /**
   * This page's writes to the browser wait: another tab asked for the storage
   * to itself (a reset or a deletion), or this page did. A write of any key but
   * the work record is kept and reads back as written; a write of the work
   * record throws `StorageWaitError` (the autosave waits by itself, before it
   * gets here). A temporary session's writes go to memory and never wait.
   */
  holdWrites(): void {
    writesHeld = true
  },
  /** The wait is over. `store`: nothing happened meanwhile, and what waited is
   *  written now, as it would have been; otherwise it is dropped. */
  releaseWrites(store: boolean): void {
    writesHeld = false
    const held = heldWrites
    const choice = heldRemember
    heldWrites = new Map()
    heldRemember = null
    // (a closed port: this page reset, or was overtaken; nothing of it is stored)
    if (!store || state === 'closed') return
    // the start-up choice is written from any session (a temporary one may
    // store it); the rest belongs to a personal session only
    if (choice) this.remember(choice.mode)
    if (state !== 'browser') return
    for (const [key, value] of held) {
      try {
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
      } catch {
        /* refused now, as it could have been then */
      }
    }
  },
  /** do this page's writes to the browser wait right now? */
  writesHeld(): boolean {
    return writesHeld && state === 'browser'
  },
  /** the port closes until the page reloads: this page was overtaken by another
   *  tab's reset or deletion, and nothing more of it is stored */
  close(): void {
    state = 'closed'
  },

  /**
   * "Delete work data", with the storage to this page alone (the exclusive
   * lock, where there are locks): a new id first, so that every other tab can
   * tell, then the browser's work record is replaced by `emptied` in ONE write.
   * The record is never absent in between, so no other tab starts on "no
   * record" and stores a sample over the deletion. With no mark and no room for
   * one, the write comes first (it frees the room) and the id after it;
   * `marked` is false when there was no room even then, and the caller must
   * not report the deletion as complete. A record this build could not read
   * (#420) is replaced like any other, and the hold ends. Throws what the
   * browser throws; the mark is then put back as it was.
   */
  emptyBrowserWork(emptied: string): { marked: boolean } {
    const before = localStorage.getItem(SESSION_KEY)
    const id = newIdMark()
    let marked = false
    try {
      localStorage.setItem(SESSION_KEY, id)
      marked = true
    } catch (e) {
      if (!isQuotaError(e)) throw e
    }
    try {
      localStorage.setItem(WORK_KEY, emptied)
    } catch (e) {
      if (marked) {
        try {
          if (before === null) localStorage.removeItem(SESSION_KEY)
          else localStorage.setItem(SESSION_KEY, before)
        } catch {
          /* the new id stays: other tabs open the record again, which is as it was */
        }
      }
      throw e
    }
    workHeld = false
    if (!marked) {
      try {
        localStorage.setItem(SESSION_KEY, id)
        marked = true
      } catch {
        /* no room for a mark even now */
      }
    }
    if (marked) myMark = id
    return { marked }
  },

  /**
   * "Reset all Loop Studio data", with the storage to this page alone (the
   * exclusive lock, where there are locks). The reset mark goes in first
   * (`placeResetMark`); then every registered key but the mark, and every
   * retired one, is removed from the browser's storage (the mode key included,
   * so the gate is shown again), this tab's notes are removed from
   * `sessionStorage`, the mark is turned into "complete", the temporary store
   * is emptied, and the port closes until the page reloads, so that no flush on
   * the way out can store anything again. The mark stays: a tab that was open
   * during the reset tells from it that the reset happened. Returns the keys
   * that were present.
   *
   * Throws what the browser throws. When that is the mark itself (storage
   * cannot be written at all, or it has no room for the mark and no work
   * record to put it in), the reset did not begin: nothing was changed and the
   * session goes on. A reset that cannot say that it began removes nothing.
   * When it is a removal, the reset HAS begun, whether that was the first key
   * or a later one: keys that went cannot be put back, so the mark stays as
   * "began", this page's port closes like after a reset that went through, and
   * the next tab that comes in finishes the removal, with the storage to
   * itself (`finishUnfinishedReset`). The caller reports the failure (#423);
   * pressing Confirm again starts over.
   */
  resetAll(): string[] {
    const removed: string[] = []
    const mark = MARK_RESETTING + randomTail(MARK_LENGTH - MARK_RESETTING.length)
    const where = placeResetMark(mark)
    // from here the reset has begun: nothing more of this page is stored
    myMark = mark
    memory = new Map()
    state = 'closed'
    removeAllButMark(removed, where === 'work' ? mark : undefined)
    try {
      const done = MARK_RESET_DONE + mark.slice(MARK_RESETTING.length)
      localStorage.setItem(SESSION_KEY, done)
      myMark = done
    } catch {
      /* the mark still says "began": the next tab that comes in removes again, and finds nothing */
    }
    // #795 — and this tab's notes: nothing of Loop Studio's is left in the tab
    // either. Best effort: where the tab's storage cannot be reached, no note
    // was ever written there, and the reset goes on.
    try {
      for (const key of Object.keys(TAB_STORAGE_KEYS)) sessionStorage.removeItem(key)
    } catch {
      /* no tab storage: nothing to remove */
    }
    return removed
  },

  /** TESTS ONLY: back to the gate, with an empty memory store. */
  __resetForTests(): void {
    memory = new Map()
    state = 'gate'
    rememberedCache = undefined
    myMark = undefined
    writesHeld = false
    heldWrites = new Map()
    heldRemember = null
    onOvertaken = null
  },
}
