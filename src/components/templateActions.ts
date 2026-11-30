import { TEMPLATES } from '../model/templates'
import { useGraphStore } from '../store/graphStore'
import { useMcStore } from '../store/mcStore'
import { useSimStore } from '../store/simStore'
import { openTemplate } from '../i18n/templateLabels'

// Opening a bundled Template, and the Templates submenu's way back from its Games group. The menus
// themselves are in Templates.tsx; these are a module of their own so that file exports only components
// (#712).

/** open a bundled Template: the Templates menu's action, and (the workbench,
 *  2026-10) the File menu's Templates section's */
export function loadTemplate(id: string): void {
  const tpl = TEMPLATES.find((x) => x.id === id)
  if (!tpl) return
  useSimStore.getState().pause() // stop any run before the swap
  // docs/template-label-overlay.md — a deep clone with the current locale's
  // node-label + frame-title overlay; the canonical TEMPLATES[i] is never touched.
  const { graph, recommendedRunConfig, modelVersion, kinds, time, timetables, phases } = openTemplate(tpl)
  // §MML3 — a Template may frame a sub-region on menu-open instead of fit-all.
  // §TLO12 — and may carry group `frames` (undefined ⇒ frameStore cleared, as before).
  // #334 — a document boundary: the history starts empty, and the Template's
  // own lock is part of the swap (applyRecommended then finds it already set)
  useGraphStore.getState().loadGraph(graph, {
    canvasLocked: recommendedRunConfig?.canvasLocked === true,
    modelVersion,
    initialView: tpl.initialView ?? null,
    frames: graph.frames,
    // loop-model/3 and /4 — the Template's kinds table and step length
    kinds,
    time,
    timetables, // loop-model/5
    phases, // docs/run-phases.md
  }) // sim resets off structureRev
  useMcStore.getState().applyRecommended(recommendedRunConfig)
}

/** #545 — while the Templates submenu shows its Games group, the way back to the Templates:
 *  File's submenu keyboard (FileMenu.tsx) calls it first on Escape and Arrow Left, and it
 *  returns true when it went back (so the submenu stays open); null while the Templates show */
export const templateMenuBack: { current: (() => boolean) | null } = { current: null }
