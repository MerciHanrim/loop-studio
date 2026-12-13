import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../model/serialize'
import { FakeChannel, FakeLocks, holdAsOtherTab, settle } from '../test/fakeLocks'

// #879 (reviewer's decision, 2026-12-13) — a save parked while this page's writes are held for a
// reset or a deletion (another tab's, or its own while it waits for the others) cannot be written,
// and leaving the page would lose it: the browser's own leave question asks then, in a personal
// session, and only then. Nothing is written or kept anywhere while the hold lasts.
//
// Two tabs of one personal browser, each a fresh module graph over the ONE `localStorage` stand-in,
// with the same fake lock manager and channel (src/test/fakeLocks.ts), as two pages share the
// browser's. Tab A asks "Delete work data"; a third holder (`holdAsOtherTab`, a tab that does not let
// go) keeps A waiting; tab B is told to stop. `beforeunload` is fired through each tab's own
// listener, as the browser fires it on a close or a reload.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

const LOCK = 'loop-studio:session'
let mem: MemStorage
let locks: FakeLocks
const storedNodes = () => {
  const raw = mem.getItem(STORAGE_KEY)
  return raw === null ? null : (JSON.parse(raw) as { nodes: unknown[] }).nodes.length
}

type Listener = (e: { preventDefault: () => void; returnValue: string }) => void

/** a tab of the personal browser, started as the app starts it: in among the tabs, its leave
 *  question and its other-tab handling installed on a stand-in window */
async function openTab(empty = false) {
  vi.resetModules()
  const port = await import('../storage/storagePort')
  port.storageSession.use('personal')
  port.storageSession.enterSession()
  const g = await import('./graphStore')
  await import('./projectStore')
  const s = await import('./sessionActions')
  const { sessionLock } = await import('../storage/sessionLock')
  g.markAutosaveBaseline()
  const on = new Map<string, Listener>()
  let reloads = 0
  let askedOnReload: boolean | null = null
  /** what the browser does when the page is left: `beforeunload`, then `pagehide`. true = it asked */
  const leave = () => {
    let asked = false
    on.get('beforeunload')?.({ preventDefault: () => void (asked = true), returnValue: 'x' })
    return asked
  }
  const target = {
    addEventListener: (t: string, h: Listener) => void on.set(t, h),
    removeEventListener: (t: string) => void on.delete(t),
    visibilityState: 'visible',
    location: {
      reload: () => {
        reloads += 1
        askedOnReload = leave()
      },
    },
  }
  const offWarning = s.installLossWarning(target as unknown as Window)
  const offOther = s.installOtherTabChanges(target as unknown as Window, target as unknown as Document)
  await sessionLock.start()
  await settle()
  if (empty) {
    // the first tab starts from an empty canvas (not the first-run sample), saved
    g.useGraphStore.getState().newGraph()
    vi.advanceTimersByTime(400)
  } else {
    // a later tab opens the record as the app's start does, and that text is its baseline
    const rec = JSON.parse(mem.getItem(STORAGE_KEY)!) as { nodes: never[]; edges: never[] }
    g.useGraphStore.getState().loadDoc({ nodes: rec.nodes, edges: rec.edges }, { mode: 'document-boundary', canvasLocked: false })
    vi.advanceTimersByTime(400)
    g.markAutosaveBaseline()
  }
  return {
    g,
    s,
    port,
    sessionLock,
    nodes: () => g.useGraphStore.getState().nodes.length,
    /** a node added; its 400 ms save is scheduled, not written */
    edit: (x: number) => g.useGraphStore.getState().addNodeAt('source', { x, y: 0 }),
    leave,
    reloads: () => reloads,
    askedOnReload: () => askedOnReload,
    off: () => {
      offWarning()
      offOther()
      sessionLock.__resetForTests()
    },
  }
}
type Tab = Awaited<ReturnType<typeof openTab>>
let tabs: Tab[] = []

beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.stubGlobal('sessionStorage', new MemStorage())
  locks = new FakeLocks()
  vi.stubGlobal('navigator', { locks })
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  tabs = []
})
afterEach(() => {
  for (const t of tabs) t.off()
  FakeChannel.closeAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** A and B on two saved nodes; a holder that does not let go; B's edit pending (and, with
 *  `aEdits`, one of A's too) as A asks "Delete work data": A waits, B is told to stop */
async function waiting(opts: { bEdits?: boolean; aEdits?: boolean } = {}) {
  const a = await openTab(true)
  tabs.push(a)
  a.edit(0)
  a.g.flushAutosave()
  a.edit(200)
  a.g.flushAutosave()
  expect(storedNodes()).toBe(2)
  // B opens now, on the record A saved: the two tabs are on the same document
  const b = await openTab()
  tabs.push(b)
  expect(b.nodes()).toBe(2)
  expect(b.s.personalAutosaveRefused()).toBe(false)
  expect(a.s.personalAutosaveRefused()).toBe(false)
  const holder = holdAsOtherTab(locks, LOCK, 'shared')
  await holder.granted
  if (opts.bEdits !== false) b.edit(400)
  if (opts.aEdits) a.edit(600)
  const deletion = a.s.deleteWorkData()
  await settle()
  vi.advanceTimersByTime(50)
  await settle()
  expect(a.port.storageSession.writesHeld()).toBe(true)
  expect(b.port.storageSession.writesHeld()).toBe(true)
  return { a, b, holder, deletion }
}

describe('#879 — a parked save raises the leave question, in either tab', () => {
  it('B: told to stop with its save pending — a close or a reload asks; the save is not written', async () => {
    const { b } = await waiting()
    expect(b.leave()).toBe(true) // the pending save is tried at that moment, parks, and counts
    vi.advanceTimersByTime(400) // (the debounce would have parked it the same way)
    expect(b.g.hasParkedSave()).toBe(true)
    expect(b.leave()).toBe(true)
    expect(storedNodes()).toBe(2) // nothing of B's was written during the hold
  })

  it('A: its own save parked while it waits for the others — leaving asks too', async () => {
    const { a } = await waiting({ bEdits: false, aEdits: true })
    expect(a.leave()).toBe(true)
    expect(a.g.hasParkedSave()).toBe(true)
    expect(storedNodes()).toBe(2)
  })

  it('a tab with no parked save is not asked, held or not', async () => {
    const { a, b } = await waiting({ bEdits: false })
    expect(b.port.storageSession.writesHeld()).toBe(true)
    expect(b.g.hasParkedSave()).toBe(false)
    expect(b.leave()).toBe(false)
    expect(a.leave()).toBe(false)
    // a save made during the hold with nothing of B's own in it (a selection) is parked too, and
    // would write nothing: it is not asked about (found in the e2e control, where B parked one)
    const id = b.g.useGraphStore.getState().nodes[0]!.id
    b.g.useGraphStore.getState().onNodesChange([{ id, type: 'select', selected: true }])
    vi.advanceTimersByTime(400)
    expect(b.g.hasParkedSave()).toBe(false)
    expect(b.leave()).toBe(false)
  })
})

describe('#879 — once the hold is over, no question is left behind', () => {
  it('the leave is called off and the deletion cancelled: both parked edits are written, and neither tab asks any more', async () => {
    const { a, b, deletion } = await waiting({ aEdits: true })
    expect(b.leave()).toBe(true) // the person stays: the browser's "Stay on page"
    expect(a.leave()).toBe(true)
    deletion.cancel()
    expect(await deletion.outcome).toBe('cancelled')
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(100)
      await settle()
    }
    expect(a.port.storageSession.writesHeld()).toBe(false)
    expect(b.port.storageSession.writesHeld()).toBe(false)
    // nothing is parked any more in either tab
    expect(a.g.hasParkedSave()).toBe(false)
    expect(b.g.hasParkedSave()).toBe(false)
    // the parked saves were made: the first lands (3 nodes), the second is over a record its tab
    // did not see and is refused as "changed" by #818's rule, visibly — neither is lost silently
    expect(storedNodes()).toBe(3)
    const refused = [a, b].filter((t) => t.s.personalAutosaveRefused())
    const landed = [a, b].filter((t) => !t.s.personalAutosaveRefused())
    expect(refused).toHaveLength(1)
    expect(refused[0]!.leave()).toBe(true) // that one asks, under #795's rule, not this one's
    expect(landed[0]!.leave()).toBe(false) // the one whose save landed asks nothing
  })

  it('only B parked, the deletion cancelled: B\'s edit is written and B asks nothing', async () => {
    const { a, b, deletion } = await waiting()
    deletion.cancel()
    expect(await deletion.outcome).toBe('cancelled')
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(100)
      await settle()
    }
    expect(storedNodes()).toBe(3)
    expect(b.nodes()).toBe(3)
    expect(b.leave()).toBe(false)
    expect(a.leave()).toBe(false)
  })

  it('the deletion is made: B follows it with its own reload, and that reload is not stopped by a question', async () => {
    const { a, b, holder, deletion } = await waiting()
    expect(b.leave()).toBe(true)
    holder.release()
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(100)
      await settle()
    }
    expect(await deletion.outcome).toBe('done')
    expect(storedNodes()).toBe(0)
    expect(b.reloads()).toBe(1)
    expect(b.askedOnReload()).toBe(false)
    expect(b.g.hasParkedSave()).toBe(false)
    expect(storedNodes()).toBe(0) // B's parked edit did not come back over the deletion
    expect(a.leave()).toBe(false)
  })
})

describe('#879 — the flush on the way out', () => {
  it('a save that waited for a hold now over, not yet resumed, is written by the flush (and so is not asked about)', async () => {
    const a = await openTab(true)
    tabs.push(a)
    a.edit(0)
    a.port.storageSession.holdWrites()
    vi.advanceTimersByTime(400) // parked
    expect(a.g.hasParkedSave()).toBe(true)
    a.port.storageSession.releaseWrites(true) // over, nothing done — and no resume yet
    expect(a.g.hasParkedSave()).toBe(false)
    expect(storedNodes()).toBe(0)
    a.g.flushAutosave()
    expect(storedNodes()).toBe(1)
    expect(a.leave()).toBe(false)
  })

  it('while writes are held, the flush writes nothing', async () => {
    const a = await openTab(true)
    tabs.push(a)
    a.edit(0)
    a.port.storageSession.holdWrites()
    a.g.flushAutosave()
    expect(storedNodes()).toBe(0)
    expect(a.g.hasParkedSave()).toBe(true)
  })

  it('a temporary session keeps its own rule: work asks, no work does not, with or without a hold', async () => {
    const a = await openTab(true)
    tabs.push(a)
    a.s.switchToTemporary(false)
    expect(a.leave()).toBe(false)
    a.edit(0)
    expect(a.leave()).toBe(true)
  })
})
