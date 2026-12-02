// docs/diagram-layout.md §DL2.8 (issue #344) — the grid re-placement behind Tidy to grid.
//
// The result follows only from the document and the canonical node boxes
// (`canonicalBox`), so it is the same in every language and on every platform.
// #645 (owner's decision, 2026-12-02): the one-time conversion of a pre-grid
// document when it was opened (`migrateDocument`, the boot's `layoutBoot.ts`,
// the share link's `prepareSharedGraph`) is gone; every document opens with its
// positions as written, and Tidy to grid is the one way to re-place it.

import type { LoopEdge, LoopEdgeData, LoopNode } from '../model/types'
import type { SavedFrame } from '../model/serialize'
import { replaceOnGrid } from '../model/layout/replace'
import { centreInside, fullyInside, LAYOUT_CLEARANCE, rebuildFrameRect } from '../model/layout/frameRebuild'
import { canonicalBox, type CanonicalBox } from '../components/nodes/canonicalBox'

export type ConvertibleDoc = { nodes: LoopNode[]; edges: LoopEdge[]; frames?: SavedFrame[] }
type BoxOf = (node: LoopNode) => CanonicalBox

const framesOf = (doc: ConvertibleDoc, inFrame: (b: { x: number; y: number; w: number; h: number }, r: SavedFrame['rect']) => boolean, boxOf: BoxOf): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  for (const f of doc.frames ?? []) out[f.id] = doc.nodes.filter((n) => inFrame({ ...n.position, ...boxOf(n) }, f.rect)).map((n) => n.id).sort()
  return out
}

/** which nodes each saved frame HELD as the document is drawn: fully inside,
 *  by `boxOf` (the current box), decided BEFORE any node's size or place
 *  changes — so a node that only reached into a frame is never taken in. */
export const heldBeforeConversion = (doc: ConvertibleDoc, boxOf: BoxOf = canonicalBox): Record<string, string[]> =>
  framesOf(doc, fullyInside, boxOf)

/** which nodes each saved frame SHOWS: their centre inside it, by the same
 *  boxes. It never decides membership; the rebuilt frame only covers them, so
 *  no frame edge runs through a node that sat in it (§DL2.9) */
export const coveredBeforeConversion = (doc: ConvertibleDoc, boxOf: BoxOf = canonicalBox): Record<string, string[]> =>
  framesOf(doc, centreInside, boxOf)

/** the document re-placed on the grid (positions, frames, waypoints); every
 *  other field untouched. Deterministic and idempotent. Every node keeps the
 *  Templates' clearance (`LAYOUT_CLEARANCE`, 48 x 32) from the next; each saved
 *  frame is rebuilt around the nodes it held and the nodes it showed, at their
 *  new place and current size, keeping its padding on each side (at least
 *  24 px). `boxBefore` is each node's box as the document is drawn before the
 *  move (Tidy to grid: the current one). */
export function convertLayout<T extends ConvertibleDoc>(doc: T, boxBefore: BoxOf = canonicalBox): T {
  const r = replaceOnGrid(doc.nodes, doc.edges, doc.frames ?? [], canonicalBox, { gap: LAYOUT_CLEARANCE })
  const held = heldBeforeConversion(doc, boxBefore)
  const covered = coveredBeforeConversion(doc, boxBefore)
  const byId = new Map(doc.nodes.map((n) => [n.id, n]))
  const before = (id: string) => ({ ...byId.get(id)!.position, ...boxBefore(byId.get(id)!) })
  const after = (id: string) => ({ ...(r.positions[id] ?? byId.get(id)!.position), ...canonicalBox(byId.get(id)!) })
  const nodes = doc.nodes.map((n) => {
    const p = r.positions[n.id]
    return p && (p.x !== n.position.x || p.y !== n.position.y) ? { ...n, position: { x: p.x, y: p.y } } : n
  })
  const edges = doc.edges.map((e) => {
    const wps = r.waypoints[e.id]
    if (!wps || !e.data) return e
    if (wps.length === 0) {
      // §ER5.1 — the writer never emits `waypoints: []`
      const { waypoints: _drop, ...rest } = e.data as LoopEdgeData & { waypoints?: unknown }
      return { ...e, data: rest as LoopEdgeData }
    }
    return { ...e, data: { ...e.data, waypoints: wps } as LoopEdgeData }
  })
  const frames = doc.frames?.map((f) => {
    const members = [...new Set([...(held[f.id] ?? []), ...(covered[f.id] ?? [])])].sort()
    const rect = rebuildFrameRect(f.rect, members, before, after, r.frames[f.id] ?? f.rect)
    const same = rect.x === f.rect.x && rect.y === f.rect.y && rect.w === f.rect.w && rect.h === f.rect.h
    return same ? f : { ...f, rect }
  })
  return { ...doc, nodes, edges, ...(doc.frames ? { frames } : {}) }
}
