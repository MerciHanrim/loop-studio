import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { overLimitDoc, overLimitDocText } from '../../test/over-limit.fixture'
import { DI_TABLES_MAX, STORAGE_KEY } from '../model/serialize'

// #891 (reviewer's decision, 2026-12-14) — "Open without the last tables" / "… the rows past the limit" on the
// recovery screen says the saved diagram is then replaced. The confirmation itself writes nothing (#823): it
// accepts that record text, and the app starts from it. The app now writes it once it has started
// (`saveAcceptedOverLimitRecord`, called by `startApp` after the baseline), through the save every edit takes.
// Before, the record was replaced only by the first save, and a document with no nodes had none until an edit:
// a reload showed the recovery screen again.
//
// Each case is a fresh module graph over one `localStorage` stand-in, started as the app starts: the session
// opened, the accepted text (if any) noted, then the stores created (their boot read), the baseline, the save.

class MemStorage {
  m = new Map<string, string>()
  refuse: string | null = null
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) {
    if (k === this.refuse) {
      const e = new Error('quota')
      e.name = 'QuotaExceededError'
      throw e
    }
    this.m.set(k, String(v))
  }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

let mem: MemStorage
// 65 tables and no nodes: nothing else would write it
const OVER = JSON.stringify({ ...overLimitDoc(65, []), nodes: [] })
const OTHER = overLimitDocText(3) // a record another tab wrote, inside the limit

type Started = Awaited<ReturnType<typeof start>>
async function start(opts: { accept?: string; mode?: 'personal' | 'temporary'; beforeStores?: (port: typeof import('../storage/storagePort')) => void } = {}) {
  vi.resetModules()
  const port = await import('../storage/storagePort')
  port.storageSession.use(opts.mode ?? 'personal')
  const ser = await import('../model/serialize')
  if (opts.accept !== undefined) ser.acceptOverLimitRecord(opts.accept)
  opts.beforeStores?.(port)
  const g = await import('./graphStore')
  // the stores whose parts the save writes beside the graph (imported tables, frames, the project header), as
  // `startApp`'s imports create them before it runs
  await import('./dataImportStore')
  await import('./frameStore')
  await import('./projectStore')
  const { useAutosaveStore } = await import('./autosaveStore')
  const before = { canUndo: g.useGraphStore.getState().canUndo, past: g.useGraphStore.getState().past.length }
  g.markAutosaveBaseline()
  g.saveAcceptedOverLimitRecord()
  return { g, port, ser, autosave: useAutosaveStore, before }
}
const stored = () => mem.getItem(STORAGE_KEY)
const storedTables = () => (JSON.parse(stored()!) as { dataImports?: unknown[] }).dataImports?.length ?? 0
const history = (s: Started) => ({ canUndo: s.g.useGraphStore.getState().canUndo, past: s.g.useGraphStore.getState().past.length })

beforeEach(() => {
  mem = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.stubGlobal('sessionStorage', new MemStorage())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('an accepted over-limit record is written once the app has started from it (#891)', () => {
  it('written at start-up, with no edit: the document inside the limit; no history entry', async () => {
    mem.setItem(STORAGE_KEY, OVER)
    const s = await start({ accept: OVER })
    expect(stored()).not.toBe(OVER)
    expect(storedTables()).toBe(DI_TABLES_MAX)
    expect(s.autosave.getState().failed).toBe(false)
    expect(history(s)).toEqual(s.before) // nothing in Undo
    // and read again, as after a reload, it opens with nothing to ask
    expect(s.ser.readStoredRecord().kind).toBe('ok')
  })

  it('a record that was never accepted is not written at start-up', async () => {
    mem.setItem(STORAGE_KEY, OTHER)
    await start()
    expect(stored()).toBe(OTHER)
  })

  it('another tab wrote another record after the acceptance and before the app read it: that record is opened, never overwritten', async () => {
    mem.setItem(STORAGE_KEY, OVER)
    const s = await start({ accept: OVER, beforeStores: () => mem.setItem(STORAGE_KEY, OTHER) })
    expect(stored()).toBe(OTHER)
    expect(s.g.useGraphStore.getState().nodes.map((n) => n.id).sort()).toEqual(overLimitDoc(3).nodes.map((n) => n.id).sort())
  })

  it('another tab wrote after the app read the accepted record: the #818 check leaves it alone', async () => {
    mem.setItem(STORAGE_KEY, OVER)
    vi.resetModules()
    const port = await import('../storage/storagePort')
    port.storageSession.use('personal')
    const ser = await import('../model/serialize')
    ser.acceptOverLimitRecord(OVER)
    const g = await import('./graphStore') // the boot read: the accepted text
    await import('./dataImportStore')
    g.markAutosaveBaseline()
    mem.setItem(STORAGE_KEY, OTHER) // another tab, between the read and the save
    g.saveAcceptedOverLimitRecord()
    expect(stored()).toBe(OTHER)
  })

  it('writes held for another tab: the save waits, and is written when the wait is over', async () => {
    mem.setItem(STORAGE_KEY, OVER)
    let port!: typeof import('../storage/storagePort')
    const s = await start({ accept: OVER, beforeStores: (p) => { port = p; p.storageSession.holdWrites() } })
    expect(stored()).toBe(OVER) // nothing written while held
    port.storageSession.releaseWrites(true)
    s.g.resumeAutosave()
    expect(storedTables()).toBe(DI_TABLES_MAX)
  })

  it('a refused write is reported as any refused save is, and not taken for a save', async () => {
    mem.setItem(STORAGE_KEY, OVER)
    mem.refuse = STORAGE_KEY
    const s = await start({ accept: OVER })
    expect(stored()).toBe(OVER)
    expect(s.autosave.getState()).toMatchObject({ failed: true, reason: 'quota' })
    // still the accepted text: the next save tries again, as for any refusal
    mem.refuse = null
    s.g.flushAutosave()
    s.g.useGraphStore.getState().addNodeAt('pool', { x: 0, y: 0 })
    s.g.flushAutosave()
    expect(storedTables()).toBe(DI_TABLES_MAX)
    expect(s.autosave.getState().failed).toBe(false)
  })

  it('a temporary session writes nothing to the browser', async () => {
    mem.setItem(STORAGE_KEY, OVER)
    await start({ accept: OVER, mode: 'temporary' })
    expect(stored()).toBe(OVER)
  })
})
