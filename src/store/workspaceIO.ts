// Workspace Export / Import — store wiring (SEMANTICS-W.md / SEMANTICS-W2.md, loop-workspace/2).
//
// Slice B: assemble a payload from the stores, and restore a file atomically —
// the graph loads once (one `simulationRev` bump), then config / result / view /
// sim are applied in a single synchronous pass that causes no further bump, so
// the graph-store subscriptions cannot re-reset the sim or re-stale the result
// (§W5.1). The download / upload UI and the size prompt are Slice C.

import type { MonteCarloResult, StateEvent } from '../engine'
import { deserialize, serialize } from '../model/serialize'
import {
  WORKSPACE_MAX_BYTES,
  buildWorkspacePayload,
  omitResult,
  readWorkspace,
  semanticDigest,
  utf8ByteLength,
  type WorkspacePayload,
} from '../model/workspace'
import { fileOpenOptions, useGraphStore, type FileOpenOptions } from './graphStore'
import { useDataImportStore } from './dataImportStore'
import { useFrameStore } from './frameStore'
import { recommendedRunConfigForExport, useMcStore } from './mcStore'
import { useSimStore } from './simStore'

export type Viewport = { x: number; y: number; zoom: number }
export type ImportOutcome = { workspace: boolean; warnings: string[]; canvas?: Viewport }

/** Collect the current session into a `workspace` payload (§W2). Store-reading
 *  only — the size check and `resultOmitted` handling are Slice C. */
export function collectWorkspacePayload(canvas: Viewport): WorkspacePayload {
  const sim = useSimStore.getState()
  const mc = useMcStore.getState()
  const hasResult = mc.status === 'done' && mc.result != null
  return buildWorkspacePayload({
    mc: {
      config: { ...mc.config },
      ...(hasResult ? { result: mc.result! } : {}),
      ...(mc.resultGraphDigest ? { resultGraphDigest: mc.resultGraphDigest } : {}),
      // SEMANTICS-W2.md §W2-1 — the revision that produced `result`, verbatim
      ...(hasResult && mc.resultEngineRevision != null ? { engineRevision: mc.resultEngineRevision } : {}),
      stale: mc.stale,
    },
    view: {
      timeline: mc.view,
      distributionPoolId: mc.distributionPoolId,
      showMean: mc.showMean,
    },
    canvas,
    simulation: {
      seed: sim.seed,
      step: sim.stepIndex,
      ended: sim.status === 'ended',
      values: sim.values ?? {},
      fired: sim.firedNodeIds,
      triggerQueue: sim.triggerQueue,
      stateEvents: sim.stateEvents,
      series: sim.series,
    },
  })
}

/** The full file string for a Workspace Export (graph + optional workspace).
 *  `planWorkspaceExport` writes both of its texts through it (#643). */
export function serializeWorkspaceFile(payload: WorkspacePayload): string {
  const g = useGraphStore.getState()
  return serialize(g.nodes, g.edges, recommendedRunConfigForExport(), payload, undefined, g.modelVersion, useFrameStore.getState().snapshot(), useDataImportStore.getState().snapshot(), g.kinds, g.time, g.timetables, g.phases)
}

// ── §W4 size handling ───────────────────────────────────────────────────

export type WorkspaceFileOption = { text: string; bytes: number; resultOmitted: boolean }

/** Serialise the workspace both with and without the MC result, each measured
 *  as real UTF-8 bytes. `lean` is `null` when there is no result to drop. */
export function planWorkspaceExport(canvas: Viewport): {
  full: WorkspaceFileOption
  lean: WorkspaceFileOption | null
} {
  const payload = collectWorkspacePayload(canvas)
  const fullText = serializeWorkspaceFile(payload)
  const full: WorkspaceFileOption = { text: fullText, bytes: utf8ByteLength(fullText), resultOmitted: false }
  if (payload.mc.result === undefined) return { full, lean: null }
  const leanText = serializeWorkspaceFile(omitResult(payload))
  return { full, lean: { text: leanText, bytes: utf8ByteLength(leanText), resultOmitted: true } }
}

export type ExportDecision =
  | { kind: 'download'; option: WorkspaceFileOption }
  | { kind: 'confirm-omit'; full: WorkspaceFileOption; lean: WorkspaceFileOption }
  | { kind: 'reject'; bytes: number }

