// The Inspector's unit fields: a Pool's and a resource line's unit with the confirm sheet for a value that
// changes, the unit hint under a number, and the flow field with its hint (#632: moved from Inspector.tsx
// unchanged).
import { useId, useMemo, useState } from 'react'
import { convertersWhoseVerdictChanges, kindFindings, resolveKinds, type ResourceKindDecl } from '../../model/kinds'
import { rulesFollowingTank } from '../../model/runRule'
import type { LoopEdgeData, PoolData } from '../../model/types'
import { fieldUnitOptions, fieldUnitText, poolKindName, previewUnitChange, resolveFieldUnit, type FieldUnit } from '../../model/units'
import { fieldHint, outflowReading, type FieldHint } from '../../model/viewUnits'
import { useGraphStore } from '../../store/graphStore'
import { useViewUnitsStore } from '../../store/viewUnitsStore'
import { useT } from '../../i18n'
import { isolateAuto, isolateLtr } from '../../i18n/bidiIsolate'
import { ConfirmDialog } from '../ConfirmDialog'
import { unitOptionLabel } from '../modelPanelHelpers'
import { Field, type Patch } from './fields'
import { EdgeFlowField } from './FlowField'

// ── units (loop-model/4, SEMANTICS-M4.md §M4-2 / §M4-4) ─────────────────────

/** the §M4-4 confirm sheet's body for a re-expressed value that does not
 *  terminate within 15 digits: the exact value as far as it goes, the value
 *  that would be stored and its deviation, every number under R≈ */
function unitChangeBody(
  t: ReturnType<typeof useT>,
  from: string | number,
  to: FieldUnit,
  decl: ResourceKindDecl,
  p: Extract<NonNullable<ReturnType<typeof previewUnitChange>>, { exact: false }>,
): string {
  const unit = fieldUnitText(to) || decl.baseUnit || t('inspector.unit.base')
  return t('inspector.unit.change.body', {
    from: isolateLtr(String(from)),
    exact: isolateLtr(p.exactShown),
    unit: isolateAuto(unit),
    rounded: isolateLtr(p.rounded),
    deviation: isolateLtr(p.deviation.text),
    base: isolateAuto(decl.baseUnit ?? t('inspector.unit.base')),
  })
}

type PendingUnitChange = { body: string; apply: () => void }

/** the confirm a unit change that cannot be exact waits for (§M4-4, D10):
 *  nothing is stored until the person confirms the rounded value; cancel
 *  leaves the field as it was. There is no "keep the number" action. */
function UnitChangeConfirm({ pending, onDone }: { pending: PendingUnitChange | null; onDone: () => void }) {
  const t = useT()
  return (
    <ConfirmDialog
      open={pending !== null}
      title={t('inspector.unit.change.title')}
      body={pending?.body ?? ''}
      confirmLabel={t('inspector.unit.change.confirm')}
      onConfirm={() => {
        pending?.apply()
        onDone()
      }}
      onCancel={onDone}
    />
  )
}

/** a Pool's unit select (stock role): the base unit and the kind's amount
 *  units, never a rate. A change re-expresses `initial` and `capacity`
 *  exactly or asks first. Nothing while the Pool's kind declares no unit. */
export function PoolUnitField({ id, d, set }: { id: string; d: PoolData; set: Patch }) {
  const t = useT()
  const kinds = useGraphStore((s) => s.kinds)
  const time = useGraphStore((s) => s.time)
  const nodes = useGraphStore((s) => s.nodes)
  const changePoolUnit = useGraphStore((s) => s.changePoolUnit)
  const [pending, setPending] = useState<PendingUnitChange | null>(null)
  const decl = kinds.find((k) => k.name === poolKindName(d))
  if (!decl || !decl.units?.length) return null
  const options = fieldUnitOptions(decl, time, 'stock')
  const cur = resolveFieldUnit(d.unit, decl, time, 'stock')
  const change = (text: string) => {
    const to = resolveFieldUnit(text, decl, time, 'stock')
    const unitPatch = text === '' ? { unit: undefined } : { unit: text }
    const pi = previewUnitChange(d.initial, cur, to, time)
    const pc = d.capacity == null ? null : previewUnitChange(d.capacity, cur, to, time)
    const textOf = (p: NonNullable<ReturnType<typeof previewUnitChange>>) => (p.exact ? p.value : p.rounded)
    const valueOf = (p: NonNullable<ReturnType<typeof previewUnitChange>>) => Number(textOf(p))
    // §M6-9 — a rule in this Pool's own unit moves with it, as `initial` and `capacity`
    // do, so the same amount stays the same amount
    const followers = rulesFollowingTank(nodes, id).map(({ stage, rule }) => ({ stage, rule, level: previewUnitChange(rule.level!, cur, to, time), band: previewUnitChange(rule.band!, cur, to, time) }))
    const rules = followers.map(({ stage, rule, level, band }) => ({ stage, rule: { ...rule, level: level ? textOf(level) : rule.level, band: band ? textOf(band) : rule.band } }))
    const patch = { ...unitPatch, initial: pi ? valueOf(pi) : d.initial, ...(pc ? { capacity: valueOf(pc) } : {}) }
    const apply = () => (rules.length > 0 ? changePoolUnit(id, patch, rules) : set(patch))
    const ruled = followers.flatMap(({ rule, level, band }) => [
      ...(level && !level.exact ? [{ p: level, from: rule.level! }] : []),
      ...(band && !band.exact ? [{ p: band, from: rule.band! }] : []),
    ])
    const inexact = pi && !pi.exact ? { p: pi, from: d.initial as string | number } : pc && !pc.exact ? { p: pc, from: d.capacity as string | number } : (ruled[0] ?? null)
    if (inexact === null) return apply()
    setPending({ body: unitChangeBody(t, inexact.from, to, decl, inexact.p), apply })
  }
  return (
    <>
      <Field label={t('inspector.field.authoredUnit')}>
        <select value={fieldUnitText(cur)} onChange={(e) => change(e.target.value)}>
          {options.map((fu) => (
            <option key={fieldUnitText(fu)} value={fieldUnitText(fu)}>
              {unitOptionLabel(t, fu, decl, 'stock')}
            </option>
          ))}
        </select>
      </Field>
      <UnitChangeConfirm pending={pending} onDone={() => setPending(null)} />
    </>
  )
}

