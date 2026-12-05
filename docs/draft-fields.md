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
| `markInvalid` | `typing` (default) · `confirmed` | When an invalid draft is marked: as soon as it is typed; or only once the edit is confirmed, until typing starts again, for a field whose long error text must not show while the text is still being typed (Lumi). |

Three choices belong to the field, not the rule: what its draft was typed for (`forKey`: when that changes the draft is dropped while the field keeps the focus, where keying the field would remount it and send the focus to the page), when a confirmed text counts as the stored value (`===` unless the field says otherwise), and whether a stored value changed elsewhere drops the draft (`outsideChangeDrops`, DF2 item 8). That last one is told apart from the field's own commits, not keyed on the stored value: a live field changes the stored value itself at every valid keystroke, and its own commit keeps the draft (Lumi).

What the text stands for (blank, invalid, a value) is read by the field's own parser; for a number it is `readDraft` (`src/ui/draftNumber.ts`) plus the browser's `validity.badInput`, so a half-typed `-` or `1e` is invalid, never a blank. A field may add its own rule on the text before it is read as a number (`acceptsText`): the activator Offset takes `-?digits` only, so `1e2` and `1.0`, numbers to the browser, are invalid there.

## DF2. What a field on the rule does

These are the events of `DraftNumberInput` today, pinned by `e2e/draft-number-rule.spec.ts` and the earlier specs listed in DF5.

