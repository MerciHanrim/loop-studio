import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CAPACITY_PROBE_KEY,
  RETIRED_STORAGE_KEYS,
  STORAGE_KEYS,
  WORK_KEY,
  STORAGE_MODE_KEY,
  StorageGateError,
  TAB_STORAGE_KEYS,
  UNSAVED_NOTE_KEY,
  DID_NOT_OPEN_KEY,
  storagePort,
  storageSession,
  tabPort,
  type StorageKey,
} from './storagePort'

// Issue #297, step 1 — the port is a straight pass-through. These tests pin the
// three things a caller relies on and that a later "improvement" would break:
// the values are untouched, the browser's exceptions come through as they are,
// and the global is looked up on every call. (vitest env is `node`.)

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
}

const KEY: StorageKey = 'loop-studio:theme'
let mem: MemStorage

beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
})
afterEach(() => vi.unstubAllGlobals())

describe('storagePort — a pass-through to localStorage', () => {
  it('reads, writes and removes the exact string under the exact key', () => {
    expect(storagePort.getItem(KEY)).toBeNull()
    storagePort.setItem(KEY, 'dark')
    expect(mem.m.get('loop-studio:theme')).toBe('dark')
    expect(storagePort.getItem(KEY)).toBe('dark')
    storagePort.removeItem(KEY)
    expect(mem.m.has('loop-studio:theme')).toBe(false)
    expect(storagePort.getItem(KEY)).toBeNull()
  })

  it('does not transform a value: what is stored is byte for byte what was passed', () => {
    const value = JSON.stringify({ name: '한림', note: 'a "quoted" note\nsecond line', n: [1, 2.5, null] })
    storagePort.setItem('loop-studio:author', value)
    expect(mem.m.get('loop-studio:author')).toBe(value)
    expect(storagePort.getItem('loop-studio:author')).toBe(value)
  })

  it('throws exactly what the browser throws — the caller tells quota from unavailable', () => {
    const quota = new DOMException('full', 'QuotaExceededError')
    vi.stubGlobal('localStorage', {
      getItem() { throw new Error('denied') },
      setItem() { throw quota },
      removeItem() { throw new Error('denied') },
    })
    let caught: unknown
    try {
      storagePort.setItem(KEY, 'x')
    } catch (e) {
      caught = e
    }
    expect(caught).toBe(quota) // the same object, not a wrapper
    expect(() => storagePort.getItem(KEY)).toThrow('denied')
    expect(() => storagePort.removeItem(KEY)).toThrow('denied')
  })

  it('throws when there is no localStorage at all, as a direct call would', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('localStorage', undefined)
    expect(() => storagePort.getItem(KEY)).toThrow()
    expect(() => storagePort.setItem(KEY, 'x')).toThrow()
  })

  it('looks the global up on every call, so a replaced localStorage is honoured', () => {
    storagePort.setItem(KEY, 'light')
    const other = new MemStorage()
    vi.stubGlobal('localStorage', other)
    expect(storagePort.getItem(KEY)).toBeNull() // the new storage is empty
    storagePort.setItem(KEY, 'dark')
    expect(other.m.get('loop-studio:theme')).toBe('dark')
    expect(mem.m.get('loop-studio:theme')).toBe('light') // the old one was not touched
  })
})

