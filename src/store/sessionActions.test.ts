import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEYS, STORAGE_MODE_KEY, UNSAVED_NOTE_KEY, WORK_KEY, storagePort, storageSession } from '../storage/storagePort'
import { useAutosaveStore } from './autosaveStore'
import { useGraphStore } from './graphStore'
import {
  deleteWorkData,
  installLossWarning,
  installUnsavedNote,
  resetAllData,
  sessionHasWork,
  switchToPersonal,
  switchToTemporary,
  takeUnsavedNote,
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
const entries = () => [...mem.m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
const graph = () => useGraphStore.getState()

beforeEach(() => {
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
})
afterEach(() => {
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
  it('the first write happens at the switch: the open diagram replaces the stored one', () => {
    // a READABLE previous diagram: since #420 a record that cannot be read is
    // never replaced by this switch (src/storage/unreadableRecord.test.ts)
    const previous = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [{ id: 'previous', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Previous' } }], edges: [] })
    mem.m.set(WORK_KEY, previous)
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    expect(mem.m.get(WORK_KEY)).toBe(previous) // nothing written yet
    switchToPersonal()
    expect(storageSession.mode()).toBe('personal')
    expect(useSessionStore.getState().mode).toBe('personal')
    const stored = JSON.parse(mem.m.get(WORK_KEY)!)
    expect(stored.nodes.map((n: { id: string }) => n.id)).toEqual(graph().nodes.map((n) => n.id))
  })
})

describe('Delete work data', () => {
  it('personal: the record goes and the canvas is emptied; every other key stays', () => {
    makeWork()
    mem.m.set('loop-studio:author', '{"name":"me"}')
    mem.m.set('loop-studio:theme', 'dark')
    deleteWorkData()
    expect(mem.m.has(WORK_KEY)).toBe(false)
    expect(graph().nodes).toHaveLength(0)
    expect(mem.m.get('loop-studio:author')).toBe('{"name":"me"}')
    expect(mem.m.get('loop-studio:theme')).toBe('dark')
    // the autosave that follows holds an empty diagram, never the old one
    vi.runAllTimers()
    expect(JSON.parse(mem.m.get(WORK_KEY) ?? '{"nodes":[]}').nodes).toEqual([])
  })

  it("temporary: the BROWSER's record goes; the session's own diagram stays", () => {
    mem.m.set(WORK_KEY, '{"previous":true}')
    mem.m.set('loop-studio:author', '{"name":"them"}')
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    deleteWorkData()
    expect(mem.m.has(WORK_KEY)).toBe(false)
    expect(mem.m.get('loop-studio:author')).toBe('{"name":"them"}')
    expect(graph().nodes.map((n) => n.id)).toEqual(mine)
    expect(storagePort.getItem(WORK_KEY)).not.toBeNull()
  })
})

describe('Delete work data — a deletion that fails is a failure, not a success', () => {
  // the dialog reports the throw as "could not be removed, may still be there";
  // these pin that the action THROWS and leaves everything as it was
  it('personal: a browser that refuses the remove throws, and the canvas and the record stay', () => {
    makeWork()
    const before = entries()
    const nodes = graph().nodes.map((n) => n.id)
    const denied = new Error('denied')
    mem.removeItem = () => {
      throw denied
    }
    expect(() => deleteWorkData()).toThrow(denied)
    expect(entries()).toEqual(before)
    expect(graph().nodes.map((n) => n.id)).toEqual(nodes)
  })

  it("temporary: a browser that refuses the remove throws, and the browser's record stays", () => {
    mem.m.set(WORK_KEY, '{"previous":true}')
    storageSession.use('temporary')
    useSessionStore.getState().sync()
    makeWork()
    const mine = graph().nodes.map((n) => n.id)
    mem.removeItem = () => {
      throw new Error('denied')
    }
    expect(() => deleteWorkData()).toThrow('denied')
    expect(mem.m.get(WORK_KEY)).toBe('{"previous":true}')
    expect(graph().nodes.map((n) => n.id)).toEqual(mine)
  })

  it('personal: after a successful delete the autosave holds an empty document, never the old one', () => {
    graph().addNodeAt('pool', { x: 0, y: 0 })
    graph().updateNodeData(graph().nodes[graph().nodes.length - 1]!.id, { label: 'SensitiveLabel' })
    vi.runAllTimers()
    expect(mem.m.get(WORK_KEY)).toContain('SensitiveLabel')
    deleteWorkData()
    vi.runAllTimers()
    const raw = mem.m.get(WORK_KEY)
    expect(raw === undefined || !raw.includes('SensitiveLabel')).toBe(true)
    if (raw) expect(JSON.parse(raw).nodes).toEqual([])
  })
})

describe('Reset all Loop Studio data', () => {
  it('removes every registered key, the mode key included, and closes the port', () => {
    for (const k of Object.keys(STORAGE_KEYS)) mem.m.set(k, 'v')
    mem.m.set('not-ours', 'kept')
    storageSession.remember('personal')
    useSessionStore.getState().sync()
    expect(useSessionStore.getState().remembered).toBe('personal')
    const removed = resetAllData(false)
    expect(removed.sort()).toEqual(Object.keys(STORAGE_KEYS).sort())
    expect(entries()).toEqual([['not-ours', 'kept']])
    expect(mem.m.has(STORAGE_MODE_KEY)).toBe(false)
    expect(storageSession.state()).toBe('closed')
    // a flush on the way out stores nothing
    graph().addNodeAt('pool', { x: 0, y: 0 })
    vi.runAllTimers()
    expect(entries()).toEqual([['not-ours', 'kept']])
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
    expect(sessionHasWork()).toBe(false) // nothing on the canvas…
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

  it('Reset all removes the tab note too', () => {
    tab.setItem(UNSAVED_NOTE_KEY, 'quota')
    resetAllData(false)
    expect([...tab.m.keys()]).toEqual([])
  })
})
