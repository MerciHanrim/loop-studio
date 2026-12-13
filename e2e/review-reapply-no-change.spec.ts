import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { expectRevisionOpen, replaceDocument } from './support/replaceQuestion'

// #872 (review R2-6) — opening a proposal whose content the open document already
// holds: the Review dialog says so in place of the class line and "Apply proposal"
// is off; nothing is asked, and the revision, the undo/redo history, simulationRev
// and the saved record stay as they were. The note follows edits made while the
// dialog is open. A real difference (V) is still confirmed and applied.
//
// r0: a Source and a Pool. The proposal, made from r0 with the product's own steps,
// renames the Pool and adds a second one (T and U differ, see `made`).

type L = { __loop: Record<string, any> }
type Case = 'R' | 'S' | 'T' | 'U' | 'V'
const HELD = 'Your open revision already holds this proposal\'s content, so applying it would change nothing.'

async function setFile(page: Page, name: string, text: string): Promise<void> {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
}

const applyBtn = (page: Page) => page.locator('.review__actions button', { hasText: /^Apply (proposal|anyway)$/ })

const state = (page: Page) =>
  page.evaluate(() => {
    const X = (window as unknown as L).__loop
    const g = X.graph.getState()
    return {
      header: JSON.stringify(X.project.getState().open),
      nodes: (g.nodes as { id: string; data: { label: string } }[]).map((n) => `${n.id}:${n.data.label}`).sort(),
      past: g.past.length as number,
      future: g.future.length as number,
      simulationRev: g.simulationRev as number,
      // every stored record but the contextual-help "seen" flags, which the first
      // opening of the Review dialog writes whatever it shows
      saved: Object.keys(localStorage).filter((k) => !k.startsWith('loop-studio/contextual-help/')).sort().map((k) => `${k}=${localStorage.getItem(k)}`).join('\n'),
    }
  })

/** r0 open, the proposal file made; the case's own steps before the proposal is opened */
async function setup(page: Page, c: Case) {
  await openApp(page)
  await resetAll(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  const made = await page.evaluate(async (c) => {
    const X = (window as unknown as L).__loop
    X.project.getState().clear()
    X.review.getState().close()
    const G = () => X.graph.getState()
    G().newGraph()
    G().addNodeAt('source', { x: 0, y: 0 })
    G().addNodeAt('pool', { x: 240, y: 0 })
    const [s, p] = G().nodes.map((n: { id: string }) => n.id)
    const P = X.project.getState()
    const plan = P.planRevision({})
    P.commitRevisionExport(plan.plan)
    const p0 = X.project.getState().planProposal({})
    const r = await X.revisionIO.routeImport(p0.text)
    if (r.kind !== 'proposal') throw new Error('route ' + r.kind)
    X.revisionIO.openPendingProposalAsDocument(r)
    X.review.getState().close()
    // U: the proposal is its base; T: it only renames (so the same edit can be made by hand)
    if (c !== 'U') G().updateNodeData(p, { label: 'Renamed' })
    if (c !== 'U' && c !== 'T') G().addNodeAt('pool', { x: 480, y: 0 })
    return { rev: plan.text as string, prop: X.project.getState().planProposal({}).text as string, s, p }
  }, c)
  await replaceDocument(page, { kind: 'file', text: made.rev }, () => setFile(page, 'r0.json', made.rev), () => expectRevisionOpen(page, made.rev))

  if (c === 'R' || c === 'V') {
    await setFile(page, 'proposal.json', made.prop)
    await applyBtn(page).click() // exact: applies with no confirmation
    await expect(page.locator('.review')).toBeHidden()
  }
  if (c === 'S') {
    await setFile(page, 'proposal.json', made.prop)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    for (const box of await page.locator('.review__hunk input[type=checkbox]:not(:disabled)').all()) await box.check()
    for (const r of await page.locator('.review__hunk').getByRole('radio', { name: 'take theirs' }).all()) if (await r.isEnabled()) await r.check()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()
  }
  if (c === 'T') await page.evaluate((p) => (window as unknown as L).__loop.graph.getState().updateNodeData(p, { label: 'Renamed' }), made.p)
  if (c === 'V') await page.evaluate((s) => (window as unknown as L).__loop.graph.getState().updateNodeData(s, { label: 'Mine' }), made.s)
  await page.waitForTimeout(600) // let any pending autosave settle before the "before" record
  return made
}

async function openProposal(page: Page, text: string) {
  await setFile(page, 'proposal.json', text)
  await expect(page.locator('.review')).toBeVisible()
}

test.describe('#872 — a proposal whose content the document already holds', () => {
  for (const c of ['R', 'S', 'T', 'U'] as Case[]) {
    test(`${c}: the dialog says so, "Apply proposal" is off, and nothing changes`, async ({ page }) => {
      const m = await setup(page, c)
      const before = await state(page)
      await openProposal(page, m.prop)
      await expect(page.getByTestId('review-already-held')).toHaveText(HELD)
      await expect(page.locator('.review')).not.toContainText('your changes since then are lost')
      await expect(applyBtn(page)).toBeDisabled()
      await page.waitForTimeout(600)
      expect(await state(page)).toEqual(before)
    })
  }

  test('V (control): a real difference is still confirmed, then applied as a new revision', async ({ page }) => {
    const m = await setup(page, 'V')
    const before = await state(page)
    await openProposal(page, m.prop)
    await expect(page.getByTestId('review-already-held')).toHaveCount(0)
    await applyBtn(page).click()
    await expect(page.locator('.review__warn')).toContainText('your changes since then are lost')
    await page.locator('.review__actions button', { hasText: 'Apply anyway' }).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await state(page)
    expect(after.header).not.toBe(before.header)
    expect(after.past).toBe(before.past + 1)
    expect(after.simulationRev).toBe(before.simulationRev + 1)
    expect(after.nodes).not.toEqual(before.nodes)
  })

  test('the note follows the document while the dialog is open: an edit lifts it, its Undo brings it back', async ({ page }) => {
    const m = await setup(page, 'R')
    await openProposal(page, m.prop)
    await expect(page.getByTestId('review-already-held')).toBeVisible()
    await page.evaluate((s) => (window as unknown as L).__loop.graph.getState().updateNodeData(s, { label: 'Mine' }), m.s)
    await expect(page.getByTestId('review-already-held')).toHaveCount(0)
    await expect(applyBtn(page)).toBeEnabled()
    await page.evaluate(() => (window as unknown as L).__loop.graph.getState().undo())
    await expect(page.getByTestId('review-already-held')).toHaveText(HELD)
    await expect(applyBtn(page)).toBeDisabled()
  })
})