describe('storagePort — the key registry', () => {
  // #795 step 2: seventeen, was sixteen — the probe key, never kept (written and
  // removed in one call by `probeRoom`), so "Reset all" removes it too
  // #471 (b): sixteen, was fifteen — the Kinds panel's open/folded choice joins
  // v0.30.0: fifteen, was sixteen — the minimap's choice is a retired key now
  // #818 part C: eighteen, was seventeen — the session mark, which only
  // `storageSession` reads and writes, and which "Reset all" keeps (as the mark)
  it('lists the eighteen keys Loop Studio uses, by kind', () => {
    const byKind: Record<string, string[]> = {}
    for (const [key, kind] of Object.entries(STORAGE_KEYS)) (byKind[kind] ??= []).push(key)
    expect(Object.keys(STORAGE_KEYS)).toHaveLength(18)
    expect(byKind.session).toEqual(['loop-studio:session'])
    expect(byKind.probe).toEqual(['loop-studio:capacity-probe'])
    expect(CAPACITY_PROBE_KEY).toBe('loop-studio:capacity-probe')
    // issue #297 - the one key read before the gate and written by a temporary session
    expect(byKind.mode).toEqual(['loop-studio:storage-mode'])
    expect(STORAGE_MODE_KEY).toBe('loop-studio:storage-mode')
    expect(byKind.work).toEqual(['loop-studio:graph:v1'])
    expect(byKind.personal).toEqual(['loop-studio:author'])
    expect(byKind.preference).toHaveLength(10) // #471 (b): +1 (loop-studio:kinds-panel)
    expect(byKind.onboarding).toEqual(['loop-studio/guided-tour/1', 'loop-studio/contextual-help/1', 'loop-studio/import-quickstart/1'])
    expect(Object.keys(byKind).sort()).toEqual(['mode', 'onboarding', 'personal', 'preference', 'probe', 'session', 'work'])
  })

  // 2026-10 - the in-app release notes (issue #296) were removed; their two keys
  // are only ever deleted, never stored. v0.30.0 - the minimap's choice joined
  // them when the minimap was removed.
  it('keeps the What’s new keys and the minimap’s choice only as retired keys, apart from the registry', () => {
    expect([...RETIRED_STORAGE_KEYS]).toEqual(['loop-studio/whats-new/announced/1', 'loop-studio/whats-new/opened/1', 'loop-studio:minimap-collapsed'])
    for (const k of RETIRED_STORAGE_KEYS) expect(Object.keys(STORAGE_KEYS), k).not.toContain(k)
  })

  it('names every key by its real stored spelling (a rename would orphan saved data)', () => {
    expect(Object.keys(STORAGE_KEYS).sort()).toEqual(
      [
        'loop-studio:storage-mode',
        'loop-studio/contextual-help/1',
        'loop-studio/guided-tour/1',
        'loop-studio/import-quickstart/1',
        'loop-studio/ui-locale/1',
        'loop-studio:activity-overlay',
        'loop-studio:author',
        'loop-studio:canvas-locked',
        'loop-studio:capacity-probe',
        'loop-studio:filter-panel',
        'loop-studio:focus-mode',
        'loop-studio:graph:v1',
        'loop-studio:inputs-panel',
        'loop-studio:kinds-panel',
        'loop-studio:recent-accents',
        'loop-studio:session',
        'loop-studio:summary-panel',
        'loop-studio:theme',
      ].sort(),
    )
  })
})

// Issue #297 - the session behind the port. The global test setup opens the
// browser door before every test; these put the port back where a page starts.
describe('storageSession — the gate', () => {
  beforeEach(() => storageSession.__resetForTests())

  it('starts shut: every call throws a StorageGateError and touches no storage', () => {
    expect(storageSession.state()).toBe('gate')
    expect(storageSession.mode()).toBeNull()
    expect(() => storagePort.getItem(KEY)).toThrow(StorageGateError)
    expect(() => storagePort.setItem(KEY, 'dark')).toThrow(StorageGateError)
    expect(() => storagePort.removeItem(KEY)).toThrow(StorageGateError)
    expect(mem.m.size).toBe(0)
  })

  it('the mode key is the one read allowed before the gate, and only a mode counts', () => {
    expect(storageSession.readRemembered()).toBeNull()
    mem.m.set(STORAGE_MODE_KEY, 'personal')
    expect(storageSession.readRemembered()).toBe('personal')
    mem.m.set(STORAGE_MODE_KEY, 'temporary')
    expect(storageSession.readRemembered()).toBe('temporary')
    mem.m.set(STORAGE_MODE_KEY, 'yes')
    expect(storageSession.readRemembered()).toBeNull()
    expect(storageSession.state()).toBe('gate') // reading it opens nothing
  })

  it('reads the mode key as null when storage throws, instead of throwing', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied') } })
    expect(storageSession.readRemembered()).toBeNull()
  })

  it('remember() writes the mode key and nothing else; null forgets it; it never throws', () => {
    storageSession.remember('personal')
    expect([...mem.m.entries()]).toEqual([[STORAGE_MODE_KEY, 'personal']])
    storageSession.remember('temporary')
    expect([...mem.m.entries()]).toEqual([[STORAGE_MODE_KEY, 'temporary']])
    storageSession.remember(null)
    expect(mem.m.size).toBe(0)
    vi.stubGlobal('localStorage', { setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } })
    expect(() => storageSession.remember('personal')).not.toThrow()
  })
})

