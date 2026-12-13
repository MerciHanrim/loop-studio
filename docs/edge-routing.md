# Edge Routing (non-frozen design doc)

**Status: Slice 1 shipped in v0.7.0 (automatic orthogonal routing, PR #51); kept
as the living reference. Manual waypoint editing (§ER4, "Slice 2") is
deferred — the wire contract is frozen and existing waypoints round-trip
losslessly, but the create / move / delete UI is not built.** A
**non-behavioral** rendering concern: how a
resource / state edge's *path* is drawn between two fixed endpoints. It does
**not** change `source` / `target` / handles, the engine, `R(t)`, state
semantics, or Monte-Carlo results. This design doc carries no `loop-*/N` id and
is revised freely (like `docs/visual-language.md` / `docs/mobile.md`) — **but**
the user-intent fields it introduces (`route` mode + `waypoints`) ARE GraphDoc
content, so they need a **frozen `loop-revision/3`** wire amendment (§ER6)
before the first user-facing slice ships. §ER11 is the decision record; §ER12
the acceptance / E2E; §ER13 the scope boundary.

This is the **deferred** item from `docs/visual-language.md` §VL6 "Routing" —
the Canvas Visual Refresh (v0.6.0) fixed edge *class / direction / cues* and
left geometry on React Flow's Bézier path (`getBezierPath`). This doc pins down
what "orthogonal routing" means for Loop Studio before any implementation.

**Build order (settled with Lumi):**
1. this design doc → review → settle;
2. `SEMANTICS-R3.md` (`loop-revision/3`) — the `route` / `waypoints` fields in
   the canonical projection, tagged **cosmetic** (projected + diffable, not
   engine-affecting); draft → **Frozen**;
3. **Slice 1** — `route` mode + automatic orthogonal routing (the `waypoints`
   field exists in the contract but has no editing UI yet);
4. **Slice 2** — manual waypoint editing UI.

---

## ER0. Why

- **Readability of structure.** On a graph with more than a handful of nodes,
  Bézier curves cross nodes, overlap each other, and make "what connects to
  what" hard to trace. Orthogonal (right-angle) segments that step around nodes
  read like a wiring diagram.
- **Parallel edges.** Two edges between the same pair of nodes draw on top of
  each other today; they should fan out.
- **It is the natural next step after the Visual Refresh** — same surface
  (`LoopEdge` / the canvas), small blast radius (no engine, no wire contract),
  and it composes with the direction marker, the flow bead, and the L2/L1/L0
  zoom levels already shipped.

### Scope

**In**

- an **orthogonal route**: axis-aligned segments with rounded corners between
  the two endpoints React Flow already gives us (`sourceX/Y`, `targetX/Y`, and
  the `Position` each handle sits on);
- **obstacle avoidance**: the route steps around node bounding boxes (+ a
  margin), deterministically;
- **parallel-edge fan-out**: N edges between the same ordered pair are offset so
  they do not overlap;
- **manual waypoints** (working title "handles"): a user can drag a point on an
  edge to pin the route through it, add / remove points, and reset an edge to
  auto;
- **per-edge opt-in**: an edge is `bezier` (today's look) or `orthogonal`; an
  existing graph renders **identically** until a user changes an edge (ER-INV-1);
- desktop editing; **mobile is display-only** (view/run — no route editing,
  §MV1), but a mobile viewer sees whatever route the file specifies.

**Out**

- changing which handle an edge attaches to, or adding new handles;
- any engine / `R(t)` / state-semantics effect (ER-INV-2);
- Scenario Compare, comparison charts, dashboards (`docs/` TBD, separate);
- a full canvas redesign — this is one more pass on the existing visual
  language, not a new one;
- curved-orthogonal hybrids, edge bundling, or a force-directed re-layout of
  nodes.

---

## ER1. Terms

| term | meaning |
|---|---|
| **route** | the ordered list of points the edge path passes through, endpoints included. A Bézier edge has an implicit 2-point route; an orthogonal edge has ≥ 2. |
| **segment** | a straight piece of the route between two consecutive points. Orthogonal ⇒ every segment is horizontal or vertical. |
| **corner** | where two segments meet; drawn with a small fixed radius (`--radius-…`), never a hard 90°. |
| **waypoint** | a route point that is **not** an endpoint. **Auto** waypoints are computed; **manual** waypoints are placed by a user and pinned. |
| **obstacle** | a node's box (`position` + `measured` size) in flow coordinates, inflated by `ROUTE_PAD` on every side. The route's own source / target nodes are *not* obstacles for that edge. |
| **channel** | the gap between two obstacles (or an obstacle and open space) a segment can run through. |
| **auto route** | a route with no manual waypoints — fully recomputed from the current node layout. |
| **pinned route** | a route with ≥ 1 manual waypoint — the manual points are fixed; the router A*-connects each span between consecutive pinned points (and the two end spans), so it still avoids obstacles (ER-D4). |

---

## ER2. The routing model

- **Orthogonal, per-edge, deterministic.** Given the same node layout, handle
  positions, and manual waypoints, an edge's route is a pure function — byte-
  identical every render (needed for the pixel matrix and for a stable
  `edge-interaction` hit path).
- **Endpoints are fixed.** The route starts at the source handle and ends at
  the target handle, leaving each along its handle's `Position` normal (a short
  fixed **stub** so the line doesn't emerge diagonally). React Flow already
  supplies `sourcePosition` / `targetPosition`.
- **Corners are rounded** at a fixed radius; a segment shorter than `2 × radius`
  drops the corner (straight join) rather than overshooting.
- **The direction marker (§VL6) rides the final segment** — its orientation
  follows the last segment's axis, not the straight-line angle.
- **The fat `edge-interaction` hit path follows the route**, so selecting an
  orthogonal edge means clicking near its actual drawn path (VL-INV: the hit
  path is part of what a render must keep stable for a given route).
- **Zoom LOD (§VL7).** The route is world-space; it does not change with zoom.
  At L1 / L0 the flow chip is already hidden; the route itself is required-set
  (it *is* "edge class + direction") and is drawn at every level.

---

## ER3. Auto-routing algorithm

A deterministic **orthogonal connector** in the family used by diagram editors
(libavoid / draw.io "orthogonal", GoJS `AvoidsNodes`;
[elkjs-libavoid](https://github.com/MrMint/elkjs-libavoid) documents the same
knobs — segment penalty, obstacle buffer, shared-path penalty, port-direction
penalty, self-loop policy). Every constant below is a **fixed value**, not a
per-graph tuning; a different browser or a different node/edge input order must
produce a **byte-identical** route.

### ER3.1 Constants (world units, `world px`)

| name | value | meaning |
|---|---|---|
| `ROUTE_PAD` | **12** | obstacle inflation on every side of a node box |
| `ROUTE_STUB` | **16** | perpendicular exit length off the source handle; entry length into the target handle. The route may not turn inside a stub. |
| `BEND_COST` | **20** | added to a route's cost per corner |
| `PARALLEL_GAP` | **10** | perpendicular spacing between fanned-out parallel edges |
| `CORNER_R` | **6** | drawn corner radius (`--radius` token); a segment shorter than `2 × CORNER_R` draws a straight join |
| `SELF_LOOP` | **28** | the offset of a `source === target` loop from the node box. Removed with the v1 entry point (#639): the guarded router routes a self-loop round its own node (§ER14.2). |
| `COORD_EPS` | **1e-3** | ruler-coordinate quantum; two coordinates within `COORD_EPS` are the same ruler |
| `PATH_DECIMALS` | **2** | rendered `d`-string precision only (matches today's `react-flow__edge-path`) — **never** applied to a stored `waypoints` coordinate |
| `MAX_EXPANSIONS` | **20000** | per-edge A* node-expansion cap → L/Z fallback if hit |
| `MAX_WAYPOINTS_PER_EDGE` | **64** | defensive cap; a `waypoints` array longer than this drops the whole routing payload for that edge (§ER4) |

### ER3.2 Obstacles

- **Handle points** (issue #344, `docs/diagram-layout.md` §DL1): a resource
  handle (`in` / `out`) starts or ends a route on the fixed port row 28 px below
  the node's top, at the x where the drawn outline is on that row
  (`portInsetFraction`); a state handle at the top / bottom centre. Before
  #344 a resource handle was at the side's vertical centre.
- An **obstacle** is a node's box `{x, y, width, height}` from
  `node.position` + `node.measured` (fall back to `node.width/height`), inflated
  by `ROUTE_PAD` on all sides.
- The edge's **own source and target nodes are not obstacles** for that edge.
- Inflated boxes may **overlap** — treat the obstacle set as a union of
  rectangles; a point is "free" iff it is outside every inflated box.
- If a stub end (`ROUTE_STUB` off a handle) lands **inside another obstacle**,
  clamp that stub to the first free point along the handle normal (shortening,
  never lengthening past `ROUTE_STUB`), and continue.

### ER3.3 Rulers (the search graph)

- **Candidate x-lines** = for every obstacle: its left and right inflated edge;
  plus the source stub-end x and the target stub-end x; plus, for every pair of
  adjacent obstacle x-edges with a gap `> 2 × ROUTE_PAD`, the **midpoint**
  (channel centre). Same construction for **y-lines**.
- **Normalise:** round each coordinate to `COORD_EPS`
  (`Math.round(v / COORD_EPS) * COORD_EPS`), then sort ascending and dedupe.
  All arithmetic is float64; negative and fractional inputs are fine — the
  only rounding is this step and the final `d` string.
- **Nodes of the search graph** = the intersections of an x-line and a y-line
  that lie outside every inflated obstacle, plus the two stub ends.
- **Moves** connect two search nodes that share a ruler and whose connecting
  segment crosses no inflated obstacle.

### ER3.4 Cost & the total tie-break order

A route's cost, compared **lexicographically** in this exact order — the first
difference decides, so the route is a total order with **no ties left**:

1. **length** — total manhattan length, smaller wins;
2. **bends** — number of corners, fewer wins (each already carries `BEND_COST`
   in (1); this is the explicit second key);
3. **backtrack** — sum of segment lengths that move *away* from the target on
   the axis pointing at it (a "reverse-direction" / port-direction penalty),
   smaller wins;
4. **shared / crossing** — `(count of segments colinear-and-overlapping with an
   already-routed edge in this pass) × 2 + (count of crossings with an
   already-routed edge)`, smaller wins. Edges are routed in ascending **edge
   `id`** order, so "already-routed" is deterministic;
5. **geometry tie-break** — the route's point list, flattened to
   `[x0,y0,x1,y1,…]` and compared element-by-element, smaller wins;
6. **edge id** — never actually reached (5 is already total for distinct
   routes), kept as the documented final key.

A* uses the manhattan-distance heuristic plus `BEND_COST` for a turn; the
open-set tie-break is (lower `f`, then lower `g`, then the move that reduces the
larger remaining axis distance, then lower `(x, y)`).

### ER3.5 Numeric normalisation & post-process

Applied to the **derived path only** — never to a stored `waypoints`
coordinate (§ER4).

- **Quantise** every ruler / search coordinate to `COORD_EPS` with
  round-half-away-from-zero:
  `q(v) = Math.sign(v) * Math.round(Math.abs(v) / COORD_EPS) * COORD_EPS`.
  This is symmetric about 0, so a negative coordinate rounds the mirror of its
  positive twin (no `Math.round`'s round-half-toward-`+∞` bias).
- **`-0 → 0`** everywhere a coordinate is written or compared
  (`x === 0 ? 0 : x`), so `-0` and `0` never produce two rulers or two `d`
  strings.
- **Half-ties** in any `<` comparison (cost keys, ruler sort, open-set) break
  toward the **smaller signed value**, then smaller `x`, then smaller `y`,
  then lower edge `id` — every comparator is a total order.
- **Zero-length segment removal** — drop any path point equal to its
  predecessor within `COORD_EPS`.
- **Consecutive-collinear collapse** — drop any interior path point collinear
  with both neighbours within `COORD_EPS`; the path is the minimal point list
  for its shape.
- **Round** every surviving path coordinate to `PATH_DECIMALS` for the `d`
  string.
- **Padding re-check (final)** — after rounding, assert no rounded path segment
  lies within an inflated obstacle (`ROUTE_PAD`). If rounding pushed a segment
  in (only possible at the `COORD_EPS` / `PATH_DECIMALS` boundary), nudge that
  segment out by one `PATH_DECIMALS` step, deterministically, away from the
  obstacle centre; if that still fails, the edge takes the L/Z fallback
  (§ER3.6) — a rounded path never visibly cuts a node.
- Corners: emit a quadratic/arc join of radius `min(CORNER_R, halfShorter)`;
  below `2 × CORNER_R` on either incident segment, emit a straight `L`.

### ER3.6 Special cases & fallback (all deterministic, none use A*)

**Since #639 (2026-12-01):** this section, and the classes `self-loop`,
`same-side` and `fallback-lz` named in §ER7 and §ER12, describe the v1 entry
point `computeOrthogonalRoute`. The app stopped calling it when the guarded
router (§ER14) replaced it, and #639 removed it with its golden, differential
and unit tests. The guarded router's classes are `orthogonal`, `tight`,
`outer`, `blocked` and `degenerate` (§ER14.2); its `degenerate` route is the
one in the table below.

Each returns a route with an explicit **`routeClass`** on the rendered edge
(`data-route-class`, for the E2E and for a one-time console note) — the stored
GraphDoc is untouched:

| case | `routeClass` | route |
|---|---|---|
| normal A* result | `orthogonal` | the searched route |
| **self-loop** (`source === target`) | `self-loop` | exit the source handle's side, out `ROUTE_STUB`, along the side `SELF_LOOP`, back in `ROUTE_STUB` to the target handle — a fixed 3-corner rounded rectangle. Different sides ⇒ the loop hugs the corner between them. |
| **same-side handles** (both `Left` / both `Right` / …) | `same-side` | a "C": exit both stubs the shared normal, run the outer segment at `max(sourceStubEnd, targetStubEnd) + ROUTE_PAD` from the node, join. |
| **blocked** — A* returns nothing, `MAX_EXPANSIONS` hit, or the §ER3.5 padding re-check still fails | `fallback-lz` | the direct **L** (one bend) if source/target axes differ, else the **Z** (two bends) through the midpoint of the endpoints' bounding box — ignores obstacles, may overlap. |
| **degenerate** — endpoints within `COORD_EPS` | `degenerate` | a straight `M … L …` of `≥ 1 px` along the source handle normal so the marker still orients. |

The **`fallback-lz` route is itself deterministic** — the same L/Z for the same
`(sourceStubEnd, targetStubEnd, sourcePosition, targetPosition)`, so its `d` and
`edge-interaction` `d` are byte-identical across renders and input orderings,
exactly like a searched route. A `fallback-lz` is `console.warn`'d **once per
edge id per session** (dev only), never per frame.

### ER3.7 Parallel-edge fan-out

- A **parallel set** = all edges sharing the ordered key
  `(source, sourceHandle, target, targetHandle)` **including reversed pairs**
  (`A→B` and `B→A` fan out together).
- Sort the set by **edge `id`** (string compare) → index `i` in `0..K-1`.
- Offset edge `i` by `(i − (K−1)/2) × PARALLEL_GAP` perpendicular to its
  first/last segment, applied to the stub start/end and carried into the
  search. Ordering by `id` (not array/paint order) makes the layout
  independent of insertion order.

### ER3.8 The canonical cache key

The whole orthogonal-edge set shares **one** memo, keyed by a canonical
serialisation of exactly these inputs — nothing else, and **never a previous
route** (that would let an incremental result diverge from a clean recompute):

```
routeMapKey = stableStringify({
  nodes: [ for every node, sorted by id:
    { id, bx: q(x), by: q(y), bw: q(measuredW), bh: q(measuredH) } ],      // quantised bounds
  handles: [ for every handle actually used by an orthogonal edge, sorted:
    { nodeId, handleId, position, dx: q(offsetX), dy: q(offsetY) } ],
  edges: [ for every edge with route === "orthogonal", sorted by id:
    { id, source, target, sourceHandle, targetHandle,
      waypoints: [ {x, y} … ],                                             // raw wire precision, order kept
      parallelKey } ],                                                      // (source,sHandle,target,tHandle) unordered
})
```

- `q(v)` is the §ER3.5 quantiser (`-0 → 0`, round-half-away-from-zero).
- The key had a `router: ROUTER_VERSION` entry, to bump when a §ER3.1
  constant changed. The implementation's signature never held it: a route is
  computed, never stored, so a changed constant routes anew on the next load.
  The constant was removed with the v1 entry point (#639).
- **Every** obstacle's geometry is in the key — the whole node set, not just
  nodes incident to a given edge (crossing / shared-path cost couples them).
- **Implementation (`src/store/routeMap.ts`):** the array identities are
  checked first (free), then a `layoutSignature` — every node's `id`,
  position, measured bounds and `hidden` flag, and every orthogonal edge's id,
  endpoints, handles and waypoints, as structured JSON (never a delimiter
  join: ids are user data). Same signature ⇒ same generation, so a `select`
  change or a label edit — which hand React Flow a new `nodes` array — no
  longer rebuild the map; a move, a resize, a hide, a route toggle, a handle or
  waypoint change, or an added / removed node or edge still do. Raw (not
  quantised) values are used, which can only rebuild more often, never reuse
  wrongly.
- The signature also holds what the last passes read about each connection
  (#617 item 6, 2026-11-27):
  - whether its chip prints a unit (`showsUnit`, reported with the chip's
    size; the end-room pass, §ER15.3, reads it);
  - whether it is a Value change (`kind` `state`, `mode` `label`; the run-form
    groups, §ER15.2, read it).

  Either can change alone, at the same chip size: a chip that starts printing
  its unit, or one of two repeated Value changes made a Trigger in the
  Inspector. Before, the cached generation was then served.
- **Excluded** (current decision, correct): zoom, pan, viewport transform,
  hover, selection, keyboard focus, theme / `data-theme`, `prefers-*`, sim
  status / step / run cue, any animation frame.
- **Bézier edges are not in the key** and never trigger a recompute.

### ER3.9 Global reroute is atomic

Because the cost function couples edges (crossing / shared-path) and the routing
order is by edge id, a change to the obstacle geometry **or** the
orthogonal-edge set does **not** recompute incident edges only:

1. On any `routeMapKey` change, recompute **every** `route === "orthogonal"`
   edge, in **ascending edge-id** order, in one pass (each edge sees the routes
   already committed *in this pass* for the shared/crossing key — §ER3.4).
2. Build the complete new `Map<edgeId, { d, hitD, routeClass }>` off to the
   side.
3. **Swap it in atomically** — one render commit. A render never mixes an
   edge's stale cached route with another edge's fresh one.
4. Therefore an incremental trigger (one node moved) and a cold full recompute
   from the same `routeMapKey` produce the **identical** route map
   (ER-INV-3 / acceptance §ER12.4).

During a node drag every pointer move changes the dragged node's bounds, so
every move is a `routeMapKey` change and runs the atomic full pass — the edges
drawn mid-drag are always canonical routes; there is no separate drag-time
preview or L/Z substitute (the cost of that pass is what §ER3.1's router
budget and the per-obstacle lattice keep small). A `nodes` / `edges` change
that leaves the key unchanged — a selection, a drag flag, a label or value edit
— reuses the current generation without recomputing (§ER3.8).

---

## ER4. Manual waypoints ("handles") — the contract

A **waypoint** is stored, per edge, as an **ordered list of world-space finite
`{x, y}`**. The contract (Slice 2 builds the UI; the field exists from
`loop-revision/3`):

- **Defensive read (`§ER4-DR`).** The routing payload = `route` +
  `waypoints`. It is accepted only if `waypoints` is an **array of ≤
  `MAX_WAYPOINTS_PER_EDGE` (64)** objects, each with `x` and `y` that are
  `typeof "number"` and `Number.isFinite`. If **any** of that fails —
  over-length, a non-object entry, a non-finite / non-number coord, `route`
  not one of `"bezier"` / `"orthogonal"`, or `waypoints` present with `route
  ≠ "orthogonal"` — the reader **drops the whole routing payload for that
  edge** (`route` → absent, `waypoints` → dropped) and emits one import
  warning. The **edge itself and its `source` / `target` / handles / `flow` /
  `kind` / every other semantic field are preserved** — this is a
  routing-only quarantine, mirrors `loop-model/1` §M1 / `graphStructureIssues`.
- **`-0 → 0`.** Any `-0` coordinate is normalised to `0` at read.
- **Wire precision is kept.** A read-accepted `{x, y}` is stored **verbatim**
  at full `Number` precision — `PATH_DECIMALS` and `COORD_EPS` are *render*
  steps (§ER3.5) and never touch the stored value. Round-tripping a file must
  not perturb a waypoint coordinate.
- **Duplicate / collinear waypoints are PRESERVED on the wire.** They are user
  intent; only the *derived path* strips zero-length and collinear *segments*
  (§ER3.5). A file with `[{10,10},{10,10},{10,40}]` keeps all three points and
  renders the same path as `[{10,40}]` between the same endpoints.
- **User order preserved.** The list is used in array order; the router does
  **not** reorder or dedupe it.
- **Endpoints are never stored.** The source and target handles are the
  implicit first and last points; `waypoints` are strictly interior.
- **The router connects the spans.** It orthogonally connects
  `sourceStubEnd → waypoint[0]`, each `waypoint[k] → waypoint[k+1]`, and
  `waypoint[last] → targetStubEnd`, each span run through the same A* (with the
  span's own two ends as start/goal) so it still avoids obstacles between the
  pinned points. (This resolves the old ER-D4: **auto-fill between**, never a
  literal polyline.)
- **Waypoints are fixed on node move.** Moving a node re-routes the *spans*
  around it; the manual points do not move. (A node dragged *onto* a waypoint →
  next item.)
- **A waypoint inside an obstacle** (after `ROUTE_PAD` inflation) → the edge
  shows an **`invalid`-style cue** (the §VL3 dashed `--warning` treatment on the
  edge, a tooltip "a route point is inside a node") and the route uses the
  deterministic fallback for the affected span (route to the nearest free
  point, then to the next pinned point). The waypoint value is **kept** (not
  auto-deleted) so the user can drag it out.
  *Slice 1 status:* the `RouteResult.invalidWaypoint` flag + the
  `.route-invalid` dashed `--warning` stroke + `routeClass: 'fallback-lz'` +
  value-kept are implemented; the **per-span** "nearest free point" refinement
  and the hover tooltip land with the Slice 2 drag UI.
- **Reset route** removes **all `waypoints`**, keeps **`route` mode**. One undo
  entry.
- **Undo granularity.** Add, move (per `dragstop`), delete, and Reset are each
  **one** undo entry.
- **Revision.** `waypoints` is `loop-revision/3` **cosmetic** content: it
  appears in the canonical projection, the dirty check, and the three-way diff,
  and it is **never engine-affecting** (no `R(t)`, engine, state, or MC effect —
  ER-INV-2).

Editing UI (Slice 2): on a **selected** `orthogonal` edge, each auto segment
shows a mid-segment grab handle (drag → create a manual waypoint, snapped to the
`ROUTE_PAD` grid); each manual waypoint shows a draggable dot; dragging a
waypoint moves its two incident segments as an orthogonal pair. Desktop only —
mobile renders the file's route, no handles.

---

## ER5. `route` mode & Bézier parity

### ER5.1 Canonical form — default Bézier is the *absence* of the fields

To keep the conservative extension exact (a graph that ends up back on Bézier is
byte- and digest-identical to before it was ever re-routed):

| rule | |
|---|---|
| `route` **absent** | = Bézier. The only canonical representation of "this edge is a curve". |
| **writer** | never emits `route: "bezier"` and never emits an empty `waypoints: []`. `serialize` / the revision projection strip both. |
| **reader** | an explicit `route: "bezier"` is **normalised to absent**; `waypoints` present alongside it is **dropped** (§ER4-DR). `waypoints` is meaningful **only** with `route: "orthogonal"`. |
| **switch → Bézier** (Inspector / context action) | removes **both** `route` **and** `waypoints` from `edge.data`. One undo entry. After it, the edge's bytes / projection / digest match a never-routed edge. |
| **switch → Orthogonal** | sets `route: "orthogonal"`; `waypoints` stays whatever it was (empty until Slice 2). |

An **explicit** stored Bézier (keeping `route: "bezier"` and preserving
`waypoints` across a Bézier↔Orthogonal toggle) is **not** in scope — it would
need its own decision on why, the UI affordance, and a `loop-revision/3` field
that is no longer "absent = default". If it is ever wanted it is a separate
amendment, not a silent behaviour.

### ER5.2 Parity & opt-in

- **Per-edge `route` mode** — `"bezier"` (⇒ absent) or `"orthogonal"`. Nothing
  else about the edge changes.
- **Existing graphs are inert.** With `route` absent and no `waypoints`, an
  edge emits exactly `getBezierPath(...)` — this feature does not touch the
  bytes, the digest, the undo stack, or the render of any graph that has never
  had an edge re-routed (ER-INV-1 / -6).
- **Opt-in survives the file.** Setting `route: "orthogonal"` is **stored**
  (`loop-revision/3` cosmetic content), so it persists through reload,
  autosave, Export/Import, a Share link, and a Project revision — the reason
  option A (store nothing) is rejected. One undo entry; marks the revision
  dirty; shows in the diff as a cosmetic-tagged field change. Switching **back**
  removes the fields and returns the edge (and the file, and the digest) to the
  v2 state.
- **A global "new edges are orthogonal" default** is deferred and must never
  retroactively rewrite existing edges.
- **Everything visual is unchanged** — the direction marker, flow bead,
  reduced-motion cue, selection / focus / invalid rings, the flow chip, and the
  L2/L1/L0 behaviour all consume the `path` string; an orthogonal `path` just
  has more segments.

---

## ER6. Serialization — DECIDED: the `loop-revision/3` cosmetic contract

**Decision (Lumi, round 2):** fix the **C** wire contract now; stage the
implementation. The file stores **user intent only**, never a computed result.

- **Stored on the edge** (in `edge.data`, alongside `flow` / `resourceType`):
  - `route?: "orthogonal"` — **absent ⇒ Bézier**; the writer never emits
    `"bezier"`, the reader normalises an explicit `"bezier"` to absent (§ER5.1);
  - `waypoints?: { x: number; y: number }[]` — meaningful **only** with
    `route: "orthogonal"`; absent / `[]` ⇒ none; ≤ 64, each finite, world-space,
    **verbatim `Number` precision**, user order, duplicates / collinear points
    **kept** (§ER4 / §ER4-DR).
- **Never stored:** the computed orthogonal path, its bends, corner points, the
  `routeClass`, or any A* output. Those are recomputed from the layout every
  time (§ER3.8 / ER3.9).
- **`loop-revision/3`** ([`SEMANTICS-R3.md`](specs/SEMANTICS-R3.md), **Draft** →
  Frozen before Slice 1) fixes, precisely:
  - `route` then `waypoints` join `FIELDS_BY_KIND` for resource **and** state
    edges, **after** `resourceType`, **emitted only when non-default**
    (`route` present == `"orthogonal"`; `waypoints` non-empty). A graph with
    neither is byte- and digest-identical under the v2 *and* v3 projection —
    the **v2 conservative-extension golden** (a committed v2 file whose v3
    digest equals its v2 digest);
  - both fields tagged **cosmetic** (the 3rd `loop-revision/2` §R2-3 field tag
    beside engine / advisory — confirm the exact token in the R3 draft):
    projected, diffed, dirty-tracked, **never** `engineAffecting`, never feeds
    `nConf` on its own;
  - `waypoints` canonical form: the array **in wire order, not deduped**, each
    `{x, y}` written as `loop-expr/1`-style verbatim `String(n)` for a finite
    float64 (`-0` already normalised to `0` at read); no rounding in the
    projection (rounding is a *render* step, §ER3.5);
  - the reader's `§ER4-DR` quarantine (drop the routing payload, keep the edge)
    is a `loop-revision/3` read rule, not just an editor nicety;
  - version predicate: a graph is `loop-revision/3` iff any edge carries
    `route: "orthogonal"` or a non-empty `waypoints` (inferred from normalised
    content, never stored — same shape as the v1/v2 predicate);
  - **v1 → v2 → v3 all lift**: verify a v1/v2 file against its own projection,
    then lift to the common v3 compare model (R2-INV-style).
- **`loop-workspace` stays v1** — routing adds nothing to `SimState`, the
  restore contract, or the semantic digest. To be re-confirmed with a fixture
  in the R3 work (the same round-trip check the model layer got).
- **VL-INV / ER-INV-1** still holds: a graph that has never had an edge
  re-routed serialises and digests exactly as it does today.

Rejected: **A** (nothing stored) — an Inspector opt-in that does not survive
reload / Share / a Project revision is not a shippable user feature. **B**
(mode as one advisory field, no `waypoints`) — the field still enters the
GraphDoc, so a Frozen `loop-revision/2` that does not know about it reintroduces
the "the file changed but the dirty flag / revision diff did not" bug; and it
would force a *second* wire version when `waypoints` land. Fixing **C** once
means Slice 1 ships without a waypoint UI and Slice 2 needs no new wire
version.

---

## ER7. Invariants (ER-INV)

1. **No change without an edit.** Loading, rendering, hovering, selecting,
   focusing, zooming, or running a graph never changes an edge's stored `route`
   / `waypoints`, the GraphDoc bytes, its `loop-revision/*` digest, the
   undo/redo stacks, or the viewport. The render path (route computation) is
   strictly read-only.
2. **No semantic effect.** Re-routing an edge does not change `source` /
   `target` / `sourceHandle` / `targetHandle`, engine results, `R(t)`, state
   events, resource-type findings, Monte-Carlo output, or the timeline.
3. **Deterministic & idempotent.** The same `routeMapKey` (§ER3.8) ⇒ the same
   `Map<edgeId, {d, hitD, routeClass}>`, byte-identical, regardless of browser,
   node/edge input order, or whether it was reached incrementally or by a cold
   full recompute (§ER3.9). Includes the `fallback-lz` / `self-loop` /
   `same-side` / `degenerate` classes.
4. **Endpoints honoured.** The route begins at the source handle and ends at
   the target handle, along each handle's `Position` normal. Fan-out offsets the
   stub, not the attach point.
5. **Never fails to draw.** A boxed-in pair, a `MAX_EXPANSIONS` hit, or a
   post-round padding intrusion falls back to a deterministic L/Z
   (`routeClass: "fallback-lz"`, may overlap) rather than dropping the edge.
6. **Bézier parity.** `route` absent ⇒ the emitted `path` is exactly
   `getBezierPath(...)`; switching an edge to orthogonal and back leaves the
   edge, the GraphDoc bytes, and the `loop-revision/*` digest exactly as a
   never-routed edge (§ER5.1).

---

## ER8. Interaction

What the app offers today. The rules and details are in §ER16 (shapes and
bend points; `Inspector.tsx` `RouteField`, `RouteBends.tsx`) and, for a
connection's ends and direction, §ER18 / §ER19. None of it is reached by a
right-click: the canvas has no context menu (§ER8.1).

- **Shape** — the Inspector's **Route** select: Orthogonal / Curved / Straight
  (§ER15, §ER16.1). One undo entry. Choosing Curved or Straight drops the bend
  points.
- **Add a bend point** — on a selected Orthogonal connection, **Add bend** in
  the Inspector arms it; the next click on the line inserts one on the segment
  clicked, snapped to the grid along that segment (Alt skips grid snapping
  but keeps the point on the segment), or **Enter**
  inserts one in the middle of its longest editable segment (§ER16.2). The
  route becomes a Manual route.
- **Move a bend point** — drag its handle, or focus the handle and use the
  arrow keys (Shift for a bigger step) (§ER16.2). The route then goes through
  the bend points in order (§ER16.3). An arrow with Alt, Ctrl or ⌘ held does
  not move it, as on a node and a frame: nothing is recorded and the key keeps
  its default, such as Alt+Left for the browser's Back (#885).
- **Remove a bend point** — focus its handle and press Delete or Backspace; the
  last one removed makes the route automatic again (§ER16.2).
- **Back to the automatic route** — **Reset to automatic** in the Inspector,
  shown for a Manual route: keeps Orthogonal and drops every bend point
  (§ER16.1).
- **Keyboard** — a connection is focusable; Enter or Space selects it, and the
  Inspector shows its Route select and bend tools. Every action above has a
  keyboard path: the select, Add bend then Enter, and a focused bend handle's
  arrow keys and Delete.
- **Undo** — each of these is one history entry (§ER16.2).
- **Edit lock** — the select and the buttons are disabled (§ER16.1).
- **Phone** — the select is read-only and the bend tools are not shown; the
  connection is drawn along its stored route (§ER16.1).

### ER8.1 No context menu (correction, 2026-10-17)

The first version of this section, written before the editor of §ER16 was
built, also listed a right-click menu on a connection ("Orthogonal route" /
"Curved route", "Remove point", "Reset route"), offered only Curved and
Orthogonal, described a draggable mid-segment handle for adding points, and
called arrow-key nudging of bend points deferred. That was the design
intent of the time, not what was built: there is no right-click menu (the
canvas wires no context menu; on the phone and under the edit lock it
suppresses the browser's own menu, `Canvas.tsx` `onContextMenu`, and
elsewhere the browser's own menu shows), bend points are added with Add bend
rather than a mid-segment handle, Straight exists (§ER15), and a focused bend
handle moves with the arrow keys (v0.25.0). The list above replaces that
version and describes the currently implemented interactions.

---

## ER9. Accessibility & theming

- **Corners** use a single `--radius` token; **stroke, dash, colour, marker**
  are unchanged from §VL6 — an orthogonal resource edge is still solid
  `--edge-resource` with the resource arrow; state is still dashed.
- **Hit area** — the `edge-interaction` fat path follows the route, so the
  clickable region matches what's drawn (no invisible diagonal shortcut).
- **forced-colors** — routing is pure geometry; nothing new to override. The
  existing solid/dashed + arrow tells carry.
- **prefers-reduced-motion** — a route change (mode switch, node move) is
  **instant**; no path-morph animation in either motion mode. (Rationale: a
  moving path is exactly the kind of motion the setting asks to drop, and it
  carries no information a static frame doesn't.)
- **Contrast / zoom** — unchanged; the route is required-set at every LOD.

---

## ER10. Performance

- Route computation is **O(rulers²)** per edge worst case; rulers ≈
  2 × visible nodes. Memoised per edge on the full §ER3.8 cache key.
- `MAX_EXPANSIONS` (§ER3.1) caps an edge's A* → L/Z fallback, logged once,
  never a frame drop.
- During a node drag, incident edges use the L/Z fallback for the live
  preview; the full computation runs once on `dragstop`.
- The memo is **not** invalidated by zoom / pan / hover / selection / theme /
  a sim step / an animation frame.

---

## ER11. Decisions

| id | question | decision |
|---|---|---|
| **ER-D1** | orthogonal-only, or also 45° / hybrids? | **Decided — orthogonal only.** |
| **ER-D2** | serialization — A / B / C? | **Decided — the C wire contract, staged.** File stores `route` mode + optional `waypoints` (user intent only); computed path never stored; both tracked as **`loop-revision/3` cosmetic** content. Slice 1 = mode + auto routing; Slice 2 = waypoint UI (§ER6). |
| **ER-D3** | default mode for a *new* edge? | **Decided — `"bezier"`** (absent field ⇒ bézier). A global "new edges orthogonal" toggle is deferred and must not rewrite existing edges. |
| **ER-D4** | pinned route — auto-fill between waypoints, or literal polyline? | **Decided — auto-fill between.** The router A*-connects each `waypoint[k] → waypoint[k+1]` span (and the two end spans), so a pinned route still avoids obstacles between the pinned points (§ER4). |
| **ER-D5** | router constants | **Decided as fixed values** in §ER3.1 (`ROUTE_PAD 12`, `ROUTE_STUB 16`, `BEND_COST 20`, `PARALLEL_GAP 10`, `CORNER_R 6`, `COORD_EPS 1e-3`, `PATH_DECIMALS 2`, `MAX_EXPANSIONS 20000`, `MAX_WAYPOINTS_PER_EDGE 64`). Not per-graph tunable. There is no router version constant (`ROUTER_VERSION` and `SELF_LOOP` were removed with the v1 entry point, #639): a route is never stored, so a changed constant routes anew. |
| **ER-D6** | cost / tie-break order | **Decided** — length → bends → backtrack → shared/crossing → geometry (flattened point list) → edge id; total, no residual ties (§ER3.4). |
| **ER-D7** | ruler generation + numeric normalisation | **Decided** — obstacle inflated edges + stub-end coords + wide-channel midpoints; quantise to `COORD_EPS`, sort, dedupe; float64 everywhere else, negatives/fractions fine (§ER3.3). |
| **ER-D8** | endpoint-node obstacle exception + stub length | **Decided** — the edge's own source/target nodes are not obstacles for it; a fixed `ROUTE_STUB` (16) perpendicular exit/entry, clamped shorter (never longer) if it lands in another obstacle (§ER3.2). |
| **ER-D9** | self-loop, same-side handles, fully blocked, overlapping obstacles, degenerate endpoints | **Decided** — deterministic non-A* routes for each (§ER3.6); obstacle set is a union of rectangles (§ER3.2). |
| **ER-D10** | zero-length segments + consecutive collinear points | **Decided** — dropped in the post-process pass within `COORD_EPS` (§ER3.5); the route is the minimal point list for its shape. |
| **ER-D11** | parallel-edge fan-out order | **Decided — by edge `id`** (string compare), so it is independent of insertion / paint order; the set includes reversed pairs (§ER3.7). |
| **ER-D12** | recompute triggers + cache key | **Decided** — the canonical `routeMapKey` in §ER3.8; never zoom / pan / hover / select / focus / theme / sim / animation; a previous route is **not** an input. |
| **ER-D13** | manual-waypoint contract | **Decided** — §ER4: world-space finite `{x,y}`, user order, endpoints excluded, auto-fill between, fixed on node move, in-obstacle ⇒ `invalid` cue + fallback (value kept), Reset clears waypoints only, one undo entry per add/move/delete/Reset, cosmetic revision content, no engine effect. |
| **ER-D14** | mobile | **Decided — render the file's route as-authored;** no route-editing handles. |
| **ER-D15** | pixel matrix | **Decided** — the Visual Refresh matrix fixture stays bézier; add a **separate** small orthogonal-route fixture with its own committed frames. |
| **ER-D16** | canonical form of default Bézier | **Decided (§ER5.1)** — `route` absent = Bézier; writer never emits `"bezier"` or `waypoints: []`; reader normalises explicit `"bezier"` → absent and drops a stray `waypoints`; switch → Bézier removes **both** fields; `waypoints` valid only with `route: "orthogonal"`. Explicit-Bézier-with-waypoint-preservation is a **separate** amendment if ever wanted. |
| **ER-D17** | waypoint defensive limits | **Decided (§ER4-DR)** — `MAX_WAYPOINTS_PER_EDGE = 64`; over-length / non-object / non-finite / bad `route` / `waypoints`-without-orthogonal ⇒ **drop the routing payload only + one warning**, keep the edge and every semantic field; `-0 → 0`; wire coords kept at full `Number` precision (only the derived path gets `PATH_DECIMALS`); duplicate / collinear waypoints **preserved on the wire**, stripped only from the derived path. |
| **ER-D18** | global reroute atomicity | **Decided (§ER3.9)** — any `routeMapKey` change recomputes **all** `orthogonal` edges in ascending edge-id order in one pass, then swaps the full route map in atomically. A render never mixes an edge's stale route with another's fresh one; incremental == cold full recompute. |
| **ER-D19** | numeric & failure normalisation | **Decided (§ER3.5 / ER3.6)** — `q(v)` round-half-**away-from-zero** (symmetric about 0), `-0 → 0` on every write/compare, `<`-tie → smaller signed value then `x` then `y` then edge id, a final post-round padding re-check (nudge once, else L/Z), `MAX_EXPANSIONS` / re-check failure ⇒ `routeClass: "fallback-lz"` (deterministic L/Z, same `d` for same input), one dev `console.warn` per edge id per session. |
| **ER-D20** | `routeClass` on the edge | **Decided** — `orthogonal` / `self-loop` / `same-side` / `fallback-lz` / `degenerate` exposed as `data-route-class` for the E2E; **not** stored in the GraphDoc. |

Open (not blocking Slice 1): a global "new edges orthogonal" toggle;
arrow-key waypoint nudging; whether the flow chip needs its own offset beyond
riding the route midpoint (leaning: no).

---

## ER12. Acceptance / E2E

Machine-checkable, mirroring the Visual Refresh specs.

**Bézier parity & invariants**
1. Load every `examples/**` graph, render, pan / zoom / run; serialized
   GraphDoc + `loop-revision/*` digest + `canUndo` byte-identical to before;
   every edge `path` `d` equals `getBezierPath(...)`. (ER-INV-1 / -6.)
2. Switch an edge to `orthogonal`, then back; one undo entry each way; digest
   changes on switch (cosmetic field) and returns exactly on switch-back;
   engine pool series / `R(t)` / state events / resource findings / MC digest
   **unchanged** throughout. (ER-INV-2.)

**Determinism**
3. A fixture with obstacles; an orthogonal edge's `path` `d` **and**
   `edge-interaction` `d` are byte-identical across two fresh loads, after
   hover / select / focus / zoom / pan / theme toggle / a sim step, and with
   the node array and the edge array **reversed** on input. (ER-INV-3.)
4. Two graphs identical up to node/edge insertion order route every edge
   identically (edge-id ordering, §ER3.7 / ER3.4-5).
5. Coordinates: a fixture with negative and fractional node positions routes
   without NaN and its `d` matches a committed golden.

**Geometry**
6. No route segment intersects an inflated non-endpoint obstacle box (assert
   geometrically); the edge's own endpoint nodes are exempt.
7. First point == source handle, last == target handle; first/last segments
   axis-aligned along the handle `Position`; the direction marker orients along
   the last segment. (ER-INV-4.)
8. Special cases: a self-loop, a same-side pair, and a fully-boxed-in pair each
   draw a non-empty `d` (deterministic golden per case); the boxed-in one is
   the documented L/Z. (ER-INV-5.)
9. Post-process: a fixture that would produce a zero-length segment / three
   collinear path points yields the minimal point list (assert point count);
   a `-0` node position and its `+0` twin produce the **same** `d`.
9a. **Atomicity** (§ER3.9) — move one node; the resulting route map equals a
    cold full recompute from the same `routeMapKey`, for **every** orthogonal
    edge (not just incident ones). No render frame shows a mixed old/new map.
9b. **`fallback-lz` determinism** — the boxed-in / `MAX_EXPANSIONS` fixture's
    `d` and `edge-interaction` `d` are byte-identical across two loads and with
    inputs reversed; `data-route-class="fallback-lz"`.

**Wire / canonical form**
10. **Default round-trip** — set an edge to `orthogonal`, then back to
    `Curved`; `edge.data` has **no** `route` and **no** `waypoints`; the
    serialized GraphDoc and the `loop-revision/*` digest equal the pre-edit
    bytes exactly (ER-D16).
11. **Writer** never emits `route: "bezier"` or `waypoints: []`; a file
    containing an explicit `route: "bezier"` reads back with the field absent;
    a file with `waypoints` but `route ≠ "orthogonal"` reads back with
    `waypoints` dropped + a warning (ER-D16 / §ER4-DR).
12. **Defensive read** — a file with a 5000-entry `waypoints`, or a non-object
    entry, or a `NaN` coord: the routing payload is dropped with **one**
    warning; the edge, its `source` / `target` / handles / `flow` / `kind` are
    intact; import still succeeds (ER-D17).
13. **Precision** — an accepted `waypoints` coordinate round-trips
    `Import → Export` **byte-identical** (no `PATH_DECIMALS` on the wire);
    duplicate / collinear waypoints survive the round-trip and render the same
    path as the deduped list.

**Parallel edges**
14. K = 3 edges between one ordered pair ⇒ 3 distinct routes, none overlapping
    along their shared span; swapping two of the three edge ids swaps their
    offsets (order is by id, not array position); a reversed `B→A` sibling
    shares the fan-out set.

**Waypoints (Slice 2)**
15. Add / move / delete / Reset are one undo entry each; `waypoints` appears in
    the three-way diff as a **cosmetic** change and never sets
    `engineAffecting` / `advisoryAffecting`. A **divergent conflict** on it is
    still counted in `nConf` (`SEMANTICS-R3.md` §ER6 — revision conflicts to
    resolve before a whole Apply, exactly like a `label` rename), so a whole
    Apply cannot silently discard the user's manual routing.
16. A waypoint dragged inside a node shows the `invalid` edge cue, the value is
    kept, and the affected span uses the fallback; dragging it out clears the
    cue. Moving a node leaves the waypoints fixed and re-routes the spans.
17. `loop-workspace/1` round-trip: step, Export a Workspace, re-Import — the
    `route` / `waypoints` come from the GraphDoc (not `SimState`), the run
    state restores, nothing about routing is in the workspace payload.

**Accessibility / platform**
18. `forced-colors: active` and `prefers-reduced-motion: reduce` — a mode
    switch is instant (no path-morph); solid-vs-dashed + the direction marker
    survive; the fat hit path follows the route.
19. Mobile: a file with an orthogonal edge renders that route; no
    route-editing handles; no horizontal document scroll.
20. Perf guard: a fixture above `MAX_EXPANSIONS` falls back to L/Z, logs once,
    no dropped frame; the memo is not invalidated by zoom / select / hover.

---

## ER13. Scope boundary

- This is **edge geometry only** — it composes with, and does not re-open, the
  v0.6.0 Canvas Visual Refresh (edge *class / direction / cues*, zoom LOD,
  reduced-motion, forced-colors, the pixel matrix).
- **Scenario Compare is a different project** — comparing *run results* across
  Parameter combinations (save format, run budget, comparison basis, chart
  semantics). Nothing here touches it.
- **No node re-layout.** Routing steps edges around nodes where they *are*; it
  never moves a node.

---

## ER14. The guarded router (issue #344 step 2, v0.25.0)

Diagram Readability (`docs/diagram-layout.md`) makes the orthogonal route the
default for new and migrated connections and replaces the router behind
`route: "orthogonal"` with a guarded one. The wire contract of §ER6 is
unchanged: `route` absent is still a Bézier, `waypoints` are still meaningful
only with `orthogonal`.

### ER14.1 Route meaning and the migration

- `route` absent = Bézier, everywhere, as before. Nothing reinterprets it.
- A revision or proposal payload keeps its bytes, its digests AND its drawing:
  an absent `route` there is drawn as a Bézier.
- A pre-grid document (`layoutVersion` < 1) keeps an absent `route` too: it
  opens as written and its connections stay Béziers (owner's decision,
  2026-12-02, #645, §DL2.8). Until #645 its one-time layout migration wrote
  `route: "orthogonal"` on every connection without a `route`. Tidy to grid
  never writes a route.
- A new connection is created with `route: "orthogonal"`.
- `orthogonal` without `waypoints` = **Auto** (the guarded route);
  with `waypoints` = **Manual** (routed through them).
- Bundled Templates and modules are not migrated; step 4 re-places them.

### ER14.2 No node fill is ever crossed

`computeGuardedRoute` (`orthogonalRoute.ts`) runs the §ER3 search with:

- **own end nodes as obstacles** — a route leaves its port along the port
  normal to a stub `ROUTE_STUB` beyond its own box (shorter, half the gap, when
  another node — or the connection's own other end — is nearer) and enters its
  target the same way; only those two stubs may run inside the connection's
  own nodes. Two end nodes facing each other closer than two stubs are joined
  by one straight line (2026-10-20: a full stub used to end inside the other
  node, and the line stopped at the source's stub);
- **the clearance ladder** `GUARD_PADS` (12, 6, 2, 0 px) — a failed search is
  retried with less clearance (`routeClass` `tight` below 12);
- **the outer corridor** — then rulers `OUTER_MARGIN` outside the bounding box
  of every node, both stubs and every waypoint, with a larger budget (`outer`);
- **`blocked`** — the one case no route can avoid: another node covers a port
  or a stub. The route avoids every node except the covering one. Where even
  that finds nothing (the two end nodes touch or overlap), it is the direct L
  from port to port: a line always reaches both of its ends. The route has one
  search budget, `BLOCKED_EXPANSIONS` (20,000 expansions; #421, 2026-11-01 —
  it had none), shared by all its segments (stub to waypoint to … to stub); a
  route that spends it ends the same way, the direct L, marked
  `blockedFallback` (`blockedExpansionsUsed` says what it spent). The
  provisional map's `PROVISIONAL_MS` is checked between routes, so this bounds
  one route's search, not a strict 5 ms (measured on the MMO template: a
  blocked route took at most 13,517 expansions, about 20 ms on the dev build).

Every candidate is checked before it is returned: between the stubs no segment
enters a node fill (own end nodes included), and the stubs enter no other node.
There is no cost-based crossing and no plain L / Z: a route that would cross is
never drawn. A waypoint inside a node fill keeps its value and the §ER4 cue but
is not routed through. The v1 entry point `computeOrthogonalRoute`, which the
app no longer called, was removed in #639 with its golden, differential and
unit tests; the path-number and degenerate-input properties they held are
checked on the guarded router in `guardedRoute.test.ts`.

### ER14.3 Shared trunks and labels

- Edges are routed in id order. Each placed route's segments are indexed by
  ruler line; an **unrelated** edge (sharing neither its source port nor its
  target port) pays `TRUNK_COST` per px it runs along one and `CROSS_COST` per
  crossing. The result never depends on input order.
- **A port fan** (Lumi, 2026-10-09): connections of exactly the same port share
  only that port's stub, `ROUTE_STUB` (16 px) beyond the node box, in the same
  direction; past it there is no line-on-line overlap at all.
  - Which connections form one fan (share note 54, Lumi 2026-10-15): for a
    RESOURCE port, the node, the handle id AND the face — the same `out` on the
    bottom and on the right face are two stubs in two places, two fans. A
    STATE port is grouped by face too (Lumi, 2026-10-24): three state lines
    reaching one node on its left, top and right faces are three ports, so none
    of them gets a third of a stub and a branch turned toward another face —
    the steps and hooks the gacha Templates showed into Pulls made, and the
    short drops out of each result's state port. The one exception keeps the
    reason the state half had waited for (share note 54): on a node where some
    face carries an arriving AND a leaving state connection (they meet at that
    face's one anchor), the node's state ports keep one fan per handle across
    its faces, as before, so the two are not drawn together past the stub (the
    3-zone gacha's Pity top and Roll — forced, owed bottom). A resource `in` and
    `out` are never one fan, even where a face puts them on one anchor. The
    same key decides
    the sibling relation while routing: a sibling's route is cut at the shared
    stub (not charged there) and offered as lanes, anything else is an
    ordinary obstacle — so two resource lines on two faces of one handle no
    longer excuse each other's stub, and the `fanOverlaps` check compares fan
    siblings only. Still counted per node and handle id, as before: the port
    use behind "no label on a shared stub", a route's exemption from its own
    ports' reserved stubs, and the parallel sets.
  - Each member gets its own **branch point** inside the stub. The members are
    sorted by where their route goes next from the port, across the stub —
    the stored bend point next to that end when the connection has bend
    points, else its far end — then by edge id; members on the negative side
    leave toward it, members on the positive side toward that one, at most one
    (the lowest id among those level with the port) goes straight on, and
    other level members alternate sides. Within a side the member reaching
    furthest out branches nearest the node, so siblings never cross; members
    on opposite sides may share an offset. The offsets split the 16 px evenly.
    The router fixes the first move after the branch (and, at a target fan,
    the move into it).
    - **Bend points next to the port** (2026-10-24): a line whose bend point
      next to the port is on the port's line now goes straight on to it,
      instead of being sent aside by its far end and stepping back (the pickup
      gacha's SR result → Pulls made, `v_sr_pull`, and Off-pickup SSR → Pickup
      owed, `v_off_owed`: 5 → 3 corners, the bend point back on the drawn
      line). When that would put two or more members level with the port —
      bend points sharing a trunk down the port's line, as the gacha
      Templates' Roll and SSR result fans do — only one could go straight, so
      the far ends decide, as before.
    - When the member going straight on reaches its bend point past the stub
      and comes from one side, the members branching toward that side branch
      nearer the node, so their first leg keeps `PARALLEL_GAP` from the row of
      that bend point; never so that a target branch goes under `ARROW_ROOM`,
      and not one already under it. (Without this, `v_ssr_pull` turned in 4 px
      beside `v_sr_pull`'s last approach.)
    - **A connection without bend points can still move:** its own slot is
      measured from its far end as before, but a sibling's bend points change
      the fan it shares — which member goes straight, and so its own branch
      length or lane (the pickup gacha's `v_ssr_pull`: branch 8 → 10 px from
      the node; `v_pickup_owed`: its lane 6 px aside, the same corners). A
      fan whose members have no bend points is laid out as before.
  - Every end's stub and every branch's first leg are **reserved** before any
    route: another route pays `FAN_COST` per px to run along them (a route's
    own ports' stubs excepted), so neither a later sibling nor an earlier
    unrelated route takes them. Past the branch, running along a sibling also
    costs `FAN_COST`, and the sibling's lines ± `PARALLEL_GAP` are offered as
    lanes.
  - If obstacles block a branch, the route is found without it, drawn on the
    outer corridor when needed, and listed in `routeDiagnostics().fanBlocked`;
    `fanOverlaps` lists any pair that still runs together past the stub. Both
    are reported, never hidden.
  - No label sits on a shared stub. A selected connection's underlay runs
    alone from its branch on. A parallel set (the same two ports) keeps its own
    offset (§ER3.7).
  - Measured (every connection routed): Early MMO 0 fan overlaps (a port with
    17 connections included), the 3-zone gacha 0; 0 `fanBlocked`.
  - **A bend point on the source port's own stub** (2026-10-24): when the
    first stored bend point lies on the source stub — on the port's line, past
    the port, no further than the stub's end — the stub ends there and the line
    leaves the port straight to it. Without this, the first span had to leave
    the stub's end in the port's direction and could reach a point behind it
    only by stepping aside and coming back (the standard gacha's `=0` line out
    of SSR result climbed 16 px and crossed the forced-SSR line). Not at a
    fan's port, whose branch points are shared.
  - **A bend point on the target port's own stub, nearer the port than the
    arrowhead** (2026-10-24): at the target the drawn last run carries the
    arrowhead, which `EdgeMarkers.tsx` draws `ARROW_ROOM` (8 px) wide and high
    from the same constant. When the last stored bend point lies on the target
    stub less than `ARROW_ROOM` from the port, turning in at it would leave a
    shorter last run (the General gacha's SR result → Pulls made, `e_sr_pull`:
    its point 4 px above the top port drew a 4 px run, the arrowhead overlapping
    the corner, read as coming in from the side). The point is passed on the
    stub instead: the last span runs to the stub's end without coming back
    along the stub, and the stub runs through the point into the port. The
    point keeps its value and stays on the drawn line. Not at a fan's port.
    - **The price, a constraint conflict:** a point reached across the port's
      line that close to the port cannot be a corner and leave the arrowhead
      its room, so the line steps up to the stub's end before it turns in —
      two corners more (`e_sr_pull`: a 9.5 px step, 3 → 5 corners). The
      arrival is clearer; the line is not smoother.
    - A point on the target stub at least `ARROW_ROOM` from the port is still
      where the line turns in.
    - **The corner into the last run** is rounded no more than leaves
      `ARROW_ROOM` of that run straight (`pointsToPath` in the guarded
      router; the v1 core stays as pinned). Only that corner, and only when
      the run is long enough to be rounded (12 px or more) but shorter than
      `ARROW_ROOM` + `CORNER_R`: an outside name can halve the free gap and cut
      the stub, so `e_sr_pull`'s 13.5 px run kept only 7.5 px straight after a
      6 px corner; it keeps 8 now (radius 5.5). Every other corner, and an
      arrival corner with room, keeps the full radius. A last run shorter
      than `ARROW_ROOM` cannot be given the room by rounding and is drawn as
      before (a fan branch of 16/3 or 16/4 px, a stub cut under 8 px).
    - Checked on the drawn line (`points`), not on the internal stub
      (`stubs[2]`): `simplify` drops a fold back along a stub, so a stub kept
      inside the router can still be drawn short.
  - **Known, not fixed** (recorded 2026-10-24; separate follow-ups):
    - The search adds the bend cost to the pick order (`f`) but not to the
      choice between two ways into one lattice point, which compares `g`
      (length, run-along and crossing surcharges) and counts bends only on a
      tie. So a route with more bends can win when its `g` is lower: the pickup
      gacha's SSR result → Pulls made (`v_ssr_pull`) takes a detour of 5
      bends (`g` 847, `g` + bends × `BEND_COST` = 947) over its earlier route
      of 3 (`g` 867, 927), which is still valid at the same clearance and
      would score lower. The earlier route's `g` rose by 28 when the state
      fan was grouped by face: the right-face line to SSR count stopped being
      its sibling, so crossing it is charged now.
    - A node whose four faces all carry a connection puts its outside name
      below (`nameFaceFor`), on its bottom port's line, and the router keeps
      every line clear of every name, its own node's included — so a line
      leaving that bottom port goes round the name (the gacha Templates'
      result → count lines). The state-fan and stub rules above do not touch
      it; moving the name beside the line is a separate design.
    - `simplify` drops every collinear point, a reversal included, so a route
      that runs out and comes back along the same line is drawn without the
      fold. Most are 1–4 px at a source stub's end and harmless; at a stored
      bend point the point is left off the drawn line (the gacha Templates' Roll
      and SSR result fans, whose members share a first bend point on the port's
      line). Keeping reversals would draw every such fold as a spur, so
      `simplify` is not changed; folds are to be prevented in the search.
    - A target fan with three or four members on one side splits the stub into
      16/3 or 16/4 px branches, shorter than `ARROW_ROOM` (the 3-zone gacha,
      Early MMO; connections without bend points).
    - At the pickup gacha's Pulls made top, after the bend-point slots: the
      SSR result line (`v_ssr_pull`) still comes down on its detour (the
      search item above) and runs 8 px beside `v_sr_pull`'s last run for
      about 10 px before it turns into its branch. That closeness comes from
      the detour's lane, not from the branch spacing; it is not fixed here.
- The judge (survey and collision check) keeps the same-port trunk as an
  informational count; unrelated line-on-line overlap is a failure.
- A label takes the first free slot on its own route — the midpoint, then 0.4,
  0.6, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8 of its length — clear of every node box
  (2 px margin) and every label already placed; the midpoint when none is free.
- A label also keeps off its own connection's STORED bend points
  (`waypoints`): a `BEND_LABEL_BOX` (16 px) square on each, the 12 px bend
  marker plus 2 px, in the first two passes (clear of everything, then clear of
  nodes and labels). The bend markers are drawn there while the connection is
  selected; the rule holds whether it is selected or not, so a selection never
  moves the label. The last-resort passes ignore the bends, so a line with no
  slot clear of them still has its label, possibly over a bend: the overlap is
  avoided where a slot allows, not ruled out (share notes 50 and 52).
- Then up to `LABEL_ROUNDS` (2) guarded rounds: an edge whose route runs
  through other edges' labels is routed again with those labels as soft
  obstacles (`guardedRouteSteps` with `softPad`: one rung of `SOFT_PADS` — 12, then 6 px —
  per step, each with the budget `SOFT_EXPANSIONS`), kept only when it crosses
  fewer of them, crosses no more of every placed label than the old route
  did, and is not a lower rung; otherwise the edge keeps its route. A detour
  that is not kept and newly crosses other labels is routed once more on that
  rung with those labels soft too, and judged the same way (#617 item 4).
  - Why both conditions: counting only the labels the old route crossed let a
    route trade one crossing for two (MMO, the banner zones). Requiring fewer
    of every placed label instead also refused the one-for-one swaps, which
    move the crossing to a label whose own route then gets its round: MMO's
    final layout went from 43 route × chip crossings to 46. With a swap
    allowed and the second try it ends at 39 (2026-11-27, every Template
    measured; `routeMap.labelGeometry.test.ts` pins the counts).
  - `routeDiagnostics().runForm.labelRounds` records every decision: the
    labels the old route crossed, how many of those and of every placed label
    the detour crosses, and the outcome.
- Whether a line meets a box is the line's own test: each segment is clipped
  to the box's open interior. For a horizontal or vertical segment that is its
  bounding box's answer; a diagonal one, a Straight connection's, is judged by
  the line, not by its bounding box (#617 item 1).
- A chip beside its line is stored by its near edge (§ER15.2); every pass
  that takes its box builds it with `besideBox` from that point and its side,
  never as a box centred on it (#617 item 3).
- Label sizes are the labels' REST sizes (shown, not selected, no run value),
  reported by the rendered labels; the last known size stays while a label is
  hidden by zoom. A run, a selection or a zoom never moves a route.

### ER14.4 Failures are reported, never hidden

`routeDiagnostics()` returns, for the last full generation, how many routes each
rung produced and every edge drawn `outer` or `blocked`; the collision check of
step 6 reads it. In a development build each such edge is warned once.

### ER14.5 Cost: a provisional map at once, the full generation in slices

Lumi, 2026-10-09: no pause at the drop, no long main-thread task.

- A map is cached on the layout signature (§ER3.8, label sizes included).
- A layout change shows a **provisional** map at once: the last full generation
  with only the routes the change touches routed again — new or changed edges,
  edges incident to a moved or resized node, edges whose route now runs into a
  moved node — incident ones first, within `PROVISIONAL_MS` (5 ms, budgeted by
  the longest route so far; an edge with no route at all is always routed).
- The **full generation** for the new layout then runs as a job, in id order,
  in slices of about `SLICE_MS` (8 ms; another step is started in a slice only
  when the last step's length still fits, `sliceTakesAnotherStep`), each slice
  its own task, so input and frames run in between.
  - Until 2026-11-27 the check used the job's slowest step so far, which never
    decays: once one step took more than 8 ms, every later slice ran one step.
    The Early MMO ran its 1,158 steps in 1,159 slices (#617 item 2).
  - Measured on 2026-11-27 (development build, 1440 × 900, 7 runs each): the
    Early MMO runs in 236 slices instead of 1,159 (median). The job finishes in
    1,740 ms instead of 1,887 and the Template settles in 3,315 ms instead of
    3,688.
  - The trade-off is a longer slice. A slice may now start a step after up to
    8 ms minus the last step, and that step can be longer: the Early MMO's
    longest slice is 13.3 ms instead of 11.1 at the median, 15.0 ms at most.
    On the other Templates (5 runs each) the longest slice rose by 1 to 4 ms
    at the median and their times stayed within their run-to-run spread.
  - These are measured durations, not a frame budget; a slice under a frame's
    length does not by itself keep frames on time.
  - `routeDiagnostics().job` reports the committed job's slices, steps, the
    longest slice and step, the slices' own time (`busyMs`) and the time from
    its start to its commit (`totalMs`). A single search is itself a step sequence: the A* search pauses
  every `SEARCH_SLICE` (1,024) expansions, so no step is longer than a slice;
  the synchronous router drains the same steps, so its result is unchanged. It is committed in one swap when complete; a partial map is never
  drawn. A newer layout, or a drag starting, cancels a running job; a cancelled
  job never commits. Diagnostics and development warnings are settled on the
  committed generation only.
- During a node, selection or frame drag (`beginLiveLayout` … `endLiveLayout`)
  only provisional maps are shown; the drop starts the job.
- **A cold start** (a document opened, or another document: most routed edges
  new) runs the same sliced job. Until it commits, no routed edge and no label
  of one is drawn — never a temporary path; only an invisible, off-canvas copy
  of each label is rendered so its rest size reaches the router first. The
  canvas carries `aria-busy` while any routed edge waits. The last
  `GENERATIONS_KEPT` (4) committed generations are kept by signature, so a
  layout seen again (undo, redo, the same document reopened) is shown at once;
  a newer document cancels the job.
- Only a run without a task scheduler (unit tests, the offline judge) computes
  the full generation at once — the same steps, so the committed map is
  byte-identical to the synchronous one (`__syncFullGeneration`).
- Acceptance (Lumi's criteria; Early MMO, every connection routed):
  - production build: drag p95 16.8 ms (≤ 20), max frame 17.4 ms, 0 long tasks
    during the drag and the drop; the 3-zone gacha 16.9 ms, 0;
  - routing-owned work (development build, where it is instrumented): the
    largest slice 6.9 ms on the cold load and 10 ms at the drop, the longest
    step 6.9 ms, the provisional map at most 6 ms (≤ 10); no routing task of
    50 ms or more. These are the 2026-10 figures, under the old slice check;
    for the cold load under the current one, see the slice check above;
  - the committed map equals the synchronous generation byte for byte; 0
    cancelled generations committed.
  - Not routing: the document mount (~145 ms in production) and the node press
    (51–100 ms on a development build) are long tasks with no routing at all
    (the curves-only control shows them too). Out of scope for #344.

### ER14.6 Invariants that change

- ER-INV-5 "never fails to draw" now draws without crossing: the L / Z fallback
  is replaced by the ladder, the outer corridor and `blocked`.
- ER-INV-6 Bézier parity still holds for `route` absent.
- ER-INV-3 holds at rest; during a live gesture the map is incremental by design.

## ER15. Curved and Straight connections (issue #344 step 3, v0.25.0)

`SEMANTICS-R10.md` adds `route: "straight"`. The four shapes and their stored
form are in §R10-0; `docs/diagram-layout.md` §DL4 is the product rule.

- **Straight** is drawn as one straight segment between the two port anchors
  React Flow gives the edge (`M sx,sy L tx,ty`). **Curved** is unchanged: React
  Flow's Bézier, byte for byte (ER-INV-6).
- Neither is routed: the user chose to give up obstacle avoidance. A Curved or
  Straight connection never changes any route (the router does not see it).
- **Their labels are placed**, not left at the middle. The route map samples
  each line from its own port anchors (`freeLine.ts`: the straight segment, or
  the Bézier with React Flow's control points, 24 segments) and gives the label
  the first slot of `LABEL_SLOTS` that is clear of every node, every label
  already placed and every other line (routed, Curved or Straight); failing
  that, clear of nodes and labels; the middle last — the same rule as a routed
  label (§ER14.3).
- Order: the routed labels first, exactly as before (they also keep off Curved
  and Straight lines), then the Curved and Straight labels in id order. A
  document with only orthogonal connections gets a byte-identical generation.
- A slot is stored as a fraction of the line's length; `LoopEdge` puts the
  label at that fraction of the line it draws, so the label sits on the drawn
  curve even where React Flow's anchors differ from the map's by a pixel.
- A label whose slot is not known yet (its size not measured, or the first
  generation of a document still running) is rendered hidden and measured,
  never shown in a temporary place; the canvas is `aria-busy` while a measured
  label waits (§ER14.5). The provisional map re-places only the labels of the
  Curved and Straight edges that are new, changed or incident to a moved node.

### ER15.1 Records keep their recorded label places (Lumi, 2026-10-10)

- A revision or proposal whose header declares semantics before
  `loop-revision/10` (no `semantics` key, or an earlier one — `SEMANTICS-R10.md`
  §R10-6; the edges are never inspected for this) opens with `recordLabels`:
  its Curved labels sit at the
  Bézier middle, where they were when it was recorded, and the route map places
  no Curved / Straight label and keeps no label off their lines — so the routed
  edges get the generation they had before step 3. A record's Review, which is
  drawn on that same canvas, keeps its visual reference too.
- Ordinary documents, Templates, share links and `/10` records use the free
  slots of §ER15.
- The first shape or bend-point edit, or Tidy to grid (even on a record
  already on the grid), ends the rule for that document, inside the same undo
  entry: undoing it brings the record's label places back.
- The autosaved Project header carries the rule as `labelLayoutVersion` (0 the
  record's, 1 current; absent in an older header reads as 0), so a reload
  restores it. An ordinary document has no Project header and follows the
  layout migration contract; `layoutVersion` means the layout migration only.

### ER15.2 Repeated Value change groups: room for the run form (2026-10-21)

**The problem.** A *repeated Value change group* is two or more Value changes
with the same ends and stored handles (`repeatedChangeGroups`,
`src/model/endMove.ts`, the same rule as "already connected").
- Drawing, an end move and a kind change all refuse to make one. A document may
  still hold one: an opened file, an engine fixture, a record.
- In a run each chip of the group can grow: a Δ row, a clamp note.
- Labels are placed by their rest size (§ER14.3), so two chips of a group grew
  into each other and hid the applied change.

**What is placed.** A last step of the full generation re-places **only the
labels of these groups**, after every route, every other label and the guarded
rounds are final. No line and no other label moves (checked before / after on
the Templates and the MMO document: identical).

**The run form.** Each label that can grow reports its **run form** as well as
its rest size.
- What it is: the rendered border box at the largest the chip can grow to,
  measured from an off-screen copy in the current language.
  - A Value change: set value, Δ row and clamp note, every row filled past the
    chip's width cap.
  - A Trigger: its blocked note too.
- Why that is the bound: the chip is `max-width: 160px` with `nowrap` and an
  ellipsis, and `box-sizing: border-box`. So no number of digits, sign, decimal
  or language makes it larger, and a longer number is cut.
- Today a Value change's run form is 160 × 43 flow px.
- Only this step reads it. Routes and rest places never do.

**Rules.** A member's run-form box must be clear of:
- every node box and outside name (plus the label margin);
- every other label, at the size it can grow to;
- every other line, the shared stubs and its own bend points;
- `RUN_FORM_MARGIN` (4 px, the light chip shadow) around it all.

Candidates, in order:
1. **On its line**, at the usual slots.
2. **Beside it.** Slots 0.15–0.85 in 0.025 steps, nearest the middle first, at
   gaps of 8 / 16 / 28 / 44 px, the side away from a sibling's own line first.
   - The chip **hangs from its near edge** and grows away from the line.
   - A **leader** joins it to the line: a thin neutral tick and a dot. It has
     no marker and no run signal, takes no pointer events, and crosses no other
     line.

The place is chosen at rest. A run reads the same map, so nothing moves.

**No safe spot.**
- A member with no safe spot keeps its place, and the room it can take there
  is kept clear by the others.
- A group none of whose members can move is left exactly as it was.
- Unresolved members are **reported, not hidden**:
  `routeDiagnostics().runForm.unresolved` (development diagnostics only; the
  user sees nothing new). Example: `examples/state-verification.json`'s
  `m_tank_sub`.
- Placing by the rest size is not counted as solved.

**Limits.**
- Members **drawn on one curve** (Curved, same ports) get room apart, but
  nothing tells their lines apart: only their text, the Inspector and hover /
  selection do.
- The step runs in the full generation only. A provisional map during a drag
  keeps the last full generation's places for what it does not redo.

### ER15.3 A chip with a unit leaves its line's ends showing (#500, 2026-11-06)

A chip with a unit (SEMANTICS-M4.md §M4-11) is wider than the number it replaced.
On a short line it covered the arrow, so the reader lost the line's direction.
Measured on the desalination document: 5 of its 41 lines kept less than 10 flow
px at the target end, where the number alone had covered 1.

**What is placed.** A last step of the full generation, after §ER15.2, looks at
each chip that prints a unit. A chip that leaves less than `LABEL_END_ROOM`
(14 flow px: the arrow and a little line) at either end of its own line moves:
- first to a slot on its line that leaves both ends;
- then beside its line, as §ER15.2 hangs a chip, with the same gaps, leader and
  side rules. It is clear of every node box and outside name, every other label,
  every other line and the shared stubs, with `RUN_FORM_MARGIN` around it.

No line and no other label moves. A chip with no such spot stays where it is, and
is reported in `routeDiagnostics().runForm.endRoom`.

**Only a chip that prints a unit.** The chip reports this with its size, so the
router and the screen cannot disagree: a `unit` key alone moves nothing. A chip
that prints no unit keeps today's place, whether its line names no unit, a unit
the kind no longer has, or a unit on a flow that is not a plain decimal. So a
document with no printed unit is unchanged. A short line with a long plain number
can still cover its arrow, as it always could. A record keeps its recorded places
(§ER15.1).

**Limits.** As in §ER15.2, the step runs in the full generation only.

## ER16. Shapes and bend points in the editor (issue #344 step 3, v0.25.0)

### ER16.1 The Inspector

- **Route**: Orthogonal / Curved / Straight. Under Orthogonal it says
  *Automatic route* or, with bend points, *Manual route*.
- **Add bend** (a toggle) and, for a Manual route, **Reset to automatic**
  (keeps `orthogonal`, drops every bend point).
- Switching to Curved or Straight drops the bend points (R10-INV-3). Changing a
  connection's kind (resource / state) keeps its shape and bend points.
- Under the edit lock the select and the buttons are disabled by the
  Inspector's fieldset; on the phone the select is read-only (the sheet's
  fieldset) and the bend tools are not rendered at all.

### ER16.2 Editing on the canvas

- **Add bend**: armed for the selected connection. The next click on its line
  inserts one bend point on the segment clicked (`bendAtClick`), snapped to
  the 16 px grid ALONG that segment and kept on its line across it (Alt skips
  grid snapping but keeps the point on the segment) — so adding a bend moves
  nothing; a port row is off the grid and a full snap would make the route
  jog. **Enter** inserts one in the middle of
  the longest editable segment (between the two stub ends; equal lengths: the
  one nearer the start; a refused point gives way to the next segment —
  `keyboardBend`) and moves the focus to its handle. Either goes into the
  span it lies on (`bendInsertIndex`), is one undo entry, makes an Auto route
  Manual, and disarms. When no segment can take one, Enter changes nothing,
  stays armed, and says so in the canvas live region and under the hint.
  Escape, another selection, the edit lock and the phone layout disarm it.
- **Handles**: a selected Manual connection shows one handle per bend point
  (`RouteBends.tsx`, a button named "Bend point n of total"). A pointer drag
  moves it on the grid (Alt: free); the arrow keys move a focused handle one
  grid step, Shift four; Delete or Backspace removes it (the last one removed
  makes the route automatic again; focus then goes to the handle before it, or
  the first one, and with none left to the connection itself, still selected,
  #881); Escape cancels the drag or key gesture in progress and puts the point
  back. A pointer drag whose pointer is lost (the
  window's focus, the page hidden, the capture taken away) is cancelled the same
  way: the point goes back and nothing is recorded, as for a frame (#410, #612).
- **Refused**: a bend point dropped inside a node, inside a node's outside
  name (any node's, the connection's own ends included: the router goes round
  every name and would drop the point, #617 item 5), or within
  `BEND_STUB_TOL` (8 px) of the connection's own port stub (the stretch from a
  port to `ROUTE_STUB` past its node's side), goes back where it was; nothing
  is adjusted and nothing is recorded. While it is over such a place the handle
  has a dashed border (the non-colour tell).
- **Undo**: adding, moving (one drag, or one held key gesture), removing,
  Reset and a shape change are one history entry each, never merged with the
  next edit; undoing or redoing one does not reset the run (R10-INV-2, the
  flow-colour rule). The Inspector says so in its restart note: the route,
  the bend points and the colour are drawing only.
- Changing a connection's kind (resource / state) keeps its shape and bend
  points; nothing else about a kind change is different.
- During a drag the route map shows provisional maps (`beginLiveLayout`); the
  drop starts the full generation.

### ER16.3 How a Manual route goes through its bend points

The route is the guarded route (§ER14) through the stub ends and every bend
point, in order, one search per span. A span after a bend point starts from
the way the route arrived there: leaving along it is free, turning is one
bend, and going straight back costs two — so a Manual route turns AT its bend
point instead of running up to it and folding back over itself (which
`simplify` would then hide, leaving the bend point off the drawn line). It is
a cost, not a ban: a span that has no other way still finds one. Auto routes
(one span) are unchanged.

## ER17. Port faces — which side a connection uses (node structure, first implementation)

A connection may leave or arrive at a non-default FACE of a node (`top` / `right` /
`bottom` / `left`), stored as `data.ports: { source?, target? }` next to `route` and
`waypoints`; handle ids stay the plain `out` / `in` / `state-source` / `state-target`.
The stored form is canonical — valid faces that differ from the default only (resource
`right → left`, state `bottom → top`; `src/model/ports.ts` `canonicalPorts`) — so a
document without faces is byte-identical to before, and an explicit default face
normalises away. The revision layer carries it as a `cosmetic` field under
`loop-revision/11` (`docs/specs/SEMANTICS-R11.md`): diffed, dirty-tracked, undone and
applied; never in the engine digest.

**Older builds — v0.25.0 measured on its production deploy (`SEMANTICS-R11.md` §R11-5);
earlier builds by the same reasoning from the code, not measured.** They open
the document and draw the DEFAULT faces; when they save it again the faces are gone, and
a revision that carries faces has its project header refused there. **A round trip
through an older build does not preserve port faces.** The document schema is not bumped
on purpose: a face is placement, and taking the whole document away from an older build
to protect it would cost more than it saves (decision D-A). The user-facing change note
of the release that ships this says the same in one sentence.

### ER17.0 Where a face's port sits (symbol nodes, 2026-10)

Under the symbol nodes (`docs/visual-language.md` §VL2.0) every port sits on the
symbol's outline (`src/components/nodes/symbol.ts` `symbolAnchor`;
`routeMap.portPoint` returns the node position plus that anchor). Left and right
are straight out from the centre on the port row, so a stored position keeps its
horizontal lines; top and bottom are on the centre column. The previous body's
top / bottom lanes (`PORT_COL` from the near corner) apply only to `?nodes=inside`.

A face's resource and state ports therefore share one point. Two rules keep a
drop there unambiguous (measured 2026-10-19 on `e2e/connection-ends.spec.ts`: a
resource end dropped on a node's top face reached the state port drawn over it
and landed on the resource default side, left):

- the handles of the port kind of the connection kind chosen in the tool row
  (`src/model/connectKind.ts`) are on top (`nodeStructure.css`,
  `.nodef--kind-resource` / `.nodef--kind-state`); where only the other kind is
  under the pointer a press or a drop reaches it as before. Of that kind's two
  handles on one face (an output and an input share the point), the same one
  is on top on every face: the output at rest, so a press starts a connection
  out of the node, and the input while a connection is drawn
  (`.nodef--connecting`), so a drop ends there (2026-10-20: on the right face
  the input had been on top, so a drag from there started from the input and
  was refused; `e2e/node-structure-small.spec.ts`, the four-side ports test);
- an end grip's drop takes the face of the HANDLE it lands on: a plain handle id
  is its own port's default face (`EndGrips.tsx` `endAt`), not the connection's.

Separate lanes on the top and bottom faces were tried and dropped: on a 56 px
symbol a 10 px lane puts the neighbouring port inside a grip's 24 px target, so
a vertical end had no free spot for its grip. The router's obstacle for a node
is its symbol's box (`symbolBox`), which can overflow the 56 px cell React Flow
measures.

### ER17.1 The face handles and when they are measured

A node mounts the handle of a face only when it is needed: a face one of its
connections uses (always, hidden — React Flow draws no edge whose handle id is
missing), and every face while a connection or an end grip is dragged (every
node, so the drop can choose a face) or while the node is selected or
keyboard-focused (`src/components/nodes/nodes.tsx`, `facesOn`). A mount or
unmount without a size change is invisible to React Flow's ResizeObserver, so
the handles' bounds are measured again:

- a change that ADDS a handle — at once, in the node's layout effect: before
  paint and before React Flow's edges reach its store (a passive effect), so the
  connection that needs the handle finds it (React Flow error 008 otherwise);
- a change that only REMOVES handles — on the next animation frame: a store
  update in the layout effect would run React Flow's edge selectors of the
  previous render, which still look for the removed handle;
- **the start and the end of a drag change every node in the same commit and
  are measured ONCE for all nodes** (`src/components/nodes/faceBatch.ts`): the
  first node whose layout effect sees the drag state change measures every
  node in one `updateNodeInternals` call — at the start at once (the commit's
  DOM is complete, nothing painted), at the end on the next frame (only
  removals) — and a new drag cancels an end's frame that has not run yet (a
  frame left when the canvas goes away still runs, finds no canvas and
  measures nothing). The state is each canvas's, keyed by the store's own
  `getState` (`useStoreApi()` gives every component its own wrapper object),
  and a drag also ends when React Flow's `connection.inProgress` goes false,
  so the next drag is measured even when no node saw the last one end (every
  node gone during the drag, e.g. its insert undone).
  Measured one node at a time, each was one React Flow store update run
  through every subscriber, and starting or ending a drag on the 63-node gacha
  banner Template took about 1.5 to 2.5 times as long, on the production build
  of one machine at CPU × 1 and × 4 (share note 58).

## ER18. Moving a connection's end (line editing, first unit)

An existing connection's source or target end can be moved to another side of the
same node or to another node without deleting it. Every surface that offers it uses
ONE check, `endMoveVerdict`, and ONE change, `moveEdgeEnds` (`src/model/endMove.ts`,
the graph store): the Inspector's Ends group and the canvas end grips.

- **What a move keeps.** The connection's id, kind, direction, handles (the kind
  channel: `out` / `in`, `state-*`) and every `data` field — amount or condition,
  resource type, colour, line shape and the user's bends. Only the end node and the
  end's face (`data.ports`, canonical as in §ER17) change. Turning a connection around
  is a separate action (§ER19).
- **What is refused, with the reason shown.** An end on a node without the port this
  kind needs at that end: a Source has no input, a Drain or End no output, a Parameter
  or Register no ports at all (`SEMANTICS-M.md` §M1.3). And, only when an end changes
  NODE, a result that repeats another connection by the drawing rule — the same two
  ends AND the same stored handles, as xyflow's `addEdge` refuses — with the moved
  connection itself excluded. A side change alone is never a duplicate: the shipped
  examples hold parallel connections of one kind between the same nodes (Early MMO
  `a_z2_*_lo` / `_hi`, the choreography's `l_add` / `l_sub`) and resource + state
  pairs, and none of them may lose its side change. A self-loop is allowed, as when
  drawing. Drawing runs the same duplicate check before it records, so a refused
  drawing leaves no undo entry and does not reset the run.
- **History and the run.** One undo step per applied move; a cancel, a refusal or the
  same ends record nothing. A side-only move keeps the run (a face is cosmetic,
  `SEMANTICS-R11.md`; `ports` counts as decoration on undo and redo too); a move to
  another node resets it, as drawing a new connection does.
- **Routes.** An automatic route is recomputed (the ends and faces are in the layout
  signature). The user's bends are never removed by a move: when a kept bend would be
  refused by the bend rule at the new ends (`bendRejection`: inside a node or a node's
  outside name, or on the new end's stub), the Inspector says so BEFORE applying; "Reset to automatic" stays
  the user's own, separate choice (the line-editing principle: a user-adjusted route
  is kept, going back to automatic is explicit).
- **The Inspector's Ends group.** Folded by default to one line — the group's name and
  the From → To names — so the connection's other fields keep their place (the design
  review: an always-open group pushed the Colour section out of view). Opened, for the
  source (From) and the target (To): a node
  list and a four-side choice; the user picks, then Applies (one change, never a
  provisional side first and a second change after); Revert returns the pick. A node
  that cannot take this end is listed disabled with its reason in the option's own
  text, so a keyboard or screen-reader user reads it; the reason, the bend warning and
  the applied result are in a status line the controls describe themselves with; that
  line stays visible while the group is folded. Folding it with a pick not applied
  drops the pick. Node
  names are the user's text and are bidi-isolated. Under the edit lock the Inspector is
  disabled as a whole; the phone stays read-only.
- **The canvas end grips.** Exactly when ONE connection is selected (and nothing else),
  a round grip sits on each of its ends (`EndGrips`, drawn by `LoopEdge`), never on
  hover, never on the phone or under the edit lock. A grip keeps its SCREEN size at
  every zoom: a small dot (10 px) inside a 24 × 24 px pointer target, 44 × 44 px
  while any pointer of the device is coarse (`(any-pointer: coarse)`); the side
  buttons are at least as large. **Where it sits:** on the connection's own line,
  at the nearest FREE spot near its end — tried from half its target and 2 px past
  the port, then 8, 16 and 24 screen px further in (24 px, one mouse target's width:
  beyond it the dot no longer reads as this end's; the dot's centre is then at most
  38 px from the port with a mouse, 48 px with touch), never past the middle of the
  line. A spot is free when nothing else a press could reach lies under the whole
  target — another connection's line, a port, a node, the other grip (the browser's
  own hit testing, `elementsFromPoint`, on a 5 × 5 grid) — and it covers no text (any
  connection label, this one's too, or a node's outside name). **No free spot: no
  grip.** That end gets a small hollow mark that is not a pointer target, not
  focusable and not announced, and the Ends group says — folded or open — that the
  canvas has no free spot for that end's grip and that the end moves from there. A
  large transparent target would take presses meant for the lines around it; the
  Inspector path costs a step instead. The rule is measured on the cases checked
  (share notes 46, 47), not a guarantee for every layout. Dragging a grip offers every
  node's faces, as drawing does; dropping on a face moves that end (the same check
  and change), dropping on a refused face changes nothing and says why (the canvas
  live region and the Ends status line), dropping elsewhere or pressing Esc changes
  nothing and records nothing. The drag is React Flow's own connection engine
  (`XYHandle`, the one its edge reconnection uses) started from a mouse press or a
  touch start — React Flow's own reconnect anchors listen to the mouse only, so they
  are not used (spike 2026-10-13). A drag in progress is cancelled, applying nothing,
  when the grips go away under it (the connection deselected or deleted, the edit lock
  turned on); after Esc, moving on or releasing does nothing.
- **The side choice on a grip.** A click or tap on a grip (or Enter / Space on the
  focused grip — each grip is a named button) opens a small popover: its title names
  the end and the node (From / To and the node's name), its four sides sit in a cross
  (top, left and right, bottom), the current one marked. It opens beside the grip on
  the side AWAY from the node it edits and stays inside the canvas; it is never taller
  or wider than the canvas allows, and scrolls inside rather than cut a side off. While
  open it may cover other lines and labels; its title says which node it edits.
  Choosing a side moves the end to it (one undo step, the run kept) and closes it; Esc
  or a press elsewhere closes it unchanged; either way focus returns to the grip. It is
  the precise path for a side of the same node; another node is reached by dragging,
  or from the Ends group. No zoom is forced for touch. A click or tap is no drag: once
  the picker is closed, the next Esc is the canvas's again, as after Enter (#612; a
  click used to leave a drag state behind, and that Esc did nothing). A press or a drag
  on a grip also ends, applying nothing, when the window loses focus or the page is
  hidden, as with Esc: its release is then made where the page never sees it.
- **Compatibility.** Nothing new is stored: the ends and `data.ports` are written and
  read as before, so a moved end round-trips through save, reopen, undo and redo, and
  an older build loses only the faces (§ER17).

## ER19. Reversing a connection's direction (line editing, second unit)

An existing connection's direction can be reversed — its source becomes its target and
its target its source — without deleting it. ONE check, `reverseVerdict`, and ONE
change, `reversedEdge` through the store's `reverseEdge` (`src/model/reverse.ts`), as
for moving an end. The investigation behind the rules is share note 48 (Lumi,
2026-10-14).

- **What a reversal keeps.** The id, kind, handles (the kind channel) and every `data`
  field — amount or condition, mode, timing, delay, resource type, colour, line shape.
  The two ends swap; each end keeps the face of the node it is on, so the faces swap
  with the ends (stored canonically: a default resource connection, right → left,
  stores `ports: { source: left, target: right }` reversed, and reversing again stores
  nothing); the user's bends keep their points in reverse order. The same text is then
  read in the new direction: `25%` or `all` is taken from the new source, an
  activator's comparison reads the new source, a label edits the other Pool (`S` is the
  new source's amount), a trigger pulses the other node.
- **What is refused, judged on the RESULT, one reason shown, in this order.** (1) The
  new source needs an output and the new target an input, as drawing does
  (`portRefusal`): a Source cannot become a target, a Drain or End cannot become a
  source. (2) The result must not repeat another connection by the drawing rule
  (`duplicateOf`, the reversed connection excluded). (3) A state connection must not
  break the engine rule of its mode and timing in the new direction — the action
  refuses rather than leave a connection with no effect; the engine rules themselves
  are unchanged: an activator needs a Pool source (`SEMANTICS-S.md` §S4); an "Always"
  label needs a Pool at both ends (§S5); a "When the source fires" label needs a Gate,
  Converter, Drain or End source and a Pool target (`SEMANTICS-S3.md` §S3-5), so a
  working one is always refused; a mode or a timing that never has an effect is
  refused; a trigger has no node rule. An expression's validity does not depend on
  direction and is not a reason. A connection with no effect today that would work
  reversed is accepted.
- **Left to the engine (Lumi, 2026-10-14).** Resource rules that are not about ports —
  a reversal that closes a loop of Gates and Converters with no Pool, or an input of a
  probabilistic Gate that becomes one of its branches with an amount that is not a
  valid weight — are applied, and the engine's existing warnings say what follows.
- **History and the run.** One undo step; a refusal records nothing. The run is reset,
  on the reversal and on its undo and redo (which node feeds which is the model). A
  self-loop keeps its node: only its faces swap and the run is kept; with one face and
  at most one bend nothing changes and nothing is recorded.
- **Routes and labels.** An automatic route is recomputed and may change; so may the
  stretch between a port and its nearest bend (the router's L may turn on the other
  side), a neighbour's lane at a shared port, and a label's place (labels are placed by
  rule, not stored). The bends themselves stay where they are, and no bend warning is
  needed: the bend rule checks a point against both ends' stubs, and the stubs swap
  with the faces. Measured on five cases with user bends (share note 48): the bends
  kept and passed in all five, the drawn line the same in one. Neither the router nor
  label placement is changed for this; the label overlaps seen there are a separate
  item.
- **The Inspector.** **Reverse** sits beside the Ends group's folded summary, on the
  same row, folded or open; it is its own button, so pressing it never opens or closes
  the group. One press applies it — no confirmation, no Apply — and keeps focus on it.
  Below it, a note, visible folded: while Reverse can act, that the amount and
  condition are kept and are read in the new direction; after it acted, that
  sentence, that the user's bends stay where they were (only when there are bends),
  and that the automatic route, the line next to each end and the label's place may
  change; when it is refused, the reason, with the node names isolated; while a pick
  in the open group is not applied, "Apply or revert the change you picked first,
  then reverse" (no position word: the pick is below the note) — so it is never
  unclear whether the pending ends or the stored ones would be reversed. A reversal
  that makes a connection work (an activator from a Gate, a "When the source fires"
  label from a Pool) leaves one that cannot be reversed back: the result stays shown,
  and a line of its own below it says "It cannot be reversed back." with the reason;
  the button then waits and describes itself with that line (Lumi's review of #354).
  Waiting or refused, the button is `aria-disabled`, not disabled: it stays in the
  Tab order and the note describes it. Under the edit lock the Inspector
  is disabled as a whole; the phone stays read-only. Not on the canvas in this unit.
- **Compatibility.** Nothing new is stored: the ends, `data.ports` and `waypoints` are
  written and read as before.

## ER20. Read connections (run rules, SEMANTICS-M6.md §M6-7)

A read connection is routed by the guarded router, but it is planned apart from the document's lines.

- **Last.** `plan()` keeps read connections out of `ortho`. Every document line, chip, reserved stub and fan is settled as if no rule existed, and `fullSteps` routes the read connections after that, against all of it. So a read connection moves no line and no chip. The stage tag can, because its block is part of the name block (SEMANTICS-M6.md §M6-8). Sorting them last would not be enough: a reserved stub or a placed route would still push a document line aside, as it did on 141 of 400 random graphs while they were planned together.
- **Round the chips.** A read connection that runs through a chip is routed again with the chips it crossed as soft obstacles, and the new route is kept only when it crosses fewer of them, no more of every chip, and is not a lower rung, as in the label rounds (§ER14.3). The chips are taken where they are drawn, a chip beside its line by its near edge. Once the read connections saw those chips, a rule that counted only the crossed chips let two of them in desalination go round a chip by crossing others, 5 → 6 crossings; with every chip counted it is 5 → 4 (#617 item 4, 2026-11-27).
- **In the provisional map** a read connection is routed after the document's lines too. One out of time keeps its last route.
- **Its own port.** Each end takes the first spot left, in this order: the centre of a free face; then a face beside its centre, by `READ_PORT_OFFSET` (12 px), on the side the other end lies; then the same face on the other side; then the next face. The face that holds the node's name is never used, and a Converter takes only its top or bottom face beside the centre, because its left and right faces are points. A spot holds one read connection. The offset is more than `PARALLEL_GAP` and inside a Converter's flat side of ±16 px.
- **On the outline.** `symbolAnchorAt` puts the port on the symbol's outline at that offset, so the line meets a Pool's curve and a Converter's flat side.
