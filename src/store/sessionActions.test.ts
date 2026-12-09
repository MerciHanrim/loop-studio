import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionLock } from '../storage/sessionLock'
import { SESSION_KEY, STORAGE_KEYS, STORAGE_MODE_KEY, UNSAVED_NOTE_KEY, WORK_KEY, storagePort, storageSession } from '../storage/storagePort'
import { FakeChannel, FakeLocks, holdAsOtherTab, settle } from '../test/fakeLocks'
import { useAutosaveStore } from './autosaveStore'
import { emptyRecordText, useGraphStore } from './graphStore'
// #833 — the frame and data-import stores hand the graph store their records when they load, as the app's do
import './frameStore'
import './dataImportStore'
import {
  deleteWorkData,
  installLossWarning,
  installOtherTabChanges,
  installUnsavedNote,
  resetAllData,
  documentHasContentNow,
  sessionHasWork,
  startUpdateReload,
  switchToPersonal,
  switchToTemporary,
  takeUnsavedNote,
  UPDATE_RELOAD_MS,
  updateLossNow,
} from './sessionActions'
import { useSessionStore } from './sessionStore'

// Issue #297 — what the Storage and privacy area does once confirmed. The
// global setup opens the browser door before each test; a Map stands in for
// `localStorage` (vitest env is `node`), so "what the browser holds" is the
// Map's exact entries.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
}
let mem: MemStorage
/** #818 part C — the browser's lock manager: this tab is the module under test,
 *  another tab is the test asking the same manager (`src/test/fakeLocks.ts`) */
