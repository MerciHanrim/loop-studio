// The Inspector's state-line editing: a trigger's delay, an activator's condition, a label's expression and
// the label-timing preset (#632: moved from Inspector.tsx unchanged).
import { useId, useState } from 'react'
import {
  classifyLabelTiming,
  eligibleLabelPreset,
  parseActivatorExpr,
  parseDelay,
  parseLabelExpr,
  resolveParamRhs,
  type LabelParse,
  type LabelPresetReasonA,
  type LabelPresetReasonB,
  type LabelTimingClass,
} from '../../engine'
import type { LoopEdgeData, NodeKind, StateEdgeData } from '../../model/types'
import { useGraphStore } from '../../store/graphStore'
import { useUiStore } from '../../store/uiStore'
import { useIsMobile } from '../../ui/media'
import { useT, type MessageKey } from '../../i18n'
import { isolateAuto, isolateLtr } from '../../i18n/bidiIsolate'
import { DraftNumberInput } from '../DraftNumberInput'
import { Field, FieldDiv } from './fields'

const ACT_HINT_KEY = {
  empty: 'stateExpr.activator.hint.empty',
  'op-only': 'stateExpr.activator.hint.opOnly',
  'not-a-comparison': 'stateExpr.activator.hint.notAComparison',
  'non-finite': 'stateExpr.activator.hint.nonFinite',
} satisfies Record<string, MessageKey>
const LABEL_HINT_KEY = {
  empty: 'stateExpr.label.hint.empty',
  'not-an-assignment': 'stateExpr.label.hint.notAnAssignment',
  'non-finite': 'stateExpr.label.hint.nonFinite',
} satisfies Record<string, MessageKey>

// ── state-edge editing ────────────────────────────────────────────────────

export function TriggerFields({
  ed,
  setData,
}: {
  ed: StateEdgeData
  setData: (data: LoopEdgeData) => void
}) {
  const t = useT()
  const raw = ed.delay
  // #615 item 1 — the draft rule of the other number fields: a real blank removes
  // the delay, only a whole number ≥ 0 is stored, and anything else (a half-typed
  // `-`, `-2`, `1.5`) is a draft that stores nothing. Before, every key stored
  // `Number(v)`: `-` removed the delay, `-2` and `1.5` were saved, and each key
  // reset the run. The hint follows the draft; a value already stored invalid (a
  // file) still reads as bad, and the engine still runs it as 0 with a diagnostic.
  const [draftInvalid, setDraftInvalid] = useState(false)
  const ok = !draftInvalid && (raw == null || parseDelay(raw).ok)
  return (
    <Field label={t('inspector.field.delay')}>
      <DraftNumberInput
        min={0}
        step={1}
        value={typeof raw === 'number' ? raw : null}
        allowEmpty
        valid={(n) => Number.isInteger(n) && n >= 0}
        onCommit={(n) => setData({ ...ed, delay: n ?? undefined })}
        onInvalidChange={setDraftInvalid}
        aria-invalid={!ok || undefined}
      />
      {ok ? (
        <p className="field__hint">{t('inspector.delay.ok')}</p>
      ) : (
        <p className="field__hint field__hint--bad">{t('inspector.delay.bad')}</p>
      )}
    </Field>
  )
}

type TFn = ReturnType<typeof useT>

/** the literal-RHS hint (`ACT_RE`, unchanged, PA1) reuses the existing
 *  `inspector.activator.describe` wording. Its one caller, `ActivatorField`,
 *  calls it only for a literal comparison value: a Parameter term is always
 *  resolved live there (#644 removed the `@id ± N` fallback, which was never
 *  reached). §L9.4 — a plain number has no internal order to break and no
 *  direction of its own, so it is not isolated. */
