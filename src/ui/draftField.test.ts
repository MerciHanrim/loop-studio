import { describe, expect, it } from 'vitest'
import { type DraftRule, type FieldRead, commitOnConfirm, commitOnEdit, draftIsInvalid, escapeCancelsDraft } from './draftField'

// #631 — the shared draft rule (docs/draft-fields.md), on the three ways `DraftNumberInput`
// uses it and on the `keep` option a field with error text will use.

const BLANK: FieldRead<number> = { kind: 'blank' }
const BAD: FieldRead<number> = { kind: 'invalid' }
const v = (value: number): FieldRead<number> => ({ kind: 'value', value })

const LIVE_CLEARS: DraftRule = { mode: 'live', blank: 'clears', invalidOnConfirm: 'drop' } // Pool capacity, Parameter Min / Max / Step, Delay
const LIVE_NO_BLANK: DraftRule = { mode: 'live', blank: 'invalid', invalidOnConfirm: 'drop' } // Pool start, Parameter value
const CONFIRM: DraftRule = { mode: 'confirm', blank: 'nothing', invalidOnConfirm: 'drop' } // Seed, Runs, Steps, Base seed, import rows

describe('draftIsInvalid', () => {
  it('an invalid text is invalid; a blank is invalid only where the rule says so', () => {
    for (const rule of [LIVE_CLEARS, LIVE_NO_BLANK, CONFIRM]) {
      expect(draftIsInvalid(rule, BAD)).toBe(true)
      expect(draftIsInvalid(rule, v(3))).toBe(false)
    }
    expect([LIVE_CLEARS, LIVE_NO_BLANK, CONFIRM].map((r) => draftIsInvalid(r, BLANK))).toEqual([false, true, false])
  })
})

describe('commitOnEdit — what one keystroke commits', () => {
  it('a live field commits each valid text, and a blank only where a blank clears', () => {
    expect(commitOnEdit(LIVE_CLEARS, v(-5))).toEqual({ value: -5 })
    expect(commitOnEdit(LIVE_CLEARS, BLANK)).toEqual({ value: null })
    expect(commitOnEdit(LIVE_NO_BLANK, BLANK)).toBeNull()
    expect(commitOnEdit(LIVE_CLEARS, BAD)).toBeNull()
    expect(commitOnEdit({ ...LIVE_CLEARS, blank: 'nothing' }, BLANK)).toBeNull()
  })
  it('a confirm field commits nothing while typing', () => {
    for (const r of [v(7), BLANK, BAD]) expect(commitOnEdit(CONFIRM, r)).toBeNull()
  })
})

describe('commitOnConfirm — Enter or leaving the field', () => {
  it('a confirm field commits a valid text that differs from the stored value, and drops the draft', () => {
    expect(commitOnConfirm(CONFIRM, v(77), 9)).toEqual({ commit: { value: 77 }, keepDraft: false })
    expect(commitOnConfirm(CONFIRM, v(9), 9)).toEqual({ commit: null, keepDraft: false })
    expect(commitOnConfirm(CONFIRM, BLANK, 9)).toEqual({ commit: null, keepDraft: false })
    expect(commitOnConfirm(CONFIRM, BAD, 9)).toEqual({ commit: null, keepDraft: false })
  })
  it('"differs" is `===`, as the field compared before: -0 over a stored 0 commits nothing', () => {
    expect(commitOnConfirm(CONFIRM, v(-0), 0).commit).toBeNull()
  })
  it('a live field has committed already: ending the edit commits nothing and drops the draft', () => {
    for (const r of [v(3), BLANK, BAD]) expect(commitOnConfirm(LIVE_CLEARS, r, 4)).toEqual({ commit: null, keepDraft: false })
  })
  it('`keep`: an invalid draft stays (the field shows its error text); a valid one still ends the edit', () => {
    const keep: DraftRule = { ...CONFIRM, invalidOnConfirm: 'keep' }
    expect(commitOnConfirm(keep, BAD, 9)).toEqual({ commit: null, keepDraft: true })
    expect(commitOnConfirm({ ...LIVE_NO_BLANK, invalidOnConfirm: 'keep' }, BLANK, 9)).toEqual({ commit: null, keepDraft: true })
    expect(commitOnConfirm(keep, v(5), 9)).toEqual({ commit: { value: 5 }, keepDraft: false })
  })
  it('a confirm field whose blank clears commits the clear once, and nothing over a stored blank', () => {
    const clears: DraftRule = { ...CONFIRM, blank: 'clears' }
    expect(commitOnConfirm(clears, BLANK, 9)).toEqual({ commit: { value: null }, keepDraft: false })
    expect(commitOnConfirm(clears, BLANK, null)).toEqual({ commit: null, keepDraft: false })
  })
})

describe('escapeCancelsDraft (#631 Escape step)', () => {
  const key = (over: Partial<{ key: string; defaultPrevented: boolean; isComposing: boolean; keyCode: number }> = {}) => ({ key: 'Escape', defaultPrevented: false, isComposing: false, keyCode: 27, ...over })
  it('an Escape cancels the draft', () => {
    expect(escapeCancelsDraft(key())).toBe(true)
  })
  it('another key does not', () => {
    expect(escapeCancelsDraft(key({ key: 'Enter', keyCode: 13 }))).toBe(false)
  })
  it('an Escape an earlier handler has used (an armed canvas tool disarming) does not: one Escape, one step', () => {
    expect(escapeCancelsDraft(key({ defaultPrevented: true }))).toBe(false)
  })
  it('an Escape inside an input-method composition is the composition’s own', () => {
    expect(escapeCancelsDraft(key({ isComposing: true }))).toBe(false)
    expect(escapeCancelsDraft(key({ keyCode: 229 }))).toBe(false)
  })
})