let locks: FakeLocks
const LOCK = 'loop-studio:session'
const entries = () => [...mem.m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
const graph = () => useGraphStore.getState()

beforeEach(async () => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.useFakeTimers()
  graph().newGraph()
  vi.runAllTimers() // the debounced autosave of the empty document lands
  mem.m.clear()
  // #818 — the record was just removed behind the page's back, which is what
  // another tab does; the door opened anew is a page that has read nothing yet
  storageSession.use('personal')
  useSessionStore.getState().sync()
  // #818 part C — and the tab has come in among the browser's tabs, as the boot
  // does it: a reset or a deletion runs only with the lock
  locks = new FakeLocks()
  vi.stubGlobal('navigator', { locks })
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  sessionLock.__resetForTests()
  await sessionLock.start()
})
afterEach(() => {
  sessionLock.__resetForTests()
  FakeChannel.closeAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** one real node on the canvas, autosaved */
function makeWork(): void {
  graph().addNodeAt('pool', { x: 0, y: 0 })
  vi.runAllTimers()
}

describe('sessionHasWork', () => {
  it('is false for an empty canvas and true once a node exists', () => {
    expect(sessionHasWork()).toBe(false)
    makeWork()
    expect(sessionHasWork()).toBe(true)
  })

  // #833 — a document with no node or connection can still hold the person's work
  const empty = { nodes: [], edges: [] }
  it('is true for a document holding only an imported table', () => {
    const table = { sourceTableId: 'tbl_1', label: 'Items', columns: [{ sourceColumnId: 'col_k', role: 'key', header: 'item_key' }], rows: [{ sourceKey: 'itm_a', number: {}, label: {}, foreignKey: {} }] }
    graph().loadGraph(empty, { canvasLocked: false, dataImports: [table] as never })
    expect(graph().nodes).toHaveLength(0)
    expect(documentHasContentNow()).toBe(true)
    expect(sessionHasWork()).toBe(true)
  })
  it('is true for a document holding only a saved frame', () => {
    graph().loadGraph(empty, { canvasLocked: false, frames: [{ id: 'frame_1', label: '', rect: { x: 0, y: 0, w: 200, h: 120 } }] })
    expect(graph().nodes).toHaveLength(0)
    expect(sessionHasWork()).toBe(true)
  })
  it('is true for a document holding only a phase, a timetable or a kind', () => {
    graph().loadGraph(empty, { canvasLocked: false, phases: [{ id: 'ph_1', label: 'Warm-up', from: 1, to: 3 }] })
    expect(sessionHasWork()).toBe(true)
    graph().loadGraph(empty, { canvasLocked: false, kinds: [{ name: 'water', conserved: false }] })
    expect(sessionHasWork()).toBe(true)
  })
  it('is false again after New: the new document holds nothing', () => {
    graph().loadGraph(empty, { canvasLocked: false, frames: [{ id: 'frame_1', label: '', rect: { x: 0, y: 0, w: 200, h: 120 } }] })
    graph().newGraph()
    expect(documentHasContentNow()).toBe(false)
    expect(sessionHasWork()).toBe(false)
  })
  it('is false for the untouched starting sample, whatever it holds', () => {
    makeWork()
    useGraphStore.setState({ pristineSample: true })
    expect(documentHasContentNow()).toBe(true)
    expect(sessionHasWork()).toBe(false)
  })
})

describe('personal → temporary', () => {
  it('starts empty: a fresh in-memory door, the canvas cleared, and the stored document untouched', () => {
    makeWork()
    const before = entries()
    expect(before.map(([k]) => k)).toEqual([WORK_KEY])
    switchToTemporary(false)
    vi.runAllTimers()
    expect(storageSession.mode()).toBe('temporary')
    expect(useSessionStore.getState().mode).toBe('temporary')
    expect(graph().nodes).toHaveLength(0)
    expect(entries()).toEqual(before) // not deleted, not rewritten
    // the empty document was saved to MEMORY, not to the browser
    expect(storagePort.getItem(WORK_KEY)).not.toBeNull()
    expect(JSON.parse(storagePort.getItem(WORK_KEY)!).nodes).toEqual([])
  })

  it('taking the diagram along keeps it open, saved to memory only; the browser keeps its copy', () => {
    makeWork()
    const before = entries()
    const nodesBefore = graph().nodes.map((n) => n.id)
    switchToTemporary(true)
    vi.runAllTimers()
    expect(storageSession.mode()).toBe('temporary')
    expect(graph().nodes.map((n) => n.id)).toEqual(nodesBefore)
    expect(JSON.parse(storagePort.getItem(WORK_KEY)!).nodes.map((n: { id: string }) => n.id)).toEqual(nodesBefore)
    expect(entries()).toEqual(before)
    // and an edit in the session still reaches the browser nowhere
    graph().addNodeAt('pool', { x: 10, y: 10 })
    vi.runAllTimers()
    expect(entries()).toEqual(before)
  })
})

describe('temporary → personal', () => {
  it('the first write happens at the switch: the open diagram replaces the stored one', async () => {
    // a READABLE previous diagram: since #420 a record that cannot be read is
    // never replaced by this switch (src/storage/unreadableRecord.test.ts)
    const previous = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [{ id: 'previous', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Previous' } }], edges: [] })
    mem.m.set(WORK_KEY, previous)
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    expect(mem.m.get(WORK_KEY)).toBe(previous) // nothing written yet
    expect(await switchToPersonal()).toEqual({ ok: true })
    expect(storageSession.mode()).toBe('personal')
    expect(useSessionStore.getState().mode).toBe('personal')
    const stored = JSON.parse(mem.m.get(WORK_KEY)!)
    expect(stored.nodes.map((n: { id: string }) => n.id)).toEqual(graph().nodes.map((n) => n.id))
    // #818 part C — from here this tab is a personal one for every other tab:
    // the browser has an id, and the tab goes by it
    expect(mem.m.get(SESSION_KEY)).toMatch(/^id:[a-z0-9]{13}$/)
    expect(storageSession.sessionMark()).toBe(mem.m.get(SESSION_KEY))
  })

  // #818 part C (T1) — a temporary session that stayed open through another
  // tab's reset keeps its diagram, and "Keep in this browser" afterwards is a
  // new save under a new id
  it('after another tab’s reset, the temporary session’s diagram is saved under a new id', async () => {
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    mem.m.clear()
    mem.m.set(SESSION_KEY, 'clean:abcdefghij') // the other tab's reset, complete
    expect(await switchToPersonal()).toEqual({ ok: true })
    expect(JSON.parse(mem.m.get(WORK_KEY)!).nodes.map((n: { id: string }) => n.id)).toEqual(mine)
    expect(mem.m.get(SESSION_KEY)).toMatch(/^id:/)
    expect(graph().nodes.map((n) => n.id)).toEqual(mine)
  })

  // Lumi's review, 2026-12-08 — a reset that another tab began and did not
  // finish is finished first, with the storage to this tab alone; the save is
  // then a new one, like after a reset that went through
  it('a reset another tab left unfinished is finished first, and the diagram is then saved under a new id', async () => {
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    mem.m.clear()
    mem.m.set(SESSION_KEY, 'reset:abcdefghij')
    mem.m.set('loop-studio:theme', 'dark') // what that reset had not removed yet
    expect(await switchToPersonal()).toEqual({ ok: true })
    expect(mem.m.has('loop-studio:theme')).toBe(false)
    expect(JSON.parse(mem.m.get(WORK_KEY)!).nodes.map((n: { id: string }) => n.id)).toEqual(mine)
    expect(mem.m.get(SESSION_KEY)).toMatch(/^id:/)
    expect(storageSession.mode()).toBe('personal')
  })

  it('where that reset cannot be finished, nothing is saved, the answer says so, and the temporary session goes on', async () => {
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    mem.m.clear()
    mem.m.set(SESSION_KEY, 'reset:abcdefghij')
    mem.m.set('loop-studio:theme', 'dark')
    mem.removeItem = () => {
      throw new Error('denied')
    }
    const before = entries()
    expect(await switchToPersonal()).toEqual({ ok: false, reason: 'reset-unfinished' })
    expect(entries()).toEqual(before)
    expect(storageSession.mode()).toBe('temporary')
    expect(graph().nodes.map((n) => n.id)).toEqual(mine)
  })
})

// #818 part C — the record is emptied in one write, never removed: a record
// that is absent even for a moment lets another tab start on "no record" and
// store the sample over the deletion
describe('Delete work data', () => {
  it('personal: the record is replaced by an empty diagram in one write and the canvas is emptied; every other key stays', async () => {
    makeWork()
    mem.m.set('loop-studio:author', '{"name":"me"}')
    mem.m.set('loop-studio:theme', 'dark')
    const workWrites: string[] = []
    const removals: string[] = []
    const set = mem.setItem.bind(mem)
    mem.setItem = (k: string, v: string) => {
      if (k === WORK_KEY) workWrites.push(v)
      set(k, v)
    }
    const remove = mem.removeItem.bind(mem)
    mem.removeItem = (k: string) => {
      removals.push(k)
      remove(k)
    }
    expect(await deleteWorkData().outcome).toBe('done')
    expect(workWrites).toEqual([emptyRecordText()])
    expect(JSON.parse(mem.m.get(WORK_KEY)!).nodes).toEqual([])
    expect(graph().nodes).toHaveLength(0)
    expect(mem.m.get('loop-studio:author')).toBe('{"name":"me"}')
    expect(mem.m.get('loop-studio:theme')).toBe('dark')
    // a new id tells the other tabs
    expect(mem.m.get(SESSION_KEY)).toMatch(/^id:[a-z0-9]{13}$/)
    // the autosave of the emptied canvas finds its own record: no second write, and never a removal
    await settle()
    vi.runAllTimers()
    expect(workWrites).toEqual([emptyRecordText()])
    expect(removals).toEqual([])
    expect(useAutosaveStore.getState().failed).toBe(false)
  })

  it("temporary: the BROWSER's record is emptied; the session's own diagram stays", async () => {
    mem.m.set(WORK_KEY, '{"previous":true}')
    mem.m.set('loop-studio:author', '{"name":"them"}')
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    expect(await deleteWorkData().outcome).toBe('done')
    expect(mem.m.get(WORK_KEY)).toBe(emptyRecordText())
    expect(mem.m.get('loop-studio:author')).toBe('{"name":"them"}')
    expect(graph().nodes.map((n) => n.id)).toEqual(mine)
    expect(storagePort.getItem(WORK_KEY)).not.toBeNull()
    expect(storageSession.mode()).toBe('temporary')
  })

  it('temporary, with no work stored in the browser: nothing is written', async () => {
    mem.m.set('loop-studio:author', '{"name":"them"}')
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    expect(await deleteWorkData().outcome).toBe('done')
    expect(entries()).toEqual([['loop-studio:author', '{"name":"them"}']])
  })

  it('personal: after a successful delete the stored record is an empty document, never the old one', async () => {
    graph().addNodeAt('pool', { x: 0, y: 0 })
    graph().updateNodeData(graph().nodes[graph().nodes.length - 1]!.id, { label: 'SensitiveLabel' })
    vi.runAllTimers()
    expect(mem.m.get(WORK_KEY)).toContain('SensitiveLabel')
    expect(await deleteWorkData().outcome).toBe('done')
    await settle()
    vi.runAllTimers()
    const raw = mem.m.get(WORK_KEY)!
    expect(raw).not.toContain('SensitiveLabel')
    expect(JSON.parse(raw).nodes).toEqual([])
  })
})

describe('Delete work data — a deletion that fails is a failure, not a success', () => {
  // the dialog reports the rejection as "could not be removed, may still be
  // there"; these pin that the action REJECTS and leaves everything as it was
  it('personal: a browser that refuses the write rejects, and the canvas, the record and the mark stay', async () => {
    makeWork()
    mem.m.set(SESSION_KEY, 'id:aaaaaaaaaaaaa')
    storageSession.enterSession()
    const before = entries()
    const nodes = graph().nodes.map((n) => n.id)
    const denied = new Error('denied')
    const set = mem.setItem.bind(mem)
    mem.setItem = (k: string, v: string) => {
      if (k === WORK_KEY) throw denied
      set(k, v)
    }
    await expect(deleteWorkData().outcome).rejects.toBe(denied)
    expect(entries()).toEqual(before)
    expect(graph().nodes.map((n) => n.id)).toEqual(nodes)
    expect(storageSession.state()).toBe('browser')
  })

  it("temporary: a browser that refuses the write rejects, and the browser's record stays", async () => {
    mem.m.set(WORK_KEY, '{"previous":true}')
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    mem.setItem = () => {
      throw new Error('denied')
    }
    await expect(deleteWorkData().outcome).rejects.toThrow('denied')
    expect(entries()).toEqual([[WORK_KEY, '{"previous":true}']])
    expect(graph().nodes.map((n) => n.id)).toEqual(mine)
  })

  it('no room for the mark that tells other tabs: the work is emptied, and the outcome says "unmarked", not "done"', async () => {
    makeWork()
    const set = mem.setItem.bind(mem)
    mem.setItem = (k: string, v: string) => {
      if (k === SESSION_KEY) throw new DOMException('full', 'QuotaExceededError')
      set(k, v)
    }
    expect(await deleteWorkData().outcome).toBe('unmarked')
    expect(mem.m.get(WORK_KEY)).toBe(emptyRecordText())
    expect(mem.m.has(SESSION_KEY)).toBe(false)
    expect(graph().nodes).toHaveLength(0)
  })
})

describe('Reset all Loop Studio data', () => {
  it('removes every registered key but the session mark, the mode key included, and closes the port', async () => {
    for (const k of Object.keys(STORAGE_KEYS)) if (k !== SESSION_KEY) mem.m.set(k, 'v')
    mem.m.set('not-ours', 'kept')
    storageSession.remember('personal')
    useSessionStore.getState().sync()
    expect(useSessionStore.getState().remembered).toBe('personal')
    expect(await resetAllData(false).outcome).toBe('done')
    // what is left: the mark that a reset took place (no name, nothing of the work)
    const left = [
      [SESSION_KEY, expect.stringMatching(/^clean:[a-z0-9]{10}$/)],
      ['not-ours', 'kept'],
    ]
    expect(entries()).toEqual(left)
    expect(mem.m.has(STORAGE_MODE_KEY)).toBe(false)
    expect(storageSession.state()).toBe('closed')
    // a flush on the way out stores nothing
    graph().addNodeAt('pool', { x: 0, y: 0 })
    await settle()
    vi.runAllTimers()
    expect(entries()).toEqual(left)
  })

  it('a removal the browser refuses rejects: the reset has begun, the mark says so, and this page stores nothing more', async () => {
    makeWork()
    mem.m.set('loop-studio:theme', 'dark')
    const denied = new Error('denied')
    mem.removeItem = () => {
      throw denied
    }
    await expect(resetAllData(false).outcome).rejects.toBe(denied)
    expect(mem.m.get(SESSION_KEY)).toMatch(/^reset:[a-z0-9]{10}$/)
    expect(mem.m.get('loop-studio:theme')).toBe('dark')
    expect(storageSession.state()).toBe('closed')
    const record = mem.m.get(WORK_KEY)
    graph().addNodeAt('pool', { x: 0, y: 0 })
    await settle()
    vi.runAllTimers()
    expect(mem.m.get(WORK_KEY)).toBe(record)
  })

  // Lumi's review, 2026-12-08 — a reset that cannot place its mark must not
  // start removing: cut short, it would leave nothing to finish it by
  it('no room for the mark and no work record to put it in: it rejects, nothing is removed, and the session goes on', async () => {
    mem.m.set('loop-studio:theme', 'dark')
    mem.m.set(STORAGE_MODE_KEY, 'personal')
    const set = mem.setItem.bind(mem)
    mem.setItem = (k: string, v: string) => {
      if (k === SESSION_KEY) throw new DOMException('full', 'QuotaExceededError')
      set(k, v)
    }
    const removed = vi.spyOn(mem, 'removeItem')
    const before = entries()
    await expect(resetAllData(false).outcome).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(removed).not.toHaveBeenCalled()
    expect(entries()).toEqual(before)
    expect(storageSession.state()).toBe('browser')
    // the session goes on: a later edit is saved as ever
    await settle()
    makeWork()
    expect(JSON.parse(mem.m.get(WORK_KEY)!).nodes).toHaveLength(1)
  })
})

// #818 part C — nothing is changed before every other tab has let go of the
// storage, and nothing at all where no other tab can be held back
describe('Reset and Delete against other open tabs', () => {
  const cases = [
    ['Delete work data', () => deleteWorkData()],
    ['Reset all Loop Studio data', () => resetAllData(false)],
  ] as const

  for (const [name, act] of cases) {
    it(`${name}: while another tab has not let go, nothing is changed; Cancel leaves everything as it was, and a save that waited is stored`, async () => {
      makeWork()
      mem.m.set('loop-studio:theme', 'dark')
      const otherTab = holdAsOtherTab(locks, LOCK, 'shared')
      await otherTab.granted
      const before = entries()
      const nodes = graph().nodes.map((n) => n.id)
      const off = installOtherTabChanges({ location: { reload: () => {} } } as unknown as Window, new EventTarget() as unknown as Document)
      const deletion = act()
      await settle()
      expect(entries()).toEqual(before)
      // an edit made during the wait is not stored yet, and not lost
      graph().addNodeAt('source', { x: 300, y: 0 })
      vi.advanceTimersByTime(1_000)
      expect(entries()).toEqual(before)
      deletion.cancel()
      expect(await deletion.outcome).toBe('cancelled')
      await settle()
      expect(graph().nodes).toHaveLength(nodes.length + 1)
      expect(JSON.parse(mem.m.get(WORK_KEY)!).nodes).toHaveLength(nodes.length + 1)
      expect(mem.m.get('loop-studio:theme')).toBe('dark')
      expect(storageSession.state()).toBe('browser')
      expect(useAutosaveStore.getState().failed).toBe(false)
      off()
      otherTab.release()
    })

    it(`${name}: where no other tab can be held back, nothing is done`, async () => {
      vi.stubGlobal('navigator', {})
      sessionLock.__resetForTests()
      await sessionLock.start()
      makeWork()
      mem.m.set(STORAGE_MODE_KEY, 'personal')
      const before = entries()
      const nodes = graph().nodes.map((n) => n.id)
      expect(await act().outcome).toBe('no-locks')
      expect(entries()).toEqual(before)
      expect(graph().nodes.map((n) => n.id)).toEqual(nodes)
      expect(storageSession.state()).toBe('browser')
    })

    it(`${name}: served after another tab’s deletion, it runs nothing`, async () => {
      makeWork()
      void locks.request(LOCK, { mode: 'exclusive' }, () => {
        mem.m.set(SESSION_KEY, 'id:zzzzzzzzzzzzz')
        mem.m.set(WORK_KEY, emptyRecordText())
      })
      sessionLock.setHandlers({ leave: () => {} })
      expect(await act().outcome).toBe('overtaken')
      expect(mem.m.get(SESSION_KEY)).toBe('id:zzzzzzzzzzzzz')
      expect(mem.m.get(WORK_KEY)).toBe(emptyRecordText())
    })
  }
})

// #818 part C (R4) — the browser had no room for a session mark, so another
// tab's deletion cannot be told from the mark. This tab's diagram is NOT
// dropped: it stops saving and says so, with the Export.
describe('a personal tab with no session mark, and another tab’s deletion', () => {
  const install = () => {
    const win = new EventTarget()
    vi.stubGlobal('window', win)
    const reload = vi.fn()
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    const off = installOtherTabChanges({ location: { reload } } as unknown as Window, doc as unknown as Document)
    const otherTabWrote = () => win.dispatchEvent(Object.assign(new Event('storage'), { key: WORK_KEY }))
    return { reload, doc, off, otherTabWrote }
  }

  it('the emptied record is noticed: no reload, the save is refused from then on, the record stays emptied, and the diagram stays open', () => {
    const { reload, off, otherTabWrote } = install()
    makeWork()
    const nodes = graph().nodes.map((n) => n.id)
    expect(storageSession.sessionMark()).toBeNull()
    mem.m.set(WORK_KEY, emptyRecordText()) // the other tab's deletion, unmarked
    otherTabWrote()
    expect(useAutosaveStore.getState()).toMatchObject({ failed: true, reason: 'changed' })
    expect(reload).not.toHaveBeenCalled()
    expect(graph().nodes.map((n) => n.id)).toEqual(nodes)
    // an edit afterwards is not stored over the deletion
    graph().addNodeAt('source', { x: 300, y: 0 })
    vi.runAllTimers()
    expect(mem.m.get(WORK_KEY)).toBe(emptyRecordText())
    expect(useAutosaveStore.getState()).toMatchObject({ failed: true, reason: 'changed' })
    off()
  })

  it('is noticed when the tab is shown again too', () => {
    const { doc, off } = install()
    makeWork()
    mem.m.set(WORK_KEY, emptyRecordText())
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(useAutosaveStore.getState()).toMatchObject({ failed: true, reason: 'changed' })
    off()
  })

  it('an emptied record this tab stored itself is nothing to report', () => {
    const { off, otherTabWrote } = install()
    graph().newGraph()
    vi.runAllTimers()
    expect(mem.m.get(WORK_KEY)).toBe(emptyRecordText())
    otherTabWrote()
    expect(useAutosaveStore.getState().failed).toBe(false)
    off()
  })

  it('a tab that goes by a mark does not take this path: the mark tells', () => {
    const { off, otherTabWrote } = install()
    mem.m.set(SESSION_KEY, 'id:aaaaaaaaaaaaa')
    storageSession.enterSession()
    makeWork()
    const record = mem.m.get(WORK_KEY)
    otherTabWrote()
    expect(useAutosaveStore.getState().failed).toBe(false)
    expect(mem.m.get(WORK_KEY)).toBe(record)
    off()
  })
})

describe('the loss warning', () => {
  type Handler = (e: { preventDefault: () => void; returnValue: string }) => void
  const fakeWindow = () => {
    let handler: Handler | null = null
    return {
      addEventListener: (_: string, h: Handler) => void (handler = h),
      removeEventListener: () => void (handler = null),
      fire: () => {
        let prevented = false
        const e = { preventDefault: () => void (prevented = true), returnValue: 'x' }
        handler?.(e)
        return { prevented, returnValue: e.returnValue }
      },
    }
  }

  it('warns only in a temporary session that has work', () => {
    const w = fakeWindow()
    const off = installLossWarning(w as unknown as Window)
    expect(w.fire().prevented).toBe(false) // personal, empty
    makeWork()
    expect(w.fire().prevented).toBe(false) // personal, with work
    switchToTemporary(true)
    expect(w.fire()).toEqual({ prevented: true, returnValue: '' }) // temporary, with work
    graph().newGraph()
    expect(w.fire().prevented).toBe(false) // temporary, empty
    off()
  })
})

// Issue #795 — a personal browser whose storage is full: the autosave write is
// refused, and leaving the page would lose the edits made since the last
// write that landed. `localStorage` refuses the work record while `full` is
// set; `sessionStorage` is a separate Map, as in the browser (measured: with
// `localStorage` full to the last unit, `sessionStorage` still takes a note).
describe('#795 — a personal browser whose autosave is refused', () => {
  class FullStorage extends MemStorage {
    full = false
    override setItem(k: string, v: string) {
      if (this.full && k === WORK_KEY) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' })
      super.setItem(k, v)
    }
  }
  let local: FullStorage
  let tab: MemStorage
  beforeEach(() => {
    local = new FullStorage()
    tab = new MemStorage()
    vi.stubGlobal('localStorage', local)
    vi.stubGlobal('sessionStorage', tab)
    storageSession.use('personal') // #818 — another storage: nothing read from it yet
    useAutosaveStore.setState({ failed: false, reason: null, earlierUnsaved: false })
  })
  type Listener = () => void
  const fakeTarget = () => {
    const on = new Map<string, Listener>()
    return {
      addEventListener: (t: string, h: Listener) => void on.set(t, h),
      removeEventListener: (t: string) => void on.delete(t),
      fire: (t: string) => on.get(t)?.(),
      visibilityState: 'visible' as 'visible' | 'hidden',
      has: (t: string) => on.has(t),
    }
  }
  /** one node saved, then the storage full and one more node: the write is refused */
  const refuse = () => {
    makeWork()
    local.full = true
    graph().addNodeAt('source', { x: 200, y: 0 })
    vi.runAllTimers()
    expect(useAutosaveStore.getState()).toMatchObject({ failed: true, reason: 'quota' })
  }

  it('the loss warning asks while the write is refused, and stops asking once a write lands', () => {
    const w = (() => {
      let handler: ((e: { preventDefault: () => void; returnValue: string }) => void) | null = null
      return {
        addEventListener: (_: string, h: typeof handler) => void (handler = h),
        removeEventListener: () => void (handler = null),
        fire: () => {
          let prevented = false
          handler?.({ preventDefault: () => void (prevented = true), returnValue: 'x' })
          return prevented
        },
      }
    })()
    const off = installLossWarning(w as unknown as Window)
    makeWork()
    expect(w.fire()).toBe(false) // personal, saved
    refuse()
    expect(w.fire()).toBe(true) // personal, refused
    local.full = false
    graph().undo()
    expect(w.fire()).toBe(false) // the pending write is tried first, lands, and nothing is lost
    expect(useAutosaveStore.getState().failed).toBe(false)
    off()
  })

  it('asks for a refused write of a document with no node or connection too: a step length set on an empty canvas', () => {
    let handler: ((e: { preventDefault: () => void; returnValue: string }) => void) | null = null
    const off = installLossWarning({ addEventListener: (_: string, h: typeof handler) => void (handler = h), removeEventListener: () => void (handler = null) } as unknown as Window)
    const fire = () => {
      let prevented = false
      handler?.({ preventDefault: () => void (prevented = true), returnValue: 'x' })
      return prevented
    }
    expect(graph().nodes).toHaveLength(0)
    local.full = true
    graph().setTime({ step: { value: 2, unit: 'h' } })
    vi.runAllTimers()
    expect(useAutosaveStore.getState()).toMatchObject({ failed: true, reason: 'quota' })
    expect(graph().nodes).toHaveLength(0) // nothing on the canvas…
    expect(sessionHasWork()).toBe(true) // (#833: the step length is the work now)
    expect(fire()).toBe(true) // …and the question is asked all the same
    off()
  })

  it('the tab notes a refused write when the page is left or hidden, and takes the note back once a write lands', () => {
    const win = fakeTarget()
    const doc = fakeTarget()
    const off = installUnsavedNote(win as unknown as Window, doc as unknown as Document)
    makeWork()
    win.fire('pagehide')
    expect([...tab.m.keys()]).toEqual([]) // saved: nothing to note
    refuse()
    doc.visibilityState = 'hidden'
    doc.fire('visibilitychange')
    expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']])
    expect(local.getItem(UNSAVED_NOTE_KEY)).toBeNull() // never in the full localStorage
    local.full = false
    graph().undo()
    win.fire('pagehide')
    expect([...tab.m.keys()]).toEqual([]) // the write landed: the note is taken back
    off()
    expect(win.has('pagehide')).toBe(false)
    expect(doc.has('visibilitychange')).toBe(false)
  })

  it('the next start-up of the tab reads the note once, removes it, and raises the notice', () => {
    tab.setItem(UNSAVED_NOTE_KEY, 'quota')
    expect(takeUnsavedNote()).toBe(true)
    expect(useAutosaveStore.getState().earlierUnsaved).toBe(true)
    expect([...tab.m.keys()]).toEqual([])
    expect(takeUnsavedNote()).toBe(false)
    useAutosaveStore.getState().dismissEarlierUnsaved()
    expect(useAutosaveStore.getState().earlierUnsaved).toBe(false)
  })

  it('a temporary session reads no note and writes none', () => {
    const win = fakeTarget()
    const off = installUnsavedNote(win as unknown as Window, fakeTarget() as unknown as Document)
    tab.setItem(UNSAVED_NOTE_KEY, 'quota')
    switchToTemporary(true)
    expect(takeUnsavedNote()).toBe(false)
    expect(useAutosaveStore.getState().earlierUnsaved).toBe(false)
    useAutosaveStore.setState({ failed: true, reason: 'quota' })
    win.fire('pagehide')
    expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']]) // the earlier note, untouched
    off()
  })

  it('where the tab storage is unavailable too, leaving and starting go on without a note and without a throw', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    })
    const win = fakeTarget()
    const off = installUnsavedNote(win as unknown as Window, fakeTarget() as unknown as Document)
    refuse()
    expect(() => win.fire('pagehide')).not.toThrow()
    expect(takeUnsavedNote()).toBe(false)
    off()
  })

  it('Reset all removes the tab note too', async () => {
    tab.setItem(UNSAVED_NOTE_KEY, 'quota')
    expect(await resetAllData(false).outcome).toBe('done')
    expect([...tab.m.keys()]).toEqual([])
  })

  // Issue #835 — the update bar asks in the app before an update would lose
  // work, and the one reload it starts after a confirmation is not asked about
  // again by the browser
  describe('#835 — the update question and the one reload it starts', () => {
    afterEach(() => {
      // a reload started by a test and never "happened" ends with the time it is given
      vi.advanceTimersByTime(UPDATE_RELOAD_MS)
    })
    /** the page's leave question and its note, as the browser drives them */
    const leaving = () => {
      let onBeforeUnload: ((e: { preventDefault: () => void; returnValue: string }) => void) | null = null
      const win = fakeTarget()
      const doc = fakeTarget()
      const offWarning = installLossWarning({
        addEventListener: (_: string, h: typeof onBeforeUnload) => void (onBeforeUnload = h),
        removeEventListener: () => void (onBeforeUnload = null),
      } as unknown as Window)
      const offNote = installUnsavedNote(win as unknown as Window, doc as unknown as Document)
      return {
        /** true when the browser would ask "leave this page?" */
        asks: () => {
          let prevented = false
          onBeforeUnload?.({ preventDefault: () => void (prevented = true), returnValue: 'x' })
          return prevented
        },
        pagehide: () => win.fire('pagehide'),
        hide: () => {
          doc.visibilityState = 'hidden'
          doc.fire('visibilitychange')
        },
        off: () => {
          offWarning()
          offNote()
        },
      }
    }

    it('what an update would lose is judged now, the pending autosave tried first', () => {
      expect(updateLossNow()).toBeNull() // personal, nothing on the canvas
      makeWork()
      expect(updateLossNow()).toBeNull() // personal, saved
      refuse()
      expect(updateLossNow()).toBe('unsaved')
      local.full = false
      graph().undo() // the pending write would land now…
      expect(updateLossNow()).toBeNull() // …and it is tried before the answer: nothing to lose
      expect(useAutosaveStore.getState().failed).toBe(false)
      local.full = true
      graph().addNodeAt('drain', { x: 400, y: 0 }) // refused again, still pending (not yet flushed)
      expect(useAutosaveStore.getState().failed).toBe(false)
      expect(updateLossNow()).toBe('unsaved') // the pending write is tried and refused
      switchToTemporary(true)
      expect(updateLossNow()).toBe('temporary')
      graph().newGraph()
      expect(updateLossNow()).toBeNull() // a temporary session with nothing in it
    })

    it('unsaved changes confirmed lost: that reload is not asked about and leaves no note; only that one', () => {
      const page = leaving()
      refuse()
      expect(page.asks()).toBe(true) // before: the browser asks
      startUpdateReload('unsaved', false)
      expect(page.asks()).toBe(false) // the reload of the update: asked in the app already
      page.pagehide()
      expect([...tab.m.keys()]).toEqual([]) // and the next start does not say it again
      expect(page.asks()).toBe(true) // a second leave in the same time is asked about
      page.off()
    })

    it('a note the tab left earlier (hidden while refused) is taken back by that reload', () => {
      const page = leaving()
      refuse()
      page.hide()
      expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']])
      startUpdateReload('unsaved', false)
      expect(page.asks()).toBe(false)
      page.pagehide()
      expect([...tab.m.keys()]).toEqual([])
      page.off()
    })

    it('after an Export from the question, the reload is not asked about, and the note stays', () => {
      const page = leaving()
      refuse()
      startUpdateReload('unsaved', true)
      expect(page.asks()).toBe(false)
      page.pagehide()
      expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']]) // it says to open the exported file
      page.off()
    })

    it('a reload that never happens ends it: the leave question and the note come back', () => {
      const page = leaving()
      refuse()
      startUpdateReload('unsaved', false)
      vi.advanceTimersByTime(UPDATE_RELOAD_MS - 1)
      vi.advanceTimersByTime(1) // the page is still here: the reload did not happen
      expect(page.asks()).toBe(true)
      page.pagehide()
      expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']])
      page.off()
    })

    it('a temporary session confirmed: that one reload is not asked about', () => {
      const page = leaving()
      makeWork()
      switchToTemporary(true)
      expect(page.asks()).toBe(true)
      startUpdateReload('temporary', false)
      expect(page.asks()).toBe(false)
      expect(page.asks()).toBe(true)
      page.off()
    })

    it('nothing started: every leave is asked about as before', () => {
      const page = leaving()
      refuse()
      expect(page.asks()).toBe(true)
      expect(page.asks()).toBe(true)
      page.pagehide()
      expect([...tab.m.entries()]).toEqual([[UNSAVED_NOTE_KEY, 'quota']])
      page.off()
    })
  })
})
