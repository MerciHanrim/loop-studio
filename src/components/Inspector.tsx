import { useState, type ReactNode } from 'react'
import { classifyLabelTiming } from '../engine'
import { readParameterData, readRegisterData } from '../model/model'
import { useGraphStore } from '../store/graphStore'
import { useRouteEditStore } from '../store/routeEditStore'
import { useUiStore } from '../store/uiStore'
import { useIsMobile } from '../ui/media'
import { AccentField } from './AccentField'
import { IconField } from './IconField'
import { EdgeEndsField } from './EdgeEndsField'
import { RunRuleSection } from './RunRuleSection'
import { EdgeRelation, NodeRelations } from './workbench/Relations'
import { connectReasonText } from './connectReason'
import { CONNECT_LABEL } from './connectKindWords'
import { CONNECT_KINDS, connectKindOf, type ConnectKind } from '../model/connectKind'
import { useT, type MessageKey } from '../i18n'
import { timetableRef } from '../model/timetable'
import type { LoopEdge, LoopEdgeData, NodeKind } from '../model/types'
import { ConverterFields, DrainFields, GateFields, ParameterFields, PoolDetails, PoolFields, RegisterFields, SourceFields } from './inspector/NodeFields'
import { EdgeFlowWithHint, EdgeUnitField } from './inspector/UnitFields'
import { ActivatorField, ExprField, LabelTimingField, TriggerFields } from './inspector/StateLineFields'
import { Field, type Patch } from './inspector/fields'
import { GateStateNote, KindFindingNote, PoolSmallMovesNote, RefusedGroupNote, ResourceMismatchNote } from './inspector/FindingNotes'
import { ResourceTypeField } from './inspector/ResourceTypeField'
import { useHiddenSet } from './filterSet'
import { inspectorResourceMismatches } from './inspector/graphFindings'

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
  // #854 (Lumi, B1) — a node or connection picked by name (the Model list, a
  // Relations row) can be one the Filter hides: it stays shown here, and this
  // says so, since the canvas draws nothing and the Delete key leaves it alone
  const hidden = useHiddenSet()
  const hiddenNote = (what: 'node' | 'edge') => (
    <p className="inspector__note" data-inspector-hidden={what}>
      {t('inspector.hiddenByFilter')}
    </p>
  )

  // loop-model/1 §M4.3 — advisory mismatch findings for the whole graph, then
  // filtered to whatever is selected; worked out again only when a node's
  // `data`, the node order or the connections change (inspector/graphFindings.ts)
  const mismatches = inspectorResourceMismatches(nodes, edges)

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
        {hidden?.nodes.has(node.id) ? hiddenNote('node') : null}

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
        {hidden?.edges.has(edge.id) ? hiddenNote('edge') : null}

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

