import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expect, openApp, resetAll, test } from './support/loop'
import { expectDocumentNodes, replaceDocument, replaceWillAsk, type ReplaceBy } from './support/replaceQuestion'
import { pickTemplate } from './support/workbenchMenus'

// #888 (TL3) — `support/replaceQuestion.ts` decides before a desktop action whether the replace question will come,
// from the product's own predicates; only which predicate each action asks on is written in the helper. This spec
// holds that mapping to what the app does: for each starting document and action, the helper's answer, a fixed
// expectation, and what the app was seen to do (watched until the question opens or the action's result is in place,
// so "no question" is never a single look) must agree. A question that opens late (the file read held by the test)
// is waited for by the helper and missed by the one-shot `isVisible` check the specs used before.

type L = {
  graph: { getState: () => { pristineSample: boolean; nodes: { id: string }[]; edges: unknown[]; past: unknown[]; future: unknown[]; addNodeAt: (k: string, p: { x: number; y: number }) => void; newGraph: () => void; undo: () => void } }
}
const dlg = (page: Page) => page.locator('.mcdlg--confirm')
const fileInput = (page: Page) => page.locator('.toolbar__actions input[type=file]')
const COFFEE = readFileSync(new URL('../examples/coffee-roastery.json', import.meta.url), 'utf8')
const PLAIN = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  layoutVersion: 1,
  nodes: [1, 2].map((i) => ({ id: `helper-${i}`, type: 'pool', position: { x: i * 200, y: 0 }, data: { kind: 'pool', label: `Helper ${i}`, initial: 0 } })),
  edges: [],
})
const UNREADABLE = '{ "schema": "loop-studio/graph", "nodes": 3 }'

const graphNow = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as { __loop: L }).__loop.graph.getState()
    return { sample: g.pristineSample, ids: g.nodes.map((n) => n.id).sort(), edges: g.edges.length, past: g.past.length, future: g.future.length }
  })

type Start = 'sample' | 'empty' | 'work'
/** the first-run sample (a fresh page, nothing stored); an empty document whose undone Pool left a redo step (so
 *  New's result is told apart from it); a document holding one Pool */
async function start(page: Page, s: Start): Promise<void> {
  await openApp(page)
  if (s === 'sample') {
    expect((await graphNow(page)).sample).toBe(true)
    return
  }
  await resetAll(page)
  await page.evaluate((s) => {
    const g = () => (window as unknown as { __loop: L }).__loop.graph.getState()
    g().addNodeAt('pool', { x: 0, y: 0 })
    if (s === 'empty') g().undo()
  }, s)
  const now = await graphNow(page)
  expect(now.sample).toBe(false)
  expect(now.ids.length).toBe(s === 'empty' ? 0 : 1)
}

type Action = { by: ReplaceBy; act: (page: Page) => Promise<unknown>; done: (page: Page) => Promise<boolean> }
const ACTIONS: Record<'new' | 'template' | 'file', Action> = {
  new: {
    by: { kind: 'new' },
    act: async (page) => {
      await page.getByRole('button', { name: 'File', exact: true }).click()
      await page.getByRole('menuitem', { name: 'New', exact: true }).click()
    },
    done: async (page) => {
      const g = await graphNow(page)
      return g.ids.length === 0 && g.edges === 0 && g.past === 0 && g.future === 0
    },
  },
  template: {
    by: { kind: 'template' },
    act: (page) => pickTemplate(page, 'coffee-roastery'),
    done: async (page) => JSON.stringify((await graphNow(page)).ids) === JSON.stringify((JSON.parse(COFFEE) as { nodes: { id: string }[] }).nodes.map((n) => n.id).sort()),
  },
  file: {
    by: { kind: 'file', text: PLAIN },
    act: (page) => fileInput(page).setInputFiles({ name: 'plain.json', mimeType: 'application/json', buffer: Buffer.from(PLAIN, 'utf8') }),
    done: async (page) => JSON.stringify((await graphNow(page)).ids) === JSON.stringify(['helper-1', 'helper-2']),
  },
}

/** what the app does, watched without the helper: after the action, wait until the question is open or the
 *  action's result is in place; a question is confirmed and the result then waited for. Returns whether it asked. */
async function observe(page: Page, act: () => Promise<unknown>, done: () => Promise<boolean>): Promise<boolean> {
  await act()
  let seen = 'pending'
  await expect
    .poll(async () => {
      seen = (await dlg(page).count()) > 0 ? 'asked' : (await done()) ? 'replaced' : 'pending'
      return seen
    })
    .not.toBe('pending')
  if (seen === 'asked') {
    await dlg(page).locator('.btn--primary').click()
    await expect.poll(done).toBe(true)
  }
  await expect(dlg(page)).toHaveCount(0)
  return seen === 'asked'
}

