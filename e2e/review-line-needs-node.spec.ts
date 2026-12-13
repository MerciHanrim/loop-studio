import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { expectRevisionOpen, replaceDocument } from './support/replaceQuestion'

// #871 (review R2-5) — "Choose changes" and a line whose end is a node your document
// deleted. A line nothing in the proposal can complete is never offered (its box, or its
// "take theirs", is off, with the node named on its row); a line that needs a node the
// proposal brings back is taken only with that node, the row says so while it is not, and
// Apply selected stays off until the choice is sound. Every case is checked in the real
// Review dialog, with the document and its history unchanged where nothing is applied.
//
// Base revision r0: a Source s, Pools p and q (+ a line where a case needs one). The proposal
// is made with the product's own steps (export r0, open a proposal of it as a document, edit,
// `planProposal`); the reviewer reopens r0 from its file and deletes p.

type L = { __loop: Record<string, any> }
type Case = 'A' | 'B' | 'C' | 'D' | 'E' | 'E2'

async function setFile(page: Page, name: string, text: string): Promise<void> {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
}

/** r0, the proposal, r0 reopened with p deleted; the Review open on "Choose changes" */
async function review(page: Page, c: Case) {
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
    G().addNodeAt('pool', { x: 240, y: 240 })
    const [s, p, q] = G().nodes.map((n: { id: string }) => n.id)
    const conn = (a: string, b: string) => G().onConnect({ source: a, target: b, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
    if (c === 'D') conn(s, q)
    if (c === 'E' || c === 'E2') conn(s, p)
    const P = X.project.getState()
    const plan = P.planRevision({})
    P.commitRevisionExport(plan.plan)
    const p0 = X.project.getState().planProposal({})
    if (!p0.ok) throw new Error('p0')
    const r = await X.revisionIO.routeImport(p0.text)
    if (r.kind !== 'proposal') throw new Error('route p0 ' + r.kind)
    X.revisionIO.openPendingProposalAsDocument(r)
    X.review.getState().close()
    let n = ''
    if (c === 'A') conn(s, p)
    if (c === 'B') {
      G().addNodeAt('pool', { x: 480, y: 0 })
      n = G().nodes[G().nodes.length - 1].id
      conn(s, n)
    }
    if (c === 'C' || c === 'E2') G().updateNodeData(p, { label: 'Renamed' })
    if (c === 'C') conn(s, p)
    if (c === 'D') {
      const v = G().moveEdgeEnds(G().edges[0].id, { target: { node: p, face: 'left' } })
      if (!v?.ok) throw new Error('move end')
    }
    if (c === 'E' || c === 'E2') {
      const e = G().edges[0]
      G().setEdgeData(e.id, { ...e.data, flow: '5' })
    }
    const p1 = X.project.getState().planProposal({})
    if (!p1.ok) throw new Error('p1')
    return { rev: plan.text as string, prop: p1.text as string, s, p, q, n, edge: G().edges[0].id as string }
  }, c)
  await replaceDocument(page, { kind: 'file', text: made.rev }, () => setFile(page, 'r0.json', made.rev), () => expectRevisionOpen(page, made.rev))
  await page.evaluate((p) => (window as unknown as L).__loop.graph.getState().removeNode(p), made.p)
  const before = await doc(page)
  await setFile(page, 'proposal.json', made.prop)
  await expect(page.locator('.review')).toBeVisible()
  await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
  await expect(page.locator('.review__hunks')).toBeVisible()
  return { ...made, before }
}

const doc = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as L).__loop.graph.getState()
    return {
      nodes: (g.nodes as { id: string }[]).map((n) => n.id).sort(),
      edges: (g.edges as { id: string; source: string; target: string }[]).map((e) => `${e.id}:${e.source}->${e.target}`).sort(),
      past: g.past.length as number,
      future: g.future.length as number,
    }
  })
const row = (page: Page, text: string) => page.locator('.review__hunk').filter({ hasText: text })
const applySelected = (page: Page) => page.locator('.review__actions button', { hasText: /^Apply/ }).filter({ hasText: /selected/ })
const missingNote = (id: string) => `ends on node ⁦${id}⁩, which your document deleted and the proposal does not bring back, so this edge cannot be taken`
const needsNote = (id: string) => `needs node ⁦${id}⁩, which you have not taken. Take that node as well, or leave this edge.`

