import { useId, useMemo, useState, type ReactNode } from 'react'
import { convertersWhoseVerdictChanges, kindFindings, kindFindingEdgeId, kindFindingNodeId, resolveKinds, type ResourceKindDecl } from '../model/kinds'
import { fieldUnitOptions, fieldUnitText, poolKindName, previewUnitChange, recordAmountText, resolveFieldUnit, type FieldUnit } from '../model/units'
import { fieldHint, outflowReading, type FieldHint } from '../model/viewUnits'
import { useViewUnitsStore } from '../store/viewUnitsStore'
import { KindFindingText } from './ModelPanels'
import { unitOptionLabel } from './modelPanelHelpers'
import { ConfirmDialog } from './ConfirmDialog'
import {
  classifyLabelTiming,
  eligibleLabelPreset,
  parseActivatorExpr,
  parseDelay,
  parseFlow,
  parseLabelExpr,
  resolveParamRhs,
  type ActivatorParse,
  type ActivatorRhs,
  type LabelParse,
  type LabelPresetReasonA,
  type LabelPresetReasonB,
  type LabelTimingClass,
} from '../engine'
import {
  BUILTIN_RESOURCE_TYPES,
  isBuiltinResourceType,
  normalizeResourceType,
  RESOURCE_TYPE_MAX_BYTES,
  type ResourceMismatchFinding,
  readParameterData,
  readRegisterData,
  resourceTypeMismatches,
} from '../model/model'
import { useGraphStore } from '../store/graphStore'
import { useRegisterOutcome } from '../store/registers'
import { useRouteEditStore } from '../store/routeEditStore'
import { useSimStore } from '../store/simStore'
import { timetableRefusalText } from '../ui/runMessages'
import { useUiStore } from '../store/uiStore'
import { useIsMobile } from '../ui/media'
import { AccentField } from './AccentField'
import { IconField } from './IconField'
import { DraftNumberInput } from './DraftNumberInput'
import { EdgeEndsField } from './EdgeEndsField'
import { RegisterExprField } from './RegisterExprField'
import { RunRuleSection } from './RunRuleSection'
import { EdgeRelation, NodeRelations } from './workbench/Relations'
import { connectReasonText } from './connectReason'
import { CONNECT_LABEL } from './connectKindWords'
import { usePoolAmount } from './usePoolAmount'
import { CONNECT_KINDS, connectKindOf, type ConnectKind } from '../model/connectKind'
import { useT, type MessageKey } from '../i18n'
import { GATE_STATE_KEY, gateWhyKey } from './nodes/gateStatusKeys'
import { isolateAuto, isolateLtr } from '../i18n/bidiIsolate'
import { hasKindsTable, hasTableMeaning, hasTimetables } from '../model/modelVersion'
import { plainDecimal, toSignificant15, type Rational } from '../model/rational'
import { amountOf } from '../store/smallMoves'
import { rulesFollowingTank } from '../model/runRule'
import { firstUncoveredStep, meaningOf, timetableRef } from '../model/timetable'
import type {
  ConverterData,
  DrainData,
  GateData,
  LoopEdge,
  LoopEdgeData,
  NodeKind,
  ParameterData,
  PoolData,
  RegisterData,
  SourceData,
  StateEdgeData,
  StateMode,
} from '../model/types'

const ACTIVATIONS = ['passive', 'automatic', 'onStart', 'interactive'] as const
/** modes the engine executes; `node` (and anything unknown) is inert legacy data */
const KNOWN_STATE_MODES: readonly StateMode[] = ['trigger', 'activator', 'label']

// docs/localization.md §L3.4 (refined) — a wire enum's OPTION LABEL is localized
// UI text; the `<option value>` stays the token, so GraphDoc / digest are
// unchanged and a locale switch fires no `change`. Raw-data fallback + the
// `{code}` diagnostics keep the bare token.
const ACTIVATION_KEY = {
  passive: 'enum.activation.passive',
  automatic: 'enum.activation.automatic',
  onStart: 'enum.activation.onStart',
  interactive: 'enum.activation.interactive',
} satisfies Record<string, MessageKey>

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

type Patch = (patch: Record<string, unknown>) => void

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
    </label>
  )
}

/** Same shape/classes as `Field`, but a `<div>` — for a field whose content
 *  already contains its own `<label>` elements (e.g. a radiogroup): a
 *  `<label>` cannot validly contain another `<label>`. */
function FieldDiv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      {children}
    </div>
  )
}

/** The editing part of the panel under the desktop edit lock: a
 *  `<fieldset disabled>` makes every control inside it inert while the values
 *  stay visible (`display: contents` drops its box, so the parts stay the
 *  aside's own flex items). The Relations layer sits outside it: it reads the
 *  model and changes nothing, so its rows still select a line or an end under
 *  the lock (the lock stops edits, not finding your way). */
