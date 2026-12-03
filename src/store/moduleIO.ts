// docs/module-system.md §MS2 / §MS6 — the non-UI glue for module insert /
// extract. The React component (File's structure rows,
// `StructureMenuItems.tsx`; `ModuleMenu.tsx` until 2026-10) owns the rows, the
// dialogs and the download; these helpers own the graph reads and the
// serialisation.

import { extractModule, type GraphDocLike } from '../model/moduleGraph'
import { deserialize, serialize } from '../model/serialize'
import { useFrameStore } from './frameStore'
import { useGraphStore } from './graphStore'

/** Ids of the nodes the user has marquee- / shift-selected on the canvas, or
 *  the single Inspector selection as a fallback. */
export function selectedNodeIds(): string[] {
  const g = useGraphStore.getState()
  const multi = g.nodes.filter((n) => n.selected).map((n) => n.id)
  if (multi.length > 0) return multi
  return g.selectedNodeId ? [g.selectedNodeId] : []
}

export type ReadModuleResult =
  | { ok: true; module: GraphDocLike; hadFrames: boolean; hadRunConfig: boolean }
  | { ok: false; reason: string }

/** Parse a picked Graph JSON file as a module (§MS1 — any valid graph is one).
 *  `hadFrames` / `hadRunConfig` drive the pre-apply notices (§MS3.7 / B2 / B3);
 *  neither is carried into the host. */
export function readModuleFile(text: string): ReadModuleResult {
  let d: ReturnType<typeof deserialize>
  try {
    d = deserialize(text)
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'That file could not be read as a graph.' }
  }
  if (d.nodes.length === 0) return { ok: false, reason: 'That file has no nodes to insert.' }
  return {
    ok: true,
    module: { nodes: d.nodes, edges: d.edges, modelVersion: d.modelVersion, kinds: d.kinds, time: d.time, timetables: d.timetables },
    hadFrames: d.frames.length > 0,
    hadRunConfig: d.recommendedRunConfig != null,
  }
}

export type ExtractPlan =
  | { ok: true; text: string; filename: string; hadFrames: boolean; nodeCount: number }
  | { ok: false; reason: string }

/** Serialise the current canvas selection as a self-contained module Graph JSON
 *  (§MS2). No `recommendedRunConfig`, no `frames` (§MS2.2). A dangling `@ref`
 *  refuses (§MS2.4 / B1) — the reason names the offending references.
 *  `hadFrames` says the SOURCE graph has saved frames, so the caller can state
 *  they are excluded before the download (§MS4a-B3). */
export function planSelectionAsModule(ids: string[] = selectedNodeIds()): ExtractPlan {
  const g = useGraphStore.getState()
  const r = extractModule({ nodes: g.nodes, edges: g.edges, modelVersion: g.modelVersion, kinds: g.kinds, time: g.time, timetables: g.timetables }, ids)
  if (!r.ok) return { ok: false, reason: r.reason }
  // review M1 — a file `serialize` refuses comes back as a refusal, through the
  // same message the menu shows for the extract's own refusals. It used to be
  // thrown out of the menu's click handler: no file, no message, a page error.
  let text: string
  try {
    // loop-model/3 — the kinds the selection names ride along (a `/graph/3` module);
    // loop-model/4 — and the step length when the selection carries units
    text = serialize({ nodes: r.nodes, edges: r.edges, modelVersion: r.modelVersion, kinds: r.kinds, time: r.time, timetables: r.timetables })
  } catch (e) {
    return { ok: false, reason: `This selection could not be saved as a structure: ${e instanceof Error ? e.message : String(e)}.` }
  }
  return {
    ok: true,
    text,
    filename: 'loop-studio-module.json',
    hadFrames: useFrameStore.getState().snapshot().length > 0,
    nodeCount: r.nodes.length,
  }
}
