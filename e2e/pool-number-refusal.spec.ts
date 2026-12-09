import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { confirmReplace } from './support/replaceQuestion'

// #829 — a Graph JSON whose Pool has a starting amount that is not a finite number (a number written as text,
// `null`, `1e999`), or a capacity that is neither `null` nor a finite number. Before: the file opened with no
// message, the canvas failed on the Pool and the whole app left the page, the document replaced the stored one
// about one frame after the file was chosen, and every start after that ended in the same empty page.
// Rule (Lumi, 2026-12-09): the reader refuses the file, naming the Pool and the field. The open document and
// the stored record stay as they were. A record that already holds such a value goes to the recovery screen.
// The fixture's own guard (no console / page error in a test) holds in every test here: before the fix the
// page error of the failed draw was the first thing each refusal test met.

const WORK_KEY = 'loop-studio:graph:v1'
const pool = (data: Record<string, unknown>) => ({ id: 'tank', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Tank', ...data } })
/** a Graph JSON with one Source and the Pool; `raw` puts a literal JSON cannot hold as a value in place of a marker */
const doc = (data: Record<string, unknown>, raw?: string) => {
  const text = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [{ id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } }, pool(data)],
    edges: [{ id: 'e1', source: 'src', target: 'tank', type: 'loop', data: { kind: 'resource', flow: '1' } }],
  })
  return raw ? text.replace('"__RAW__"', raw) : text
}
const REFUSED: { name: string; text: string; says: string }[] = [
  { name: 'a starting amount written as text', text: doc({ initial: '3' }), says: 'starting amount' },
  { name: 'a starting amount of null', text: doc({ initial: null }), says: 'starting amount' },
  { name: 'a starting amount of 1e999', text: doc({ initial: '__RAW__' }, '1e999'), says: 'starting amount' },
  { name: 'a capacity written as text', text: doc({ initial: 1, capacity: '5' }), says: 'capacity' },
  { name: 'a capacity of 1e999', text: doc({ initial: 1, capacity: '__RAW__' }, '1e999'), says: 'capacity' },
]

const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const drawnIds = (page: Page) => page.locator('.react-flow__node').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')).sort())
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

test.describe('#829 — a file whose Pool number is not a finite number is refused', () => {
  for (const v of REFUSED) {
    test(`${v.name}: a message naming the Pool, the open diagram and the stored record as they were`, async ({ page }) => {
      const mine = await ownWork(page)
      const dialogs: string[] = []
      page.on('dialog', (d) => {
        dialogs.push(d.message())
        void d.accept()
      })
      await chooseFile(page, v.text)
      await expect.poll(() => dialogs.length).toBe(1)
      expect(dialogs[0]).toContain('Tank')
      expect(dialogs[0]).toContain(v.says)
      expect(dialogs[0]).toContain('not a finite number')
      // #424 — a deliberate time wait: what is checked is that NOTHING is written and nothing leaves the screen
      // while time passes; before the fix the record was replaced about one frame after the choice, and the
      // autosave debounce is 400 ms. There is no state to wait for.
      await page.waitForTimeout(1500)
      expect(await record(page)).toBe(mine.stored)
      expect(await drawnIds(page)).toEqual(mine.ids)
      await expect(page.locator('.toolbar__palette')).toBeVisible()
      // and the next start is the person's own work
      await page.reload()
      await expect(page.locator('.react-flow__node')).toHaveCount(5)
      expect(await drawnIds(page)).toEqual(mine.ids)
      expect(await record(page)).toBe(mine.stored)
      expect(dialogs).toHaveLength(1)
    })
  }

  for (const v of [REFUSED[0]!, REFUSED[2]!, REFUSED[3]!]) {
    test(`a stored record with ${v.name}: the recovery screen, no app, the record untouched`, async ({ page }) => {
      await seedRecord(page, v.text)
      await page.goto('/')
      await expect(page.locator('[data-recovery="unreadable"]')).toBeVisible()
      await expect(page.locator('.react-flow')).toHaveCount(0) // the app did not start
      // #424 — a deliberate time wait, as above: nothing may write while time passes
      await page.waitForTimeout(1500)
      expect(await record(page)).toBe(v.text)
      // the same after another start
      await page.reload()
      await expect(page.locator('[data-recovery="unreadable"]')).toBeVisible()
      expect(await record(page)).toBe(v.text)
    })
  }
})

test.describe('#829 — the files that read before still open', () => {
  const opens = async (page: Page, text: string, ids: string[]) => {
    await ownWork(page)
    const dialogs: string[] = []
    page.on('dialog', (d) => {
      dialogs.push(d.message())
      void d.accept()
    })
    await chooseFile(page, text)
    await confirmReplace(page) // #834 — a file that opens is asked about over the person's work (a refused one is not)
    await expect.poll(() => drawnIds(page)).toEqual([...ids].sort())
    await expect.poll(async () => (JSON.parse((await record(page))!) as { nodes: { id: string }[] }).nodes.map((n) => n.id).sort()).toEqual([...ids].sort())
    await page.reload()
    await expect.poll(() => drawnIds(page)).toEqual([...ids].sort())
    expect(dialogs).toEqual([])
  }
  test('good numbers: a starting amount, a capacity, and no limit', async ({ page }) => {
    await opens(page, doc({ initial: 7, capacity: 50 }), ['src', 'tank'])
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('7')
  })
  test('a file that leaves both fields out: it opens with 0 and no limit', async ({ page }) => {
    await opens(page, doc({}), ['src', 'tank'])
    const stored = (JSON.parse((await record(page))!) as { nodes: { id: string; data: { initial: unknown; capacity: unknown } }[] }).nodes.find((n) => n.id === 'tank')!.data
    expect(stored).toMatchObject({ initial: 0, capacity: null })
  })
  test('a file written before this check (the pre-step-4 Equilibrium template)', async ({ page }) => {
    const text = readFileSync(new URL('../test/fixtures/templates-before-step4/equilibrium.json', import.meta.url), 'utf8')
    const ids = (JSON.parse(text) as { nodes: { id: string }[] }).nodes.map((n) => n.id)
    await opens(page, text, ids)
  })
})
