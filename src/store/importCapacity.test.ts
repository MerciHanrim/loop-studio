import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextId, withIdsUnconsumed } from '../model/factory'
import { createTableDraft, setColumnRole, validateDrafts, type DraftColumnRole, type ValidatedImportPlan } from '../model/dataImportValidate'
import { STORAGE_KEY } from '../model/serialize'
import { CAPACITY_PROBE_KEY, storagePort, storageSession } from '../storage/storagePort'
import { useAutosaveStore } from './autosaveStore'
import { useDataImportStore } from './dataImportStore'
import { useFrameStore } from './frameStore'
import { importStorageShort, useGraphStore } from './graphStore'

// #795 step 2 — before an Import: is it certain that this browser has no room
// for the record it would make (`importStorageShort`)? After it: the write is
// made at once, and a refusal is reported as the Import's (`after: 'import'`).
// The refresh step (`refreshStorageShort`, `after: 'refresh'`) is in
// `refreshCapacity.test.ts`.
// The storage refuses past a limit of UTF-16 units, keys and values counted
// together, as Chromium, Chrome and Edge did when measured on 2026-12-05.

class LimitedStorage {
  m = new Map<string, string>()
  limit = Number.POSITIVE_INFINITY
  held() {
    let n = 0
    for (const [k, v] of this.m) n += k.length + v.length
    return n
  }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) {
    const old = this.m.has(k) ? k.length + this.m.get(k)!.length : 0
    if (this.held() - old + k.length + String(v).length > this.limit) throw new DOMException('full', 'QuotaExceededError')
    this.m.set(k, String(v))
  }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

const g = () => useGraphStore.getState()
const a = () => useAutosaveStore.getState()

function planOf(rows: number, label = 'Stock'): ValidatedImportPlan {
  const header = ['item_key', 'price', 'name']
  const roles: DraftColumnRole[] = ['key', 'number', 'label']
  let d = createTableDraft()
  d.label = label
  d.parsedRows = [header, ...Array.from({ length: rows }, (_, r) => [`itm_${r}`, String(r * 7), `Item ${r}`])]
  d.headerRowIndex = 1
  d.columns = header.map((h) => ({ role: 'ignored' as const, header: h }))
  roles.forEach((role, i) => {
    d = setColumnRole(d, i, role)
  })
  const v = validateDrafts([d])
  if (!v.ok) throw new Error('the test table does not validate')
  return v.plan
}
const AT = { kind: 'none' as const, origin: { x: 0, y: 0 } }

/** move the id sequence to `room` ids before a base-36 length step (36, 1,296, 46,656), so the ids
 *  of a dry run that kept them would be SHORTER than the commit's after it */
function seqJustBelowAStep(room: number): void {
  const now = () => parseInt(nextId('t').split('_')[2]!, 36)
  const step = [36, 1_296, 46_656].find((s) => now() + 1 < s - room) ?? 1_679_616
  while (now() < step - room - 1) {
    /* each call takes one */
  }
}

/** the growth the review probed for, read from the probe call */
function probedGrowth(run: () => boolean): { short: boolean; units: number | null } {
  const spy = vi.spyOn(storagePort, 'probeRoom')
  try {
    const short = run()
    return { short, units: spy.mock.calls.length ? (spy.mock.calls[0]![0] as number) : null }
  } finally {
    spy.mockRestore()
  }
}

