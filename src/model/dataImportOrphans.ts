// issue #823 — the Parameters whose imported table is not in the document.
//
// A Parameter made by a spreadsheet import carries the id of its table
// (`sourceTableId`, with `sourceKey` and `sourceColumnId`). When the table is not
// among the document's tables — a document opened without the tables past the
// 64-table limit, or one a version before #823 cut down on a reload — the
// Parameter stays, with its value and with those three fields as they were.
// Nothing here changes a node: these are the lists the screens show, so that the
// state is said and not hidden. The fields are never cleared, and a table
// imported later under the same name gets a new id and is not linked to them.

import type { LoopNode } from './types'

/** a Parameter as a list names it */
export type ParameterRef = { readonly id: string; readonly label: string }

const sourceTableOf = (n: LoopNode): string | undefined => {
  const d = n.data
  return d?.kind === 'parameter' && typeof d.sourceTableId === 'string' && d.sourceTableId !== '' ? d.sourceTableId : undefined
}

/** the Parameters that came from one of `tableIds`, in node order */
export function parametersFromTables(nodes: readonly LoopNode[], tableIds: ReadonlySet<string>): ParameterRef[] {
  const out: ParameterRef[] = []
  for (const n of nodes) {
    const id = sourceTableOf(n)
    if (id !== undefined && tableIds.has(id)) out.push({ id: n.id, label: n.data.label })
  }
  return out
}

/** the Parameters that name a table the document does not hold, in node order */
export function parametersWithoutTable(nodes: readonly LoopNode[], tables: readonly { readonly sourceTableId: string }[]): ParameterRef[] {
  const held = new Set(tables.map((t) => t.sourceTableId))
  const out: ParameterRef[] = []
  for (const n of nodes) {
    const id = sourceTableOf(n)
    if (id !== undefined && !held.has(id)) out.push({ id: n.id, label: n.data.label })
  }
  return out
}
