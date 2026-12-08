import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../model/serialize'
import { FakeChannel, FakeLocks } from '../test/fakeLocks'

// Issue #818 — two tabs of one personal browser share one work record. Until
// this change a tab that still showed an older document wrote it over the
// record another tab had saved since: at its next edit, and also at a click
// that only selected a node (every selection ended in a save of the whole
// document). The rule now, at the save boundary:
//  - a save with nothing of this tab's own in it writes nothing;
//  - a save of this tab's own changes over a record another tab saved or
//    removed since is refused, visibly (`changed` / `removed`), and the record
//    stays byte for byte what the other tab left;
//  - the record is replaced only by the person's confirmed choice, checked once
//    more at the confirmation against the text the person saw.
//
// Each "tab" here is a fresh module graph (`vi.resetModules`) over the ONE
// `localStorage` stand-in, so the two tabs have their own stores, their own
// storage session and their own memory of the record, as two pages have.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

/** a record as an older build wrote it: readable, and not the text this build writes for it */
const OLDER_RECORD = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [{ id: 'first', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'First', initial: 3 } }],
  edges: [],
})
/** records this build cannot read: one a newer version wrote, one that is damaged */
const UNREADABLE: Record<string, string> = {
  'a newer schema': OLDER_RECORD.replace('"loop-studio/graph"', '"loop-studio/graph/99"'),
  'broken JSON': OLDER_RECORD.slice(0, 60),
}

let mem: MemStorage
beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** a tab opened on whatever the browser holds now, started as the app starts it */
async function openTab() {
  vi.resetModules()
  const port = await import('../storage/storagePort')
  port.storageSession.use('personal')
  const g = await import('./graphStore')
  await import('./projectStore')
  const a = await import('./autosaveStore')
  const s = await import('./sessionActions')
  g.markAutosaveBaseline() // `startApp` does this once every store is in place
  const graph = () => g.useGraphStore.getState()
  return {
    g,
    s,
    graph,
    autosave: () => a.useAutosaveStore.getState(),
    /** a real change of the document, and its save */
    edit: (x: number) => {
      graph().addNodeAt('source', { x, y: 200 })
      g.flushAutosave()
    },
    /** what a click on a node does: the selection, then the save every node change ends in */
    select: () => {
      graph().onNodesChange([{ id: graph().nodes[0]!.id, type: 'select', selected: true }])
      g.flushAutosave()
    },
  }
}
const stored = () => mem.getItem(STORAGE_KEY)
const storedNodes = () => (JSON.parse(stored()!) as { nodes: unknown[] }).nodes.length

/** tab A and tab B on the same record; then A saves two more nodes. B still shows the older document. */
async function staleTab() {
  mem.setItem(STORAGE_KEY, OLDER_RECORD)
  const a = await openTab()
  const b = await openTab()
  a.edit(300)
  a.edit(600)
  expect(storedNodes()).toBe(3)
  return { a, b, newer: stored()! }
}

describe('a tab with nothing of its own to save never writes over another tab', () => {
  it('a selection, a repeated save and the flush on the way out leave the newer record as it is, and nothing is reported', async () => {
    const { b, newer } = await staleTab()
    const writes = vi.spyOn(mem, 'setItem')
    b.select()
    b.g.persistNow()
    b.g.flushAutosave()
    expect(stored()).toBe(newer)
    expect(writes).not.toHaveBeenCalled()
    expect(b.autosave().failed).toBe(false)
  })

  it('the same after the other tab removed the record: nothing is stored again', async () => {
    const { b } = await staleTab()
    mem.removeItem(STORAGE_KEY) // the other tab: "Reset all Loop Studio data"
    b.select()
    b.g.persistNow()
    expect(stored()).toBeNull()
    expect(b.autosave().failed).toBe(false)
  })

  it('with no other tab, a selection writes nothing either: the record already holds that text', async () => {
    mem.setItem(STORAGE_KEY, OLDER_RECORD)
    const a = await openTab()
    a.edit(300)
    const writes = vi.spyOn(mem, 'setItem')
    a.select()
    expect(writes).not.toHaveBeenCalled()
    expect(a.autosave().failed).toBe(false)
  })

  it('a record this build reads but writes differently (an older build wrote it) is not this tab\'s own change', async () => {
    // the premise: this build's text for that document is not the stored text
    mem.setItem(STORAGE_KEY, OLDER_RECORD)
    const alone = await openTab()
    alone.g.persistNow()
    expect(stored()).not.toBe(OLDER_RECORD)
    expect(storedNodes()).toBe(1)

    mem.setItem(STORAGE_KEY, OLDER_RECORD)
    const b = await openTab()
    const other = OLDER_RECORD.replace('First', 'Theirs')
    mem.setItem(STORAGE_KEY, other) // the other tab
    b.select()
    b.g.persistNow()
    expect(stored()).toBe(other)
    expect(b.autosave().failed).toBe(false)
  })
})