function describeActivator(t: TFn, op: string, n: number): string {
  return t('inspector.activator.describe', { op, n })
}
function describeLabel(t: TFn, p: Extract<LabelParse, { ok: true }>): string {
  const amount = p.token === 'S' ? t('inspector.label.amountSource') : String(p.n)
  if (p.op === '=') return t('inspector.label.describe.set', { amount })
  return p.op === '+'
    ? t('inspector.label.describe.add', { amount })
    : t('inspector.label.describe.subtract', { amount })
}

// ── docs/parameter-activator.md §PA7 — the activator authoring surface ────
// A Parameter picker mirroring `EdgeFlowField`'s shape (a `<select>` +
// the existing literal `<input>`, both editing the SAME `expr` string) plus
// an offset control and a LIVE resolved-value preview — the actual fix for
// §PA2's off-by-one: an author sets the offset to `-1` and immediately SEES
// the effective number (`pity ≥ 2`), rather than trusting `HARD_PITY - 1`
// arithmetic by eye. The preview calls the SAME `resolveParamRhs` the engine
// evaluates against (`stateExpr.ts`), so it can never show a number the
// engine wouldn't actually gate on.
export function ActivatorField({
  ed,
  setData,
  params,
}: {
  ed: StateEdgeData
  setData: (data: LoopEdgeData) => void
  params: { id: string; label: string; value: number | null }[]
}) {
  const t = useT()
  // two separate hook calls (never short-circuited) — Rules of Hooks
  const isMobile = useIsMobile()
  const lockedDesktop = useUiStore((s) => s.canvasLocked)
  const readOnly = isMobile || lockedDesktop
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const uid = useId()

  const raw = ed.expr ?? ''
  const res = parseActivatorExpr(raw, modelVersion)
  const paramKind = t('canvas.nodeKind.parameter')

  const currentOp = res.ok ? res.op : '>='
  const isParamForm = res.ok && res.rhs.kind === 'param'
  const currentParamId = res.ok && res.rhs.kind === 'param' ? res.rhs.id : ''
  const currentOffset = res.ok && res.rhs.kind === 'param' ? res.rhs.offset : 0

  let hint: string
  let hintOk: boolean
  if (!res.ok) {
    hint = t('inspector.stateExpr.noEffect', { hint: t(ACT_HINT_KEY[res.reason]) })
    hintOk = false
  } else if (res.rhs.kind === 'literal') {
    hint = describeActivator(t, res.op, res.rhs.n)
    hintOk = true
  } else {
    const rhs = res.rhs
    const resolution = resolveParamRhs(rhs, (id) => {
      const node = useGraphStore.getState().nodes.find((n) => n.id === id)
      if (!node) return undefined
      return { kind: (node.data as { kind?: string }).kind ?? '', value: (node.data as { value?: unknown }).value }
    })
    const offsetText = rhs.offset === 0 ? '' : ` ${rhs.offset > 0 ? '+' : '−'} ${Math.abs(rhs.offset)}`
    if (resolution.ok) {
      const target = params.find((p) => p.id === rhs.id)
      hint = t('inspector.activator.preview.resolved', {
        op: currentOp,
        threshold: resolution.threshold,
        paramLabel: isolateAuto(target?.label ?? rhs.id),
        offsetText,
        // = resolution.threshold - rhs.offset, but reading the Parameter's
        // own current value directly (rather than back-computing) stays
        // correct even if a future rounding rule ever made the two diverge.
        paramValue: target?.value ?? resolution.threshold - rhs.offset,
      })
      hintOk = true
    } else {
      const key: MessageKey =
        resolution.reason === 'unknown'
          ? 'inspector.activator.preview.unknown'
          : resolution.reason === 'not-param'
            ? 'inspector.activator.preview.notParam'
            : resolution.reason === 'non-finite'
              ? 'inspector.activator.preview.nonFinite'
              : 'inspector.activator.preview.overflow'
      hint = t(key, { id: isolateLtr(rhs.id), kind: resolution.kind ?? '' })
      hintOk = false
    }
  }

  if (readOnly) {
    return (
      <FieldDiv label={t('inspector.field.condition')}>
        <p className={`field__hint activatorfield__preview ${hintOk ? 'field__hint--ok' : 'field__hint--bad'}`}>
          {hint}
        </p>
      </FieldDiv>
    )
  }

  const writeOffset = (n: number) => {
    const suffix = n === 0 ? '' : ` ${n > 0 ? '+' : '-'} ${Math.abs(n)}`
    setData({ ...ed, expr: `${currentOp} @${currentParamId}${suffix}` })
  }
  const pickParam = (id: string) => {
    if (id === '') {
      setData({ ...ed, expr: `${currentOp} 0` }) // no sensible literal to guess — a plain 0 to edit from
      return
    }
    const suffix = currentOffset === 0 ? '' : ` ${currentOffset > 0 ? '+' : '-'} ${Math.abs(currentOffset)}`
    setData({ ...ed, expr: `${currentOp} @${id}${suffix}` })
  }

  return (
    <FieldDiv label={t('inspector.field.condition')}>
      {params.length > 0 && (
        <select
          id={`activatorParam-${uid}`}
          className="activatorfield__param"
          aria-label={t('inspector.activator.paramPicker.pickLabel')}
          value={currentParamId}
          onChange={(e) => pickParam(e.target.value)}
        >
          <option value="">{t('inspector.activator.paramPicker.literalOption')}</option>
          {params.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} · {paramKind} · = {p.value == null ? '—' : String(p.value)}
            </option>
          ))}
        </select>
      )}
      <input
        className="activatorfield__expr"
        aria-label={t('inspector.field.condition')}
        value={raw}
        placeholder={t('inspector.expr.activatorPlaceholder')}
        // §L9.3 — an expression
        dir="ltr"
        aria-invalid={!hintOk}
        onChange={(e) => setData({ ...ed, expr: e.target.value })}
      />
      {isParamForm && (
        <>
          <span className="inspector__subfield-label" id={`activatorOffsetLabel-${uid}`}>
            {t('inspector.activator.offsetLabel')}
          </span>
          {/* #631 — a live number field on the shared draft rule (docs/draft-fields.md):
              a `-` typed alone, or anything not a whole number, is a draft that stores
              nothing and is marked; leaving the field shows the stored offset. Its text
              rule is its own, unchanged: only `-?digits` is stored (`1e2` and `1.0`,
              numbers to the browser, are not). The picker and the expression field
              need the focus, so the field is left, and its draft dropped, before
              either changes the expression. */}
          <DraftNumberInput
            id={`activatorOffset-${uid}`}
            className="activatorfield__offset"
            aria-labelledby={`activatorOffsetLabel-${uid}`}
            step={1}
            value={currentOffset}
            allowEmpty={false}
            acceptsText={(text) => /^-?\d+$/.test(text)}
            onCommit={(n) => {
              if (n !== null) writeOffset(n)
            }}
          />
        </>
      )}
      <p className={`field__hint activatorfield__preview ${hintOk ? 'field__hint--ok' : 'field__hint--bad'}`}>{hint}</p>
    </FieldDiv>
  )
}

