import { useMemo } from 'react'
import { normalizeResourceType } from '../model/model/resourceType'
import type { LoopEdge, LoopNode, NodeKind } from '../model/types'
import { useGraphStore } from '../store/graphStore'
import {
  EDGE_CLASSES,
  NODE_KINDS,
  UNTYPED,
  useFilterStore,
  type EdgeClass,
} from '../store/filterStore'

// docs/large-graph-readability.md §LGR3.2 — the transient-filter view layer.
// PURE + hooks, mirroring focusSet.ts: turns the ephemeral filter selections
// into the set of node / edge ids React Flow should render `hidden`. No
// GraphDoc / store mutation, no expression parsing.

const edgeClassOf = (e: Pick<LoopEdge, 'data'>): EdgeClass => {
  // `hint` is not in `LoopEdgeData` — it only exists on the revision Review
  // surface (§VL6). Read `kind` structurally so a future dependency-hint edge
  // still composes; a canvas edge is only ever `resource` / `state`.
  const k = (e.data as { kind?: string } | undefined)?.kind
  if (k === 'state') return 'state'
  if (k === 'hint') return 'hint'
  return 'resource'
}

const isResourceEdge = (e: Pick<LoopEdge, 'data'>): boolean =>
  (e.data?.kind ?? 'resource') === 'resource'

const readResourceType = (raw: unknown): string => normalizeResourceType(raw).value ?? UNTYPED

/**
 * The distinct resource-type entries **present in the open graph** — normalised
 * (§M4.1), deduped, sorted — collected from pool `data.resourceType` and
 * `resource`-edge `data.resourceType`. A free-form string, NOT a fixed palette.
 * The untyped bucket is a separate always-present entry (rendered by the panel),
 * so this returns only the typed strings.
 */
/**
 * The edge classes **actually present in the open graph**, in canonical order
 * (§LGR3.2). Like the resource-type list, this is derived from the graph — so a
 * plain canvas offers only `resource` / `state`, and `hint` (a Review-only
 * dotted edge, `docs/visual-language.md` §VL6) shows up only if such an edge is
 * ever fed in. An empty graph offers no edge-class filter at all.
 */
export function graphEdgeClasses(edges: readonly LoopEdge[]): EdgeClass[] {
  const present = new Set<EdgeClass>()
  for (const e of edges) present.add(edgeClassOf(e))
  return EDGE_CLASSES.filter((c) => present.has(c))
}

/**
 * The node kinds **actually present in the open graph**, canonical order
 * (§LGR3.2). Same graph-derived rule as the edge-class and resource-type lists —
 * a filter never offers a kind the current graph does not contain (no dead
 * always-0 option). Internally all eight kinds stay supported.
 */
export function graphNodeKinds(nodes: readonly LoopNode[]): NodeKind[] {
  const present = new Set<NodeKind>()
  for (const n of nodes) present.add(n.data.kind)
  return NODE_KINDS.filter((k) => present.has(k))
}

export function graphResourceTypes(
  nodes: readonly LoopNode[],
  edges: readonly LoopEdge[],
): string[] {
  const typed = new Set<string>()
  for (const n of nodes) {
    if (n.data.kind !== 'pool') continue
    const v = normalizeResourceType((n.data as { resourceType?: unknown }).resourceType).value
    if (v != null) typed.add(v)
  }
  for (const e of edges) {
    if (!isResourceEdge(e)) continue
    const v = normalizeResourceType(
      (e.data as { resourceType?: unknown } | undefined)?.resourceType,
    ).value
    if (v != null) typed.add(v)
  }
  return [...typed].sort((a, b) => a.localeCompare(b))
}

export type HiddenSet = {
  readonly nodes: ReadonlySet<string>
  readonly edges: ReadonlySet<string>
} | null

export type FilterSelections = {
  hiddenEdgeClasses: ReadonlySet<EdgeClass>
  hiddenResourceTypes: ReadonlySet<string>
  hiddenNodeKinds: ReadonlySet<NodeKind>
}

/**
 * Pure. `null` when no filter is active (⇒ nothing hidden). Otherwise the node /
 * edge ids to render `hidden`:
 *  - a node whose kind is filtered, or a **pool** whose resource type is filtered;
 *  - an edge whose class is filtered, or a **resource** edge whose resource type
 *    is filtered, or an edge **incident to a hidden node** (§LGR3.2).
 */