describe('a tab with changes of its own is refused, and the other tab\'s record stays', () => {
  it('an edit after another tab saved: refused as `changed`, byte for byte unchanged, and so is every save after it', async () => {
    const { b, newer } = await staleTab()
    b.edit(900)
    expect(stored()).toBe(newer)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    b.edit(1200)
    b.select()
    expect(stored()).toBe(newer)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
  })

  it('an edit after another tab removed the record: refused as `removed`, and the record stays absent', async () => {
    const { b } = await staleTab()
    mem.removeItem(STORAGE_KEY)
    b.edit(900)
    expect(stored()).toBeNull()
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'removed' })
    b.edit(1200)
    expect(stored()).toBeNull()
  })

  it('a save pending at the moment the other tab removes the record is refused too', async () => {
    const { b } = await staleTab()
    b.graph().addNodeAt('source', { x: 900, y: 200 }) // its save is scheduled, not yet run
    mem.removeItem(STORAGE_KEY)
    b.g.flushAutosave()
    expect(stored()).toBeNull()
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'removed' })
  })

  it('Undo back to the document this tab last saved ends the refusal, and still writes nothing', async () => {
    const { b, newer } = await staleTab()
    b.edit(900)
    expect(b.autosave().failed).toBe(true)
    b.graph().undo()
    b.g.flushAutosave()
    expect(b.autosave()).toMatchObject({ failed: false, reason: null })
    expect(stored()).toBe(newer)
  })

  // #819 review — the refusal does not end by itself. With the record back at
  // exactly the text this tab opened on, "the record is what I last knew" is
  // true again, and the next autosave would write without a word.
  it('the record back at the text this tab opened on does not end the refusal: the next edits are not written', async () => {
    const { b } = await staleTab()
    b.edit(900)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    mem.setItem(STORAGE_KEY, OLDER_RECORD) // the other tab
    const writes = vi.spyOn(mem, 'setItem')
    b.edit(1200)
    expect(writes).not.toHaveBeenCalled()
    expect(stored()).toBe(OLDER_RECORD)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    // Undo back to nothing of its own: nothing to refuse; the next change of its own is refused again
    b.graph().undo()
    b.graph().undo()
    b.g.flushAutosave()
    expect(b.autosave().failed).toBe(false)
    b.edit(1500)
    expect(writes).not.toHaveBeenCalled()
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
  })

  it('the leave question asks while the save is refused', async () => {
    const { b } = await staleTab()
    let handler: ((e: { preventDefault: () => void; returnValue: string }) => void) | null = null
    const off = b.s.installLossWarning({
      addEventListener: (_: string, h: typeof handler) => void (handler = h),
      removeEventListener: () => void (handler = null),
    } as unknown as Window)
    const asked = () => {
      let prevented = false
      handler?.({ preventDefault: () => void (prevented = true), returnValue: 'x' })
      return prevented
    }
    expect(asked()).toBe(false)
    b.edit(900)
    expect(asked()).toBe(true)
    off()
  })
})

