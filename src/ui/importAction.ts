// #627 — the file Import's action, one copy for the desktop's Toolbar and the phone's top bar.
//
// SEMANTICS-R.md §R10 — one routed import. A proposal opens the non-destructive Review overlay and changes
// nothing (§R10.5); everything else loads, a revision file also adopts its project header, a file that carries
// a view (a Workspace) restores it, and any warning (a dropped project header, a structural warning, the
// Workspace's own) is shown in one alert. A file that cannot be opened shows its reason; the open document is
// kept. Reading the file, and whether to ask before replacing the diagram, stay with each surface: the phone
// asks (docs/mobile.md §MV3b), the desktop does not.

import type { Viewport } from '@xyflow/react'
import type { MessageKey } from '../i18n'
import { overLimitOfText } from '../model/serialize'
import { useReviewStore } from '../store/reviewStore'
import { routeImport } from '../store/revisionIO'
import { importErrorMessage } from './importError'
import { overLimitPrompt } from './overLimitPrompt'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** import a Loop Studio file's text: route it, open Review for a proposal, restore a Workspace's view, and
 *  alert its warnings or why it could not be opened. Never throws. */
export async function importDocumentText(text: string, deps: { setViewport: (viewport: Viewport, options: { duration: number }) => unknown; t: Translate }): Promise<void> {
  try {
    // #823 — a file with more imported tables than a document keeps (a Graph, a Workspace, a revision or a
    // proposal alike): what would be left out is said first, and Cancel opens nothing. The file is not changed.
    const over = overLimitOfText(text)
    if (over && !window.confirm(overLimitPrompt(over, 'file'))) return
    const r = await routeImport(text)
    if (r.kind === 'proposal') {
      useReviewStore.getState().open(r) // §R10.5 — Review only, no mutation
      return
    }
    if (r.outcome.canvas) deps.setViewport(r.outcome.canvas, { duration: 0 })
    const warnings = [
      ...(r.kind === 'project-dropped' ? [r.warning] : []),
      ...('structuralWarning' in r && r.structuralWarning ? [r.structuralWarning] : []),
      ...r.outcome.warnings,
    ]
    if (warnings.length) window.alert(warnings.join('\n'))
  } catch (err) {
    window.alert(importErrorMessage(err, deps.t))
  }
}
