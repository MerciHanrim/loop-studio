// #633 — a node's box, the one every reader of a node's size uses: the canvas tap and the connection
// tap (PanSurface), frame membership (frames/frameGeom), the badge plan (edges/badgePlanCache), the
// router (store/routeMap), the drag guides (model/layout/dragSnap, given `nodeSize` by its callers)
// and the free-spot search for a new node (store/graphStore). The size is the one React Flow
// measured, when it has. Before that (right after a document is opened, a node is added or pasted,
// an Undo brings one back, or while a view filter hides a node that was never drawn) it is the size
// the node structure draws it at: the symbol's cell in the default structure, where every node is
// drawn 56 × 56 (./symbol), and in the `?nodes=inside` structure, whose width and height follow the
// content, the node's canonical box (./canonicalBox), the widest box that content can take.

import type { LoopNode } from '../../model/types'
import { canonicalBox, type CanonicalBox } from './canonicalBox'
import { CELL } from './symbol'

/** where the node structure is read from. The UI store owns it and hands its reader in when it loads
 *  (`uiStore.ts`): this module cannot import the store, which the graph store's own imports would
 *  then reach while the graph store is still loading. Until then: the default structure. */
let structureOf: () => 'inside' | 'outside' = () => 'outside'

/** the UI store's reader of the node structure (called once, by `uiStore.ts`) */
export function readNodeStructureFrom(read: () => 'inside' | 'outside'): void {
  structureOf = read
}

/** what the box reads of a node; `type` and `data` are what the canonical box is worked out from */
export type SizedNode = Pick<LoopNode, 'type' | 'data'> & {
  measured?: { width?: number | null; height?: number | null } | null
  width?: number | null
  height?: number | null
}

/** the canonical box of each node `data` object, with the kind it was worked out for. The box
 *  follows only the node's kind and data, and the store replaces a node's `data` on every change,
 *  never edits it in place, so the same object always gives the same box. The router reads every
 *  node's size on each request, which is many times while a just-opened document is measured. */
const canonical = new WeakMap<object, { type: unknown; box: CanonicalBox }>()

function canonicalOf(n: SizedNode): CanonicalBox {
  const hit = canonical.get(n.data)
  if (hit && hit.type === n.type) return hit.box
  const box = canonicalBox(n as LoopNode)
  canonical.set(n.data, { type: n.type, box })
  return box
}

const SYMBOL_CELL: CanonicalBox = { w: CELL, h: CELL }

/** the size of a node React Flow has not measured yet, by the node structure it will be drawn in */
function unmeasuredSize(n: SizedNode): CanonicalBox {
  return structureOf() === 'outside' ? SYMBOL_CELL : canonicalOf(n)
}

/** a node's size: React Flow's measured size, else a size set on the node, else `unmeasuredSize` */
export function nodeSize(n: SizedNode): { w: number; h: number } {
  const w = n.measured?.width ?? n.width
  const h = n.measured?.height ?? n.height
  if (w != null && h != null) return { w, h }
  const c = unmeasuredSize(n)
  return { w: w ?? c.w, h: h ?? c.h }
}

/** a node's flow-space box: its position (top-left) and `nodeSize` */
export function nodeBox(n: SizedNode & Pick<LoopNode, 'position'>): { x: number; y: number; w: number; h: number } {
  return { x: n.position.x, y: n.position.y, ...nodeSize(n) }
}
