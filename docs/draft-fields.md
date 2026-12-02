# Draft fields — one rule (#631)

A field with a local draft keeps the text being typed apart from the stored value, and decides what reaches the store, and when.
Several fields grew their own drafts, each with its own answer for blur, Enter, Escape, a selection change and a close.
Issue #631 writes down one rule and moves the fields onto it one at a time.
The rule lives in `src/ui/draftField.ts`; `DraftNumberInput` is the first field on it.

## DF1. The rule's options

Every field on the rule states three options.

| Option | Values | Meaning |
|---|---|---|
| `mode` | `live` · `confirm` | `live`: every valid text is committed as it is typed. `confirm`: only Enter or leaving the field commits. |
| `blank` | `clears` · `nothing` · `invalid` | A blank text: committed as no value; an edit in progress that commits nothing and is not marked; or marked as invalid and committed never. |
| `invalidOnConfirm` | `drop` · `keep` | An invalid draft when the edit ends: dropped, so the field shows the stored value again (a number field with no error text); or kept with its mark (a field whose error text says what is wrong). |

What the text stands for (blank, invalid, a value) is read by the field's own parser; for a number it is `readDraft` (`src/ui/draftNumber.ts`) plus the browser's `validity.badInput`, so a half-typed `-` or `1e` is invalid, never a blank. A field may add its own rule on the text before it is read as a number (`acceptsText`): the activator Offset takes `-?digits` only, so `1e2` and `1.0`, numbers to the browser, are invalid there.

## DF2. What a field on the rule does

These are the events of `DraftNumberInput` today, pinned by `e2e/draft-number-rule.spec.ts` and the earlier specs listed in DF5.

1. **Typing.** A live field commits each valid text at once; a blank only when `blank` is `clears`. A confirm field changes its draft only.
2. **Leaving the field.** A confirm field commits a valid draft that differs (`===`) from the stored value. Then the draft is dropped and the stored value shows; with `keep`, an invalid draft stays instead.
3. **Enter.** In a confirm field, the same as leaving it; the focus stays. A live field does nothing on Enter.
4. **Escape.** The field has no rule of its own: the draft stays. What the field sits in may act: Escape closes the folded Run settings and the Monte Carlo dialog, the focus leaves the field on the way, and so the typed Seed or Runs is set (measured, #631).
5. **The selection changes.** The field has no rule of its own; it follows its section, and every section with a draft number field is keyed per node or per connection (Pool fields, Parameter fields, the state-edge Delay, the activator Offset). A Shift+click on the canvas changes the selection and keeps the focus in the field; the keyed section then gives a new field: the draft is gone, the field shows the new node's or connection's value, and the next key reaches nothing. Until #631 step 2 the Parameter fields and the Delay were not keyed, nor the activator until step 3a, and the next key stored the old draft into the newly selected node or connection. A plain click on the canvas leaves the field first, so a confirm field commits to the node it was typed for.
6. **The field goes away.** The draft is dropped and nothing is committed, unless leaving the field came first (a click on a dialog's ✕ does).
7. **An invalid draft.** It is never committed. It is marked (`aria-invalid` and the caller's hint) while typing. In a live field the value stored is the last valid text on the way (`1e` leaves `1`).
8. **The stored value changes from outside the field.** The draft is not reset and still shows. A confirm field that is then confirmed commits the draft over the change; a live field commits on its next keystroke. This is the behaviour today, not a promise. If a path is found where a user's draft silently overwrites a change made elsewhere, it is reproduced before that field moves onto the rule, and decided on its own.

## DF3. Fields on the rule

| Field | `mode` | `blank` | `invalidOnConfirm` |
|---|---|---|---|
| Pool capacity, Parameter Min / Max / Step, state-edge Delay | live | clears | drop |
| Pool starting amount, Parameter value (Inspector and Inputs panel) | live | invalid | drop |
| Activator Offset (its text: `-?digits` only) | live | invalid | drop |
| Seed, Monte Carlo Runs / Steps / Base seed, import Header row / Ignore last rows | confirm | nothing | drop |
| Step length (a whole count from 1 to `STEP_VALUE_MAX`; its Enter leaves the field, so the confirm dialog the change may open takes the Enter) | confirm | nothing | drop |
| Run rule Target level, Band (decimal text, `useDraftField` on a text input) | confirm | nothing | drop |
| Run rule Lowest run, % (decimal text; a blank removes it) | confirm | clears | drop |

## DF4. Fields still to move, and fields left out

To move, one per change, each with the events it changes pinned first and the rest shown unchanged:

1. Done in step 2: the Parameter fields keyed per node and the Delay per connection, after the carry-over in DF2 item 5 was reproduced with a Shift+click.
2. Number fields: activator Offset (done in step 3a: live, the invalid mark added, its section keyed per connection, its `-?digits` text rule kept), step length and the run-rule decimals (done in step 3b: the step length gained the invalid mark and nothing else; the decimals changed no event, their blank, Enter and Escape pinned before the move).
3. Escape cancels a draft, for every field on the rule (Lumi, after step 3b). In the Seed popover and the Monte Carlo dialog, closing on Escape must not let the blur it causes set the typed value (DF2 item 4); shown before and after.
4. Text fields: the accent Hex (`keep`), the unit fields, the data-import table rename (`keep`), the frame name.
5. The Register expression (live, `keep`), once "an invalid draft stays after leaving the field" is pinned.

Left out of #631, by decision:

- **Timetable end** (`TimetableImportDialog`): a value inside a dialog's form. It reaches the store only through the dialog's Add, and the dialog's preview follows it as it is typed; it is not a draft over a stored value.
- **Run-rule draft** (`RunRuleSection` `RuleDraft`): a whole rule, not a text field. It holds an incomplete rule on purpose until the rule is complete.

Follow-up, not fixed in #631: the Units field drops the entries it cannot read without saying so.

## DF5. Tests

- `src/ui/draftField.test.ts` — the rule's options.
- `src/ui/draftNumber.test.ts` — `readDraft`.
- `e2e/draft-number-rule.spec.ts` — DF2 items 4, 5, 6 and 8; item 5 also through a Shift+click on the canvas, for the Parameter value, the Pool starting amount and the Delay.
- `e2e/number-field-blank.spec.ts`, `e2e/parameter-inputs.spec.ts`, `e2e/import-row-fields.spec.ts` — DF2 items 1, 2, 3 and 7.