describe('storageSession — the two doors', () => {
  beforeEach(() => storageSession.__resetForTests())

  it('personal opens the browser door: a pass-through to localStorage', () => {
    storageSession.use('personal')
    expect(storageSession.state()).toBe('browser')
    expect(storageSession.mode()).toBe('personal')
    storagePort.setItem(KEY, 'dark')
    expect(mem.m.get('loop-studio:theme')).toBe('dark')
    expect(storagePort.getItem(KEY)).toBe('dark')
  })

  it('temporary opens an in-memory door: the same keys and values, and localStorage is never touched', () => {
    mem.m.set('loop-studio:theme', 'dark') // what the previous person left
    mem.m.set('loop-studio:author', '{"name":"previous person"}')
    const before = [...mem.m.entries()]
    storageSession.use('temporary')
    expect(storageSession.state()).toBe('memory')
    expect(storageSession.mode()).toBe('temporary')
    expect(storagePort.getItem(KEY)).toBeNull() // not the previous person's theme
    expect(storagePort.getItem('loop-studio:author')).toBeNull()
    storagePort.setItem(KEY, 'light')
    storagePort.setItem('loop-studio:graph:v1', '{"nodes":[]}')
    expect(storagePort.getItem(KEY)).toBe('light')
    storagePort.removeItem(KEY)
    expect(storagePort.getItem(KEY)).toBeNull()
    expect([...mem.m.entries()]).toEqual(before) // byte for byte what it was
  })

  it('a switch into a temporary session starts from nothing, whatever memory held before', () => {
    storageSession.use('temporary')
    storagePort.setItem(KEY, 'light')
    storageSession.use('temporary')
    expect(storagePort.getItem(KEY)).toBeNull()
  })

  it('a temporary session never fails a write: the quota is not involved', () => {
    vi.stubGlobal('localStorage', { setItem() { throw new DOMException('full', 'QuotaExceededError') } })
    storageSession.use('temporary')
    expect(() => storagePort.setItem('loop-studio:graph:v1', 'x'.repeat(10_000))).not.toThrow()
  })

  // #818 part C — was `removeFromBrowser`: the browser's record is replaced by
  // an emptied one, never absent (more in sessionMark.test.ts)
  it('emptyBrowserWork replaces the record in localStorage whatever door is open', () => {
    mem.m.set('loop-studio:graph:v1', '{}')
    storageSession.use('temporary')
    storagePort.setItem('loop-studio:graph:v1', '{"mine":true}')
    storageSession.emptyBrowserWork('{"nodes":[]}')
    expect(mem.m.get('loop-studio:graph:v1')).toBe('{"nodes":[]}')
    expect(storagePort.getItem('loop-studio:graph:v1')).toBe('{"mine":true}') // the temporary one stays
  })
})