// the desktop rules (src/components/Toolbar.tsx, ui/importAction.ts): New always asks; a Template asks when the
// document has content, the untouched sample included; a file asks when the session holds work (not the sample)
const EXPECTED: Record<Start, Record<keyof typeof ACTIONS, boolean>> = {
  sample: { new: true, template: true, file: false },
  empty: { new: true, template: false, file: false },
  work: { new: true, template: true, file: true },
}

for (const s of ['sample', 'empty', 'work'] as const) {
  for (const a of ['new', 'template', 'file'] as const) {
    test(`from ${s === 'sample' ? 'the first-run sample' : s === 'empty' ? 'an empty document' : 'a document with work'}, ${a === 'new' ? 'File ▸ New' : a === 'template' ? 'a Template' : 'a plain file'}: the helper's answer is what the app does (${EXPECTED[s][a] ? 'asks' : 'no question'})`, async ({ page }) => {
      await start(page, s)
      const action = ACTIONS[a]
      const predicted = await replaceWillAsk(page, action.by)
      const asked = await observe(page, () => action.act(page), () => action.done(page))
      expect({ predicted, asked }).toEqual({ predicted: EXPECTED[s][a], asked: EXPECTED[s][a] })
    })
  }
}

test('a proposal file and a file that cannot be read: the helper says no question, and the app asks none (Review opens; the reason is shown)', async ({ page }) => {
  await start(page, 'work')
  const prop = await page.evaluate(async () => {
    const X = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
    X.project.getState().clear()
    const g = X.graph.getState()
    g.newGraph()
    X.graph.getState().addNodeAt('source', { x: 0, y: 0 })
    X.graph.getState().addNodeAt('pool', { x: 240, y: 0 })
    const P = X.project.getState()
    P.commitRevisionExport(P.planRevision({}).plan)
    const p = X.project.getState().planProposal({})
    if (!p.ok) throw new Error('planProposal')
    return p.text as string
  })
  const before = await graphNow(page)
  expect(await replaceWillAsk(page, { kind: 'file', text: prop })).toBe(false)
  const reviewOpen = async () => (await page.locator('.review').count()) > 0
  expect(await observe(page, () => fileInput(page).setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(prop, 'utf8') }), reviewOpen)).toBe(false)
  expect(await graphNow(page)).toEqual(before)
  await page.evaluate(() => (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop.review.getState().close())
  await expect(page.locator('.review')).toHaveCount(0)

  expect(await replaceWillAsk(page, { kind: 'file', text: UNREADABLE })).toBe(false)
  const alerts: string[] = []
  page.on('dialog', (d) => {
    alerts.push(d.type())
    void d.accept().catch(() => {})
  })
  expect(await observe(page, () => fileInput(page).setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(UNREADABLE, 'utf8') }), async () => alerts.length > 0)).toBe(false)
  expect(alerts).toEqual(['alert'])
  expect(await graphNow(page)).toEqual(before)
})

/** hold every file read until the test releases it; `started` says a read has begun */
async function holdFileReads(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __read: { started: boolean; release: () => void } }
    const text = Blob.prototype.text
    let release = () => {}
    const gate = new Promise<void>((r) => (release = r))
    w.__read = { started: false, release }
    Blob.prototype.text = function (this: Blob) {
      w.__read.started = true
      return gate.then(() => text.call(this))
    }
  })
}
const readStarted = (page: Page) => page.evaluate(() => (window as unknown as { __read: { started: boolean } }).__read.started)
const releaseRead = (page: Page) => page.evaluate(() => (window as unknown as { __read: { release: () => void } }).__read.release())

test('a question that opens after the action has returned: the one-shot isVisible check misses it; the helper waits for it', async ({ page }) => {
  await start(page, 'work')
  const work = await graphNow(page)
  const file = { name: 'plain.json', mimeType: 'application/json', buffer: Buffer.from(PLAIN, 'utf8') }

  // the check the specs used before #888: one look, the timeout option ignored
  await holdFileReads(page)
  await fileInput(page).setInputFiles(file)
  await expect.poll(() => readStarted(page)).toBe(true)
  expect(await dlg(page).isVisible({ timeout: 1500 })).toBe(false) // so it would not confirm …
  await releaseRead(page)
  await expect(dlg(page)).toBeVisible() // … and the question opens after it looked
  expect(await graphNow(page)).toEqual(work) // the file has not replaced the document
  await dlg(page).locator('.mcdlg__foot button').first().click() // cancel
  await expect(dlg(page)).toHaveCount(0)
  expect(await graphNow(page)).toEqual(work)

  // the helper: the same late question, waited for and confirmed, then the file's document in place
  await holdFileReads(page)
  const run = replaceDocument(page, { kind: 'file', text: PLAIN }, () => fileInput(page).setInputFiles(file), () => expectDocumentNodes(page, PLAIN))
  await expect.poll(() => readStarted(page)).toBe(true)
  await expect(dlg(page)).toHaveCount(0) // not open yet: the read is held
  await releaseRead(page)
  expect(await run).toBe(true)
  expect((await graphNow(page)).ids).toEqual(['helper-1', 'helper-2'])
})