function Editing({ locked, children }: { locked: boolean; children: ReactNode }) {
  return locked ? (
    <fieldset className="inspector-ro--desktop" disabled>
      {children}
    </fieldset>
  ) : (
    <>{children}</>
  )
}

export function Inspector({ editLocked = false }: { editLocked?: boolean } = {}) {
  const t = useT()
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId)
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId)
  const updateNodeData = useGraphStore((s) => s.updateNodeData)
  const setEdgeData = useGraphStore((s) => s.setEdgeData)
  const removeNode = useGraphStore((s) => s.removeNode)
  const removeEdge = useGraphStore((s) => s.removeEdge)
  const isMobile = useIsMobile()

  const node = nodes.find((n) => n.id === selectedNodeId) ?? null
  const edge = edges.find((e) => e.id === selectedEdgeId) ?? null

  // loop-model/1 §M4.3 — advisory mismatch findings for the whole graph, then
  // filtered to whatever is selected. Deterministic, computation-neutral.
  const mismatches = resourceTypeMismatches({
    resourceEdges: edges
      .filter((e) => (e.data as { kind?: string } | undefined)?.kind !== 'state')
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        resourceType: (e.data as { resourceType?: unknown } | undefined)?.resourceType,
      })),
    nodeKind: (id) => (nodes.find((n) => n.id === id)?.data as { kind?: string } | undefined)?.kind,
    nodeResourceType: (id) =>
      (nodes.find((n) => n.id === id)?.data as { resourceType?: unknown } | undefined)?.resourceType,
  })

  if (node) {
    const d = node.data
    const set: Patch = (patch) => updateNodeData(node.id, patch)

    // A node whose `data` can't be read at all (non-object, unknown kind), or a
    // `parameter` / `register` that fails the §R2-1.1 structural gate. Show a
    // fallback that never touches the unreadable fields (no `0`, no `"0"`).
    const kindStr = d && typeof d === 'object' ? (d as { kind?: unknown }).kind : undefined
    const modelRead =
      kindStr === 'parameter'
        ? readParameterData(d)
        : kindStr === 'register'
          ? readRegisterData(d)
          : null
    const unreadable =
      !d || typeof d !== 'object' || typeof kindStr !== 'string' || (modelRead != null && !modelRead.ok)
    if (unreadable) {
      const kindLabel = typeof kindStr === 'string' ? kindStr : 'node'
      // `modelRead.detail` is a structural-read phrase from the dependency-free
      // model layer — passed through as a substitution atom (§L7).
      const detail =
        modelRead && !modelRead.ok ? modelRead.detail : t('inspector.unreadable.detailFallback')
      return (
        <aside className="inspector">
          <Editing locked={editLocked}>
            <div className="inspector__head">
              <span className="inspector__kind inspector__kind--edge" dir="ltr">{kindLabel}</span>
              <button type="button" className="btn btn--ghost" onClick={() => removeNode(node.id)}>
                {t('inspector.delete')}
              </button>
            </div>
            <p className="inspector__note inspector__note--warn">
              {t('inspector.unreadable.note', { detail })}
            </p>
            <Field label={t('inspector.field.rawData')}>
              {/* §L9.3 — JSON structure. Read-only, but a read-only field still
                  DISPLAYS text and text has a direction; what `readOnly` removes
                  is only the question of what the user will type. */}
              <textarea readOnly rows={5} dir="ltr" value={JSON.stringify(node.data, null, 2)} />
            </Field>
          </Editing>
        </aside>
      )
    }

    return (
      <aside className="inspector">
        <Editing locked={editLocked}>
          <div className="inspector__head">
            <span className={`inspector__kind inspector__kind--${d.kind}`} data-kind={d.kind}>{t(`canvas.nodeKind.${d.kind}` as MessageKey)}</span>
            <button type="button" className="btn btn--ghost" onClick={() => removeNode(node.id)}>
              {t('inspector.delete')}
            </button>
          </div>
        </Editing>

        {/* the workbench (2026-10, step 5): the panel says what the node IS
            in the model first — its connections, grouped by what they do —
            then its editing, then the less used settings (folded) */}
        <div className="wb-panel__hd">
          <b className="wb-panel__name" dir="auto">{d.label}</b>
        </div>
        <NodeRelations node={node} />

        <Editing locked={editLocked}>
        <section className="wb-panel__sec" aria-label={t('panel.edit')}>
        <h3 className="wb-panel__h">{t('panel.edit')}</h3>
        <Field label={t('inspector.field.label')}>
          <input
            // §L9.3 — the user's own label, in whatever script they write it
            dir="auto"
            value={d.label}
            onChange={(e) =>
              set({
                label: e.target.value,
                // docs/data-import.md §DI11/§DI-D19 item 1 -- a hand label edit
                // permanently detaches an auto-composed Parameter from future
                // refresh recomposition. One `updateNodeData` call already makes
                // this atomic: a single Undo restores both the old label text
                // AND `labelAutoComposed: true` together.
                ...(d.kind === 'parameter' && d.labelAutoComposed === true ? { labelAutoComposed: false } : {}),
              })
            }
          />
        </Field>

        {d.kind === 'end' && <p className="inspector__note">{t('inspector.node.endNote')}</p>}

        {d.kind === 'pool' && (
          // keyed per node so a half-typed draft never carries over to the next selection
          <PoolFields key={node.id} id={node.id} d={d} set={set} />
        )}
        {d.kind === 'gate' && <GateFields d={d} set={set} />}
        {d.kind === 'parameter' && <ParameterFields d={d} set={set} />}
        {d.kind === 'register' && <RegisterFields id={node.id} d={d} set={set} />}
        </section>
        {/* keyed per node, so a half-made rule never carries over to the next stage */}
        {d.kind === 'converter' && <RunRuleSection key={node.id} node={node} />}

        {/* a mismatch is a finding, not a setting: it stays in view, with the
            way to the setting it is about, while that setting is folded */}
        {d.kind === 'pool' && <ResourceMismatchNote on="pool" findings={mismatches.filter((f) => f.nodeId === node.id)} />}
        {(d.kind === 'gate' || d.kind === 'converter') && <RefusedGroupNote nodeId={node.id} />}
        {(d.kind === 'pool' || d.kind === 'gate' || d.kind === 'converter') && <KindFindingNote nodeId={node.id} />}
        {d.kind === 'gate' && <GateStateNote nodeId={node.id} />}
        {d.kind === 'pool' && <PoolSmallMovesNote id={node.id} d={d} />}

        {/* the flow mode and the resource type are settings most edits never
            touch (Lumi, 2026-10-19): folded, for every kind that has them */}
        <PanelDetails>
          {d.kind === 'pool' && <PoolDetails d={d} set={set} />}
          {d.kind === 'source' && <SourceFields d={d} set={set} />}
          {d.kind === 'drain' && <DrainFields d={d} set={set} />}
          {d.kind === 'converter' && <ConverterFields d={d} set={set} />}
          {'activation' in d && d.kind !== 'end' && (
            <Field label={t('inspector.field.activation')}>
              <select value={d.activation} onChange={(e) => set({ activation: e.target.value })}>
                {ACTIVATIONS.map((a) => (
                  <option key={a} value={a}>
                    {t(ACTIVATION_KEY[a])}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <IconField />
          <AccentField />
        </PanelDetails>
        </Editing>
      </aside>
    )
  }

  if (edge) {
    const ed = (edge.data as LoopEdgeData | undefined) ?? { kind: 'resource', flow: '1' }
    const setData = (data: LoopEdgeData) => setEdgeData(edge.id, data)
    // shared by EdgeFlowField (`@id` in `flow`) and ActivatorField (`@id` in
    // an activator `expr`, docs/parameter-activator.md §PA7) — ONE computed
    // list, same shape, so the two `@`-reference pickers never drift.
    const paramOptions = nodes
      .filter((n) => (n.data as { kind?: string }).kind === 'parameter')
      .map((n) => {
        const v = (n.data as { value?: unknown }).value
        return {
          id: n.id,
          label: (n.data as { label?: string }).label || n.id,
          value: typeof v === 'number' && Number.isFinite(v) ? v : null,
        }
      })
    const kind = connectKindOf(edge)
    const sourceKind = (nodes.find((n) => n.id === edge.source)?.data as { kind?: NodeKind } | undefined)?.kind
    const targetKind = (nodes.find((n) => n.id === edge.target)?.data as { kind?: NodeKind } | undefined)?.kind
    // a state connection with a mode Loop Studio no longer offers (legacy)
    const legacyState = ed.kind === 'state' && !KNOWN_STATE_MODES.includes(ed.mode)
    return (
      <aside className="inspector">
        <Editing locked={editLocked}>
          <div className="inspector__head">
            <span className="inspector__kind inspector__kind--edge" data-connect-kind={kind ?? undefined}>
              {kind ? t(CONNECT_LABEL[kind]) : t('inspector.edge.kindLink', { kind: ed.kind })}
            </span>
            <button type="button" className="btn btn--ghost" onClick={() => removeEdge(edge.id)}>
              {t('inspector.delete')}
            </button>
          </div>
        </Editing>

        {/* the workbench (2026-10, step 5): the connection in one sentence —
            when, and what happens — then the field its kind is about, then
            the rest of its settings (folded) */}
        <EdgeRelation edge={edge} />

        <Editing locked={editLocked}>
        <section className="wb-panel__sec" aria-label={t('panel.edit')}>
          <h3 className="wb-panel__h">{t('panel.edit')}</h3>
          {ed.kind === 'resource' ? (
            <>
              <EdgeFlowWithHint edgeId={edge.id} ed={ed} params={paramOptions} onChange={(flow) => setData({ ...ed, kind: 'resource', flow })} />
              {/* loop-model/4 — the unit the rate is authored in, keyed per
                  connection so a pending confirm never carries over; a line
                  that reads a table takes the table's unit */}
              {timetableRef(ed.flow) === null && <EdgeUnitField key={`unit:${edge.id}`} edgeId={edge.id} ed={ed} setData={setData} />}
            </>
          ) : legacyState ? (
            <LegacyStateEdge ed={ed} setData={setData} />
          ) : ed.mode === 'trigger' ? (
            <TriggerFields ed={ed} setData={setData} />
          ) : ed.mode === 'activator' ? (
            <ActivatorField ed={ed} setData={setData} params={paramOptions} />
          ) : (
            <ExprField ed={ed} setData={setData} labelClass={classifyLabelTiming(ed.timing, ed.when)} />
          )}
        </section>

        {ed.kind === 'resource' && <ResourceMismatchNote on="edge" findings={mismatches.filter((f) => f.edgeId === edge.id)} />}

        <PanelDetails>
          {/* keyed per connection (its refusal note resets), apart from the
              Ends group's own key beside it */}
          <EdgeKindField key={`kind:${edge.id}`} edge={edge} />
          {ed.kind === 'state' && ed.mode === 'label' && (
            <LabelTimingField ed={ed} setData={setData} sourceKind={sourceKind} targetKind={targetKind} />
          )}
          {ed.kind === 'resource' && (
            <ResourceTypeField value={ed.resourceType} onChange={(v) => setData({ ...ed, kind: 'resource', resourceType: v })} />
          )}

          <RouteField edgeId={edge.id} route={ed.route} bends={ed.waypoints?.length ?? 0} />

          {/* §ER18 — where the connection's ends are; the phone stays read-only,
              so it offers no Ends controls (as no Add bend) */}
          {isMobile ? null : <EdgeEndsField key={edge.id} edge={edge} />}

          {/* issue #344 step 3 — which edits restart the run and which (route,
              bends, colour: drawing only) do not */}
          <p className="inspector__note">{t('inspector.edge.note')}</p>

          <AccentField />
        </PanelDetails>
        </Editing>
      </aside>
    )
  }

  return (
    <aside className="inspector">
      <div className="inspector__empty">
        <p>{t('inspector.empty.title')}</p>
        <p className="inspector__hint">{t('inspector.empty.hint')}</p>
      </div>
    </aside>
  )
}

// ── the workbench right panel's third layer ──────────────────────────────
/** the less used settings, folded under "More settings"; once opened it stays
 *  open for the session (uiStore), whatever is selected next */
function PanelDetails({ children }: { children: ReactNode }) {
  const t = useT()
  const open = useUiStore((s) => s.panelDetailsOpen)
  const setOpen = useUiStore((s) => s.setPanelDetailsOpen)
  const isMobile = useIsMobile()
  // the phone's sheet shares this panel; there nothing is folded away — the
  // settings follow under their heading, as one scroll
  if (isMobile)
    return (
      <section className="wb-panel__sec" aria-label={t('panel.details')}>
        <h3 className="wb-panel__h">{t('panel.details')}</h3>
        {children}
      </section>
    )
  return (
    <details
      className="wb-panel__more"
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open
        if (now !== open) setOpen(now)
      }}
    >
      <summary className="wb-panel__summary">{t('panel.details')}</summary>
      <div className="wb-panel__opts">{children}</div>
    </details>
  )
}

/** a connection's KIND, in the workbench's words (src/model/connectKind.ts):
 *  a change rewrites its handles and keeps its line — route, bends, colour,
 *  the faces it uses — as ONE undo step; a kind its ends cannot take is
 *  refused with the reason, and nothing changes */
function EdgeKindField({ edge }: { edge: LoopEdge }) {
  const t = useT()
  const nodes = useGraphStore((s) => s.nodes)
  const setEdgeKind = useGraphStore((s) => s.setEdgeKind)
  const [refused, setRefused] = useState<string | null>(null)
  const kind = connectKindOf(edge)
  return (
    <>
      <Field label={t('panel.kind')}>
        <select
          value={kind ?? ''}
          onChange={(e) => {
            const v = setEdgeKind(edge.id, e.target.value as ConnectKind)
            setRefused(v.ok ? null : connectReasonText(t, { verdict: v, source: edge.source, target: edge.target }, nodes))
          }}
        >
          {kind == null ? <option value="" disabled>{t('inspector.edge.kindLink', { kind: 'state' })}</option> : null}
          {CONNECT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(CONNECT_LABEL[k])}
            </option>
          ))}
        </select>
      </Field>
      {refused ? (
        <p className="inspector__note inspector__note--warn" role="status">
          {refused}
        </p>
      ) : null}
    </>
  )
}

