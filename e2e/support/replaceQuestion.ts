import type { Page } from '@playwright/test'
import { expect } from './loop'

// #834 — the question before a file, New or a Template replaces the open diagram (src/components/useReplaceQuestion.tsx).

/** whether opening a readable, non-proposal file asks first now: the document holds work and is not the first-run
 *  sample (`sessionHasWork`, ui/importAction.ts `openDocumentText`). #833 — the work is anything a saved file would
 *  carry (`documentHasContent`), not nodes and connections alone; the specs' documents never hold a kinds table or a
 *  step length the read would drop, so a non-empty list or a set step length stands for it here. */
export const fileOpenWillAsk = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    type L = {
      graph: { getState: () => { pristineSample: boolean; nodes: unknown[]; edges: unknown[]; kinds: unknown[]; time?: unknown; timetables: unknown[]; phases: unknown[] } }
      frame: { getState: () => { frames: unknown[] } }
      dataImport: { getState: () => { tables: readonly unknown[] } }
    }
    const L = (window as unknown as { __loop: L }).__loop
    const g = L.graph.getState()
    const content =
      g.nodes.length > 0 || g.edges.length > 0 || L.frame.getState().frames.length > 0 || L.dataImport.getState().tables.length > 0 ||
      g.kinds.length > 0 || g.time !== undefined || g.timetables.length > 0 || g.phases.length > 0
    return !g.pristineSample && content
  })

/** answer the open replace question with its confirm (any locale) */
export async function confirmReplace(page: Page): Promise<void> {
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await dlg.locator('.btn--primary').click()
  await expect(dlg).toHaveCount(0)
}
