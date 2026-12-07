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
//             thing that may be read before that is the one non-sensitive mode
//             key, through `storageSession.readRemembered()`, and the only
//             thing that may be written is that same key, through
//             `storageSession.remember()`.
//   browser   a personal browser: the port is a straight pass-through to
//             `localStorage` - same keys, same values, same exceptions.
//   memory    a temporary session: the same keys and values, held in a Map that
//             lives as long as the page. Nothing the previous person left is
//             read, nothing is left for the next one. A crash or a forced close
//             needs no clean-up step, because nothing was ever stored.
//   closed    after "Reset all Loop Studio data", until the page reloads: reads
//             find nothing and writes are dropped, so the autosave flush that
//             runs on `pagehide` cannot store the document again.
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
} as const

/** #795 — the probe key: "Reset all" removes it with the others, and only
 *  `storagePort.probeRoom` writes it */
export const CAPACITY_PROBE_KEY = 'loop-studio:capacity-probe' satisfies keyof typeof STORAGE_KEYS

/** a key the port's `getItem` / `setItem` / `removeItem` take: every registered key but the probe */
export type StorageKey = Exclude<keyof typeof STORAGE_KEYS, typeof CAPACITY_PROBE_KEY>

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
 */
export const TAB_STORAGE_KEYS = {
  'loop-studio:unsaved-at-unload': 'note',
} as const
export type TabStorageKey = keyof typeof TAB_STORAGE_KEYS
export const UNSAVED_NOTE_KEY = 'loop-studio:unsaved-at-unload' satisfies TabStorageKey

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

let state: StorageSessionState = 'gate'
/** #420 — the browser's work record is held (see `StorageHeldError`). Applies to
 *  the BROWSER record only: a temporary session's in-memory writes go on. */
let workHeld = false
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
    try {
      if (mode === null) localStorage.removeItem(STORAGE_MODE_KEY)
      else localStorage.setItem(STORAGE_MODE_KEY, mode)
      rememberedCache = mode
    } catch {
      /* unwritable storage: nothing is remembered, the gate returns */
      rememberedCache = null
    }
  },

  /**
   * Remove ONE record from the browser's storage, whatever session is running:
   * "Delete work data" from a temporary session removes the document the
   * browser holds, not the temporary one. Throws what the browser throws.
   */
  removeFromBrowser(key: StorageKey): void {
    refuseHeld(key, 'removal')
    localStorage.removeItem(key)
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
  /** #420 — the person confirmed Discard (or Delete work data): the held record
   *  leaves the browser's storage, and the hold ends. Throws what the browser
   *  throws, before the hold ends. */
  discardHeldWork(): void {
    localStorage.removeItem(WORK_KEY)
    workHeld = false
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

  /**
   * "Reset all Loop Studio data": every registered key, and every retired one,
   * is removed from the browser's storage (the mode key included, so the gate
   * is shown again), this tab's notes are removed from `sessionStorage`, the
   * temporary store is emptied, and the port closes until the page reloads, so
   * that no flush on the way out can store anything again. Returns the keys
   * that were present. Throws what the browser throws, before anything closes.
   */
  resetAll(): string[] {
    const removed: string[] = []
    for (const key of [...Object.keys(STORAGE_KEYS), ...RETIRED_STORAGE_KEYS]) {
      if (localStorage.getItem(key) !== null) removed.push(key)
      localStorage.removeItem(key)
    }
    // #795 — and this tab's notes: nothing of Loop Studio's is left in the tab
    // either. Best effort: where the tab's storage cannot be reached, no note
    // was ever written there, and the reset goes on.
    try {
      for (const key of Object.keys(TAB_STORAGE_KEYS)) sessionStorage.removeItem(key)
    } catch {
      /* no tab storage: nothing to remove */
    }
    memory = new Map()
    state = 'closed'
    return removed
  },

  /** TESTS ONLY: back to the gate, with an empty memory store. */
  __resetForTests(): void {
    memory = new Map()
    state = 'gate'
    rememberedCache = undefined
  },
}