export function ExprField({
  ed,
  setData,
  labelClass,
}: {
  ed: StateEdgeData
  setData: (data: LoopEdgeData) => void
  /** docs/label-timing-authoring.md §LTA5 path 2 — when the edge is
   *  classified `afterPull` and the parsed modifier is an `S`-form, this
   *  field's own hint (not just the radiogroup) says so, per
   *  free-text-input rules (never blocks the commit). */
  labelClass?: LabelTimingClass
}) {
  const t = useT()
  const raw = ed.expr ?? ''
  const res = parseLabelExpr(raw)

  // §LTA5 path 2 — an S-form modifier under "On source fire" still commits
  // (free-text input, never blocked, RXA-INV-5 precedent) but is flagged like
  // any other no-effect state, not the normal "describes the effect" hint.
  const sFormUnderAfterPull = labelClass === 'afterPull' && res.ok && res.token === 'S'
  const hint = sFormUnderAfterPull
    ? t('inspector.labelTiming.warnSForm')
    : res.ok
      ? describeLabel(t, res)
      : t('inspector.stateExpr.noEffect', { hint: t(LABEL_HINT_KEY[res.reason]) })
  const hintOk = res.ok && !sFormUnderAfterPull

  return (
    <Field label={t('inspector.field.modifier')}>
      <input
        value={raw}
        placeholder={t('inspector.expr.labelPlaceholder')}
        // §L9.3 — an expression
        dir="ltr"
        aria-invalid={!res.ok || sFormUnderAfterPull}
        onChange={(e) => setData({ ...ed, expr: e.target.value })}
      />
      <p className={`field__hint ${hintOk ? 'field__hint--ok' : 'field__hint--bad'}`}>{hint}</p>
    </Field>
  )
}

