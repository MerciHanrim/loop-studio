// #627 — what the run bars say when the run cannot start, and the list of the step's notices: one copy for the
// desktop's PlayBar and the phone's MobileRunBar. Each surface keeps its own markup.
//
// A run is refused before Play by the first of: a Converter group that splits and rejoins (#471, F1), a line whose
// flow the engine would run as 1 in place of what it says (#856), a kind finding where a conserved kind is involved (SEMANTICS-M3.md §M3-4), a timetable line that cannot be read
// (SEMANTICS-M5.md §M5-5), a run rule that cannot run (SEMANTICS-M6.md §M6-3). The line names the first; Show
// selects what it is about. The notices list words the engine's structured notices in the user's language,
// ahead of the engine's own diagnostics.

import { useMemo } from 'react'
import type { ConverterGroup } from '../engine/converterGroups'
import type { GateChances } from '../engine/gateChance'
import { useT, type MessageKey } from '../i18n'
import { isolateAuto } from '../i18n/bidiIsolate'
import { kindFindingEdgeId, kindFindingNodeId, type KindFinding } from '../model/kinds'
import type { RunFinding } from '../model/runRule'
import type { Timetable, TimetableFinding } from '../model/timetable'
import type { FlowFinding } from '../model/flowValue'
import type { LoopEdge, LoopNode } from '../model/types'
import { useGraphStore } from '../store/graphStore'
import { useSimStore } from '../store/simStore'
import { documentPoolAmounts, flowRefusalText, rangeExceededText, runNoticeText, runRefusalText, runStreak, timetableNoticeText, timetableRefusalText } from './runMessages'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** the five lists that refuse a run */
export type RunRefusals = {
  refusals: readonly ConverterGroup[]
  flowRefusals: readonly FlowFinding[]
  kindRefusals: readonly KindFinding[]
  timetableRefusals: readonly TimetableFinding[]
  runRefusals: readonly RunFinding[]
}

export const isRefused = (r: RunRefusals): boolean =>
  r.refusals.length > 0 || r.flowRefusals.length > 0 || r.kindRefusals.length > 0 || r.timetableRefusals.length > 0 || r.runRefusals.length > 0

/** #904 — whether a probabilistic Gate's chances carry the line "the run is refused, so no result is picked this
 *  step": while any of the five lists refuses the run (`isRefused`, the run bars' own decision), under chances that
 *  are shown. The weights and chances stay, since they are exact; a refused line out of the Gate itself (`refused`)
 *  keeps its own words and takes no second line, and a Gate with no line out (`none`) shows no chances */
export const gateShowsRunRefused = (status: GateChances['status'], r: RunRefusals): boolean => status !== 'refused' && status !== 'none' && isRefused(r)

/** the refusal line: a split that rejoins first, else a line's flow, else the kind findings, else a table line,
 *  else a rule ('' when nothing refuses) */
export function refusalLine(r: RunRefusals, timetables: readonly Timetable[], nodes: readonly LoopNode[], edges: readonly LoopEdge[], t: Translate): string {
  if (r.refusals.length > 0) return t('playbar.refused', { n: r.refusals.length })
  if (r.flowRefusals.length > 0) return flowRefusalText(r.flowRefusals[0], nodes, edges, t)
  if (r.kindRefusals.length > 0) return t('playbar.refused.kinds', { n: r.kindRefusals.length })
  if (r.timetableRefusals.length > 0) return timetableRefusalText(r.timetableRefusals[0], timetables, t)
  if (r.runRefusals.length > 0) return runRefusalText(r.runRefusals[0], nodes, t)
  return ''
}

/** what Show selects for the refusal line, in the same order (`null`: nothing refuses) */
export function refusalTarget(r: RunRefusals): { nodeId: string | null; edgeId: string | null } | null {
  const g = r.refusals[0]
  if (g) return { nodeId: g.split ?? g.members[0], edgeId: null }
  const flow = r.flowRefusals[0]
  if (flow) return { nodeId: null, edgeId: flow.edgeId }
  const f = r.kindRefusals[0]
  if (f) {
    const nodeId = kindFindingNodeId(f)
    return { nodeId, edgeId: nodeId ? null : kindFindingEdgeId(f) }
  }
  const line = r.timetableRefusals[0]
  if (line) return { nodeId: null, edgeId: line.edgeId }
  const rule = r.runRefusals[0]
  if (rule) return { nodeId: rule.stage, edgeId: null }
  return null
}

/** the five lists that refuse a run, from the store: the run bars and a Gate's chances (#904) read the same ones */
export function useRunRefusals(): RunRefusals {
  const refusals = useSimStore((s) => s.refusals)
  const kindRefusals = useSimStore((s) => s.kindRefusals)
  const timetableRefusals = useSimStore((s) => s.timetableRefusals)
  const runRefusals = useSimStore((s) => s.runRefusals)
  const flowRefusals = useSimStore((s) => s.flowRefusals)
  return { refusals, flowRefusals, kindRefusals, timetableRefusals, runRefusals }
}

/** the run bars' refusal state: whether the run can start, the line, and Show */
export function useRunRefusal(): { refused: boolean; cannotRun: boolean; refusedText: string; showRefused: () => void } {
  const t = useT()
  const initError = useSimStore((s) => s.initError)
  const timetables = useGraphStore((s) => s.timetables)
  const r = useRunRefusals()
  const refused = isRefused(r)
  const g = useGraphStore.getState()
  return {
    refused,
    cannotRun: initError != null || refused,
    refusedText: refusalLine(r, timetables, g.nodes, g.edges, t),
    showRefused: () => {
      const target = refusalTarget(r)
      if (target) useGraphStore.getState().setSelection(target.nodeId, target.edgeId)
    },
  }
}

/** #471 (Deploy 2) — the step's notices, worded here in the user's language (the node label isolated), ahead of
 *  the engine's own diagnostics in the same list; SEMANTICS-E.md §E17 — and how many moved amounts were too small
 *  to be shown */
export function useRunDiagnostics(): string[] {
  const t = useT()
  const engineDiagnostics = useSimStore((s) => s.diagnostics)
  const notices = useSimStore((s) => s.notices)
  const stepError = useSimStore((s) => s.stepError)
  const movesNotShown = useSimStore((s) => s.smallMoves.moves.length)
  return useMemo(
    () => [
      // #869 — the engine could not work the step out; the run stopped
      ...(stepError !== null ? [t('playbar.diag.stepFailed', { detail: isolateAuto(stepError) })] : []),
      ...notices.map((x) =>
        x.kind === 'runHeld' || x.kind === 'runCapped'
          ? runNoticeText(x, runStreak(useSimStore.getState().series, x.group), t, documentPoolAmounts())
          : x.kind === 'timetableEnded' || x.kind === 'timetableUnmet'
            ? timetableNoticeText(x, t)
            : x.kind === 'rangeExceeded'
              ? rangeExceededText(x, t)
              : t(x.kind === 'multiSupplyHeld' ? 'playbar.diag.multiSupplyHeld' : 'playbar.diag.multiSupplyLoss', {
                label: isolateAuto(x.label),
                amount: x.amount,
              }),
      ),
      ...(movesNotShown > 0 ? [t('playbar.diag.movesNotShown', { n: movesNotShown })] : []),
      ...engineDiagnostics,
    ],
    [notices, stepError, movesNotShown, engineDiagnostics, t],
  )
}