describe('storageSession — reset all', () => {
  beforeEach(() => storageSession.__resetForTests())

  // #818 part C — every key but the session mark, which stays as the mark of
  // the reset (sessionMark.test.ts)
  it('removes every registered and every retired key but the session mark from localStorage, empties memory, and closes the port until a reload', () => {
    const all = [...Object.keys(STORAGE_KEYS).filter((k) => k !== 'loop-studio:session'), ...RETIRED_STORAGE_KEYS]
    for (const key of all) mem.m.set(key, 'v')
    mem.m.set('someone-elses-key', 'kept')
    storageSession.use('personal')
    const removed = storageSession.resetAll()
    expect(removed.sort()).toEqual(all.sort())
    expect([...mem.m.entries()]).toEqual([
      ['someone-elses-key', 'kept'],
      ['loop-studio:session', expect.stringMatching(/^clean:[a-z0-9]{10}$/)],
    ])
    expect(storageSession.state()).toBe('closed')
    expect(storageSession.mode()).toBeNull()
    // the flush on the way out finds a closed door: nothing is stored again
    storagePort.setItem('loop-studio:graph:v1', '{"nodes":[]}')
    expect(storagePort.getItem('loop-studio:graph:v1')).toBeNull()
    expect(mem.m.has('loop-studio:graph:v1')).toBe(false)
    expect(() => storageSession.use('personal')).toThrow(/reload/)
  })

  it('reports only the keys that were present', () => {
    mem.m.set('loop-studio:theme', 'dark')
    storageSession.use('temporary')
    expect(storageSession.resetAll()).toEqual(['loop-studio:theme'])
  })
})

// Issue #795 — the door to this tab's own notes, behind the same session.
describe('tabPort — this tab’s notes, in sessionStorage', () => {
  let tab: MemStorage
  beforeEach(() => {
    tab = new MemStorage()
    vi.stubGlobal('sessionStorage', tab)
    storageSession.__resetForTests()
  })

  it('registers two keys, apart from the stored keys', () => {
    expect(TAB_STORAGE_KEYS).toEqual({ 'loop-studio:unsaved-at-unload': 'note', 'loop-studio:did-not-open': 'note' })
    expect(UNSAVED_NOTE_KEY).toBe('loop-studio:unsaved-at-unload')
    expect(DID_NOT_OPEN_KEY).toBe('loop-studio:did-not-open')
    expect(Object.keys(STORAGE_KEYS)).not.toContain(UNSAVED_NOTE_KEY)
    expect(Object.keys(STORAGE_KEYS)).not.toContain(DID_NOT_OPEN_KEY)
  })

  it('is shut before the gate: every call throws and touches no storage', () => {
    expect(() => tabPort.getItem(UNSAVED_NOTE_KEY)).toThrow(StorageGateError)
    expect(() => tabPort.setItem(UNSAVED_NOTE_KEY, 'quota')).toThrow(StorageGateError)
    expect(() => tabPort.removeItem(UNSAVED_NOTE_KEY)).toThrow(StorageGateError)
    expect(tab.m.size + mem.m.size).toBe(0)
  })

  it('a personal browser: a pass-through to sessionStorage, never to localStorage', () => {
    storageSession.use('personal')
    tabPort.setItem(UNSAVED_NOTE_KEY, 'quota')
    expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']])
    expect(mem.m.size).toBe(0)
    expect(tabPort.getItem(UNSAVED_NOTE_KEY)).toBe('quota')
    tabPort.removeItem(UNSAVED_NOTE_KEY)
    expect(tab.m.size).toBe(0)
  })

  it('a temporary session reads and writes nothing, but may take back a note left before it', () => {
    tab.m.set(UNSAVED_NOTE_KEY, 'quota')
    storageSession.use('temporary')
    expect(tabPort.getItem(UNSAVED_NOTE_KEY)).toBeNull()
    tabPort.setItem(UNSAVED_NOTE_KEY, 'other')
    expect(tab.m.get(UNSAVED_NOTE_KEY)).toBe('quota')
    tabPort.removeItem(UNSAVED_NOTE_KEY)
    expect(tab.m.size).toBe(0)
  })

  it('after Reset all the note is gone and the door is shut like the other', () => {
    storageSession.use('personal')
    tabPort.setItem(UNSAVED_NOTE_KEY, 'quota')
    storageSession.resetAll()
    expect(tab.m.size).toBe(0)
    tabPort.setItem(UNSAVED_NOTE_KEY, 'quota')
    expect(tab.m.size).toBe(0)
    expect(tabPort.getItem(UNSAVED_NOTE_KEY)).toBeNull()
  })

  it('throws what the browser throws, in a personal browser', () => {
    storageSession.use('personal')
    vi.stubGlobal('sessionStorage', {
      setItem: () => {
        throw Object.assign(new Error('blocked'), { name: 'SecurityError' })
      },
    })
    expect(() => tabPort.setItem(UNSAVED_NOTE_KEY, 'quota')).toThrow(/blocked/)
  })
})

