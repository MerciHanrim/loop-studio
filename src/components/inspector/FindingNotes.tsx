// The Inspector's finding notes: a refused Converter group, the kind findings about a node, a Gate's state
// in the last step, a Pool's moves too small to show, and a resource-type mismatch. Findings, not settings:
// they stay in view (#632: moved from Inspector.tsx unchanged).
import { useMemo } from 'react'
import { kindFindingEdgeId, kindFindingNodeId } from '../../model/kinds'
import { recordAmountText } from '../../model/units'
import type { ResourceMismatchFinding } from '../../model/model'
import { hasKindsTable } from '../../model/modelVersion'
import { plainDecimal, type Rational } from '../../model/rational'
import type { PoolData } from '../../model/types'
import { useGraphStore } from '../../store/graphStore'
import { useSimStore } from '../../store/simStore'
import { amountOf } from '../../store/smallMoves'
import { useUiStore } from '../../store/uiStore'
import { useT } from '../../i18n'
import { isolateAuto, isolateLtr } from '../../i18n/bidiIsolate'
import { KindFindingText } from '../ModelPanels'
import { GATE_STATE_KEY, gateWhyKey } from '../nodes/gateStatusKeys'
import { usePoolAmount } from '../usePoolAmount'
import { RESOURCE_TYPE_INPUT_ID } from './ResourceTypeField'
import { inspectorKindFindings } from './graphFindings'

/** issue #471 (Deploy 2, F1) — the selected Gate or Converter is a member of
 *  a Converter group the engine refuses to run (a split that rejoins:
 *  SEMANTICS.md §6 erratum, part 2). The note names the split and the join
 *  and says what to change; the run bar shows the count and selects the
 *  split. A finding, not a setting: it stays in view. */
export function RefusedGroupNote({ nodeId }: { nodeId: string }) {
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
export function KindFindingNote({ nodeId }: { nodeId: string }) {
  const t = useT()
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const kinds = useGraphStore((s) => s.kinds)
  const time = useGraphStore((s) => s.time)
  const modelVersion = useGraphStore((s) => s.modelVersion)
  // the whole graph's findings, worked out again only when what they read
  // changes (graphFindings.ts): a drag reuses them, and this filter with them
  const all = inspectorKindFindings(nodes, edges, kinds, modelVersion, time)
  const findings = useMemo(
    () =>
      all.filter((f) => {
        if (kindFindingNodeId(f) === nodeId) return true
        const edgeId = kindFindingEdgeId(f)
        const e = edgeId ? edges.find((x) => x.id === edgeId) : undefined
        return f.cls === 'conflict' && f.conflict.kind === 'poolEnds' && (e?.source === nodeId || e?.target === nodeId)
      }),
    [all, edges, nodeId],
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
export function GateStateNote({ nodeId }: { nodeId: string }) {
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
export function PoolSmallMovesNote({ id, d }: { id: string; d: PoolData }) {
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
export function ResourceMismatchNote({ findings, on }: { findings: ResourceMismatchFinding[]; on: 'pool' | 'edge' }) {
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
