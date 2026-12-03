import { useEffect, useRef, useState } from 'react'

/**
 * #631 — the one rule a field with a local draft follows (docs/draft-fields.md).
 * The text being typed lives in a draft; what reaches the store, and when, is
 * decided here, from what the text stands for (`FieldRead`) and the field's
 * three options (`DraftRule`). `DraftNumberInput` is the first field on it.
 */

/** what a field's text stands for, read by the field's own parser (`readDraft` for a number) */
export type FieldRead<T> = { kind: 'blank' } | { kind: 'invalid' } | { kind: 'value'; value: T }

export type DraftRule = {
  /** `live`: every valid text is committed as it is typed. `confirm`: only Enter or leaving the field commits. */
  mode: 'live' | 'confirm'
  /** a blank: `clears` (committed as no value), `nothing` (an edit in progress: commits nothing, not marked), `invalid` (marked, commits nothing) */
  blank: 'clears' | 'nothing' | 'invalid'
  /**
   * an invalid draft when the edit ends (Enter, leaving the field): `drop` shows the
   * stored value again, for a number field with no error text; `keep` leaves the
   * draft and its mark, for a field whose error text says what is wrong
   */
  invalidOnConfirm: 'drop' | 'keep'
  /**
   * when an invalid draft is marked: `typing` (the default) as soon as it is typed;
   * `confirmed` only once the edit is confirmed, until typing starts again — for a
   * field whose long error text must not show while the text is still being typed
   * (the accent Hex, the table rename; Lumi, #631)
   */
  markInvalid?: 'typing' | 'confirmed'
}

export type Commit<T> = { value: T | null } | null

export function draftIsInvalid<T>(rule: DraftRule, read: FieldRead<T>): boolean {
  return read.kind === 'blank' ? rule.blank === 'invalid' : read.kind === 'invalid'
}

/** what one edit of the text commits: only a live field, only a valid text */
export function commitOnEdit<T>(rule: DraftRule, read: FieldRead<T>): Commit<T> {
  if (rule.mode !== 'live' || draftIsInvalid(rule, read)) return null
  if (read.kind === 'blank') return rule.blank === 'clears' ? { value: null } : null
  return read.kind === 'value' ? { value: read.value } : null
}

/**
 * what ending the edit commits, and whether the draft stays: a confirm field
 * commits a valid text that differs from the stored value; a live field has
 * committed already
 */
export function commitOnConfirm<T>(
  rule: DraftRule,
  read: FieldRead<T>,
  stored: T | null,
  same: (a: T, b: T | null) => boolean = (a, b) => a === b,
): { commit: Commit<T>; keepDraft: boolean } {
  if (draftIsInvalid(rule, read)) return { commit: null, keepDraft: rule.invalidOnConfirm === 'keep' }
  if (rule.mode !== 'confirm') return { commit: null, keepDraft: false }
  if (read.kind === 'value') return { commit: same(read.value, stored) ? null : { value: read.value }, keepDraft: false }
  return { commit: read.kind === 'blank' && rule.blank === 'clears' && stored !== null ? { value: null } : null, keepDraft: false }
}

/**
 * Escape in a field cancels its draft (#631, Lumi): not an Escape an earlier handler
 * has used and said so (an armed canvas tool disarms first: one Escape, one step), nor
 * one inside an input-method composition, which is the composition's own.
 */
export function escapeCancelsDraft(e: { key: string; defaultPrevented: boolean; isComposing?: boolean; keyCode?: number }): boolean {
  return e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229
}

// the cancel of the draft field that has the focus (`focus` / `blur` below)
let focusedCancel: (() => void) | null = null

/**
 * Cancels the draft of the field that has the focus. For an Escape that something
 * around the field takes first and stops, so the field never sees it: the folded Run
 * settings close on a capture listener and move the focus out, and the blur that
 * causes must not set the typed Seed.
 */
export function cancelFocusedDraft(): void {
  focusedCancel?.()
}

