# Execution semantics

> Korean translation: [`SEMANTICS_KO.md`](SEMANTICS_KO.md). This English document is authoritative.

How Loop Studio runs a diagram. The reference point is Machinations' observable
behaviour; where this document and Machinations disagree, that is a bug to fix
here.

This revision specifies **Engine A — the deterministic core**, and is **frozen**:
the expected-result tables in §14 are the acceptance target and become the first
automated tests. Randomness, Monte-Carlo, state connections, and interactive
play are Engine B and appear here only under *Deferred* (§15).

---

## 1. Scope of Engine A

**Modelled**

- Node kinds: **Source, Pool, Gate (deterministic), Converter, Drain, End**
- Resource connections with a flow rate
- Flow expressions **evaluated**: a constant (`2`, `0.5`), `all`, a percentage
  (`25%`)
- Flow expressions **parsed but not evaluated**: ranges (`1-3`), dice (`2D6`) —
  these contribute `0` in Engine A (§8)
- Activation: `automatic`, `onStart`
- Flow modes: `pull any` / `pull all` on Gate·Converter·Drain·End, `push any` /
  `push all` on Source
- Pool capacity and **back-pressure**

**Not in Engine A** — see §15.

---

## 2. The running model

A run is a fold over a **pure** step function:

```
state0                  = initSim(graph)
state(n+1), report      = step(graph, state(n))
```

- `state` is `{ step, values, ended }`. `values` maps every Pool id to a
  non-negative finite real (§5).
- `step` has **no hidden state**: output depends only on `graph` and the `state`
  passed in. No RNG, no module-level cursor, no wall clock.
- `initSim` fully rebuilds `state` from the graph (each Pool = its `initial`,
  `step = 0`, `ended = false`).
- **Reset + the same graph reproduces the exact same sequence of states and
  reports, every time** (invariant I6).

`report` is `{ events, activated, fired }`:

- `events`: ordered `{ edgeId, from, to, amount }` for every transfer with
  `amount > epsilon` this step. Drives animation; asserted by tests.
- `activated`: node ids evaluated as execution targets this step.
- `fired`: node ids that actually moved / produced / consumed `> epsilon` this
  step. **The UI firing pulse uses `fired` only** (decision 5).
- **Engine revision 16 ([`SEMANTICS-E.md`](SEMANTICS-E.md)):** `report.moves` is
  the record of every move of the step with its exact amount; `events` is what
  is shown of it (the moves above `epsilon`, §E15), and `fired` is "moved
  anything above 0" (§E9).

---

## 3. Time

