import { beforeEach, describe, expect, it } from 'vitest'
import { useAutosaveStore } from './autosaveStore'

// Issue #818 — the confirmation the autosave notice opens ("replace the saved
// diagram", "open the saved diagram") and its "changed again" line are about
// ONE refusal: the `changed` one they were raised on. They end with it, so a
// later refusal never starts with an old question open or an old line showing.

const s = () => useAutosaveStore.getState()
const KEEP = { kind: 'keep', seen: '{"the":"record"}' } as const

beforeEach(() => {
  useAutosaveStore.setState({ failed: false, reason: null, after: null, changedAgain: false, asking: null })
})

describe('the question open on a `changed` refusal', () => {
  it('opens only while the save is refused as `changed`', () => {
    s().setAsking(KEEP)
    expect(s().asking).toBeNull() // nothing refused
    s().report({ ok: false, reason: 'quota' })
    s().setAsking(KEEP)
    expect(s().asking).toBeNull() // refused for another reason
    s().report({ ok: false, reason: 'changed' })
    s().setAsking(KEEP)
    expect(s().asking).toEqual(KEEP)
    s().setAsking({ kind: 'open' })
    expect(s().asking).toEqual({ kind: 'open' })
    s().setAsking(null)
    expect(s().asking).toBeNull()
  })

  it('stays through further refusals of the same kind', () => {
    s().report({ ok: false, reason: 'changed' })
    s().setAsking(KEEP)
    s().setChangedAgain(true)
    s().report({ ok: false, reason: 'changed' })
    expect(s()).toMatchObject({ asking: KEEP, changedAgain: true })
  })

  it('ends when a save lands, and a later `changed` refusal starts without it', () => {
    s().report({ ok: false, reason: 'changed' })
    s().setAsking(KEEP)
    s().setChangedAgain(true)
    s().report({ ok: true })
    expect(s()).toMatchObject({ failed: false, asking: null, changedAgain: false })
    s().report({ ok: false, reason: 'changed' })
    expect(s()).toMatchObject({ failed: true, reason: 'changed', asking: null, changedAgain: false })
  })

  it('ends when the refusal becomes one of another kind (the record removed, storage full)', () => {
    for (const reason of ['removed', 'quota', 'held', 'unavailable'] as const) {
      s().report({ ok: true })
      s().report({ ok: false, reason: 'changed' })
      s().setAsking(KEEP)
      s().setChangedAgain(true)
      s().report({ ok: false, reason })
      expect(s(), reason).toMatchObject({ failed: true, reason, asking: null, changedAgain: false })
      // and back to `changed`: nothing is open
      s().report({ ok: false, reason: 'changed' })
      expect(s(), `${reason}, then changed`).toMatchObject({ reason: 'changed', asking: null, changedAgain: false })
    }
  })
})
