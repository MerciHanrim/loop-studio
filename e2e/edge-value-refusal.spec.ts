import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { confirmReplace } from './support/replaceQuestion'

// #839 and #849 — a Graph JSON whose connection carries a value the reader cannot keep.
// #839: a state connection's `delay` that is there, is not `null`, and is not a finite number (`"2"`, `1e999`).
// Before: the text was dropped with no word, and `1e999` was stored as `null` and gone at the next start.
// #849: a resource connection's `flow` that is there, is not `null`, and is not text (`2`, `1e999`). Before: the
// canvas failed on the connection and the whole app left the page, the stored record kept the number, and
// every start after that ended in the same empty page.
// Rule (Lumi, 2026-12-11): the reader refuses the file, naming the connection and the field. The open document
// and the stored record stay as they were. A record that already holds such a value goes to the recovery
// screen and is held. A missing or `null` delay is no delay; a missing, `null` or `''` flow reads as `"1"`.
// The fixture's own guard (no console / page error in a test) holds in every test here: before the fix the
// page error of the failed draw was the first thing each #849 test met.

const WORK_KEY = 'loop-studio:graph:v1'
/** a Graph JSON: a Source feeds a Pool (`feed`, the resource connection), and the Pool pulses a Drain (`pulse`,
 *  a trigger). `raw` puts a literal JSON cannot hold as a value (`1e999`) in place of a marker. */
const doc = (o: { delay?: unknown; flow?: unknown; raw?: string }) => {
  const feed: Record<string, unknown> = { kind: 'resource' }
  if ('flow' in o) feed.flow = o.flow
  else feed.flow = '1'
  const pulse: Record<string, unknown> = { kind: 'state', mode: 'trigger', expr: '>0' }
  if ('delay' in o) pulse.delay = o.delay
  const text = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
      { id: 'tank', type: 'pool', position: { x: 220, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 1 } },
      { id: 'drain', type: 'drain', position: { x: 440, y: 0 }, data: { kind: 'drain', label: 'Out' } },
    ],
    edges: [
      { id: 'feed', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: feed },
      { id: 'pulse', source: 'tank', target: 'drain', type: 'loop', sourceHandle: 'state-source', targetHandle: 'state-target', data: pulse },
    ],
  })
  return o.raw ? text.replace('"__RAW__"', o.raw) : text
}

const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const drawnIds = (page: Page) => page.locator('.react-flow__node').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')).sort())
const chooseFile = (page: Page, text: string) => page.setInputFiles('.toolbar__actions input[type=file]', { name: 'file.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
const storedEdge = async (page: Page, id: string) => (JSON.parse((await record(page))!) as { edges: { id: string; data: Record<string, unknown> }[] }).edges.find((e) => e.id === id)!.data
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

/** a refused file over the person's work: one message, then the screen and the record as they were, and after a reload */
async function refusedOverOwnWork(page: Page, text: string, says: string[]): Promise<void> {
  const mine = await ownWork(page)
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.accept()
  })
  await chooseFile(page, text)
  await expect.poll(() => dialogs.length).toBe(1)
  for (const s of says) expect(dialogs[0]).toContain(s)
  // #424 — a deliberate time wait: what is checked is that NOTHING is written and nothing leaves the screen
  // while time passes; the autosave debounce is 400 ms. There is no state to wait for.
  await page.waitForTimeout(1500)
  expect(await record(page)).toBe(mine.stored)
  expect(await drawnIds(page)).toEqual(mine.ids)
  await expect(page.locator('.toolbar__palette')).toBeVisible()
  await page.reload()
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  expect(await drawnIds(page)).toEqual(mine.ids)
  expect(await record(page)).toBe(mine.stored)
  expect(dialogs).toHaveLength(1)
}
/** a stored record that holds such a value: the recovery screen, no app, the record untouched, twice */
async function recoveryHoldsRecord(page: Page, text: string): Promise<void> {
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
}
/** a file that reads: asked about over the person's work, opened, stored, and the same after a reload */
async function opens(page: Page, text: string): Promise<void> {
  await ownWork(page)
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.accept()
  })
  await chooseFile(page, text)
  await confirmReplace(page)
  await expect.poll(() => drawnIds(page)).toEqual(['drain', 'src', 'tank'])
  await expect.poll(async () => (JSON.parse((await record(page))!) as { nodes: unknown[] }).nodes.length).toBe(3)
  await page.reload()
  await expect.poll(() => drawnIds(page)).toEqual(['drain', 'src', 'tank'])
  expect(dialogs).toEqual([])
}

test.describe('#839 — a connection whose delay is not a finite number is refused', () => {
  const REFUSED = [
    { name: 'a delay written as text', text: doc({ delay: '2' }) },
    { name: 'a delay of 1e999', text: doc({ delay: '__RAW__', raw: '1e999' }) },
  ]
  for (const v of REFUSED) {
    test(`${v.name}, opened over the person's work: a message naming the connection, the diagram and the record as they were`, async ({ page }) => {
      await refusedOverOwnWork(page, v.text, ['pulse', 'delay', 'not a finite number'])
    })
  }
  test('a stored record with a delay written as text: the recovery screen, no app, the record untouched', async ({ page }) => {
    await recoveryHoldsRecord(page, doc({ delay: '2' }))
  })
  test('a delay of null opens as no delay', async ({ page }) => {
    await opens(page, doc({ delay: null }))
    expect('delay' in (await storedEdge(page, 'pulse'))).toBe(false)
  })
  test('a delay of 2 opens and is stored as 2', async ({ page }) => {
    await opens(page, doc({ delay: 2 }))
    expect((await storedEdge(page, 'pulse')).delay).toBe(2)
  })
})

test.describe('#849 — a connection whose flow is not text is refused', () => {
  const REFUSED = [
    { name: 'a flow written as a number', text: doc({ flow: 2 }) },
    { name: 'a flow of 1e999', text: doc({ flow: '__RAW__', raw: '1e999' }) },
  ]
  for (const v of REFUSED) {
    test(`${v.name}, opened over the person's work: a message naming the connection, the diagram and the record as they were`, async ({ page }) => {
      await refusedOverOwnWork(page, v.text, ['feed', 'flow'])
    })
  }
  test('a stored record with a flow written as a number: the recovery screen, no app, the record untouched', async ({ page }) => {
    await recoveryHoldsRecord(page, doc({ flow: 2 }))
  })
  test('a flow of null opens as "1"', async ({ page }) => {
    await opens(page, doc({ flow: null }))
    expect((await storedEdge(page, 'feed')).flow).toBe('1')
  })
  test('a flow written as text opens as written', async ({ page }) => {
    await opens(page, doc({ flow: '2' }))
    expect((await storedEdge(page, 'feed')).flow).toBe('2')
  })
})