// ── docs/label-timing-authoring.md — the label-timing preset control ───────
// CSU8 slice 3. Bundles `timing` / `when` into one native two-option radio
// group (LTA-D1/D10) so the control can never freshly author a
// SEMANTICS-S3.md §S3-5 fail-closed combination (LTA-INV-1/3). See
// `classifyLabelTiming` / `eligibleLabelPreset` (src/engine/stateExpr.ts) —
// the ONE shared source for what a stored value means and what the current
// graph context allows (LTA-D8/D12).

const REASON_KEY: Record<LabelPresetReasonA | LabelPresetReasonB, MessageKey> = {
  'target-not-pool': 'inspector.labelTiming.warnTargetNotPool',
  'modifier-invalid': 'inspector.labelTiming.warnModifierInvalid',
  'source-not-pool': 'inspector.labelTiming.warnSourceNotPool',
  'source-not-router': 'inspector.labelTiming.warnSourceNotRouter',
  's-form': 'inspector.labelTiming.warnSForm',
}

/** raw stored value for the §LTA4.4 unsupported message — never blank, never
 *  a non-string coerced silently; anything other than a non-empty string
 *  reads as "—" (an existing "no value" convention in this app, e.g.
 *  `panels.summary.noValue`). */
const rawOrDash = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : '—')

