// #633 — a node's box, the one every reader of a node's size uses: the canvas tap and the connection
// tap (PanSurface), frame membership (frames/frameGeom), the badge plan (edges/badgePlanCache), the
// router (store/routeMap), the drag guides (model/layout/dragSnap) and the free-spot search for a new
// node (store/graphStore). The size is the one React Flow measured, when it has; before that (right
// after a document is opened, a node is added or pasted, an Undo brings one back) it is the node's
// canonical box (./canonicalBox): the widest box its content can take, so a box read before the
// measurement is never smaller than the node as drawn, in either node structure.

import type { LoopNode } from '../../model/types'
import { canonicalBox, type CanonicalBox } from './canonicalBox'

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

/** a node's size: React Flow's measured size, else a size set on the node, else its canonical box */
export function nodeSize(n: SizedNode): { w: number; h: number } {
  const w = n.measured?.width ?? n.width
  const h = n.measured?.height ?? n.height
  if (w != null && h != null) return { w, h }
  const c = canonicalOf(n)
  return { w: w ?? c.w, h: h ?? c.h }
}

/** a node's flow-space box: its position (top-left) and `nodeSize` */
export function nodeBox(n: SizedNode & Pick<LoopNode, 'position'>): { x: number; y: number; w: number; h: number } {
  return { x: n.position.x, y: n.position.y, ...nodeSize(n) }
}
