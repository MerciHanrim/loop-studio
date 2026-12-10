// issue #823 — the question asked before a file or a share link that holds more
// imported tables than a document keeps is opened.
//
// Until this, such a document opened as if it were whole: the tables past the
// limit were left out without a word, and the Parameters made from them stayed
// with nothing to say where they came from. Now the count, the tables that would
// be left out and the Parameters made from them are named first, and Cancel
// opens nothing. The file or the link is never changed by either answer.
//
// Review of #823: a table that stays can refer to one left out. Each such
// column is a third list (`overLimitReferenceLine`), said only when there is one.
//
// The stored diagram has its own screen for this (`RecoveryScreen`), with the
// whole lists; a browser's confirm box cuts a long text, so this one names the
// first few and counts the rest.

import { t } from '../i18n'
import { isolateAuto } from '../i18n/bidiIsolate'
import { DI_ROWS_MAX, DI_TABLES_MAX, type OverLimitRead } from '../model/serialize'
import { overLimitReferenceLine, overLimitRowsLine } from './overLimitReferenceLine'

/** how many names of each list the question shows before it counts the rest */
export const OVER_LIMIT_NAMES_SHOWN = 10

/** a table or a Parameter as a list names it: its label, or its id when it has none */
export const overLimitName = (item: { readonly id?: string; readonly sourceTableId?: string; readonly label: string }): string =>
  item.label.trim() !== '' ? item.label : (item.sourceTableId ?? item.id ?? '')

/** the first few entries as list lines, then the count of the rest; `text` is
 *  each line's text, already isolated where it holds a name */
function listLines(texts: readonly string[]): string[] {
  const lines = texts.slice(0, OVER_LIMIT_NAMES_SHOWN).map((text) => `- ${text}`)
  const rest = texts.length - OVER_LIMIT_NAMES_SHOWN
  if (rest > 0) lines.push(t('overLimit.prompt.more', { count: rest }))
  return lines
}
const nameLines = (names: readonly string[]): string[] => listLines(names.map((name) => isolateAuto(name)))

/** the question's text, in the active UI language */
export function overLimitPrompt(over: OverLimitRead, source: 'file' | 'link'): string {
  const tablesOver = over.tables.length > 0
  const rowsOver = over.rows.length > 0
  // #853 — a document can be over the row limit alone: then the question is about
  // rows. Over both limits, the question says both are left out (review of #890:
  // it used to ask about the tables only, while the rows went too)
  const head = tablesOver
    ? rowsOver
      ? source === 'file'
        ? t('overLimit.prompt.both.file', { total: over.total, max: DI_TABLES_MAX, rowsMax: DI_ROWS_MAX })
        : t('overLimit.prompt.both.link', { total: over.total, max: DI_TABLES_MAX, rowsMax: DI_ROWS_MAX })
      : source === 'file'
        ? t('overLimit.prompt.file', { total: over.total, max: DI_TABLES_MAX })
        : t('overLimit.prompt.link', { total: over.total, max: DI_TABLES_MAX })
    : source === 'file'
      ? t('overLimit.prompt.rows.file', { max: DI_ROWS_MAX })
      : t('overLimit.prompt.rows.link', { max: DI_ROWS_MAX })
  const lines = [head]
  if (tablesOver) {
    lines.push('', t('recovery.overLimit.tables', { count: over.tables.length }), ...nameLines(over.tables.map(overLimitName)))
    lines.push('', t('recovery.overLimit.parameters', { count: over.parameters.length }), ...nameLines(over.parameters.map(overLimitName)))
    if (over.parameters.length > 0) lines.push('', t('recovery.overLimit.parametersNote'))
    // said only when there is one: most documents have no such column
    if (over.references.length > 0) {
      lines.push('', t('recovery.overLimit.references', { count: over.references.length }), ...listLines(over.references.map(overLimitReferenceLine)), '', t('overLimit.references.note'))
    }
  }
  // #853 — each table cut to its first rows, with the count left out, and the Parameters made from those rows
  if (rowsOver) {
    lines.push('', t('recovery.overLimit.rows', { count: over.rows.length }), ...listLines(over.rows.map(overLimitRowsLine)))
    lines.push('', t('recovery.overLimit.rowParameters', { count: over.rowParameters.length }), ...nameLines(over.rowParameters.map(overLimitName)))
    if (over.rowParameters.length > 0) lines.push('', t('recovery.overLimit.rowParametersNote'))
  }
  return lines.join('\n')
}
