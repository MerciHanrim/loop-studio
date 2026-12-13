import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, test } from './support/loop'
import { confirmReplace } from './support/replaceQuestion'
import { pickTemplate, toolButton } from './support/workbenchMenus'

// #877 (review finding ST2; reviewer's decision, 2026-12-13), through the real Frame tool, mouse and
// keyboard:
// - an unnamed frame shows `Group N` where N is its place among the frames: deleting the middle
//   frame renumbers the last one at once, and an undo, a redo and a reload show the same names;
// - a name the person gave a frame stays;
// - an undo / redo keeps the selected frame when it is still there, and lets the selection go when
//   it takes that frame away;
// - opening a file or switching to a Template still lets the selection go.
// Before #877 (measured on main b5e495a2): "Group 1, Group 3" after the delete, then
// "Group 1, Group 2" and no frame selected after an unrelated Ctrl+Z; a reload renumbered as well.

type L = { __loop: Record<string, { getState: () => any }> }
const WORK_KEY = 'loop-studio:graph:v1'
const pool = (id: string, x: number, y: number) => ({ id, type: 'pool', position: { x, y }, data: { kind: 'pool', label: id.toUpperCase(), activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } })
const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [pool('a1', 0, 0), pool('a2', 0, 140), pool('b1', 260, 0), pool('b2', 260, 140), pool('c1', 520, 0), pool('c2', 520, 140)],
  edges: [],
})
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
const chips = (page: Page) => page.locator('.lgr-frame__label')
const border = (page: Page, i: number) => page.locator('.lgr-frame__edge-hit--top').nth(i)
const frames = (page: Page) =>
  page.evaluate(() => {
    const f = (window as unknown as L).__loop.frame.getState()
    return { ids: f.frames.map((x: { id: string }) => x.id) as string[], selected: f.selectedId as string | null }
  })

async function drawAround(page: Page, fromId: string, toId: string, pad = 28) {
  await toolButton(page, 'frame').click()
  await expect(node(page, toId)).toBeInViewport({ ratio: 0.95 })
  const a = (await node(page, fromId).boundingBox())!
  const b = (await node(page, toId).boundingBox())!
  const x1 = Math.min(a.x, b.x) - pad, y1 = Math.min(a.y, b.y) - pad
  const x2 = Math.max(a.x + a.width, b.x + b.width) + pad, y2 = Math.max(a.y + a.height, b.y + b.height) + pad
  await page.mouse.move(x1, y1)
  await page.mouse.down()
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 })
  await page.mouse.move(x2, y2, { steps: 4 })
  await page.mouse.up()
}

/** three unnamed frames, one around each column; returns their ids in drawing order */
async function threeFrames(page: Page): Promise<string[]> {
  await openApp(page)
  await importGraph(page, GRAPH)
  await expect(node(page, 'c2')).toBeVisible()
  await drawAround(page, 'a1', 'a2')
  await drawAround(page, 'b1', 'b2')
  await drawAround(page, 'c1', 'c2')
  await expect(chips(page)).toHaveText(['Group 1', 'Group 2', 'Group 3'])
  return (await frames(page)).ids
}

async function dragNode(page: Page, id: string) {
  const a = (await node(page, id).boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 20, a.y + a.height / 2 + 10, { steps: 5 })
  await page.mouse.up()
}

const flushAutosave = (page: Page) => page.waitForTimeout(800) // the 400 ms autosave debounce

