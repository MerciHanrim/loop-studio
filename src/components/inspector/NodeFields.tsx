// The Inspector's field groups for each node kind: a Pool's amounts and folded settings, the flow mode of a
// Source, Drain or Converter, a Gate's distribution, and a Parameter's and a Register's fields (#632: moved from
// Inspector.tsx unchanged).
import { useId, useState } from 'react'
import { readParameterData, readRegisterData } from '../../model/model'
import type { ConverterData, DrainData, GateData, ParameterData, PoolData, RegisterData, SourceData } from '../../model/types'
import { fieldHint, type FieldHint } from '../../model/viewUnits'
import { useRegisterOutcome } from '../../store/registers'
import { useT } from '../../i18n'
import { DraftNumberInput } from '../DraftNumberInput'
import { RegisterExprField } from '../RegisterExprField'
import { usePoolAmount } from '../usePoolAmount'
import { Field, type Patch } from './fields'
import { ResourceTypeField } from './ResourceTypeField'
import { FieldUnitHint, PoolUnitField } from './UnitFields'

// ── node field groups (unchanged) ────────────────────────────────────────

/**
 * A number field whose stored value must be a finite number ≥ 0 (a Pool's
 * `initial` / `capacity` — `initSim` rejects anything else). Same
 * local-draft-until-valid pattern as the Register expression field and the
 * activator offset: the text the user is typing lives in a local draft and
 * only a VALID parse is committed, so `-5`, `1e400` or a half-typed `-` never
 * reach the store (where they used to throw inside the sim store's
 * subscriber and knock every later subscriber off that change). The draft is
 * dropped on blur, snapping the field back to whatever is stored. `allowEmpty`
 * commits `null` for a blank field (capacity = unlimited).
 */
function NonNegativeNumberField({
  label,
  value,
  allowEmpty,
  onCommit,
  hint,
}: {
  label: string
  value: number | null
  allowEmpty: boolean
  onCommit: (n: number | null) => void
  hint?: FieldHint | null
}) {
  const t = useT()
  const hintId = useId()
  const [draftInvalid, setDraftInvalid] = useState(false)
  return (
    <>
      <Field label={label}>
        <DraftNumberInput
          min={0}
          value={value}
          allowEmpty={allowEmpty}
          valid={(n) => n >= 0}
          onCommit={onCommit}
          onInvalidChange={setDraftInvalid}
          aria-describedby={hint ? hintId : undefined}
        />
        {draftInvalid ? (
          <p className="field__hint field__hint--bad">{t('inspector.number.nonNegativeHint')}</p>
        ) : null}
      </Field>
      {hint && <FieldUnitHint id={hintId} hint={hint} />}
    </>
  )
}

export function PoolFields({ id, d, set }: { id: string; d: PoolData; set: Patch }) {
  const t = useT()
  // the current amount: one reading, shared with the phone's selection panel
  const { shownText, decl, fu, reading, time } = usePoolAmount(id, d)
  const hintOf = (value: number | null) => (decl && reading ? fieldHint(value, fu, reading, decl, time, 'stock') : null)
  return (
    <>
      <NonNegativeNumberField
        label={t('inspector.field.startingAmount')}
        value={d.initial}
        allowEmpty={false}
        onCommit={(n) => set({ initial: n ?? 0 })}
        hint={hintOf(d.initial)}
      />
      <PoolUnitField id={id} d={d} set={set} />
      {/* node structure (Lumi, 2026-10-12): the CURRENT amount, read-only and
          apart from the authored starting amount — the whole number for the
          keyboard and touch paths. On the canvas the row is elided when the
          formatted count is wider than the body (nodeStructure overflow rule)
          and its pointer tooltip is no path for those users; the Inspector of
          the selected node, and the sheet a tap opens on the phone, is. */}
      <Field label={t('inspector.field.currentAmount')}>
        <input type="text" className="field__readout" readOnly value={shownText} dir="ltr" />
      </Field>
      <NonNegativeNumberField
        label={t('inspector.field.capacity')}
        value={d.capacity}
        allowEmpty
        onCommit={(n) => set({ capacity: n })}
        hint={hintOf(d.capacity)}
      />
    </>
  )
}

/** a Pool's folded settings (More settings) */
export function PoolDetails({ d, set }: { d: PoolData; set: Patch }) {
  const t = useT()
  return (
    <>
      <Field label={t('inspector.field.flowMode')}>
        <select value={d.mode} onChange={(e) => set({ mode: e.target.value })}>
          <option value="pullAny">{t('enum.flowMode.pullAny')}</option>
          <option value="pullAll">{t('enum.flowMode.pullAll')}</option>
          <option value="pushAny">{t('enum.flowMode.pushAny')}</option>
          <option value="pushAll">{t('enum.flowMode.pushAll')}</option>
        </select>
      </Field>
      <ResourceTypeField value={d.resourceType} onChange={(v) => set({ resourceType: v })} />
    </>
  )
}

export function SourceFields({ d, set }: { d: SourceData; set: Patch }) {
  const t = useT()
  return (
    <Field label={t('inspector.field.flowMode')}>
      <select value={d.mode} onChange={(e) => set({ mode: e.target.value })}>
        <option value="pushAny">{t('enum.flowMode.pushAny')}</option>
        <option value="pushAll">{t('enum.flowMode.pushAll')}</option>
      </select>
    </Field>
  )
}

export function DrainFields({ d, set }: { d: DrainData; set: Patch }) {
  const t = useT()
  return (
    <Field label={t('inspector.field.flowMode')}>
      <select value={d.mode} onChange={(e) => set({ mode: e.target.value })}>
        <option value="pullAny">{t('enum.flowMode.pullAny')}</option>
        <option value="pullAll">{t('enum.flowMode.pullAll')}</option>
      </select>
    </Field>
  )
}

