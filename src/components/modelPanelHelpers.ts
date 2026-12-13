import { useReactFlow } from '@xyflow/react'
import type { useT } from '../i18n'
import { isolateAuto } from '../i18n/bidiIsolate'
import type { ResourceKindDecl } from '../model/kinds'
import { normalizeResourceType } from '../model/model/resourceType'
import { anyRunRule } from '../model/runRule'
import type { Timetable } from '../model/timetable'
import type { LoopEdge, LoopNode } from '../model/types'
import { fieldUnitText, type DocTime, type FieldUnit } from '../model/units'
import { selectOnly, useGraphStore } from '../store/graphStore'

// docs/workbench.md — what the workbench's left panel and the Inspector share with the model panels:
// revealing a node from a list, whether the Inputs tab has a panel, the kinds a graph names, and a field
// unit's option label. A module of its own so that ModelPanels.tsx exports only components (#712).

export const kindOf = (el: { data?: unknown }): string | undefined =>
  (el.data as { kind?: unknown } | undefined)?.kind as string | undefined

/** select a node / edge from a list and bring it into view, keeping the
 *  current zoom (read-through — §MS5.1). Every list of the workbench's left
 *  panel — the Model list and the Inputs tab's panels — reveals the same way
 *  (Lumi, 2026-10-19): a node already wholly in view does not move the
 *  canvas; one outside it is brought just inside, with the smallest move.
 *  Applied with a plain (instant) `setViewport` — `fitView` / `setCenter`,
 *  and even `setViewport` with a `{ duration }` transition, silently no-op
 *  here because the pan runs from outside `<ReactFlow>`'s own subtree. */
export function useReveal(): (nodeId: string | null, edgeId: string | null) => void {
  const nodes = useGraphStore((s) => s.nodes)
  const { setViewport, getViewport } = useReactFlow()
  return (nodeId, edgeId) => {
    // the selection and each element's own `selected` mark, as a click on the
    // canvas sets them (not React Flow's `setNodes`: see `selectOnly`)
    selectOnly({ node: nodeId ?? undefined, edge: edgeId ?? undefined })
    const n = nodeId ? nodes.find((x) => x.id === nodeId) : null
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect()
    if (n && pane) {
      const m = (n as { measured?: { width?: number; height?: number } }).measured
      const w = m?.width ?? 60
      const h = m?.height ?? 30
      const v = getViewport()
      // the node's box on screen, with its outside name (a published name box)
      const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`)
      const label = el?.querySelector('.nodef__label')?.getBoundingClientRect()
      const body = el?.getBoundingClientRect()
      // (no element to read: its box from the document position)
      const fromDoc = { left: pane.left + v.x + n.position.x * v.zoom, top: pane.top + v.y + n.position.y * v.zoom, right: pane.left + v.x + (n.position.x + w) * v.zoom, bottom: pane.top + v.y + (n.position.y + h) * v.zoom }
      const rect = body && label ? { left: Math.min(body.left, label.left), top: Math.min(body.top, label.top), right: Math.max(body.right, label.right), bottom: Math.max(body.bottom, label.bottom) } : (body ?? fromDoc)
      const M = 24 // keep this far inside the pane
      const dx = rect.left < pane.left + M ? pane.left + M - rect.left : rect.right > pane.right - M ? pane.right - M - rect.right : 0
      const dy = rect.top < pane.top + M ? pane.top + M - rect.top : rect.bottom > pane.bottom - M ? pane.bottom - M - rect.bottom : 0
      if (dx !== 0 || dy !== 0) void setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom })
    }
  }
}

/** the kinds a graph names: every Pool `resourceType` and every connection
 *  annotation, normalised as §M4.1 identifies them, in ascending order */
export function namedKinds(nodes: readonly LoopNode[], edges: readonly LoopEdge[]): string[] {
  const out = new Set<string>()
  for (const n of nodes) {
    if (kindOf(n) !== 'pool') continue
    const v = normalizeResourceType((n.data as { resourceType?: unknown }).resourceType).value
    if (v !== null) out.add(v)
  }
  for (const e of edges) {
    if (kindOf(e) !== 'resource') continue
    const v = normalizeResourceType((e.data as { resourceType?: unknown } | undefined)?.resourceType).value
    if (v !== null) out.add(v)
  }
  return [...out].sort()
}

/** what the document holds beside its nodes and lines that decides the Inputs tab's panels */
export type ModelPanelsDoc = { kinds: readonly ResourceKindDecl[]; time: DocTime | undefined; timetables: readonly Timetable[] }

/** whether the Kinds panel shows, the panel where the unit lists and the step
 *  length are authored (loop-model/3 and /4, §M4-3): a kind the graph names or
 *  the document declares, or — #880 — a step length or a timetable, so that a
 *  document holding either can always reach its step row (a table cannot run
 *  without a step length, §M5-5), also once no kind is left */
export function hasKindsPanel(nodes: readonly LoopNode[], edges: readonly LoopEdge[], doc: ModelPanelsDoc): boolean {
  return doc.kinds.length > 0 || doc.time !== undefined || doc.timetables.length > 0 || namedKinds(nodes, edges).length > 0
}

/** whether the Inputs tab has a panel to show: a Parameter or a Register, the
 *  Kinds panel (`hasKindsPanel`), or a run rule. The one rule for the tab and
 *  for `ModelPanels` itself (#880: written twice, neither counted a step length
 *  or a timetable) */
export function hasModelPanels(nodes: readonly LoopNode[], edges: readonly LoopEdge[], doc: ModelPanelsDoc): boolean {
  return nodes.some((n) => kindOf(n) === 'parameter' || kindOf(n) === 'register') || hasKindsPanel(nodes, edges, doc) || anyRunRule(nodes)
}

/** the option label of a field unit: the base unit's name (or "base unit"),
 *  a unit name, `L/min`, `MW`; a rate field says "per step" where the
 *  amount is per step */
export function unitOptionLabel(t: ReturnType<typeof useT>, fu: FieldUnit, decl: ResourceKindDecl, role: 'stock' | 'rate'): string {
  const name = fu.kind === 'base' ? (decl.baseUnit ?? t('inspector.unit.base')) : fu.kind === 'rate' ? fu.unit.name : fu.unit.name
  if (role === 'rate' && (fu.kind === 'base' || (fu.kind === 'amount' && !fu.per))) return t('inspector.unit.perStep', { unit: isolateAuto(name) })
  return fieldUnitText(fu) || name
}
