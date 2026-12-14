# Large-Graph Readability (non-frozen design doc)

**Status: IMPLEMENTED — all slices shipped in `v0.8.0`.** rev 3 (design).
rev 1 fixed the direction; rev 2 closed the four structural blockers (global
hit-test rule §LGR4, consistent Focus definition + closed hop decisions §LGR2,
per-item persistence table §LGR3.4, derived-only `evaluated` §LGR5) and held the
auto-frame clustering design for Slice 4b (§LGR6); **rev 3** aligned two
contracts with the **actual source**: `evaluated` is defined **only** by
`StepReport.activated \ fired` (a **node-only** weight — the committed result
has no zero-flow edge or gate-branch data, §LGR5.1), and the **resource-type
filter** is built from the free-form `resourceType` strings **present in the
open graph**, not a fixed palette; the node-kind list is the real eight
`NodeKind` values (§LGR3.2). Ship status: **Slice 1** `1ce599f` · **Slice 2**
`c6109d7` · **Slice 3** `91eb273` · **Slice 4a** `f6c9d8d` · **Slice 4b**
`7b17cfb` · **frame accent colour (§FC)** `6b08035` · **Slice 5 (saved frames,
`loop-revision/5` / [`SEMANTICS-R5.md`](specs/SEMANTICS-R5.md) Frozen)** `3fe7072`,
Production-verified. Slice 5's design detail lives in
[`large-graph-readability-saved-frames.md`](large-graph-readability-saved-frames.md)
(`SF`), the `nConf` contract for a `frames` conflict in `SEMANTICS-R5.md` §R5-6
/ R5-D9. This doc is retained as the **behaviour contract** for the shipped
feature set; it is **non-frozen** (no `loop-*/N` id) — the wire contract for
saved frames is `SEMANTICS-R5.md`.

This is the first design pass of the **Productization track** (README roadmap),
chosen ahead of the small module / template system because the read / select
problem is **already reproducible in the shipped _Early MMO progression_
example** and this pass improves that example's usability immediately, at a
smaller scope and lower serialization risk. Its focus / filter substrate is also
a dependency of the later assembly screen ([`docs/product-direction.md`](product-direction.md)
§PD8-B).

An **engine-neutral readability / UI layer**, with **one** serialized addition
(§LGR6 / Slice 5): everything here is view state that changes nothing the engine
computes and no engine / structure digest — *except* the **saved group frame**
(LGR Slice 5), a Frozen `loop-revision/5` **cosmetic** field (`GraphDoc.frames`)
designed in `docs/large-graph-readability-saved-frames.md` and formalised at the
wire level in `SEMANTICS-R5.md`. A `frames` change flips `dirty` and moves the
`loop-revision/5` **content** digest, but never `engineAffecting` /
`advisoryAffecting`, the engine / structure digest, or the simulation result.
§LGR11 is the decision record, §LGR10 the acceptance / E2E set, §LGR12 the
slices, §LGR13 the scope boundary.

**Build order (settled with Lumi):**
1. this design doc → review → settle;
2. **Slice 1** — global hit-test rule + focus view + de-emphasis (render /
   UI-only);
3. **Slice 2** — transient filters;
4. **Slice 3** — the run distinction (`evaluated` vs `effective`),
   derived-only;
5. **Slice 4a** — transient (session) group frames + the opt-in activity
   overlay — fully specified here;
6. **Slice 4b** — *auto* group frames — clustering algorithm + label
   generation are **their own detailed design pass**, held here (§LGR6.3);
7. **Slice 5** — *saved* group frames, behind a Frozen **`loop-revision/5`**
   cosmetic `frames` contract. Design pass:
   `docs/large-graph-readability-saved-frames.md` (`SF`); **built in Draft PR
   #122** (`SEMANTICS-R5.md` Frozen). The full revision contract is closed —
   three-way `FramesHunk`, per-hunk selective swap/keep/clear, the
   `ReviewOverlay` diff row + hunk row, and frames-aware `dirty` / digest.

Slices 1–4a carry no wire change and no engine change. Slice 4b needs its own
design pass before build. Slice 5 did not start until `SEMANTICS-R5.md` was
Frozen (its design is settled in `…-saved-frames.md`); a **saved** manual frame
is the one deliberate exception to "readability slices touch no document byte"
— it is `loop-revision/5` **cosmetic** content (§SF / §LGR6.4).

---

## LGR0. Why

The *Early MMO progression* example (97 nodes / 144 edges) reproduced the
problem the Productization track exists to fix: on a graph past a handful of
nodes, Bézier edges cross, overlap, and pass behind nodes; "what connects to
what" is untraceable; a click often lands on the wrong element; and a running
step lights up so much of the canvas at once that the motion stops meaning
anything.

This pass does not restructure the model or move any node. It makes a large
model **readable where it is**:

- you can isolate one node and see only what it touches;
- you can mute the classes of connection you are not currently reasoning about;
- a click reliably hits the node under the cursor;
- a run step distinguishes *the engine considered this* from *something
  actually moved here*;
- optional labelled regions give the graph a coarse structure to scan by.

It is deliberately the smaller, lower-risk pass: focus and filters are pure view
state; only a *saved* group frame would touch serialized bytes, and that is
staged behind a Frozen contract (§LGR6). Being able to read a large model is
also a precondition for reviewing the advanced graph that sits *outside* a
template's surfaced inputs and result Summary (§PD5).

---

## LGR1. Scope

**In**

- a **global hit-test rule** — over a node's body the node always outranks any
  edge or badge; edge selection is possible only outside every node body. This
  holds **with Focus off**, and is the fix for the "click lands on the wrong
  element" defect (§LGR4);
- a **focus view** — selection isolates a node and its 1-hop connections
  (§LGR2);
- **de-emphasis + transient filters** — dim everything outside the focus set;
  hide by edge class / resource type / node kind (§LGR3);
- a **run distinction** — `effective` (in `StepReport.fired` / `events` /
  `stateEvents`) vs `evaluated` (a **node** in `activated` but not `fired`), two
  weights read straight off the committed `StepReport`; an edge is `effective`
  or gets no cue (§LGR5);
- a **past-step cue policy** — each step clears the previous; an opt-in activity
  overlay is the only accumulation (§LGR6-cues);
- **group frames** — the transient / auto / saved decision and the wire
  boundary; **transient** frames shipped in Slice 4a, **auto** frames in Slice
  4b, **saved** frames in Slice 5 behind a Frozen `loop-revision/5` cosmetic
  contract (§LGR6.4 / `docs/large-graph-readability-saved-frames.md`);
- a **per-item persistence table** — what each toggle / selection / frame does
  across doc switch, graph reopen, browser refresh, sim Reset, Reset view, and
  `localStorage` clear (§LGR3.4);
- **viewing conditions** — desktop / mobile / keyboard / `forced-colors` /
  `prefers-reduced-motion` (§LGR9);
- **invariants** (§LGR8) and an **acceptance set** anchored on
  `examples/mmo-progression.json` at start / mid / end run phases (§LGR10).

**Out**

- **Any node re-layout.** No readability control moves, resizes, or reorders a
  node (§LGR13). "Auto-layout of a selected region" is the module-system pass
  (§PD8-B).
- **Collapsible composite nodes / sub-graphs.** Folding structure into one node
  touches the wire contract; it is `docs/product-direction.md` §PD4 *long term*,
  not this pass.
- **The small module / template system (B).** Example / Template / Building
  block packaging, surfaced inputs + result Summary, the connection helper, the
  staged build flow, the localization overlay — all §PD8-B.
- **Re-opening the Canvas Visual Refresh (VL) or Simulation Playback (PB).**
  This composes with them; the run distinction is a new *weight* on the
  existing PB cue, not a new choreography.
- **Scenario Compare.**

---

## LGR2. Focus view

### LGR2.1 Trigger

A toolbar toggle **Focus selection** (desktop) / a More-sheet toggle (mobile),
**default off**. It is a **global UI preference** (one `localStorage` key, like
theme and locale — *not* per graph), never serialized (§LGR3.4). When **on**,
selecting one or more nodes puts everything outside the *focus set* into the
de-emphasis tier (§LGR3). Deselecting, pressing `Esc`, or clicking empty canvas
restores the full-strength canvas. Hover never drives focus.

