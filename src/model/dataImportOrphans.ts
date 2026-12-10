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

/** #853 — the Parameters that came from one of the rows `keysByTable` names
 *  (table id → row keys), in node order */
export function parametersFromRows(nodes: readonly LoopNode[], keysByTable: ReadonlyMap<string, ReadonlySet<string>>): ParameterRef[] {
  const out: ParameterRef[] = []
  for (const n of nodes) {
    const id = sourceTableOf(n)
    if (id === undefined) continue
    const sourceKey = n.data.kind === 'parameter' ? n.data.sourceKey : undefined
    if (typeof sourceKey === 'string' && keysByTable.get(id)?.has(sourceKey)) out.push({ id: n.id, label: n.data.label })
  }
  return out
}

// A table that STAYS can point at one that is not there, too: a foreign-key
// column carries the id of the table it refers to (`refTableId`). Such a table
// is kept as it is, its rows and their references included. What follows from
// it (review of #823, on the real screens): a refresh of that table is refused
// while a row still holds a reference, and a refresh that changes those
// references re-makes the labels that took a name from the missing table. So
// the screens name each such column. Nothing here changes a column or a row.

/** a foreign-key column of a table that is held, referring to a table by id */
export type TableReferenceRef = {
  readonly sourceTableId: string
  /** the table that holds the column */
  readonly table: string
  readonly sourceColumnId: string
  /** the column's header */
  readonly column: string
  /** the id of the table the column refers to */
  readonly refTableId: string
}

type TableWithColumns = {
  readonly sourceTableId: string
  readonly label: string
  readonly columns: readonly { readonly sourceColumnId: string; readonly role: string; readonly header: string; readonly refTableId?: string }[]
}

function foreignKeyColumns(tables: readonly TableWithColumns[], wanted: (refTableId: string) => boolean): TableReferenceRef[] {
  const out: TableReferenceRef[] = []
  for (const t of tables) {
    for (const c of t.columns) {
      if (c.role !== 'foreignKey' || typeof c.refTableId !== 'string' || c.refTableId === '' || !wanted(c.refTableId)) continue
      out.push({ sourceTableId: t.sourceTableId, table: t.label, sourceColumnId: c.sourceColumnId, column: c.header, refTableId: c.refTableId })
    }
  }
  return out
}

/** the foreign-key columns of `tables` that refer to one of `targetIds`, in
 *  table order and then column order: one entry per column */
export function referencesToTables(tables: readonly TableWithColumns[], targetIds: ReadonlySet<string>): TableReferenceRef[] {
  return foreignKeyColumns(tables, (id) => targetIds.has(id))
}

/** the foreign-key columns of `tables` that refer to a table the document does
 *  not hold, in table order and then column order */
export function referencesWithoutTable(tables: readonly TableWithColumns[]): TableReferenceRef[] {
  const held = new Set(tables.map((t) => t.sourceTableId))
  return foreignKeyColumns(tables, (id) => !held.has(id))
}

/** #855 — how the Parameters an import will make relate to the ones that name a
 *  table the document does not hold. `made` gives each new Parameter's row key and
 *  name. `sameName` counts the old ones that share a new one's row key AND still
 *  carry the same automatic name (`labelAutoComposed`): the diagram may then hold
 *  two Parameters of that name. `keyOnly` counts the other old ones that share a
 *  row key, whose names cannot be compared (renamed by hand, or named otherwise):
 *  all that can be said is that they stay unlinked. A match is never proof that
 *  both came from the same source table, so neither count claims it. */
export function unlinkedAgainstImport(
  nodes: readonly LoopNode[],
  tables: readonly { readonly sourceTableId: string }[],
  made: readonly { readonly sourceKey: string; readonly label: string }[],
): { sameName: number; keyOnly: number } {
  const held = new Set(tables.map((t) => t.sourceTableId))
  const keys = new Set(made.map((m) => m.sourceKey))
  const names = new Set(made.map((m) => `${m.sourceKey}\u0000${m.label}`))
  let sameName = 0
  let keyOnly = 0
  for (const n of nodes) {
    const id = sourceTableOf(n)
    if (id === undefined || held.has(id) || n.data.kind !== 'parameter') continue
    const key = n.data.sourceKey
    if (typeof key !== 'string' || !keys.has(key)) continue
    if (n.data.labelAutoComposed === true && names.has(`${key}\u0000${n.data.label}`)) sameName += 1
    else keyOnly += 1
  }
  return { sameName, keyOnly }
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