export function GateFields({ d, set }: { d: GateData; set: Patch }) {
  const t = useT()
  return (
    <Field label={t('inspector.field.distribution')}>
      <select value={d.distribution} onChange={(e) => set({ distribution: e.target.value })}>
        <option value="deterministic">{t('enum.distribution.deterministic')}</option>
        <option value="probabilistic">{t('enum.distribution.probabilistic')}</option>
      </select>
    </Field>
  )
}

export function ConverterFields({ d, set }: { d: ConverterData; set: Patch }) {
  const t = useT()
  return (
    <Field label={t('inspector.field.flowMode')}>
      <select value={d.mode} onChange={(e) => set({ mode: e.target.value })}>
        <option value="pullAny">{t('enum.flowMode.pullAny')}</option>
        <option value="pullAll">{t('enum.flowMode.pullAll')}</option>
      </select>
    </Field>
  )
}

// ── loop-model/1 (SEMANTICS-M.md) ────────────────────────────────────────

/** #615 — a Parameter's Value, Min, Max or Step: any finite number. While the
 *  draft is not one (a half-typed `-` or `1e`, an overflow such as `1e400`, or
 *  a blank where none is allowed) the field says so, as a Pool's capacity does
 *  for its own rule; a number, an allowed blank, or leaving the field clears it. */
function FiniteNumberField({
  label,
  value,
  allowEmpty,
  onCommit,
}: {
  label: string
  value: number | null
  allowEmpty: boolean
  onCommit: (n: number | null) => void
}) {
  const t = useT()
  const [draftInvalid, setDraftInvalid] = useState(false)
  return (
    <Field label={label}>
      <DraftNumberInput value={value} allowEmpty={allowEmpty} onCommit={onCommit} onInvalidChange={setDraftInvalid} />
      {draftInvalid ? <p className="field__hint field__hint--bad">{t('inspector.number.finiteHint')}</p> : null}
    </Field>
  )
}

export function ParameterFields({ d, set }: { d: ParameterData; set: Patch }) {
  const t = useT()
  // advisory notices from the defensive read (§M1.2) — value-out-of-range etc.
  const read = readParameterData(d)
  const notices = read.ok ? read.notices : []
  // #393 A — the four number fields take the local-draft-until-valid pattern
  // (`DraftNumberInput`): only a finite parse is committed, so a leading `-`
  // or a `1e400` never reaches the store; a blank min / max / step clears it
  const optional = (key: 'min' | 'max' | 'step') => (n: number | null) => set({ [key]: n ?? undefined })
  return (
    <>
      <FiniteNumberField label={t('inspector.field.value')} value={d.value} allowEmpty={false} onCommit={(n) => { if (n != null) set({ value: n }) }} />
      <Field label={t('inspector.field.unit')}>
        {/* §L9.3 — a unit is user-authored graph data, not an engine token: the
            canvas face `.nodef__unit` takes `auto` for the same reason. */}
        <input dir="auto" value={d.unit ?? ''} onChange={(e) => set({ unit: e.target.value || undefined })} />
      </Field>
      <FiniteNumberField label={t('inspector.field.min')} value={d.min ?? null} allowEmpty onCommit={optional('min')} />
      <FiniteNumberField label={t('inspector.field.max')} value={d.max ?? null} allowEmpty onCommit={optional('max')} />
      <FiniteNumberField label={t('inspector.field.step')} value={d.step ?? null} allowEmpty onCommit={optional('step')} />
      {notices.includes('PARAM_VALUE_OUT_OF_RANGE') && (
        <p className="inspector__note">{t('inspector.parameter.outOfRange')}</p>
      )}
      {(notices.includes('PARAM_RANGE_INVALID') || notices.includes('PARAM_STEP_INVALID')) && (
        <p className="inspector__note">{t('inspector.parameter.hintIncoherent')}</p>
      )}
      <p className="inspector__note">{t('inspector.parameter.noPorts')}</p>
    </>
  )
}

export function RegisterFields({ id, d, set }: { id: string; d: RegisterData; set: Patch }) {
  const t = useT()
  // docs/register-expression-authoring.md §RXA3 — the expression field is now
  // the reference-aware editor: `@` autocomplete + a name read-back + a live
  // value breakdown. It owns its own `draft`-until-parseable commit gate
  // (unchanged semantics — local-only until it parses, reset from `d.expr` on a
  // node switch / undo), so RegisterFields just forwards `set({ expr })`.
  const read = readRegisterData(d)
  const notices = read.ok ? read.notices : []
  const outcome = useRegisterOutcome(id)
  return (
    <>
      <RegisterExprField
        id={id}
        expr={d.expr}
        outcome={outcome}
        onCommit={(expr) => set({ expr })}
        label={t('inspector.field.expression')}
      />

      <Field label={t('inspector.field.unit')}>
        {/* §L9.3 — user-authored, as in `ParameterFields` above */}
        <input dir="auto" value={d.unit ?? ''} onChange={(e) => set({ unit: e.target.value || undefined })} />
      </Field>
      <Field label={t('inspector.field.format')}>
        <select value={d.format ?? 'float'} onChange={(e) => set({ format: e.target.value })}>
          <option value="int">{t('enum.format.int')}</option>
          <option value="float">{t('enum.format.float')}</option>
          <option value="percent">{t('enum.format.percent')}</option>
        </select>
      </Field>
      {notices.includes('REG_FORMAT_INVALID') && (
        <p className="inspector__note">{t('inspector.register.formatInvalid')}</p>
      )}
      <p className="inspector__note">{t('inspector.register.noStore')}</p>
    </>
  )
}
