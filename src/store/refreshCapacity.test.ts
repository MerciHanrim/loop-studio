import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextId } from '../model/factory'
import { createTableDraft, setColumnRole, validateDrafts, type DraftColumnRole, type ValidatedImportPlan } from '../model/dataImportValidate'
import { diffRefresh, type RefreshDiffPlan, type RefreshResolution } from '../model/dataImportRefresh'
import { validateRefreshSnapshot } from '../model/dataImportRefreshValidate'
import { STORAGE_KEY, type ImportSourceTable } from '../model/serialize'
import { CAPACITY_PROBE_KEY, storagePort, storageSession } from '../storage/storagePort'
import { useAutosaveStore } from './autosaveStore'
import { useDataImportStore } from './dataImportStore'
import { useFrameStore } from './frameStore'
import { flushAutosave, refreshStorageShort, useGraphStore } from './graphStore'

// #795, the refresh step — when Refresh is pressed: is it certain that this
// browser has no room for the record the refresh would make, with the choices
// made and the canvas origin of that press (`refreshStorageShort`)? After it:
// the write is made at once, and a refusal is reported as the refresh's
// (`after: 'refresh'`). The storage refuses past a limit of UTF-16 units, keys
// and values counted together, as in `importCapacity.test.ts`.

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
const tables = () => useDataImportStore.getState().tables as ImportSourceTable[]

const HEADER = ['item_key', 'price', 'name']
const row = (i: number) => [`itm_${i}`, String(i * 7), `Item ${i}`]
function planOf(rows: number): ValidatedImportPlan {
  const roles: DraftColumnRole[] = ['key', 'number', 'label']
  let d = createTableDraft()
  d.label = 'Stock'
  d.parsedRows = [HEADER, ...Array.from({ length: rows }, (_, r) => row(r))]
  d.headerRowIndex = 1
  d.columns = HEADER.map((h) => ({ role: 'ignored' as const, header: h }))
  roles.forEach((role, i) => {
    d = setColumnRole(d, i, role)
  })
  const v = validateDrafts([d])
  if (!v.ok) throw new Error('the test table does not validate')
  return v.plan
}

/** `kept` rows imported and saved; the refresh source keeps rows 0..`kept - missing - 1` and adds `added` rows after them */
function refreshPlan(kept: number, added: number, missing = 0): RefreshDiffPlan {
  const r = g().commitDataImport(planOf(kept), { kind: 'none', origin: { x: 0, y: 0 } })
  if (!r.ok) throw new Error('import failed')
  flushAutosave()
  vi.runAllTimers()
  const rows = [HEADER, ...Array.from({ length: kept - missing }, (_, i) => row(i)), ...Array.from({ length: added }, (_, i) => row(kept + i))]
  const snap = validateRefreshSnapshot(tables(), tables()[0]!.sourceTableId, rows, 1, 0, [])
  if (!snap.ok) throw new Error('snapshot invalid')
  const d = diffRefresh(tables(), tables()[0]!.sourceTableId, g().nodes, snap.snapshot)
  if (!d.ok) throw new Error('diff failed')
  return d.plan
}
const keysOf = (plan: RefreshDiffPlan, kind: 'added' | 'missing') => plan.rows.filter((r) => r.kind === kind).map((r) => r.sourceKey)
const res = (o: Partial<RefreshResolution> = {}): RefreshResolution => ({
  confirmedAdds: new Set(),
  missingRowChoices: new Map(),
  cellChoices: new Map(),
  locallyDeletedChoices: new Map(),
  fkRepointChoices: new Map(),
  ...o,
})
const ORIGIN = { x: 0, y: 0 }

/** move the id sequence to `room` ids before a base-36 length step (36, 1,296, 46,656), so the ids
 *  of a dry run that kept them would be SHORTER than the commit's after it */
function seqJustBelowAStep(room: number): void {
  const now = () => parseInt(nextId('t').split('_')[2]!, 36)
  const step = [36, 1_296, 46_656].find((s) => now() + 1 < s - room) ?? 1_679_616
  while (now() < step - room - 1) {
    /* each call takes one */
  }
}

/** the growth the press probed for, read from the probe call */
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