export function computeHidden(
  nodes: readonly LoopNode[],
  edges: readonly LoopEdge[],
  f: FilterSelections,
): HiddenSet {
  if (
    f.hiddenEdgeClasses.size === 0 &&
    f.hiddenResourceTypes.size === 0 &&
    f.hiddenNodeKinds.size === 0
  ) {
    return null
  }

  const rtActive = f.hiddenResourceTypes.size > 0
  const rtHidden = (raw: unknown): boolean => rtActive && f.hiddenResourceTypes.has(readResourceType(raw))

  const hiddenNodes = new Set<string>()
  for (const n of nodes) {
    if (f.hiddenNodeKinds.has(n.data.kind)) {
      hiddenNodes.add(n.id)
    } else if (
      n.data.kind === 'pool' &&
      rtHidden((n.data as { resourceType?: unknown }).resourceType)
    ) {
      hiddenNodes.add(n.id)
    }
  }

  const hiddenEdges = new Set<string>()
  for (const e of edges) {
    if (
      f.hiddenEdgeClasses.has(edgeClassOf(e)) ||
      (isResourceEdge(e) &&
        rtHidden((e.data as { resourceType?: unknown } | undefined)?.resourceType)) ||
      hiddenNodes.has(e.source) ||
      hiddenNodes.has(e.target)
    ) {
      hiddenEdges.add(e.id)
    }
  }

  return { nodes: hiddenNodes, edges: hiddenEdges }
}

/** The resource-type strings in the open graph (typed only; the panel adds the
 *  untyped bucket). Recomputes only on a node / edge change. */
export function useGraphResourceTypes(): string[] {
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  return useMemo(() => graphResourceTypes(nodes, edges), [nodes, edges])
}

/** The edge classes present in the open graph, canonical order. */
export function useGraphEdgeClasses(): EdgeClass[] {
  const edges = useGraphStore((s) => s.edges)
  return useMemo(() => graphEdgeClasses(edges), [edges])
}

/** The node kinds present in the open graph, canonical order. */
export function useGraphNodeKinds(): NodeKind[] {
  const nodes = useGraphStore((s) => s.nodes)
  return useMemo(() => graphNodeKinds(nodes), [nodes])
}

/** The live hidden set: `null` unless a filter is active. Recomputes only when
 *  the selections or the graph change — never on pan / zoom / hover / a sim
 *  step (LGR-INV-1 / -7). */
export function useHiddenSet(): HiddenSet {
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const hiddenEdgeClasses = useFilterStore((s) => s.hiddenEdgeClasses)
  const hiddenResourceTypes = useFilterStore((s) => s.hiddenResourceTypes)
  const hiddenNodeKinds = useFilterStore((s) => s.hiddenNodeKinds)
  return useMemo(
    () =>
      computeHidden(nodes, edges, { hiddenEdgeClasses, hiddenResourceTypes, hiddenNodeKinds }),
    [nodes, edges, hiddenEdgeClasses, hiddenResourceTypes, hiddenNodeKinds],
  )
}

// #854 — the Filter hid elements from the drawing only; the selection, the
// Delete key, the `]` / `[` walk and the Pan tool's hit test never read it, so a
// hidden node or connection could be selected and deleted (and the autosave kept
// the deletion). The rule now (Lumi, 2026-12-10): what the Filter hides is not
// selected or deleted from the canvas. A hidden node picked by name (the Model
// list) stays selected, and the Inspector says it is hidden.

/** the hidden set now, outside React: the Delete owner, the walk, the Pan tool */
export function currentHidden(): HiddenSet {
  const g = useGraphStore.getState()
  return computeHidden(g.nodes, g.edges, useFilterStore.getState())
}

/** the connections that are drawn: those `hidden` holds left out (a connection
 *  to a hidden node is in it); the same list when nothing is hidden */
export function drawnEdges<E extends { id: string }>(edges: readonly E[], hidden: HiddenSet): readonly E[] {
  return hidden ? edges.filter((e) => !hidden.edges.has(e.id)) : edges
}

/** the elements `now` hides that `before` did not */
export function newlyHidden(now: HiddenSet, before: HiddenSet): { nodes: string[]; edges: string[] } {
  if (!now) return { nodes: [], edges: [] }
  return {
    nodes: [...now.nodes].filter((id) => !before?.nodes.has(id)),
    edges: [...now.edges].filter((id) => !before?.edges.has(id)),
  }
}

/** #854 — when the Filter's settings change, a selected element it now hides
 *  leaves the selection: its `selected` mark through the `select` changes a
 *  click sends (never React Flow's `setNodes`, see `selectOnly`), and the one
 *  the Inspector shows. Only elements that BECOME hidden: a hidden node picked
 *  by name before stays picked. Returns the unsubscribe. */
