import { useId, useMemo, useState, type ReactNode } from 'react'
import { convertersWhoseVerdictChanges, kindFindings, resolveKinds, type ResourceKindDecl } from '../model/kinds'
import { fieldUnitOptions, fieldUnitText, poolKindName, previewUnitChange, resolveFieldUnit, type FieldUnit } from '../model/units'
import { fieldHint, outflowReading, type FieldHint } from '../model/viewUnits'
import { useViewUnitsStore } from '../store/viewUnitsStore'
import { unitOptionLabel } from './modelPanelHelpers'
import { ConfirmDialog } from './ConfirmDialog'
import { classifyLabelTiming, parseFlow } from '../engine'
import { readParameterData, readRegisterData, resourceTypeMismatches } from '../model/model'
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
import { isolateAuto, isolateLtr } from '../i18n/bidiIsolate'
import { hasTableMeaning, hasTimetables } from '../model/modelVersion'
import { plainDecimal, toSignificant15 } from '../model/rational'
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
} from '../model/types'
import { ActivatorField, ExprField, LabelTimingField, TriggerFields } from './inspector/StateLineFields'
import { Field } from './inspector/fields'
import { GateStateNote, KindFindingNote, PoolSmallMovesNote, RefusedGroupNote, ResourceMismatchNote } from './inspector/FindingNotes'
import { ResourceTypeField } from './inspector/ResourceTypeField'

const ACTIVATIONS = ['passive', 'automatic', 'onStart', 'interactive'] as const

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

type Patch = (patch: Record<string, unknown>) => void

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
        {d.kind === 'parameter' && (
          // keyed per node, as PoolFields: a Shift+click to another Parameter keeps the focus in the
          // field, and an unkeyed draft was stored into the new node by the next key (#631)
          <ParameterFields key={node.id} d={d} set={set} />
        )}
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
    // #645 — a state connection here has one of the three modes: a document with
    // any other mode is refused when it is read (`deserialize`)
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
          ) : ed.mode === 'trigger' ? (
            // keyed per connection: a draft Delay never carries over to the next edge (#631)
            <TriggerFields key={`trigger:${edge.id}`} ed={ed} setData={setData} />
          ) : ed.mode === 'activator' ? (
            // keyed per connection: a draft Offset never carries over to the next activator (#631)
            <ActivatorField key={`activator:${edge.id}`} ed={ed} setData={setData} params={paramOptions} />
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