describe('refreshStorageShort — certain only when the browser refused', () => {
  it('free units = exactly the growth it measured: no warning, and the real write lands at once at exactly that size', () => {
    const plan = refreshPlan(10, 30)
    const r = res({ confirmedAdds: new Set(keysOf(plan, 'added')) })
    seqJustBelowAStep(10) // 30 new Parameters: their ids would cross a length step if the dry run kept its ids
    const first = probedGrowth(() => refreshStorageShort(plan, r, ORIGIN))
    expect(first.short).toBe(false)
    expect(first.units).toBeGreaterThan(0)
    const old = ls.getItem(STORAGE_KEY)!
    ls.limit = ls.held() + first.units!
    expect(probedGrowth(() => refreshStorageShort(plan, r, ORIGIN))).toEqual({ short: false, units: first.units })
    expect(ls.m.has(CAPACITY_PROBE_KEY)).toBe(false)
    expect(ls.getItem(STORAGE_KEY)).toBe(old) // the probe never touched the record
    expect(g().commitRefresh(plan, r, ORIGIN).ok).toBe(true)
    // written at once, not after the debounce
    expect(ls.getItem(STORAGE_KEY)!.length).toBe(old.length + first.units!)
    expect(a()).toMatchObject({ failed: false, after: null })
    expect(ls.held()).toBe(ls.limit)
  })

  it('one unit short: the warning, and the real write is refused right after the refresh, in its own words', () => {
    const plan = refreshPlan(10, 30)
    const r = res({ confirmedAdds: new Set(keysOf(plan, 'added')) })
    const { units } = probedGrowth(() => refreshStorageShort(plan, r, ORIGIN))
    const old = ls.getItem(STORAGE_KEY)!
    ls.limit = ls.held() + units! - 1
    expect(refreshStorageShort(plan, r, ORIGIN)).toBe(true)
    expect(ls.m.has(CAPACITY_PROBE_KEY)).toBe(false)
    expect(ls.getItem(STORAGE_KEY)).toBe(old)
    expect(g().commitRefresh(plan, r, ORIGIN).ok).toBe(true)
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: 'refresh' })
    expect(ls.getItem(STORAGE_KEY)).toBe(old)
    // a later edit refused for the same reason keeps the refresh's words; Undo lands, and the notice ends
    g().addNodeAt('pool', { x: 0, y: 0 })
    vi.runAllTimers()
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: 'refresh' })
    g().undo()
    g().undo()
    vi.runAllTimers()
    expect(a()).toMatchObject({ failed: false, reason: null, after: null })
    expect(ls.getItem(STORAGE_KEY)).toBe(old)
  })

  it('the choices and the origin of the press are what is measured', () => {
    const plan = refreshPlan(10, 30)
    const added = keysOf(plan, 'added')
    const none = probedGrowth(() => refreshStorageShort(plan, res(), ORIGIN)).units
    const half = probedGrowth(() => refreshStorageShort(plan, res({ confirmedAdds: new Set(added.slice(0, 15)) }), ORIGIN)).units
    const all = probedGrowth(() => refreshStorageShort(plan, res({ confirmedAdds: new Set(added) }), ORIGIN)).units
    expect(none).toBeNull() // no new row confirmed, no value changed: the record does not grow, nothing is probed
    expect(half).toBeGreaterThan(0)
    expect(all).toBeGreaterThan(half!)
    // a far origin writes longer positions: the growth measured there is that commit's, exactly
    const FAR = { x: 123456.789, y: -98765.4321 }
    const far = probedGrowth(() => refreshStorageShort(plan, res({ confirmedAdds: new Set(added) }), FAR)).units
    expect(far).not.toBe(all)
    const old = ls.getItem(STORAGE_KEY)!
    expect(g().commitRefresh(plan, res({ confirmedAdds: new Set(added) }), FAR).ok).toBe(true)
    expect(ls.getItem(STORAGE_KEY)!.length).toBe(old.length + far!)
  })

  it('a refresh whose record does not grow is never probed, and its write lands while the autosave was refused', () => {
    const plan = refreshPlan(30, 0, 20)
    const r = res({ missingRowChoices: new Map(keysOf(plan, 'missing').map((k) => [k, 'delete' as const])) })
    ls.limit = ls.held()
    g().addNodeAt('pool', { x: 0, y: 0 })
    vi.runAllTimers()
    expect(a()).toMatchObject({ failed: true, reason: 'quota', after: null })
    expect(probedGrowth(() => refreshStorageShort(plan, r, ORIGIN))).toEqual({ short: false, units: null })
    expect(g().commitRefresh(plan, r, ORIGIN).ok).toBe(true)
    expect(a()).toMatchObject({ failed: false, reason: null, after: null })
    expect(g().nodes).toHaveLength(11)
  })

  it('a temporary session and a held record are never probed and never warned', () => {
    const plan = refreshPlan(10, 30)
    const r = res({ confirmedAdds: new Set(keysOf(plan, 'added')) })
    storageSession.use('temporary')
    expect(probedGrowth(() => refreshStorageShort(plan, r, ORIGIN))).toEqual({ short: false, units: null })
    storageSession.use('personal')
    storageSession.holdWork()
    try {
      expect(probedGrowth(() => refreshStorageShort(plan, r, ORIGIN))).toEqual({ short: false, units: null })
    } finally {
      storageSession.releaseWork()
    }
  })

  it('a press that only asks makes no change: the document, its history, the table and the next id are as before', () => {
    const plan = refreshPlan(10, 30)
    const r = res({ confirmedAdds: new Set(keysOf(plan, 'added')) })
    const nodes = g().nodes
    const past = g().past.length
    const tablesBefore = tables()
    const before = parseInt(nextId('t').split('_')[2]!, 36)
    refreshStorageShort(plan, r, ORIGIN)
    expect(g().nodes).toBe(nodes)
    expect(g().past.length).toBe(past)
    expect(tables()).toBe(tablesBefore)
    expect(parseInt(nextId('t').split('_')[2]!, 36)).toBe(before + 1)
  })
})
