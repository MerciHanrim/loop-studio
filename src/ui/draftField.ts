import { useState } from 'react'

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
 * The draft state for one field. `bad` is a flag the field's parser reads with the
 * text (a number input's `validity.badInput`); a field with no such flag leaves it
 * false. `noCommit` on an edit: change the draft only (a blank that would set what
 * is already stored).
 */
export function useDraftField<T>({
  value,
  rule,
  read,
  onCommit,
  onInvalidChange,
}: {
  value: T | null
  rule: DraftRule
  read: (text: string, bad: boolean) => FieldRead<T>
  onCommit: (value: T | null) => void
  onInvalidChange?: (invalid: boolean) => void
}) {
  const [draft, setDraft] = useState<{ text: string; bad: boolean } | null>(null)
  const invalid = draft !== null && draftIsInvalid(rule, read(draft.text, draft.bad))
  const edit = (text: string, bad = false, noCommit = false) => {
    setDraft({ text, bad })
    const r = read(text, bad)
    onInvalidChange?.(draftIsInvalid(rule, r))
    const c = noCommit ? null : commitOnEdit(rule, r)
    if (c) onCommit(c.value)
  }
  /** end the edit (Enter in a confirm field, leaving the field) */
  const confirm = () => {
    const end = draft === null ? null : commitOnConfirm(rule, read(draft.text, draft.bad), value)
    if (end?.commit) onCommit(end.commit.value)
    if (end?.keepDraft) return
    setDraft(null)
    onInvalidChange?.(false)
  }
  return { text: draft?.text ?? null, bad: draft?.bad ?? false, invalid, edit, confirm }
}