/**
 * The draft state for one field. `bad` is a flag the field's parser reads with the
 * text (a number input's `validity.badInput`); a field with no such flag leaves it
 * false. `noCommit` on an edit: change the draft only (a blank that would set what
 * is already stored).
 *
 * `cancel` drops the draft and commits nothing, and the `confirm` that a blur runs
 * next commits nothing either: closing a dialog, a popover or an overlay panel on
 * Escape moves the focus out within the same event, and that blur's handler still
 * holds the draft it rendered with. In a live field the values committed while
 * typing stay; only the text not yet stored goes (undo takes the rest back).
 * The field calls `focus` and `blur` from its own events, so `cancelFocusedDraft`
 * reaches it.
 *
 * `forKey`: what the draft was typed for (the accent's selection). When it changes
 * the draft is dropped, unconfirmed and unwritten, while the field keeps the focus;
 * keying the field instead would remount it and move the focus to the page.
 * `same`: when a confirm field's text equals the stored value (`===` by default); a
 * field that always writes on a confirm passes one that is never true.
 *
 * `outsideChangeDrops`: a stored value that changes to anything but this field's own
 * last commit drops the draft (the Register expression: a change made elsewhere
 * replaces its draft). It is not a key on the stored value: a live field changes
 * that value itself at every valid keystroke, and its own commit must keep the
 * draft, so the caret stays where the user is typing.
 */
export function useDraftField<T>({
  value,
  rule,
  read,
  onCommit,
  onInvalidChange,
  forKey = '',
  same,
  outsideChangeDrops = false,
}: {
  value: T | null
  rule: DraftRule
  read: (text: string, bad: boolean) => FieldRead<T>
  onCommit: (value: T | null) => void
  onInvalidChange?: (invalid: boolean) => void
  forKey?: string
  same?: (a: T, b: T | null) => boolean
  outsideChangeDrops?: boolean
}) {
  // `confirmed`: an invalid draft that an Enter or a blur has kept (rule `keep`), so
  // a `confirmed`-marking field shows it now; typing starts a new draft without it
  const [stored, setDraft] = useState<{ text: string; bad: boolean; forKey: string; confirmed: boolean } | null>(null)
  if (stored !== null && stored.forKey !== forKey) setDraft(null)
  // `outsideChangeDrops`: the stored value last seen, and this field's own last
  // commit not yet seen as the stored value; a new stored value that is not that
  // commit came from elsewhere
  const [seen, setSeen] = useState<{ value: T | null; own: { value: T | null } | null }>({ value, own: null })
  if (outsideChangeDrops && !Object.is(seen.value, value)) {
    const mine = seen.own !== null && Object.is(seen.own.value, value)
    setSeen({ value, own: null })
    if (!mine && stored !== null) setDraft(null)
  }
  const draft = stored !== null && stored.forKey === forKey ? stored : null
  const commit = (v: T | null) => {
    if (outsideChangeDrops) setSeen((s) => ({ ...s, own: { value: v } }))
    onCommit(v)
  }
  // set by `cancel`, so the blur that follows within the same event commits nothing
  const cancelled = useRef(false)
  const invalid = draft !== null && draftIsInvalid(rule, read(draft.text, draft.bad)) && (rule.markInvalid !== 'confirmed' || draft.confirmed)
  const edit = (text: string, bad = false, noCommit = false) => {
    cancelled.current = false
    setDraft({ text, bad, forKey, confirmed: false })
    const r = read(text, bad)
    onInvalidChange?.(rule.markInvalid !== 'confirmed' && draftIsInvalid(rule, r))
    const c = noCommit ? null : commitOnEdit(rule, r)
    if (c) commit(c.value)
  }
  /** end the edit (Enter in a confirm field, leaving the field) */
  const confirm = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    const end = draft === null ? null : commitOnConfirm(rule, read(draft.text, draft.bad), value, same)
    if (end?.commit) commit(end.commit.value)
    if (end?.keepDraft) {
      if (draft !== null && !draft.confirmed) setDraft({ ...draft, confirmed: true })
      onInvalidChange?.(true)
      return
    }
    setDraft(null)
    onInvalidChange?.(false)
  }
  /** Escape: the draft goes, nothing is committed, the stored value shows */
  const cancel = () => {
    if (draft === null) return
    cancelled.current = true
    setDraft(null)
    onInvalidChange?.(false)
  }
  // `cancelFocusedDraft` reaches this field while it has the focus, through the latest `cancel`
  const latestCancel = useRef(cancel)
  useEffect(() => {
    latestCancel.current = cancel
  })
  const mine = useRef(() => latestCancel.current())
  useEffect(() => {
    const own = mine.current
    return () => {
      if (focusedCancel === own) focusedCancel = null
    }
  }, [])
  const focus = () => {
    focusedCancel = mine.current
  }
  const blur = () => {
    if (focusedCancel === mine.current) focusedCancel = null
    confirm()
  }
  return { text: draft?.text ?? null, bad: draft?.bad ?? false, invalid, edit, confirm, cancel, focus, blur }
}
