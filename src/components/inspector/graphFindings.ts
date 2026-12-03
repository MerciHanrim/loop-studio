// The Inspector's two whole-graph findings, worked out again only when what they read changes (#632): the kind
// findings (`kindFindings`) and the resource-type mismatches (`resourceTypeMismatches`). Both read the nodes' ids
// and `data` in order, and the connections; the kind findings also read the kinds table, the model version and
// the step length. A drag moves a node: the store hands out a new `nodes` array on every pointer move, but no
// node's `data`, the node order, `edges`, `kinds`, `time` or `modelVersion` changes, so the last result still
// holds. Each computation keeps its last call. The same node ids and `data` objects in the same order, and the
// same other inputs by identity, return the last result; anything else works it out afresh. The store replaces
// a node's `data` and the `edges` array on every change, never edits them in place, so an edit, an Undo, a
// deletion or another document is always a fresh call.
import { kindFindings, type KindFinding, type ResourceKindDecl } from '../../model/kinds'
import { resourceTypeMismatches, type ResourceMismatchFinding } from '../../model/model'
import type { ModelSemanticsVersion } from '../../model/modelVersion'
import type { LoopEdge, LoopNode } from '../../model/types'
import type { DocTime } from '../../model/units'

/** the same nodes for these computations: the same ids and `data` objects, in the same order */
function sameNodeData(a: readonly LoopNode[], b: readonly LoopNode[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i]!.id !== b[i]!.id || a[i]!.data !== b[i]!.data) return false
  return true
}

let lastKind: {
  nodes: readonly LoopNode[]
  edges: readonly LoopEdge[]
  kinds: readonly ResourceKindDecl[]
  modelVersion: ModelSemanticsVersion
  time: DocTime | undefined
  result: KindFinding[]
} | null = null

/** `kindFindings` for the Inspector, reused while its inputs are unchanged */
export function inspectorKindFindings(
  nodes: readonly LoopNode[],
  edges: readonly LoopEdge[],
  kinds: readonly ResourceKindDecl[],
  modelVersion: ModelSemanticsVersion,
  time: DocTime | undefined,
): KindFinding[] {
  const l = lastKind
  if (l && l.edges === edges && l.kinds === kinds && l.modelVersion === modelVersion && l.time === time && sameNodeData(l.nodes, nodes)) return l.result
  const result = kindFindings(nodes, edges, kinds, modelVersion, time)
  lastKind = { nodes, edges, kinds, modelVersion, time, result }
  return result
}

let lastMismatch: { nodes: readonly LoopNode[]; edges: readonly LoopEdge[]; result: ResourceMismatchFinding[] } | null = null

/** loop-model/1 §M4.3 — advisory mismatch findings for the whole graph, reused while its inputs are unchanged.
 *  Deterministic, computation-neutral. */
export function inspectorResourceMismatches(nodes: readonly LoopNode[], edges: readonly LoopEdge[]): ResourceMismatchFinding[] {
  const l = lastMismatch
  if (l && l.edges === edges && sameNodeData(l.nodes, nodes)) return l.result
  const result = resourceTypeMismatches({
    resourceEdges: edges
      .filter((e) => (e.data as { kind?: string } | undefined)?.kind !== 'state')
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        resourceType: (e.data as { resourceType?: unknown } | undefined)?.resourceType,
      })),
    nodeKind: (id) => (nodes.find((n) => n.id === id)?.data as { kind?: string } | undefined)?.kind,
    nodeResourceType: (id) =>
      (nodes.find((n) => n.id === id)?.data as { resourceType?: unknown } | undefined)?.resourceType,
  })
  lastMismatch = { nodes, edges, result }
  return result
}