test.describe('#877 — the frame number is the position; undo / redo keeps a surviving selection', () => {
  test('delete the middle frame: the names move up at once and stay the same through Ctrl+Z, Ctrl+Y and a reload; the selected frame stays selected', async ({ page }) => {
    const [f1, f2, f3] = await threeFrames(page)
    await border(page, 1).click({ position: { x: 10, y: 6 } })
    expect((await frames(page)).selected).toBe(f2)
    await page.locator('.lgr-frame__del').click()
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2'])
    expect((await frames(page)).ids).toEqual([f1, f3])

    await dragNode(page, 'a1')
    await border(page, 1).click({ position: { x: 10, y: 6 } })
    expect((await frames(page)).selected).toBe(f3)

    await page.keyboard.press('Control+z') // takes back the drag
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2'])
    expect(await frames(page)).toEqual({ ids: [f1, f3], selected: f3 })
    await page.keyboard.press('Control+y')
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2'])
    expect(await frames(page)).toEqual({ ids: [f1, f3], selected: f3 })

    // the drag, then the delete: the middle frame is back in its place
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2', 'Group 3'])
    expect(await frames(page)).toEqual({ ids: [f1, f2, f3], selected: f3 })
    await page.keyboard.press('Control+y')
    await page.keyboard.press('Control+y')
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2'])
    expect(await frames(page)).toEqual({ ids: [f1, f3], selected: f3 })

    await flushAutosave(page)
    await page.reload()
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2'])
    expect((await frames(page)).ids).toEqual([f1, f3])
  })

  test('a name the person gave a frame stays through the delete, Ctrl+Z, Ctrl+Y and a reload', async ({ page }) => {
    const [f1, f2, f3] = await threeFrames(page)
    await chips(page).nth(2).click()
    await page.locator('.lgr-frame-props__name').fill('Shop')
    await page.keyboard.press('Enter')
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2', 'Shop'])
    await page.keyboard.press('Escape')
    await expect(page.locator('.lgr-frame-props')).toHaveCount(0)

    await border(page, 1).click({ position: { x: 10, y: 6 } })
    await page.locator('.lgr-frame__del').click()
    await expect(chips(page)).toHaveText(['Group 1', 'Shop'])
    await page.keyboard.press('Control+z')
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2', 'Shop'])
    expect((await frames(page)).ids).toEqual([f1, f2, f3])
    await page.keyboard.press('Control+y')
    await expect(chips(page)).toHaveText(['Group 1', 'Shop'])

    await flushAutosave(page)
    await page.reload()
    await expect(chips(page)).toHaveText(['Group 1', 'Shop'])
  })

  test('Ctrl+Z that takes the selected frame away lets the selection go; Ctrl+Y does not bring it back', async ({ page }) => {
    const [f1, f2, f3] = await threeFrames(page)
    await border(page, 2).click({ position: { x: 10, y: 6 } })
    expect((await frames(page)).selected).toBe(f3)
    await page.keyboard.press('Control+z') // takes back the drawing of f3 (a select is not an entry)
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2'])
    expect(await frames(page)).toEqual({ ids: [f1, f2], selected: null })
    await page.keyboard.press('Control+y')
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2', 'Group 3'])
    expect(await frames(page)).toEqual({ ids: [f1, f2, f3], selected: null })
  })

  test('opening a file lets the selection go, even when the file holds a frame with the same id', async ({ page }) => {
    const [f1, f2, f3] = await threeFrames(page)
    await border(page, 0).click({ position: { x: 10, y: 6 } })
    expect((await frames(page)).selected).toBe(f1)
    await flushAutosave(page)
    const text = (await page.evaluate((k) => localStorage.getItem(k), WORK_KEY))!
    expect(text).toContain(f1)
    await page.setInputFiles('.toolbar__actions input[type=file]', { name: 'same.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
    await confirmReplace(page)
    await expect(chips(page)).toHaveText(['Group 1', 'Group 2', 'Group 3'])
    expect(await frames(page)).toEqual({ ids: [f1, f2, f3], selected: null })
  })

  test('switching to a Template lets the selection go', async ({ page }) => {
    const [, f2] = await threeFrames(page)
    await border(page, 1).click({ position: { x: 10, y: 6 } })
    expect((await frames(page)).selected).toBe(f2)
    await pickTemplate(page, 'desalination')
    await confirmReplace(page)
    await expect.poll(async () => (await frames(page)).ids.includes(f2)).toBe(false)
    expect((await frames(page)).selected).toBe(null)
  })
})
