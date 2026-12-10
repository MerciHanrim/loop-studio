import { useId } from 'react'
import { useT } from '../i18n'
import type { OverLimitRead } from '../model/serialize'
import { overLimitName } from '../ui/overLimitPrompt'
import { overLimitReferenceLine, overLimitRowsLine } from '../ui/overLimitReferenceLine'

// issue #823 — what a diagram with more imported tables than a document keeps
// would open without: the tables past the limit and the Parameters made from
// them, each with its count and every name. Shown on the recovery screen and
// again in the confirmation of "open without the last tables", so the choice is
// never made without the names in front of it. The Manage dialog uses the same
// list for the Parameters whose table is not in the document.
//
// A name is the person's own text: it sits alone in its element, isolated by
// markup (`bdi`), and is no part of a translated sentence.
//
// One table can have made hundreds of Parameters, so a list scrolls inside its
// own box. The box takes the keyboard's focus (the arrow keys scroll it) and is
// named by its heading.

/** a heading that says the count, and under it every name, in a box that scrolls */
export function NameList({ kind, head, items, limit }: { kind: string; head: string; items: readonly { key: string; name: string }[]; limit?: number }) {
  const t = useT()
  const headId = useId()
  // #853 — a list that can run to thousands (the Parameters of the rows past the
  // limit) shows its first `limit` names and counts the rest; the heading says the whole count
  const shown = limit === undefined ? items : items.slice(0, limit)
  const rest = items.length - shown.length
  return (
    <>
      <p id={headId} className="overlimit__head" data-name-list-count={kind}>
        {head}
      </p>
      {items.length > 0 ? (
        <ul className="overlimit__list" tabIndex={0} aria-labelledby={headId} data-name-list={kind}>
          {shown.map((item) => (
            <li key={item.key}>
              <bdi dir="auto">{item.name}</bdi>
            </li>
          ))}
          {rest > 0 ? <li data-name-list-more={kind}>{t('overLimit.prompt.more', { count: rest })}</li> : null}
        </ul>
      ) : null}
    </>
  )
}

/** #853 — how many Parameters of the rows past the limit a screen names before it counts the rest */
export const OVER_LIMIT_ROW_PARAMETERS_SHOWN = 100

export function OverLimitLists({ over }: { over: OverLimitRead }) {
  const t = useT()
  return (
    <div className="overlimit" data-over-limit-lists>
      {/* #853 — the table lists only when tables are left out: a document can be over the row limit alone */}
      {over.tables.length > 0 ? (
        <>
          <NameList
            kind="tables"
            head={t('recovery.overLimit.tables', { count: over.tables.length })}
            items={over.tables.map((table) => ({ key: table.sourceTableId, name: overLimitName(table) }))}
          />
          <NameList
            kind="parameters"
            head={t('recovery.overLimit.parameters', { count: over.parameters.length })}
            items={over.parameters.map((parameter) => ({ key: parameter.id, name: overLimitName(parameter) }))}
          />
          {over.parameters.length > 0 ? <p className="overlimit__note">{t('recovery.overLimit.parametersNote')}</p> : null}
        </>
      ) : null}
      {/* #853 — each table cut to its first rows, and the Parameters made from the rows left out */}
      {over.rows.length > 0 ? (
        <>
          <NameList
            kind="rows"
            head={t('recovery.overLimit.rows', { count: over.rows.length })}
            items={over.rows.map((rows) => ({ key: rows.sourceTableId, name: overLimitRowsLine(rows) }))}
          />
          <NameList
            kind="row-parameters"
            head={t('recovery.overLimit.rowParameters', { count: over.rowParameters.length })}
            items={over.rowParameters.map((parameter) => ({ key: parameter.id, name: overLimitName(parameter) }))}
            limit={OVER_LIMIT_ROW_PARAMETERS_SHOWN}
          />
          {over.rowParameters.length > 0 ? <p className="overlimit__note">{t('recovery.overLimit.rowParametersNote')}</p> : null}
        </>
      ) : null}
      {/* review of #823 — a table that STAYS and refers to one left out: each
          such column, with the three names; shown only when there is one */}
      {over.references.length > 0 ? (
        <>
          <NameList
            kind="references"
            head={t('recovery.overLimit.references', { count: over.references.length })}
            items={over.references.map((reference) => ({ key: `${reference.sourceTableId}/${reference.sourceColumnId}`, name: overLimitReferenceLine(reference) }))}
          />
          <p className="overlimit__note" data-over-limit-note="references">
            {t('overLimit.references.note')}
          </p>
        </>
      ) : null}
    </div>
  )
}