// #795 step 2 — the probe: whether N more UTF-16 units fit right now, learned by
// writing them under the probe key and removing it again in the same call. A
// storage that refuses past a limit of units (keys and values counted together,
// as Chromium, Chrome and Edge did when measured on 2026-12-05).
class LimitedStorage {
  m = new Map<string, string>()
  calls: string[] = []
  limit: number
  constructor(limit: number) {
    this.limit = limit
  }
  held() {
    let n = 0
    for (const [k, v] of this.m) n += k.length + v.length
    return n
  }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) {
    this.calls.push(`set ${k}`)
    const old = this.m.has(k) ? k.length + this.m.get(k)!.length : 0
    if (this.held() - old + k.length + String(v).length > this.limit) throw new DOMException('full', 'QuotaExceededError')
    this.m.set(k, String(v))
  }
  removeItem(k: string) {
    this.calls.push(`remove ${k}`)
    this.m.delete(k)
  }
}

describe('storagePort.probeRoom — whether this many more units fit, the record untouched', () => {
  let ls: LimitedStorage
  const RECORD = '{"nodes":[]}'
  beforeEach(() => {
    ls = new LimitedStorage(1_000)
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set('loop-studio:theme', 'dark')
    ls.m.set('someone-else', 'x'.repeat(100))
    vi.stubGlobal('localStorage', ls)
    storageSession.use('personal')
  })
  const keysAsTheyWere = () => {
    expect([...ls.m.entries()].sort()).toEqual(
      [
        [WORK_KEY, RECORD],
        ['loop-studio:theme', 'dark'],
        ['someone-else', 'x'.repeat(100)],
      ].sort(),
    )
  }

  it('fits at exactly the free units: room, the key removed, every other key as it was', () => {
    const free = 1_000 - ls.held()
    expect(storagePort.probeRoom(free)).toBe('room')
    expect(ls.calls).toEqual([`set ${CAPACITY_PROBE_KEY}`, `remove ${CAPACITY_PROBE_KEY}`])
    keysAsTheyWere()
  })

  it('one unit more is refused: no-room, the removal still tried, nothing left behind', () => {
    const free = 1_000 - ls.held()
    expect(storagePort.probeRoom(free + 1)).toBe('no-room')
    expect(ls.calls).toEqual([`set ${CAPACITY_PROBE_KEY}`, `remove ${CAPACITY_PROBE_KEY}`])
    keysAsTheyWere()
  })

  it('another error is unknown, never no-room, and the removal is still tried', () => {
    ls.setItem = (k: string) => {
      ls.calls.push(`set ${k}`)
      throw new DOMException('blocked', 'SecurityError')
    }
    expect(storagePort.probeRoom(50)).toBe('unknown')
    expect(ls.calls).toEqual([`set ${CAPACITY_PROBE_KEY}`, `remove ${CAPACITY_PROBE_KEY}`])
    keysAsTheyWere()
  })

  // Lumi 2026-12-05: a removal that fails after a write that landed must not answer `room` — the key
  // left behind holds the very room the answer was about, and would refuse the Import's own write
  const failingRemoval = () => {
    const remove = ls.removeItem.bind(ls)
    ls.removeItem = (k: string) => {
      ls.calls.push(`remove ${k}`)
      throw new DOMException('gone', 'SecurityError')
    }
    return () => {
      ls.removeItem = remove
    }
  }

  it('a removal that throws after a write that landed: unknown, never room (was: room)', () => {
    failingRemoval()
    expect(storagePort.probeRoom(50)).toBe('unknown')
    expect(ls.calls).toEqual([`set ${CAPACITY_PROBE_KEY}`, `remove ${CAPACITY_PROBE_KEY}`])
    expect(ls.m.get(CAPACITY_PROBE_KEY)).toHaveLength(50 - CAPACITY_PROBE_KEY.length) // left behind
  })

  it('a removal that throws after a refused write: no-room stands (the refused write left nothing)', () => {
    failingRemoval()
    expect(storagePort.probeRoom(1_000 - ls.held() + 1)).toBe('no-room')
    keysAsTheyWere()
  })

  it('the next probe clears a key left behind, and answers about the storage with it gone', () => {
    const free = 1_000 - ls.held()
    const restore = failingRemoval()
    expect(storagePort.probeRoom(free)).toBe('unknown') // the key now fills the storage
    restore()
    // a probe the key left behind would make look refused fits: its write replaces the key, its removal takes it
    ls.calls = []
    expect(storagePort.probeRoom(free)).toBe('room')
    expect(ls.calls).toEqual([`set ${CAPACITY_PROBE_KEY}`, `remove ${CAPACITY_PROBE_KEY}`])
    keysAsTheyWere()
  })

  it('a key left behind is cleared by a refused probe too', () => {
    const free = 1_000 - ls.held()
    const restore = failingRemoval()
    expect(storagePort.probeRoom(free)).toBe('unknown')
    restore()
    expect(storagePort.probeRoom(free + 1)).toBe('no-room') // more than the storage holds even with the key gone
    keysAsTheyWere()
  })

  it('fewer units than the key’s own name, or not a whole number: unknown, nothing written', () => {
    expect(storagePort.probeRoom(CAPACITY_PROBE_KEY.length - 1)).toBe('unknown')
    expect(storagePort.probeRoom(0)).toBe('unknown')
    expect(storagePort.probeRoom(40.5)).toBe('unknown')
    expect(storagePort.probeRoom(Number.NaN)).toBe('unknown')
    expect(ls.calls).toEqual([])
    // the key's name alone is the smallest probe there is
    expect(storagePort.probeRoom(CAPACITY_PROBE_KEY.length)).toBe('room')
    keysAsTheyWere()
  })

  it('a temporary session and a closed port learn nothing and touch nothing', () => {
    storageSession.use('temporary')
    expect(storagePort.probeRoom(50)).toBe('unknown')
    expect(ls.calls).toEqual([])
    storageSession.use('personal')
    storageSession.resetAll()
    ls.calls = []
    expect(storagePort.probeRoom(50)).toBe('unknown')
    expect(ls.calls).toEqual([])
  })

  it('before the gate it throws and touches nothing', () => {
    storageSession.__resetForTests()
    expect(() => storagePort.probeRoom(50)).toThrow(StorageGateError)
    expect(ls.calls).toEqual([])
  })

  it('is the only door to the probe key, and Reset all removes one left behind', () => {
    // @ts-expect-error — the probe key is not a StorageKey
    expect(() => storagePort.getItem(CAPACITY_PROBE_KEY)).not.toThrow()
    ls.m.set(CAPACITY_PROBE_KEY, 'left behind')
    expect(storageSession.resetAll()).toContain(CAPACITY_PROBE_KEY)
    expect(ls.m.has(CAPACITY_PROBE_KEY)).toBe(false)
  })
})
