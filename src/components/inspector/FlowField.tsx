// The Inspector's flow field on a resource line: a literal, a Parameter reference or a timetable, and what a
// line's timetable says (#632: moved from Inspector.tsx unchanged).
import { useId } from 'react'
import { parseFlow } from '../../engine'
import { resolveKinds } from '../../model/kinds'
import { hasTableMeaning, hasTimetables } from '../../model/modelVersion'
import { exactDouble, roundTo15Digits } from '../../model/rational'
import { firstUncoveredStep, meaningOf, timetableRef } from '../../model/timetable'
import { useGraphStore } from '../../store/graphStore'
import { useSimStore } from '../../store/simStore'
import { flowRefusalText, timetableRefusalText } from '../../ui/runMessages'
import { useT } from '../../i18n'
import { isolateAuto, isolateLtr } from '../../i18n/bidiIsolate'
import { Field } from './fields'

// ── resource-edge flow, incl. a loop-model/2 parameter reference ─────────
// docs/parameter-inputs.md §PI9.1 — the `flow` field accepts a literal or a
// single `@id` parameter reference. A picker writes `@id`; raw entry is also
// allowed. Committing any leading-`@` value promotes a v1 document to v2 (the
// graphStore latch); a dangling / wrong-kind / malformed reference is flagged
// here without blocking save, and the connection contributes 0 at run time.
export function EdgeFlowField({
  flow,
  params,
  onChange,
  describedBy,
}: {
  flow: string
  params: { id: string; label: string; value: number | null }[]
  onChange: (flow: string) => void
  describedBy?: string
}) {
  const t = useT()
  const timetables = useGraphStore((s) => s.timetables)
  // §RXA7 — the picker lists candidates in the same shape as the Register `@`
  // list (`Name · Parameter · = value`); it still writes a single `@id` and the
  // rest of the `flow` field (literal entry, status line) is unchanged.
  const paramKind = t('canvas.nodeKind.parameter')
  const trimmed = flow.trim()
  const isRef = trimmed.startsWith('@')
  const fx = isRef ? parseFlow(flow, 2) : null
  const refId = fx?.kind === 'param' ? fx.id : null
  const target = refId != null ? params.find((p) => p.id === refId) : undefined

  let status: { text: string; warn: boolean } | null = null
  if (fx?.kind === 'paramBad') {
    status = { text: t('inspector.edge.flowParam.malformed'), warn: true }
  } else if (refId != null) {
    const node = useGraphStore.getState().nodes.find((n) => n.id === refId)
    if (!node) status = { text: t('inspector.edge.flowParam.unknown', { id: isolateLtr(refId) }), warn: true }
    else if ((node.data as { kind?: string }).kind !== 'parameter')
      status = { text: t('inspector.edge.flowParam.notParam', { id: isolateLtr(refId) }), warn: true }
    else {
      const v = (node.data as { value?: unknown }).value
      const finite = typeof v === 'number' && Number.isFinite(v)
      // #895 — the value the Parameter holds, also when it is negative (it showed the 1 the engine ran); a
      // negative one is marked, and the refusal note follows it directly (the reference hint gives way below)
      status = {
        text: `${t('inspector.edge.flowParam.resolved', {
          value: finite ? String(v) : '0',
        })}${target ? `  (${target.label})` : ''}`,
        warn: !finite || v < 0,
      }
    }
  }

  // #856 — the refusal note is outside the label, so it is the input's description and not part of its name
  const refusalNoteId = useId()
  const edgeId = useGraphStore((s) => s.selectedEdgeId)
  const refused = useSimStore((s) => s.flowRefusals.some((f) => f.edgeId === edgeId))
  const described = [describedBy, refused ? refusalNoteId : null].filter(Boolean).join(' ') || undefined

  return (
    <>
    <Field label={t('inspector.field.flow')}>
      {params.length > 0 && (
        <select
          aria-label={t('inspector.edge.flowParam.pickLabel')}
          value={refId ?? ''}
          onChange={(e) => {
            const id = e.target.value
            if (id === '') {
              if (isRef) onChange('1')
            } else onChange(`@${id}`)
          }}
        >
          <option value="">{t('inspector.edge.flowParam.literalOption')}</option>
          {params.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} · {paramKind} · = {p.value == null ? '—' : String(p.value)}
            </option>
          ))}
        </select>
      )}
      {timetables.length > 0 && (
        <select aria-label={t('inspector.edge.timetable.pick')} value={timetableRef(flow) ?? ''} onChange={(e) => onChange(e.target.value === '' ? '1' : `~${e.target.value}`)}>
          <option value="">{t('inspector.edge.flowParam.literalOption')}</option>
          {timetables.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      )}
      <input
        value={flow}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('inspector.edge.flowPlaceholder')}
        // §L9.3 — flow syntax: operators, ids and numbers, never prose
        dir="ltr"
        aria-describedby={described}
      />
      {status && (
        <span
          className={
            status.warn ? 'inspector__note inspector__note--warn' : 'inspector__note'
          }
        >
          {status.text}
        </span>
      )}
      {isRef && !refused && <span className="inspector__note">{t('inspector.edge.flowParam.hint')}</span>}
      <TimetableNote flow={flow} />
    </Field>
    <FlowRefusalNote id={refusalNoteId} />
    </>
  )
}

