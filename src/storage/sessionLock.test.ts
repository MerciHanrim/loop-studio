import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeChannel, FakeLocks, holdAsOtherTab, settle } from '../test/fakeLocks'
import { ResetUnfinishedError, sessionLock, type OtherTabChange } from './sessionLock'
import { SESSION_KEY, STORAGE_MODE_KEY, WORK_KEY, storagePort, storageSession } from './storagePort'

// Issue #818, part C — what one tab does with the lock and the messages: it is
// the module under test, and the test plays the other tab, asking the same
// (fake) lock manager for the same lock and posting on the same channel
// (`src/test/fakeLocks.ts`). Two real tabs in a real browser are in
// `e2e/reset-delete-other-tabs.spec.ts`.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
}

const NAME = 'loop-studio:session'
const THEME = 'loop-studio:theme'
const RESET = 'reset:abcdefghij'
const CLEAN = 'clean:abcdefghij'
const OTHER_ID = 'id:zzzzzzzzzzzzz'
const RECORD = '{"schema":"loop-studio/graph","version":1,"nodes":[{"id":"a"}],"edges":[]}'
const EMPTIED = '{"schema":"loop-studio/graph","version":1,"nodes":[],"edges":[]}'

let ls: MemStorage
let locks: FakeLocks
/** the other tab's end of the channel, and what it heard */
let other: FakeChannel
let heard: string[]
let leave: ReturnType<typeof vi.fn<(change: OtherTabChange) => void>>
let adopt: ReturnType<typeof vi.fn<(change: OtherTabChange) => void>>
let resume: ReturnType<typeof vi.fn<() => void>>

