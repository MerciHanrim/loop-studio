import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CAPACITY_PROBE_KEY,
  RETIRED_STORAGE_KEYS,
  SESSION_KEY,
  STORAGE_KEYS,
  STORAGE_MODE_KEY,
  StorageWaitError,
  WORK_KEY,
  isResetMark,
  storagePort,
  storageSession,
} from './storagePort'

// Issue #818, part C — the port's side of "Reset all" and "Delete work data"
// against other open tabs: the session mark, a reset that is cut short, the
// one-write deletion, the writes that wait while another tab has the storage,
// and the write that finds another tab's mark. The lock and the messages
// between tabs are tested in `sessionLock.test.ts`; two real tabs in
// `e2e/reset-delete-other-tabs.spec.ts`.
//
// "Another tab" here is the test changing the stored entries directly, and "the
// next page" is `page()`: the module back as a page that has not started.

type Op = 'get' | 'set' | 'remove'

/** a storage that counts units like Chromium (keys and values together), logs
 *  every call, and throws what `fail` returns */
class FakeStorage {
  m = new Map<string, string>()
  limit = Number.POSITIVE_INFINITY
  calls: string[] = []
  fail: ((op: Op, key: string, value: string | null) => unknown) | null = null
  units(): number {
    let n = 0
    for (const [k, v] of this.m) n += k.length + v.length
    return n
  }
  private called(op: Op, key: string, value: string | null): void {
    this.calls.push(`${op} ${key}`)
    const error = this.fail?.(op, key, value)
    if (error) throw error
  }
  getItem(k: string) {
    this.called('get', k, null)
    return this.m.has(k) ? this.m.get(k)! : null
  }
  setItem(k: string, v: string) {
    this.called('set', k, String(v))
    const old = this.m.has(k) ? k.length + this.m.get(k)!.length : 0
    if (this.units() - old + k.length + String(v).length > this.limit) throw new DOMException('full', 'QuotaExceededError')
    this.m.set(k, String(v))
  }
  removeItem(k: string) {
    this.called('remove', k, null)
    this.m.delete(k)
  }
}

const RESET = 'reset:abcdefghij'
const CLEAN = 'clean:abcdefghij'
const OTHER_ID = 'id:zzzzzzzzzzzzz'
const ID = /^id:[a-z0-9]{13}$/
const RECORD = '{"schema":"loop-studio/graph","version":1,"nodes":[{"id":"a"}],"edges":[]}'
const EMPTIED = '{"schema":"loop-studio/graph","version":1,"nodes":[],"edges":[]}'
const THEME = 'loop-studio:theme'
const AUTHOR = 'loop-studio:author'
/** every key a reset removes, in the order it removes them */
const OTHERS = [...Object.keys(STORAGE_KEYS).filter((k) => k !== SESSION_KEY), ...RETIRED_STORAGE_KEYS]

