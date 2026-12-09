import type { Page } from '@playwright/test'
import { expect } from './loop'

// #834 — the question before a file, New or a Template replaces the open diagram (src/components/useReplaceQuestion.tsx).

/** whether opening a readable, non-proposal file asks first now: the canvas holds work and is not the first-run
 *  sample (`sessionHasWork`, ui/importAction.ts `openDocumentText`) */
export const fileOpenWillAsk = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const g = (window as unknown as { __loop: { graph: { getState: () => { pristineSample: boolean; nodes: unknown[]; edges: unknown[] } } } }).__loop.graph.getState()
    return !g.pristineSample && (g.nodes.length > 0 || g.edges.length > 0)
  })

/** answer the open replace question with its confirm (any locale) */
export async function confirmReplace(page: Page): Promise<void> {
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await dlg.locator('.btn--primary').click()
  await expect(dlg).toHaveCount(0)
}
