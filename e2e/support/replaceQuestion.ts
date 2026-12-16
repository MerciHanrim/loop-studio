import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect } from './loop'

// #834 — the question before a file, New or a Template replaces the open diagram (src/components/useReplaceQuestion.tsx).
//
// #888 — whether the question will come is decided BEFORE the action, by the product's own predicates read in the
// page (`documentHasContentNow`, `sessionHasWork`, `importOpensReview`), not by a copy of them; only which predicate
// each desktop action asks on is written here (src/components/Toolbar.tsx: New always asks; a Template asks when the
// document has content, the untouched sample included; ui/importAction.ts `openDocumentText`: a file that is not a
// proposal asks when `sessionHasWork`). `e2e/replace-question-helper.spec.ts` holds that mapping to what the app does.
// A question that will not come is not settled by one look (`isVisible` does not wait): the action's result must be
// in place first, then no question may be open.

/** a desktop action that may replace the open diagram; `text` is the file's text, read as the app reads it */
export type ReplaceBy = { kind: 'new' } | { kind: 'template' } | { kind: 'file'; text: string }

/** whether the desktop action will ask first, judged now by the product's own predicates */
export const replaceWillAsk = (page: Page, by: ReplaceBy): Promise<boolean> =>
  page.evaluate(async (by) => {
    const S = await import('/src/store/sessionActions.ts')
    if (by.kind === 'new') return true
    if (by.kind === 'template') return S.documentHasContentNow()
    const R = await import('/src/store/revisionIO.ts')
    let opensReview: boolean
    try {
      opensReview = R.importOpensReview(by.text)
    } catch {
      opensReview = true // cannot be opened: the app says why and asks nothing (openDocumentText)
    }
    return !opensReview && S.sessionHasWork()
  }, by)

/** whether opening a readable, non-proposal file asks first now (`sessionHasWork`, ui/importAction.ts
 *  `openDocumentText`) — the product's own predicate, read in the page */
export const fileOpenWillAsk = (page: Page): Promise<boolean> =>
  page.evaluate(async () => (await import('/src/store/sessionActions.ts')).sessionHasWork())

/** answer the open replace question with its confirm (any locale); waits for the question to open */
export async function confirmReplace(page: Page): Promise<void> {
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await dlg.locator('.btn--primary').click()
  await expect(dlg).toHaveCount(0)
}

/** #888 — run a desktop action that may replace the open diagram. Whether it asks is decided before `act`; when it
 *  asks, the question is waited for and confirmed. Either way `replaced` (an assertion that waits for the action's
 *  result: the new document in place, or Review open) must pass, and then no question may be open. Returns whether
 *  it asked. */
export async function replaceDocument(page: Page, by: ReplaceBy, act: () => Promise<unknown>, replaced: () => Promise<unknown>): Promise<boolean> {
  const asks = await replaceWillAsk(page, by)
  await act()
  if (asks) await confirmReplace(page)
  await replaced()
  await expect(page.locator('.mcdlg--confirm')).toHaveCount(0)
  return asks
}

/** 2026-12-16 — a Template that has left File ▸ Templates (the General and Standard gachas: `menu: false`) opened the
 *  way a person still can: its model file `examples/<id>.json` through the toolbar's file input, the replace question
 *  answered when it comes. The labels are the file's own (English) until the language is switched. Returns the text. */
export async function openExampleFile(page: Page, id: string): Promise<string> {
  const file = `examples/${id}.json`
  const text = readFileSync(file, 'utf8')
  await replaceDocument(
    page,
    { kind: 'file', text },
    () => page.setInputFiles('.toolbar__actions input[type=file]', file),
    () => expectDocumentNodes(page, text),
  )
  return text
}

/** the result of opening a revision file: its revision is the open one, with nothing changed since */
export async function expectRevisionOpen(page: Page, revisionText: string): Promise<void> {
  const id = (JSON.parse(revisionText) as { project: { revisionId: string } }).project.revisionId
  await expect
    .poll(() =>
      page.evaluate(() => {
        const p = (window as unknown as { __loop: { project: { getState: () => { open: { revisionId: string } | null; dirty: boolean } } } }).__loop.project.getState()
        return { revision: p.open?.revisionId ?? null, dirty: p.dirty }
      }),
    )
    .toEqual({ revision: id, dirty: false })
}

/** the result of opening a Template or a plain file: the canvas holds exactly that document's nodes */
export async function expectDocumentNodes(page: Page, docText: string): Promise<void> {
  const ids = (JSON.parse(docText) as { nodes: { id: string }[] }).nodes.map((n) => n.id).sort()
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __loop: { graph: { getState: () => { nodes: { id: string }[] } } } }).__loop.graph
          .getState()
          .nodes.map((n) => n.id)
          .sort(),
      ),
    )
    .toEqual(ids)
}

/** the result of New: an empty document with no undo history */
export async function expectNewDocument(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const g = (window as unknown as { __loop: { graph: { getState: () => { nodes: unknown[]; edges: unknown[]; past: unknown[]; future: unknown[] } } } }).__loop.graph.getState()
        return { nodes: g.nodes.length, edges: g.edges.length, past: g.past.length, future: g.future.length }
      }),
    )
    .toEqual({ nodes: 0, edges: 0, past: 0, future: 0 })
}