test.describe('#871 — a line whose end is a node your document deleted', () => {
  test('A: an added line to it is not offered: box off, node named; the summary counts it as a conflict', async ({ page }) => {
    const m = await review(page, 'A')
    const r = row(page, `Add edge ${m.edge}`)
    await expect(r.getByRole('checkbox')).not.toBeChecked()
    await expect(r.getByRole('checkbox')).toBeDisabled()
    await expect(r.locator('[data-missing-node]')).toHaveText(missingNote(m.p))
    await expect(page.locator('.review')).not.toContainText('No field conflicts were found')
    await expect(page.locator('.review')).not.toContainText('still points at removed node')
    expect(await doc(page)).toEqual(m.before)
  })

  test('B: an added node and its line apply together; leaving the node holds the line back at once, and taking it again lifts it', async ({ page }) => {
    const m = await review(page, 'B')
    const nodeBox = row(page, `Add node ${m.n}`).getByRole('checkbox')
    const lineRow = row(page, `Add edge ${m.edge}`)
    await expect(nodeBox).toBeChecked()
    await expect(lineRow.getByRole('checkbox')).toBeChecked()
    await expect(applySelected(page)).toBeEnabled()
    await nodeBox.uncheck()
    await expect(lineRow.locator('[data-needs-node]')).toHaveText(needsNote(m.n))
    await expect(applySelected(page)).toBeDisabled()
    await nodeBox.check()
    await expect(lineRow.locator('[data-needs-node]')).toHaveCount(0)
    await expect(applySelected(page)).toBeEnabled()
    await applySelected(page).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await doc(page)
    expect(after.nodes).toEqual([...m.before.nodes, m.n].sort())
    expect(after.edges).toEqual([`${m.edge}:${m.s}->${m.n}`])
    expect(after.past).toBe(m.before.past + 1)
  })

  test('C: the line needs p, which "take theirs" on p brings back; it is not ticked by default and is held until p is taken', async ({ page }) => {
    const m = await review(page, 'C')
    const lineRow = row(page, `Add edge ${m.edge}`)
    const pRow = row(page, `Change node ${m.p}`)
    await expect(lineRow.getByRole('checkbox')).not.toBeChecked()
    await expect(lineRow.getByRole('checkbox')).toBeEnabled()
    await lineRow.getByRole('checkbox').check()
    await expect(lineRow.locator('[data-needs-node]')).toHaveText(needsNote(m.p))
    await expect(applySelected(page)).toBeDisabled()
    expect(await doc(page)).toEqual(m.before)
    await pRow.getByRole('radio', { name: 'take theirs' }).check()
    await expect(lineRow.locator('[data-needs-node]')).toHaveCount(0)
    await expect(applySelected(page)).toBeEnabled()
    await applySelected(page).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await doc(page)
    expect(after.nodes).toEqual([...m.before.nodes, m.p].sort())
    expect(after.edges).toEqual([`${m.edge}:${m.s}->${m.p}`])
    expect(after.past).toBe(m.before.past + 1)
  })

  test('D: a line end moved onto it keeps "keep mine"; "take theirs" is off and the node is named', async ({ page }) => {
    const m = await review(page, 'D')
    const r = row(page, `Change edge ${m.edge}`)
    await expect(r.getByRole('radio', { name: 'keep mine' })).toBeChecked()
    await expect(r.getByRole('radio', { name: 'take theirs' })).toBeDisabled()
    await expect(r.locator('[data-missing-node]')).toHaveText(missingNote(m.p))
    expect(await doc(page)).toEqual(m.before)
  })

  test('E: a change of a line your document deleted with p: "take theirs" (on main, refused at Apply) is off, with the node named', async ({ page }) => {
    const m = await review(page, 'E')
    const r = row(page, `Change edge ${m.edge}`)
    const take = r.getByRole('radio', { name: 'take theirs' })
    await expect(take).toBeDisabled()
    await expect(take).not.toBeChecked()
    await expect(r.locator('[data-missing-node]')).toHaveText(missingNote(m.p))
    await expect(page.locator('.review')).not.toContainText('still points at removed node')
    expect(await doc(page)).toEqual(m.before)
  })

  test('E2: when the proposal also changed p, "take theirs" on the line needs p, and both together apply', async ({ page }) => {
    const m = await review(page, 'E2')
    const r = row(page, `Change edge ${m.edge}`)
    await r.getByRole('radio', { name: 'take theirs' }).check()
    await expect(r.locator('[data-needs-node]')).toHaveText(needsNote(m.p))
    await expect(applySelected(page)).toBeDisabled()
    await row(page, `Change node ${m.p}`).getByRole('radio', { name: 'take theirs' }).check()
    await expect(r.locator('[data-needs-node]')).toHaveCount(0)
    await applySelected(page).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await doc(page)
    expect(after.edges).toEqual([`${m.edge}:${m.s}->${m.p}`])
    expect(after.past).toBe(m.before.past + 1)
  })
})
