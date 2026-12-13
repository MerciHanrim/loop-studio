# Loop Studio — timeline series and header contract

Status: **canonical**, 2026-10-01. Implemented on `feat/timeline-series-contract`;
sections 3.1 and 3.2 landed first (state model + every persistence path + the
hydration split), then the view-level default, the one-row header, the selector,
the panel state and the summary toggle (sections 4 to 8).

Source is cited by **symbol and file**, never by line number: a review round disagreed
with every line number quoted here, which is reason enough not to quote them.

Shell rules (tokens, radii, focus ring) live in `Cozy_Shelter_Design_Tokens_v1.1.0.md`
and are not restated here. Nothing in this file belongs in the shared token spec.

Measurements were taken against `examples/mmo-progression.json` (97 nodes, 55 series) on
the local dev server at 1440x900 and 800x600, in a runtime prototype that changed no
repository file. The measurement record, including the attempts that failed, is kept
with the design-refresh artefacts outside the repository.

## 1. Why this exists

The legend renders inside `.timeline__head`, which sits **inside** the fixed 200px
`.timeline__panel`. With 55 series it wraps to about five rows and takes 193px of that
200px, leaving the plot **5px**. The chart was not empty — it had no room. Capping the
legend to one row returns the plot to **170px**.

Capping the legend alone is not enough: at 8 chips the chart still drew all **55** lines.
Legend length and rendered-series count are independent and each needs its own rule.

## 2. Where the field lives, and which documents this changes

`timelineSeries` is part of **`recommendedRunConfig`**, not a field of its own. Existing
properties that this contract preserves:

- A **pure display preference**: invisible to the content digest, the revision diff,
  undo and `simulationRev` (`src/model/serialize.ts`, `src/model/revision.test.ts`).
- Its declared type is **`string[]`** — sorted, de-duped; a non-array value is ignored on
  load. `setTimelineSeries` (`simStore.ts`) sorts and de-dupes before storing.
- It round-trips through **document, template, Workspace, Share and revision load**, and
  **every graph Export writes the current value back**. The autosave record persists it
  too — the only `recommendedRunConfig` slice that does.

**Which documents this changes.** The bundled examples already ship curated sets —
`mmo-progression` five, coffee-roastery four — so opening one has always produced a short
legend. The 55-chip / 5px case is where the field is **absent**: user-authored graphs.
That is the population this contract is for, and it is the common one.

## 3. The stored field: `auto` / `all` / `string[]`

`auto` is an **internal model name**. The default is represented on disk by the field
being **absent**; `'auto'` is never written.

| On disk | Internal | Meaning |
| --- | --- | --- |
| field absent | `auto` | stable document order, at most `DEFAULT_SERIES_CAP` (8) |
| `'all'` | `all` | every series, **including series added later** |
| `string[]` | `explicit` | exactly the ids the user chose |

Resolution, verified as a pure function over nine cases:

- absent or `'auto'` -> first 8 ids in stable document order
- `'all'` -> every current id; a series added afterwards **is** included
- `string[]` -> the stored ids filtered to those that still exist
- an id that no longer exists is **dropped on read**, silently
- if filtering leaves nothing, fall back to `auto` rather than draw an empty chart
- an empty array is treated the same as "nothing left"

**Order.** Storage order is **sorted** — that is existing behaviour, asserted by the
fixture tests. Display order in the legend is **document order**. These are different and
both must stay; do not "fix" one to match the other.

### 3.1 Required change — `'all'` must become storable

This is the single largest implementation risk. Today `'all'` is the *default* value, the
type admits only `string[]`, and a non-array is ignored on load. Adding a third state is
therefore not a one-line change; it must land across every path at once:

- the `RecommendedRunConfig.timelineSeries` **type** (`string[]` -> `'all' | string[]`)
- **file serialization** and the load-time validator that currently ignores non-arrays
- the **autosave** record
- **Export**
- **Share**
- **Workspace**
- **revision load**

If the type and the load validator are not changed together, `모두 표시` will appear to
work in-session and silently fall back to the 8-series default on the next open, because
the stored `'all'` is discarded as an unknown shape. Every one of these round-trips is an
acceptance item in section 10.

### 3.2 Required change — loading must not write

**This is not true today.** The chain is:

```
applyRecommended()                 mcStore.ts    — runs on EVERY document load
  -> setTimelineSeries()           simStore.ts
    -> setAutosaveTimelineSeries() graphStore.ts
      -> the immediate autosave write
```