1. **Typing.** A live field commits each valid text at once; a blank only when `blank` is `clears`. A confirm field changes its draft only.
2. **Leaving the field.** A confirm field commits a valid draft that differs (`===`) from the stored value. Then the draft is dropped and the stored value shows; with `keep`, an invalid draft stays instead.
3. **Enter.** In a confirm field, the same as leaving it; the focus stays. A live field does nothing on Enter.
4. **Escape.** The draft is cancelled: nothing is committed, the mark goes, the stored value shows and the focus stays. In a live field the values committed while typing stay; only the text not yet stored goes, and undo takes the rest back. The Escape is not prevented, so what the field sits in still acts on it as before: the folded Run settings, the Monte Carlo dialog and an overlay panel (below 900 px) close, and the blur that causes commits nothing. The folded Run settings take the Escape on a capture listener before the field sees it, so they cancel the focused draft first (`cancelFocusedDraft`). Not cancelled: an Escape an earlier handler has used and said so (an armed canvas tool disarms first: one Escape, one step), and one inside an input-method composition. Until the Escape step of #631 the draft stayed, and wherever Escape closed what the field sits in, the typed value was set (the Seed, all three Monte Carlo fields, and in an overlay panel the run rule decimals and the step length).
5. **The selection changes.** The field has no rule of its own; it follows its section, and every section with a draft number field is keyed per node or per connection (Pool fields, Parameter fields, the state-edge Delay, the activator Offset). A Shift+click on the canvas changes the selection and keeps the focus in the field; the keyed section then gives a new field: the draft is gone, the field shows the new node's or connection's value, and the next key reaches nothing. Until #631 step 2 the Parameter fields and the Delay were not keyed, nor the activator until step 3a, and the next key stored the old draft into the newly selected node or connection. A plain click on the canvas leaves the field first, so a confirm field commits to the node it was typed for.
6. **The field goes away.** The draft is dropped and nothing is committed, unless leaving the field came first (a click on a dialog's ✕ does). This holds for a kept invalid draft too: the table rename's refused name and its error go when the Refresh wizard replaces the Manage bindings dialog, and the stored name shows on the way back (Lumi; until the table rename step the dialog kept them); a valid name is saved before, by the blur the press on Refresh causes.
7. **An invalid draft.** It is never committed. It is marked (`aria-invalid` and the caller's hint) while typing. In a live field the value stored is the last valid text on the way (`1e` leaves `1`).
8. **The stored value changes from outside the field.** The draft is not reset and still shows. A confirm field that is then confirmed commits the draft over the change; a live field commits on its next keystroke. This is the behaviour today, not a promise. If a path is found where a user's draft silently overwrites a change made elsewhere, it is reproduced before that field moves onto the rule, and decided on its own. A field on the rule has a draft only once something is typed: while it only has the focus it shows the stored value, so a change made elsewhere then shows and leaving commits nothing. The unit fields were the one path found, and moving them onto the rule removed it (#631, the unit fields step): they copied the stored text on focus and committed that copy on leaving, so a change made elsewhere while the field only had the focus, nothing typed, was written back over. A change made elsewhere after a draft is typed is the case above, unchanged. The Register expression is the exception, as before it moved: a stored expression changed elsewhere replaces its draft (`outsideChangeDrops`); its own commits, at every valid keystroke, an operator button or an `@` pick, keep the draft and the caret.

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
| Base unit (text, nothing invalid, at most 32 characters; its Enter leaves the field) | confirm | clears | drop |
| Units (#782; `markInvalid: confirmed`; invalid: any comma-separated part the §M4-1 read cannot take, and the error names those parts; only an empty text or spaces alone are a blank, and commas with no part (`,`, ` , `) are invalid, typed rather than left blank (Lumi); no length limit, the read's 32 bytes apply per unit name; its Enter leaves the field when the text is stored and keeps the focus on a kept draft) | confirm | clears | keep |
| Accent Hex (`markInvalid: confirmed`; its draft is per selection, `forKey`; a confirm writes even the stored colour, which moves it to the front of Recent) | confirm | nothing | keep |
| Data-import table rename (`markInvalid: confirmed`; invalid: spaces only, as a blank, or over `DI_LABEL_MAX` characters, what the store refuses; its Enter confirms and keeps the focus) | confirm | invalid | keep |
| Frame name (its own code, below; a blank, spaces only too, is no name: the title reads the locale default) | confirm | clears | (nothing invalid) |
| Register expression (invalid: a text that does not parse; its parse warning shows while typing and is what `aria-describedby` names; a blank is never stored, so the Register keeps computing its previous expression while the field reads "The expression is empty."; `outsideChangeDrops`; with the `@` list open, "No matching node" too, the first Escape closes the list only) | live | invalid | keep |

The frame name keeps its own code (`FramePropsPopover.tsx`; Lumi) and already follows the rule. Its edit belongs to the popover, not to the input: every way out commits (Enter, the focus leaving the panel, a press outside) except Escape, which cancels and closes. The popover closes on a task of its own, so the press that dismisses it cannot also pan or zoom the canvas; and closing returns the focus to the frame's title while the panel is still mounted, a focus move that is a blur of the panel, its commit path. `closingRef` marks the panel as spent once a close is under way, so that blur, or any later dismissal, commits nothing: without it an Escape renamed the frame to the abandoned draft, and on a suggested frame promoted it to a saved one (measured 2026-09-25). Moving it onto `useDraftField` would replace those measured guards for no change in behaviour.

## DF4. Fields still to move, and fields left out

To move, one per change, each with the events it changes pinned first and the rest shown unchanged:

1. Done in step 2: the Parameter fields keyed per node and the Delay per connection, after the carry-over in DF2 item 5 was reproduced with a Shift+click.
2. Number fields: activator Offset (done in step 3a: live, the invalid mark added, its section keyed per connection, its `-?digits` text rule kept), step length and the run-rule decimals (done in step 3b: the step length gained the invalid mark and nothing else; the decimals changed no event, their blank, Enter and Escape pinned before the move).
3. Done in the Escape step: Escape cancels a draft in every field on the rule (DF2 item 4), and closing the Seed popover, the Monte Carlo dialog or an overlay panel on Escape no longer sets the typed value; shown before and after.
4. Text fields, one per change (Lumi): the unit fields (done: Escape cancels, and a change made elsewhere while the field only has the focus is no longer written back over, DF2 item 8), the accent Hex (done: `keep` with `markInvalid: confirmed`, no event changed), the data-import table rename (done: Enter confirms and keeps the focus, the error shows with `aria-invalid` after a confirm and goes on typing, and a refused draft goes with the Refresh wizard, DF2 item 6), the frame name (done: its implementation kept, why in DF3; its blank pinned). In a `keep` field the error text shows once the edit is confirmed and goes when typing starts again: never while typing.
5. The Register expression (done: live, `keep`; "an invalid draft stays after leaving the field" pinned first; Escape cancels the unfinished draft, keeping the valid prefix already stored; the warning marks the field with `aria-invalid`; a blank is marked as invalid; a change made elsewhere still replaces the draft).

Left out of #631, by decision:

- **Timetable end** (`TimetableImportDialog`): a value inside a dialog's form. It reaches the store only through the dialog's Add, and the dialog's preview follows it as it is typed; it is not a draft over a stored value.
- **Run-rule draft** (`RunRuleSection` `RuleDraft`): a whole rule, not a text field. It holds an incomplete rule on purpose until the rule is complete.

Follow-up, not fixed in #631, done in #782 (Lumi): the Units field dropped the entries it could not read without saying so, removed every unit when nothing was readable, and its 32-character limit cut a list or a factor. It now keeps such a draft with an error naming the parts (no dialog before saving), only a blank clears, and the list has no length limit.

## DF5. Tests

- `src/ui/draftField.test.ts` — the rule's options, and which Escape cancels a draft.
- `src/ui/draftNumber.test.ts` — `readDraft`.
- `e2e/draft-number-rule.spec.ts` — DF2 items 4, 5, 6 and 8; item 4 in a live field, the Seed (folded and in the run row), the three Monte Carlo fields, the Target level, the step length, the unit fields, and in overlay panels at 860 px; item 8 for the unit fields with the focus only; the accent Hex's error after a confirm, Escape, Recent and overlay Escape (its per-selection drop: `e2e/flow-colour.spec.ts`); item 5 also through a Shift+click on the canvas, for the Parameter value, the Pool starting amount and the Delay.
- `e2e/number-field-blank.spec.ts`, `e2e/parameter-inputs.spec.ts`, `e2e/import-row-fields.spec.ts` — DF2 items 1, 2, 3 and 7.
- `e2e/units-unreadable-entries.spec.ts` — the Units field (#782): some parts unreadable, nothing readable, a blank, Enter, Escape, the field going away (DF2 item 6), and lists over 32 characters typed, pasted and read from a file; `src/model/units.test.ts` for `readUnitListText`.
- `e2e/data-import-refresh.spec.ts` — the table rename: Enter, the error after a confirm and on typing, spaces only and over 200 characters, the Refresh wizard (DF2 item 6), and closing the dialog (#615 item 4).
- `e2e/register-draft-reset.spec.ts` — the Register expression: an invalid draft after leaving the field, its mark, Escape (with the `@` list open, "No matching node" too, and in the overlay Inspector at 860 px), a blank with the previous expression still computing, a change made elsewhere, and the field's own commits (typing in the middle, an operator button, an `@` pick) keeping the draft and the caret; `e2e/model-nodes.spec.ts` and `e2e/register-expr-authoring.spec.ts` for the rest of the field.
- `e2e/frame-props-popover.spec.ts` — the frame name: Escape cancels, a press outside commits, and a blank (Enter, spaces only with a press outside, Escape).