describe('the confirmed replacement: this tab\'s diagram over the record the person saw', () => {
  it('the record is still the one seen: replaced with this tab\'s document, the refusal ends, and later edits save', async () => {
    const { b, newer } = await staleTab()
    b.edit(900)
    expect(b.g.replaceStoredRecord(newer)).toBe('replaced')
    expect(storedNodes()).toBe(2) // B's older document and its one new node
    expect(b.autosave()).toMatchObject({ failed: false, reason: null })
    b.edit(1200)
    expect(storedNodes()).toBe(3)
    expect(b.autosave().failed).toBe(false)
  })

  it('the record changed again before the confirmation: nothing is replaced, and the refusal stays', async () => {
    const { a, b, newer } = await staleTab()
    b.edit(900)
    a.edit(900) // the other tab saves once more while B's question is open
    const newest = stored()!
    expect(newest).not.toBe(newer)
    expect(b.g.replaceStoredRecord(newer)).toBe('changed-again')
    expect(stored()).toBe(newest)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    // asked again with what is there now, it goes through
    expect(b.g.replaceStoredRecord(newest)).toBe('replaced')
    expect(storedNodes()).toBe(2)
  })

  it('the record was removed before the confirmation: no save is tried, nothing is stored, and the refusal says `removed`', async () => {
    const { b, newer } = await staleTab()
    b.edit(900)
    mem.removeItem(STORAGE_KEY)
    const writes = vi.spyOn(mem, 'setItem')
    expect(b.g.replaceStoredRecord(newer)).toBe('failed')
    expect(writes).not.toHaveBeenCalled()
    expect(stored()).toBeNull()
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'removed' })
  })

  // #819 review — the order that was wrong: the confirmation tried a save also
  // when its own re-check had failed. With the record back at the text this tab
  // opened on, that save saw "no change" and replaced a record the person had
  // not been shown.
  it('the record went back to the text this tab opened on: the confirmation writes nothing, no later save does, and asking again shows that record', async () => {
    const { b, newer } = await staleTab()
    b.edit(900)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    // the other tab, while B's question shows `newer`: back to exactly the record B opened on
    mem.setItem(STORAGE_KEY, OLDER_RECORD)
    const writes = vi.spyOn(mem, 'setItem')
    expect(b.g.replaceStoredRecord(newer)).toBe('changed-again')
    expect(writes).not.toHaveBeenCalled()
    expect(stored()).toBe(OLDER_RECORD)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    // the autosave that follows: still refused, still nothing written
    b.edit(1200)
    b.select()
    b.g.persistNow()
    expect(writes).not.toHaveBeenCalled()
    expect(stored()).toBe(OLDER_RECORD)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    // asked again: the person is shown the record as it is now, and that one is replaced
    expect(b.g.storedRecordToReplace()).toBe(OLDER_RECORD)
    expect(b.g.replaceStoredRecord(OLDER_RECORD)).toBe('replaced')
    expect(storedNodes()).toBe(3) // B's older document and its two new nodes
    expect(b.autosave().failed).toBe(false)
    b.edit(1500)
    expect(storedNodes()).toBe(4)
  })

  describe.each(Object.entries(UNREADABLE))('a record this build cannot read (%s) is never offered or accepted for replacement', (_name, unreadable) => {
    it('asking to replace it opens no question: held, from the read alone', async () => {
      const { b } = await staleTab()
      b.edit(900)
      expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
      mem.setItem(STORAGE_KEY, unreadable) // the other tab, before the person presses the button
      const writes = vi.spyOn(mem, 'setItem')
      expect(b.g.storedRecordToReplace()).toBeNull()
      expect(writes).not.toHaveBeenCalled()
      expect(stored()).toBe(unreadable)
      expect(b.autosave()).toMatchObject({ failed: true, reason: 'held' })
    })

    // the boundary itself, whatever the notice did: before the fix a record that
    // was "the one seen" became the known text, and the save that followed passed
    // the unreadable check and wrote over it
    it('a confirmation of exactly that record is refused at the boundary, and no later save writes over it', async () => {
      const { b } = await staleTab()
      b.edit(900)
      mem.setItem(STORAGE_KEY, unreadable)
      const writes = vi.spyOn(mem, 'setItem')
      expect(b.g.replaceStoredRecord(unreadable)).toBe('failed')
      expect(writes).not.toHaveBeenCalled()
      expect(stored()).toBe(unreadable)
      b.edit(1200)
      b.g.persistNow()
      expect(writes).not.toHaveBeenCalled()
      expect(stored()).toBe(unreadable)
      expect(b.autosave()).toMatchObject({ failed: true, reason: 'held' })
    })

    it('the record became that while the question was open: the confirmation writes nothing', async () => {
      const { b, newer } = await staleTab()
      b.edit(900)
      mem.setItem(STORAGE_KEY, unreadable)
      const writes = vi.spyOn(mem, 'setItem')
      expect(b.g.replaceStoredRecord(newer)).toBe('failed')
      expect(writes).not.toHaveBeenCalled()
      expect(stored()).toBe(unreadable)
      expect(b.autosave()).toMatchObject({ failed: true, reason: 'held' })
    })
  })

  it('after the replacement the OTHER tab is the stale one: its edit is refused in turn', async () => {
    const { a, b, newer } = await staleTab()
    b.edit(900)
    expect(b.g.replaceStoredRecord(newer)).toBe('replaced')
    const replaced = stored()!
    a.select()
    expect(stored()).toBe(replaced) // nothing of A's own since its last save
    a.edit(1500)
    expect(stored()).toBe(replaced)
    expect(a.autosave()).toMatchObject({ failed: true, reason: 'changed' })
  })
})