/** §W4 — with the result if it fits; else offer to drop the result if THAT
 *  fits; else hard-reject. Pure; `maxBytes` is `WORKSPACE_MAX_BYTES` in the app
 *  and a small value in tests. */
export function decideWorkspaceExport(
  full: WorkspaceFileOption,
  lean: WorkspaceFileOption | null,
  maxBytes = WORKSPACE_MAX_BYTES,
): ExportDecision {
  if (full.bytes <= maxBytes) return { kind: 'download', option: full }
  if (lean && lean.bytes <= maxBytes) return { kind: 'confirm-omit', full, lean }
  return { kind: 'reject', bytes: (lean ?? full).bytes }
}

/**
 * Import a Loop Studio file. A plain Graph file behaves exactly as today. A
 * Workspace file restores the workspace atomically after the graph load.
 */
export async function importFile(
  text: string,
  /** set by `revisionIO.routeImport`:
   *  - `modelVersion` overrides the version the file's `schema` declares, when
   *    the v0.10.0 legacy-envelope recovery proved (by digest) that a
   *    declared-v1 revision / proposal file is v2 content. Absent ⇒ the
   *    declared version, as always.
   *  - `keepLayout` (issue #344 §DL2.8) opens the layout exactly as written,
   *    even when it predates the grid: a Project revision's digest covers the
   *    positions, so a re-placement would make the file differ from its own
   *    revision the moment it opens.
   *  - `recordLabels` (issue #344 step 3): the file is a revision recorded
   *    before `loop-revision/10`, and its Curved labels keep their place. */
  opts: FileOpenOptions = {},
): Promise<ImportOutcome> {
  const parsed = deserialize(text) // throws on a bad graph, as today
  const modelVersion = opts.modelVersion ?? parsed.modelVersion

  // Digest the graph-to-be BEFORE any store mutation, so the restore below is
  // one uninterrupted synchronous pass (§W5.1).
  const graphDigest =
    parsed.workspace != null
      ? await semanticDigest({ nodes: parsed.nodes, edges: parsed.edges, kinds: parsed.kinds, time: parsed.time, timetables: parsed.timetables }, modelVersion)
      : ''

  // ── from here: synchronous ──────────────────────────────────────────
  // #643 — the option list is `fileOpenOptions`, shared with the `loadJSON` test hook
  useGraphStore.getState().loadDoc({ nodes: parsed.nodes, edges: parsed.edges }, fileOpenOptions(parsed, opts)) // the ONE bump
  useMcStore.getState().applyRecommended(parsed.recommendedRunConfig)

  if (parsed.workspace == null) {
    return { workspace: false, warnings: [] } // plain graph — done
  }

  const { restored, warnings } = readWorkspace(
    parsed.workspace,
    { nodes: parsed.nodes, edges: parsed.edges },
    graphDigest,
  )
  if (!restored) return { workspace: true, warnings }

  const mc = useMcStore.getState()
  mc.setConfig(restored.mcConfig)
  // `readWorkspace` already validated the result's shape (§W3.3)
  mc.restoreResult(
    restored.result
      ? { ...restored.result, result: restored.result.result as MonteCarloResult }
      : null,
  )
  mc.setView(restored.view.timeline)
  mc.setDistributionPoolId(restored.view.distributionPoolId)
  mc.setShowMean(restored.view.showMean)

  // §W5 — the saved run position is a valid head only for a graph the engine can
  // initialise; for one it cannot, the store keeps the reset head with the reason
  if (restored.simulation) {
    const taken = useSimStore.getState().restoreSnapshot({
      seed: restored.simulation.seed,
      step: restored.simulation.step,
      ended: restored.simulation.ended,
      values: restored.simulation.values,
      fired: restored.simulation.fired,
      triggerQueue: restored.simulation.triggerQueue,
      stateEvents: restored.simulation.stateEvents as StateEvent[],
      series: restored.simulation.series,
    })
    if (!taken) warnings.push('this graph cannot start a run (the run bar says why); the saved run position was not restored')
  }

  return { workspace: true, warnings, canvas: restored.canvas }
}