So opening a document rewrites the autosave record. An earlier draft of this contract
claimed the opposite and called it verified; what had actually been observed was only
that the steady default state held no `timelineSeries` key, which says nothing about the
load path.

**But "opening a project writes nothing" is not an achievable contract, and an earlier
draft of this section still asked for it.** `loadDoc` goes through `commit('')`, and the
store's `persist()` schedules a full autosave 400ms later (`graphStore.ts`)
regardless of anything to do with the timeline. Demanding zero storage writes on load
would fail forever, for reasons that have nothing to do with this feature.

The contract is therefore narrowed to what this feature actually owns:

> Loading or resolving `timelineSeries` must not cause an **additional immediate**
> autosave, and an **absent field must remain absent**. The document load may still use
> the existing debounced graph autosave path.

What must change to satisfy it — the **hydration path separated from the user-action
setter**:

- a hydration entry point that seeds the visible set **without** calling
  `setAutosaveTimelineSeries()`
- `setTimelineSeries` kept for user actions, where writing is correct

How it is verified — not "zero writes", but these two:

1. **`setAutosaveTimelineSeries()` is not called anywhere on the load path.** Spy on it
   across document / template / Workspace / Share / revision load.
2. **After the existing debounced save has run**, `recommendedRunConfig.timelineSeries`
   is in the intended state: still **absent** for an `auto` document, and exactly the
   stored value otherwise.

Note for the second check: today `saveToStorage` omits the field when the value is the
`'all'` sentinel, which is why an untouched document currently shows no key. Once `'all'`
becomes a storable choice (3.1), "absent" and "`'all'`" stop being the same thing, and
this check is what keeps `auto` from silently acquiring a field.

Until the split exists, this clause is a **requirement, not a property**.

### 3.3 A new, empty document starts automatic (#878)

Every document load sets the choice from the incoming document: its stored value, or `auto`
(field absent) when it has none. A **new, empty document** follows the "has none" rule: it
starts at `auto`, with the field absent in the autosave record and in its Export, whatever
the previous document showed. This covers every way the app makes one, all of which go
through `graphStore.newGraph`: File ▸ New, "Delete work data" in a personal session, and a
temporary session started without carrying the open document.

- `newGraph` resets graphStore's autosave copy to `auto` and calls the sink `simStore`
  registers (`setNewDocumentTimelineSeriesSink`), which sets the shown choice to `auto`.
  Both happen before `newGraph`'s own writes (the project boundary's immediate write when a
  Project was open, then the debounced save), so no write carries the old value.
- The reset adds **no write of its own**, the §3.2 rule: `newGraph`'s existing save
  carries the absent field. Resetting an already-automatic choice changes nothing.
- A path that keeps the open document keeps its choice: a cancelled New, a cancelled
  "Delete work data", a temporary session that carries the document, and "Delete work
  data" in a temporary session with nothing stored in the browser.
- Until #878, New kept the previous document's choice in the app, the autosave record,
  a reload and the Export of the empty document; `'all'` went on lifting the 8-series cap
  in the new document.

Verified by `src/store/newDocumentTimelineSeries.test.ts` and
`e2e/new-document-timeline-series.spec.ts`.

## 4. Drawn series

- `auto`: at most **8** lines (`DEFAULT_SERIES_CAP = 8`)
- `all`: every series
- `explicit`: exactly the selection
- at least **one**, *when at least one eligible series exists* — see 6.2
- a document with **no Pool and no Register** draws **zero** lines; that is correct, not
  a failure state

The cap applies to what is rendered — line, segment and bead — not only to the legend.

**Lines that share a colour.** A flow colour says what a Pool holds, so several Pools can draw in one hue, and the palette repeats past its end. Where two drawn Pool lines share a colour, the first stays solid and each later one takes the next line pattern, in `src/ui/seriesDash.ts`. A line's place is its rank in the document over every Pool of that colour, so hiding one never passes a pattern to a neighbour. Where nothing drawn shares a colour, every line is solid. The legend, the selector and the step reading show a short stretch of the line in place of the square, and a displaced end label's leader carries the pattern. A Register keeps its own `4 3`, which no Pool pattern uses. Forced colours ignore flow colours, so patterns appear there only where the palette itself repeats.