let ls: LimitedStorage
beforeEach(() => {
  ls = new LimitedStorage()
  vi.stubGlobal('localStorage', ls)
  vi.useFakeTimers()
  storageSession.use('personal')
  useAutosaveStore.setState({ failed: false, reason: null, after: null })
  g().newGraph()
  vi.runAllTimers()
  // touch the two sidecar stores so they register with the graph store
  expect(useDataImportStore.getState().tables).toEqual([])
  expect(useFrameStore.getState().frames).toEqual([])
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('withIdsUnconsumed — a dry run hands its ids back', () => {
  it('the next id after the dry run is the one it would have been without it, also after a throw', () => {
    const before = parseInt(nextId('t').split('_')[2]!, 36)
    withIdsUnconsumed(() => {
      for (let i = 0; i < 5; i++) nextId('t')
    })
    expect(parseInt(nextId('t').split('_')[2]!, 36)).toBe(before + 1)
    expect(() =>
      withIdsUnconsumed(() => {
        nextId('t')
        throw new Error('stop')
      }),
    ).toThrow('stop')
    expect(parseInt(nextId('t').split('_')[2]!, 36)).toBe(before + 2)
  })
})

describe('importStorageShort — certain only when the browser refused', () => {
  it('free units = exactly the growth it measured: no warning, and the real write lands at exactly that size', () => {
    seqJustBelowAStep(10) // 30 rows: the ids would cross a length step if the dry run kept its ids
    const plan = planOf(30)
    const first = probedGrowth(() => importStorageShort(plan, AT))
    expect(first.short).toBe(false)
    expect(first.units).toBeGreaterThan(0)
    const old = ls.getItem(STORAGE_KEY)!
    ls.limit = ls.held() + first.units!
    const again = probedGrowth(() => importStorageShort(plan, AT))
    expect(again).toEqual({ short: false, units: first.units })
    expect(ls.m.has(CAPACITY_PROBE_KEY)).toBe(false)
    expect(ls.getItem(STORAGE_KEY)).toBe(old) // the probe never touched the record
    expect(g().commitDataImport(plan, AT).ok).toBe(true)
    expect(a()).toMatchObject({ failed: false, after: null })
    expect(ls.getItem(STORAGE_KEY)!.length).toBe(old.length + first.units!)
    expect(ls.held()).toBe(ls.limit)
  })

  it('one unit short: the warning, and the real write is refused right after the Import, in its own words', () => {
    const plan = planOf(30)
    const { units } = probedGrowth(() => importStorageShort(plan, AT))
    const old = ls.getItem(STORAGE_KEY)!
    ls.limit = ls.held() + units! - 1
    expect(importStorageShort(plan, AT)).toBe(true)
    expect(ls.m.has(CAPACITY_PROBE_KEY)).toBe(false)
    expect(ls.getItem(STORAGE_KEY)).toBe(old)
    expect(g().commitDataImport(plan, AT).ok).toBe(true)
    // written at once, not after the debounce
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: 'import' })
    expect(ls.getItem(STORAGE_KEY)).toBe(old)
    // a later edit refused for the same reason keeps the Import's words; Undo lands, and the notice ends
    g().addNodeAt('pool', { x: 0, y: 0 })
    vi.runAllTimers()
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: 'import' })
    g().undo()
    g().undo()
    vi.runAllTimers()
    expect(a()).toMatchObject({ failed: false, reason: null, after: null })
    expect(ls.getItem(STORAGE_KEY)).toBe(old)
  })

  it('no record stored yet: the growth counts the key’s own name too', () => {
    ls.m.delete(STORAGE_KEY)
    storageSession.use('personal') // #818 — removed behind the page's back: a page that has read nothing yet
    const plan = planOf(3)
    const { units } = probedGrowth(() => importStorageShort(plan, AT))
    ls.limit = ls.held() + units!
    expect(g().commitDataImport(plan, AT).ok).toBe(true)
    expect(a().failed).toBe(false)
    expect(ls.held()).toBe(ls.limit)
  })

  it('a record that does not grow is never probed', () => {
    ls.m.set(STORAGE_KEY, 'x'.repeat(200_000)) // longer than the document with the import
    const { short, units } = probedGrowth(() => importStorageShort(planOf(3), AT))
    expect(short).toBe(false)
    expect(units).toBeNull()
  })

  it('a temporary session and a held record are never probed and never warned', () => {
    storageSession.use('temporary')
    expect(probedGrowth(() => importStorageShort(planOf(3), AT))).toEqual({ short: false, units: null })
    storageSession.use('personal')
    storageSession.holdWork()
    try {
      expect(probedGrowth(() => importStorageShort(planOf(3), AT))).toEqual({ short: false, units: null })
    } finally {
      storageSession.releaseWork()
    }
  })

  it('a review that only asks makes no change: the document, its history and the next id are as before', () => {
    const plan = planOf(30) // a draft makes ids of its own: before the count
    const nodes = g().nodes
    const past = g().past.length
    const before = parseInt(nextId('t').split('_')[2]!, 36)
    importStorageShort(plan, AT)
    expect(g().nodes).toBe(nodes)
    expect(g().past.length).toBe(past)
    expect(useDataImportStore.getState().tables).toEqual([])
    expect(parseInt(nextId('t').split('_')[2]!, 36)).toBe(before + 1)
  })
})

describe('autosaveStore — the refusal said in the Import’s words', () => {
  it('only a lack of room right after an Import; kept while refused for that reason; ended by a write that lands or another refusal', () => {
    a().report({ ok: false, reason: 'quota' })
    expect(a().after).toBeNull() // a refused edit: the general words
    a().report({ ok: false, reason: 'quota' }, { after: 'import' })
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: 'import' })
    a().report({ ok: false, reason: 'quota' })
    expect(a().after).toBe('import')
    a().report({ ok: false, reason: 'unavailable' })
    expect(a()).toMatchObject({ failed: true, reason: 'unavailable', after: null })
    a().report({ ok: false, reason: 'unavailable' }, { after: 'import' })
    expect(a().after).toBeNull() // blocked storage keeps its own words
    a().report({ ok: false, reason: 'quota' }, { after: 'import' })
    a().report({ ok: true })
    expect(a()).toMatchObject({ failed: false, reason: null, after: null })
  })

  it('a refusal right after a refresh is said in the refresh’s words; the latest change of imported data names it', () => {
    a().report({ ok: false, reason: 'quota' }, { after: 'refresh' })
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: 'refresh' })
    a().report({ ok: false, reason: 'quota' })
    expect(a().after).toBe('refresh')
    a().report({ ok: false, reason: 'quota' }, { after: 'import' })
    expect(a().after).toBe('import')
    a().report({ ok: false, reason: 'quota' }, { after: 'refresh' })
    expect(a().after).toBe('refresh')
    a().report({ ok: true })
    expect(a()).toMatchObject({ failed: false, reason: null, after: null })
  })
})
