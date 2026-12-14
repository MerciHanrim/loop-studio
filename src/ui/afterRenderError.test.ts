import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../model/serialize'
import { useAutosaveStore } from '../store/autosaveStore'
import { flushAutosave, useGraphStore } from '../store/graphStore'
import { useMcStore } from '../store/mcStore'
import { useSimStore } from '../store/simStore'
import { DID_NOT_OPEN_KEY, storageSession, tabPort } from '../storage/storagePort'
import { takeDidNotOpenNote } from '../storage/didNotOpenNote'
import { protectAfterRenderError } from './afterRenderError'

// #898 (Lumi, 2026-12-14: D2, D6) — the root error boundary's protection, on its own. The e2e spec
// (`e2e/root-error-screen.spec.ts`) drives the same through a real render error in the page.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}
let mem: MemStorage
let tab: MemStorage

const labelOf = (raw: string | null, id: string) =>
  raw === null ? null : (JSON.parse(raw).nodes.find((n: { id: string }) => n.id === id)?.data.label ?? null)

/** add a Pool and answer its id */
const addPool = (): string => {
  const before = new Set(useGraphStore.getState().nodes.map((n) => n.id))
  useGraphStore.getState().addNodeAt('pool', { x: 0, y: 0 })
  return useGraphStore.getState().nodes.find((n) => !before.has(n.id))!.id
}

beforeEach(() => {
  mem = new MemStorage()
  tab = new MemStorage()
  vi.stubGlobal('localStorage', mem)
  vi.stubGlobal('sessionStorage', tab)
  vi.useFakeTimers()
  useAutosaveStore.setState({ failed: false, reason: null })
  useGraphStore.getState().newGraph()
  vi.runAllTimers() // land newGraph's own autosave
})
afterEach(() => {
  vi.restoreAllMocks()
  storageSession.releaseWork()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// One file, one order: `protectAfterRenderError` stops this module's autosave for good, as it does a page's.
describe('after a render error', () => {
  it('control: before it, an edit is saved 400 ms later', () => {
    const id = addPool()
    useGraphStore.getState().updateNodeData(id, { label: 'Before' })
    vi.advanceTimersByTime(450)
    expect(labelOf(mem.getItem(STORAGE_KEY), id)).toBe('Before')
  })

  it('drops the save the last change started, and none is made again: by the timer, a flush, or a later change', () => {
    const id = addPool()
    useGraphStore.getState().updateNodeData(id, { label: 'Saved' })
    vi.advanceTimersByTime(450)
    const saved = mem.getItem(STORAGE_KEY)
    expect(labelOf(saved, id)).toBe('Saved')

    useGraphStore.getState().updateNodeData(id, { label: 'Pending' }) // its save is waiting on the timer
    protectAfterRenderError(false)
    vi.advanceTimersByTime(5000)
    expect(mem.getItem(STORAGE_KEY)).toBe(saved)

    flushAutosave() // the page's pagehide / hidden hook
    expect(mem.getItem(STORAGE_KEY)).toBe(saved)

    useGraphStore.getState().updateNodeData(id, { label: 'Later' })
    vi.advanceTimersByTime(5000)
    flushAutosave()
    expect(mem.getItem(STORAGE_KEY)).toBe(saved)
    // nothing was refused either: no save was tried, so the autosave notice does not change
    expect(useAutosaveStore.getState().failed).toBe(false)
  })

  it('holds the work record at the port: a write of it is refused', () => {
    protectAfterRenderError(false)
    expect(storageSession.isWorkHeld()).toBe(true)
  })

  it('pauses a running Play and cancels a running Monte Carlo batch', () => {
    const pause = vi.spyOn(useSimStore.getState(), 'pause')
    const cancel = vi.spyOn(useMcStore.getState(), 'cancel')
    protectAfterRenderError(false)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('notes the tab only for an error during the first draw', () => {
    protectAfterRenderError(false)
    expect(tab.getItem(DID_NOT_OPEN_KEY)).toBeNull()
    protectAfterRenderError(true)
    expect(tab.getItem(DID_NOT_OPEN_KEY)).toBe('1')
    // taken when read: a later start goes on as usual
    expect(takeDidNotOpenNote()).toBe(true)
    expect(tab.getItem(DID_NOT_OPEN_KEY)).toBeNull()
    expect(takeDidNotOpenNote()).toBe(false)
  })

  it('a tab storage that refuses the note, and a step that throws, keep the other steps and throw nothing', () => {
    vi.spyOn(tabPort, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(useSimStore.getState(), 'pause').mockImplementation(() => {
      throw new Error('pause threw')
    })
    const cancel = vi.spyOn(useMcStore.getState(), 'cancel')
    storageSession.releaseWork()
    expect(() => protectAfterRenderError(true)).not.toThrow()
    expect(storageSession.isWorkHeld()).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(tab.getItem(DID_NOT_OPEN_KEY)).toBeNull()
  })
})
