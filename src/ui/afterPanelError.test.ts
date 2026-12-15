import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../model/serialize'
import { useAutosaveStore } from '../store/autosaveStore'
import { flushAutosave, useGraphStore } from '../store/graphStore'
import { useMcStore } from '../store/mcStore'
import { useSimStore } from '../store/simStore'
import { DID_NOT_OPEN_KEY, storageSession } from '../storage/storagePort'
import { protectAfterPanelError } from './afterRenderError'
import { usePanelErrorStore } from './panelErrorStore'

// #898 step 2 (Lumi, 2026-12-15: S1) — a panel's boundary caught an error after the diagram opened: the page stays,
// with the root's protection. Its own file: the protection stops this module's autosave for good, as it does a
// page's. The e2e spec (`e2e/panel-error.spec.ts`) drives the same through a real error in a panel.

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

describe('after a panel error', () => {
  it('control: before it, an edit is saved 400 ms later and the page has not stopped', () => {
    const id = addPool()
    useGraphStore.getState().updateNodeData(id, { label: 'Before' })
    vi.advanceTimersByTime(450)
    expect(labelOf(mem.getItem(STORAGE_KEY), id)).toBe('Before')
    expect(usePanelErrorStore.getState().stopped).toBe(false)
  })

  it('drops the save the last change started, and none is made again: by the timer, a flush, or a later change', () => {
    const id = addPool()
    useGraphStore.getState().updateNodeData(id, { label: 'Saved' })
    vi.advanceTimersByTime(450)
    const saved = mem.getItem(STORAGE_KEY)
    expect(labelOf(saved, id)).toBe('Saved')

    useGraphStore.getState().updateNodeData(id, { label: 'Pending' }) // its save is waiting on the timer
    protectAfterPanelError()
    vi.advanceTimersByTime(5000)
    expect(mem.getItem(STORAGE_KEY)).toBe(saved)

    flushAutosave() // the page's pagehide / hidden hook
    expect(mem.getItem(STORAGE_KEY)).toBe(saved)

    // the page stays: an edit still reaches the document, and is not saved
    useGraphStore.getState().updateNodeData(id, { label: 'Later' })
    expect(useGraphStore.getState().nodes.find((n) => n.id === id)?.data.label).toBe('Later')
    vi.advanceTimersByTime(5000)
    flushAutosave()
    expect(mem.getItem(STORAGE_KEY)).toBe(saved)
    expect(useAutosaveStore.getState().failed).toBe(false)
  })

  it('holds the work record, pauses Play, cancels a Monte Carlo batch, and says the page stopped saving', () => {
    const pause = vi.spyOn(useSimStore.getState(), 'pause')
    const cancel = vi.spyOn(useMcStore.getState(), 'cancel')
    protectAfterPanelError()
    expect(storageSession.isWorkHeld()).toBe(true)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(usePanelErrorStore.getState().stopped).toBe(true)
  })

  it('leaves no note for the tab: the diagram had opened', () => {
    protectAfterPanelError()
    expect(tab.getItem(DID_NOT_OPEN_KEY)).toBeNull()
  })

  it('a step that throws keeps the other steps and throws nothing', () => {
    vi.spyOn(useSimStore.getState(), 'pause').mockImplementation(() => {
      throw new Error('pause threw')
    })
    const cancel = vi.spyOn(useMcStore.getState(), 'cancel')
    storageSession.releaseWork()
    usePanelErrorStore.setState({ stopped: false })
    expect(() => protectAfterPanelError()).not.toThrow()
    expect(storageSession.isWorkHeld()).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(usePanelErrorStore.getState().stopped).toBe(true)
  })
})