beforeEach(() => {
  ls = new MemStorage()
  locks = new FakeLocks()
  vi.stubGlobal('localStorage', ls)
  vi.stubGlobal('navigator', { locks })
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  vi.useFakeTimers()
  storageSession.__resetForTests()
  sessionLock.__resetForTests()
  other = new FakeChannel(NAME)
  heard = []
  other.onmessage = (e) => heard.push((e.data as { type: string }).type)
  leave = vi.fn()
  adopt = vi.fn()
  resume = vi.fn()
  sessionLock.setHandlers({ leave, adopt, resume })
})
afterEach(() => {
  sessionLock.__resetForTests()
  FakeChannel.closeAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** this tab, started, with a personal session open */
async function startPersonal(): Promise<void> {
  await sessionLock.start()
  await sessionLock.personal(() => storageSession.use('personal'))
}
/** the other tab asks for the storage to itself and tells this one to stop;
 *  `release`: it lets go of the lock and, once that is done, says "go" */
async function otherTabTakesStorage(): Promise<{ release: () => Promise<void> }> {
  const held = holdAsOtherTab(locks, NAME, 'exclusive')
  other.postMessage({ type: 'stop' })
  await held.granted
  await settle()
  return {
    release: async () => {
      held.release()
      await settle()
      other.postMessage({ type: 'go' })
      await settle()
    },
  }
}

describe('coming in', () => {
  it('takes the shared lock, then goes by the stored mark', async () => {
    ls.m.set(SESSION_KEY, OTHER_ID)
    expect(sessionLock.waiting()).toBe(false) // a page that has not started waits for nothing
    expect(await sessionLock.start()).toEqual({ finishedReset: false, resetUnfinished: false })
    expect(locks.holders(NAME)).toEqual(['shared'])
    expect(storageSession.sessionMark()).toBe(OTHER_ID)
    expect(sessionLock.waiting()).toBe(false)
  })

  it('waits while another tab has the storage to itself, reads nothing meanwhile, and comes in when that tab is done', async () => {
    ls.m.set(SESSION_KEY, OTHER_ID)
    const held = holdAsOtherTab(locks, NAME, 'exclusive')
    await held.granted
    let came = false
    const starting = sessionLock.start().then(() => (came = true))
    await settle()
    expect(came).toBe(false)
    expect(sessionLock.waiting()).toBe(true)
    expect(storageSession.sessionMark()).toBeUndefined()
    // that tab deletes, then lets go: no message is needed, the retry finds the lock
    ls.m.set(SESSION_KEY, 'id:aaaaaaaaaaaaa')
    held.release()
    await settle()
    vi.advanceTimersByTime(100)
    await starting
    expect(storageSession.sessionMark()).toBe('id:aaaaaaaaaaaaa')
    expect(sessionLock.waiting()).toBe(false)
    expect(sessionLock.changes()).toBe(0) // it never went by the earlier mark
  })

  it('a personal session takes or makes the id under a lock of its own', async () => {
    await sessionLock.start()
    const opened = await sessionLock.personal((finishedReset) => {
      storageSession.use('personal')
      return finishedReset
    })
    expect(opened).toBe(false)
    expect(ls.m.get(SESSION_KEY)).toMatch(/^id:[a-z0-9]{13}$/)
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
  })

})

// Lumi's review, 2026-12-08: a reset that was cut short is finished with the
// storage to ONE tab, like the reset it belongs to. The shared lock is not
// enough: other tabs hold it too, and may write while keys are removed. And a
// reset that cannot be finished keeps the page out of the gate and the app.
describe('a reset left unfinished', () => {
  /** which locks were held at each removal */
  let heldAtRemoval: string[]
  beforeEach(() => {
    heldAtRemoval = []
    const remove = ls.removeItem.bind(ls)
    ls.removeItem = (k: string) => {
      heldAtRemoval.push(locks.holders(NAME).join('+'))
      remove(k)
    }
  })

  it('a tab that comes in finishes it with the exclusive lock, after telling the others to stop, and says so', async () => {
    ls.m.set(SESSION_KEY, RESET)
    ls.m.set(THEME, 'dark')
    expect(await sessionLock.start()).toEqual({ finishedReset: true, resetUnfinished: false })
    expect([...ls.m.entries()]).toEqual([[SESSION_KEY, CLEAN]])
    expect(heldAtRemoval.length).toBeGreaterThan(0)
    expect(new Set(heldAtRemoval)).toEqual(new Set(['exclusive']))
    expect(heard).toEqual(['stop', 'go'])
    expect(locks.holders(NAME)).toEqual(['shared'])
    expect(storageSession.sessionMark()).toBe(CLEAN)
    expect(sessionLock.waiting()).toBe(false)
  })

  it('while another tab is still in (and writing), NOTHING is removed: the tab waits, says "stop" again, and removes only when that tab has let go', async () => {
    ls.m.set(SESSION_KEY, RESET)
    ls.m.set(THEME, 'dark')
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(STORAGE_MODE_KEY, 'personal')
    const read = vi.spyOn(ls, 'getItem')
    const otherTab = holdAsOtherTab(locks, NAME, 'shared')
    await otherTab.granted
    let came = false
    const starting = sessionLock.start().then((r) => {
      came = true
      return r
    })
    await settle()
    expect(came).toBe(false)
    expect(sessionLock.waiting()).toBe(true)
    expect(heard).toEqual(['stop'])
    expect(locks.queued(NAME)).toBe(1) // this tab's exclusive request
    expect(locks.holders(NAME)).toEqual(['shared']) // the other tab's: this one let go of its own
    expect(heldAtRemoval).toEqual([])
    // the other tab has not heard yet, and writes
    ls.m.set(THEME, 'light')
    vi.advanceTimersByTime(500)
    await settle()
    expect(heard).toEqual(['stop', 'stop'])
    expect(heldAtRemoval).toEqual([])
    expect([...ls.m.keys()].sort()).toEqual([SESSION_KEY, STORAGE_MODE_KEY, THEME, WORK_KEY].sort())
    expect(ls.m.get(SESSION_KEY)).toBe(RESET)
    // nothing but the mark was read: not the mode key, not the record
    expect(new Set(read.mock.calls.map((c) => c[0]))).toEqual(new Set([SESSION_KEY]))
    // it holds its writes and lets go: now the removal is made, and what that tab wrote goes too
    otherTab.release()
    expect(await starting).toEqual({ finishedReset: true, resetUnfinished: false })
    expect([...ls.m.entries()]).toEqual([[SESSION_KEY, CLEAN]])
    expect(new Set(heldAtRemoval)).toEqual(new Set(['exclusive']))
    expect(heard.at(-1)).toBe('go')
    expect(locks.holders(NAME)).toEqual(['shared'])
    // and no "stop" is said afterwards
    const said = heard.length
    vi.advanceTimersByTime(2_000)
    await settle()
    expect(heard).toHaveLength(said)
  })

  it('the removal is refused again: the tab stays out, holds no lock, has read nothing but the mark, and start says so', async () => {
    ls.m.set(SESSION_KEY, RESET)
    ls.m.set(THEME, 'dark')
    ls.m.set(WORK_KEY, RECORD)
    ls.m.set(STORAGE_MODE_KEY, 'personal')
    const read = vi.spyOn(ls, 'getItem')
    ls.removeItem = () => {
      throw new Error('denied')
    }
    expect(await sessionLock.start()).toEqual({ finishedReset: false, resetUnfinished: true })
    expect(ls.m.get(SESSION_KEY)).toBe(RESET)
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('personal')
    expect(ls.m.get(WORK_KEY)).toBe(RECORD)
    expect(locks.holders(NAME)).toEqual([])
    expect(locks.queued(NAME)).toBe(0)
    expect(heard).toEqual(['stop', 'go']) // the others go on
    expect(new Set(read.mock.calls.map((c) => c[0]))).toEqual(new Set([SESSION_KEY]))
    // it does not come in later by itself either
    vi.advanceTimersByTime(5_000)
    await settle()
    expect(locks.holders(NAME)).toEqual([])
    // and a start-up choice is neither read nor stored there
    expect(storageSession.readRemembered()).toBeNull()
    expect(new Set(read.mock.calls.map((c) => c[0]))).toEqual(new Set([SESSION_KEY]))
  })

  it('where there are no locks, it is not finished: nothing is removed, and the tab stays out', async () => {
    vi.stubGlobal('navigator', {})
    ls.m.set(SESSION_KEY, RESET)
    ls.m.set(THEME, 'dark')
    expect(await sessionLock.start()).toEqual({ finishedReset: false, resetUnfinished: true })
    expect([...ls.m.entries()]).toEqual([
      [SESSION_KEY, RESET],
      [THEME, 'dark'],
    ])
    expect(heldAtRemoval).toEqual([])
  })

  it('its mark in the work record’s key: a personal session that opens finishes it with the exclusive lock, waits for a tab that is still in, then takes an id and is told', async () => {
    ls.m.set(WORK_KEY, RESET)
    ls.m.set(THEME, 'dark')
    expect(await sessionLock.start()).toEqual({ finishedReset: false, resetUnfinished: false })
    const otherTab = holdAsOtherTab(locks, NAME, 'shared')
    await otherTab.granted
    const open = vi.fn((finishedReset: boolean) => finishedReset)
    const opening = sessionLock.personal(open)
    await settle()
    expect(open).not.toHaveBeenCalled()
    expect(heldAtRemoval).toEqual([])
    expect(heard).toEqual(['stop'])
    expect(sessionLock.waiting()).toBe(true)
    expect(ls.m.get(THEME)).toBe('dark')
    otherTab.release()
    expect(await opening).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(new Set(heldAtRemoval)).toEqual(new Set(['exclusive']))
    expect([...ls.m.entries()]).toEqual([[SESSION_KEY, expect.stringMatching(/^id:[a-z0-9]{13}$/)]])
    expect(storageSession.sessionMark()).toBe(ls.m.get(SESSION_KEY))
    expect(locks.holders(NAME)).toEqual(['shared'])
  })

  it('its mark in the work record’s key, and the removal is refused: no personal session opens, and the tab is back among the others', async () => {
    ls.m.set(WORK_KEY, RESET)
    ls.m.set(THEME, 'dark')
    await sessionLock.start()
    ls.removeItem = () => {
      throw new Error('denied')
    }
    const open = vi.fn()
    await expect(sessionLock.personal(open)).rejects.toBeInstanceOf(ResetUnfinishedError)
    expect(open).not.toHaveBeenCalled()
    expect(ls.m.get(WORK_KEY)).toBe(RESET)
    expect(ls.m.get(THEME)).toBe('dark')
    expect(ls.m.has(SESSION_KEY)).toBe(false)
    expect(storageSession.state()).toBe('gate')
    expect(locks.holders(NAME)).toEqual(['shared'])
    expect(storageSession.writesHeld()).toBe(false)
  })

  it('a personal tab that another tab’s unfinished reset reaches removes nothing: it leaves, and finishes when it comes in again', async () => {
    ls.m.set(THEME, 'dark')
    ls.m.set(WORK_KEY, RECORD)
    await startPersonal()
    const otherTab = await otherTabTakesStorage()
    ls.m.set(SESSION_KEY, RESET) // the mark, and nothing removed yet: that tab was closed
    await otherTab.release()
    await settle()
    expect(leave).toHaveBeenCalledWith('reset')
    expect(storageSession.state()).toBe('closed')
    expect(heldAtRemoval).toEqual([])
    expect(ls.m.get(SESSION_KEY)).toBe(RESET)
    expect(ls.m.get(THEME)).toBe('dark')
    expect(ls.m.get(WORK_KEY)).toBe(RECORD)
  })

  it('a temporary session goes by the unfinished mark, removes nothing and stores no start-up choice; its own deletion finishes the reset first, with the exclusive lock', async () => {
    ls.m.set(THEME, 'dark')
    await sessionLock.start()
    storageSession.use('temporary')
    const otherTab = await otherTabTakesStorage()
    ls.m.set(SESSION_KEY, RESET)
    await otherTab.release()
    await settle()
    expect(adopt).toHaveBeenCalledWith('reset')
    expect(storageSession.sessionMark()).toBe(RESET)
    expect(heldAtRemoval).toEqual([])
    storageSession.remember('temporary')
    expect(ls.m.has(STORAGE_MODE_KEY)).toBe(false)
    expect(ls.m.get(THEME)).toBe('dark')
    // "Delete work data" from this session: the reset comes first
    let storedAtRun: Array<[string, string]> = []
    const { result } = sessionLock.exclusive(() => {
      storedAtRun = [...ls.m.entries()]
      return 'ran'
    })
    expect(await result).toEqual({ ok: true, value: 'ran' })
    expect(storedAtRun).toEqual([[SESSION_KEY, CLEAN]])
    expect(new Set(heldAtRemoval)).toEqual(new Set(['exclusive']))
    await settle()
    expect(storageSession.state()).toBe('memory')
    // the reset is complete now: a choice made from here on is stored
    storageSession.remember('temporary')
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
  })

  it('that deletion where the removal is refused again: it rejects, and what it was to do is not done', async () => {
    ls.m.set(THEME, 'dark')
    await sessionLock.start()
    storageSession.use('temporary')
    const otherTab = await otherTabTakesStorage()
    ls.m.set(SESSION_KEY, RESET)
    await otherTab.release()
    await settle()
    const denied = new Error('denied')
    ls.removeItem = () => {
      throw denied
    }
    const run = vi.fn()
    await expect(sessionLock.exclusive(run).result).rejects.toBe(denied)
    expect(run).not.toHaveBeenCalled()
    expect(ls.m.get(SESSION_KEY)).toBe(RESET)
    expect(ls.m.get(THEME)).toBe('dark')
  })
})

describe('the tab that resets or deletes', () => {
  it('runs with the exclusive lock, after telling the others to stop, and lets them go on afterwards', async () => {
    await startPersonal()
    let heldDuringRun: string[] = []
    const { result } = sessionLock.exclusive(() => {
      heldDuringRun = locks.holders(NAME)
      return 'ran'
    })
    expect(await result).toEqual({ ok: true, value: 'ran' })
    await settle()
    expect(heldDuringRun).toEqual(['exclusive'])
    expect(heard).toEqual(['stop', 'go'])
    expect(locks.holders(NAME)).toEqual(['shared'])
    expect(storageSession.writesHeld()).toBe(false)
    expect(resume).toHaveBeenCalledTimes(1)
    expect(leave).not.toHaveBeenCalled()
  })

  it('changes nothing while another tab has not let go; cancel leaves everything as it was', async () => {
    const otherTab = holdAsOtherTab(locks, NAME, 'shared')
    await otherTab.granted
    await startPersonal()
    ls.m.set(THEME, 'dark')
    const before = [...ls.m.entries()]
    const run = vi.fn()
    const { result, cancel } = sessionLock.exclusive(run)
    await settle()
    expect(run).not.toHaveBeenCalled()
    expect(locks.queued(NAME)).toBe(1)
    expect(locks.holders(NAME)).toEqual(['shared']) // the other tab's: this one let go of its own
    expect(sessionLock.waiting()).toBe(false) // the initiator shows its own wait
    expect(heard).toEqual(['stop'])
    // said again while it waits
    vi.advanceTimersByTime(500)
    await settle()
    expect(heard).toEqual(['stop', 'stop'])
    // this tab's own writes wait too
    expect(storageSession.writesHeld()).toBe(true)
    storagePort.setItem(THEME, 'light')
    expect([...ls.m.entries()]).toEqual(before)

    cancel()
    expect(await result).toEqual({ ok: false, reason: 'cancelled' })
    await settle()
    expect(run).not.toHaveBeenCalled()
    expect(locks.queued(NAME)).toBe(0)
    expect(locks.holders(NAME)).toEqual(['shared', 'shared'])
    expect(heard.at(-1)).toBe('go')
    // what waited is stored now, as it would have been
    expect(ls.m.get(THEME)).toBe('light')
    expect(resume).toHaveBeenCalledTimes(1)
    // and no "stop" is said after the cancel
    const said = heard.length
    vi.advanceTimersByTime(2_000)
    await settle()
    expect(heard).toHaveLength(said)
    otherTab.release()
  })

  it('served second of two: finds the first one’s mark, runs nothing, and leaves', async () => {
    await startPersonal()
    // the other tab asked first, and deletes when it is served
    void locks.request(NAME, { mode: 'exclusive' }, () => {
      ls.m.set(SESSION_KEY, OTHER_ID)
      ls.m.set(WORK_KEY, EMPTIED)
    })
    const run = vi.fn()
    const { result } = sessionLock.exclusive(run)
    expect(await result).toEqual({ ok: false, reason: 'overtaken' })
    await settle()
    expect(run).not.toHaveBeenCalled()
    expect(leave).toHaveBeenCalledWith('deleted')
    expect(storageSession.state()).toBe('closed')
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
  })

  it('what the run throws comes out after the others were let back in', async () => {
    await startPersonal()
    const denied = new Error('denied')
    const { result } = sessionLock.exclusive(() => {
      throw denied
    })
    await expect(result).rejects.toBe(denied)
    await settle()
    expect(heard).toEqual(['stop', 'go'])
    expect(locks.holders(NAME)).toEqual(['shared'])
  })

  it('cancelled before it even asked: nothing is said and nothing waits', async () => {
    await startPersonal()
    const run = vi.fn()
    const { result, cancel } = sessionLock.exclusive(run)
    cancel()
    expect(await result).toEqual({ ok: false, reason: 'cancelled' })
    await settle()
    expect(run).not.toHaveBeenCalled()
    expect(heard).toEqual([])
    expect(locks.holders(NAME)).toEqual(['shared'])
    expect(storageSession.writesHeld()).toBe(false)
  })

  it('where there are no locks, nothing is run', async () => {
    vi.stubGlobal('navigator', {})
    expect(sessionLock.usable()).toBe(false)
    expect(await sessionLock.start()).toEqual({ finishedReset: false, resetUnfinished: false })
    await sessionLock.personal(() => storageSession.use('personal'))
    const run = vi.fn()
    expect(await sessionLock.exclusive(run).result).toEqual({ ok: false, reason: 'no-locks' })
    expect(run).not.toHaveBeenCalled()
    expect(storageSession.writesHeld()).toBe(false)
  })

  it('where the browser refuses the lock request outright, the page still starts, and nothing is run', async () => {
    vi.stubGlobal('navigator', { locks: { request: () => Promise.reject(new DOMException('no locks for this origin', 'SecurityError')) } })
    expect(await sessionLock.start()).toEqual({ finishedReset: false, resetUnfinished: false })
    expect(sessionLock.usable()).toBe(false)
    expect(sessionLock.waiting()).toBe(false)
    await sessionLock.personal(() => storageSession.use('personal'))
    const run = vi.fn()
    expect(await sessionLock.exclusive(run).result).toEqual({ ok: false, reason: 'no-locks' })
    expect(run).not.toHaveBeenCalled()
  })

  it('where there is no channel to say "stop" on, nothing is run either', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    expect(sessionLock.usable()).toBe(false)
    await sessionLock.start()
    const run = vi.fn()
    expect(await sessionLock.exclusive(run).result).toEqual({ ok: false, reason: 'no-locks' })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('a tab that is told to stop', () => {
  beforeEach(() => {
    ls.m.set(THEME, 'dark')
    ls.m.set(WORK_KEY, RECORD)
  })

  it('holds its writes, lets go of the lock and waits; when nothing happened, what waited is stored and it goes on', async () => {
    await startPersonal()
    const otherTab = await otherTabTakesStorage()
    expect(sessionLock.waiting()).toBe(true)
    expect(locks.holders(NAME)).toEqual(['exclusive'])
    expect(storageSession.writesHeld()).toBe(true)
    storagePort.setItem(THEME, 'light')
    expect(ls.m.get(THEME)).toBe('dark')
    // the other tab cancelled: it lets go without having changed anything
    await otherTab.release()
    await settle()
    expect(sessionLock.waiting()).toBe(false)
    expect(ls.m.get(THEME)).toBe('light')
    expect(resume).toHaveBeenCalledTimes(1)
    expect(leave).not.toHaveBeenCalled()
    expect(sessionLock.changes()).toBe(0)
    expect(storageSession.state()).toBe('browser')
  })

  it('comes back by itself when the other tab went away without a word', async () => {
    await startPersonal()
    const held = holdAsOtherTab(locks, NAME, 'exclusive')
    other.postMessage({ type: 'stop' })
    await held.granted
    await settle()
    expect(sessionLock.waiting()).toBe(true)
    held.release() // the tab was closed: no "go"
    await settle()
    vi.advanceTimersByTime(100)
    await settle()
    expect(sessionLock.waiting()).toBe(false)
    expect(resume).toHaveBeenCalledTimes(1)
  })

  it('personal, and the other tab reset: what waited is dropped, the port closes, and the tab leaves', async () => {
    await startPersonal()
    const otherTab = await otherTabTakesStorage()
    storagePort.setItem(THEME, 'light')
    ls.m.clear()
    ls.m.set(SESSION_KEY, CLEAN)
    await otherTab.release()
    await settle()
    expect(leave).toHaveBeenCalledWith('reset')
    expect(resume).not.toHaveBeenCalled()
    expect(storageSession.state()).toBe('closed')
    expect([...ls.m.entries()]).toEqual([[SESSION_KEY, CLEAN]])
    expect(sessionLock.changes()).toBe(1)
  })

  it('personal, and the other tab deleted: the tab leaves, and the emptied record is as that tab left it', async () => {
    await startPersonal()
    const otherTab = await otherTabTakesStorage()
    ls.m.set(SESSION_KEY, OTHER_ID)
    ls.m.set(WORK_KEY, EMPTIED)
    await otherTab.release()
    await settle()
    expect(leave).toHaveBeenCalledWith('deleted')
    expect(storageSession.state()).toBe('closed')
    expect(ls.m.get(WORK_KEY)).toBe(EMPTIED)
    expect(ls.m.get(THEME)).toBe('dark')
  })

  it('a temporary session keeps running: it takes up the new mark, and a start-up choice that waited is dropped', async () => {
    await sessionLock.start()
    storageSession.use('temporary')
    storagePort.setItem(WORK_KEY, '{"mine":true}')
    const otherTab = await otherTabTakesStorage()
    storageSession.remember('temporary') // ticked while the other tab was resetting
    ls.m.clear()
    ls.m.set(SESSION_KEY, CLEAN)
    await otherTab.release()
    await settle()
    expect(adopt).toHaveBeenCalledWith('reset')
    expect(leave).not.toHaveBeenCalled()
    expect(storageSession.state()).toBe('memory')
    expect(storagePort.getItem(WORK_KEY)).toBe('{"mine":true}')
    expect(storageSession.sessionMark()).toBe(CLEAN)
    expect(ls.m.has(STORAGE_MODE_KEY)).toBe(false)
    // a choice made now is a new one
    storageSession.remember('temporary')
    expect(ls.m.get(STORAGE_MODE_KEY)).toBe('temporary')
  })

  it('a page at the gate waits too, and a personal session asked for meanwhile opens only afterwards', async () => {
    await sessionLock.start()
    const otherTab = await otherTabTakesStorage()
    expect(sessionLock.waiting()).toBe(true)
    let opened = false
    const opening = sessionLock.personal(() => {
      opened = true
      storageSession.use('personal')
    })
    await settle()
    expect(opened).toBe(false)
    ls.m.clear()
    ls.m.set(SESSION_KEY, CLEAN)
    await otherTab.release()
    await opening
    expect(opened).toBe(true)
    expect(adopt).toHaveBeenCalledWith('reset')
    expect(sessionLock.changes()).toBe(1)
    // the session opened after the reset: it has an id of its own
    expect(ls.m.get(SESSION_KEY)).toMatch(/^id:/)
  })
})

describe('a tab that was not told to stop', () => {
  it('follows a mark that another tab changed behind its back', async () => {
    const win = new EventTarget()
    vi.stubGlobal('window', win)
    ls.m.set(WORK_KEY, RECORD)
    await startPersonal()
    ls.m.set(SESSION_KEY, OTHER_ID)
    ls.m.set(WORK_KEY, EMPTIED)
    win.dispatchEvent(Object.assign(new Event('storage'), { key: SESSION_KEY, newValue: OTHER_ID }))
    expect(leave).toHaveBeenCalledWith('deleted')
    expect(storageSession.state()).toBe('closed')
  })

  it('a write that finds another tab’s mark closes the port, and the tab leaves in a task of its own', async () => {
    await startPersonal()
    ls.m.set(SESSION_KEY, CLEAN)
    storagePort.setItem(THEME, 'light')
    expect(ls.m.has(THEME)).toBe(false)
    expect(leave).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(leave).toHaveBeenCalledWith('reset')
  })
})