export function dropNewlyHiddenFromSelection(): () => void {
  return useFilterStore.subscribe((s, prev) => {
    if (s.hiddenEdgeClasses === prev.hiddenEdgeClasses && s.hiddenResourceTypes === prev.hiddenResourceTypes && s.hiddenNodeKinds === prev.hiddenNodeKinds) return
    const g = useGraphStore.getState()
    const gone = newlyHidden(computeHidden(g.nodes, g.edges, s), computeHidden(g.nodes, g.edges, prev))
    const nodeIds = new Set(gone.nodes)
    const edgeIds = new Set(gone.edges)
    const nodeMarks = g.nodes.filter((n) => n.selected && nodeIds.has(n.id)).map((n) => ({ id: n.id, type: 'select' as const, selected: false }))
    const edgeMarks = g.edges.filter((e) => e.selected && edgeIds.has(e.id)).map((e) => ({ id: e.id, type: 'select' as const, selected: false }))
    if (nodeMarks.length) g.onNodesChange(nodeMarks)
    if (edgeMarks.length) g.onEdgesChange(edgeMarks)
    const shownNode = g.selectedNodeId != null && nodeIds.has(g.selectedNodeId)
    const shownEdge = g.selectedEdgeId != null && edgeIds.has(g.selectedEdgeId)
    if (shownNode || shownEdge) {
      const after = useGraphStore.getState()
      after.setSelection(shownNode ? null : after.selectedNodeId, shownEdge ? null : after.selectedEdgeId)
    }
  })
}

// #892 (Lumi, 2026-12-14) — a node added from the tool row (or dragged from it, or picked in the Insert
// menu), or a structure inserted from the File menu, was made hidden when the Filter hid its kind: selected,
// but drawn nowhere, and gone for good after the next click. What an add creates is shown now: the add takes
// out of the Filter exactly the selections that would hide it, and every other selection stays. The panel
// stays true to "ticked = hidden", so other elements of an unticked kind or type are drawn again too. The
// Filter is never part of history: undoing the add leaves the Filter as the add left it.

/** Pure. The selections in `f` that hide one of `nodes` or `edges` (what an add just created): a node's
 *  kind; a pool's resource type (the untyped bucket for none); a connection's class, and a resource
 *  connection's type. A connection to a node of `nodes` is shown once that node is. Each list is empty when
 *  nothing in them is hidden. */
export function selectionsHiding(
  nodes: readonly LoopNode[],
  edges: readonly LoopEdge[],
  f: FilterSelections,
): { nodeKinds: NodeKind[]; resourceTypes: string[]; edgeClasses: EdgeClass[] } {
  const nodeKinds = new Set<NodeKind>()
  const resourceTypes = new Set<string>()
  const edgeClasses = new Set<EdgeClass>()
  for (const n of nodes) {
    if (f.hiddenNodeKinds.has(n.data.kind)) nodeKinds.add(n.data.kind)
    if (n.data.kind === 'pool') {
      const t = readResourceType((n.data as { resourceType?: unknown }).resourceType)
      if (f.hiddenResourceTypes.has(t)) resourceTypes.add(t)
    }
  }
  for (const e of edges) {
    const c = edgeClassOf(e)
    if (f.hiddenEdgeClasses.has(c)) edgeClasses.add(c)
    if (isResourceEdge(e)) {
      const t = readResourceType((e.data as { resourceType?: unknown } | undefined)?.resourceType)
      if (f.hiddenResourceTypes.has(t)) resourceTypes.add(t)
    }
  }
  return {
    nodeKinds: NODE_KINDS.filter((k) => nodeKinds.has(k)),
    resourceTypes: [...resourceTypes],
    edgeClasses: EDGE_CLASSES.filter((c) => edgeClasses.has(c)),
  }
}

/** #892 — run an add (`add`), then take out of the Filter the selections that hide what it actually
 *  created: the nodes and connections in the graph afterwards that were not there before. An add that made
 *  nothing (refused, cancelled, failed, locked) leaves the Filter as it was. Returns what `add` returned. */
export function showWhatIsAdded<T>(add: () => T): T {
  const before = useGraphStore.getState()
  const hadNodes = new Set(before.nodes.map((n) => n.id))
  const hadEdges = new Set(before.edges.map((e) => e.id))
  const result = add()
  const after = useGraphStore.getState()
  const nodes = after.nodes.filter((n) => !hadNodes.has(n.id))
  const edges = after.edges.filter((e) => !hadEdges.has(e.id))
  if (nodes.length === 0 && edges.length === 0) return result
  const f = useFilterStore.getState()
  const hiding = selectionsHiding(nodes, edges, f)
  if (hiding.nodeKinds.length + hiding.resourceTypes.length + hiding.edgeClasses.length === 0) return result
  useFilterStore.setState({
    hiddenNodeKinds: new Set([...f.hiddenNodeKinds].filter((k) => !hiding.nodeKinds.includes(k))),
    hiddenResourceTypes: new Set([...f.hiddenResourceTypes].filter((t) => !hiding.resourceTypes.includes(t))),
    hiddenEdgeClasses: new Set([...f.hiddenEdgeClasses].filter((c) => !hiding.edgeClasses.includes(c))),
  })
  return result
}