**A colour of their own, too (Hanrim / Lumi, 2026-11-11).** A pattern alone did not tell the desalination example's four water tanks apart at a glance. Where two drawn Pool lines share a colour, the first drawn one keeps it and each later drawn one also takes a chart palette colour (`--series-1` … `-6`): the one farthest, in OKLab, from every colour drawn, and never one a drawn line already has while the palette lasts (`seriesColours`, `src/ui/seriesDash.ts`). The line, its legend chip, the series selector and the step reading show that one colour. The colour is chosen among the lines drawn, so showing or hiding a line can change another's colour; its pattern, chosen by document rank, does not move, so a line is never told by colour alone. **The canvas keeps the flow colour**, so for those lines the chart's colour differs from the node's. Forced colours are unchanged: their palette is by index already.

**The Distribution chart draws a Pool in its Live colour (issue #614 item 2).** The colour rule above lives in one place (`src/ui/poolColours.ts`) and both charts read it: a Pool's flow colour, else the palette by its place among the document's Pools, told apart where drawn Live lines share one. The Distribution chart used to colour a Pool by its place in the Monte Carlo result, which tracks only some Pools, and ignored its flow colour, so one Pool read two colours. A result's Pool that the document no longer has keeps the palette by its place in the result.

**One pattern, one meaning (#532).** Across the Timeline panel each pattern says one thing:

| Pattern | Means |
|---|---|
| solid | a value: a series, a run, what moved, a plan rate |
| `8 3`, `9 3 2 3`, `12 3 2 3 2 3`, `16 3 4 3` | a series that shares a colour, in the chart and its legend only |
| `4 3` | a Register |
| `0 4`, round ends, 2 px | a reference: a run strip's target, what an available table offers |

The short `2 3` left the series patterns because it read like a reference next to the strips. The strips' end words and their gutter are in SEMANTICS-M6.md §M6-9; the chart's own end values stay inside its plot.

## 5. Header: always one row

The rule is **one row**, not "eight chips". A fixed count re-compresses the plot at
narrow widths: at 800px, eight chips wrap to three rows and the plot drops to 118px.

- **Revised 2026-10-20 (Lumi): every drawn series has its chip.** The chips sit on one
  row in their own strip, which scrolls sideways when they do not fit. A drawn line's
  name is never reachable only through the selector or a pinned step reading. (Until
  then the row showed only the chips that fit: at 1280 × 800 the Early MMO file's
  fifth story series, Gear score, was drawn with its name nowhere on screen.)
- A side with chips past the edge is faded and carries "+N", how many lie that way; a
  click or a tap on it scrolls one strip's width that way. While the strip overflows,
  both marks keep their room (an empty one unseen), so the strip's width does not
  change as it scrolls. The marks are for the pointer: Tab reaches every chip, a
  focused chip is brought wholly into view, and a screen reader reads every chip.
- The wheel scrolls the strip sideways; a touch pans it. A tap on a chip still shows or
  hides its series.
- The CSV control and the selector trigger keep their place; the strip takes the room
  they leave.
- The trigger is **always present**, at every width and in every state.

- No chip covers the trigger or the CSV control, and the header never reaches into the
  plot.

**Revised 2026-10-20.** The analysis area has a default height and is resizable (§7), so a
fixed plot height (170px, then "at least 160px") no longer holds. What the rule protects
is that the header never takes the plot's room. The plot is the area's height less the
fixed run row and header. So it is the same height with one series or 55, at 1440px or
800px, in `auto`, `all` and `explicit`, and every pixel the splitter adds goes to the
plot. Tested in `e2e/timeline-series.spec.ts`: each case's plot height is compared with
the same width carrying one series, and the splitter's +64px is compared with the plot's
own +64px.

## 6. The series selector

Replaces the inline `+N` expansion. It is a **selection** control, not a read-only legend
expansion, and must read as one — its items change project state.

Trigger:

- label `계열 {n}/{total}`, short enough never to wrap (measured 19px tall in every state)
- accessible name `차트 계열 선택, {total}개 중 {n}개 표시`
- `aria-haspopup="dialog"`, `aria-expanded`, `aria-controls`

Popover:

- `role="dialog"`, accessible name bound by **`aria-labelledby`** to the visible title
  `차트 계열 선택` — not `aria-label`
- one **checkbox per series** in document order, checked state reflecting the resolved
  selection — not bare chips
- fixed maximum height with its own scroll; it must never change the chart's height
- `Escape` closes and returns focus to the trigger; outside pointerdown closes; a click
  inside does not
- focus moves into the popover on open
- mirrors in RTL and stays inside the viewport at 800px

### 6.1 Actions — the two resets are different things

`기본값으로 재설정` was ambiguous: for a template that ships a curated five, "default"
could mean the template's five or the global automatic eight. They are different, so the
contract names only the one it implements.

| Action | Stores | Result |
| --- | --- | --- |
| `모두 표시` | `'all'` | every series, future ones included |
| checking every box by hand | the explicit array of every **current** id | exactly today's series; a series added later is **not** included |
| **`자동 선택으로 재설정`** | **removes the field** | global automatic selection, first 8 |

**`'all'` is reached only through the named `모두 표시` action** (decided 2026-10-01).
A hand-completed set of checkboxes is an explicit choice of the series that exist
now; it must not widen into "and every series added later", because the user never
said that. The two states differ exactly when a series is added afterwards: `'all'`
draws it, the explicit array does not. The legend chip toggle
(`toggleTimelineSeries`, `simStore.ts`) used to collapse back to `'all'` once every
series was re-selected; it now stores the explicit array for the same reason, and
never produces `'all'`.

So that the future-inclusive meaning is not hidden behind a two-word button, the
popover shows the sentence `현재 및 나중에 추가되는 계열을 모두 표시합니다.` under
`모두 표시` and binds it as that button's accessible description
(`aria-describedby`).

**`자동 선택으로 재설정` is the global automatic selection, not the template's
recommendation.** It is named for what it does.

Restoring a template's recommended set is a **separate, larger feature and is not in this
contract**: the opened recommendation is not preserved anywhere once the user changes the
selection, because `applyRecommended` copies it into the live selection and Export
rewrites `recommendedRunConfig.timelineSeries` from that live value. Offering it would
require retaining the as-opened array as new state. Not started unless asked for.

### 6.2 At least one series — when there is one to have

> When at least one eligible series exists, the selector must keep at least one selected.
> With zero eligible series, draw zero lines and expose a disabled `계열 0/0` trigger.

With eligible series present, unchecking the last remaining one is **refused**: the
checkbox returns to checked, a message is shown, and that series keeps being drawn. An
empty chart is not reachable *through the selector*. The guard lives in the store
(`toggleTimelineSeries` returns `false` and changes nothing), so the legend chip of the
last drawn series is refused the same way — the chip and the checkbox are two views of
one selection and cannot disagree about its floor.

A document with no Pool and no Register has nothing to draw. The minimum-one rule does
not apply to it, and must not be implemented as an invariant that such a document
violates. In that case the trigger reads `계열 0/0`, is **disabled**, and the popover does
not open — there is nothing to choose from.

### 6.3 The inline `+N` chip is replaced, not accompanied

`.timeline__key--more` must be unreachable once the selector ships. In explicit mode
`hiddenCount > 0`, so the old chip would otherwise reappear beside the new trigger — two
controls for overlapping jobs.

### 6.4 Units

When the document has a kind with an amount unit and a Pool of that kind, the popover
holds a **Units** section between the series list and the actions: one select per kind.
It is screen state, not project state: unlike a series choice it is stored nowhere and
ends with the document (`docs/specs/SEMANTICS-M4.md` §M4-8). Any other document has no
section, and the popover is as it was. It sits here rather than in the header because the
header row is full: a button there cut the chips from four to two at 660px.

## 7. Timeline panel state

**Revised 2026-10-20 (the workbench, [`workbench.md`](workbench.md) §WB7).** The
analysis area under the canvas is **open from the start at its least height**. The user
can fold it to the run row (`.pstrip__collapse`), open it again, and resize it with the
splitter above it.

```
on open                    -> expanded, at its least height
the collapse control       -> folded / expanded, the user's choice
the splitter               -> any height from its least, the canvas keeping 160px
```

**Revised 2026-11-08 (#534).** The least height is what the area must show, with the
chart at 140px ([`workbench.md`](workbench.md) §WB7): 216px for a document with no run
notices and no strips. It was 96px, and the default 152px, which left the chart 76px.

- Only the user folds or opens it. A run, a step, pause, reset or a completed
  Monte-Carlo run never folds or opens it. When run notices or strips appear, an area
  under its least height rises to it.
- **The Distribution view has its own minimum, 280px** (Lumi, 2026-10-20). At the then 152px its
  band chart was 0px tall and its Pool select sat past the area's edge.
  - Entering the view raises a lower area to 280px. An area that is already taller stays
    as it is.
  - While the view shows, the splitter does not go below 280px; folding the whole area
    still works.
  - Leaving the view brings back the height from before.
  - Where the window cannot give 280px and still leave the canvas its 160px, the area
    stops there and the view scrolls inside it.
  - The run and the canvas's zoom are untouched.
  - Measured at 1280 × 800, in English and Korean and with a terminations row (runs that
    end): 280px shows the stats, the terminations row, the Pool select, the mean toggle
    and a 98px chart, with nothing scrolling.
- Screen state only: not in the project save format, not persisted. Neither toggling
  nor resizing writes a storage key.
- The collapse control exposes **`aria-expanded`**.

Before 2026-10-20 the panel started collapsed and expanded itself on the first run (a
live step or a completed Monte-Carlo run) unless the user had toggled it. That rule is
withdrawn: the panel no longer starts collapsed, so there is nothing for a run to
expand.

### 7a. The step reading (2026-10-20)

A **reading** of a recorded step, on the live chart (Hanrim's request, Lumi's scope). It
never changes the run: no seek, no `commitEpoch` bump, no store write. Moving the run to a
past step (the "timeline scrubber" of `simulation-playback.md` PB-Q5) is a separate
feature and is not built.

- **Pick.** A click on the plot picks the recorded step nearest to it by x. The chart
  draws a line at that step, and a small panel beside the line lists the step and the
  value there of every series the chart draws (Pools as the chart's own numbers,
  Registers as their formatted value, `—` where R(t) is invalid).
- **Move.** A click elsewhere moves the pick. A second click on the same point keeps it;
  it is not a toggle.
- **Preview** (#525, Hanrim and Lumi, 2026-11-07). A mouse or a pen over the plot
  previews the recorded step nearest to it, as the strips below read the step under the
  pointer: a dashed line at that step and the panel with its values. The pointer leaving
  the plot ends it. With a step picked, the panel shows the hovered step's values and
  returns to the picked ones when the pointer leaves; the picked line stays, and the
  panel stays beside it, since a panel that followed the pointer would move away from
  its close button. With nothing picked, the panel stands beside the hovered line, has no
  close button and takes no pointer events. Either way a dashed **Preview** tag stands
  after the step heading (Lumi's review), so values beside the picked line are never
  read as the picked step's. A preview's step heading is not a live region. The preview is held by its entry like the pick, so a step recorded during Play
  does not move it, and a reset or another document ends it. The arrow keys read the
  picked step and end a preview. Touch has no preview. Not on the distribution.
- **End.** The panel's close button, or `Escape` while the chart has focus. Either way the
  focus is (back) on the chart.
- **Keyboard.** The chart is focusable once a run has steps (`role="group"`, an
  accessible name that says how to read it). `ArrowLeft` / `ArrowRight` move to the
  previous / next recorded step, starting at the latest when nothing is picked;
  `Home` / `End` go to the first / last. The step heading is a polite live region.
- **Kept, and ended.** The pick is held by its entry in `series`, not by its number.
  The run going on appends entries and keeps it. A reset, a restored snapshot, another
  document (each builds a new `series`) or the record dropping its oldest entries
  (`MAX_SERIES` = 400) removes the entry, and the reading ends with it.
- **Where it stands** (Lumi, 2026-10-20). The plot under the default area is short, so
  the panel is not kept inside it. It stands on the plot's bottom beside the line, on
  the side with more room, and opens upward over the canvas as far as its rows need,
  above the status bar and inside the window. It is **at most 320px tall**, heading
  included, and less where the room up to the top of the canvas column is less. On
  screen is not enough; it must not cover the work. Past that the step heading and the
  close button stay put and only the list of values scrolls, to the last value. Four
  series show without a scroll (at 1440 × 900); 30 and 60 scroll inside (at
  1280 × 800, and 30 at a 380px-tall window where the room is under 320px). It never
  changes the analysis area's height, the zoom or the run.
- **Touch.** A tap picks a step and a tap on the close button ends the reading
  (tested on a 1024 × 768 and a 768 × 1024 touch screen).
- **Not on the distribution.** The Monte-Carlo distribution view shows no reading.
- Screen state only: never saved, exported or shared.

Tests: `e2e/timeline-step-reading.spec.ts`, and `e2e/timeline-hover-preview.spec.ts` for
the preview. Each reads each step's place from the drawn
line's own vertices, not from the chart's x mapping.

## 8. Summary panel calculations

- One shared `계산식` toggle beside the summary heading, always visible.
- Shows and hides **all** expressions at once.
- A real `<button>` with `aria-expanded`. Not hover-only, no per-row repeated link.
- Accepted trade-off: this removes per-row independence, which the current build has.
  Revisit if expressions grow much longer.

Note: the per-row buttons in the current build are already real buttons with
`aria-expanded` and are always visible. The hover-only version existed only in a
discarded CSS prototype. This is a consolidation, not a fix.

## 9. Out of scope

- **Graph re-fit.** An automatic re-fit after a panel resize is a no-op for this
  document: the fit binds on width, the zoom is identical before and after, and the app's
  own re-fit reproduces a byte-identical transform. Keep the current rule.
- **`--tool-*` renaming.** Recorded in `token-map.md`, deliberately separated.
- **Restoring a template's recommended set.** See 6.1.

## 10. Acceptance

Verified **in the implementation** (`e2e/timeline-series.spec.ts` unless named
otherwise; the prototype rows this table replaced are in the measurement record):

| Criterion | Result |
| --- | --- |
| `auto`: at most 8 lines, document order | 12 Pools, no field: `Series 8/12`, 8 lines, 8 beads, the first eight checked |
| `all`: every series, future ones included | `Show all` → `'all'`; a Pool added afterwards is drawn (`5/5` → `6/6`) |
| explicit array: exactly the user's choice | `['p1','reg_a']` → 2 chips, `2/4`; checking `P2` → `['p1','p2','reg_a']`, written at once |
| every box checked by hand ⇒ the explicit array, not `'all'` | 4 of 4 checked → the array; a fifth series added afterwards is **not** drawn (`4/5`) |
| `자동 선택으로 재설정` removes the field | `'auto'` in the store, no `timelineSeries` key in the record |
| header one row in every state | 55 series at 1440 and 800, `auto` and `'all'`: every legend child in one band, nothing clipped, chips ≤ 8 |
| plot height held | ≥ 160px at both widths (200px panel minus a one-row head); the popover changes neither head nor plot |
| trigger never wraps or is pushed out | < 26px tall, inside the legend and the viewport at both widths |
| popover: dialog, focus, Escape, outside click | `role="dialog"` named `Chart series` via `aria-labelledby`; focus inside on open; Escape closes and focuses the trigger; a canvas click closes, a title click does not |
| at least one series, when one is eligible | unchecking the last: box springs back, `At least one series stays selected.`, 1 line; the chip of the last series is refused too |
| zero eligible series | Source → Drain only: 0 lines, `Series 0/0`, trigger disabled, no popover |
| `.timeline__key--more` never coexists | 0 in every state |
| panel state (§7) | starts collapsed with `aria-expanded="false"`; the first step expands it; after a user fold, three steps and a reset leave it folded; a completed Monte-Carlo run expands it; no storage key |
| summary `계산식` toggle (§8) | `e2e/model-panels.spec.ts`: one button beside the heading with `aria-expanded`, both rows' expressions together, no per-row button |
| a selector toggle moves no digest / undo / step | unchanged |
| no additional immediate autosave on load; absent stays absent | `src/store/timelineSeriesPersistence.test.ts` (§3.2): 0 writes from hydration per state; after the debounced save the field is absent for `auto` |
| `'all'` survives file / Export / Share / Workspace / revision load | the same unit file, 7 paths × 3 states; Graph JSON, Workspace and Share also end to end |

Falsified, each red before green: the six store tests for the toggle semantics
(6 red on the previous collapse-to-`'all'` code); the resolver with `'all'` capped
(exactly the "every current id" case red); the one-row header with every drawn chip
rendered (the two 800px header tests red — at 1440px all eight `auto` chips genuinely
fit, so that row cannot tell the sabotage from the product); the panel starting
expanded (the two §7 tests red).

Not covered by an automated check: the RTL mirroring of the popover (measured in the
prototype only) and a screen-reader pass — see `verification-needs-an-owner` in the
project notes. Neither is claimed.
