import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, test } from './support/loop'

// #937 (Lumi, 2026-12-15) — Ctrl/Cmd+A by where the focus is, and Edit ▸ Select all. Before: nothing in the app
// read the key, so outside a text field the browser selected the whole page's text (a node clicked: 717
// characters; a menu open: its items and the page behind; right after File ▸ New: 534), and the model's
// selection did not change. Now: on the canvas, every drawn node and connection, the same as the menu command;
// in a text field, that field's text; anywhere else (a menu, a dialog, the tool row, no control at all) nothing,
// the page's text included. Selecting text by hand is untouched.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const DOC = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
    { id: 'tank', type: 'pool', position: { x: 260, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 1 } },
    { id: 'out', type: 'drain', position: { x: 520, y: 0 }, data: { kind: 'drain', label: 'Out' } },
  ],
  edges: [
    { id: 'e1', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
    { id: 'e2', source: 'tank', target: 'out', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
  ],
})

/** what is selected: the model's nodes and connections (sorted ids), the selected frame, the page's text */
async function selection(page: Page): Promise<{ nodes: string[]; edges: string[]; frame: string | null; text: number }> {
  return page.evaluate(() => {
    const l = (window as unknown as Bridge).__loop
    const g = l.graph.getState()
    return {
      nodes: g.nodes.filter((n: any) => n.selected).map((n: any) => n.id).sort(),
      edges: g.edges.filter((e: any) => e.selected).map((e: any) => e.id).sort(),
      frame: l.frame.getState().selectedId ?? null,
      text: window.getSelection()?.toString().length ?? 0,
    }
  })
}

const ALL = { nodes: ['out', 'src', 'tank'], edges: ['e1', 'e2'] }

async function clickNode(page: Page, id: string): Promise<void> {
  await page.locator(`.react-flow__node[data-id="${id}"]`).click()
}

async function menuSelectAll(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Select all' }).click()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'the canvas selection is the desktop layout\'s')

  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await importGraph(page, DOC)
  })

  test('a node has the keyboard: Ctrl+A selects every node and connection, and no page text', async ({ page }) => {
    await clickNode(page, 'tank')
    await page.keyboard.press('Control+a')
    await expect.poll(() => selection(page)).toEqual({ ...ALL, frame: null, text: 0 })
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(3)
    // a selection is not an edit
    expect(await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().past.length)).toBe(0)
  })

  test('Cmd+A does the same', async ({ page }) => {
    await clickNode(page, 'tank')
    await page.keyboard.press('Meta+a')
    await expect.poll(() => selection(page)).toEqual({ ...ALL, frame: null, text: 0 })
  })

  test('Edit ▸ Select all and Ctrl+A select the same, a Filter-hidden node and its connections left out of both', async ({ page }) => {
    await clickNode(page, 'tank')
    await page.keyboard.press('Control+a')
    const byKey = await selection(page)
    await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
    await expect.poll(async () => (await selection(page)).nodes).toEqual([])
    await menuSelectAll(page)
    const byMenu = await selection(page)
    expect(byMenu).toEqual(byKey)
    expect(byMenu).toEqual({ ...ALL, frame: null, text: 0 })

    // the Filter hides the Drain, and with it the connection Tank → Out
    await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
    await page.evaluate(() => (window as unknown as Bridge).__loop.filter.getState().toggleNodeKind('drain'))
    await expect(page.locator('.react-flow__node[data-id="out"]')).toBeHidden()
    await clickNode(page, 'tank')
    await page.keyboard.press('Control+a')
    const hiddenByKey = await selection(page)
    await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
    await menuSelectAll(page)
    const hiddenByMenu = await selection(page)
    expect(hiddenByKey).toEqual({ nodes: ['src', 'tank'], edges: ['e1'], frame: null, text: 0 })
    expect(hiddenByMenu).toEqual(hiddenByKey)
  })

  test('a selected frame stays selected, and the edit lock lets both select', async ({ page }) => {
    const frameId = await page.evaluate(() => {
      const l = (window as unknown as Bridge).__loop
      l.frame.getState().addFrame({ x: -40, y: -60, w: 400, h: 200 })
      return l.frame.getState().selectedId as string
    })
    expect(frameId).toBeTruthy()
    await page.evaluate(() => (window as unknown as Bridge).__loop.ui.getState().toggleCanvasLocked())
    await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.ui.getState().canvasLocked)).toBe(true)
    await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
    await page.keyboard.press('Control+a')
    expect((await selection(page)).nodes).toEqual(ALL.nodes)
    await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
    await page.evaluate((id) => (window as unknown as Bridge).__loop.frame.getState().selectFrame(id), frameId)
    await menuSelectAll(page)
    expect(await selection(page)).toEqual({ ...ALL, frame: frameId, text: 0 })
  })

  test('a menu open: Ctrl+A selects nothing behind it, the page text included, and the menu stays open', async ({ page }) => {
    await clickNode(page, 'tank')
    await page.getByRole('button', { name: 'Insert', exact: true }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Control+a')
    expect(await selection(page)).toEqual({ nodes: ['tank'], edges: [], frame: null, text: 0 })
    await expect(page.getByRole('menu')).toBeVisible()
  })

  test('right after File ▸ New, before any click on the canvas, and then on the empty canvas: nothing is selected', async ({ page }) => {
    await page.getByRole('button', { name: 'File', exact: true }).click()
    await page.getByRole('menuitem', { name: 'New', exact: true }).click()
    await page.getByRole('button', { name: 'New graph' }).click()
    await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.length)).toBe(0)
    await page.keyboard.press('Control+a')
    expect(await selection(page)).toEqual({ nodes: [], edges: [], frame: null, text: 0 })
    await page.locator('.react-flow__pane').click({ position: { x: 300, y: 200 } })
    await page.keyboard.press('Control+a')
    expect(await selection(page)).toEqual({ nodes: [], edges: [], frame: null, text: 0 })
    // and the Edit menu's entry is off with no node
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: 'Select all' })).toBeDisabled()
  })

  test('a text field: Ctrl+A selects that field\'s text only', async ({ page }) => {
    await clickNode(page, 'tank')
    const label = page.getByRole('textbox', { name: 'Label' })
    await label.click()
    await page.keyboard.press('Control+a')
    expect(await label.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd, el.value.length])).toEqual([0, 4, 4])
    expect(await selection(page)).toEqual({ nodes: ['tank'], edges: [], frame: null, text: 4 })
  })

  test('a dialog open: Ctrl+A selects nothing behind it', async ({ page }) => {
    await clickNode(page, 'tank')
    await page.getByRole('button', { name: 'Help', exact: true }).click()
    await page.getByRole('menuitem', { name: /About/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Control+a')
    expect(await selection(page)).toEqual({ nodes: ['tank'], edges: [], frame: null, text: 0 })
  })

  test('AltGr (Ctrl+Alt) + A is left alone, and text can still be selected by hand', async ({ page }) => {
    await clickNode(page, 'tank')
    await page.keyboard.press('Control+Alt+a')
    expect((await selection(page)).nodes).toEqual(['tank'])
    // a triple click selects a paragraph of the Inspector's text, as before
    await page.getByText('Point at a row to highlight its line').click({ clickCount: 3 })
    expect((await selection(page)).text).toBeGreaterThan(20)
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'the phone layout')

  test('outside a text field, Ctrl+A selects no page text and no node', async ({ page }) => {
    await openApp(page)
    await importGraph(page, DOC)
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+a')
    expect(await selection(page)).toEqual({ nodes: [], edges: [], frame: null, text: 0 })
  })
})