**The hover relation (#444, Lumi 2026-11-01).** Hover does not change the focus
set; it only emphasises one hop for a moment. On a computer, when the mouse
rests on a node for about 80 ms — or at once when keyboard focus lands on the
node itself — that node, the connections drawn to or from it and the nodes at
their other ends are marked (the §LGR2.2 set, never more than one hop); leaving
the node, or focus leaving it, clears the mark at once. The rest of the canvas
is not lowered. Light and dark: an amber ring on the node and a thinner one on
its neighbours, its connections one step heavier with an amber glow under
their own colour (dash and arrowhead kept; names keep their colour). Forced
colours: a double ring on the node, a dashed ring on its neighbours, heavier
lines; the selection and keyboard-focus rings stay as they are. It is off while
Focus is on, during a node drag or a connection gesture, and on touch (a tap
still selects). A selection stays: its blue mark wins on the selected node, and
hovering another node adds the amber relation beside it. A connection the
pointer is on keeps its own hover look. The relation never touches the
selection, the Inspector, the document, Undo or the digest.

### LGR2.2 The focus set — closed for v1

The set is anchored on **one** node — `graphStore.selectedNodeId`, which is the
first node of the current selection (`Canvas.tsx` `onSelectionChange` keeps
`nodes[0]`, since the Inspector is single-selection). A multi-selection does not
widen the set; it is the **dimming** that yields to selection instead, per
§LGR3.1.

Given that anchor, the focus set is **exactly**:

- the selected node(s) themselves;
- every node joined to a selected node by **one drawn edge** (resource or state)
  in either direction;
- the drawn edges that join them.

**Closed decisions (do not treat as tuning):**

- **Depth is a fixed 1 hop** in v1. A hop-count control (1–2) is an **explicit
  later follow-up**, *not* a Slice-1 parameter (`LGR-D2`).
- **Expression `depends-on` links are NOT in the focus set** in v1 — a Register
  reading a Parameter with no drawn edge does not pull that Parameter into the
  set. The traversal is over the **drawn edge graph only**, so Slice 1 stays a
  pure view-state layer with no expression parsing. Parameter / Register nodes
  have no ports, are never a drawn-edge hop, and stay **visible but dimmed**
  when a dependent is focused; the user selects them directly. An
  "include expression dependencies" option is a later follow-up, shared with
  the module system's connection helper (`LGR-D3`).
- The **dependency-hint** dotted edge (§VL6) appears only during revision
  Review, not in normal editing; when present it counts as a drawn edge for
  the traversal.

### LGR2.3 What "outside the focus set" keeps

De-emphasis dims; it never hides the [`docs/visual-language.md`](visual-language.md)
§VL7.1 **required set**. On a still-present, dimmed element these render at
**full strength**:

- selection & keyboard-focus rings;
- `invalid` / `▲!` conflict / `⃠` blocked flags;
- the run-in-progress cue (§LGR5).

You must still be able to see an error on a node you are not focused on. The
selected node(s) and their 1-hop neighbours are **full-strength** (they are *in*
the focus set); only nodes and edges **outside** the set are dimmed — so the
"walk the graph" gesture (§LGR4) acts on a dimmed node **outside** the current
set, never on a full-strength neighbour.

### LGR2.4 Focus is view-only

Focus changes no GraphDoc byte, no digest, no undo entry, no `SimState`
(§LGR8). It **never moves the viewport** — selecting a node does not pan or
zoom. "Fit / frame selection" stays a separate, explicit user action, unchanged
from today.

---

## LGR3. De-emphasis and transient filters

### LGR3.1 De-emphasis tier (focus)

Out-of-focus elements drop to `--deemphasis-opacity` (a token, ≈ 0.25–0.35,
tuned against §LGR9 contrast). Their **badges** (flow chip, condition chip,
expression, type dot) are **hidden** while dimmed — they are the noise focus is
removing; the in-node value / capacity bar stays. §LGR2.3's required set is
exempt and stays full-strength.

**A connection outside the focus set** is drawn at 0.26, its path and its
arrowhead. This holds whatever its activator says: an unsatisfied activator
connection is 0.5 inside the focus set and 0.26 outside it, Focus winning.
Under forced colours a dimmed connection is not faded (opacity 1); the sparse
`1 5` dash is its tell (§LGR9). Issue #329: until v0.21.1 an inline `opacity`
on every connection path beat this rule, so connections were never dimmed; the
activator's 0.5 is now the `.edge-activator-off` class. Issue #330 PR 1
(v0.22.0): the playback cues on a dimmed connection follow its dimming — the
path highlight, the round token and its `+N` badge, the depart / arrive cues,
the L0 pulse and the reduced-motion forms are drawn at the same 0.26
(`filter: opacity()`, so it multiplies with their own animation); under forced
colours they are not faded either, the highlight takes the `1 5` dash, the
token turns hollow and the badge's border is dashed
(`docs/simulation-playback.md` §PB4.6). The run-in-progress cue and every cue
INSIDE a node (the fired wave, the evaluated mark, and since issue #330 PR 2,
v0.23.0, the Pool arrival pulse and the conversion mark, §PB4.7) keep full
strength, as above.

**A selected node is never de-emphasised.** Selection outranks focus: whatever
the focus set says, a node the user has selected renders at full strength, with
its badges. The focus calculation itself is unchanged and still applies to every
node the user did **not** select.

This matters because the focus set is anchored on **one** node (§LGR2.2). With
several nodes selected, the ones outside the anchor's 1-hop set used to render
dimmed *while selected* — body at the de-emphasis opacity with the type dot
hidden, carrying only the 2 px selection outline, which survives the fade by
design but is not on its own a legible "this is selected". Measured on
`mmo-progression` with Focus and the Activity overlay on: of 10 marquee-selected
nodes, 7 were dimmed.

There is deliberately **no cap on how many nodes this exempts**. If the user
selected thirty nodes, those thirty being legible is the point; selecting
everything simply leaves nothing dimmed, which is the honest result rather than
a failure mode. What is *not* changed here: the 1-hop depth, the single anchor,
the treatment of non-selected nodes, and the selection outline itself — no new
selection decoration was added.

**A selected node's own connections keep 2 px on screen (colour review,
2026-11-11, `hsel`).** Every connection that touches a selected node (React
Flow's `selected`, the flag the selection ring is drawn from; several selected
nodes add up) carries `.lgr-selpath` and is drawn at max(its own width, 2 px on
screen) at every zoom, so the selected node's paths can be followed at the
overview, where a 1.5 px line is a quarter of a pixel. Nothing else changes:
other connections keep their width with or without a selection, the class
leaves with the selection, and Focus mode composes with it (the selected node's
connections are in the focus set, so they stay at full strength while the rest
dims). With the hover relation (#444) on the same connections they are one step
heavier, as the relation draws them, but never under the 2 px. The read lines
are not tagged. Under forced colours an unselected **state** line keeps its
pinned 1.5 px (§LGR9). `e2e/selected-path-zone-edges.spec.ts` holds these.

**Forced colours over a light palette: a selected node's state lines keep
2 px on screen too (`sfw`, 2026-11-14).** The §LGR9 pin outranked `hsel`, so in
forced colours a selected node's state lines stayed 1.5 px of world: 0.26 px
on screen at the overview of the 3-zone gacha, where nothing of them could be
followed (the lowest share of such a line that showed: 0.03 at the overview,
0.07 with the zone fitted). Over a **light** system palette
(`forced-colors: active` and `prefers-color-scheme: light`, which under forced
colours is the palette's own lightness) they are now drawn at max(1.5 px, 2 px
on screen), like the node's flows: 0.58 and 1.00 of the same lines show, and
by eye each can be followed from end to end. Their dashes are not changed, a
state line that is itself selected keeps its 2 px, and no other line changes.
Over a **dark** palette nothing changes: the same lines already showed there.
The cost, measured on the same view: the wider dotted line lies over a thin
neighbour along more of its length (the four state lines of *Pickup hit*: 6 to
18 px of overlap each before, 18 to 72 px after, at the overview; nearly the
same at zoom 1), so a neighbour beside a selected node's state line is harder
to follow there while the selection stands.

### LGR3.2 Transient filters

A filter panel (toolbar / More sheet) toggles visibility by:

- **edge class** — `resource` / `state` / dependency-hint;
- **resource type** — **the distinct normalised `resourceType` strings actually
  present in the open graph, plus an *untyped* bucket.** `resourceType` is a
  **free-form string** (`SEMANTICS-M.md` §M4.1), not a fixed palette — the
  shipped examples alone use `Gold`, `Mana`, `currency`, `power`, `supply`, and
  non-Latin values. The filter list is **built from the graph**: collect
  `edge.data.resourceType` / `pool.data.resourceType`, normalise (trim; the
  §VL5 hue/icon mapping is a *display* concern and does not narrow the filter),
  dedupe, sort; `undefined` / `""` → the *untyped* bucket. An empty graph shows
  just *untyped*.
- **node kind** — the eight `NodeKind` values (`src/model/types.ts`):
  `source` · `pool` · `gate` · `converter` · `drain` · `end` · `parameter` ·
  `register`.

Filters **hide** (not dim): a filtered element is removed from the canvas
(`hidden`, not painted, not hit-testable). Hiding an edge leaves its endpoint
nodes visible; hiding a node also hides its incident edges. The **filter
selections** are **ephemeral exploration state** — in memory only, not
serialized, not in the undo stack, and **cleared on every graph (re)load**
(doc switch, reopen, browser refresh) and by **Reset view** (`LGR-D4`, §LGR3.4).
The filter **panel's open/closed** state is a separate global UI preference.

A hidden **node kind** whose last node an edit removes leaves the hidden set
(issue #616 item 2): the panel lists only the kinds the graph has, so it could
not be unticked, and the next node of that kind would be hidden the moment it
was made. Every other hidden kind is kept.

What the Filter hides is not selected or deleted from the canvas (issue #854). A
selected node or connection leaves the selection when a change to the Filter's
settings hides it, and showing it again does not select it again. The
Delete / Backspace key removes only what is drawn, the `]` / `[` walk steps over
hidden connections and the nodes past them, and the Pan tool's tap does not pick
a hidden node or connection where it lies. A hidden node picked by name, in the
Model list, stays selected: the Inspector says the Filter hides it, the key
leaves it, and the Inspector's own Delete button removes it.

What an add creates is shown (issue #892). Adding a node from the tool row, the
Insert menu, the phone's add sheet or a drag onto the canvas, or inserting a
saved structure, takes out of the Filter exactly the selections that would hide
what was actually added: its node kind, the resource type of a new Pool (the
untyped bucket for a Pool with none), and for a new connection its edge type and
resource type. Every other selection is kept. The panel still means "ticked =
hidden", so other elements of an unticked kind are drawn again too. The
selections are compared before and after the add, so an insert that is refused,
fails its checks or is cancelled at the promotion question adds nothing and
leaves the Filter as it was. The change to the Filter is not part of history:
undoing the add removes the element and leaves the Filter as the add left it.
No notice is shown, and the edit lock and every other display rule are
unchanged.

### LGR3.3 Composition

Filter applies first (removes), then focus dims the remainder. Both are off by
default; either works without the other.

### LGR3.4 Persistence — the per-item contract

Two classes of state, and nothing in between (persistent-but-not-in-file is
**not** offered — that is what a *saved* frame, §LGR6.3, is for):

- **UI preferences** — sticky, global, one `localStorage` blob
  (`loop-studio:readability`), never per graph, never serialized;
- **Ephemeral exploration state** — in memory only, tied to the open graph +
  session.

| item | switch doc / open another graph | reopen same graph | browser refresh | sim **Reset** | **Reset view** | `localStorage` cleared |
|---|---|---|---|---|---|---|
| **Focus toggle** (on/off) | kept | kept | kept | unaffected | unaffected | → default **off** |
| **Auto-frames toggle** | kept | kept | kept | unaffected | unaffected | → default **off** |
| **Activity-overlay toggle** | kept | kept | kept | unaffected | unaffected | → default **off** |
| **Filter panel** open/closed | kept | kept | kept | unaffected | unaffected | → default **closed** |
| **Filter selections** (which classes/types hidden) | **cleared** | **cleared** | **cleared** | unaffected | **cleared** | n/a (not stored) |
| **Focus selection** (which nodes) | cleared | cleared | cleared | unaffected | cleared | n/a |
| **Transient frames** — a pure auto (suggested) frame, and, *until Slice 5*, every manual frame | cleared | cleared | **cleared** | unaffected | kept *(only an explicit **Clear frames** removes them)* | n/a |
| **Saved frames** (Slice 5 — a manual / promoted frame's `id` + `label` + `rect` + `color`) | **restored from the doc** | **restored from the doc** | **restored from the doc** | unaffected | kept | n/a (in the file, not `localStorage`) |
| **Activity-overlay tint** (accumulated) | cleared | cleared | cleared | **cleared** | cleared | n/a |

- **Transient frames are session-only** — in memory, gone on a full browser
  refresh (§LGR6.1). "Transient" contrasts with a *saved* frame in the file,
  not with "survives a reload".
- **Reset view** = reset pan/zoom + clear the *exploration lens* (focus
  selection, filter selections). It does **not** touch the sticky preference
  toggles and does **not** delete transient frames. The selection goes
  **whole**: the store's selection together with every node's and connection's
  own `selected` mark, so the ring, the selection count, the Model list row,
  the properties and Focus mode agree afterwards (a selection of several
  included, and under the edit lock). This holds for each way in: View ▸ Reset
  view on the desktop, the More sheet's row and the canvas button on the phone.
- **sim Reset** touches only the activity-overlay accumulation (a function of
  the run); every other readability state is left alone.

---

## LGR4. Hit-test rules

### LGR4.1 The global rule — applies with Focus **off**

The "a click lands on the wrong element" defect happens **before** Focus is ever
switched on: a Bézier edge or a badge drawn over a node's body swallows the
click. Slice 1 fixes it with a **priority independent of Focus and of zoom
level**:

1. **Inside a node's body** (its §VL7.1 L2 footprint), the **node is the top hit
   target.** Any edge segment or badge that visually overlaps that rectangle
   does **not** receive the pointer there — the node does. A node's own hit
   target is never shrunk below the L2 footprint.
2. **Outside every node body**, an **edge** is selectable via its fat
   interaction path (unchanged from today).
3. **Badges** are `pointer-events: none` by default (none are interactive today;
   the resource-type-mismatch hover text is delivered without taking the
   pointer). A badge never blocks the node or edge beneath or beside it, and a
   badge that sits just outside node X's silhouette never extends X's
   interception into a neighbouring node.
4. **Overlapping node bodies** (a dense layout): the topmost in paint order
   wins, as today — this rule does not re-stack nodes, only settles node-vs-edge
   and node-vs-badge.

This is a pure hit-test change: no node moves, no z-order of nodes changes, the
GraphDoc is untouched.

### LGR4.2 With Focus **on** — additions

- A **de-emphasised edge** (outside the focus set) is `pointer-events: none`
  entirely — it is not selectable while dimmed.
- A **filtered-out** element is not in the DOM hit path at all (§LGR3.2).
- A **dimmed node outside the focus set is still clickable.** Selecting it
  recomputes the focus set around it — the "walk the graph" gesture. (A
  full-strength 1-hop neighbour is already *in* the set; clicking it just moves
  the selection there.)
- **Empty-canvas click** clears selection, which clears focus.

### LGR4.3 Keyboard

Tab order is unchanged — reading order (§VL8); Focus is a *visual* isolation,
not a tab-scope change. v1 adds only: a shortcut to toggle Focus, and *select
next / previous connected node* to step the selection along drawn edges. Deeper
keyboard graph-nav is a later follow-up (`LGR-D5`).

The keys (`f`, `]` / `[`) are canvas commands (#422, 2026-11-01): they act only
while the canvas has the keyboard — focus on the canvas itself (a click on the
empty pane gives it; it is not a Tab stop) or inside it, such as a node. With
focus in the left panel, the timeline, the status bar, a field or any other
control, or on no control at all (as right after the app opens), they do
nothing to the canvas; a modal dialog also stops them. `f` is a bare key: any
modifier combo stops it. `]` / `[` go by the typed character (#882, Lumi
2026-12-13): a layout that types them with AltGr (Windows reports Ctrl + Alt,
Linux the AltGraph state) or with Option on macOS (Alt) reaches the walk; Cmd,
or Ctrl without Alt, is a combo and stops it (Cmd+[ is the browser's Back on
macOS), and so does a key while an IME composes. Checked with simulated key
events only; a check on a real AltGr layout is still open.
Delete and Backspace follow the same rule (#866, Lumi 2026-12-12): they
delete the selection (§LGR6.6) only with the focus on the canvas or inside
it: a node, a frame, the canvas after a click on the empty pane, or React
Flow's selection rectangle after a Region box. Before, they deleted it with
the focus on a toolbar or menu button, the status bar, a row of the left
panel's list, the Add button that had just made the node, or no control at
all. There the keys now change neither the document nor the undo history;
the Inspector's Delete button and Ctrl+Z are unchanged. React Flow's own
delete key stays off (`deleteKeyCode={null}`). A Shift+press on the canvas
moves the focus to it: Shift is React Flow's box key, and with it held the
pane prevents a press on a node or a line, so the browser left the focus on
the toolbar and a node Shift+clicked from there could not be deleted with the
key (Lumi's review of the first head). Only the focus moves: what the press
selects, the Inspector and Control+click multi-select are unchanged, and a
focus already inside the canvas stays. So does a text field's: a Shift+click
that changes the node while the Inspector's Hex field holds an unconfirmed
colour keeps the focus in the field and drops the draft (#615 item 3).

---

## LGR5. The run distinction — `evaluated` vs `effective`

Today a resource edge carrying flow shows a travelling bead and an acting node
shows a "fired" glow (§VL6, [`docs/simulation-playback.md`](simulation-playback.md)).
On a large graph a step lights up too much at once. This pass adds a **lighter
weight for a node that the engine *evaluated* but that did not *act***.

### LGR5.1 The v1 contract — exactly what `StepReport` already provides

`StepReport` (`src/engine/types.ts`) carries, and only carries:

- `events: FlowEvent[]` — transfers with `amount > EPSILON`, `{edgeId, from,
  to, amount}`;
- `activated: string[]` — nodes **evaluated as execution targets** this step;
- `fired: string[]` — nodes that **actually moved / produced / consumed**
  `> EPSILON`;
- `stateEvents: StateEvent[]` — state connections that **took effect**.

There is **no** zero-flow edge value and **no** per-gate-branch split in the
committed result. So the v1 mapping is:

| Element | `effective` | `evaluated` | no cue |
|---|---|---|---|
| **node** | id ∈ `fired` | id ∈ `activated` and **∉** `fired` | id ∉ `activated` |
| **resource edge** | id appears in `events` (a `> EPSILON` transfer) | — *(not derivable in v1)* | not in `events` |
| **state edge** | identified by a `stateEvents` entry | — | no `stateEvents` entry |

- **`evaluated` is a node-only weight in v1.** A zero-flow resource edge and an
  unselected gate branch get **no cue** — the data to mark them does not exist
  without adding engine instrumentation, which is out of scope (`LGR-D6`). An
  `evaluated` weight for edges is **deferred to a later engine-observation
  design**, not this pass.
- **Pure read.** Slice 3 reads `StepReport` (already committed) and the
  existing playback stream. It adds **no** engine field, **no** playback-event
  field, and does **not** instrument the execution path (PB1).
- **Display only** — nothing here changes the engine, `R(t)`, state semantics,
  the semantic digest, or Monte-Carlo.
- **`prefers-reduced-motion`:** both become static — `evaluated` a faint static
  tick on the node, `effective` the existing static highlighted end-segment
  (§VL9).
- **`forced-colors`:** `evaluated` vs `effective` are told apart by **glyph /
  line-style**, not opacity or hue alone.

---

## LGR6. Group frames, and the past-step cue policy

### LGR6-cues. Past-step accumulation

**Decision: each step clears the previous step's run cues. No accumulation by
default.** Playback already owns per-step choreography and a within-step fading
trail (§VL6 `--flow-trail`); accumulating across steps would fight it and make
a *paused* frame ambiguous.

The **only** accumulation is an **opt-in activity overlay** (toolbar, **off by
default**): while on, each element carries a low-opacity tint proportional to
how often it was `effective` over a trailing window, decaying. It is a labelled
readability aid, not the run cue; view-only, never serialized (§LGR3.4); the
accumulated tint clears on sim Reset, on seek, and on graph reload; Step
advances it one step. The **window length and decay curve are a Slice-4a
tuning detail** — the contract here is only *what* it shows and *that* it never
persists (`LGR-D7`).

### LGR6.1 Group frames — the three models

| Model | What it is | Persistence | Ships |
|---|---|---|---|
| **transient** | the user draws a rectangle around some nodes and labels it *for the current session* | **in memory only** — gone on a full browser refresh (§LGR3.4); never GraphDoc / digest / Share / revision | **Slice 4a**, fully specified here |
| **auto** | the app infers clusters and draws labelled frames with generated names | **derived, never stored** — recomputed from the layout, like the orthogonal route map (§ER3.9) | **Slice 4b** — algorithm + naming are their own design pass (§LGR6.3) |
| **saved** | the user creates / labels / resizes frames that survive reload, Share, and a Project revision | serialized — needs a wire contract (§LGR6.4) | **Slice 5 — built (PR #122)** behind Frozen `loop-revision/5` |

### LGR6.2 Decision

- **Transient frames ship in Slice 4a** — a session-only labelled rectangle
  with zero format risk. Contract: draw a rect, type a label; it groups no
  behaviour; it is not undoable; it survives sim Reset and Reset view; an
  explicit **Clear frames** removes it; a full reload drops it (§LGR3.4). It
  **never moves or resizes a node** (§LGR6.5). *(Follow-up: a transient frame
  may also carry a session-only **accent colour** from a fixed preset palette —
  see `docs/large-graph-readability-frame-colour.md`; same lifetime as the
  frame, never serialized.)*
- **Auto frames are held for Slice 4b.** "Connected component + coarse spatial
  clustering → the MMO's three zone lanes + stable labels" is a *goal*, not a
  settled algorithm: the clustering method, the tie-breaks, the determinism
  proof, and the label-generation rules need their own detailed design before
  build. This doc fixes only the **boundary** they must honour (§LGR6.3); it
  does **not** claim the algorithm is settled.
- **Saved frames are Slice 5**, gated on a Frozen wire contract (§LGR6.4).
  Demand arrived (a user's named + sized + coloured manual frame vanished on
  reload); the design pass is `docs/large-graph-readability-saved-frames.md`,
  **built in Draft PR #122** (`SEMANTICS-R5.md` Frozen; `id` + `label` + `rect`
  + `color` persist as a graph-level `loop-revision/5` cosmetic `frames` array;
  every create / rename / resize / recolour / delete / `Clear all` is one graph
  undo entry, §SF11).

### LGR6.3 Auto frames — the boundary the Slice-4b design must honour

The Slice-4b design pass is
[`docs/large-graph-readability-auto-frames.md`](large-graph-readability-auto-frames.md)
(`AF` prefix). It compares the clustering heuristics on the Coffee + MMO
fixtures, fixes the recompute-trigger and manual/auto-frame-relationship
policies, and keeps 4b session-only + derived. This section stays the boundary
it must not cross:

- **derived, never stored** — recomputed from (graph, layout); no bytes in the
  GraphDoc, the digest, Share, `SimState`, or `localStorage`;
- **deterministic** — identical frames + labels for identical (graph, layout)
  across reloads, hover, theme toggle, a sim step, and input array order
  reversed (LGR-INV-7);
- **never moves, resizes, or reorders a node** (§LGR6.5);
- **atomic recompute** — a layout change recomputes the whole frame set in one
  pass, like the route map (§ER3.9); a render never mixes stale and fresh
  frames;
- toggled off by default; purely an overlay.

### LGR6.4 The `saved` wire boundary — now designed (`SF`)

Slice 5 is designed in **`docs/large-graph-readability-saved-frames.md`**. The
boundary, updated for what 4a/4b/§FC actually shipped:

- a **graph-level** `frames?: { id, label, rect: {x,y,w,h}, color? }[]` block —
  **no `members`** (4a/4b removed the membership model); `color` is the §FC
  preset accent. **User intent only**, tagged **cosmetic** — projected, diffed,
  dirty-tracked, **never** `engineAffecting` / `advisoryAffecting`; a
  **divergent three-way conflict** on `frames` *is* counted in `nConf`
  (revision conflicts to resolve before a whole Apply — not engine conflicts;
  `SEMANTICS-R5.md` §R5-D9) so the whole Apply is gated and the user's frame
  edits are not silently overwritten;
- behind **`loop-revision/5`** (`SEMANTICS-R5.md`, Draft → Frozen at the top of
  the impl PR), modelled exactly on `route` / `waypoints` (§ER6 /
  `SEMANTICS-R3.md`); **no `schema` bump** — additive, forward-compatible;
- only **manual** frames persist (drawn, or an auto frame the user promoted via
  §AF5 R5). A pure suggested frame stays session-only;
- a **conservative-extension golden** — a graph with no `frames` is byte- and
  digest-identical under the amended projection;
- a **defensive reader** — a malformed frame (non-finite / non-positive `rect`,
  unknown `color`, clashing `id`) is dropped / normalised, the graph is kept;
- **`loop-workspace` unchanged** — a frame adds nothing to `SimState` or the
  restore contract;
- **`SEMANTICS-R5.md` Frozen before any serialization code lands.**

### LGR6.5 What a frame is *not*

A frame is a labelled rectangle. It is **not** semantic nesting: it never
changes what a node connects to, never scopes an expression, never affects the
engine, the semantic (engine) digest, or `SimState`. Resizing, deleting,
renaming or recolouring a frame **never moves or resizes a node** (§LGR13).

**A frame drag carries its contents (2026-09-20 — the frame-membership pass,
supersedes the v1 "moves the frame only" rule).** Dragging a frame's edge
moves the frame **and**, by the same Δ, every node whose measured box is
**fully inside** the frame rect at pointer-down (the creation guard's rule —
a node straddling the border stays), every **manual** frame fully inside it
(and so that frame's nodes), and the manual `waypoints` of an edge whose
**both** endpoints are carried (an edge with one end outside is left to the
router). The relation is **derived at the moment the drag starts and never
stored** — `frames` on the wire stays `{ id, label, rect, color? }`
(`SEMANTICS-R5.md` R5-D3 unchanged). A node inside two overlapping frames
follows whichever frame is dragged; a merely overlapping frame does not move.
**Ctrl (⌘ on a Mac) held at pointer-down** (frozen for the gesture) moves the
frame alone — Alt until issue #344, which gave Alt its one meaning on every
drag: a free move, off the grid (`docs/diagram-layout.md` §DL3.3). A frame
drag lands its top-left on the 16 px grid (§DL3.2).
Moving a **node** never moves a frame. One gesture is **exactly one** undo
entry through an explicit transaction (§SF11.1 "Move" — not the 600 ms
coalescing, so a paused drag is still one entry); `Esc` or a `pointercancel`
mid-drag puts frame, nodes and waypoints back and records nothing, and since
issue #410 (2026-10-30) so does a focus loss (`blur`, the page hidden) or a lost
pointer capture — the strip and the resize handle capture the pointer. A Frame
tool draw in flight ends the same way on a focus loss (#612): the draft goes, no
frame is made, and the tool stays armed for the next draw. A carried
node moves exactly like a hand-dragged one: no engine / `simulationRev` /
timeline effect, the `loop-revision` content digest moves as for any position
change. Under the edit-lock and on mobile a saved frame is **view + select
only** (no tool, move, resize, rename, colour, delete or promote — LGR-D12;
the mobile More sheet keeps only the session-only "Clear suggested frames").
Implemented in `src/components/frames/frameMoveGesture.ts` (pure) +
`FrameLayer.tsx`; pinned by the "frame membership" block of
`e2e/large-graph-readability.spec.ts`.
*(From LGR Slice 5, a **saved** manual frame is document content — it is
`Ctrl+Z`-able and moves the `loop-revision/5` **cosmetic** digest, per §SF11 /
`docs/large-graph-readability-saved-frames.md`. It still touches nothing the
engine computes.)*

### LGR6.6 A frame from the keyboard (2026-09-20)

Until this pass a frame was an anonymous `div`: no role, no accessible name,
not focusable, and its two gestures — move and resize — existed only for a
pointer. A read-only audit measured the gap and four pre-existing defects
around it (F1–F4 below).

**The focus unit is the container.** `role="group"` + a localized
`aria-roledescription` (*group frame* / *suggested group frame*), the accessible
name `"<label>, N nodes"` where `N` is **derived** by the same containment rule
a drag uses (never stored — R5-D3 holds), and **one tab stop per frame**. The
label chip, ✕ and the resize handle are **post-selection** tab stops, so the
keyboard rename path survives without a second stop on every frame: select the
frame, Tab to the label, Enter — which since LGR-D16 / §FC10 opens the frame's
**properties popover** (name + accent) with focus in its name field, rather than
an inline text box. The accent swatches are no longer inner tab stops of the
frame at all: they live in that popover, which is portaled to `document.body`. The four edge hit-strips stay
unfocusable and `aria-hidden` — they are pointer affordances for something the
container already exposes. `aria-describedby` points at one of three shared
descriptions (idle / selected / read-only).

**Keys.** `Enter` / `Space` select. `Escape` cancels a running gesture, and
deselects when none is running. `Arrow` moves by **one grid step (16 px)**,
`Shift+Arrow` by **four (64 px)**, landing on the grid — the same steps a node
takes since issue #344 (`docs/diagram-layout.md` §DL3.4; 5 / 20 px before),
so one canvas never teaches two rules. A keyboard move **carries exactly what a
pointer drag carries** (§LGR6.5). There is deliberately **no keyboard
frame-only escape hatch**: `Alt+Arrow` is the browser's Back / Forward, and the
frame-only move (Ctrl / ⌘ + drag) stays a pointer contract. On the selected frame's **resize handle** (the existing
bottom-right corner, now a real button), `Left`/`Right` change the width and
`Up`/`Down` the height by the same steps, with the same anchor, minimum and
"a resize never moves the contents" rules the pointer path has. No mode key.
An arrow with **Alt, Ctrl or ⌘** held is neither a move nor a resize, on the
frame and on its handle, as on a node (#885, 2026-12-13): nothing changes,
nothing is recorded, and the key keeps its default. The check comes before a
gesture opens, so such a press during a held arrow neither opens nor ends
anything; the held gesture still ends when its arrow comes up. Until #885 the
frame and the handle read only Shift, so every combination moved or resized
and prevented the default. The node, the bend point (`docs/edge-routing.md`
§ER16.2) and the frame share one check, `arrowMoveBlockedByModifier`
(`src/ui/keyboardTarget.ts`).

**One gesture, one entry.** Both keyboard gestures run through the *same*
transaction as the pointer (§SF11.1 "Move"), not the 600 ms coalescing: the
snapshot and the origin are captured on the **first** keydown, every repeat
applies **origin + accumulated absolute Δ** through silent writes, and exactly
**one** entry is pushed when the **last** arrow comes up *and* the rect really
changed. An out-and-back inside one gesture pushes nothing; `Escape` restores
the origin and pushes nothing; a focus loss or a visibility change commits what
is there, so a lost `keyup` can never leave a transaction open. A suggested
frame **promotes only on that real final change**, inside the same entry
(§AF5 R5/R6) — never on the first keydown, never after `Escape` or an
out-and-back.

**Seeing it.** The selection tell and the focus ring are different channels on
purpose, and an element paints only **one** `outline`. Selection keeps the
outline it has always had (dashed, `outline-offset: 3px`, so it occupies 3…5 px
outside the box) and the FOCUS ring is an independent pseudo-element layer that
hugs the box (`inset: -2px` + a 2 px solid border, 0…2 px outside). They never
share a band, so selection alone, focus alone and both at once are three
distinct pictures; the pseudo-element is `pointer-events: none`, so it is paint
only — no layout, no hit area. Under forced colours both take `Highlight`, the
pseudo ring included. Keeping selection on `outline` is also what makes this
pass cost **zero** baseline changes.

**Read-only.** Role, name, focus and selection are present on a locked canvas
and on mobile — reading the structure is the minimum, not an edit — and only
the editing paths are gated (no move, resize, rename, colour, delete or
promote). A mobile *suggested* frame keeps its §AF-INV-7 display-only status.

**Saying it.** One polite `sr-only` region announces the **settled** position or
size once, about 300 ms after the burst stops, so a key repeat is not read out
30 times. Frame text is EN / KO / JA.

**Delete.** `Backspace` **and** `Delete` now act on the canvas, with one owner:
selected nodes / edges first (through React Flow's own `deleteElements`, so the
connected-edge cascade is unchanged), otherwise the selected frame — a saved
frame is an undoable delete, a suggested one is dismissed (session-only), the
same split the ✕ button already makes. The keys are ignored inside a text
field, while **any** modal dialog is open, and on a locked or mobile canvas.
A frame selected by a plain press (its strip, its resize handle, its name, or
Enter / Space on it) is the selection alone: the nodes and connections selected
before it are let go, as a click on the empty canvas lets them go, so the keys
then delete the frame (#612; before, the earlier node was deleted). Only a press
on the frame's **strip** with Shift, Ctrl or ⌘ held keeps the earlier selection
(Ctrl / ⌘ + drag is the frame-only move), and the keys still take it first; the
resize handle, Enter / Space and the name select the frame alone whatever is held.

**Four pre-existing defects this pass found (audit 2026-09-20).**

| # | Defect | Status |
|---|---|---|
| F1 | React Flow 12's `deleteKeyCode` defaults to `Backspace` **alone**, so `Delete` did nothing although our own screen-reader text promised it | fixed here — one owner, both keys |
| F2 | an arrow-key **node** move creates **no undo entry** (React Flow reports it with `dragging: false`, which `graphStore.onNodesChange` does not commit) | fixed in the next pass — §LGR6.7 |
| F3 | React Flow's delete handler listens on `document` and only skips text inputs, so a dialog's Cancel button was enough to delete the node behind it | fixed here — `src/ui/keyboardTarget.ts` |
| F4 | React Flow announces every node move in its own live region, in English, in every locale | fixed here — `node.a11yDescription.ariaLiveMessage` is localized |

Implemented in `FrameLayer.tsx` (+ `src/ui/keyboardTarget.ts`, `Canvas.tsx`);
pinned by `e2e/frame-a11y.spec.ts` and `src/ui/keyboardTarget.test.ts`.

### LGR6.7 A node move from the keyboard is one undo entry (F2, 2026-09-21)

React Flow moves a selected node with the arrow keys (5 px, Shift 20) and
reports it as a `position` change with **`dragging: false`**;
`graphStore.onNodesChange` commits history only for `dragging: true`, so the
move made **no entry at all**. The audit showed that is worse than it sounds:
with a label edit in `past`, four arrow presses and one `Ctrl+Z`, the **label
edit** is what gets undone — the position only *looks* restored because that
older snapshot happens to hold it — and the move is autosaved meanwhile, so it
survives a reload that it can never be undone from.

**Why not just commit on `dragging: false`.** Four callers of React Flow's
`updateNodePositions` emit it: the keyboard move, the end of a pointer drag,
and its aborted-drag restore (multitouch, or the node deleted mid-drag). A
pointer drag already commits on its **first `dragging: true`**, so committing on
`dragging: false` as well would give every drag a second entry. The resizer's
and `expandParent`'s position changes carry no `dragging` field at all, and
programmatic paths (import, fit, template load) never reach `onNodesChange` —
measured, not assumed.

**What happens instead.** A capture-phase `keydown` on the document runs
**before** React Flow applies the move (measured: the store still holds the old
position at that point), so the canvas brackets React Flow's own movement with
the §SF11.1 transaction:

- it opens only for an arrow aimed at a node React Flow will really move — the
  event target inside a `.react-flow__node`, that node **selected and
  draggable**, no text field, no modal (`src/ui/keyboardTarget.ts`), not locked
  or mobile. A frame, its resize handle, the ✕, any other button and anything
  outside the canvas therefore never open one, even with a node still selected;
- React Flow keeps doing the movement **and** its live announcement, so the
  5 px / 20 px steps and the EN/KO/JA message are untouched. Only Shift
  changes the step. An arrow with **Alt, Ctrl or ⌘** held is not a move (#612,
  2026-11-25): the node stays, nothing is recorded, and the key keeps its default
  (Alt+Left is the browser's Back). React Flow's node handler has no modifier
  gate, so the canvas's listener stops such an arrow before it, without
  preventing its default (until then every combination moved and opened a
  transaction);
- one entry is pushed when the **last** arrow comes up and the positions really
  changed. A key repeat is one entry, tapping twice is two, an out-and-back
  inside one gesture is none;
- **Escape** restores the origin, pushes nothing, keeps the selection and
  announces the settled original coordinates once — a restore goes through
  `applyGesturePositions`, which is *not* React Flow's move path, so its live
  message does not fire on its own (measured). The next Escape passes through
  to React Flow's own deselect;
- a focus loss, a tab switch or a **pointer press** settles what is there, so a
  `keyup` that never arrives cannot leave a transaction open, and a drag can
  never mix with a held arrow;
- `Ctrl+Z` / `Ctrl+Y` with the arrow still held do nothing, and the Undo / Redo
  controls are off until the gesture ends (issue #862, 2026-12-11; the rule for
  every gesture transaction is in §SF11.1 of
  `large-graph-readability-saved-frames.md`);
- multi-selection moves every selected, draggable node by the same Δ in **one**
  entry; the snapshot is the whole graph, and the restore map holds the
  pre-gesture position of each of those nodes.

Unchanged: the pointer path (still one entry, still on `dragging: true`),
`simulationRev`, manual waypoints, frame rects, and the route map — which
rebuilds during the move exactly as it does for a drag, while the history push
itself adds no further rebuild.

The gesture **lifetime** — held keys, end on the last `keyup`, safe end on
blur / visibility / pointer press, late events ignored, and which of those
reasons ended it — is the shared `src/ui/keyGestureLifetime.ts`, used by both
the frame gestures (§LGR6.6) and this one. Only the lifetime is shared:
capture, apply and restore stay with each owner. Pinned by
`e2e/node-keyboard-move.spec.ts` and `src/ui/keyGestureLifetime.test.ts`.

---

## LGR7. Terms

| Term | Meaning |
|---|---|
| **focus set** | the selected node(s) + their **1-hop drawn-edge** neighbours + the joining edges (§LGR2.2); everything in it is full-strength |
| **de-emphasis tier** | elements **outside** the focus set, at `--deemphasis-opacity`, badges hidden, §VL7.1 required set exempt (§LGR3.1) |
| **global hit-test rule** | node-over-edge / node-over-badge priority that holds with Focus off (§LGR4.1) |
| **filter** | an **ephemeral** (in-memory, cleared on reload / Reset view) hide by edge class / **graph-present** resource-type string / one of the 8 node kinds (§LGR3.2 / §LGR3.4) |
| **`evaluated` / `effective`** | run-cue weights read from `StepReport`: `effective` = `fired` / `events` / `stateEvents`; `evaluated` = a node in `activated` \ `fired` (node-only in v1) (§LGR5.1) |
| **transient / auto / saved frame** | session-only / derived / file-saved group-frame models (§LGR6.1) |
| **activity overlay** | the opt-in, never-persisted cross-step `effective`-frequency tint (§LGR6-cues) |

---

## LGR8. Invariants (LGR-INV)

1. **View-only.** The global hit-test rule, Focus, de-emphasis, filters, the
   activity overlay, and **transient + auto** frames produce **zero** change to
   the serialized GraphDoc, the `loop-revision/*` digest, `canUndo` / the undo
   stack, node z-order, the engine step result, `R(t)`, state events, and the
   Monte-Carlo digest. Load every `examples/**`, toggle every control, run to
   the end — all byte-identical to before. *(A **saved** frame — LGR Slice 5,
   `loop-revision/5` cosmetic — is the one deliberate exception: it enters the
   serialized doc, the `loop-revision/*` digest, and the undo stack, but still
   never touches the engine step result, `R(t)`, state events, the MC digest,
   or `SimState` — §SF.)*
2. **Viewport untouched.** Selecting a node, toggling Focus, applying a filter,
   or drawing a frame never changes pan / zoom. Only an explicit "fit / frame
   selection" moves the viewport, unchanged from today.
3. **Workspace clean.** `loop-workspace/1` restore carries nothing about focus /
   filters / frames / activity. A stepped Workspace round-trips identically.
4. **Storage — per §LGR3.4.** The sticky preference toggles live in **one
   global `localStorage` blob**, never per graph; filter selections, focus
   selection, transient frames, and the activity tint are **in memory only**.
   A cleared `localStorage` resets exactly the toggles (to their defaults) and
   nothing else; it never touches a graph or its lineage record.
5. **Saved frames (Slice 5).** Touch only their own `loop-revision/5` cosmetic
   `frames` block (`docs/large-graph-readability-saved-frames.md`): a graph that has never had a frame serialises and digests
   exactly as today. Cosmetic ⇒ never `engineAffecting` / `advisoryAffecting`,
   never moves the engine / structure digest or the simulation result — but a
   **divergent three-way `frames` conflict** is counted in `nConf` (revision
   conflicts to resolve, §R5-D9) so a whole Apply can't silently overwrite the
   user's frame edits.
6. **Required set survives dimming.** De-emphasis / filter never removes the
   §VL7.1 required set from a still-present element — selection / focus rings,
   `invalid` / conflict / blocked flags, and the run cue stay full-strength on
   a dimmed node.
7. **Determinism.** The focus set (and, once Slice 4b lands, the auto-frame set)
   is a pure function of (selection, graph, layout): identical across two fresh
   loads, after hover / select / zoom / pan / theme toggle / a sim step, and
   with the node array and edge array reversed on input (mirrors ER-INV-3).
8. **Hit-test priority.** With Focus **off**, a pointer-down anywhere inside a
   node's L2 footprint targets that node, never an edge or badge drawn across
   it; outside every node body an edge is still selectable (§LGR4.1).

---

## LGR9. Viewing conditions

- **Desktop** — toolbar controls for Focus, Filters, Activity overlay, and
  (once Slice 4b lands) Auto-groups.
- **Mobile (view / run)** — the global hit-test rule (§LGR4.1) applies;
  Focus-on-selection and Filters are in the More sheet and work; **frame
  *drawing* is desktop-only** (like editing); auto frames render when Slice 4b
  ships; no horizontal document scroll.
- **Keyboard** — Focus toggle has a shortcut; *select next / previous connected
  node*; Tab order unchanged (reading order); every toggle is reachable with an
  accessible name + pressed state.
- **`forced-colors: active`** — de-emphasis switches from opacity to a
  **dashed / low-priority outline** treatment (opacity alone is not reliable
  under a UA colour override); filtered elements stay hidden; `evaluated` vs
  `effective` use glyph / line-style. The app does not fight the override
  (§VL8).
  - **Activity-overlay edge tell (measured 2026-09-19, two rounds; shipped
    after v0.11.0).** The first tell, a `1 3` round-cap dash on the edge's own
    grey stroke, read as a solid line at every zoom: with round caps and a
    1.5 px width the gaps were 1.5 px (anti-aliasing closed them), the
    dashes are already screen-px (`vector-effect: non-scaling-stroke`, so zoom
    was never the cause), the inline `stroke` (`--edge-resource`, ≈ 2.2:1) is
    not force-adjusted, and a state edge's inline `4 4` beat the forced rule
    entirely. Contract now: an ACTIVE edge is `stroke: Highlight`
    (`!important`, the same vocabulary as the node tint) with a butt-cap
    pattern per edge class that reads apart from the inactive state edge's
    `4 4` — resource `6 3 2 3` (dash-dot), state `8 4` (long dashes; an
    activator-OFF state edge is made opaque here because its inline 0.5 halved
    the tell to 2.0–2.6:1); `filter: none` (#239) stays. LoopEdge marks every
    path `edge-resource` / `edge-state` and the state dash lives in CSS under
    that class (light / dark computed styles byte-identical to the inline
    version). A `route-invalid` edge is excluded from the active stroke, cap
    and pattern: its `6 3` (resource) / `4 4` (state) dash and the `!` flag
    stay, the invalid state outranking the activity tell (pinned on live
    tinted edges of both kinds). Official shape-tell range: zoom **0.4–1.0**. At mmo's fit-view
    zoom (≈ 0.255) only the colour tell remains — recorded as an observation,
    not a gate, pending a real Windows high-contrast check. Regression:
    `e2e/forced-colors-edge-tell.spec.ts` (computed contract, a 2-D dash-
    component count at 0.4 / 0.75, route-invalid priority + `!` flag, two
    element baselines).
  - **Inactive edges under forced colours (measured on REAL Windows contrast
    themes, 2026-09-20).** The audit's "≈ 2.2:1 grey" was confirmed on a real
    light theme: the inline `stroke` is never force-adjusted, so an inactive
    resource edge rendered at **2.23:1** on *Desert* (Canvas rgb 255,250,239)
    and only reached 3.04 on *Night sky* because that theme also sets
    `prefers-color-scheme: dark` and the app's dark token applies. Contract
    now: an inactive resource / state edge and **every route-invalid edge**
    take the system **`GrayText`** (Desert 5.4:1, Night sky 8.6, emulation 14.0
    vs Canvas) — below the Highlight of an active edge in all three measured
    palettes (7.3 / 11.8 / 15.1; a user-defined Windows palette is not covered
    by this measurement), so "active" kept the emphasis there; `CanvasText` was rejected because on
    Desert it is stronger than Highlight (10.4) and is the node-outline colour.
    Route-invalid keeps `6 3` / `4 4`, its caps and the `!` flag. A 1 px state
    dash with the app's own colour measured ≈ 1.3:1 in all three runs
    (anti-aliasing), so an inactive / invalid **state** edge is **1.5 px under
    forced colours only** (a selected edge
    keeps its 2 px; light / dark unchanged). Real-theme numbers for the ACTIVE
    tell (stroke core vs Canvas, median): zoom 1 — Desert 4.2–7.3, Night sky
    6.7–11.8; zoom 0.75 — Desert **2.8** (below 3:1), Night sky 4.1; zoom 0.4
    — 1.4–2.0 everywhere (the 1.5 px anti-aliasing limit). Dash-piece counts
    were identical in both themes and in the emulation, so the `6 3 2 3` /
    `8 4` shape tell stands. **Limit of the emulation:** Playwright's
    `forcedColors: 'active'` has one palette (Highlight rgb 55,0,110 = 15.1:1,
    CanvasText 21, GrayText 14) — it validates shape, precedence and the
    computed contract, but it over-states real light-theme colour contrast by
    roughly 1.5–2×; the earlier "4.6–7.6:1 at 0.75" figures in this section
    are emulation values. Regression: the "GrayText" block of
    `e2e/forced-colors-edge-tell.spec.ts` (computed GrayText / 1.5 px /
    selection width / route-invalid precedence / light-dark unchanged); the
    measurement method and raw data live in the 2026-09-20 handover
    (`scratch/hc-measure.mjs`: installed Chrome, headed, with Playwright's
    media emulation reset to the system).
- **`prefers-reduced-motion: reduce`** — no animated dim transition (instant);
  the activity overlay steps between static states, its decay is not animated;
  run cues are static (§LGR5).

---

## LGR10. Acceptance / E2E

Machine-checkable, mirroring [`docs/edge-routing.md`](edge-routing.md) §ER12 and
§VL12. The reference large graph is **`examples/mmo-progression.json`**,
exercised at three run phases: **start** (step 0–2), **mid** (≈ step 40), **end**
(Level 15 reached, ≈ step 88).

*Per-slice: each slice ships the subset of these it introduces.*

1. **Invariance.** Load `mmo-progression.json`; snapshot serialized GraphDoc +
   `loop-revision/*` digest + `canUndo` + node z-order. Toggle Focus, every
   Filter, the Activity overlay (and Auto-groups once Slice 4b lands); draw and
   delete a transient frame. Re-snapshot → byte-identical. Run to **end** with
   every control on — pool series / `R(t)` / state events / MC digest
   unchanged. (LGR-INV-1.)
2. **Global hit-test — Focus OFF** (Slice 1). On a dense region of
   `mmo-progression.json`, `pointer-down` at a coordinate that is inside a
   node's L2 footprint **and** on top of an edge path drawn across it selects
   the **node**; `pointer-down` on the same edge *outside* every node body
   selects the **edge**; a badge never takes the pointer. (LGR-INV-8.)
3. **Focus set.** With Focus on, select a **mid**-lane combat node: exactly its
   1-hop drawn-edge neighbours + the joining edges are full-strength; every
   node/edge **outside** that set is de-emphasised; an `invalid` / blocked node
   elsewhere and a running cue stay visible; a Parameter/Register that only
   feeds the node via an expression is **dimmed, not in the set** (LGR-D3).
   (LGR-INV-6.)
4. **Walk the graph.** With Focus on, clicking a **dimmed node outside the
   focus set** selects it and recomputes the set around it; a de-emphasised
   edge and an out-of-focus badge do **not** intercept that click;
   empty-canvas click clears focus. (§LGR4.2.)
5. **Filter.** The resource-type list rendered for `mmo-progression.json` is
   exactly the `resourceType` strings in that file (`currency`, `supply`,
   `power`, …) **plus *untyped*** — no `Gold` / `Energy` / `XP` entry that the
   file does not use. Hide `state` edges → every dashed edge and its `✳` /
   `≥…` / `±…` chips are gone; resource edges and node bodies intact. Hide
   resource-type `currency` → only `currency`-typed pools / edges removed. Hide
   node kind `end` → the end node goes; `drain` appears once in the list.
   **Browser-refresh the same graph → all filter selections are gone** (start
   unfiltered); the Focus / Auto-groups / Activity toggles are unchanged.
   (LGR-D4, §LGR3.2, §LGR3.4.)
6. **Run distinction.** Step to **mid**. Every node id in `StepReport.fired`
   shows `effective`; every id in `activated` but **not** `fired` shows the
   `evaluated` tick; a node in neither shows no cue. Every edge id in
   `events` shows `effective` + bead; an edge **absent** from `events` shows
   **no cue** (there is no edge `evaluated` weight in v1). Toggling the cue
   changes nothing in the engine result / digest / MC. (§LGR5.1.)
7. **Past-step.** Single-step from **mid**: step *N* cues are absent at *N+1*
   (no accumulation). Enable the Activity overlay; step 10× — tint builds on
   the busy hunt / loot edges, decays on idle ones; **sim Reset clears the
   tint but leaves the toggle on**; a graph reload clears it. (§LGR6-cues,
   §LGR3.4.)
8. **Transient frame** (Slice 4a). Draw a frame around the gold-economy nodes
   and label it; the serialized GraphDoc + digest are **unchanged**; sim Reset
   and **Reset view** leave it in place; **Clear frames** removes it; a full
   browser refresh drops it. It never moves a node. (§LGR6.2, §LGR6.5,
   §LGR3.4.)
9. **Auto frames** (Slice 4b — asserted only once that slice's design lands).
   For identical (graph, layout): the frame set + labels are byte-identical
   across two fresh loads, a theme toggle, a sim step, and input arrays
   reversed; no frame moves / resizes / reorders a node. The *content* of the
   clustering is judged against the Slice-4b design, not asserted here.
   (LGR-INV-7, §LGR6.3.)
10. **Mobile.** `mmo-progression.json` on the view / run layout — the global
    hit-test rule holds; Focus + Filters work from the More sheet; there is no
    frame-draw affordance; no horizontal scroll; dimming is visible. (§LGR9.)
11. **`forced-colors` + `reduced-motion`.** Under `forced-colors: active`
    de-emphasis uses a non-opacity tell and the hit-test rule is unaffected;
    under `prefers-reduced-motion: reduce` no animated transitions; `evaluated`
    vs `effective` still distinguishable. (§LGR9.)
12. **Readability proxy.** At start / mid / end, with Focus on and a combat node
    selected, the count of full-strength edges within the viewport is ≤ a
    per-phase threshold recorded in the Slice-1 work (a proxy for "traceable"),
    not asserted blind here.

---

## LGR11. Decisions (LGR-D)

| id | question | decision |
|---|---|---|
| **LGR-D0** | the "click hits the wrong element" defect | **A global hit-test rule (§LGR4.1), independent of Focus and zoom:** inside a node's L2 footprint the node outranks any overlapping edge / badge; outside every node body an edge is selectable; badges are `pointer-events: none`. Ships in Slice 1. No node z-order change. |
| **LGR-D1** | what triggers focus? | **Selection**, gated by a **toolbar toggle, default off**. The toggle is a **global UI preference** (one `localStorage` key, like theme / locale), **not** per graph. Hover never triggers it. |
| **LGR-D2** | focus depth | **Fixed 1 hop in v1 — closed, not a tuning parameter.** A 1–2 hop control is an **explicit later follow-up**, not part of Slice 1. |
| **LGR-D3** | do expression `depends-on` links count as a hop? | **No, in v1 — closed.** The focus traversal is over the **drawn edge graph only** (no expression parsing). Parameter / Register nodes stay visible-but-dimmed and are selected directly. "Include expression dependencies" is a later follow-up shared with the module system's connection helper. |
| **LGR-D4** | filters — dim or hide? what do they enumerate? | **Hide** (removed from paint + hit path). Filter **selections** are **ephemeral** — in memory, cleared on every graph (re)load and by Reset view, not serialized, not undoable; the **panel** open/closed state is a global UI pref. **Enumeration:** edge class (`resource` / `state` / dependency-hint); **the distinct normalised `resourceType` strings present in the open graph + *untyped*** (free-form field, *not* the §VL5 palette); the eight `NodeKind` values (`source` `pool` `gate` `converter` `drain` `end` `parameter` `register`). |
| **LGR-D5** | keyboard graph-nav | v1: toggle shortcut + *select next / previous connected node*. Tab order unchanged. Deeper nav is a follow-up. |
| **LGR-D6** | run distinction — what is the v1 source? | **`StepReport` only, as it already exists** (`events` / `activated` / `fired` / `stateEvents`). **`effective`** = node in `fired`, or edge in `events`, or state edge in `stateEvents`. **`evaluated`** = a **node** in `activated` but not `fired` — **node-only**. A zero-flow edge / unselected gate branch gets **no cue** (the committed result has no such data; marking them would need engine instrumentation — deferred). No engine field, no playback-builder field, no execution-path instrumentation. |
| **LGR-D7** | past-step cues | **Cleared each step.** The only accumulation is an **opt-in Activity overlay**, off by default, **never persisted**; window length + decay curve are a Slice-4a tuning detail. |
| **LGR-D8** | group frames — which models ship, when? | **Transient (session-only, in memory) in Slice 4a — fully specified here.** **Auto** frames in **Slice 4b** — the clustering algorithm + label generation are **their own detailed design pass**; this doc fixes only their boundary (§LGR6.3), not the algorithm. **Saved** frames in **Slice 5**, behind a **Frozen `loop-revision/5` cosmetic `frames` contract** — designed in `docs/large-graph-readability-saved-frames.md` (§LGR6.4). |
| **LGR-D9** | can a frame move its members? | **Yes, derived (2026-09-20)** — a frame **drag** carries every node / manual frame **fully inside** its rect at pointer-down (+ the waypoints of edges with both ends carried); Ctrl / ⌘+drag moves the frame alone (Alt until #344, now the free move); nothing is stored (R5-D3 holds); a node drag never moves a frame. Was "No in v1" until the frame-membership pass (§LGR6.5). |
| **LGR-D10** | does anything here move / resize / reorder a node? | **Never** — including node z-order — with **one** exception: the user's own frame **drag** (LGR-D9), which moves the carried nodes by the drag's Δ and nothing else. Resize / rename / colour / delete / Focus / Filter / Activity / auto frames still move nothing. (§LGR13.) |
| **LGR-D11** | does selecting / focusing / filtering move the viewport? | **Never.** Only an explicit "fit / frame selection" does, unchanged. |
| **LGR-D12** | mobile extent | Global hit-test rule **yes**; Focus + Filters **yes** (More sheet); frame **drawing** no; auto frames render once Slice 4b ships. **Saved frames on mobile — and on a locked desktop canvas — are view + select only (2026-09-20, D6):** no move / resize / rename / colour / delete / promote, no Frame tool, no "Clear all" — on mobile the More sheet keeps only the session-only **Clear suggested frames** row (the saved-frame-deleting "Clear all frames" row was removed with this pass); on desktop "Clear all" is off under the edit-lock. |
| **LGR-D14** | can a frame be used from the keyboard? | **Yes (2026-09-20, §LGR6.6).** The container is the focus unit (`role="group"`, one tab stop, post-selection stops for the label / ✕ / resize handle — the swatches moved out of the frame entirely with LGR-D16); Enter·Space select, Escape cancels-then-deselects, Arrow 16 px / Shift+Arrow 64 px (one / four grid steps since #344) move **with** the contents, the resize handle's arrows change width / height. No mode key and **no keyboard frame-only escape hatch** (Alt+Arrow is the browser's Back). Both gestures reuse the pointer's **transaction** — one entry per burst, nothing for an out-and-back or an Escape, a focus loss commits. `Backspace` **and** `Delete` delete (nodes / edges first, then the selected frame), guarded against text fields, any open modal dialog, and the edit-lock / mobile. |
| **LGR-D15** | is a keyboard node move undoable? | **Yes (2026-09-21, §LGR6.7).** It was not: React Flow reports it as `dragging: false`, which the store does not commit, so one `Ctrl+Z` afterwards undid the PREVIOUS edit instead. A capture-phase arrow `keydown` now brackets React Flow's own movement with the §SF11.1 transaction — one entry per burst, none for an out-and-back or an Escape (which restores and announces the origin), safe settle on blur / tab switch / pointer press. It opens only for an arrow aimed at a selected, draggable React Flow node, so frames, buttons, text fields, dialogs and the edit-lock never open one. The pointer path is untouched and still commits on its first `dragging: true`. |
| **LGR-D16** | where is a frame's name / colour edited? | **In one properties popover reached from its TITLE (2026-09-25, §FC10).** The accent picker used to be a swatch row pinned to the frame's BOTTOM edge in canvas coordinates, so a frame taller than the viewport put its only colour control off screen — measured on the shipped gacha `Premium Pickup` (1790×1000). Name and accent now sit together in a screen-space panel portaled out of the canvas transform, flipped and clamped inside the viewport; a colour applies immediately, Escape cancels the name. `uiStore.frameProps` holds the open id (session-only, never GraphDoc / undo) and `Canvas.tsx` freezes pan + zoom while it is set — opening it and recolouring from it move nothing (LGR-D10 / D11 hold). **LGR-D12 / D6 is unchanged:** none of this exists on mobile or under the edit-lock. |
| **LGR-D17** | what is selected after an undo or a redo? | **Nothing, on the canvas as in the Inspector (2026-10-15) — except a module insert's step, which restores its own selection (§MS3.5).** A history entry keeps the nodes and edges as they were, React Flow's `selected` flags included, while undo / redo set the Inspector's `selectedNodeId` / `selectedEdgeId` to null. Restoring the flags as they were left a connection or node marked that the Inspector did not show — a click on it changed nothing (React Flow saw no selection change), and `Delete` or an arrow key acted on it — or, when the flags differed, brought an old selection back from the history. Undo / redo now clear every flag of the restored entry (only a flagged element is copied; the flags are never serialized, so it is no document change and no history entry). A module insert's entries carry the selection from before the insert (its undo) and the inserted set (its redo), restored as flags and ids together, however often the step is undone and redone. Covered by `src/store/graphStore.undoSelection.test.ts` and `e2e/undo-redo-selection.spec.ts`. |
| **LGR-D13** | where does view state live? | Sticky toggles: **one global `localStorage` blob**. Everything else (filter selections, focus selection, transient frames, activity tint): **in memory only**. Never GraphDoc / digest / Share / revision / `SimState`. Full table in §LGR3.4. |

Open (none block Slice 1): the 1–2 hop control and its default (follow-up); the
Activity-overlay window + decay constants (Slice 4a); per-phase readability
thresholds (§LGR10.12, recorded in Slice 1); whether a `transient` frame can be
renamed after creation (leaning: yes). Deferred to a **later
engine-observation design**, not this pass: an `evaluated` weight for a
zero-flow edge or an unselected gate branch (needs data `StepReport` does not
carry). The **entire auto-frame clustering + naming design** is deferred to the
Slice-4b pass.

---

## LGR12. Implementation slices

1. **Global hit-test rule + focus + de-emphasis** — the node-over-edge /
   node-over-badge priority that holds with Focus **off** (§LGR4.1); then the
   selection-driven focus set (fixed 1-hop drawn-edge, `depends-on` excluded),
   the dim tier with badges hidden and the §VL7.1 required set exempt, the
   "dimmed node outside the set still clickable" walk gesture, the toggle +
   shortcut. Render / UI-only; no wire, no engine, no z-order change.
2. **Transient filters** — the panel: edge class, **resource-type strings built
   from the open graph** + *untyped*, the eight node kinds; hide semantics;
   ephemeral selections (cleared on reload / Reset view); the panel's global
   open/closed pref.
3. **Run distinction** — read `StepReport` (`fired` / `activated` / `events` /
   `stateEvents`): node `effective` / node `evaluated` / edge `effective`; no
   edge `evaluated` weight; the reduced-motion and forced-colors variants.
   **No engine or playback-builder field, no execution-path instrumentation.**
4a. **Transient frames + activity overlay** — draw / label a session-only
   rectangle (in memory, no wire); **Clear frames**; the opt-in Activity
   overlay with its window + decay.
4b. **Auto group frames** — its own detailed design pass:
   [`docs/large-graph-readability-auto-frames.md`](large-graph-readability-auto-frames.md)
   (`AF` prefix — heuristic comparison + Coffee/MMO dry-runs, recompute policy,
   manual/auto relationship, determinism, session-only boundary). The impl PR
   is not built from *this* doc alone; it follows the `AF` doc once its open
   choices are reviewed.
5. **Saved group frames** — designed in `docs/large-graph-readability-saved-frames.md`,
   **built in Draft PR #122**. A Frozen `loop-revision/5` cosmetic `frames`
   contract (`SEMANTICS-R5.md`; conservative-extension golden SG0–SG5, defensive
   reader, `loop-workspace` unchanged); manual + promoted frames only; §SF11
   undo units; the full revision contract closed — three-way `FramesHunk`,
   per-hunk swap/keep/clear, `ReviewOverlay` diff + hunk row, frames-aware
   `dirty` / digest.

Each of Slices 1–4a is its own PR with its own §LGR10-shaped acceptance subset.

---

## LGR13. Scope boundary

- **No node re-layout.** A readability control never moves, resizes, or
  reorders a node. (Same line as §ER13.) The one deliberate exception is the
  user's own **frame drag**, which carries the frame's contents by the drag's
  Δ (§LGR6.5, LGR-D9 — 2026-09-20). Auto-layout of a selected region is the
  module-system pass (§PD8-B).
- **Not collapsible composite nodes / sub-graphs.** Those fold structure into
  one node and touch the wire contract — `docs/product-direction.md` §PD4 long
  term, not here.
- **Not the module / template system (B).** All of §PD8-B — packaging,
  surfaced inputs + Summary, the connection helper, the staged build flow, the
  localization overlay — is a separate pass.
- **Does not re-open** the Canvas Visual Refresh (§VL) or Simulation Playback
  (§PB). This composes with them; the run distinction is a new *weight* on the
  existing PB cue vocabulary, not a new choreography.
- **The engine decides everything.** The run distinction is a **pure read** of
  `StepReport` as it exists today (`events` / `activated` / `fired` /
  `stateEvents`) plus the already-emitted playback stream (§LGR5.1). It adds
  **no** engine field, **no** playback-event-builder field, and does **not
  instrument** the execution path. `evaluated` is therefore a **node-only**
  weight in v1; a zero-flow edge / unselected gate branch gets no cue, and an
  edge `evaluated` weight is a **later engine-observation design**, not this
  pass.
- **Auto-frame clustering** is out of scope for *this* doc — Slice 4b is its
  own design pass (§LGR6.3). This doc fixes only the boundary auto frames must
  honour.
- **Scenario Compare** is untouched.

---

## LGR14. Order this feeds into

**All slices shipped in `v0.8.0`** (Slice 1 `1ce599f` → Slice 5 `3fe7072`,
Production-verified). Slices 1–4b + §FC changed nothing serialized; Slice 5
added the `loop-revision/5` cosmetic `GraphDoc.frames` field (`SEMANTICS-R5.md`).
The small module / template-composition system (§PD8-B) is the **next** design
pass — not started; the focus / filter substrate from Slices 1–2 is a dependency
of its assembly screen. `Contextual inline help` (README, Onboarding part 2)
comes after the Productization track's structure is in place.

---

## LGR12. Region select — the visible way to select several nodes

Multi-node selection already worked: React Flow's defaults give Shift-drag for a
marquee and Ctrl/Cmd-click to add, and dragging any selected node moves the whole
selection. But **nothing in the product named either gesture**, so the feature was
reachable only by already knowing it — users clicked nodes one at a time, or
concluded that selecting a region was not possible.

### LGR12.1 The tool

A **one-shot** Controls-rail toggle, **desktop only** (on mobile the pan surface
owns the drag gesture, exactly as for the Frame tool, §LGR9). Armed ⇒ a pane drag
rubber-bands a selection box (`selectionOnDrag`) instead of panning. Its label
names **both** ways in — "drag on empty canvas to select; Shift-drag also works" —
so the keyboard gesture stops being the only discovery path.

**Closed decisions:**

- **`Shift`-drag and Ctrl/Cmd-click are unchanged.** The tool is an additional,
  visible entry point, not a replacement.
- **The default gesture is unchanged.** With every tool off, a pane drag pans
  exactly as before — `docs/dense-graph-pan.md` D7 still holds.
- **One shot.** Releasing the box confirms the selection and disarms. A click
  with no drag clears the selection (React Flow's own behaviour) and also
  disarms. `Esc` cancels **the tool only** and leaves the selection alone.
- **`Esc` pressed *during* a box abandons the whole gesture.** React Flow
  re-selects live as the box grows, so by mid-drag the previous selection is
  already gone from the canvas and the release would commit the box. Switching
  the tool off is therefore not enough to make "leaves the selection alone"
  true: on `Esc` we restore the selection the box started from (snapshotted at
  `onSelectionStart`), clear React Flow's rectangle, and the in-flight drag
  commits nothing on release. Measured before the fix: the rectangle stayed on
  screen, kept tracking the pointer, and the release committed the box.
  **It also ends React Flow's edge auto-pan (#865, Lumi 2026-12-12).** A box
  held near the pane's edge pans the canvas from a frame loop that stops only
  in the pane's own `pointerup` / `pointercancel` handlers; with the tool off
  neither reaches that cleanup, so the canvas went on panning after the release
  (measured: 90 frames later the view had moved over 1000 px). After restoring
  the selection, `Esc` sends the pane a `pointercancel` for the box's own
  pointer (recorded at `onSelectionStart`), while the handlers are still bound,
  then turns the tool off. Only a box in flight gets it, and only the pane.
  Until the button is released it then starts nothing: no box (the tool is
  off), no pan (that needs a new press), and the release's click is swallowed
  by React Flow, so the restored selection stays. A window `blur` while a box
  is held leaves the tool armed and the box live, and the release ends it
  normally; nothing in the app turns the tool off on blur or on the page going
  hidden, so `Esc` is the only path that needed this.
- **A cancelled pointer spends the tool too.** If the browser takes the pointer
  away mid-box there is no `pointerup`, so React Flow never fires
  `onSelectionEnd`: on `pointercancel` we disarm, *and* clear React Flow's
  rubber-band rectangle. Without the first the tool is left armed with no box on
  screen and the next pane drag silently rubber-bands instead of panning; without
  the second the box stays frozen on the canvas until the user's next click. Both
  were observed before they were fixed, and both are pinned by
  `e2e/large-graph-readability.spec.ts` ("a cancelled pointer never leaves the
  tool armed").
- The tool never survives a context it cannot apply to: the Frame tool arming,
  Pan mode coming on, or the layout turning mobile all disarm it.
- **A drag from a connection or a frame's name chip draws the box too**
  (2026-10-28). React Flow starts a box only from a press on the pane itself,
  so before, such a drag did nothing and left the tool armed. Once the press
  has moved more than `HANDOFF_DRAG_DISTANCE` (4 px) it is handed to the pane
  from where it started. A press that moves less stays a click: the connection
  is selected and the chip opens the frame's properties, as with the tool off.
  The distance is more than the empty pane's 1 px (React Flow's default),
  because with 1 px a click on either that drifted 2–3 px made a box instead.
  A node, a frame's border, a bend and an end grip keep their own drags.

### LGR12.2 Mutual exclusion

Three tools claim the pane drag, and they are mutually exclusive: arming region
select disarms the Frame tool and turns Pan mode off; arming either of those
cancels region select. **The existing Frame ↔ Pan precedence is unchanged** —
`panSurfaceActive` still yields to `frameToolArmed`.

### LGR12.3 Selection under the edit-lock

Region select is **allowed while the canvas is edit-locked**, because selecting is
already a read-only action there (`docs/example-mmo-progression.md` §EM13.8).
That alone would reproduce the confusion this pass came from — the user selects,
drags, and nothing moves — so whenever there is a selection the canvas shows
**"N nodes selected"**, and under the lock it adds **"unlock editing to move
them"**.

The count is shown **whether or not the canvas is locked**: it must not disappear
at the moment the user unlocks in order to act on it. It is **not a canvas
overlay**. Desktop: in the right column, below the Inputs / Summary panels and
directly above the Inspector. Mobile: a single tap-selection shows no count (the
read-only sheet already is that node); with two or more nodes selected the sheet
says "N nodes selected" under its read-only note, without the unlock wording
(mobile has no lock to release). One confirmed way such a selection is on screen
under the mobile layout is a desktop → mobile width switch with a multi-selection
held (`docs/mobile.md` §MV3c keeps it; verified: ids and anchor kept, the sheet
opens on the anchor only).

History and measurements: the count shipped first as a bottom-centre React Flow
panel (the top-centre lane is taken by the focus hint, the suggested-frames note
and the contextual help notes — a second panel in that lane renders behind one of
them; measured, it was in the DOM and invisible on screen). At 1280×800, L0
(zoom 0.32), that panel (110×25 px; 277 px wide with the locked wording) covered
the top 18.6 px of the bottom node row in the visual-matrix fixture and 23 px of
`R1` in the run-distinction fixture. On mobile it rendered behind the auto-opened
Inspector sheet in both orientations, never visible. No canvas position can
promise not to cover a node at some pan, so the readout left the canvas. The
guards are geometric, not pixel: `e2e/canvas-refresh-visual.spec.ts` and
`e2e/large-graph-readability.spec.ts` assert the desktop line's rect is disjoint
from the canvas and from every node and is not occluded; `e2e/mobile.spec.ts`
asserts the sheet line is inside the sheet (DOM and all four edges) and not
occluded, and that a desktop multi-selection survives the width switch.

### LGR12.4 The Inspector is unchanged

Selecting several nodes still shows and edits **one** node in the Inspector — the
anchor, `selectedNodeId`, which is the first of the selection (§LGR2.2). That is
the existing single-selection design and this pass does not change it; the count
line directly above the Inspector (desktop) / inside the sheet (mobile) is what
tells the user the selection is larger than what the Inspector shows.
