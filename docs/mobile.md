# Mobile View/Run mode (non-frozen)

**Status: implemented — shipped in `v0.4.0`** (Slices 1–3, PRs #21 / #22 / #23).
A responsive CSS + small-component layer. No native app, **no mobile editing** —
a phone gets a **view & run** layout: open a diagram (from a file or a Share
link), pan / pinch it, play it, run Monte Carlo, read a node's config.
Structural editing (add / move / connect / delete / property change) stays
desktop-only. No wire/engine semantics; carries no `loop-*/N` id; still revised
freely. §MV9 is the decision record; §MV10 the E2E; §MV11 the slices as landed.

## MV0. Why

Public `#g1=` Share links will be opened on phones. Today the desktop layout is
served as-is: the Inspector is a fixed 300 px column, the toolbar wraps
off-screen, the body scrolls sideways — it is not even a usable *viewer*. This
adds one small-screen layout so "someone sent me a Loop Studio link" works on a
phone.

`v0.4.0` is **held** for this. PR #18 merged the feature set and set the version
to `0.4.0`; a follow-up PR reopens it as `0.4.0-dev` so this layer ships inside
`v0.4.0`. The annotated tag is cut from the final Release PR once this lands.

## MV1. Scope

**In**

- a breakpoint below which the app uses the **view/run** layout;
- Canvas **full width + height**, `fitView` on open, finger **pan + pinch-zoom**;
- a **fixed bottom run bar** — Reset / Step / Play·Pause / Monte Carlo only;
- **Timeline** as a collapsible bottom sheet (collapsed by default);
- **Inspector** as a **read-only** bottom sheet — opens on a node/edge tap,
  every field disabled, Close dismisses;
- a compact top bar — Logo mark + a **`More`** menu (Share / Import / Export /
  Templates / Theme / build stamp);
- **structural editing locked** — see MV3a for the exact allow/deny split;
- portrait **and** landscape; iOS `safe-area` insets **reserved as real space**;
- **no** control ever outside the viewport at any supported width;
- a short in-UI note: *"View & run on mobile — edit on desktop."*

**Out**

- any structural touch editing (drag-to-move, drag-to-connect, tap-to-add,
  double-click-to-edit, context menu, structural keyboard shortcuts);
- editable Inspector fields on mobile — including simulation-input fields
  (see MV3a);
- a separate mobile route / bundle / PWA behaviour change;
- redesigning the desktop layout — byte-for-byte untouched above the breakpoint;
- a full responsive editor (a later, separate effort if ever).

## MV2. Breakpoint & detection

```css
@media (max-width: 720px),
       (max-height: 500px) and (max-width: 950px) and (pointer: coarse) {
  /* view/run layout */
}
```

- **`max-width: 720px`** — every phone in portrait, plus a genuinely narrow
  window. No `pointer` gate on this clause: a narrow desktop window is still a
  reasonable place to *view* a shared diagram, and structural editing there is
  only disabled, never destructive (MV3b).
- **the landscape-short clause** — `max-height: 500px` **and** `max-width: 950px`
  **and** `pointer: coarse` together, so a short-but-wide desktop window (a
  docked devtools panel, a split screen) is **not** mistaken for a phone in
  landscape (~844 × 390, coarse pointer).
- **anything else** — the desktop layout, unchanged.

CSS drives layout. React needs the same signal for the React-Flow props and the
sheet components: a **`useIsMobile()`** hook runs `matchMedia` on the *exact*
same query string (single source of truth — the query lives in one module,
imported by both the `<style>` build and the hook), and updates on the
MediaQueryList `change` event. Not `pointer: coarse` alone.

`<meta name="viewport">` gains `viewport-fit=cover`.

## MV3. Canvas

- `.app__body` at the breakpoint is a single column; the Inspector and Timeline
  become **overlays**, not flex siblings. Canvas fills the space between the top
  bar and the bottom run bar.
- `<ReactFlow>` props, mobile only (from `useIsMobile()`):
  - `nodesDraggable={false}`, `nodesConnectable={false}`, `edgesReconnectable={false}`
  - `elementsSelectable` stays **true** (the read-only Inspector needs selection)
  - `nodesFocusable` / `edgesFocusable` stay true for tap selection; **no**
    `deleteKeyCode` (set to `null`) so a paired keyboard can't delete
  - `zoomOnDoubleClick={false}`, `selectionOnDrag={false}`, no `onConnect`,
    no `onNodeDragStop`
  - `panOnDrag` and `zoomOnPinch` stay default-true (touch pan / pinch)
- `fitView` runs on mount as today. On rotation it runs again — see MV3c.
- React Flow `Controls` — 44 px targets, positioned **above** the reserved
  bottom-bar + safe-area band (MV7) so zoom/fit buttons are never covered.
  (There is no minimap: it was removed in v0.30.0.)

### MV3a. Editing lock — exact boundary

The mobile layout is a **viewer + runner**. Precisely:

**Denied on mobile** (no-op, no `commit()`, no `bump()`):

| action | how it's blocked |
|---|---|
| add a node (palette / drag-drop / paste) | palette not rendered; drop handler ignored on mobile |
| move a node | `nodesDraggable={false}` |
| connect / reconnect an edge | `nodesConnectable={false}`, `edgesReconnectable={false}`, `onConnect` omitted |
| delete a node/edge | `deleteKeyCode={null}`; no delete control in the read-only Inspector |
| keyboard Delete / Backspace | the canvas delete handler (`Canvas.tsx`, §LGR6.6) is not mounted when `noEdit` — mobile or the edit-lock — so neither a node, an edge nor a frame can be removed by key |
| structural keyboard shortcuts (undo/redo, duplicate, select-all, nudge) | same early-return |
| double-click / context-menu editing | `zoomOnDoubleClick={false}`; `onContextMenu` preventDefault on the canvas; no context menu wired |
| change any node/edge property | Inspector renders every field `disabled` / `readOnly` |
| change a flow colour (issue #325) | the Inspector's Colour section is one line of read-only text with no control: a dot and the colour's name and hex, the hex alone off the palette, Default with an empty ring, Mixed with no dot. A colour set on desktop renders on the phone, in the timeline too (`docs/flow-colour-and-compact-nodes.md` FC-5, FC-6) |

**Allowed on mobile** (these are *not* structural graph mutations):

| action | note |
|---|---|
| **node / edge selection** | drives the read-only Inspector only |
| **simulation config + run** | Reset / Step / Play·Pause / speed default; Monte Carlo dialog + run |
| **document replacement** — Import a file, load a Template | replaces the whole `GraphDoc`; **confirm first** (MV3b), then the same atomic `loadDoc()` path desktop uses |
| **Share / Export** | read-only serialisation of the current doc |
| pan / pinch-zoom / `fitView` | viewport only, never touches the doc |

**Simulation-input Inspector tabs** (e.g. a future "state interaction" panel that
feeds simulation inputs rather than graph structure): on mobile these are
**read-only too** in this first cut. Rationale — "view/run" means run with the
diagram's own configured inputs; changing inputs is a desktop task. If a later
revision wants live sim-input editing on mobile, it is added deliberately as its
own decision, gated separately from the structural lock (which stays hard).

### MV3b. Document replacement needs confirmation

Import / Template on mobile replace the entire document. Before doing so, the
same confirm gate the desktop uses applies: if the current session is **not** the
pristine first-boot sample, `window.confirm` ("Replace the current diagram?").
On cancel, nothing changes. On accept, the existing atomic paused-`loadDoc()`
path runs (one `simulationRev` bump). Mobile adds no new replace path — it reuses
the Share-loader / Import machinery already specced in `SEMANTICS-U.md` /
`SEMANTICS-W.md`.

Since issue #834 the question is one dialog shared with the desktop
(`src/components/useReplaceQuestion.tsx`), and opening a file asks on both
surfaces by one rule (`openDocumentText`, `src/ui/importAction.ts`): the file is
read first, so a file that cannot be opened says why with no question and a
proposal opens Review with none; a file that would replace a diagram holding work
(`sessionHasWork`: not the first-run sample, and anything a saved file would
carry, a table or a frame as much as a node, #833) is
asked about. On the phone that is narrower than before only on an empty canvas
after the sample was left, where nothing is replaced. While the autosave is
refused, the question for a file, New (desktop) and a Template adds a note that
the canvas may be the only copy, offers Export Graph JSON, and its confirm says
the action is taken without exporting until an export has been made. The
autosave is judged when the question opens and again when the confirm is
pressed, a refused write being tried once more each time: a refusal that began
while the question was open turns it into the refused question instead of
replacing, and one that ended goes ahead (the work is saved, then replaced).

### MV3c. Entering mobile never mutates state

Crossing the breakpoint — first load under it, a resize, a rotation — is a
**pure presentation change**:

- no `commit()`, no `bump()`, no `simulationRev` change;
- the undo/redo history is untouched;
- the `GraphDoc` in the store is **not** transformed, re-serialised, or
  re-normalised — the mobile layout renders the *same* store, read-only;
- `pristineSample` latch is not touched by the layout switch;
- returning to a desktop width **restores the full editing UI** with node
  positions, selection, undo stack, and run state exactly as they were.
- a **multi-selection** survives the switch too; the selection panel says how
  many are selected and which node the details are of (MV5b), and the
  read-only Inspector sheet shows that anchor node and the count
  (`docs/large-graph-readability.md` §LGR12.3).

### MV3d. Rotation & fitView

On `orientationchange` (or a `matchMedia('(orientation: portrait)')` `change`):

1. close any open exclusive overlay (MV5) first — the PWA update bar, if
   showing, stays;
2. run `fitView` **exactly once**, after the resize settles (one
   `requestAnimationFrame` / `resize`-debounced call).

Pan or pinch-zoom **within the same orientation never re-fits** — a
`lastOrientation` ref gates step 2 so the user's chosen viewport is preserved
until they actually rotate.

### MV3e. The desktop edit-lock reuses MV3a

On **desktop**, `uiStore.canvasLocked` applies the same allow / deny split as
the mobile lock (MV3a): `nodesDraggable` / `nodesConnectable` /
`edgesReconnectable` off, `onConnect` omitted, `deleteKeyCode` null, the drop /
context-menu handlers off, structural keyboard shortcuts (`Shortcuts`) suppressed,
and the desktop Inspector wrapped in `<fieldset disabled>` (read-only, values
visible). `elementsSelectable` stays **true** — selection, the read-only
Inspector, pan / zoom, the Timeline and the simulation all keep
working. It replaces React Flow's built-in "interactive" toggle
(`<Controls showInteractive={false}>`; the desktop lock control is in the
workbench toolbar and menus), because that toggle also kills selection.

`canvasLocked` is a **UI preference**, never the GraphDoc / `loop-revision/*`
digest / undo / `simulationRev`. A document can request it with
`recommendedRunConfig.canvasLocked: true` (advisory, applied on load, written
back by Export, preserved through Graph / Workspace / Share round-trips —
`src/model/serialize.ts`); the user flips the edit lock at any time.
The mobile layout is unaffected — it is always view-only regardless of the field.

## MV4. Bottom run bar

- The existing PlayBar (`.pstrip`) becomes `position: fixed; bottom: 0`,
  full-width at the breakpoint, with **real** `padding-bottom:
  env(safe-area-inset-bottom)` (MV7).
- Keeps **Reset / Step / Play·Pause**, the **Monte Carlo** button, and the
  `step N` counter. The speed slider and seed field are **not rendered** in the
  bar (view/run uses defaults; a power user is on desktop).
- **Playback speed (issue #330 PR 3, v0.24.0) — §MV4 reopened narrowly.** A
  stepped choice in the More sheet, never a slider in the bar: `⋯ → Playback
  speed` opens a sub-sheet with **Slow** (1000 ms a step), **Normal** (600, the
  default), **Fast** (300) and **Very fast** (120), the current one pressed
  (`aria-pressed`); a choice sets the same session-only `speedMs` as the
  desktop slider and closes the sheets. Each speed falls in exactly one tier of
  `docs/simulation-playback.md` §PB6.1. A speed the desktop slider set that is
  none of the four leaves none pressed. There is still **no run seed** in the
  bar; the Monte Carlo dialog keeps its base seed.
- **Fewer moving elements on the phone.** Every phone speed draws its tier with
  the phone display profile (`docs/simulation-playback.md` §PB6.1): at most 12
  token-and-badge pairs a step (the first 12 of the desktop's stable order) and
  no departure ring; past the 12 a move keeps its path highlight and arrival
  cue. Fixed when a step starts, so a rotation mid-step changes nothing in that
  step. Reduced motion and L0 keep their contracts.
- **The run guide is a row of the bar** (#537, issue #614 item 1). The
  desktop strip's two guide lines (`docs/simulation-playback.md` PB5.5): why
  Play paused itself at a core stop, and, in a bundled example, past which step
  the example is checked. The same words (`ui/runGuideText.ts`), a full-width
  row under the controls while a line shows, and the same two always-mounted
  status regions outside the bar, so each line is read once when it appears.
  A touch user cannot hover for a reason, so it is visible; the bar's measured
  height follows the row, and the controls stay on screen.
  `e2e/run-guide.spec.ts` holds it at 390 × 844.
- 44 px minimum touch targets.
- **Its height is measured, not assumed** (issue #303). The bar wraps to a
  second row below about 390 px and, at 390 px, in six languages; the
  run-refusal row adds another. `MobileRunBar` observes its own box and writes
  the height to `--mob-runbar-real` on the root element; `--mob-runbar-h`
  (52 px) is only the minimum and the fallback before the first measurement.
  Everything that keeps clear of the bar reads the measured value: the canvas
  padding (MV7), the sheet scrim, the Timeline sheet, the zoom controls and the
  update notice. Measured before the change, on `main 3ce52f4`: a 101 px bar
  over 52 px of reserved space put 49 px of canvas and the whole attribution
  line under it, in 18 languages at 320 px. `e2e/run-bar-fit.spec.ts` holds the
  contract at 320 to 390 px.

### MV4a. Dynamic viewport height

The mobile layout sizes to **`100dvh`** with **`100vh` as the fallback**
(`height: 100vh; height: 100dvh`) — every full-height rule (`.app`, the canvas
pane, the sheets' max-height, the MC dialog) uses this pair, never a bare
`100vh`. Consequence: as the iOS address bar collapses/expands, and as the
software keyboard opens (it never does for editing here, but a "Save link?"
prompt or an OS autofill can still push the viewport), the **fixed bottom bar
stays inside the visible viewport** — `dvh` tracks the shrinking visual
viewport, and `env(safe-area-inset-bottom)` keeps it clear of the home
indicator. A `visualViewport` `resize`/`scroll` listener is the last-resort
nudge if a browser lags the CSS (translate the bar by
`window.innerHeight - visualViewport.height - visualViewport.offsetTop` when
that is positive).

### MV4b. iOS input focus-zoom

iOS Safari **zooms the page in** when a text / number `<input>` whose computed
`font-size` is **< 16px** receives focus, and does **not** zoom back out when
the field blurs — the app is left stuck at ~130 %. The Monte-Carlo dialog is the
only place a mobile user focuses a field (the run bar has no seed / speed
input), so:

- under the mobile media query, **`.mcdlg__field input` is `font-size: 16px`**
  — at 16px iOS does not trigger the focus-zoom at all;
- **`MonteCarloDialog` blurs `document.activeElement` before it closes** (every
  dismiss path — the ✕, the scrim, `Escape`), which drops focus and dismisses
  the soft keyboard so the page returns to 100 %.

Pinch / accessibility zoom is **never** blocked — the viewport meta stays
`width=device-width, initial-scale=1.0, viewport-fit=cover` with no
`maximum-scale` or `user-scalable=no`.

**Every text field, not one at a time (#340, v0.21.4).** The "only place"
above stopped being true: the More sheet's language search (12 px, inherited
from its menu) zoomed an iPhone in and left it zoomed, as the share password
field had before it (#300, patched alone). Under the mobile media query **every
text-like field — `input` of any type but checkbox, radio, range, file,
colour, button, submit, reset and hidden, `textarea` and `select` — takes
`font-size: max(16px, 1em)`**, so a field added later cannot bring the zoom
back, and one already larger keeps its size. `e2e/mobile.spec.ts` "every text
field the phone shows is ≥ 16px" reads every visible field's computed size on
the canvas, in the More sheet, in the language menu (and types into its search
and closes it), in the share panel and in the Monte-Carlo dialog.

## MV5. Timeline & Inspector sheets

Both are bottom sheets. **Shared sheet contract:**

- exactly **one exclusive overlay** open at a time. The exclusive set is
  **Inspector, Timeline, the `More` menu, the Monte-Carlo dialog, the Share
  result popover, the Templates menu, and the Export menu** — opening any one of
  them closes whichever other exclusive overlay was open. (The PWA update bar is
  **not** in this set — MV8a.)
- the trigger carries `aria-expanded` / `aria-controls`; the sheet has
  `role="dialog"` + `aria-label`;
- a visible **Close** button (44 px), **Escape** closes, and focus **returns to
  the trigger** on close; focus moves into the sheet on open;
- **a sheet is not modal** (issue #307): no `aria-modal` and no Tab trap,
  because the run bar and the PWA update bar are used while a sheet is open
  (MV-D11, MV-D18, MV-D19). They stay reachable by pointer, keyboard and screen
  reader, and Tab follows the page's own order out of the sheet. Only what the
  sheet's scrim covers for the pointer (the canvas, the top bar's `More`
  button, the open-file card, the selection panel of MV5b) is `inert` while it
  is open, so the keyboard and
  a screen reader reach the same controls as a finger. A real dialog opened
  over a sheet is modal like every real dialog: it traps Tab and everything
  else, the sheet, the run bar and the PWA update bar included, is `inert`
  until it closes (MV8a); focus then returns to the sheet row that opened it,
  and the sheet is non-modal again. Only the top dialog or sheet answers
  Escape (`src/ui/overlayStack.ts`);
- **Escape in a sheet opened from `More`** (Templates, Export, Filters, Help,
  Share) goes back one level: it closes that sheet, reopens `More` and puts
  focus on the row that opened it. Close and the scrim still close
  everything;
- `env(safe-area-inset-bottom)` padding; max-height leaves the top bar visible;
  the sheet body scrolls internally (`overflow-y: auto`; `overscroll-behavior:
  contain`);
- `prefers-reduced-motion` → no slide transition.
- a **`.btn` inside a sheet** (the More sheet's Focus / Activity toggles,
  Theme, Language, the sub-sheets' buttons) draws its boundary in the shared
  control tokens it inherits from the base `.btn` — `--line-control` (hover:
  `--line-control-hover`), the global contract of docs/visual-language.md §VL8
  — **≥ 3:1** against the sheet, against a hovered / focused row
  (`--surface-sunken`) and against its own face, light and dark (WCAG 1.4.11).
  There is no sheet-specific border rule: the sheet-scoped rule of 2026-09-19
  (the shared `--line-structure` border then measured 1.78:1 light / 2.54:1
  dark on the sheet, the hovered `--line-strong` 2.88:1 on the sunken row)
  became the base `.btn` rule on 2026-09-20, when the desktop audit found the
  same 1.78 / 1.86 on every panel; the PlayBar's `.pb-btn` (the mobile run bar
  too) and the Timeline's `.timeline__csv` follow the same tokens. Ghost /
  primary buttons keep their own contract; the pressed tell stays the label
  (Off / On) + `aria-pressed`; forced colours own the border (`ButtonBorder`).
  Pinned on the real composited pixels in `mobile.spec.ts` ("sheet .btn
  boundary contrast") + two element baselines, and on the desktop in
  `desktop-btn-boundary.spec.ts`.
- a **row's secondary label** (the right-hand blurb on a More / Templates /
  Export row, and the `▸` that marks a row as opening a sub-sheet) keeps
  **≥ 4.5:1** against whatever is behind it in every state that changes the
  row's background — resting, hovered, keyboard-focused and pressed (WCAG
  1.4.3). Hovering or focusing a row moves it onto `--surface-sunken`, which in
  light used to take the label from 4.61:1 down to **3.92:1** (measured
  2026-09-21 on all fourteen rows of the three sheets, and reachable from the
  keyboard alone because hover and focus share one declaration); an enabled row
  now reads **6.15:1** in those states while resting is unchanged. Dark never
  had the problem — its sunken surface is darker than the panel, so the same
  states rise instead of falling — and under forced colours the UA owns the row
  entirely. **Disabled rows are the 1.4.3 exception** and keep the resting
  colour, whether they are a native `disabled` button or carry
  `aria-disabled="true"`. Hover is not gated behind a fine pointer, so a touch
  device reaches these states too: a row was measured still matching `:hover`
  after a tap. Pinned in `mobile.spec.ts` ("sheet row secondary label
  contrast") across all three sheets, with the resting, native-disabled,
  aria-disabled and dark states asserted as unchanged.
- a **row that cannot be used** is told apart before it is tried, and without
  being dimmed into illegibility. Its primary label steps down one token while
  its secondary label keeps its own, so the row stays readable **and** keeps its
  internal hierarchy — **7.23:1 / 4.61:1** in light and **9.07:1 / 6.46:1** in
  dark, measured 2026-09-21. It does not take the hover or keyboard-focus
  background an enabled row takes, which is itself the cue that it will not
  respond, and its cursor stops advertising a click it would refuse. That
  matters on a touch device too: hover is not gated behind a fine pointer, and
  a tap was measured leaving a row still matching `:hover`, so without the
  suppression a disabled row could be left looking pressed. **`opacity` is
  deliberately not used** — it is not force-adjusted, so under forced colours it
  drags the system's own GrayText from 14.02:1 down to 2.55:1, and it would dim
  nested controls and focus rings with the text. Under forced colours the UA
  owns the row and already paints a disabled one in `GrayText` against
  `CanvasText`; nothing here disturbs that. The rule covers a native `disabled`
  button and `[aria-disabled="true"]` alike — but **only visually**:
  `aria-disabled` alone does not suppress activation or choose a focus policy,
  so a future non-native disabled row must guard activation and define its
  focus behaviour explicitly. Pinned in `mobile.spec.ts`
  ("sheet row disabled distinction"), which also asserts that an enabled row
  keeps its hover background and pointer cursor.

**Timeline** — collapsed by default; a "Timeline" handle expands it to ~45 vh.
Never a layout column.

**Inspector** — hidden until `selectedNodeId || selectedEdgeId`; opens ~55 vh;
**every field rendered read-only / disabled** (MV3a); Close and an empty-canvas
tap both dismiss it and clear selection. **The screen the user opened comes
first** (issue #411, Lumi, 2026-10-30): the sheet claims the exclusive slot
only while the slot is empty **and** the Monte Carlo dialog is closed, so
Timeline, the dialog and the other sheets stay open over a selection — the
sheet never takes the slot back from them, not even in the moment the chrome
closes it to bring the dialog up (`dialogOpen` is checked together with the
overlay). When the other screen closes and the selection still stands, the
sheet comes back. Until v0.31.0 the sheet's effect re-ran on every overlay
change and reclaimed the slot, so Timeline never stayed open over a selection
and the dialog was dismissed before it could be used.

### MV5b. The selection panel, and the Inspector sheet on request (2026-11-15)

Until 2026-11-15 a selection opened the read-only Inspector sheet by itself.
The sheet's scrim then covered the top bar's `More` button, and the sheet the
canvas rail (Zoom in, Zoom out, Reset view): `More` took two taps and the first
one threw the selection away, and the canvas could not be zoomed or fitted with
something selected (measured at 390 × 844: scrim 0–791, sheet 506 px, all four
controls `inert`). The Inspector is now in two stages.

- **A selection brings the selection panel**: one row directly above the run
  bar, with **no scrim**, and **focus does not move**. It is a labelled region
  (`Selection`), not a dialog; its text is a `status`, so a new selection is
  said without being focused.
- **What it says.** The name on the first line (cut with an ellipsis when it
  is long; the whole name is in Details). Under it the kind and, where the
  Inspector reads **one** value out for that kind, that value under the
  Inspector's own label:
  - a **Pool**: its Current amount, the same reading as the Inspector's field;
  - a **Parameter**: its Value, with its unit;
  - the other node kinds: the kind only. No value is made up for them;
  - a **connection**: its two ends as its name (`from → to`), its kind in the
    Inspector's words, and for a resource line its Flow as written;
  - **several nodes**: how many are selected as the name, and under it which
    node the details are of (the sheet shows one, §LGR12.3).
- **Two buttons**, 44 px each: **Details** and **Deselect**.
- **The canvas rail stands 8 px above the panel's top edge** while the panel
  shows. The distance is measured from the panel and the canvas pane each time
  either changes size (`--mob-rail-lift`), because the run bar under the panel
  is one or two rows high depending on the language and the width. Without a
  panel the rail keeps the margin it had.
- **Selecting does not move the canvas, with one exception.** A node low on a
  short screen can be partly under the panel, and stays where it is; the
  canvas can be panned and zoomed with the panel up. The exception is a node
  that was on screen when it was tapped and that the panel then covers
  **completely** (measured 2026-11-15: on a phone held sideways, after Reset
  view, the fitted diagram's bottom row, 11 to 12 of the Early MMO's 97
  nodes): the canvas moves **up only**, by just enough for 8 px of the node's
  symbol to show above the panel. The zoom and the sideways position are
  kept, and so are the selection and the rail. A connection, several nodes,
  and a selection that was already there when the phone layout came up (a
  width change, §MV3c) move nothing.
- **The name may show twice** at a low zoom: on the canvas (where the node is)
  and in the panel (what is selected).
- **`More` opens with one tap and the selection is kept.** Every sheet opened
  over the panel covers it, so the panel is one of the elements a sheet makes
  `inert` (`data-covered-by-sheets`); when the sheet closes the panel is there
  again.
- **Details opens the read-only Inspector sheet** (the shared sheet contract
  above, unchanged). Its Close, a tap on its scrim and Escape close the
  **sheet** and keep the selection; focus returns to Details.
- **Taking the selection off** is Deselect, or a tap on the empty canvas, or
  Reset view (§LGR3.4). The sheet no longer does it.
- Timeline and the Monte Carlo dialog open over a selection as before (#411);
  when they close, the panel is what is there, not the sheet.

## MV6. Compact top bar

`.toolbar` at the breakpoint: one non-wrapping row, real `padding-top:
env(safe-area-inset-top)`.

| slot | content |
|---|---|
| left | Logo mark only — no word-mark, no `PREVIEW`, no build stamp |
| left | a muted **"view & run — edit on desktop"** caption (or an `i` control that shows it) |
| right | **`More`** — Share, Import, Export, Templates, Theme, and the build-stamp line |

The palette chips, undo/redo, and **New** are **not rendered** on mobile.
`ShareButton` / `ExportMenu` / `Templates` / `ThemeToggle` render from inside the
`More` menu, reusing their existing popovers. The `More` menu follows the same
sheet contract as MV5 (`aria-expanded`, Escape, focus return, mutually
exclusive).

### MV6a. Getting your work onto the phone — no account sync

Loop Studio has no accounts and no server storage; desktop autosave lives in
that browser only. So a phone views another device's work by **opening a file**
or **a Share link** — the two things that already move a diagram between
machines:

- **`More` → `Import file`** — a `Graph JSON` *or* a `Workspace JSON` (the same
  `importFile()` desktop uses; a Workspace file also restores the run position,
  the last distribution, and the view). Confirm-before-replace per MV3b.
- **a `#g1=` Share link** — opened straight from the address bar / a message;
  graph only (no run state).

Because the mobile first screen is always the built-in sample until you load
something, a small **"Open a file"** card sits on that first screen while the
session is still `pristineSample`: the line *"No account sync — open a saved
file or a Share link to view it here."*, an **Open a file** button (the same
file picker as `More` → `Import file`), and a note that Graph/Workspace JSON
come from desktop Export. It disappears the moment any document / template /
Share link loads. Since issue #808 the card is part of the page: the last part
of the top stack under the top bar (after the notices and the update bar, MV8a),
not fixed over the canvas, where it covered the start and language notices'
Dismiss.

## MV7. Safe area, touch targets, overflow

- **Safe area is reserved as real space**, not just honoured visually:
  - top bar: `padding-top: env(safe-area-inset-top)`;
  - bottom run bar: `padding-bottom: env(safe-area-inset-bottom)`;
  - the Canvas / React-Flow pane reserves `padding-bottom` equal to the
    **measured bottom-bar height** (`--mob-runbar-real`, which already includes
    `env(safe-area-inset-bottom)`; see MV4), and `padding-top` equal to the
    top-bar height, so nodes and the React Flow `Controls` are never rendered
    under a bar or under the notch;
  - left/right insets applied to the fixed bars in landscape.
- **Touch targets** — every control in the mobile layout is `min 44 × 44 px`.
- **Overflow** — `html, body, #root { overflow-x: clip }` and `.app { max-width:
  100vw }` are the floor, **not** the proof. The real guarantee is the E2E
  bounding-box check in MV10: every core control's rect sits fully inside the
  viewport rect.

## MV8. MC dialog on mobile

- The Monte-Carlo dialog fits **inside** the mobile viewport: `max-width:
  100vw`, `max-height: 100dvh` minus safe-area (`100vh` fallback, MV4a), centred;
  its inner run-list / result area scrolls (`overflow-y: auto`,
  `overscroll-behavior: contain`).
- It joins the exclusive overlay set (MV5) and follows the same
  Escape / focus-return / `aria` contract.
- The run itself is unchanged (worker on a secure origin; main-thread fallback).

## MV8a. PWA update bar on mobile

The `.pwa-update` bar (a new SW version is waiting) is **kept out** of the
exclusive overlay set — a pending update is orthogonal to viewing a diagram and
must not be dismissed just because a sheet opened, nor block a sheet from
opening. Its mobile placement rules:

- **Position — top, in the page (issue #808).** On mobile the bar sits
  **directly below the compact top bar**, in the top stack (App.tsx
  `.top-stack`): the notices first, then this bar, then the "Open a file" card
  (MV6a), each in the page flow, so none covers another's buttons, and the
  canvas is that much shorter while they show (its picture stays where it is).
  Past half the screen the stack scrolls, so every notice can be read and every
  button reached. This keeps the bar away from the crowded bottom edge (run bar
  + rising sheets) entirely. Until #808 it was fixed at the top bar + 6 px, over
  the canvas, and the notices (fixed at the top) and the bar covered each
  other's buttons.
- **Usable while a sheet is open; behind a real dialog (issue #307).** The
  update notice can be used while a sheet is open. While a real modal dialog
  is open (the MC dialog, a confirmation, About, the guided tour, any
  `aria-modal` dialog) it is covered and inactive, and the moment that dialog
  closes it is back in the state it was in. So its two 44 px buttons
  (**Update** / **Dismiss**) sit above every sheet and the run bar but below
  the tour and the dialogs:
  `--z-sheet < --z-runbar < --z-pwa-update < --z-tour < --z-mc-dialog` (in the
  page since #808, it keeps that z-index through `position: relative`, and the
  notices take the same one), and
  while a dialog is open everything outside it, the bar included, is `inert`
  (`src/ui/overlayStack.ts`), so the pointer, Tab and a screen reader cannot
  reach it either. Nothing about the waiting update is dropped: the bar is
  still mounted behind the dialog's scrim. Bottom sheets open to at most
  ~55 vh, so the top-anchored bar and a sheet **do not overlap** in practice;
  the z-order is the guarantee if they ever do.
- **The dialog layer (2026-10-02, issue #296).** The order in the stylesheet is
  `canvas < open-file card < sheet < run bar < PWA update bar < tour < dialogs`
  (the update bar was above the dialogs until issue #307). Two things did not
  follow it and were measured before being fixed:
  - A dialog declared INSIDE a sheet (About, the contextual-tips dialog, the
    export-author dialog) was drawn in the sheet's layer, so its own z-index
    only competed with the sheet's other children. The run bar and the
    "Open a file" card were drawn over it: at 390 px the card's button was the
    top element where the contextual dialog's title and close button are.
    Every dialog's scrim is now rendered into the document body through
    `DialogScrim`, so `--z-mc-dialog` means what it says wherever the dialog
    is declared. A z-index on one dialog could not fix this: the ceiling was
    the ancestor's layer.
  - The "Open a file" card shared `--z-runbar` and so sat ABOVE an open sheet.
    At 320x640 it covered the first row of the More sheet and took the tap.
    It had its own `--z-openhint` then, below every sheet and dialog; since
    issue #808 it is in the page flow with no z-index of its own, which keeps
    it below both.
  - A sheet re-renders when a dialog it contains opens, and the shared focus
    hook re-ran on every render because it depended on the identity of an
    inline `onEscape`. The re-run moved focus out of the dialog and back into
    the sheet behind the scrim. The hook now reads `onEscape` through a ref.
  `e2e/dialog-layer.spec.ts` opens every dialog a phone can reach at 320 px and
  390 px on a profile that still shows the card, and requires the dialog to
  be the top layer, its controls reachable, and focus kept inside it.
  **Not fixed here:** at 320 px the run bar wraps to two rows and lies over a
  sheet's last rows (issue #303). The run bar is above the sheet on purpose;
  its height is what is wrong.
- **Never covers a core control** — it is above a strip of canvas just under the
  top bar; Reset / Step / Play·Pause / Monte Carlo, the `More` trigger, and a
  sheet's **Close** are all elsewhere on screen. It can only occlude canvas,
  which the user can pan. When it shows, the Canvas top padding (MV7) grows by
  the bar's height so no node hides behind it.
- Behaviour (waiting worker, one reload on Update, data-loss note) is unchanged
  from `docs/pwa.md` §P4 — this section is layout only.

## MV9. Decisions to settle

| # | decision | recommendation |
|---|---|---|
| **MV-D0** | hold `v0.4.0` for this **or** ship "mobile unsupported" now | **hold** — reopen `0.4.0-dev`, land this, then tag |
| MV-D1 | breakpoint | `max-width: 720px` **or** `(max-height: 500px) and (max-width: 950px) and (pointer: coarse)`; one shared query string feeds both CSS and `useIsMobile()` |
| MV-D2 | structural editing | **hard-locked** (MV3a table) — no add/move/connect/delete/property-change, no delete key, no dbl-click / context-menu / structural shortcuts |
| MV-D3 | selection & Inspector | selection **allowed**; a selection brings the **selection panel** (one row above the run bar, no scrim, no focus move); the Inspector is a **read-only** bottom sheet that opens from the panel's Details (MV5b; until 2026-11-15 it opened on selection) |
| MV-D4 | simulation-input Inspector tabs | **read-only on mobile** in this cut; any future live sim-input editing is a separate, separately-gated decision |
| MV-D5 | document replacement | Import / Template **allowed**, but **confirm-before-replace** (MV3b), reusing the existing atomic `loadDoc()` path |
| MV-D6 | layout switch | **never** mutates the doc / undo history / latch (MV3c); desktop width fully restores the editing UI |
| MV-D7 | run bar | fixed bottom: Reset / Step / Play·Pause / Monte Carlo + `step N`; **no** speed slider or seed field; the four-step Playback speed lives under `⋯` (§MV4, issue #330 PR 3) |
| MV-D8 | Timeline | collapsible bottom sheet, collapsed by default |
| MV-D9 | secondary actions | a `More` menu (Share / Import / Export / Templates / Theme / stamp); palette + undo/redo + New not rendered |
| MV-D10 | MiniMap | **not rendered** on mobile (and, since v0.30.0, nowhere: the minimap was removed, `docs/workbench.md` §WB2.1) |
| MV-D11 | exclusive overlays | Inspector / Timeline / `More` / MC dialog / **Share result / Templates / Export** are **mutually exclusive** (opening one closes the others); each has `aria-expanded` on its trigger, a 44 px Close, Escape-to-close, focus-return |
| MV-D12 | safe area | **reserved as real padding** on both bars and the canvas pane, not just visually honoured |
| MV-D13 | rotation | close open exclusive overlays, `fitView` **once**; no re-fit on pan/zoom within an orientation |
| MV-D14 | new state | a small UI-only `useUiStore` (`{ overlay: 'none' \| 'inspector' \| 'timeline' \| 'more' \| 'mc' \| 'share' \| 'templates' \| 'export' }`) + `useIsMobile()` |
| MV-D15 | E2E | see MV10 |
| MV-D16 | README | replace *"mobile editing is not currently optimized"* with *"Mobile browsers get a view & run layout — pan/zoom, play, Monte Carlo, inspect; editing is desktop-only."*; Roadmap line becomes `✅ Mobile view/run layout` |
| MV-D16a | opening files | no account / cloud sync (MV6a). `More` → `Import file` accepts Graph **and** Workspace JSON; a `#g1=` Share link is the other path. An **"Open a file"** card with the "No account sync" copy sits on the pristine first screen and clears once a document loads |
| MV-D17 | viewport height | `100dvh` with `100vh` fallback everywhere (MV4a); a `visualViewport` listener nudges the bottom bar if a browser lags; the fixed bottom bar stays on-screen through iOS address-bar / keyboard height changes |
| MV-D18 | PWA update bar | **not** in the exclusive set (MV8a) — a pending update never closes a sheet and a sheet never blocks it |
| MV-D19 | PWA update bar placement | at the **top**, below the top bar: since issue #808 in the page, in the top stack after the notices and before the "Open a file" card (it was fixed at `top: calc(topbar + safe-area)`); z-index above every sheet and the run bar, below the tour and the dialogs (`sheet < runbar < pwa-update < tour < mc-dialog`), so Update/Dismiss stay clickable with a sheet open and are covered and inert while a real dialog is open (issue #307); the canvas is that much shorter while it shows, and it covers nothing (before #808 it could occlude the canvas and the notices) |

## MV10. Required E2E

A dedicated **`mobile` Playwright project** — `devices['iPhone 13']`, run at
**390 × 844 (portrait)** and **844 × 390 (landscape)**. Diagram loaded from a
`#g1=` Share link (same `openPayloadLocally` helper the share specs use).

**Layout / viewport**

- no horizontal document scroll (`document.scrollingElement.scrollWidth <=
  clientWidth`) in both orientations;
- **every core control's bounding box is fully inside the viewport rect** — the
  `More` trigger, all four run-bar buttons, the `step N` counter, the React Flow
  `Controls`, and — when open — the Inspector sheet, the Timeline sheet, the
  `More` menu, the MC dialog, **the Share result URL field, and the PWA update
  bar**;
- Canvas occupies most of the viewport (canvas rect area ≥ ~60 % of viewport
  area) with both bars accounted for;
- with **mocked non-zero safe-area insets** (inject
  `env(safe-area-inset-*)` fallbacks via a test stylesheet / `--sai-*` vars),
  the bottom bar's buttons are still fully visible and hittable, and no node sits
  under a bar.

**Dynamic height & the non-exclusive update bar**

- shrink then grow the viewport height at runtime (`page.setViewportSize` from
  844 → ~620 → 844 in portrait, and a `visualViewport` resize simulation): after
  every step the bottom run bar's rect is still fully inside the visual
  viewport, and its buttons are hittable;
- force the `.pwa-update` bar to show (seed a fake waiting worker as the PWA
  specs already do): its bounding box is fully on-screen, anchored near the
  **top** (below the top bar), and its `bottom` is above the run bar's `top` —
  it overlaps no run-bar button;
- with the update bar **and** a sheet open at once (open the Inspector while the
  bar shows): the sheet's **Close**, the bar's **Update**, and the run bar's
  **Play** are each fully visible and independently clickable — none is occluded
  by another (the bar is above every sheet and the run bar, MV8a);
- the Share result URL field: open `More` → Share, the selectable URL field's
  rect is fully within the viewport and the text is selectable.

**View / interaction**

- the Share-link diagram renders (expected node count visible);
- a pan gesture and a pinch-zoom gesture each change the React Flow viewport
  transform;
- **Step** advances `step N` (`step 0` → `step 1`); **Play** then **Pause**
  runs and halts; **Monte Carlo** opens the dialog, a small run completes, the
  distribution shows, and the dialog scrolls if its content overflows;
- Inspector: tap a node → read-only sheet opens, a field is `disabled`, Close
  returns focus to… (no trigger — empty-canvas tap path) / Escape closes;
- Timeline: handle opens the sheet, Close / Escape closes it;
- opening any second overlay closes the first (mutual exclusion).

**Editing is locked — the doc is byte-stable**

- capture `JSON.stringify(exportDoc())` (or the store's serialised `GraphDoc`)
  **before** any mobile interaction;
- attempt: drag a node ~100 px, `page.keyboard.press('Delete')` and
  `'Backspace'` with a node selected, a drag between two node handles (connect
  attempt);
- after each: node count, edge count, and the serialised `GraphDoc` string are
  **byte-identical** to the capture;
- also byte-identical after pan / zoom / Step / Play / Monte Carlo / select /
  sheet toggles (run state may change; the *document* may not).

**Document replacement still works**

- `More` → `Import file` is a real, visible entry; it accepts a **Graph JSON**
  *and* a **Workspace JSON** (the latter also restores the run position / last
  distribution / view);
- modified session → `window.confirm` before replacing; **Cancel** leaves the
  `GraphDoc`, `simulationRev`, and run state untouched and keeps the sheet open;
  **Accept** replaces via one `loadDoc()` (exactly `simulationRev + 1`), closes
  the sheet, and returns focus to `More`;
- **pristine first boot** → picking a Template (or Import) applies with **no
  confirm**, exactly one `simulationRev` bump;
- the same for a Template load from the `More` menu;
- the **"Open a file"** first-run card (MV6a) is present while `pristineSample`,
  carries the "No account sync" copy, its button opens the file picker, and it
  disappears once a document loads.

**Desktop is untouched**

- the existing desktop `state-ui` / `visual` Playwright snapshots are **byte-for-
  byte unchanged**;
- a test that starts at 390 × 844, then resizes to a desktop width, asserts the
  palette, undo/redo, and **New** are back, a node **is** draggable again, and a
  connect gesture succeeds — i.e. the editing UI fully restores.

## MV11. Implementation slices

1. **Breakpoint + `useIsMobile` + shared query module + overflow floor +
   `100dvh`/`100vh` height + safe-area reservation + Canvas full-bleed +
   `fitView` rotation handling + touch pan/zoom + MiniMap off.** Mostly CSS + a
   hook + a few `<ReactFlow>` props. E2E: no h-scroll, controls in-viewport,
   canvas fills, safe-area mock, dynamic-height shrink/grow keeps the run bar
   on-screen, pan/pinch move the viewport, rotation re-fits once; desktop
   snapshots unchanged.
2. **Compact top bar + `More` menu + fixed bottom run bar + Timeline sheet + the
   exclusive-overlay contract (`useUiStore`, mutual exclusion across Inspector /
   Timeline / `More` / MC / Share / Templates / Export, `aria-expanded`, Escape,
   focus return) + top-anchored PWA update bar placement (MV8a).** Reuse
   existing popovers; drop palette / undo-redo / New / speed / seed on mobile.
   E2E: `More` items present, Share still copies a link + its URL field is
   on-screen; Reset / Step / Play / Monte Carlo work from the bottom bar; MC
   dialog fits + scrolls; Timeline opens/closes; overlays mutually exclusive;
   update bar + a sheet open together leaves Close / Update / Play all
   clickable.
3. **Structural editing lock + read-only Inspector sheet + confirm-on-replace +
   layout-switch purity.** `nodesDraggable={false}` etc.; `Shortcuts`
   early-returns on mobile; Inspector fields `disabled`; Import/Template confirm.
   E2E: the byte-stable-doc battery, drag/Delete/connect no-ops, Import-with-
   confirm replaces, mobile→desktop restores full editing, **desktop snapshots
   unchanged**. Then the README/Roadmap wording (MV-D16) and, in the final
   Release PR, the `v0.4.0` tag.
