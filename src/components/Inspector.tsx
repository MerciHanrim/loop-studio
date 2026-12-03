import { useId, useState, type ReactNode } from 'react'
import { fieldHint, type FieldHint } from '../model/viewUnits'
import { classifyLabelTiming } from '../engine'
import { readParameterData, readRegisterData, resourceTypeMismatches } from '../model/model'
import { useGraphStore } from '../store/graphStore'
import { useRegisterOutcome } from '../store/registers'
import { useRouteEditStore } from '../store/routeEditStore'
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
import { timetableRef } from '../model/timetable'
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
import { EdgeFlowWithHint, EdgeUnitField, FieldUnitHint, PoolUnitField } from './inspector/UnitFields'
import { ActivatorField, ExprField, LabelTimingField, TriggerFields } from './inspector/StateLineFields'
import { Field, type Patch } from './inspector/fields'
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