// ── resource-edge flow, incl. a loop-model/2 parameter reference ─────────
// docs/parameter-inputs.md §PI9.1 — the `flow` field accepts a literal or a
// single `@id` parameter reference. A picker writes `@id`; raw entry is also
// allowed. Committing any leading-`@` value promotes a v1 document to v2 (the
// graphStore latch); a dangling / wrong-kind / malformed reference is flagged
// here without blocking save, and the connection contributes 0 at run time.
function EdgeFlowField({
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
      status = {
        text: `${t('inspector.edge.flowParam.resolved', {
          value: typeof v === 'number' && Number.isFinite(v) ? String(v >= 0 ? v : 1) : '0',
        })}${target ? `  (${target.label})` : ''}`,
        warn: !(typeof v === 'number' && Number.isFinite(v)),
      }
    }
  }

  return (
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
        aria-describedby={describedBy}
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
      {isRef && <span className="inspector__note">{t('inspector.edge.flowParam.hint')}</span>}
      <TimetableNote flow={flow} />
    </Field>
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
  const amount = (x: number) => plainDecimal(toSignificant15(x))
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
function PoolUnitField({ id, d, set }: { id: string; d: PoolData; set: Patch }) {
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
function EdgeUnitField({ edgeId, ed, setData }: { edgeId: string; ed: Extract<LoopEdgeData, { kind: 'resource' }>; setData: (data: LoopEdgeData) => void }) {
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
function FieldUnitHint({ id, hint }: { id: string; hint: FieldHint }) {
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
function EdgeFlowWithHint({ edgeId, ed, params, onChange }: { edgeId: string; ed: Extract<LoopEdgeData, { kind: 'resource' }>; params: { id: string; label: string; value: number | null }[]; onChange: (flow: string) => void }) {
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

// ── edge routing (loop-revision/3 / docs/edge-routing.md) ─────────────────
// issue #344 step 3 (docs/diagram-layout.md §DL4, SEMANTICS-R10.md) — the
// connection's shape: Orthogonal (Auto, or Manual once it has bend points),
// Curved or Straight. Each change is one undo entry and leaves the run alone;
// switching to Curved or Straight drops the bend points; Reset to automatic
// keeps Orthogonal and drops them. Under the edit lock (and on the phone, whose
// sheet is read-only) the select is disabled by the surrounding fieldset; the
// bend tools are not offered on the phone at all.
function RouteField({ edgeId, route, bends }: { edgeId: string; route: unknown; bends: number }) {
  const t = useT()
  const isMobile = useIsMobile()
  const setEdgeRouting = useGraphStore((s) => s.setEdgeRouting)
  const armed = useRouteEditStore((s) => s.addBendFor === edgeId)
  const armAddBend = useRouteEditStore((s) => s.armAddBend)
  const notice = useRouteEditStore((s) => s.notice)
  const shape = route === 'orthogonal' ? 'orthogonal' : route === 'straight' ? 'straight' : 'curved'
  const manual = shape === 'orthogonal' && bends > 0
  return (
    <>
      <Field label={t('inspector.field.route')}>
        <select
          value={shape}
          onChange={(e) => {
            const v = e.target.value
            armAddBend(null)
            setEdgeRouting(edgeId, v === 'orthogonal' ? { route: 'orthogonal' } : v === 'straight' ? { route: 'straight' } : {})
          }}
        >
          <option value="orthogonal">{t('inspector.edge.route.orthogonal')}</option>
          <option value="curved">{t('inspector.edge.route.curved')}</option>
          <option value="straight">{t('inspector.edge.route.straight')}</option>
        </select>
      </Field>
      {shape === 'orthogonal' && !isMobile ? (
        <div className="inspector__route">
          <p className="inspector__note">{t(manual ? 'inspector.edge.route.manual' : 'inspector.edge.route.auto')}</p>
          <div className="inspector__route-actions">
            <button
              type="button"
              className="btn btn--ghost"
              aria-pressed={armed}
              onClick={() => armAddBend(armed ? null : edgeId)}
            >
              {t('inspector.edge.route.addBend')}
            </button>
            {manual ? (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  armAddBend(null)
                  setEdgeRouting(edgeId, { route: 'orthogonal' })
                }}
              >
                {t('inspector.edge.route.reset')}
              </button>
            ) : null}
          </div>
          {armed || manual ? (
            <p className="inspector__hint">{t(armed ? 'inspector.edge.route.addBendHint' : 'inspector.edge.route.editHint')}</p>
          ) : null}
          {/* the canvas live region announces it; this is the visible copy */}
          {armed && notice ? <p className="inspector__note inspector__note--warn">{t(notice)}</p> : null}
        </div>
      ) : null}
    </>
  )
}

// ── state-edge editing ────────────────────────────────────────────────────

function TriggerFields({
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
 *  `inspector.activator.describe` wording; `rhsDescribeText` also covers a
 *  symbolic `@id ± N` shape (`{n}` accepts `string | number`) for a
 *  param-term whose LIVE resolution isn't being shown (never actually
 *  reached once `ActivatorField` is wired below, which always resolves a
 *  param-term live — kept as the honest fallback if this is ever called on
 *  an unresolved `ActivatorParse` some other way). */
// §L9.4 — the isolate goes on the two branches that produce a TOKEN, not around
// the result. The literal branch returns a number, which has no internal order to
// break and no direction of its own to protect; wrapping it too was the simpler
// code and the wrong product decision — it put two invisible characters around
// every plain number in this preview, in every language, for nothing.
function rhsDescribeText(rhs: ActivatorRhs): string | number {
  if (rhs.kind === 'literal') return rhs.n
  if (rhs.offset === 0) return isolateLtr(`@${rhs.id}`)
  return isolateLtr(`@${rhs.id} ${rhs.offset > 0 ? '+' : '−'} ${Math.abs(rhs.offset)}`)
}
function describeActivator(t: TFn, p: Extract<ActivatorParse, { ok: true }>): string {
  return t('inspector.activator.describe', { op: p.op, n: rhsDescribeText(p.rhs) })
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
function ActivatorField({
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
  // Register live-edit trap fix precedent (this session) — a controlled
  // number input that round-trips through `Number(...)` on every keystroke
  // corrupts a still-being-typed negative number (typing "-" alone would
  // instantly snap to "0"). Keep a local draft string while focused; commit
  // only once it parses as a whole number, and drop the draft on blur so the
  // field snaps back to whatever is actually stored.
  const [offsetDraft, setOffsetDraft] = useState<string | null>(null)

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
    hint = describeActivator(t, res)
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
    setOffsetDraft(null)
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
        onChange={(e) => {
          setOffsetDraft(null)
          setData({ ...ed, expr: e.target.value })
        }}
      />
      {isParamForm && (
        <>
          <span className="inspector__subfield-label" id={`activatorOffsetLabel-${uid}`}>
            {t('inspector.activator.offsetLabel')}
          </span>
          <input dir="ltr"
            id={`activatorOffset-${uid}`}
            className="activatorfield__offset"
            aria-labelledby={`activatorOffsetLabel-${uid}`}
            type="number"
            step={1}
            value={offsetDraft ?? String(currentOffset)}
            onChange={(e) => {
              const text = e.target.value
              setOffsetDraft(text)
              if (/^-?\d+$/.test(text)) writeOffset(Number(text))
            }}
            onBlur={() => setOffsetDraft(null)}
          />
        </>
      )}
      <p className={`field__hint activatorfield__preview ${hintOk ? 'field__hint--ok' : 'field__hint--bad'}`}>{hint}</p>
    </FieldDiv>
  )
}

function ExprField({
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

function LabelTimingField({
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

function LegacyStateEdge({
  ed,
  setData,
}: {
  ed: StateEdgeData
  setData: (data: LoopEdgeData) => void
}) {
  const t = useT()
  const [to, setTo] = useState<StateMode>('trigger')
  return (
    <div className="inspector__legacy">
      <p className="inspector__note">{t('inspector.legacy.note', { mode: ed.mode })}</p>
      <Field label={t('inspector.legacy.convertTo')}>
        <select value={to} onChange={(e) => setTo(e.target.value as StateMode)}>
          <option value="trigger">{t('enum.stateMode.trigger')}</option>
          <option value="activator">{t('enum.stateMode.activator')}</option>
          <option value="label">{t('enum.stateMode.label')}</option>
        </select>
      </Field>
      <button
        type="button"
        className="btn"
        onClick={() =>
          setData({
            kind: 'state',
            mode: to,
            expr: ed.expr ?? '',
            ...(ed.delay != null ? { delay: ed.delay } : {}),
          })
        }
      >
        {t('inspector.legacy.convertButton', { mode: to })}
      </button>
    </div>
  )
}

// ── node field groups (unchanged) ────────────────────────────────────────

// ── loop-model/1 §M4 — advisory resource-type tag ────────────────────────

/** the one resource-type input on the panel at a time — the mismatch note's
 *  way to it (ResourceMismatchNote) */
const RESOURCE_TYPE_INPUT_ID = 'inspector-resource-type'

function ResourceTypeField({ value, onChange }: { value: string | undefined; onChange: (v: string | undefined) => void }) {
  const t = useT()
  const norm = normalizeResourceType(value)
  const raw = value ?? ''
  // review M2 — from loop-model/3 the engine reads a Pool's and a resource
  // connection's kind (SEMANTICS-M3.md §M3-2): the label stops calling it advisory
  const read = hasKindsTable(useGraphStore((s) => s.modelVersion))
  return (
    <>
      <Field label={read ? t('inspector.field.resourceTypeRead') : t('inspector.field.resourceType')}>
        <input
          id={RESOURCE_TYPE_INPUT_ID}
          value={raw}
          list="resource-type-builtins"
          placeholder={t('inspector.resourceType.placeholder')}
          // §L9.3 — a resource NAME the user writes, so it follows the text
          // they type. It renders fine untouched today only because the
          // placeholder starts with `Gold`; an Arabic resource name would not.
          dir="auto"
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      </Field>
      <datalist id="resource-type-builtins">
        {BUILTIN_RESOURCE_TYPES.map((rt) => (
          <option key={rt} value={rt} />
        ))}
      </datalist>
      {norm.value === null && raw.trim() !== '' && (
        <p className="inspector__note inspector__note--warn">
          {t('inspector.resourceType.tooLong', { max: RESOURCE_TYPE_MAX_BYTES })}
        </p>
      )}
      {norm.value !== null && norm.value !== raw && (
        <p className="inspector__note">
          {t('inspector.resourceType.normalised', { value: isolateAuto(norm.value) })}
        </p>
      )}
      {norm.value !== null && !isBuiltinResourceType(norm.value) && (
        <p className="inspector__note">{t('inspector.resourceType.custom')}</p>
      )}
    </>
  )
}

/** issue #471 (Deploy 2, F1) — the selected Gate or Converter is a member of
 *  a Converter group the engine refuses to run (a split that rejoins:
 *  SEMANTICS.md §6 erratum, part 2). The note names the split and the join
 *  and says what to change; the run bar shows the count and selects the
 *  split. A finding, not a setting: it stays in view. */
function RefusedGroupNote({ nodeId }: { nodeId: string }) {
  const t = useT()
  const group = useSimStore((s) => s.refusals.find((g) => g.members.includes(nodeId)) ?? null)
  const nodes = useGraphStore((s) => s.nodes)
  if (!group) return null
  const label = (id: string | null) => nodes.find((n) => n.id === id)?.data.label ?? id ?? ''
  return (
    <div className="wb-panel__finding">
      <p className="inspector__note inspector__note--warn" role="status">
        {t('inspector.refused.splitRejoin', { split: isolateAuto(label(group.split)), join: isolateAuto(label(group.join)) })}
      </p>
    </div>
  )
}

/** loop-model/3 (SEMANTICS-M3.md §M3-4) — the kind findings about the
 *  selected node: a Converter's balance, a Gate's mixed kinds, a Pool end of
 *  a conflicting connection. Worded by `KindFindingText`, the Kinds panel's
 *  own sentence; the one that stops the run says so. A finding, not a
 *  setting: it stays in view. Nothing without a finding. */
function KindFindingNote({ nodeId }: { nodeId: string }) {
  const t = useT()
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const kinds = useGraphStore((s) => s.kinds)
  const time = useGraphStore((s) => s.time)
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const findings = useMemo(
    () =>
      kindFindings(nodes, edges, kinds, modelVersion, time).filter((f) => {
        if (kindFindingNodeId(f) === nodeId) return true
        const edgeId = kindFindingEdgeId(f)
        const e = edgeId ? edges.find((x) => x.id === edgeId) : undefined
        return f.cls === 'conflict' && f.conflict.kind === 'poolEnds' && (e?.source === nodeId || e?.target === nodeId)
      }),
    [nodes, edges, kinds, modelVersion, time, nodeId],
  )
  if (findings.length === 0) return null
  return (
    <div className="wb-panel__finding">
      {findings.map((f, i) => (
        <p key={i} className={`inspector__note${f.refuses ? ' inspector__note--warn' : ''}`} role="status" data-kind-finding={f.cls}>
          <KindFindingText f={f} nodes={nodes} edges={edges} />
          {f.refuses && <> {t('panels.kinds.refuses')}</>}
        </p>
      ))}
    </div>
  )
}

/** issue #477 — what the selected Gate did with the committed step's supply:
 *  the state the engine decided (`StepReport.gates`, the LED's phrase), why
 *  when it was a part or a hold, and the numbers — moved, of its plan-free
 *  demand, against what its inputs held. A finding, not a setting: it stays
 *  in view. Nothing while there is no entry (no run, or the Gate did not fire
 *  this step). */
function GateStateNote({ nodeId }: { nodeId: string }) {
  const t = useT()
  const g = useSimStore((s) => s.gates.find((x) => x.nodeId === nodeId) ?? null)
  if (!g) return null
  const why = gateWhyKey(g)
  return (
    <div className="wb-panel__finding">
      <p className={`inspector__note${g.state === 'held' || g.state === 'fault' ? ' inspector__note--warn' : ''}`} role="status" data-gate-state={g.state}>
        {t(GATE_STATE_KEY[g.state])}
        {why ? ` ${t(why)}` : ''}
        {/* in plain digits: an amount under the display threshold reads 0.0000000005 here as in the
            Pool's note, never as 5e-10 (SEMANTICS-E.md §E16) */}
        {g.state === 'fault' ? '' : ` ${t('node.gate.moved', { moved: plainDecimal(g.moved), demand: plainDecimal(g.demand), available: plainDecimal(g.available) })}`}
      </p>
    </div>
  )
}

/** SEMANTICS-E.md §E17 — the last committed step moved amounts through the selected Pool that
 *  are too small to be shown (at or under the display threshold a move has no event, no line
 *  label and no token, and the Pool's own readout may not change a digit): each such move with
 *  the node at its other end, and the Pool's net change over ALL the step's moves. A finding,
 *  not a setting: it stays in view. Nothing where every move that reached the Pool was shown. */
function PoolSmallMovesNote({ id, d }: { id: string; d: PoolData }) {
  const t = useT()
  const small = useSimStore((s) => s.smallMoves)
  const nodes = useGraphStore((s) => s.nodes)
  const { fu, reading, time } = usePoolAmount(id, d)
  const net = small.netByPool[id]
  if (!net) return null
  const view = reading?.kind === 'base' ? undefined : reading
  const label = (nid: string) => nodes.find((n) => n.id === nid)?.data.label || nid
  const amount = (r: Rational) => recordAmountText(r, fu, time, view)
  const n = amountOf(net)
  // the sign goes on the number, after the `≈` of a text that is not the amount: `≈ −2.0000000005`
  const signed = (sign: string, text: string) => (text.startsWith('≈ ') ? `≈ ${sign}${text.slice(2)}` : `${sign}${text}`)
  const netText = n.num < 0n ? signed('−', amount({ num: -n.num, den: n.den })) : n.num > 0n ? signed('+', amount(n)) : amount(n)
  return (
    <div className="wb-panel__finding" role="status" data-small-moves>
      <p className="inspector__note">{t('inspector.pool.smallMoves.title')}</p>
      {small.moves
        .filter((m) => m.to === id || m.from === id)
        .map((m, i) => (
          <p className="inspector__note" key={`${m.edgeId}:${i}`} data-small-move={m.edgeId}>
            {m.to === id
              ? t('inspector.pool.smallMoves.in', { label: isolateAuto(label(m.from)), amount: isolateLtr(amount(amountOf(m))) })
              : t('inspector.pool.smallMoves.out', { label: isolateAuto(label(m.to)), amount: isolateLtr(amount(amountOf(m))) })}
          </p>
        ))}
      <p className="inspector__note" data-small-moves-net>
        {t('inspector.pool.smallMoves.net', { amount: isolateLtr(netText) })}
      </p>
    </div>
  )
}

/** an advisory resource-type mismatch (loop-model/1 §M4), shown outside the
 *  folded settings with a button that unfolds them and puts the caret in the
 *  resource type. Review M2 (Lumi, 2026-11-21) — from loop-model/3 the engine
 *  reads the kinds (`hasKindsTable`, SEMANTICS-M3.md §M3-2), so the note no
 *  longer calls the mismatch advisory: on a connection it states the mismatch
 *  alone, and on a Pool it gives way to the kind finding (`KindFindingNote`),
 *  which names the same conflict and says whether it stops the run. */
function ResourceMismatchNote({ findings, on }: { findings: ResourceMismatchFinding[]; on: 'pool' | 'edge' }) {
  const t = useT()
  const setOpen = useUiStore((s) => s.setPanelDetailsOpen)
  const read = hasKindsTable(useGraphStore((s) => s.modelVersion))
  if (findings.length === 0 || (read && on === 'pool')) return null
  return (
    <div className="wb-panel__finding">
      <p className="inspector__note inspector__note--warn">
        {read
          ? t('inspector.resourceType.mismatchRead', {
              pairs: findings
                .map((f) => t('inspector.resourceType.pair', { edge: isolateAuto(f.edgeType), node: isolateAuto(f.nodeType) }))
                .join(', '),
            })
          : t('inspector.resourceType.mismatch', {
              pairs: findings
                .map((f) => t('inspector.resourceType.pair', { edge: isolateAuto(f.edgeType), node: isolateAuto(f.nodeType) }))
                .join(', '),
            })}
      </p>
      <button
        type="button"
        className="btn btn--ghost wb-panel__goto"
        onClick={() => {
          setOpen(true)
          // the fold opens on this commit; the input takes focus after it
          requestAnimationFrame(() => document.getElementById(RESOURCE_TYPE_INPUT_ID)?.focus())
        }}
      >
        {t('panel.goToResourceType')}
      </button>
    </div>
  )
}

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

function PoolFields({ id, d, set }: { id: string; d: PoolData; set: Patch }) {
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
function PoolDetails({ d, set }: { d: PoolData; set: Patch }) {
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

function SourceFields({ d, set }: { d: SourceData; set: Patch }) {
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

function DrainFields({ d, set }: { d: DrainData; set: Patch }) {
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

function GateFields({ d, set }: { d: GateData; set: Patch }) {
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

function ConverterFields({ d, set }: { d: ConverterData; set: Patch }) {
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

function ParameterFields({ d, set }: { d: ParameterData; set: Patch }) {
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

function RegisterFields({ id, d, set }: { id: string; d: RegisterData; set: Patch }) {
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