/** #856 — while the line's flow is one the engine would run as 1 in place of what it says, why the run is
 *  refused and what to write, in the run bar's words (`flowFindings`). Typing is never blocked; `1e3` with a
 *  unit that converts it runs and has no note. Outside the field's label, and named by the input's
 *  `aria-describedby`, so it describes the field instead of joining its name. */
function FlowRefusalNote({ id }: { id: string }) {
  const t = useT()
  const edgeId = useGraphStore((s) => s.selectedEdgeId)
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const refusal = useSimStore((s) => s.flowRefusals.find((f) => f.edgeId === edgeId) ?? null)
  if (!refusal) return null
  return (
    <span id={id} className="inspector__note inspector__note--warn" data-flow-refusal={refusal.reason}>
      {flowRefusalText(refusal, nodes, edges, t)}
    </span>
  )
}

/** loop-model/5 (SEMANTICS-M5.md §M5-2) — what a line's table says: its name,
 *  where the numbers came from, how it is read and what follows its end. A table
 *  is read-only here: its points come in through a file. */
function TimetableNote({ flow }: { flow: string }) {
  const t = useT()
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const id = hasTimetables(modelVersion) ? timetableRef(flow) : null
  const table = useGraphStore((s) => (id === null ? undefined : s.timetables.find((x) => x.id === id)))
  const time = useGraphStore((s) => s.time)
  const timetables = useGraphStore((s) => s.timetables)
  const edgeId = useGraphStore((s) => s.selectedEdgeId)
  const refusal = useSimStore((s) => s.timetableRefusals.find((f) => f.edgeId === edgeId) ?? null)
  // SEMANTICS-M7.md §M7-3 — the last step's amounts, base unit per step, for a table of
  // what the line can move: what was available and what moved are two numbers
  const lastLine = useSimStore((s) => s.series[s.series.length - 1]?.timetableLines?.find((x) => x.edgeId === edgeId) ?? null)
  const lastStepRun = useSimStore((s) => s.series[s.series.length - 1]?.step ?? 0)
  const baseUnit = useGraphStore((s) => {
    const e = s.edges.find((x) => x.id === edgeId)
    return e ? s.kinds.find((k) => k.name === resolveKinds(s.nodes, s.edges).edgeKind.get(e.id))?.baseUnit : undefined
  })
  if (id === null) return null
  if (!table) return <span className="inspector__note inspector__note--warn">{t('inspector.edge.timetable.unknown', { id: isolateLtr(id) })}</span>
  const first = time ? firstUncoveredStep(table, time) : null
  const lastStep = first === null ? null : first - 1
  const available = hasTableMeaning(modelVersion) && meaningOf(table) === 'available'
  const amount = (x: number) => roundTo15Digits(exactDouble(x)) // (#869: near the largest double too)
  return (
    <span className="inspector__notes">
      {refusal && <span className="inspector__note inspector__note--warn">{timetableRefusalText(refusal, timetables, t)}</span>}
      <span className="inspector__note">{t('inspector.edge.timetable.name', { label: isolateAuto(table.label) })}</span>
      {available && <span className="inspector__note" data-means="available">{t('inspector.edge.timetable.means.available')}</span>}
      {available && lastLine && (
        <span className="inspector__note" data-step-amounts="">
          {t('inspector.edge.timetable.availableMoved', { step: lastStepRun, available: isolateLtr(amount(lastLine.planned)), moved: isolateLtr(amount(lastLine.moved)), unit: isolateAuto(baseUnit ?? '') })}
        </span>
      )}
      <span className="inspector__note">{t('inspector.edge.timetable.source', { source: isolateAuto(table.source) })}</span>
      <span className="inspector__note">{t(table.read === 'hold' ? 'inspector.edge.timetable.read.hold' : 'inspector.edge.timetable.read.linear')}</span>
      <span className="inspector__note">{t(TIMETABLE_AFTER_KEY[table.after])}</span>
      {lastStep !== null && <span className="inspector__note">{t('inspector.edge.timetable.lastStep', { step: lastStep })}</span>}
    </span>
  )
}

const TIMETABLE_AFTER_KEY = {
  stop: 'inspector.edge.timetable.after.stop',
  hold: 'inspector.edge.timetable.after.hold',
  zero: 'inspector.edge.timetable.after.zero',
  repeat: 'inspector.edge.timetable.after.repeat',
} as const
