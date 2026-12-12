import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { openViewMenu, toolButton } from './support/workbenchMenus'

// #866 (Lumi, 2026-12-12, D1–D4) — Delete and Backspace are canvas keys under the #422 rule (`isCanvasFocus`, as
// `f` / `[` / `]`): they delete the selection only while the canvas has the keyboard — focus on a node, a frame, or
// the canvas after a click on the empty pane. With the focus on a toolbar or menu button, the status bar, a row of
// the left panel's list, the Add button that just made a node, or no control at all, they deleted the selection
// (measured on main a8546658); now they leave the document AND the undo history as they were.
// React Flow's own delete key is off (`deleteKeyCode={null}`), so the cases off the canvas also show it has no path.

const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'a', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Alpha', activation: 'automatic', mode: 'pushAny' } },
    { id: 'b', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'Beta', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    { id: 'c', type: 'pool', position: { x: 320, y: 220 }, data: { kind: 'pool', label: 'Gamma', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  ],
  edges: [{ id: 'e1', type: 'loop', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }],
})
const FRAME = { x: -40, y: 200, w: 240, h: 160 }

type Rect = { x: number; y: number; w: number; h: number }
type Bridge = {
  __loop: {
    graph: { getState(): { nodes: { id: string; selected?: boolean }[]; edges: { id: string }[]; past: unknown[]; future: unknown[]; setSelection(n: string | null, e: string | null): void } }
    frame: { getState(): { frames: { id: string }[]; addFrame(r: Rect): string; selectFrame(id: string | null): void } }
  }
}

/** the document, the selection, the frames and both history stacks, as one comparable string */
const snapshot = (page: Page) =>
  page.evaluate(() => {
    const l = (window as unknown as Bridge).__loop
    const g = l.graph.getState()
    return [
      `nodes=${g.nodes.map((n) => n.id + (n.selected ? '*' : '')).join(',')}`,
      `edges=${g.edges.map((e) => e.id).join(',')}`,
      `frames=${l.frame.getState().frames.length}`,
      `past=${g.past.length}`,
      `future=${g.future.length}`,
    ].join(' ')
  })
const focusInCanvas = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('.canvas'))
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)

async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, GRAPH)
  await expect(node(page, 'a')).toBeVisible()
}

/** both keys, one after the other: nothing in the document or the history may change */
async function keysChangeNothing(page: Page, what: string) {
  expect(await focusInCanvas(page), `${what}: the focus is off the canvas`).toBe(false)
  const before = await snapshot(page)
  for (const key of ['Backspace', 'Delete']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(250)
    expect(await snapshot(page), `${what}: ${key}`).toBe(before)
  }
}