describe('"Open the saved diagram": the page reloads, and this tab\'s changes are dropped on purpose', () => {
  it('the reload is not questioned, and no note about unsaved changes is left for the next start', async () => {
    const tab = new MemStorage()
    vi.stubGlobal('sessionStorage', tab)
    const { b } = await staleTab()
    type Listener = (e: { preventDefault: () => void; returnValue: string }) => void
    const on = new Map<string, Listener>()
    const target = {
      addEventListener: (t: string, h: Listener) => void on.set(t, h),
      removeEventListener: (t: string) => void on.delete(t),
      visibilityState: 'visible',
    }
    const offWarning = b.s.installLossWarning(target as unknown as Window)
    const offNote = b.s.installUnsavedNote(target as unknown as Window, target as unknown as Document)
    b.edit(900)
    expect(b.autosave()).toMatchObject({ failed: true, reason: 'changed' })
    let asked = false
    let reloads = 0
    b.s.openSavedDiagram(() => {
      reloads += 1
      // what the browser does on the way out of the page
      on.get('beforeunload')?.({ preventDefault: () => void (asked = true), returnValue: 'x' })
      on.get('pagehide')?.({ preventDefault: () => {}, returnValue: 'x' })
    })
    expect(reloads).toBe(1)
    expect(asked).toBe(false)
    expect([...tab.m.keys()]).toEqual([])
    offWarning()
    offNote()
  })
})

describe('this tab\'s own deletion and its own switch are not "another tab"', () => {
  // #818 part C — the deletion runs with the lock (a fake manager here; tab A
  // has not come in among the tabs, so nothing holds it up), and empties the
  // record in one write instead of removing it
  it('"Delete work data" in a stale tab empties the record, and the empty document that follows is its own', async () => {
    vi.stubGlobal('navigator', { locks: new FakeLocks() })
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    const { b } = await staleTab()
    const { sessionLock } = await import('../storage/sessionLock') // tab B's own
    await sessionLock.start()
    expect(await b.s.deleteWorkData().outcome).toBe('done')
    expect(storedNodes()).toBe(0)
    b.g.flushAutosave()
    expect(b.autosave().failed).toBe(false)
    expect(storedNodes()).toBe(0)
    sessionLock.__resetForTests()
    FakeChannel.closeAll()
    vi.unstubAllGlobals()
  })

  it('a temporary session saved to this browser replaces the record it read at the switch, as confirmed', async () => {
    const { b } = await staleTab()
    b.s.switchToTemporary(true)
    b.edit(900)
    expect(storedNodes()).toBe(3) // the browser's record: untouched by a temporary session
    expect(await b.s.switchToPersonal()).toEqual({ ok: true })
    expect(storedNodes()).toBe(2)
    expect(b.autosave().failed).toBe(false)
  })
})
