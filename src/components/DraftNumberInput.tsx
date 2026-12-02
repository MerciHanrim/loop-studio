import type { InputHTMLAttributes } from 'react'
import { readDraft } from '../ui/draftNumber'
import { type DraftRule, escapeCancelsDraft, type FieldRead, useDraftField } from '../ui/draftField'

/**
 * A number input whose stored value must be a finite number (optionally with a
 * further `valid` rule). The text being typed lives in a local draft and only
 * a VALID parse is committed, so a half-typed `-`, `1e400` or an empty field
 * never reaches the store. A number input reports a lone `-` and an overflow
 * such as `1e400` as `''` (`Number('-')` itself is `NaN`; it is the empty
 * string that `Number` turns into 0), so committing `Number(text)` per
 * keystroke snapped a Parameter's value to 0 as soon as a minus was typed and
 * lost the sign (issue #393 A). The draft is dropped on blur, snapping the
 * field back to whatever is stored. `allowEmpty` commits `null` for a blank
 * field — a real blank only: a half-typed `-` or `1e`, which the input also
 * reports as `''`, is told apart by `validity.badInput` and commits nothing
 * (#615 item 2; before, typing a minus in a Pool's capacity set it to
 * unlimited).
 *
 * `commitOnConfirm` (#422, Lumi 2026-11-01 — Seed, Runs, Steps, Base seed):
 * typing changes the draft only; a valid number is committed when the edit is
 * confirmed, by Enter or by leaving the field. Clearing `500` one character at
 * a time therefore never sets `50` or `5` on the way (for Seed each of those
 * would reset the run), and a blank confirmed, like anything not a valid
 * number, commits nothing: the value and the run stay as they were before the
 * edit, and the field shows that value again.
 *
 * Renders the `<input>` only; the caller wraps it in its own field and shows
 * any hint it wants from `invalid`.
 */
export function DraftNumberInput({
  value,
  allowEmpty,
  valid,
  acceptsText,
  commitOnConfirm,
  onCommit,
  onInvalidChange,
  ...rest
}: {
  value: number | null
  allowEmpty: boolean
  /** a further rule on a finite parse (e.g. `n >= 0`); absent ⇒ any finite number */
  valid?: (n: number) => boolean
  /**
   * a field's own rule on the TEXT, before it is read as a number (#631): a
   * non-blank text it refuses is invalid. The activator Offset takes `-?digits`
   * only, so `1e2` and `1.0`, numbers to the browser, store nothing there.
   * Absent ⇒ any text the browser reads as a number.
   */
  acceptsText?: (text: string) => boolean
  /** commit on Enter or blur only, never while typing; a blank commits nothing */
  commitOnConfirm?: boolean
  onCommit: (n: number | null) => void
  /** told whenever the draft turns invalid / valid again, for a hint beside the field */
  onInvalidChange?: (invalid: boolean) => void
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'type'>) {
  // #631 — the field's rule is the shared draft rule (ui/draftField.ts): live or
  // confirm; a blank clears (`allowEmpty`), is an edit in progress (confirm mode:
  // it commits nothing and is not an error) or is invalid; an invalid draft is
  // dropped when the edit ends, since a number field has no error text of its own.
  const rule: DraftRule = {
    mode: commitOnConfirm ? 'confirm' : 'live',
    blank: commitOnConfirm ? 'nothing' : allowEmpty ? 'clears' : 'invalid',
    invalidOnConfirm: 'drop',
  }
  // #615 item 2 — a number input reports a half-typed number (`-`, `1e`) as the
  // empty value, the same as a blank; `validity.badInput` tells them apart. Such
  // an "empty" is an edit in progress: never committed as a blank, and invalid.
  const read = (text: string, bad: boolean): FieldRead<number> => {
    if (text === '' && bad) return { kind: 'invalid' }
    if (text !== '' && acceptsText && !acceptsText(text)) return { kind: 'invalid' }
    const r = readDraft(text, valid)
    return r.kind === 'value' ? { kind: 'value', value: r.n } : r
  }
  const { text: draft, bad: badInput, invalid: draftInvalid, edit, confirm, cancel, focus, blur } = useDraftField({ value, rule, read, onCommit, onInvalidChange })
  const shown = draft ?? (value == null ? '' : String(value))
  return (
    <input
      dir="ltr"
      {...rest}
      type="number"
      value={shown}
      aria-invalid={draftInvalid || rest['aria-invalid'] || undefined}
      onKeyDown={(e) => {
        rest.onKeyDown?.(e)
        if (commitOnConfirm && e.key === 'Enter' && !e.defaultPrevented) confirm()
        // #631 — Escape cancels the draft. Not prevented: a dialog or an overlay panel
        // around the field still closes on the same Escape, and the blur that causes
        // commits nothing
        if (escapeCancelsDraft(e.nativeEvent)) cancel()
      }}
      onFocus={(e) => {
        rest.onFocus?.(e)
        focus()
      }}
      onChange={(e) => edit(e.target.value, e.target.validity?.badInput === true)}
      onInput={(e) => {
        // #615 — `-` typed into an EMPTY field: the input reports '' before and
        // after, so React's onChange (which fires only when the value changes)
        // never runs, and the field was not marked. The native `input` event
        // still comes, with `validity.badInput` set; so does the Backspace that
        // takes the `-` away again. Handled here only while the field shows ''
        // (whenever it shows anything else, onChange runs for the same event).
        const el = e.currentTarget
        if (shown !== '' || el.value !== '') return
        const bad = el.validity?.badInput === true
        if (bad === badInput) return
        edit('', bad, value === null)
      }}
      onBlur={blur}
    />
  )
}