/** a resource connection's unit select (rate role): the base unit per step,
 *  each amount unit per step and — once the document declares a step length
 *  — per second / minute / hour / day, and each rate unit. A change
 *  re-expresses a constant `flow` exactly or asks first; the sheet names the
 *  Converters whose balance verdict the rounded value would move. Nothing
 *  while the connection's kind declares no unit. */
export function EdgeUnitField({ edgeId, ed, setData }: { edgeId: string; ed: Extract<LoopEdgeData, { kind: 'resource' }>; setData: (data: LoopEdgeData) => void }) {
  const t = useT()
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const kinds = useGraphStore((s) => s.kinds)
  const time = useGraphStore((s) => s.time)
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const [pending, setPending] = useState<PendingUnitChange | null>(null)
  const kindName = useMemo(() => resolveKinds(nodes, edges).edgeKind.get(edgeId) ?? null, [nodes, edges, edgeId])
  const decl = kindName === null ? undefined : kinds.find((k) => k.name === kindName)
  if (!decl || (!decl.units?.length && !decl.rateUnits?.length)) return null
  const options = fieldUnitOptions(decl, time, 'rate')
  const cur = resolveFieldUnit(ed.unit, decl, time, 'rate')
  const change = (text: string) => {
    const to = resolveFieldUnit(text, decl, time, 'rate')
    const unit = text === '' ? undefined : text
    const p = previewUnitChange(ed.flow, cur, to, time)
    if (p === null || p.exact) return setData({ ...ed, kind: 'resource', unit, flow: p ? p.value : ed.flow })
    const next = { ...ed, kind: 'resource' as const, unit, flow: p.rounded }
    const after = edges.map((e) => (e.id === edgeId ? { ...e, data: next } : e))
    const moved = convertersWhoseVerdictChanges(kindFindings(nodes, edges, kinds, modelVersion, time), kindFindings(nodes, after, kinds, modelVersion, time))
    const label = (id: string) => ((nodes.find((n) => n.id === id)?.data as { label?: string } | undefined)?.label || id)
    const body = unitChangeBody(t, ed.flow, to, decl, p) + (moved.length > 0 ? ` ${t('inspector.unit.change.verdicts', { converters: isolateAuto(moved.map(label).join(', ')) })}` : '')
    setPending({ body, apply: () => setData(next) })
  }
  return (
    <>
      <Field label={t('inspector.field.authoredUnit')}>
        <select value={fieldUnitText(cur)} onChange={(e) => change(e.target.value)}>
          {options.map((fu) => (
            <option key={fieldUnitText(fu)} value={fieldUnitText(fu)}>
              {unitOptionLabel(t, fu, decl, 'rate')}
            </option>
          ))}
        </select>
        {!time && <span className="inspector__note">{t('inspector.unit.needsStep')}</span>}
      </Field>
      <UnitChangeConfirm pending={pending} onDone={() => setPending(null)} />
    </>
  )
}

/** §M4-10 — the read-only line under a number field. It sits outside the field's
 *  label so the field keeps its name; the field points at it by `id`. */
export function FieldUnitHint({ id, hint }: { id: string; hint: FieldHint }) {
  const t = useT()
  const text = `${hint.number} ${hint.unit}`
  return (
    <p id={id} className="field__hint field__hint--unit">
      {hint.perStep ? t('inspector.unit.perStep', { unit: isolateAuto(text) }) : isolateAuto(text)}
    </p>
  )
}

/** a resource connection's flow field, with its value in the Kinds panel's
 *  reading under it (§M4-10) */
export function EdgeFlowWithHint({ edgeId, ed, params, onChange }: { edgeId: string; ed: Extract<LoopEdgeData, { kind: 'resource' }>; params: { id: string; label: string; value: number | null }[]; onChange: (flow: string) => void }) {
  const hintId = useId()
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const kinds = useGraphStore((s) => s.kinds)
  const time = useGraphStore((s) => s.time)
  const outflowViews = useViewUnitsStore((s) => s.outflowViews)
  const kindName = useMemo(() => resolveKinds(nodes, edges).edgeKind.get(edgeId) ?? null, [nodes, edges, edgeId])
  const decl = kindName === null ? undefined : kinds.find((k) => k.name === kindName)
  const hint = decl ? fieldHint(ed.flow, resolveFieldUnit(ed.unit, decl, time, 'rate'), outflowReading(outflowViews, decl, time), decl, time, 'rate') : null
  return (
    <>
      <EdgeFlowField flow={ed.flow} params={params} onChange={onChange} describedBy={hint ? hintId : undefined} />
      {hint && <FieldUnitHint id={hintId} hint={hint} />}
    </>
  )
}
