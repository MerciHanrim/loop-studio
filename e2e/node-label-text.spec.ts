import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { replaceDocument } from './support/replaceQuestion'

// #950 — a node whose `label` is there and is not text (an object, a number, an array, a boolean, `null`).
// Before: the reader took it as it was. An object label took the page off with a render error; a number or `null`
// was kept, shown and saved as it was. A stored record holding an object label showed the error screen at every
// start instead of the recovery screen.
// Rule (Lumi, 2026-12-15, D1–D4): the reader refuses the file, naming the node by its id, through the import error
// the other refusals use. The open document, its Undo history and the stored record stay as they were. A stored
// record that holds such a label goes to the recovery screen, where Download gives back the record byte for byte.
// The store drops such a label from `updateNodeData` and applies the rest; alone, it records and saves nothing.
// A missing or '' label reads as before. A connection's label and the other text fields are out of scope.

const WORK_KEY = 'loop-studio:graph:v1'
type Bridge = { __loop: { graph: { getState: () => any }; autosave: { flush: () => void } } }

/** a Graph JSON with a Source and a Pool `tank` whose label is `label` (left out when `omit`) */
const doc = (label: unknown, omit = false) => {
  const tank: Record<string, unknown> = { kind: 'pool', initial: 1 }
  if (!omit) tank.label = label
  return JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
      { id: 'tank', type: 'pool', position: { x: 220, y: 0 }, data: tank },
    ],
    edges: [{ id: 'feed', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }],
  })
}

const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const drawnIds = (page: Page) => page.locator('.react-flow__node').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')).sort())
const history = (page: Page) => page.evaluate(() => { const g = (window as unknown as Bridge).__loop.graph.getState(); return { past: g.past.length as number, future: g.future.length as number } })
const chooseFile = (page: Page, text: string) => page.setInputFiles('.toolbar__actions input[type=file]', { name: 'file.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
const storedTank = async (page: Page) => (JSON.parse((await record(page))!) as { nodes: { id: string; data: Record<string, unknown> }[] }).nodes.find((n) => n.id === 'tank')!.data
/** open a file that reads: the replace question is answered only when the app asks (its own predicate) */
const openFile = (page: Page, text: string, label: unknown) =>
  replaceDocument(page, { kind: 'file', text }, () => chooseFile(page, text), () => expect.poll(async () => (await record(page)) !== null && (await storedTank(page)).label).toBe(label))

/** the person's own work: three nodes added from the palette, one undone (a Redo is left), and the record the
 *  app's own autosave wrote for them */
async function ownWork(page: Page) {
  await openApp(page)
  const before = await record(page)
  for (let i = 0; i < 3; i++) await page.locator('.toolbar__palette .palette-item').first().click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  await expect.poll(async () => ((await record(page)) ?? '') !== (before ?? '') && JSON.parse((await record(page))!).nodes.length === 5).toBe(true)
  return { ids: await drawnIds(page), stored: (await record(page))!, history: await history(page) }
}
async function seedRecord(page: Page, text: string): Promise<void> {
  await page.addInitScript(
    ([k, v]) => {
      try {
        if (sessionStorage.getItem('__record_seeded')) return
        sessionStorage.setItem('__record_seeded', '1')
        localStorage.setItem(k, v)
      } catch {
        /* ignore */
      }
    },
    [WORK_KEY, text] as const,
  )
}

test.describe('#950 — a node label that is not text is refused', () => {
  const REFUSED: [string, unknown][] = [
    ['an object', {}],
    ['a number', 42],
    ['an array', ['a']],
    ['true', true],
    ['null', null],
  ]
  for (const [name, value] of REFUSED) {
    test(`${name}, opened over the person's work: one message naming the node; the diagram, its Undo history and the record as they were`, async ({ page }) => {
      const mine = await ownWork(page)
      const dialogs: string[] = []
      page.on('dialog', (d) => {
        dialogs.push(d.message())
        void d.accept()
      })
      await chooseFile(page, doc(value))
      await expect.poll(() => dialogs.length).toBe(1)
      expect(dialogs[0]).toContain('tank')
      expect(dialogs[0]).toContain('label')
      // #424 — a deliberate time wait: what is checked is that NOTHING is written while time passes (the
      // autosave debounce is 400 ms); there is no state to wait for
      await page.waitForTimeout(1500)
      expect(await record(page)).toBe(mine.stored)
      expect(await drawnIds(page)).toEqual(mine.ids)
      expect(await history(page)).toEqual(mine.history)
      await expect(page.locator('[data-crash]')).toHaveCount(0)
      // the Redo left before the file is still there and works
      await page.getByRole('button', { name: 'Redo', exact: true }).click()
      await expect(page.locator('.react-flow__node')).toHaveCount(6)
    })
  }

  test('a stored record with an object label: the recovery screen, no app, the record untouched, and Download gives it back byte for byte', async ({ page }) => {
    const text = doc({})
    await seedRecord(page, text)
    await page.goto('/')
    const screen = page.locator('[data-recovery="unreadable"]')
    await expect(screen).toBeVisible()
    await expect(page.locator('.react-flow')).toHaveCount(0)
    await expect(page.locator('[data-crash]')).toHaveCount(0)
    // #424 — a deliberate time wait, as above
    await page.waitForTimeout(1500)
    expect(await record(page)).toBe(text)
    const [dl] = await Promise.all([page.waitForEvent('download'), screen.getByRole('button', { name: /download/i }).click()])
    expect(readFileSync((await dl.path())!)).toEqual(Buffer.from(text, 'utf8'))
    await page.reload()
    await expect(screen).toBeVisible()
    expect(await record(page)).toBe(text)
  })

  test('a stored record with a null label goes to the same recovery screen', async ({ page }) => {
    const text = doc(null)
    await seedRecord(page, text)
    await page.goto('/')
    await expect(page.locator('[data-recovery="unreadable"]')).toBeVisible()
    expect(await record(page)).toBe(text)
  })

  test('the controls: an empty label opens as empty, a missing one as the kind\'s name', async ({ page }) => {
    await openApp(page)
    const dialogs: string[] = []
    page.on('dialog', (d) => {
      dialogs.push(d.message())
      void d.accept()
    })
    await openFile(page, doc(''), '')
    await expect.poll(() => drawnIds(page)).toEqual(['src', 'tank'])
    await openFile(page, doc(undefined, true), 'Pool')
    expect(dialogs).toEqual([])
  })
})

test.describe('#950 — the store drops a label that is not text', () => {
  test('alone: the label stays, no Undo entry, the record is not written; beside a valid change: that change applies and is saved', async ({ page }) => {
    await openApp(page)
    await openFile(page, doc('Tank'), 'Tank')
    // past the history's tag window, so the next change would be an entry of its own
    await page.waitForTimeout(800)
    const before = { stored: (await record(page))!, history: await history(page) }
    await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().updateNodeData('tank', { label: {} }))
    // #424 — a deliberate time wait: nothing may be written while time passes
    await page.waitForTimeout(1500)
    await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.flush())
    expect(await record(page)).toBe(before.stored)
    expect(await history(page)).toEqual(before.history)
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('Tank')
    await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().updateNodeData('tank', { label: 42, initial: 7 }))
    await expect.poll(async () => (await storedTank(page)).initial).toBe(7)
    expect((await storedTank(page)).label).toBe('Tank')
    expect((await history(page)).past).toBe(before.history.past + 1)
    await expect(page.locator('[data-crash]')).toHaveCount(0)
  })
})
