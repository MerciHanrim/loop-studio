// review of #823 — one line for a foreign-key column of a table that stays and
// the table left out that it refers to.
//
// The line is one catalog sentence holding three names of the person's own (the
// table that stays, the column's header, the table left out), so each is
// isolated on its own inside it. It is shown in the lists of the recovery
// screen and of the confirmation dialog, and in the confirm box a file or a
// share link asks (`overLimitPrompt`), which has no markup to lean on.

import { t } from '../i18n'
import { isolateAuto } from '../i18n/bidiIsolate'
import type { LeftOutRows, OverLimitReference } from '../model/serialize'

/** a table as a list names it: its label, or its id when it has none */
const tableName = (label: string, id: string): string => (label.trim() !== '' ? label : id)

/** #853 — one line for a table a read cuts to its first rows: its name (isolated,
 *  as above), how many rows are left out and how many it holds */
export const overLimitRowsLine = (rows: LeftOutRows): string =>
  t('overLimit.rows.line', { table: isolateAuto(tableName(rows.label, rows.sourceTableId)), leftOut: rows.leftOut, total: rows.total })

export const overLimitReferenceLine = (reference: OverLimitReference): string =>
  t('overLimit.reference.line', {
    table: isolateAuto(tableName(reference.table, reference.sourceTableId)),
    header: isolateAuto(reference.column),
    target: isolateAuto(tableName(reference.target.label, reference.target.sourceTableId)),
  })
