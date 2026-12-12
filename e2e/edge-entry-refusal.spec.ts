import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { confirmReplace } from './support/replaceQuestion'

// #876 — a Graph JSON whose `edges` holds an entry that is not a connection: `null`, a number, an object with no
// id, or one missing an end. Before: `null` was refused with a script error's own English text ("Cannot read
// properties of null"); the others opened with no word, replaced the diagram, and stayed in the stored record, so
// every start after that opened them again.
// Rule (Lumi, 2026-12-13): every entry must be a plain object whose `id`, `source` and `target` are non-empty
// strings, or the file is refused whole with one sentence. The open document, its Undo history and the stored
// record stay as they were. A stored record that already holds such an entry goes to the recovery screen and is
// held. A connection with its id and both ends, and the optional fields left out, opens as before.

const WORK_KEY = 'loop-studio:graph:v1'
const SAYS = 'A connection in this file has no id or is missing one of its ends.'
const FEED = { id: 'feed', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }
/** a Graph JSON: a Source feeds a Pool, and a Drain; `extra` is put after the good connection */
const doc = (extra: unknown[]) =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
      { id: 'tank', type: 'pool', position: { x: 220, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 1 } },
      { id: 'drain', type: 'drain', position: { x: 440, y: 0 }, data: { kind: 'drain', label: 'Out' } },
    ],
    edges: [FEED, ...extra],
  })

const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const drawnIds = (page: Page) => page.locator('.react-flow__node').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')).sort())
const history = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as { __loop: { graph: { getState: () => { past: unknown[]; future: unknown[] } } } }).__loop.graph.getState()
    return { past: g.past.length, future: g.future.length }
  })
const chooseFile = (page: Page, text: string) => page.setInputFiles('.toolbar__actions input[type=file]', { name: 'file.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
/** the person's own work: two nodes added from the palette, and the record the app's own autosave wrote for them */
async function ownWork(page: Page): Promise<{ ids: (string | null)[]; stored: string }> {
  await openApp(page)
  const before = await record(page)
  for (let i = 0; i < 2; i++) await page.locator('.toolbar__palette .palette-item').first().click()
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  await expect.poll(async () => ((await record(page)) ?? '') !== (before ?? '') && JSON.parse((await record(page))!).nodes.length === 5).toBe(true)
  return { ids: await drawnIds(page), stored: (await record(page))! }
}
/** put `text` into the work record once, before the first load of this page */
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

test.describe('#876 — a file with an entry that is not a connection is refused', () => {
  const REFUSED: [string, unknown][] = [
    ['null', null],
    ['a number', 1],
    ['an id only', { id: 'e2' }],
    ['no id (ends only)', { source: 'tank', target: 'drain' }],
  ]
  for (const [name, entry] of REFUSED) {
    test(`${name}, opened over the person's work: one sentence; the diagram, its Undo history and the record as they were`, async ({ page }) => {
      const mine = await ownWork(page)
      const undoBefore = await history(page)
      expect(undoBefore.past).toBeGreaterThan(0)
      const dialogs: string[] = []
      page.on('dialog', (d) => {
        dialogs.push(d.message())
        void d.accept()
      })
      await chooseFile(page, doc([entry]))
      await expect.poll(() => dialogs.length).toBe(1)
      expect(dialogs[0]).toBe(SAYS)
      // #424 — a deliberate time wait: what is checked is that NOTHING is written and nothing leaves the screen
      // while time passes; the autosave debounce is 400 ms. There is no state to wait for.
      await page.waitForTimeout(1500)
      expect(await record(page)).toBe(mine.stored)
      expect(await drawnIds(page)).toEqual(mine.ids)
      expect(await history(page)).toEqual(undoBefore)
      // the history is the person's own: one Undo takes back the last node they added
      await page.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(page.locator('.react-flow__node')).toHaveCount(4)
      expect(dialogs).toHaveLength(1)
    })
  }

  for (const [name, entry] of [REFUSED[0]!, REFUSED[1]!]) {
    test(`a stored record holding ${name}: the recovery screen, no app, the record untouched`, async ({ page }) => {
      const text = doc([entry])
      await seedRecord(page, text)
      await page.goto('/')
      await expect(page.locator('[data-recovery="unreadable"]')).toBeVisible()
      await expect(page.locator('.react-flow')).toHaveCount(0) // the app did not start
      // #424 — a deliberate time wait, as above: nothing may write while time passes
      await page.waitForTimeout(1500)
      expect(await record(page)).toBe(text)
      await page.reload()
      await expect(page.locator('[data-recovery="unreadable"]')).toBeVisible()
      expect(await record(page)).toBe(text)
    })
  }

  test('a connection with its id and both ends, the optional fields left out, opens and is stored filled in', async ({ page }) => {
    await ownWork(page)
    const dialogs: string[] = []
    page.on('dialog', (d) => {
      dialogs.push(d.message())
      void d.accept()
    })
    await chooseFile(page, doc([{ id: 'out', source: 'tank', target: 'drain' }]))
    await confirmReplace(page)
    await expect.poll(() => drawnIds(page)).toEqual(['drain', 'src', 'tank'])
    await expect
      .poll(async () => (JSON.parse((await record(page)) ?? '{"edges":[]}') as { edges: { id: string; source: string; target: string; type?: string }[] }).edges.find((e) => e.id === 'out'))
      .toMatchObject({ id: 'out', source: 'tank', target: 'drain', type: 'loop' })
    expect(dialogs).toEqual([])
  })
})