- Discrete integer steps. **Step 0** is the initial state: Pools hold `initial`,
  nothing has flowed. **Step**/**Play** advances to 1, 2, 3, …
- Each step reads a **snapshot** `S` = the Pool values committed at the end of
  the previous step. Every pull demand is measured against `S` (and against what
  earlier nodes already took this step — §10), never against mid-step working
  values. The one exception is a Pool that a Phase-0 `label` edits: its pulls
  are measured against the level the labels left (SEMANTICS-E.md §E21, from
  engine revision 19).
- A separate **working copy** is mutated during the step and becomes `S` for the
  next step.

Consequence: a resource a Source pushes into a Pool in step *n* is **not
pullable from that Pool until step *n+1***. Zero-storage routers (Gate,
Converter) are the exception — a Pool → Gate → Converter → Pool hand-off
resolves inside one step (§6).

---

## 4. What fires each step

| Activation | Fires |
|---|---|
| `automatic` | every step |
| `onStart` | only on the first advance (step 0 → 1) |
| `passive` | never in Engine A (needs triggers — Engine B) |
| `interactive` | never in Engine A |

---

## 5. Numeric conventions

- Every resource amount, capacity, and flow value is a **finite real ≥ 0**.
- `epsilon = 1e-9`.
- Any computed magnitude with `|x| < epsilon` is normalised to exactly `0`.
- A Pool value that lands fractionally outside its bounds through rounding is
  clamped into `[0, capacity]` (`[0, ∞)` if uncapped); this clamp only ever
  corrects sub-`epsilon` drift — a clamp larger than `epsilon` is a bug (I3).
- **Engine revision 16 ([`SEMANTICS-E.md`](SEMANTICS-E.md)) replaces the two
  lines above for a move.** An amount above 0 moves whatever its size (§E7);
  `epsilon` decides what is shown (§E15) and what a `pull all` node may be
  short of (§E11). A Pool is stored as the double nearest its exact level and
  nothing is clamped (§E4, §E13). Wherever this document tests an amount, a
  throughput or a rate against `epsilon` to decide whether something moves,
  that document's rule stands in its place.
- **`NaN` and `Infinity` are not valid inputs.** `initSim` rejects a graph whose
  `initial`, `capacity`, or constant flow is non-finite.
- **A Pool's `initial` above its `capacity` is rejected by `initSim`** (issue
  #406, 2026-10-30), with the Pool and both numbers named; it is never clamped
  to the capacity — the first step's Commit clamp is for the sub-`epsilon`
  drift above, not for an authored pair. The document keeps the pair as
  written for the user to correct. `initial = capacity`, and any `initial`
  with no capacity, are valid.
- Comparisons in tests are `|a − b| ≤ epsilon`.
- Integer tokens, remainder distribution, and gate round-robin are a **separate
  future mode** (§15), not part of Engine A.

---

## 6. The step algorithm

Two phases. **Push before pull** (Q1). Phase 2 is a single forward walk of the
router DAG in topological order; capacity is planned with a **reservation
ledger** so it can never be double-spent.

### Ledgers held for the duration of one step

| ledger | meaning |
|---|---|
| `working[P]` | live Pool value; every headroom read uses this |
| `taken[P]` | amount already pulled **out** of Pool `P` this step |
| `reserved[P]` | amount promised **into** Pool `P` by an already-planned upstream router, not yet added to `working` |
| `inbox[node]` | amount handed to a router by an upstream router this step |

**Effective headroom:** `headroom(P) = capacity(P) − working[P] − reserved[P]`
(`∞` if `P` is uncapped).

### Phase 1 — Push (Sources)

Firing Sources in **ascending node-id** order; each Source's outgoing resource
edges in **edge-creation** order.

1. `push all`: if **any** outgoing edge has `headroom(target) < evalDet(flow)`,
   or leads to a non-Pool, the Source pushes **nothing on any edge** this step
   (atomic). A non-Pool target is reported — one diagnostic per such edge,
   every step, naming the edge, the Source and the target (issue #419); the
   `push any` Source reports its non-Pool edge the same way while pushing to
   its Pools. Otherwise:
2. per edge: `want = evalDet(flow)` (a Source edge's `all` / `%` / random all
   evaluate to `0`; only a constant supplies resources), `m = min(want,
   headroom(target))`, then `working[target] += m` and emit an event if
   `m > epsilon`. Where the headroom holds the line, `m` is the headroom
   exactly, so the Pool is exactly full; it is not the largest double under
   the headroom (issue #868, `ENGINE_REVISION` 26). The lines are still taken
   in edge-creation order, so the order decides how the room is split between
   them, but not whether the Pool is full.

Sources have infinite supply and never contend; `want − m` is simply not
created (I4).

### Phase 2 — Pull (Gate, Converter, Drain, End)

**Router DAG.** Nodes = the firing Gates / Converters / Drains / Ends. Directed
edges = resource connections between them. Pools are the roots. A cycle among
these zero-storage nodes with **no Pool in it** is ill-defined — every edge on
such a cycle is treated as flow `0` and a diagnostic is emitted. Real feedback
loops must contain a Pool.

**Erratum (2026-11-15) — the routers on a cycle, and the ones below it.** Two
points the sentence above leaves open, as the engine has them from revision 9:
- **A router on a cycle is inactive as a whole.** Every connection of a router
  that is on such a cycle is treated as flow `0`, its Pool lines and its lines
  to routers off the cycle included, not only the edges on the cycle: a Gate on
  a broken loop that went on pulling would send everything down the branches
  that are left, which is not the split its author drew. A Gate on the cycle
  reports `fault / cycle`. This was always so and is kept.
- **A router below a cycle is not on it.** A router is on a cycle when it can
  reach itself over router → router connections (its strongly connected
  component among the routers has another member, or it has a connection to
  itself). A router that is only reachable FROM a cycle is ordered with the
  rest, over the connections between routers that are on no cycle, and runs:
  its line from the cycle delivers nothing and its other lines move. The
  diagnostic counts the routers on a cycle. Until revision 9 every router the
  topological walk could not reach was taken as on the cycle, so Gates A ⇄ B,
  B → C, Pool P → C → Q had C reported `fault / cycle` and P → C moved nothing.
  The panel's reading of a probabilistic Gate's chances uses the same order: a
  Gate below a cycle shows its chances, where it said they were decided at run
  time. Pinned in `src/engine/atomicParallelLines.test.ts`,
  `src/engine/gateChance.test.ts` and `e2e/gate-chance-panel.spec.ts`.

**Order:** topological (roots first), ties broken by **ascending node id**.
Every router executes **exactly once** per step.

**`accept(n)`** — read-only, used by a Gate/Converter to size its throughput. It
reads **live** `working` / `reserved`, and recurses forward through
not-yet-executed downstream routers (whose `inbox` is still empty):

| n | `accept(n)` = max it can take on its input side |
|---|---|
| Pool `P` | `headroom(P)` |
| Drain `D`, End `E` | `∞` |
| Converter `C` | `fmax · Σ inRate`, where `fmax = min(1, min over out-edges k of accept(destₖ) / outRateₖ)` |
| Gate `G` | `min over out-edges j of ( accept(destⱼ) · Σw / wⱼ )` |

**Execution**, in topo order:

- **Drain `D` / End `E`** — consume `got = inbox[node] + pullInputs(node)`
  (§10). If `E` and `got > epsilon`: `ended = true`. Record `moved[node] = got`.

  *Erratum (2026-12-16), engine revision 16 and later: an End ends the run on
  any amount above `0` it takes, however small ([`SEMANTICS-E.md`](SEMANTICS-E.md)
  §E9): `got > 0` in `src/engine/step.ts`, pinned by "an End that takes 5e-10:
  fired, and the run ends on it" in `src/engine/firedSmallMoves.test.ts`. The
  `got > epsilon` above is the rule as frozen, for engine revisions before 16.*

- **Gate `G`** (deterministic, fixed-ratio splitter):
  1. `demand = Σ evalDet(inEdge.flow)` (`all` → `S[P] − taken[P]`; `%` →
     `frac · S[P]`; constant → the number; random → `0`)
  2. `inputAvail = Σ (S[P] − taken[P])` over input Pools
  3. `T = min(demand, inputAvail, accept(G))`
  4. `pull all`: if `T < demand − epsilon` then `T = 0`
  5. if `T > epsilon`: pull `T` from the input Pools in `(sourceNodeId, edgeId)`
     order (updating `taken`, `working`), emit `Pool→G` events. For each
     outgoing edge `j` in edge-creation order: `share = T · wⱼ / Σw`; hand
     `share` to `destⱼ` — a Pool: `working += share`; a Drain/End/Converter:
     `inbox[destⱼ] += share`. **When a delivery will cause a downstream
     production of `q` into some Pool `Pk` (i.e. feeding a Converter), add `q`
     to `reserved[Pk]` now.** Emit `G→destⱼ` events. `moved[G] = T`.

  **No spill** (decision 2): a capacity-blocked branch shrinks `accept(G)` and
  therefore `T`; **all** branches scale down together; `demand − T` stays in the
  input Pool.

- **Converter `C`** — `received = inbox[C]` (+ a pool-fed Converter may also pull
  up to `Σ inRate` from its input Pools in `(sourceNodeId, edgeId)` order).
  `f = min( 1, received / Σ inRate, min over out-edges k of headroom(destₖ) /
  outRateₖ )`, then `epsilon`-normalised into `[0, 1]`. `pull all`: if
  `f < 1 − epsilon` then `f = 0`.
  If `f > epsilon`: consume `f · inRateᵢ` on each input edge (from `inbox`
  first, then Pool pull); produce `f · outRateₖ` into each `destₖ`
  (`working += `, and settle the reservation: `reserved -= ` the amount
  originally reserved for this Converter). `moved[C] = f · Σ inRate`.

  **Erratum (issue #471, 2026-11-01) — plan before take.** As written above, a
  pool-fed Converter pulled `min(inRate, available)` on each input first and
  divided afterwards, which broke I2 and I4 whenever an input or the output
  room was short (#471: V1, V2, V3). The rule is: `f` is decided **before
  anything moves**, from the ledgers as they stand at the Converter's turn,
  with inputs grouped by source Pool and outputs grouped by target —
  `f = min( 1, min over input Pools P of available(P) / Σ inRate from P,
  min over output targets Q of room(Q) / Σ outRate into Q )`, where `room(Q)`
  is a Pool's headroom (plus this Converter's own reservation there) or a
  router's `accept`, and a Pool that is both an input and an output of the
  Converter bounds `f` on the **net** amount, `room / (Σ outRate into it −
  Σ inRate from it)`, its availability on the gross take (issue #471 item 5,
  2026-11-03: a Converter takes and makes inside one activation, so what it
  takes is room it may fill and what it takes must be there; this is the
  one-Converter case of the commit-order rule in part 2 below). Then **every** input connection moves exactly
  `f · inRateᵢ` and every output exactly `f · outRateₖ`; `pull all` is decided
  on the same `f` (below `1 − epsilon`, nothing moves). A Converter with a
  router-fed input keeps `received / Σ inRate` for its production and
  `min(1, available(P) / Σ inRate from P) · inRateᵢ` on its Pool inputs — the
  routers delivered at their own fraction, which the joint plan across routers
  (#471, Phase B) will settle; its `inbox` is consumed whole, as before.
  `accept` is per target as well: two Gate branches into one Pool share that
  Pool's room (`acceptInto(Q) · Σw / Σ w into Q`), and two Converter outputs
  into one Pool or one router share that target's room or `accept`. Two paths
  into one Pool through the Gates below share it the same way (part 5, below).

  **Erratum, part 2 (issue #471, 2026-11-02) — the joint plan across routers.**
  The router-fed case above is settled by planning a Converter together with
  the routers it is joined to. A *Converter group* is a set of Gates and
  Converters joined by resource connections between routers, containing a
  Converter fed by a router or a Gate with two supplies (part 3, below;
  `src/engine/converterGroups.ts`); every router →
  router connection inside it must deliver exactly what its receiver consumes
  (I5), so the members' fractions are tied together. The group is classed by
  structure, over the connections that are live this step (both ends fire,
  not dead, the picked branch of a probabilistic Gate, a positive rate):
  - **tree** — no split that rejoins, and every Gate has one supply (one
    upstream router, or its own Pools). The equalities leave one free number
    `s`; from the group's first router in the canonical order (`c = 1`) each
    member's amount per unit of `s` follows the connections in either
    direction, Gate → X by the branch share `w / W` (divided by the rate into
    a Converter), Converter → X by its rate (whole into a Gate). `s` is the
    smallest bound: `f ≤ 1` per Converter; `available(P)` per input Pool over
    the members' needs; `room(Q)` per output Pool **along the group's commit
    order** (issue #471 item 5, 2026-11-03: from the Pool as it stands, each
    member's take lowers the level at its turn and each member's delivery
    raises it, and the level never passes the room at any point — a
    Converter's own take and delivery on one Pool meet at its turn, its net;
    an earlier member's take is room a later member's delivery may fill, so a
    loop routed through a Gate or a Converter is bounded as the direct loop
    is; a later member's take, or a take by another plan unit, is not); a source Gate's reach
    from its own Pools, net of the plan's claims on the same Pools; `0` for a
    member with no live output, a disabled `pull all` Converter, or a
    Converter with a router input that delivers nothing this step. `pull all`
    members fix the number: below `1 − epsilon` the group moves nothing (§9).
    **The plan is placed at the turn of the group's first router** in the
    canonical order: it claims the Converters' Pool inputs there (a new ledger,
    `reservedIn`; every other router reads the Pool net of it, as `headroom`
    reads a Pool net of `reserved`) and reserves the members' output room; each
    member then moves exactly its planned amounts at its own turn and releases
    its claim. An outside router ordered between the group's first router and
    its Converter therefore sees the shared Pool net of the claim (the
    *reservation effect*); one ordered before the group is unaffected.
  - **split that rejoins** — two forward paths from one router meet again at
    a later Gate or Converter of the group (connections between the same two
    routers count once: a Gate's share to a connection and a Converter's need
    on it are both that connection's rate, so parallel connections always
    agree on the one fraction and the plan sums them per pair). The
    only exact plan can be zero, and a plan that happens to agree flips with
    the branches that are live, so the shape with a Converter in the group is
    **refused before the run** (a group of Gates only is planned instead,
    part 4), on the full graph and in every model version: Play, Step and Monte Carlo
    do not start, and `step` itself returns the unchanged state with one
    diagnostic naming the split and the join. Editing, saving and sharing are
    unaffected. A Pool on one of the paths ends the group (the path then moves
    one step later).
  - **multi** — a Gate with two supplies (two upstream routers, or one and its
    own Pools) and no split that rejoins: two or more free numbers.
    **Erratum, part 3 (issue #476, 2026-11-02) — the fixed priority.** The
    free numbers are fixed by filling the Gate's supplies **one after the
    other, at a fixed priority**: the group's routers in the canonical order
    first, then the Gate's own Pool connections in their order. Cutting the
    connections into multi-supply Gates divides the group into *pieces*, each
    a tree with one number of its own; a supply from a router is that router's
    piece, at the share the Gate's connection takes of it; a supply from the
    Gate's own Pool is a free amount up to the connection's rate (`all` reads
    the Pool as it stands at plan time, D-all). Each supply in turn is set to
    the most it can carry with the earlier supplies fixed and the later ones
    at zero, under the tree's bounds (`f ≤ 1`, Pools, rooms, a source Gate's
    reach), so the group has one plan and no choice; a `pull all` Converter
    below `1 − epsilon` zeroes the group as in a tree. A **`pull all`
    multi-supply Gate** has a fixed demand: the sum of its supplies' *solitary
    reaches* — each router supply at the most its piece could carry if it
    were the only supply, each own connection at its full amount — and the
    group moves at exactly that point or not at all (D-demand by reach,
    D-fixed). A Pool read by two supplies, or by a supply and a Converter of
    the group, is counted against all of them in the feasibility, so a later
    supply gets what the earlier ones leave; when the fixed demand of a `pull
    all` Gate cannot be met on such a Pool, the whole group moves nothing. A
    group of Gates with no Converter in which a Gate has two supplies (two
    Gates merging into one, the gacha shape) is planned the same way; a group
    of Gates only that splits and rejoins is not refused and is planned as one
    group too (part 4, below). Two multi-supply Gates whose downstreams meet at one
    Converter share a piece: the Converter's one fraction sets the second
    Gate's throughput from the first's, so the first Gate in the order is
    filled as above while the second is held to exactly that throughput — its
    supplies, in their order, each up to its own bound, cover it; a supply of
    the first Gate is smaller when they could not, and a `pull all` second
    Gate whose fixed demand is not that throughput zeroes the group (D-fixed).
    The plan is placed at the turn of the group's first router as in a tree;
    each Gate then moves exactly what the plan gave each of its supplies.
    Every case of the design, and the shapes beyond it, are pinned per
    connection and Pool in `src/engine/multiSupply.test.ts`.
    **Erratum, part 4 (issue #471, 2026-11-04) — Gates only, split and
    rejoined; no slack in a plan.** A group of Gates only (no Converter) in
    which two forward paths from one router meet again at a later Gate is
    planned, never refused: its join has two supplies, so it is a multi group,
    and the cut at the join's inputs leaves trees. Before `ENGINE_REVISION` 5
    it kept the per-Gate rule, under which each branch read the join's whole
    `accept`; whenever the join or anything after it was short, the join's
    inflow minus its outflow was lost, reported only by the held notice.
    - *One plan.* A supply from a router is its piece at the share the join's
      connection takes of it; two supplies from one piece add up, so every
      connection is a path-summed multiple of the piece's number (G-R1, G-R2).
      The bounds are the tree's, along the group's commit order (G-R3); one
      free number is the largest value under them (G-R4).
    - *Several free numbers (G-R5).* They are filled in part 3's order, and
      **each choice is the largest value that keeps the whole group
      feasible** with the earlier choices fixed and the later ones at zero —
      the balances of every Gate it passes through and every rejoin it feeds
      included, not the most its own connection or Pool could carry (a
      Gate splitting 1 : 1 into a full join and an empty side Pool moves
      nothing: it cannot send its side share without its join share).
    - *`pull all` (G-R6, after G-R5).* A `pull all` Gate of the group has a
      fixed demand: its throughput with every entry at its full amount,
      `min(rate, its Pool's availability)`. When its planned throughput is
      below that, **the whole group moves nothing** (D-fixed) — side exits
      and entries that never reach that Gate included. A `pull all` source
      Gate is the one-entry case. A zeroed group's Gates read `held`, with
      `why: 'pullAll'` on the Gate that missed its demand and `'plan'` on the
      others.
    - *Placement (G-R7)* is the tree's: at the turn of the group's first
      router, every member then moving exactly its planned amounts.
    The held notice stays as a safety net; a planned group never reaches it.
    **No slack.** Every group planner (the tree's and the multi-supply one)
    accepts a value only when it is feasible against the actual availability
    and room — no `+ epsilon` on a bound, and a member whose planned amount
    is positive but below epsilon is still checked — so the commit never
    clips a planned amount, and every Pool's change equals its recorded
    events. A tolerance only classifies a difference already computed (a
    `pull all` demand met, two supplies covering a throughput). Until
    revision 5 the bisections settled up to `1e-9` past a room or a reach:
    a capped Pool took `4` from an event of `4.000000001`, a Converter
    sharing a Pool with its source Gate ran at two fractions `1e-9` apart,
    and a Gate planned just under epsilon into a full Pool left its source
    Gate holding about `1e-9`. Pinned per connection, Pool and Gate status
    to `1e-12` in `src/engine/gateRejoin.test.ts`; seeded in
    `src/engine/conservation.test.ts`. The 14 bundled documents are unchanged
    at full precision over 5 seeds × 300 steps.

  **Erratum, part 5 (issue #492, 2026-11-04) — a plain tree that shares a
  Pool.** A tree of routers outside every group (no router-fed Converter, no
  Gate with two supplies, no rejoin) can reach one Pool by two or more paths.
  The router that sizes the tree, a Gate at its turn or a Pool-fed Converter at
  its turn, is also bounded by every such Pool: what it moves times the Pool's
  path-summed share never passes the Pool's room. The share follows each
  deterministic Gate's branches by their weights and a probabilistic Gate's
  picked branch; two connections into one target are one path; the room counts
  what the Gates on the way already hold there; a Converter's take from that
  Pool in the same activation comes off its share. A Pool reached by one path
  keeps the per-branch bound. An amount a router hands to a Gate is reserved
  once, down to the Pools, when it is handed over; the Gate reserves only what
  it pulled itself as it passes the amount on. Until revision 6 each branch read
  the Pool's whole room, the root sent more than the Pool could take, and the
  Gates below held what they could not deliver, reported only by the held
  notice; and an amount passed down a chain was reserved at every Gate, which
  took the room of a sibling or of an outside router. Pinned per connection,
  Pool and Gate status to `1e-12` in `src/engine/gateTreeSharedPool.test.ts`;
  seeded, probabilistic Gates included, in `src/engine/conservation.test.ts`.
  The 14 bundled documents are unchanged at full precision over 5 seeds × 300
  steps.

  **Erratum, part 6 (2026-11-15) — a Gate's Pool lines, each up to its own
  amount.** As written above, step 2 sums what the input Pools hold
  (`inputAvail = Σ (S[P] − taken[P])`) and step 5 pulls `T` from them in order
  with no bound per line. The implementation summed the whole Pool once per
  line and then pulled each line capped by that line's own amount, so the two
  halves disagreed: a Gate on Pool A = 100 and Pool B = 0, `5` from each, had
  `T = 10`, pulled 5 and passed 10 on, and the model's total rose from 100 to
  105 with no notice; one Pool of 8 with two `5` lines gave 10. From revision 8
  a Gate outside every group reads its Pool lines as a planned Gate's supplies
  are read (part 3: "each up to its own bound"):
  - step 2 is `inputAvail = Σ over the Pool lines, in (sourceNodeId, edgeId)
    order, of min(the line's amount, what its Pool still holds after the
    earlier lines of this Gate)`. Lines off one Pool share what it holds;
  - step 5 pulls each line up to its own amount, in the same order, until `T`
    is met. A line marked `5` never carries more than 5.
  Steps 1, 3 and 4 are unchanged: `demand` is still the sum of the lines'
  amounts, so a `pull all` Gate with one line short moves nothing. The Gate's
  evidence (`StepReport.gates`) reads `available` by the same rule: two `5`
  lines off a Pool of 8 have 8 available, and the Gate is short of supply, not
  of room. Pinned in `src/engine/gateOwnBound.test.ts` (the cases, and a seeded
  sweep of Gates fed by Pools only: what is passed on equals what was taken, no
  line above its amount, no Pool below 0). No bundled document holds a Gate
  with two Pool lines, and no other test of the engine changed.

  **Erratum, part 7 (2026-11-15) — a tree with several source Gates.** A tree
  group can hold more than one Gate fed from its own Pools: two Gates into one
  Converter. Part 2 reads "a source Gate's reach from its own Pools, net of the
  plan's claims on the same Pools" and "an earlier member's take is room a
  later member's delivery may fill"; the implementation walked the group's
  FIRST source Gate only. From revision 10 every source Gate is walked, in the
  commit order, with one ledger of what they pull:
  - **Reach.** Each source Gate's pulls are read net of the plan's claims and
    of what the source Gates before it pull, each line up to its own amount in
    `(sourceNodeId, edgeId)` order. `s` is the largest value at which every
    one of them still reaches its amount. Two Gates on one Pool of 60, `50`
    each into one Converter, are planned and moved at 30 + 30, one fraction
    0.6. Until revision 10 each reach was read as if its Gate were alone: both
    were planned at 50, the first took 50 and the second 10, and the Converter
    was fed at two fractions. A `pull all` Gate among them that cannot have
    its demand beside the others zeroes the group, as any `pull all` source
    Gate does.
  - **Room.** Every source Gate's take lowers its Pool's level at that Gate's
    turn in the walk of part 2 (issue #471 item 5), so a loop into a full Pool
    through any source Gate of the group is bounded as the direct loop is.
    Until revision 10 only the first source Gate's take was counted: a loop
    through the second one moved nothing, and the same model ran at `f = 1`
    with the two Gates' ids exchanged.
  A group with one source Gate is planned as before, number for number.
  **Not covered, and open (issue #570):** the plan claims the Converters' Pool
  inputs at the turn of the group's first router, not what its source Gates
  are planned to pull; a router outside the group that is ordered between the
  two can take it, and the Converter is then fed at different fractions.
  Pinned in `src/engine/planSourceGates.test.ts`, with that open case marked
  as a known defect.

  **Erratum, part 8 (2026-11-15) — the multi-supply plan: three corrections.**
  Parts 3 and 4 stand as written; the implementation departed from them in
  three places, repaired in revision 11.
  - **A source Gate is charged what it pulls, in the commit order.** Part 3:
    "a later supply gets what the earlier ones leave". The feasibility test
    charged every source Gate its whole reach on a Pool, whatever its planned
    throughput, and in the members' listed order. With Pool P = 10, Gate A
    (`6` from P) held to 2 by a side Pool and Gate B (`6` from P) beside it, B
    was planned at 4; it takes its 6. **A consequence that shows:** charged
    its whole reach, an earlier supply could make every amount of its own
    infeasible and be given nothing, which left its Pool to the later ones.
    It is now filled first, as the fixed priority says, and a later supply
    gets less; on such a model less can move in total. That is the contract
    ("the throughput is whatever that order leaves, not a maximum").
  - **A Gate held to a throughput covers it exactly.** Part 3: the second Gate
    of a shared piece "is held to exactly that throughput — its supplies, in
    their order, each up to its own bound, cover it". Each of its supplies is
    now searched up to what is left of that throughput, so the search is over
    amounts the later supplies can complete. It was searched over "covers
    exactly", true at one point: unless that point was the supply's bound or
    the bound over a power of two the search ended at 0 and **the whole group
    moved nothing** (5 to be covered by 3 and 2). The test "the supplies cover
    the throughput" also asks what is left uncovered with no slack; with
    epsilon there, an earlier supply settled `1e-9` past the throughput
    (`5.000000001` for 5) and the first Gate `1e-9` past what the second could
    cover. Only the rounding of a share is let through; an overshoot by
    supplies fixed earlier keeps the epsilon as a classification (part 4).
  - **A `pull all` source Gate under a multi-supply Gate.** §9 and part 2:
    "`pull all` members fix the number". A `pull all` source Gate in a piece
    HEADED by a multi-supply Gate was never asked for its demand; planned
    short, it was dropped at the commit and the rest of the group moved
    without it, the Converter fed on one input only. When its planned
    throughput is below its demand **the whole planned group moves nothing**
    (D-fixed; Lumi, 2026-11-15), a second multi-supply Gate of the group with
    a Pool of its own included; that Gate reads `held / pullAll`, the others
    `held / plan`. A short `pull all` source Gate in a source piece keeps what
    it did (its piece's number is 0).
  Pinned per connection and Pool to `1e-12` in
  `src/engine/multiSupplyHeld.test.ts`. Open beside it when revision 11 was
  made: a group on an exactly full Pool stood still (repaired in part 9), and
  issue #570 holds for the multi-supply plan as for the tree.

  **Erratum, part 9 (2026-11-16, issue #572) — where floating point cannot
  tell, a Pool's room is tested in exact arithmetic.** Parts 2 and 4 stand:
  the room is checked along the commit order, an earlier member's take is room
  a later member's delivery may fill, and nothing is added to a bound. One
  thing they left to the arithmetic: a group that returns to a Pool
  **exactly** what it takes from it has a level of 0, and 0 does not pass a
  room of 0, so on an exactly full Pool it runs. In floating point that level
  is a sum of products of the members' coefficients and comes out about
  `1e-16` of the flow away from 0, of either sign. Until revision 12 a
  positive one failed the test, and it failed at every value the search for
  the plan's number tried (the search halves, and a halved number rounds the
  same way): the group **stood still**, while a room of `1e-12` let all of it
  through. Pool `P` 10 of 10, `P →3→` Gate, Gate `→1→` Converter and `→6→ P`,
  Converter `→1→ P`: nothing moved; 3 moves.
  - **The rule.** Both planners test a Pool's level against its room in
    floating point first. That answer stands when the level is clear of the
    room by more than the **doubt window**: `2⁻³⁰` of everything the walk took
    from that Pool and delivered into it. Inside the window the same walk is
    done again in exact fractions, and its answer is the answer: a level past
    the room by anything at all is refused, a level at the room or within it
    is allowed. The window lets nothing through and refuses nothing by itself;
    it only says when to ask. It scales with the amounts, so the same model a
    million times smaller or a million million times larger is asked the same
    questions (asking every time gives the same result, bit for bit, on 5,153
    random graphs at each of seven scales from `10⁻⁶` to `10¹²`).
  - **What the exact walk reads.** No result of a floating-point operation is
    read as if it were the document's.
    - A rate the document states as a decimal is that decimal, digit for
      digit: `0.1` is one tenth, not the double nearest it.
    - A rate with a unit is the authored decimal times the unit's exact ratio
      (SEMANTICS-M4.md §M4-2.1), of which the engine holds the nearest double:
      `100` per day at a step of 11 seconds is `11/864`. The shortest decimal
      of that double is a different number and is not used.
    - Any other rate (a percent's fraction, a Parameter's value, a drawn
      number) is the shortest decimal that gives its double.
    - A number the engine itself produced (a Pool's content, a room, an inbox,
      every number of the plan, the number under search) is its double.
    A stated value is used only when its nearest double is the rate the engine
    runs on; otherwise the rate in hand is read.
  - **What it decides.** A group that returns what it takes, as the document
    writes it, runs: the Converter that takes `0.3` and returns `0.1` and
    `0.2`, and the one that takes 1000 per day and returns 100 and 900 per day
    at a step of 11 seconds, whose doubles do not add up. A net inflow of any
    size is refused, down to one unit in the last place of a rate (a Converter
    returning `1.0000000000000002` for 1 into a full Pool moves nothing); a net
    outflow of one unit in the last place runs.
  - **The plan's number is the largest double at which the exact level is
    within the room.** When the exact bound is not a double, the Pool ends up
    to one unit in the last place below full, never above. **A consequence
    that shows:** something that asks for exactly the Pool's whole content on
    the next step (a `pull all` Gate whose line is the capacity) finds it one
    unit in the last place short. A Pool a hair below full after a step is not
    new (floating-point commits leave one in either engine); it is somewhat
    more frequent, and in one of 36,071 random runs it made a group that ran
    before stand still at step 2.
  - **Two rules that were tried and withdrawn.** A tolerance on the comparison
    ("no more than the rounding of the amounts on the Pool"): a search walks
    into a tolerance, and a delivery of exactly 1 into a full Pool became
    `1.0000000000000284`. A test of proportionality (a level past the room is
    rounding when half the number gives exactly half the level): a real inflow
    is proportional too, and one within 64 units in the last place of its flow
    passed (a Converter returning `1.0000000000001` for 1 let 3 move).
  - **What stays in floating point.** A Pool's availability, a line's own
    amount, a Converter's one fraction, a Gate's reach, and the path of the
    tree planner that bounds a Pool without walking it (a level coefficient of
    at most epsilon is read as none) are decided as before; this part does not
    widen to them, and its tests check that their results do not contradict
    it.
  Pinned in `src/engine/fullPoolLoop.test.ts` (the cases of both planners, the
  bounds that must not be passed, a seeded sweep) and
  `src/engine/exactRoom.test.ts` (the same cases at seven scales, rates with a
  unit, and the bounds still decided in floating point over 2,000 random
  graphs at three scales).

  **Erratum, part 10 (2026-11-16, issue #570) — the plan holds what its source
  Gates pull.** Part 2 places the plan at the turn of the group's first router
  and says "each member then moves exactly its planned amounts at its own
  turn". The plan claimed the Converters' Pool inputs there (part 2) and a
  multi-supply Gate's own Pool amounts (part 3), but not what a **source
  Gate** of the group, a Gate fed from its own Pools, was planned to pull. A
  router outside the group that is ordered between the group's first router
  and that Gate read the Pool whole and took it; the Gate then moved less than
  its plan. Pool `a` (100) `→1→` Converter `c0` `→1→` Converter `c3`, Pool `x`
  (5) `→1→` Gate `g` `→1→ c3`, and outside the group `x →5→` Converter `c1`,
  in the order `c0`, `c1`, `g`, `c3`: `c1` took all 5, `g` got 0, and `c3` was
  fed 1 and 0 and made 0.5, three fractions on one Converter (I2), with no
  notice.
  - **The rule.** When the plan is recorded, what each source Gate pulls from
    each of its Pools at the plan's numbers (the greedy pulls the plan itself
    charged, in the commit order) is **held** for that Gate until its own
    turn. Every other router reads the Pool net of the hold, as it reads it net
    of a Converter's claim, and so does the plan of another group. At the
    Gate's turn the hold is released and the Gate pulls as it did. A group that
    moves nothing holds nothing; a hold lasts no longer than the step. Both
    planners.
  - **What it means for a router outside the group.** The group has its first
    router's place in the order for all of its members, as it already had for
    its Converters' inputs: an outside router ordered after that place gets
    what the group leaves (in the example `g` takes its 1 and `c1` the 4 left,
    the same as when `c1` is ordered after the whole group), and one ordered
    before it is unaffected. A `pull all` router outside the group that finds
    less than it asks for does not run.
  - **The hold is the plan's own pulls, Pool by Pool.** A source Gate with
    several Pool lines pulls them in their order. Where an outside router used
    to take from the first of those Pools and the Gate made the amount up from
    a later line, the Gate now takes from the first Pool and the outside router
    gets less; **less can move in total** ("whatever that order leaves, not a
    maximum", part 8). The amounts cannot be swapped between the Gate's lines
    after the plan: the plan's walk of a Pool's room counts each take from each
    Pool (parts 2 and 9).
  - **What else it repairs.** The same loss with no Converter behind the Gate
    broke no rule and gave no sign: a group of Gates moved less than its plan,
    and a `pull all` multi-supply Gate ran short of its fixed demand when a
    Gate supplying it had lost its pull (part 3 says the point or nothing).
  - **Left as it is.** A source Gate still passes on its planned throughput
    when its pulls end within epsilon of it, and an amount a router did not
    pass on is still reported as held; neither is part of this.
  Of 5,153 random graphs the five with a Converter off its one fraction are
  gone and none is new; 14 differ from revision 12, two of them in the last
  place only. Pinned in `src/engine/sourceGateHold.test.ts`.

  **Erratum, part 11 (2026-11-16, issue #576) — a coefficient of the plan is
  not an amount.** `epsilon` is the floor for **amounts**: a magnitude below
  `1e-9` is nothing (§5). The plans also asked `> epsilon` of a Converter's
  **coefficient**, its fraction per unit of the group's number. Behind a Gate
  that number is the Gate's throughput, so the coefficient is a fraction **per
  amount**: the Gate's share to the Converter over the rate of the connection.
  It shrinks as the model's amounts grow, and from a rate of about `10⁹` it is
  below `1e-9` for no other reason. Three tests then left the Converter out:
  - **the tree plan's bound `f ≤` target `≤ 1`** (part 2). The Gate was planned
    past one run of the Converter and handed it more than it consumes; the
    rest was gone, with no notice. Pool `P` (20) `→12→` Gate `→6→` Converter
    `→1→ out`, every amount times `10⁹`: 12 were taken and handed over where a
    run takes 6. At `10⁸` and below, 6.
  - **the multi-supply plan's bound of a piece from its own members** (part
    3). A piece with no other bound had none, was given 0, and the group stood
    still.
  - **the cap the run targets put on a group's number** (SEMANTICS-M6.md). It came out as
    "no cap", and a `pull all` Converter was asked for a whole run where its
    target allows a part.
  The three ask `> 0`. The coefficient is a product of rates and shares, 0
  when the Converter is not reached and positive otherwise; there is no
  rounding in it to guard against. **A model is the same model in whatever
  unit its amounts are counted:** the cases are pinned at seven scales from 1
  to `10¹⁵` in `src/engine/planLargeAmounts.test.ts`, each asked for the same
  result times the scale.
  - **Not changed.** The tests of an amount and of a rate against epsilon are
    the floor itself. The plans' other coefficients are sums of amounts per
    unit and showed no effect at any scale. The level coefficient of a Pool
    (part 9) is a **difference**, what a group gives a Pool less what it takes:
    asked `> 0`, a loop of Converters that returns `0.1 + 0.2` for `0.3` to a
    full Pool would stand still on the rounding of that sum.
  - **The other end of the scale is not this.** With amounts near `10⁻⁶` a
    step can drop one connection's amount as below epsilon while its
    neighbours are above it, and a Converter's fractions then differ by up to
    about `2e-9` as an amount. That is the floor of §5 doing what it says.
  Of 5,153 random graphs with every amount times `10⁹`, 68 had a Converter fed
  at more than one fraction and none has now; at `10⁶` and below no graph
  changes, in any place.

  **Erratum, part 12 (2026-11-16, issue #572) — a planned Gate fed by another
  member passes on what it was handed.** Part 2: "each member then moves
  exactly its planned amounts at its own turn", and I5: no router holds
  anything between steps. For a planned Gate with no Pool line of its own the
  planned amount exists twice. The plan gives it a number, its coefficient
  times the group's number, `((1 / W) · w) · T`; the member before it hands it
  `(T · w) / W`. One amount, worked out in two orders, and the two can differ
  in the last place (`3.4999999999999996` and `3.5` for seven twelfths of 6).
  The Gate moved the least of the two and then asked its `pull all` between
  them:
  - the last place of what it was handed stayed in its inbox and was gone at
    the end of the step, at every scale, for a `pull any` Gate too, with no
    notice;
  - once the amounts were large enough for one last place to be more than
    epsilon (about `10⁷` and up), a `pull all` Gate found itself "short of its
    demand" and moved **nothing**: the whole of what it had been handed was
    gone, with a `held` notice (`3.5 × 10⁹` in the smallest case).
  **The rule.** Such a Gate passes on what is in its inbox, and its `pull all`
  is not asked a second time. No tolerance is involved. The plan has already
  decided what the group moves, its `pull all` members included (a short
  `pull all` source Gate or Converter zeroes the group before anything is
  handed over, parts 2 and 3), and the plan bounds the group by the rooms its
  members deliver into; nothing is left for this Gate to refuse. A Gate with a
  Pool line of its own keeps its test.
  Pinned in `src/engine/gateHandedOn.test.ts`. Not this part, and open on
  issue #572: a `pull all` Gate that asks a Pool for its whole content when
  the Pool holds one unit in the last place less (it stops; nothing is lost),
  and a chain that is not a planned group, where an upstream Gate can hand a
  downstream Gate one last place more than it can place.

  A Converter outside every group whose router input delivers nothing this
  step (its router does not fire, the connection is dead, or a probabilistic
  Gate picked another branch) does not run from its Pools alone: one `f` on
  every connection (I2) is `0`.

  **Exactly one activation per step, `0 ≤ f ≤ 1`** (gap 1). Because a Gate sizes
  its delivery from `accept(C)` (which already caps at `f ≤ 1` and at live
  output headroom via the reservation ledger), `received` never exceeds what `C`
  can consume — **`inbox` is always fully consumed, so no router holds anything
  between steps** (I5).

### Commit

`working` becomes the next `S`. Every Pool is already within `[0, capacity]` by
construction (I3); the commit asserts it. If `ended` was set, the run stops:
an ended state is a fixed point of `step` — the step count and the values do
not change, nothing fires, and the report has no events and no diagnostics
(issue #419). `play()` on an ended run is a no-op; Replay resets first.

---

## 7. Node reference

| Node | Role | reads its edge rate as | `accept` |
|---|---|---|---|
| **Source** | creates resources from nothing, pushes downstream | amount to push per step | — |
| **Pool** | passive storage between steps; the only stateful node. Never auto-pulls or auto-pushes in Engine A | amount to move when pulled | `headroom(P)` |
| **Gate** | pulls, splits by fixed ratio, pushes — holds nothing | split **weight** per outgoing edge | see §6 |
| **Converter** | consumes inputs, produces outputs at its own ratio — holds nothing; ≤ 1 activation/step | consume-per-activation (in), produce-per-activation (out) — a number; a percent (§8, issue #396) and `all` (§8, issue #471 item 5) are refused | see §6 |
| **Drain** | pulls resources and removes them from the system | amount to pull per step | `∞` |
| **End** | any arrival `> epsilon` ends the run and marks it `fired` | amount to pull per step (if pool-fed) | `∞` |

*Erratum (2026-12-16), engine revision 16 and later: in the End row, any
arrival above `0` ends the run and marks it `fired` (the erratum to the End in
§6).*

The number on a resource edge is one value whose role (amount / weight / rate)
is decided by the active node at that end.

---

## 8. Flow expressions

| Form | Parsed to | Engine A `evalDet` |
|---|---|---|
| empty | const 1 | `1` |
| `2`, `0.5` | const | the number (must be finite ≥ 0) |
| `all` | all | `S[sourcePool] − taken[sourcePool]` (`0` on a Source edge). **On a connection whose source or target is a Converter: refused — `0` + run diagnostic** (issue #471 item 5, 2026-11-03): a Converter reads its edges as per-activation rates (§7), and the token there was read as the rate `1` — one unit per activation, whatever the Pool held — while everywhere else it is the Pool as it stands. The diagnostic names the connection and the flow and says which number (`1`) keeps the rate it used to mean; the document is never rewritten. A Converter whose only input or only output is refused does not run (no live input / no live output); with another live input it runs on that input. At a Gate's own input, a Drain and an End `all` is unchanged. |
| `25%` | percent 0.25 | `0.25 · S[sourcePool]` (`0` on a Source edge). **On a connection whose source or target is a Converter: refused — `0` + run diagnostic** (issue #396, 2026-10-30): a Converter reads its edges as per-activation rates (§7), its out-edges and a Converter → Converter edge have no Pool to take a percent of, and the bare fraction gave the token two meanings. The diagnostic names the connection and the expression and says which number (`0.25`) keeps the rate it used to mean; the document is never rewritten. The step's diagnostics reach `simStore.diagnostics` (replaced per step, emptied by Reset and a document change) and the run strip shows them on a line under the run row, read once per change by a status region. |
| `1-3` | range(1,3) | **`0`** + run diagnostic |
| `2D6`, `D6` | dice(2,6) / dice(1,6) | **`0`** + run diagnostic |
| anything else not empty: `1e3`, `1.5e2`, `-2`, `.5`, `1,000`, `+3`, `abc` | const 1 (the parser's fallback) | **the run is refused** (issue #856, 2026-12-10, `ENGINE_REVISION` 24): nothing moves, the step is not consumed, one run diagnostic per line, and the run bars refuse before Play, Step and Monte Carlo with the same finding (`flowFindings`, `src/model/flowValue.ts`). Conserved or not, with or without a kinds table. The flow is judged on the text the engine receives: a number with a unit that resolves is first converted to plain digits (SEMANTICS-M4.md §M4-2), so `1e3 L` runs as 1 m³ and `-2 L` (`-0.002`) is refused. The kinds balance and the run warnings read the same value, and leave a refused line to this finding. The Inspector says why under the Flow field while such a text is there; typing is never blocked. It ran as 1 with no message, while the kinds check read `1e3` as 1000. |
| `@p` (loop-model/2 and later) where the Parameter `p` holds a finite negative value | the reference pass's const 1 ([`SEMANTICS-M2.md`](SEMANTICS-M2.md) §M2-3.1) | **the run is refused** the same way (issue #895, 2026-12-11, `ENGINE_REVISION` 25), with one run diagnostic naming the line and the Parameter. The Inspector shows the Parameter's own value under the Flow field with the refusal beside it, and a probabilistic Gate with such a line out of it shows no chances. The Parameter may hold a negative value; only its use as a flow is refused. It ran as 1 with no message. |

Ranges and dice are **parsed into structured values now** so the editor,
serialisation, and Engine B share one representation. Engine A cannot evaluate
randomness and does **not** substitute a stand-in value — the edge contributes
`0` so a wrong-but-plausible number never appears in a run. One diagnostic per
run: *"N edges use random flow — inactive in deterministic mode; needs Engine
B."* A lower-bound preview may later be an explicit opt-in.

---

## 9. `pull all` vs `pull any`

Per node, across **all** its input edges plus its output headroom:

- **`pull any`** (default): each input edge moves `min(want, avail)`
  independently; the node produces at whatever fraction it can.
- **`pull all`**: if the node cannot pull **every** input edge in full **and**
  place the full result, it moves **`0`** from every edge (atomic). For a Gate
  this is `T = 0` when `T < demand`; for a Converter, `f = 0` when `f < 1`; for
  a Drain/End, `0` when any input edge is short.

`push all` is the Source mirror: full push on every outgoing edge, or nothing.

**Erratum (2026-11-15) — lines between the same pair.** "Every edge in full" is
asked of a Pool **once, for all the lines that share it**: a `pull all` Drain
or End adds up its lines off one Pool before it asks what that Pool holds, and
a `push all` Source adds up its lines into one Pool before it asks that Pool's
headroom (§6 Phase 1, step 1, reads `headroom(target) < Σ evalDet(flow)` over
the edges into that target). Until revision 9 each line was asked alone, so two
lines between the same pair passed one by one: a `pull all` Drain with two `5`
lines off a Pool of 8 reported 5 + 5 = 10 taken while the Pool lost 8, and a
`push all` Source with two `5` lines into a room of 8 pushed 5 + 3. Both now
move nothing; with 10 held, or room for 10, both move 5 + 5. `pull any` and
`push any` are unchanged (5 + 3). A Gate's lines off one Pool share it since
revision 8 (§6 erratum, part 6); a Converter's are grouped by source Pool since
revision 1. Pinned in `src/engine/atomicParallelLines.test.ts`.

A `pull all` **Converter**'s atomicity has to hold even when the shortfall is
only visible *through upstream routers* — an upstream Gate that has already
routed a partial amount into the Converter's inbox must not leave it stranded.
The engine guarantees this by running Phase 2 as a **probe** first (a shadow
pass that mutates nothing and reuses the same branch picks and random draws),
marking every `pull all` Converter that fails to reach `f = 1`, then running the
real Phase 2 once with those Converters treated as non-accepting. Disabling a
short Converter only frees resource for the rest, so the marked set is monotone
and settles within `#pull-all Converters + 1` probes; among Converters
contending for one Pool the canonical-order winner keeps its fill and the losers
are the ones marked. Graphs with no `pull all` Converter skip the probe and run
exactly one committed pass.

A probe must not change what the run *reports*: a probe reuses the memoised
random draw / branch pick, and a diagnostic (a malformed `range` / `dice` flow,
an inert probabilistic gate) is published **only** by the committed pass and
**exactly once** — a bad flow evaluated only on a probe-visited path that is
then disabled raises nothing.

---

## 10. Contention & ordering (Q2)

When two firing nodes pull from the same Pool and it cannot satisfy both:

1. Pull-phase nodes execute in **topological order** over the router DAG (a node
   after every upstream router it depends on).
2. Same topological rank → **ascending node id** ("first created, first
   served").
3. Within one node, multiple input edges are consumed in
   **`(sourceNodeId, edgeId)`** order.
4. Each pull takes from `S[P] − taken[P]`; earlier nodes/edges have priority.
5. A `pull all` node that cannot be satisfied from what remains takes **`0`**,
   leaving it for later nodes.

Because every pull reads the **snapshot** `S` (not `working`), the **final Pool
values are invariant to iteration order** except through this one explicit,
deterministic priority rule (I7). `events` are always emitted in this order.

---

## 11. Capacity & back-pressure (Q3, Q4, Q5)

- A transfer moves `min(demand, sourceAvailable, targetHeadroom)`. Capacity is
  enforced at transfer time, never by discarding an overfill.
- **Multiple producers into one Pool** cannot overfill it: each planned inflow
  is added to `reserved[P]` when the upstream router is executed, and
  `headroom(P)` subtracts `reserved[P]`. Producers execute in the deterministic
  `(topo, id)` order; each sees the headroom the earlier ones left (gap 2).
- Unmoved resources stay upstream (I4): in the source Pool, or unproduced by a
  Source.
- Routers never accumulate (I5): a blocked Gate/Converter pulls less input via
  `accept()`; nothing is left inside a zero-storage node between steps.
- **Converter partial input → proportional output (Q4).** One `f ∈ [0, 1]`
  scales every input consumption and every output production together.
- **Gate remainder (Q5).** The weighted split is exact over reals (no rounding
  remainder). A blocked branch reduces `T` itself (no spill); `demand − T` stays
  in the input Pool.

---

## 12. Invariants (acceptance checks)

| # | Invariant |
|---|---|
| **I1** | **Conservation.** Per step: `Σ Pool(after) = Σ Pool(before) + Σ Source pushes − Σ Drain/End pulls − Σ Converter net loss`. No resource is created or destroyed in transit. |
| **I2** | **Converter proportionality.** Per Converter per step there is a single `f ∈ [0, 1]` with `consumedᵢ = f·inRateᵢ` and `producedₖ = f·outRateₖ` for all its edges. |
| **I3** | **Capacity.** After every step every Pool value is within `[0, capacity]`; any clamp applied is `< epsilon`. |
| **I4** | **Back-pressure retention.** Anything a transfer could not move remains in the upstream Pool, or is not produced by a Source. Nothing is silently dropped. |
| **I5** | **Router zero-storage.** Gates and Converters hold `0` between steps; every `inbox` is fully consumed in the step it is filled. |
| **I6** | **Determinism.** `step` is pure and `initSim` is total. Same graph + same start ⇒ identical `state` sequence and identical `report` on every run and after every Reset. |

**Erratum (issue #471, 2026-11-01).** In I1, `Σ Converter net loss` is the
recipe's difference at the run fraction, `Σ over Converters of f_C · (Σ inRate −
Σ outRate)` — never an amount measured from the events, which would let any
loss pass as "net loss". I2 holds per connection, not per sum of inputs. I3's
clamp is never where a production or a delivery goes: a transfer that would
exceed a Pool's room is sized by that room before it moves (§11), so a clamp
above `epsilon` is a defect, not a correction. The acceptance check
(`src/engine/conservation.test.ts`) tests these four things separately: every
Pool's change equals its events, one `f` per Converter, the net loss from the
recipe, and every Gate ending empty.

| # | Invariant |
|---|---|
| **I7** | **Iteration-order invariance.** The result depends on node/edge iteration order only through the explicit `(topo rank, node id)` / `(sourceNodeId, edgeId)` priority rules; any other ordering of the same nodes yields the same `values` and `events`. |

---

## 13. The six questions, answered

1. **push or pull first?** — Push (Phase 1: Sources), then pull (Phase 2). A
   resource pushed into a Pool this step is pullable only next step; router
   chains still resolve within the step.
2. **Several nodes want the same Pool — order?** — Topological rank, then
   ascending node id; within a node, `(sourceNodeId, edgeId)`. Earlier = higher
   priority; each takes from what remains; `pull all` losers take `0` (§10).
3. **Capacity short — where do the resources stay?** — In the upstream Pool
   (back-pressure), or unproduced by a Source. Never discarded (I3, I4). Multiple
   producers are serialised through the reservation ledger (§11).
4. **Converter gets only part of its input — output proportional?** — Yes. One
   `f ∈ [0, 1]`, exactly one activation per step (I2).
5. **Gate split — the remainder?** — Exact weighted split over reals, no
   rounding remainder. A blocked branch shrinks the gate's total intake (no
   spill); the shortfall stays in the input Pool.
6. **Reset then the same input — same result?** — Yes. No RNG, no hidden state
   (I6).

---

## 14. Representative sample & expected results (test basis)

```
        e1: 3            e2: all         e3: w2 / consume 2
Source ───────► Pool V ─────────► Gate ───────────────────► Converter ──► Pool P
 (auto,        (init 0,         (det.,        │                (2 in → 1 out)   (init 0,
  push any)     cap 10)          pull any)    │ e4: w1                           cap 3)
                                             ▼
                                           Drain D
```

- All nodes `automatic`; all pull nodes `pull any`.
- `e3` rate `2` = Gate weight for that branch **and** Converter consume/activation.
  `e4` rate `1` = Gate's other weight. `e5` (Converter → P) rate `1` =
  produce/activation.

### Variant A — flowing equilibrium

Add **Drain D2** pulling `e6: 1` from Pool P (`pull any`).

| step | V | P | Src→V | V→G | G→C | C→P | G→D | P→D2 | note |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | 0 | 0 | – | – | – | – | – | – | initial |
| 1 | 3 | 0 | 3 | 0 | – | – | – | 0 | gate idle: snapshot `V = 0` |
| 2 | 3 | 1 | 3 | 3 | 2 | 1 | 1 | 0 | first full cycle |
| 3 | 3 | 1 | 3 | 3 | 2 | 1 | 1 | 1 | **equilibrium** |
| ≥3 | 3 | 1 | 3 | 3 | 2 | 1 | 1 | 1 | steady state |

Steady-state balance: in `3` (Source); out `1` (D) + `1` (D2) + `1` (Converter
net loss) = `3`. V `+3 −3 = 0`; P `+1 −1 = 0`. ✔ I1.
`fired` at steady state = {Source, Gate, Converter, Drain D, Drain D2}. At
step 1 only {Source} fired (Gate/D2 activated, moved `0`).

### Variant B — bottleneck deadlock

Same diagram **without D2** — Pool P has no outlet.

| step | V | P | Src→V | V→G | G→C | C→P | G→D | note |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | 0 | 0 | – | – | – | – | – | initial |
| 1 | 3 | 0 | 3 | 0 | – | – | – | gate idle |
| 2 | 3 | 1 | 3 | 3 | 2 | 1 | 1 | |
| 3 | 3 | 2 | 3 | 3 | 2 | 1 | 1 | |
| 4 | 3 | 3 | 3 | 3 | 2 | 1 | 1 | **P at capacity** |
| 5 | 6 | 3 | 3 | 0 | – | – | – | gate stalls; V backs up |
| 6 | 9 | 3 | 3 | 0 | – | – | – | |
| 7 | 10 | 3 | 1 | 0 | – | – | – | **V at capacity; Source back-pressures 3 → 1** |
| 8 | 10 | 3 | 0 | 0 | – | – | – | frozen |
| ≥8 | 10 | 3 | 0 | 0 | – | – | – | stable terminal state |

Steps 5–7: `accept(G) = accept(C) · Σw/w_C = 0` (P full ⇒ `headroom(P) = 0` ⇒
`f_max = 0`), so `T = 0` and the 3 stay in V. Step 7: the Source can place only
`1` of `3`; the other `2` are never created. ✔ I3, I4, I6. `fired` at steps ≥ 5
= {Source} (step 5–6) then {} (step ≥ 8).

### Mini-cases

- **`pull all`:** Drain with `pull all`, input edge `flow 5`, Pool holds `4` ⇒
  pulls `0`; Pool keeps `4`. When the Pool holds `≥ 5` ⇒ pulls exactly `5`.
- **`25%`:** Gate input edge `flow 25%` from a Pool with `S[P] = 10` ⇒
  `want = 2.5`, independent of other pulls from `P` this step.
- **random flow:** Source edge `flow 2D6` ⇒ contributes `0`; run shows the
  "needs Engine B" diagnostic.

---

## 15. Deferred to Engine B / later

- RNG + seed reproducibility; evaluation of `1-3`, `2D6`; opt-in lower-bound preview
- Probabilistic gates; gate **round-robin** (needs discrete tokens)
- Monte-Carlo: many runs, percentile bands, end-step distribution
- State connections: label modifiers, node modifiers, **triggers**, **activators**
- `passive` / `interactive` activation
- Auto-pull / auto-push Pools
- Delay, Queue, Register (formula), Trader
- Typed / multi-colour resources
- **Integer-token mode** — reintroduces split remainders, enables round-robin
- **Gate spill / reroute mode** — a blocked branch's share flows to open branches

---

## 16. Decisions log (resolved for this freeze)

1. **Random flow in Engine A** → contributes `0` (not a min substitute).
2. **Gate** → fixed-ratio splitter, **no spill**.
3. **Amounts** → finite reals with `epsilon = 1e-9`; integer mode deferred (§5).
4. **Gate → Converter** → Gate-driven via `inbox`; the Converter never
   re-pulls that input; every router executes once per step.
5. **`fired`** → actual moved/produced/consumed `> epsilon`; `activated` is the
   separate "was evaluated" set; the UI pulse uses `fired`.

   *Erratum (2026-12-16), engine revision 16 and later: `fired` is "moved,
   produced or consumed anything above `0`"; `events` keeps the `epsilon` floor
   (§2, the engine revision 16 note; [`SEMANTICS-E.md`](SEMANTICS-E.md) §E9 and
   §E15). The `> epsilon` above is the decision as frozen.*
6. **Converter** → exactly one activation per step, `0 ≤ f ≤ 1`.
7. **Multiple producers into one Pool** → serialised via `reserved[P]` ledger in
   `(topo, id)` order.
8. **End** → `accept = ∞`; a `> epsilon` arrival ends the run and counts as
   `fired`.

   *Erratum (2026-12-16), engine revision 16 and later: an arrival above `0`
   ends the run and counts as `fired` (the erratum to the End in §6). The
   `> epsilon` above, and in the End row of the §7 table, is the decision as
   frozen.*
9. **I7** → "Iteration-order invariance" (not full order independence).