let ls: FakeStorage
const entries = () => [...ls.m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
/** the calls that change storage (refused ones included) */
const writes = () => ls.calls.filter((c) => !c.startsWith('get '))
const fillEverything = () => {
  for (const key of OTHERS) ls.m.set(key, 'v')
  ls.m.set('not-ours', 'kept')
}
/** the module as a page that has not started */
const page = () => storageSession.__resetForTests()
/** a personal session, the way the boot opens one */
const personalPage = () => {
  page()
  storageSession.enterSession()
  storageSession.use('personal')
  storageSession.claimSession()
  ls.calls = []
}
const temporaryPage = () => {
  page()
  storageSession.enterSession()
  storageSession.use('temporary')
  ls.calls = []
}
/** the next page comes in, is told that a reset is unfinished, has removed
 *  nothing by then, and finishes with the storage to itself (what `sessionLock`
 *  does under the exclusive lock). Returns what the finishing step answered. */
const nextPageFinishes = (): boolean => {
  page()
  ls.calls = []
  expect(storageSession.enterSession()).toBe(true)
  expect(writes()).toEqual([])
  return storageSession.finishUnfinishedReset(false)
}

beforeEach(() => {
  ls = new FakeStorage()
  vi.stubGlobal('localStorage', ls)
  vi.stubGlobal('sessionStorage', new FakeStorage())
  page()
})
afterEach(() => {
  storageSession.releaseWork()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the session mark — coming in', () => {
  it('is a registered key of its own kind, and not one the port hands out', () => {
    expect(STORAGE_KEYS[SESSION_KEY]).toBe('session')
    expect(SESSION_KEY).toBe('loop-studio:session')
    expect(isResetMark(RESET)).toBe(true)
    expect(isResetMark(CLEAN)).toBe(true)
    expect(isResetMark(OTHER_ID)).toBe(false)
    expect(isResetMark(null)).toBe(false)
  })

  it('before the gate, coming in reads the mark’s own key and no other', () => {
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(STORAGE_MODE_KEY, 'personal')
    expect(storageSession.sessionMark()).toBeUndefined()
    expect(storageSession.enterSession()).toBe(false)
    expect(ls.calls).toEqual([`get ${SESSION_KEY}`])
    expect(storageSession.sessionMark()).toBeNull()
  })

  it('an id is taken as it is: nothing is written', () => {
    ls.m.set(SESSION_KEY, OTHER_ID)
    expect(storageSession.enterSession()).toBe(false)
    expect(storageSession.sessionMark()).toBe(OTHER_ID)
    expect(writes()).toEqual([])
  })

  it('a reset that began and did not finish: coming in says so and removes NOTHING; the removal is a step of its own, and reads no value', () => {
    fillEverything()
    ls.m.set(SESSION_KEY, RESET)
    const before = entries()
    // coming in (the shared lock, which other tabs hold too): told, nothing changed
    expect(storageSession.enterSession()).toBe(true)
    expect(writes()).toEqual([])
    expect(entries()).toEqual(before)
    expect(ls.calls).toEqual([`get ${SESSION_KEY}`])
    expect(storageSession.sessionMark()).toBe(RESET)
    // with the storage to this page alone (`sessionLock` asks for the exclusive lock first)
    expect(storageSession.finishUnfinishedReset(false)).toBe(true)
    expect(entries()).toEqual([
      [SESSION_KEY, CLEAN],
      ['not-ours', 'kept'],
    ])
    expect(ls.calls.filter((c) => c.startsWith('get '))).toEqual([`get ${SESSION_KEY}`, `get ${SESSION_KEY}`])
    expect(storageSession.sessionMark()).toBe(CLEAN)
  })

  it('a page that goes by a reset left unfinished reads no start-up choice and stores none', () => {
    ls.m.set(SESSION_KEY, RESET)
    ls.m.set(STORAGE_MODE_KEY, 'personal') // the reset had not come to it yet
    expect(storageSession.enterSession()).toBe(true)
    ls.calls = []
    expect(storageSession.readRemembered()).toBeNull()
    expect(ls.calls).toEqual([])
    storageSession.use('temporary')
    storageSession.remember('temporary')
    expect(ls.calls).toEqual([])
    expect(storageSession.remembered()).toBeNull()
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('personal')
  })

  it('a removal the browser refuses again: the step throws, and the mark still says "began"', () => {
    fillEverything()
    ls.m.set(SESSION_KEY, RESET)
    expect(storageSession.enterSession()).toBe(true)
    const denied = new Error('denied')
    ls.fail = (op, key) => (op === 'remove' && key === THEME ? denied : undefined)
    expect(() => storageSession.finishUnfinishedReset(false)).toThrow(denied)
    expect(ls.m.get(SESSION_KEY)).toBe(RESET)
    expect(ls.m.get(THEME)).toBe('v')
    expect(storageSession.sessionMark()).toBe(RESET)
  })

  it('a reset cut short just BEFORE its mark turned to complete: the next page turns it', () => {
    ls.m.set(SESSION_KEY, RESET) // everything else already removed
    expect(storageSession.enterSession()).toBe(true)
    expect(storageSession.finishUnfinishedReset(false)).toBe(true)
    expect(entries()).toEqual([[SESSION_KEY, CLEAN]])
  })

  it('a reset cut short just AFTER its mark turned to complete: nothing is removed again', () => {
    ls.m.set(SESSION_KEY, CLEAN)
    // a choice made after that reset (a temporary session ticked "always")
    ls.m.set(STORAGE_MODE_KEY, 'temporary')
    expect(storageSession.enterSession()).toBe(false)
    // (another tab finished it first: the step finds nothing to finish)
    expect(storageSession.finishUnfinishedReset(false)).toBe(false)
    expect(writes()).toEqual([])
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
    expect(storageSession.sessionMark()).toBe(CLEAN)
  })

  it('a reset mark left in the work record’s key is not looked at before the gate; a personal session that opens is told, and the removal takes that key last', () => {
    ls.m.set(WORK_KEY, RESET)
    ls.m.set(THEME, 'dark')
    const before = entries()
    expect(storageSession.enterSession()).toBe(false)
    expect(storageSession.finishUnfinishedReset(false)).toBe(false)
    expect(ls.calls).toEqual([`get ${SESSION_KEY}`, `get ${SESSION_KEY}`])
    // the personal session about to open: told, nothing claimed, nothing removed
    expect(storageSession.claimSession()).toBe(true)
    expect(writes()).toEqual([])
    expect(entries()).toEqual(before)
    // with the storage to this page alone
    ls.calls = []
    expect(storageSession.finishUnfinishedReset(true)).toBe(true)
    expect(writes()).toEqual([
      ...OTHERS.filter((k) => k !== WORK_KEY).map((k) => `remove ${k}`),
      `set ${SESSION_KEY}`,
      `remove ${WORK_KEY}`,
      `set ${SESSION_KEY}`,
    ])
    expect(entries()).toEqual([[SESSION_KEY, CLEAN]])
    expect(storageSession.sessionMark()).toBe(CLEAN)
  })

  it('storage that cannot be read: no mark to go by, and no throw', () => {
    ls.fail = () => new Error('blocked')
    expect(storageSession.enterSession()).toBe(false)
    expect(storageSession.claimSession()).toBe(false)
  })
})

describe('the session mark — a personal session takes or makes the id', () => {
  it('no mark: an id is made, and the record is left alone', () => {
    ls.m.set(WORK_KEY, RECORD)
    storageSession.enterSession()
    storageSession.use('personal')
    expect(storageSession.claimSession()).toBe(false)
    expect(ls.m.get(SESSION_KEY)).toMatch(ID)
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
    expect(ls.m.get(WORK_KEY)).toBe(RECORD)
  })

  it('an id that is there is adopted, not replaced: two tabs go by the same one', () => {
    personalPage()
    const first = ls.m.get(SESSION_KEY)
    personalPage()
    expect(storageSession.sessionMark()).toBe(first)
    expect(ls.m.get(SESSION_KEY)).toBe(first)
  })

  it('the mark a finished reset left is replaced by an id', () => {
    ls.m.set(SESSION_KEY, CLEAN)
    personalPage()
    expect(ls.m.get(SESSION_KEY)).toMatch(ID)
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
  })

  it('no room for an id: the page goes by no mark, and its writes go on', () => {
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(THEME, 'dark')
    ls.limit = ls.units()
    personalPage()
    expect(ls.m.has(SESSION_KEY)).toBe(false)
    expect(storageSession.sessionMark()).toBeNull()
    storagePort.setItem(THEME, 'lite') // same length: taken
    expect(ls.m.get(THEME)).toBe('lite')
  })
})

describe('Reset all — the mark first, and a reset that is cut short', () => {
  it('writes the mark, removes every other key, and then turns the mark to complete', () => {
    personalPage()
    fillEverything()
    const set: string[] = []
    ls.fail = (op, key, value) => {
      if (op === 'set' && key === SESSION_KEY) set.push(value!)
      return undefined
    }
    const removed = storageSession.resetAll()
    const changed = writes()
    expect(changed[0]).toBe(`set ${SESSION_KEY}`)
    expect(changed.at(-1)).toBe(`set ${SESSION_KEY}`)
    expect(changed.slice(1, -1)).toEqual(OTHERS.map((k) => `remove ${k}`))
    expect(set[0]).toMatch(/^reset:[a-z0-9]{10}$/)
    expect(set[1]).toBe(`clean:${set[0]!.slice('reset:'.length)}`)
    expect(set[0]).toHaveLength(16)
    expect(set[1]).toHaveLength(16)
    expect([...removed].sort()).toEqual([...OTHERS].sort())
    expect(entries()).toEqual([
      [SESSION_KEY, set[1]],
      ['not-ours', 'kept'],
    ])
    expect(storageSession.state()).toBe('closed')
    expect(storageSession.sessionMark()).toBe(set[1])
  })

  it('cut short just BEFORE the mark turns to complete: the mark says "began", and the next page finishes', () => {
    personalPage()
    fillEverything()
    ls.fail = (op, key, value) => (op === 'set' && key === SESSION_KEY && value!.startsWith('clean:') ? new Error('killed') : undefined)
    expect(() => storageSession.resetAll()).not.toThrow()
    const began = ls.m.get(SESSION_KEY)!
    expect(began).toMatch(/^reset:/)
    expect(entries()).toEqual([
      [SESSION_KEY, began],
      ['not-ours', 'kept'],
    ])
    ls.fail = null
    expect(nextPageFinishes()).toBe(true)
    expect(ls.m.get(SESSION_KEY)).toBe(`clean:${began.slice('reset:'.length)}`)
  })

  it('cut short just AFTER the mark turned to complete: a start-up choice made afterwards stays', () => {
    personalPage()
    fillEverything()
    storageSession.resetAll()
    const done = ls.m.get(SESSION_KEY)!
    expect(done).toMatch(/^clean:/)
    // the page reloads into the gate; the person chooses "always temporary"
    temporaryPage()
    storageSession.remember('temporary')
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
    // and the page after that removes nothing
    page()
    expect(storageSession.enterSession()).toBe(false)
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
    expect(ls.m.get(SESSION_KEY)).toBe(done)
  })

  it('a removal refused at the FIRST key: nothing went, the mark still says "began", the port is closed, and the next page finishes', () => {
    personalPage()
    fillEverything()
    const denied = new Error('denied')
    ls.fail = (op, key) => (op === 'remove' && key === OTHERS[0] ? denied : undefined)
    expect(() => storageSession.resetAll()).toThrow(denied)
    expect(ls.m.get(SESSION_KEY)).toMatch(/^reset:/)
    for (const key of OTHERS) expect(ls.m.get(key), key).toBe('v')
    expect(storageSession.state()).toBe('closed')
    // this page stores nothing more
    storagePort.setItem(THEME, 'light')
    expect(ls.m.get(THEME)).toBe('v')
    ls.fail = null
    expect(nextPageFinishes()).toBe(true)
    expect(entries()).toEqual([
      [SESSION_KEY, expect.stringMatching(/^clean:/)],
      ['not-ours', 'kept'],
    ])
  })

  it('a removal refused at a LATER key: what went stays gone, the mark still says "began", and the next page finishes', () => {
    personalPage()
    fillEverything()
    const at = OTHERS.indexOf(THEME)
    expect(at).toBeGreaterThan(0)
    const denied = new Error('denied')
    ls.fail = (op, key) => (op === 'remove' && key === THEME ? denied : undefined)
    expect(() => storageSession.resetAll()).toThrow(denied)
    const began = ls.m.get(SESSION_KEY)!
    expect(began).toMatch(/^reset:/)
    for (const key of OTHERS.slice(0, at)) expect(ls.m.has(key), key).toBe(false)
    for (const key of OTHERS.slice(at)) expect(ls.m.get(key), key).toBe('v')
    expect(storageSession.state()).toBe('closed')
    ls.fail = null
    expect(nextPageFinishes()).toBe(true)
    expect(entries()).toEqual([
      [SESSION_KEY, `clean:${began.slice('reset:'.length)}`],
      ['not-ours', 'kept'],
    ])
  })

  it('storage that cannot be written at all: the mark throws, nothing was changed, and the session goes on', () => {
    personalPage()
    fillEverything()
    const before = entries()
    ls.fail = (op) => (op === 'set' ? new Error('blocked') : undefined)
    expect(() => storageSession.resetAll()).toThrow('blocked')
    expect(entries()).toEqual(before)
    expect(storageSession.state()).toBe('browser')
    expect(storageSession.sessionMark()).toMatch(ID)
  })

  it('no room and no mark: the mark goes into the work record’s key, then under its own key', () => {
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(THEME, 'dark')
    ls.limit = ls.units()
    personalPage()
    expect(storageSession.sessionMark()).toBeNull()
    storageSession.resetAll()
    expect(writes().slice(0, 3)).toEqual([`set ${SESSION_KEY}`, `set ${WORK_KEY}`, `set ${SESSION_KEY}`])
    expect(entries()).toEqual([[SESSION_KEY, expect.stringMatching(/^clean:/)]])
  })

  it('no room and no mark, cut short right after the mark went into the work record’s key: a personal start finishes it', () => {
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(THEME, 'dark')
    ls.limit = ls.units()
    personalPage()
    const killed = new Error('killed')
    ls.fail = (op, key) => {
      if (op === 'set' && key === SESSION_KEY) return new DOMException('full', 'QuotaExceededError')
      return op === 'remove' ? killed : undefined
    }
    expect(() => storageSession.resetAll()).toThrow(killed)
    expect(ls.m.has(SESSION_KEY)).toBe(false)
    expect(ls.m.get(WORK_KEY)).toMatch(/^reset:[a-z0-9]{10}$/)
    expect(ls.m.get(THEME)).toBe('dark')
    ls.fail = null
    // the gate does not look at the work record
    page()
    expect(storageSession.enterSession()).toBe(false)
    expect(ls.m.get(THEME)).toBe('dark')
    // a personal session that is about to open does, before anything of it is
    // read: it is told, and finishes with the storage to itself
    expect(storageSession.claimSession()).toBe(true)
    expect(ls.m.get(THEME)).toBe('dark')
    expect(storageSession.finishUnfinishedReset(true)).toBe(true)
    expect(entries()).toEqual([[SESSION_KEY, expect.stringMatching(/^clean:/)]])
  })

  it('the mark in the work record’s key only: that key goes LAST, after the mark is under its own key, so a removal cut short there still leaves a mark', () => {
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(THEME, 'dark')
    ls.limit = ls.units()
    personalPage()
    const killed = new Error('killed')
    let refusedMarks = 0
    ls.fail = (op, key) => {
      // no room for the mark's own key, twice: before and after it went into the work record's key
      if (op === 'set' && key === SESSION_KEY && refusedMarks < 2) {
        refusedMarks += 1
        return new DOMException('full', 'QuotaExceededError')
      }
      return op === 'remove' && key === WORK_KEY ? killed : undefined
    }
    expect(() => storageSession.resetAll()).toThrow(killed)
    const changed = writes()
    expect(changed.slice(0, 3)).toEqual([`set ${SESSION_KEY}`, `set ${WORK_KEY}`, `set ${SESSION_KEY}`])
    expect(changed.slice(3)).toEqual([...OTHERS.filter((k) => k !== WORK_KEY).map((k) => `remove ${k}`), `set ${SESSION_KEY}`, `remove ${WORK_KEY}`])
    // the mark is under its own key now, so the next page finds it before the gate
    const began = ls.m.get(SESSION_KEY)!
    expect(began).toMatch(/^reset:[a-z0-9]{10}$/)
    expect(ls.m.get(WORK_KEY)).toBe(began)
    ls.fail = null
    expect(nextPageFinishes()).toBe(true)
    expect(entries()).toEqual([[SESSION_KEY, `clean:${began.slice('reset:'.length)}`]])
  })

  it('no room, no mark and no work record: the reset cannot say that it began, so it does not begin; nothing is removed and the session goes on', () => {
    ls.m.set(THEME, 'x'.repeat(100))
    ls.m.set(AUTHOR, 'someone')
    ls.limit = ls.units()
    personalPage()
    expect(storageSession.sessionMark()).toBeNull()
    const before = entries()
    let thrown: unknown
    try {
      storageSession.resetAll()
    } catch (e) {
      thrown = e
    }
    expect((thrown as DOMException | undefined)?.name).toBe('QuotaExceededError')
    // the refused mark is the only call that tried to change anything
    expect(writes()).toEqual([`set ${SESSION_KEY}`])
    expect(entries()).toEqual(before)
    expect(storageSession.state()).toBe('browser')
    expect(storageSession.sessionMark()).toBeNull()
    // the session goes on as it was
    storagePort.setItem(AUTHOR, 'somebody'.slice(0, 7))
    expect(ls.m.get(AUTHOR)).toBe('somebod')
  })

  it('the same from a temporary session: nothing is removed, and the temporary session goes on', () => {
    ls.m.set(THEME, 'x'.repeat(100))
    ls.limit = ls.units()
    temporaryPage()
    storagePort.setItem(WORK_KEY, '{"mine":true}')
    const before = entries()
    expect(() => storageSession.resetAll()).toThrow()
    expect(entries()).toEqual(before)
    expect(storageSession.state()).toBe('memory')
    expect(storagePort.getItem(WORK_KEY)).toBe('{"mine":true}')
  })
})

describe('Delete work data — one write, with a new id', () => {
  it('a new id first, then the record replaced in ONE write: it is never absent, and every other key stays', () => {
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(AUTHOR, '{"name":"me"}')
    personalPage()
    const before = storageSession.sessionMark()
    expect(storageSession.emptyBrowserWork(EMPTIED)).toEqual({ marked: true })
    expect(writes()).toEqual([`set ${SESSION_KEY}`, `set ${WORK_KEY}`])
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(ls.m.get(SESSION_KEY)).toMatch(ID)
    expect(ls.m.get(SESSION_KEY)).not.toBe(before)
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
    expect(ls.m.get(AUTHOR)).toBe('{"name":"me"}')
    expect(storageSession.state()).toBe('browser')
  })

  it('no mark and no room for one: the write comes first (it frees the room), the id after it', () => {
    ls.m.set(WORK_KEY, RECORD + ' '.repeat(100))
    ls.limit = ls.units()
    personalPage()
    expect(storageSession.sessionMark()).toBeNull()
    expect(storageSession.emptyBrowserWork(EMPTIED)).toEqual({ marked: true })
    expect(writes()).toEqual([`set ${SESSION_KEY}`, `set ${WORK_KEY}`, `set ${SESSION_KEY}`])
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
  })

  it('no room for a mark even then: the record is emptied, `marked` is false, and the page goes by no mark', () => {
    ls.m.set(WORK_KEY, EMPTIED + ' '.repeat(10)) // ten units come free: not enough for a mark
    ls.limit = ls.units()
    personalPage()
    expect(storageSession.emptyBrowserWork(EMPTIED)).toEqual({ marked: false })
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(ls.m.has(SESSION_KEY)).toBe(false)
    expect(storageSession.sessionMark()).toBeNull()
  })

  it('a write the browser refuses throws, and the mark is put back as it was', () => {
    ls.m.set(WORK_KEY, RECORD)
    personalPage()
    const before = storageSession.sessionMark()
    const denied = new Error('denied')
    ls.fail = (op, key) => (op === 'set' && key === WORK_KEY ? denied : undefined)
    expect(() => storageSession.emptyBrowserWork(EMPTIED)).toThrow(denied)
    expect(ls.m.get(WORK_KEY)).toBe(RECORD)
    expect(ls.m.get(SESSION_KEY)).toBe(before)
    expect(storageSession.sessionMark()).toBe(before)
  })

  it('a write the browser refuses where there was no mark: none is left', () => {
    ls.m.set(WORK_KEY, RECORD)
    temporaryPage()
    ls.fail = (op, key) => (op === 'set' && key === WORK_KEY ? new Error('denied') : undefined)
    expect(() => storageSession.emptyBrowserWork(EMPTIED)).toThrow('denied')
    expect(entries()).toEqual([[WORK_KEY, RECORD]])
  })

  it('from a temporary session: the browser’s record is emptied, the session’s own document stays, and the page goes by the new id', () => {
    ls.m.set(WORK_KEY, RECORD)
    temporaryPage()
    storagePort.setItem(WORK_KEY, '{"mine":true}')
    expect(storageSession.emptyBrowserWork(EMPTIED)).toEqual({ marked: true })
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(storagePort.getItem(WORK_KEY)).toBe('{"mine":true}')
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
    expect(storageSession.mode()).toBe('temporary')
  })

  it('a record this build could not read (#420) is replaced like any other, and the hold ends', () => {
    ls.m.set(WORK_KEY, '{broken')
    personalPage()
    storageSession.holdWork()
    storageSession.emptyBrowserWork(EMPTIED)
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(storageSession.isWorkHeld()).toBe(false)
  })
})

describe('writes that wait while another tab has the storage', () => {
  beforeEach(() => {
    ls.m.set(THEME, 'dark')
    ls.m.set(AUTHOR, '{"name":"me"}')
    ls.m.set(WORK_KEY, RECORD)
  })

  it('a write of any key but the work record is kept, reads back as written, and is stored when nothing happened', () => {
    personalPage()
    storageSession.holdWrites()
    expect(storageSession.writesHeld()).toBe(true)
    storagePort.setItem(THEME, 'light')
    storagePort.removeItem(AUTHOR)
    expect(writes()).toEqual([])
    expect(storagePort.getItem(THEME)).toBe('light')
    expect(storagePort.getItem(AUTHOR)).toBeNull()
    expect(ls.m.get(THEME)).toBe('dark')
    storageSession.releaseWrites(true)
    expect(storageSession.writesHeld()).toBe(false)
    expect(ls.m.get(THEME)).toBe('light')
    expect(ls.m.has(AUTHOR)).toBe(false)
  })

  it('a write or removal of the work record throws StorageWaitError and changes nothing', () => {
    personalPage()
    storageSession.holdWrites()
    expect(() => storagePort.setItem(WORK_KEY, EMPTIED)).toThrow(StorageWaitError)
    expect(() => storagePort.removeItem(WORK_KEY)).toThrow(StorageWaitError)
    expect(writes()).toEqual([])
    storageSession.releaseWrites(true)
    expect(ls.m.get(WORK_KEY)).toBe(RECORD)
  })

  it('what waited is dropped when a reset or a deletion happened meanwhile', () => {
    personalPage()
    storageSession.holdWrites()
    storagePort.setItem(THEME, 'light')
    storagePort.removeItem(AUTHOR)
    storageSession.releaseWrites(false)
    expect(writes()).toEqual([])
    expect(storagePort.getItem(THEME)).toBe('dark')
    expect(ls.m.get(AUTHOR)).toBe('{"name":"me"}')
  })

  it('what waited is not stored by a page whose port closed meanwhile', () => {
    personalPage()
    storageSession.holdWrites()
    storagePort.setItem(THEME, 'light')
    storageSession.close()
    storageSession.releaseWrites(true)
    expect(ls.m.get(THEME)).toBe('dark')
  })

  it('a temporary session’s writes go to memory and never wait', () => {
    temporaryPage()
    storageSession.holdWrites()
    expect(storageSession.writesHeld()).toBe(false)
    storagePort.setItem(THEME, 'light')
    storagePort.setItem(WORK_KEY, '{"mine":true}')
    expect(storagePort.getItem(WORK_KEY)).toBe('{"mine":true}')
    expect(writes()).toEqual([])
    storageSession.releaseWrites(false)
    expect(storagePort.getItem(THEME)).toBe('light')
  })

  it('a start-up choice made while waiting is stored when nothing happened', () => {
    temporaryPage()
    storageSession.holdWrites()
    storageSession.remember('temporary')
    expect(ls.m.has(STORAGE_MODE_KEY)).toBe(false)
    storageSession.releaseWrites(true)
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
    expect(storageSession.remembered()).toBe('temporary')
  })

  it('a start-up choice that waited from BEFORE another tab’s reset is dropped; one made AFTER it is stored', () => {
    temporaryPage()
    storageSession.holdWrites()
    storageSession.remember('temporary')
    // the other tab resets
    ls.m.clear()
    ls.m.set(SESSION_KEY, CLEAN)
    storageSession.releaseWrites(false)
    storageSession.enterSession()
    expect(entries()).toEqual([[SESSION_KEY, CLEAN]])
    // the temporary session goes on, and the person ticks "always temporary" now
    storageSession.remember('temporary')
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
  })

  it('Discard on the recovery screen while waiting: throws, and the record and the hold stay', () => {
    personalPage()
    storageSession.holdWork()
    storageSession.holdWrites()
    expect(() => storageSession.discardHeldWork()).toThrow(StorageWaitError)
    expect(ls.m.get(WORK_KEY)).toBe(RECORD)
    expect(storageSession.isWorkHeld()).toBe(true)
    storageSession.releaseWrites(true)
    expect(storageSession.discardHeldWork()).toBe(true)
    expect(ls.m.has(WORK_KEY)).toBe(false)
    expect(storageSession.isWorkHeld()).toBe(false)
  })

  it('the room probe while waiting: unknown, and nothing is written', () => {
    personalPage()
    storageSession.holdWrites()
    expect(storagePort.probeRoom(50)).toBe('unknown')
    expect(ls.calls).toEqual([])
    storageSession.releaseWrites(true)
    expect(storagePort.probeRoom(50)).toBe('room')
  })
})

describe('the second line — a write that finds another tab’s mark', () => {
  beforeEach(() => {
    ls.m.set(THEME, 'dark')
    ls.m.set(AUTHOR, '{"name":"me"}')
    ls.m.set(WORK_KEY, RECORD)
    vi.useFakeTimers()
  })

  it('goes through while the stored mark is the page’s own', () => {
    personalPage()
    storagePort.setItem(THEME, 'light')
    storagePort.removeItem(AUTHOR)
    storagePort.setItem(WORK_KEY, EMPTIED)
    expect(ls.m.get(THEME)).toBe('light')
    expect(ls.m.has(AUTHOR)).toBe(false)
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(storageSession.state()).toBe('browser')
  })

  it('after another tab’s deletion: the write is dropped, the port closes, and the page is told in a task of its own', () => {
    personalPage()
    const told = vi.fn()
    storageSession.onOvertaken(told)
    ls.m.set(SESSION_KEY, OTHER_ID)
    ls.m.set(WORK_KEY, EMPTIED)
    storagePort.setItem(WORK_KEY, RECORD)
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(storageSession.state()).toBe('closed')
    expect(told).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(told).toHaveBeenCalledTimes(1)
    // and nothing after it either
    storagePort.setItem(THEME, 'light')
    storagePort.removeItem(AUTHOR)
    expect(ls.m.get(THEME)).toBe('dark')
    expect(ls.m.has(AUTHOR)).toBe(true)
  })

  it('after another tab’s reset: a removal is dropped too', () => {
    personalPage()
    ls.m.set(SESSION_KEY, CLEAN)
    storagePort.removeItem(AUTHOR)
    expect(ls.m.has(AUTHOR)).toBe(true)
    expect(storageSession.state()).toBe('closed')
  })

  it('a reset that began with its mark in the work record’s key overtakes a page that goes by no mark', () => {
    ls.limit = ls.units()
    personalPage()
    expect(storageSession.sessionMark()).toBeNull()
    ls.m.set(WORK_KEY, RESET)
    storagePort.setItem(THEME, 'lite')
    expect(ls.m.get(THEME)).toBe('dark')
    expect(storageSession.state()).toBe('closed')
  })

  it('the site’s data cleared behind the page: its next write is dropped', () => {
    personalPage()
    ls.m.clear()
    storagePort.setItem(THEME, 'light')
    expect(entries()).toEqual([])
    expect(storageSession.state()).toBe('closed')
  })

  it('a start-up choice of an overtaken personal page is not stored', () => {
    personalPage()
    ls.m.set(SESSION_KEY, CLEAN)
    storageSession.remember('personal')
    expect(ls.m.has(STORAGE_MODE_KEY)).toBe(false)
    expect(storageSession.state()).toBe('closed')
  })

  it('Discard on the recovery screen of an overtaken page: nothing is removed, the answer is false, the hold stays', () => {
    personalPage()
    storageSession.holdWork()
    ls.m.set(SESSION_KEY, OTHER_ID)
    ls.m.set(WORK_KEY, EMPTIED)
    expect(storageSession.discardHeldWork()).toBe(false)
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(storageSession.isWorkHeld()).toBe(true)
    expect(storageSession.state()).toBe('closed')
  })

  it('the room probe of an overtaken page: unknown, the probe key is never written, the port closes', () => {
    personalPage()
    ls.m.set(SESSION_KEY, CLEAN)
    expect(storagePort.probeRoom(50)).toBe('unknown')
    expect(writes()).toEqual([])
    expect(ls.m.has(CAPACITY_PROBE_KEY)).toBe(false)
    expect(storageSession.state()).toBe('closed')
  })

  it('a temporary session goes by no stored data: its writes and its start-up choice are not held up by another tab’s mark', () => {
    temporaryPage()
    ls.m.set(SESSION_KEY, CLEAN)
    storagePort.setItem(THEME, 'light')
    expect(storagePort.getItem(THEME)).toBe('light')
    storageSession.remember('temporary')
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
    expect(storageSession.state()).toBe('memory')
  })
})

describe('another tab changing the mark', () => {
  it('is told for the mark’s key, a cleared storage, and a reset mark written into the work record’s key; for nothing else', () => {
    const win = new EventTarget()
    vi.stubGlobal('window', win)
    const fn = vi.fn()
    const off = storageSession.onOtherTabMarkChange(fn)
    const fire = (key: string | null, newValue: string | null) => win.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }))
    fire(SESSION_KEY, OTHER_ID)
    expect(fn).toHaveBeenCalledTimes(1)
    fire(null, null)
    expect(fn).toHaveBeenCalledTimes(2)
    fire(WORK_KEY, RECORD)
    fire(THEME, 'dark')
    expect(fn).toHaveBeenCalledTimes(2)
    fire(WORK_KEY, RESET)
    expect(fn).toHaveBeenCalledTimes(3)
    off()
    fire(SESSION_KEY, CLEAN)
    expect(fn).toHaveBeenCalledTimes(3)
  })
})
