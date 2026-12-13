import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { expectRevisionOpen, replaceDocument } from './support/replaceQuestion'

// #857 (review R2-2) — "Choose changes" and a connection whose kind the proposal changes
// (a flow made a condition, or a condition made a flow). On main, Apply selected with the
// dialog's own default selection was refused ("The result is not already normalized"):
// the kept flow, or the kept condition, stayed on the new kind. Now the kind change taken
// whole gives the proposal's connection, and a choice whose fields cannot make a connection
// of either kind names the kind's fields on the connection's row and keeps Apply selected
// off. Independent fields (here `data.ports`) stay selectable on their own.
//
// Base revision r0: Source s, Pool p, Converter c, s -> p (flow 1), and the connection p -> c
// under test (x: a flow of 2; a: a condition ">=1"). The proposal is made with the product's
// own steps (export r0, open a proposal of it as a document, `setEdgeKind`, `planProposal`);
// the reviewer reopens r0 from its file, opens the proposal and chooses changes.

type L = { __loop: Record<string, any> }
type Edge = { id: string; sourceHandle: string; targetHandle: string; data: Record<string, unknown> }

async function setFile(page: Page, name: string, text: string): Promise<void> {
  await page.setInputFiles('.toolbar__actions input[type=file]', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
}

/** `faces`: the proposal also turns the connection's faces to ones that are not the default of either kind */
async function review(page: Page, edgeId: 'x' | 'a', to: 'condition' | 'flow', faces = false) {
  await openApp(page)
  await resetAll(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  const made = await page.evaluate(
    async ({ edgeId, to, faces }) => {
      const X = (window as unknown as L).__loop
      const { serialize } = await import('/src/model/serialize.ts')
      X.project.getState().clear()
      X.review.getState().close()
      const P = (x: number) => ({ x, y: 0 })
      const nodes = [
        { id: 's', type: 'source', position: P(0), data: { kind: 'source', label: 'S' } },
        { id: 'p', type: 'pool', position: P(240), data: { kind: 'pool', label: 'P', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny' } },
        { id: 'c', type: 'converter', position: P(480), data: { kind: 'converter', label: 'C', activation: 'automatic', mode: 'pullAll' } },
      ]
      const all = [
        { id: 'f', type: 'loop', source: 's', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
        { id: 'x', type: 'loop', source: 'p', target: 'c', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '2' } },
        { id: 'a', type: 'loop', source: 'p', target: 'c', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'activator', expr: '>=1' } },
      ]
      X.graph.getState().loadJSON(serialize({ nodes, edges: all.filter((e) => e.id === 'f' || e.id === edgeId), modelVersion: 2 } as never))
      const Pr = X.project.getState()
      const plan = Pr.planRevision({})
      if (!plan.ok) throw new Error('plan')
      Pr.commitRevisionExport(plan.plan)
      const p0 = X.project.getState().planProposal({})
      if (!p0.ok) throw new Error('p0')
      const r = await X.revisionIO.routeImport(p0.text)
      if (r.kind !== 'proposal') throw new Error('route p0 ' + r.kind)
      X.revisionIO.openPendingProposalAsDocument(r)
      X.review.getState().close()
      const verdict = X.graph.getState().setEdgeKind(edgeId, to)
      if (!verdict?.ok) throw new Error('setEdgeKind')
      if (faces) {
        const e = X.graph.getState().edges.find((x: { id: string }) => x.id === edgeId)
        X.graph.getState().setEdgeData(edgeId, { ...e.data, ports: { source: 'top', target: 'bottom' } })
      }
      const theirs = X.graph.getState().edges.find((e: { id: string }) => e.id === edgeId)
      const p1 = X.project.getState().planProposal({})
      if (!p1.ok) throw new Error('p1')
      return { rev: plan.text as string, prop: p1.text as string, theirs: theirs as Edge }
    },
    { edgeId, to, faces },
  )
  await replaceDocument(page, { kind: 'file', text: made.rev }, () => setFile(page, 'r0.json', made.rev), () => expectRevisionOpen(page, made.rev))
  const before = await doc(page, edgeId)
  await setFile(page, 'proposal.json', made.prop)
  await expect(page.locator('.review')).toBeVisible()
  await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
  await expect(page.locator('.review__hunks')).toBeVisible()
  return { ...made, before }
}

const doc = (page: Page, edgeId: string) =>
  page.evaluate((id) => {
    const X = (window as unknown as L).__loop
    const g = X.graph.getState()
    const e = g.edges.find((x: { id: string }) => x.id === id) as Edge
    return {
      edge: { sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data: e.data },
      edges: g.edges.length as number,
      past: g.past.length as number,
      future: g.future.length as number,
      dirty: X.project.getState().dirty as boolean,
    }
  }, edgeId)
const hunkRow = (page: Page, id: string) => page.locator('.review__hunk').filter({ hasText: `Change edge ${id}` })
const field = (page: Page, id: string, name: string) => hunkRow(page, id).locator('.review__field-row').filter({ hasText: name })
const choose = (page: Page, id: string, name: string, choice: 'take theirs' | 'keep mine') => field(page, id, name).getByRole('radio', { name: choice }).check()
const note = (page: Page, id: string) => hunkRow(page, id).locator('[data-kind-split]')
const applySelected = (page: Page) => page.locator('.review__actions button', { hasText: /^Apply/ }).filter({ hasText: /selected/ })
/** the connection's kind and the fields of that kind, as the whole Apply leaves them (a chosen Apply may add the canonical `delay: 0`) */
const kindOf = (e: Pick<Edge, 'sourceHandle' | 'targetHandle' | 'data'>) => {
  const { delay: _delay, ...data } = e.data
  return { sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data }
}

test.describe('#857 — a connection whose kind the proposal changes', () => {
  for (const [edgeId, to] of [
    ['x', 'condition'],
    ['a', 'flow'],
  ] as const) {
    test(`${edgeId} -> ${to}: the default selection applies and gives the proposal's connection; Undo restores yours`, async ({ page }) => {
      const m = await review(page, edgeId, to)
      await expect(note(page, edgeId)).toHaveCount(0)
      await expect(applySelected(page)).toBeEnabled()
      await applySelected(page).click()
      await expect(page.locator('.review')).toBeHidden()
      const after = await doc(page, edgeId)
      expect(kindOf(after.edge)).toEqual(kindOf(m.theirs))
      expect(after.edges).toBe(m.before.edges)
      expect(after.past).toBe(m.before.past + 1)
      await page.evaluate(() => (window as unknown as L).__loop.graph.getState().undo())
      expect((await doc(page, edgeId)).edge).toEqual(m.before.edge)
    })
  }

  test('x -> condition: keeping data.kind splits the kind change; the row names it, Apply selected is off, the document is unchanged; taking it again lifts both', async ({ page }) => {
    const m = await review(page, 'x', 'condition')
    await choose(page, 'x', 'data.kind', 'keep mine')
    await expect(note(page, 'x')).toContainText('change this edge’s kind together. Take all of them, or keep all of them.')
    await expect(note(page, 'x')).toContainText('data.kind')
    await expect(applySelected(page)).toBeDisabled()
    expect(await doc(page, 'x')).toEqual(m.before)
    await choose(page, 'x', 'data.kind', 'take theirs')
    await expect(note(page, 'x')).toHaveCount(0)
    await expect(applySelected(page)).toBeEnabled()
  })

  test('a -> flow: keeping the condition (data.expr) on the new flow is a split too, named on the row', async ({ page }) => {
    const m = await review(page, 'a', 'flow')
    await choose(page, 'a', 'data.expr', 'keep mine')
    await expect(note(page, 'a')).toContainText('data.expr')
    await expect(applySelected(page)).toBeDisabled()
    expect(await doc(page, 'a')).toEqual(m.before)
  })

  test('x -> condition: every field kept is no split (nothing named, the document unchanged)', async ({ page }) => {
    const m = await review(page, 'x', 'condition')
    for (const name of ['sourceHandle', 'targetHandle', 'data.kind', 'data.flow', 'data.mode', 'data.expr', 'data.delay', 'data.ports']) await choose(page, 'x', name, 'keep mine')
    await expect(note(page, 'x')).toHaveCount(0)
    await expect(applySelected(page)).toBeEnabled()
    expect(await doc(page, 'x')).toEqual(m.before)
  })

  test('x -> condition: a sound partial choice applies — the kind change whole with data.ports kept', async ({ page }) => {
    const m = await review(page, 'x', 'condition')
    await choose(page, 'x', 'data.ports', 'keep mine')
    await expect(note(page, 'x')).toHaveCount(0)
    await expect(applySelected(page)).toBeEnabled()
    await applySelected(page).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await doc(page, 'x')
    expect(after.edge.data.kind).toBe('state')
    expect(after.edge.data.ports).toBeUndefined()
    expect(after.past).toBe(m.before.past + 1)
  })

  test('a -> flow: data.ports taken alone (an independent field) applies and the connection stays a condition, with the new faces', async ({ page }) => {
    const m = await review(page, 'a', 'flow', true)
    for (const name of ['sourceHandle', 'targetHandle', 'data.kind', 'data.mode', 'data.expr', 'data.delay', 'data.flow']) await choose(page, 'a', name, 'keep mine')
    await expect(field(page, 'a', 'data.ports').getByRole('radio', { name: 'take theirs' })).toBeChecked()
    await expect(note(page, 'a')).toHaveCount(0)
    await applySelected(page).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await doc(page, 'a')
    expect(after.edge.data.kind).toBe('state')
    expect(after.edge.sourceHandle).toBe('state-source')
    expect(after.edge.data.expr).toBe('>=1')
    expect(after.edge.data.ports).toEqual({ source: 'top', target: 'bottom' })
    expect(after.past).toBe(m.before.past + 1)
  })
})