export function LabelTimingField({
  ed,
  setData,
  sourceKind,
  targetKind,
}: {
  ed: StateEdgeData
  setData: (data: LoopEdgeData) => void
  sourceKind: NodeKind | undefined
  targetKind: NodeKind | undefined
}) {
  const t = useT()
  // two separate hook calls (never short-circuited) — Rules of Hooks
  const isMobile = useIsMobile()
  const lockedDesktop = useUiStore((s) => s.canvasLocked)
  const readOnly = isMobile || lockedDesktop
  // On mobile, the hidden desktop `.inspector` and `MobileInspectorSheet`'s own
  // Inspector can both be mounted at once — a fixed id/name would duplicate in
  // the DOM (invalid HTML, an ambiguous `aria-describedby` target). `useId()`
  // gives each mounted instance its own prefix; applied in both branches below
  // (not just the editable one) so a hidden-vs-shown pair never collides
  // regardless of which rendering path either instance takes.
  const uid = useId()
  const groupLineId = `labelTiming-groupline-${uid}`
  const reasonAId = `labelTiming-reasonA-${uid}`
  const reasonBId = `labelTiming-reasonB-${uid}`
  const radioName = `labelTiming-${uid}`
  const classified = classifyLabelTiming(ed.timing, ed.when)
  const modifier = parseLabelExpr(ed.expr ?? '')
  const { eligible, reasonA, reasonB } = eligibleLabelPreset({ targetKind, sourceKind, modifier })

  const pickAlways = () => {
    const { timing: _timing, when: _when, ...rest } = ed
    setData(rest as LoopEdgeData)
  }
  const pickAfterPull = () => setData({ ...ed, timing: 'afterPull', when: 'source-fired' })

  // §LTA6.2 — the ONE line under the group: `unsupported` takes priority over
  // any eligibility reason; otherwise the CHECKED option's own reason (if it
  // has one) is reused verbatim; otherwise the normal preview for whichever
  // preset is checked.
  const checkedReason = classified === 'phase0' ? reasonA : classified === 'afterPull' ? reasonB : undefined
  const isWarningLine = classified === 'unsupported' || !!checkedReason
  const groupLine =
    classified === 'unsupported'
      ? t('inspector.labelTiming.unsupported', {
          timing: isolateAuto(rawOrDash(ed.timing)),
          when: isolateAuto(rawOrDash(ed.when)),
        })
      : checkedReason
        ? t(REASON_KEY[checkedReason])
        : t(classified === 'phase0' ? 'inspector.labelTiming.previewAlways' : 'inspector.labelTiming.previewAfterPull')

  if (readOnly) {
    // LTA-INV-4 — mobile / locked: plain text, same content, no radios. The
    // `unsupported` message already states the whole situation on its own
    // (§LTA4.4) — showing a preset-name line above it too would duplicate the
    // same long sentence, so that line is only rendered for phase0/afterPull.
    return (
      <FieldDiv label={t('inspector.field.labelTiming')}>
        {classified !== 'unsupported' && (
          <p className="field__hint">
            {classified === 'phase0' ? t('inspector.labelTiming.always') : t('inspector.labelTiming.afterPull')}
          </p>
        )}
        <p id={groupLineId} className={`field__hint labeltiming__groupline ${isWarningLine ? 'field__hint--bad' : 'field__hint--ok'}`}>
          {groupLine}
        </p>
      </FieldDiv>
    )
  }

  // §LTA7/LTA-D9 — the group line is a STATIC description (`aria-describedby`)
  // of the checked-and-eligible option when it's just the normal preview; it
  // becomes an `aria-live` region only while it's a warning (`unsupported`, or
  // the checked option's own eligibility reason), since only THAT case can
  // change as a side effect of an edit elsewhere (source/target/modifier)
  // without the radiogroup itself receiving focus. Avoids double-announcing
  // the same text an option's accessible name (or its own reason paragraph)
  // already carries.
  const describedByA = reasonA ? reasonAId : classified === 'phase0' && !isWarningLine ? groupLineId : undefined
  const describedByB = reasonB ? reasonBId : classified === 'afterPull' && !isWarningLine ? groupLineId : undefined

  return (
    <FieldDiv label={t('inspector.field.labelTiming')}>
      <div role="radiogroup" aria-label={t('inspector.field.labelTiming')} className="labeltiming">
        <label className="labeltiming__option">
          <input
            type="radio"
            name={radioName}
            checked={classified === 'phase0'}
            disabled={eligible !== 'A'}
            aria-describedby={describedByA}
            onChange={pickAlways}
          />
          {t('inspector.labelTiming.always')}
        </label>
        {reasonA && (
          <p id={reasonAId} className="field__hint field__hint--bad labeltiming__reason">
            {t(REASON_KEY[reasonA])}
          </p>
        )}
        <label className="labeltiming__option">
          <input
            type="radio"
            name={radioName}
            checked={classified === 'afterPull'}
            disabled={eligible !== 'B'}
            aria-describedby={describedByB}
            onChange={pickAfterPull}
          />
          {t('inspector.labelTiming.afterPull')}
        </label>
        {reasonB && (
          <p id={reasonBId} className="field__hint field__hint--bad labeltiming__reason">
            {t(REASON_KEY[reasonB])}
          </p>
        )}
      </div>
      <p
        id={groupLineId}
        {...(isWarningLine ? { 'aria-live': 'polite' as const } : {})}
        className={`field__hint labeltiming__groupline ${isWarningLine ? 'field__hint--bad' : 'field__hint--ok'}`}
      >
        {groupLine}
      </p>
    </FieldDiv>
  )
}
