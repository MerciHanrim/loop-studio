// Shareable URL - the two steps every kind of share link ends with
// (SEMANTICS-U.md SS U5.4 / U5.5; SEMANTICS-P.md SS P6 reuses them unchanged):
// the replace confirmation, then exactly one load.
//
// Kept apart from `shareLink.ts` so the plain (`g1`) and the protected (`p1`)
// paths call the same code and neither imports the other.

import { overLimitOf, type deserialize } from '../model/serialize'
import { t } from '../i18n'
import { useGraphStore } from './graphStore'
import { overLimitPrompt } from '../ui/overLimitPrompt'
import { useMcStore } from './mcStore'
import { useSimStore } from './simStore'

// #645 (owner's decision, 2026-12-02) — a shared document opens with its positions as written: the one-time
// re-placement of a pre-grid layout (issue #344, `prepareSharedGraph`) is gone. Its other job, failing before
// any store changes on a node the layout code could not read (#420: no `data`), is the reader's now:
// `deserialize` refuses a node with no data as `bad-node`, before the replace confirmation.
export type SharedGraph = ReturnType<typeof deserialize>

/** the replace-confirm text, in the active UI language (`share.replacePrompt`) */
export const replacePrompt = (): string => t('share.replacePrompt')

/**
 * SS U5.4 - may the shared document replace the current one? The untouched
 * first-boot sample is replaced without asking; anything else asks once.
 * `confirm` defaults to `window.confirm`.
 */
function replaceConfirmed(confirm?: (message: string) => boolean): boolean {
  if (useGraphStore.getState().pristineSample) return true
  const ask = confirm ?? (typeof window !== 'undefined' ? window.confirm : () => true)
  return ask(replacePrompt())
}

/**
 * issue #823 - the questions before a shared document is opened, in order. A
 * document with more imported tables than a document keeps is asked about
 * first, and always (also over the untouched sample): what would be left out is
 * said before anything is opened. Then the replace confirmation, as before.
 * `false` from either: nothing is opened, and the link itself is not changed.
 */
export function openConfirmed(parsed: SharedGraph, confirm?: (message: string) => boolean): boolean {
  const over = overLimitOf(parsed)
  if (over) {
    const ask = confirm ?? (typeof window !== 'undefined' ? window.confirm : () => true)
    if (!ask(overLimitPrompt(over, 'link'))) return false
  }
  return replaceConfirmed(confirm)
}

/** SS U5.5 - stop any run, then exactly one `loadDoc`. `parsed` has been
 *  through `deserialize`; a throw from here on is a document that cannot be
 *  opened after the run was stopped (the caller reports it). */
export function applySharedGraph(parsed: SharedGraph): void {
  useSimStore.getState().pause() // first point that run state changes
  // The link is a whole GraphDoc (the Share encoder is `exportJSON`, which
  // carries the saved `frames` + `dataImports`), so it REPLACES those too:
  // `[]` when the link has none. Passing nothing here would mean "keep the
  // current document's" (`loadDoc`'s revision-Apply posture), which carried
  // the PREVIOUS document's frames and data-import records into the shared
  // graph — and into its next Export / digest — while dropping the link's own.
  // #334 — another document: empty history, the link's own lock
  useGraphStore.getState().loadDoc(
    { nodes: parsed.nodes, edges: parsed.edges },
    {
      mode: 'document-boundary',
      canvasLocked: parsed.recommendedRunConfig?.canvasLocked === true,
      modelVersion: parsed.modelVersion,
      frames: parsed.frames,
      dataImports: parsed.dataImports,
      kinds: parsed.kinds, // loop-model/3 — the shared document's table (`[]` before /graph/3)
      time: parsed.time, // loop-model/4 — its step length (absent before /graph/4)
      timetables: parsed.timetables, // loop-model/5 — its timetables (`[]` before /graph/5)
      phases: parsed.phases, // docs/run-phases.md — its phases
    },
  ) // the ONE bump
  useMcStore.getState().applyRecommended(parsed.recommendedRunConfig)
}