test.describe('#866 Delete and Backspace act only while the canvas has the keyboard', () => {
  test.describe('off the canvas: the document and the undo history stay as they were', () => {
    test('the tool row Select button', async ({ page }) => {
      await load(page)
      await node(page, 'a').click()
      await toolButton(page, 'select').click()
      await keysChangeNothing(page, 'Select button')
    })

    test('the View trigger, after opening and closing View', async ({ page }) => {
      await load(page)
      await node(page, 'a').click()
      await openViewMenu(page)
      const trig = page.locator('.wb-viewmenu button[aria-expanded]').first()
      await trig.click()
      await expect(trig).toHaveAttribute('aria-expanded', 'false')
      await expect(trig).toBeFocused()
      await keysChangeNothing(page, 'View trigger')
    })

    test('the status bar: its Zoom in button, and its empty middle (no control: body)', async ({ page }) => {
      await load(page)
      await node(page, 'a').click()
      await page.locator('.wb-status').getByRole('button', { name: 'Zoom in', exact: true }).click()
      await keysChangeNothing(page, 'Zoom in')
      const bar = (await page.locator('.wb-status').boundingBox())!
      await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2)
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
      await keysChangeNothing(page, 'body')
    })

    test('a row of the left panel list (D2)', async ({ page }) => {
      await load(page)
      const row = page.locator('.wb-left').getByText('Alpha', { exact: true }).first()
      await row.click()
      await expect.poll(() => snapshot(page)).toContain('nodes=a*,')
      await keysChangeNothing(page, 'left panel row')
    })

    test('the Add button that just made a node (D3)', async ({ page }) => {
      await load(page)
      const before = await snapshot(page)
      await page.locator('.toolbar__palette .palette-item').first().click()
      await expect.poll(() => snapshot(page)).not.toBe(before)
      expect(await snapshot(page)).toMatch(/nodes=a,b,c,[^ ]+\* .* past=1 /)
      await keysChangeNothing(page, 'Add button')
    })

    test('a selected frame with the focus on the tool row', async ({ page }) => {
      await load(page)
      const fid = await page.evaluate((r) => (window as unknown as Bridge).__loop.frame.getState().addFrame(r), FRAME)
      await page.evaluate((id) => {
        const l = (window as unknown as Bridge).__loop
        l.graph.getState().setSelection(null, null)
        l.frame.getState().selectFrame(id)
      }, fid)
      await toolButton(page, 'select').click()
      await keysChangeNothing(page, 'frame, Select button')
    })
  })

  test.describe('on the canvas: the keys delete as before (controls)', () => {
    test('a selected node: deleted with its connection, one undo entry, and Ctrl+Z restores it', async ({ page }) => {
      await load(page)
      await node(page, 'a').click()
      expect(await focusInCanvas(page)).toBe(true)
      await page.keyboard.press('Backspace')
      await expect.poll(() => snapshot(page)).toBe('nodes=b,c edges= frames=0 past=1 future=0')
      await page.keyboard.press('Control+z')
      await expect.poll(() => snapshot(page)).toMatch(/^nodes=a\*?,b,c edges=e1 frames=0 past=0 future=1$/)
    })

    test('a Region box drawn on the empty pane, then Delete', async ({ page }) => {
      await load(page)
      const a = (await node(page, 'a').boundingBox())!
      await toolButton(page, 'region').click()
      await page.mouse.move(a.x - 24, a.y - 24)
      await page.mouse.down()
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2, { steps: 4 })
      await page.mouse.move(a.x + a.width + 24, a.y + a.height + 24, { steps: 4 })
      await page.mouse.up()
      await expect.poll(() => snapshot(page)).toContain('nodes=a*,b,c ')
      // the press on the pane gave the canvas the focus; after the box React Flow focuses its selection rectangle
      expect(await focusInCanvas(page)).toBe(true)
      await page.keyboard.press('Delete')
      await expect.poll(() => snapshot(page)).toBe('nodes=b,c edges= frames=0 past=1 future=0')
    })

    test('the canvas itself after a click on the empty pane: Backspace removes the selected frame', async ({ page }) => {
      await load(page)
      const fid = await page.evaluate((r) => (window as unknown as Bridge).__loop.frame.getState().addFrame(r), FRAME)
      const pane = (await page.locator('.react-flow__pane').boundingBox())!
      await page.mouse.click(pane.x + pane.width - 30, pane.y + 30)
      expect(await page.evaluate(() => document.activeElement?.classList.contains('canvas'))).toBe(true)
      await page.evaluate((id) => (window as unknown as Bridge).__loop.frame.getState().selectFrame(id), fid)
      const before = await snapshot(page)
      expect(before).toMatch(/^nodes=a,b,c .* frames=1 /)
      await page.keyboard.press('Backspace')
      await expect.poll(() => snapshot(page)).toBe(before.replace('frames=1', 'frames=0').replace(/past=(\d+)/, (_, n) => `past=${Number(n) + 1}`))
    })

    // Lumi's review of 435a7242: the guard made a Shift+click from the toolbar a dead end (Shift is React Flow's box
    // key; its press is prevented, so the focus stayed on the toolbar). A Shift+press on the canvas now moves the
    // focus to the canvas; the selection it makes, the Inspector and Control+click multi-select are unchanged.
    for (const key of ['Delete', 'Backspace'] as const) {
      test(`toolbar focus, Shift+click a node: the canvas has the keyboard, ${key} deletes, Ctrl+Z restores`, async ({ page }) => {
        await load(page)
        await toolButton(page, 'select').click()
        await expect(toolButton(page, 'select')).toBeFocused()
        await node(page, 'a').click({ modifiers: ['Shift'] })
        expect(await focusInCanvas(page)).toBe(true)
        await expect.poll(() => snapshot(page)).toBe('nodes=a*,b,c edges=e1 frames=0 past=0 future=0')
        await expect(page.locator('.inspector').getByRole('textbox', { name: 'Label', exact: true })).toHaveValue('Alpha')
        await page.keyboard.press(key)
        await expect.poll(() => snapshot(page)).toBe('nodes=b,c edges= frames=0 past=1 future=0')
        await page.keyboard.press('Control+z')
        await expect.poll(() => snapshot(page)).toMatch(/^nodes=a\*?,b,c edges=e1 frames=0 past=0 future=1$/)
      })
    }

    test('toolbar focus, Control+click two nodes: both selected (multi-select unchanged), Delete removes both', async ({ page }) => {
      await load(page)
      await toolButton(page, 'select').click()
      await node(page, 'a').click({ modifiers: ['Control'] })
      await node(page, 'c').click({ modifiers: ['Control'] })
      await expect.poll(() => snapshot(page)).toBe('nodes=a*,b,c* edges=e1 frames=0 past=0 future=0')
      expect(await focusInCanvas(page)).toBe(true)
      await page.keyboard.press('Delete')
      await expect.poll(() => snapshot(page)).toBe('nodes=b edges= frames=0 past=1 future=0')
    })

    test('a Shift+click with the focus already on a node keeps it there; the selection is as before', async ({ page }) => {
      await load(page)
      await node(page, 'a').click()
      await expect(node(page, 'a')).toBeFocused()
      await node(page, 'b').click({ modifiers: ['Shift'] })
      await expect(node(page, 'a')).toBeFocused()
      await expect.poll(() => snapshot(page)).toBe('nodes=a,b*,c edges=e1 frames=0 past=0 future=0')
    })

    test('a focused frame: Delete removes it, one undo entry', async ({ page }) => {
      await load(page)
      await page.evaluate((r) => (window as unknown as Bridge).__loop.frame.getState().addFrame(r), FRAME)
      await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().setSelection(null, null))
      const frame = page.locator('.lgr-frame').first()
      await frame.focus()
      await page.keyboard.press('Enter')
      expect(await focusInCanvas(page)).toBe(true)
      const before = await snapshot(page)
      expect(before).toContain('frames=1')
      await page.keyboard.press('Delete')
      await expect.poll(() => snapshot(page)).toBe(before.replace('frames=1', 'frames=0').replace(/past=(\d+)/, (_, n) => `past=${Number(n) + 1}`))
    })
  })
})
