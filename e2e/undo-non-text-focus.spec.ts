import type { Locator, Page } from '@playwright/test'
import { reachablePointOnEdge } from './support/edgePoint'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { openPanelDetails } from './support/panel'
import { openMonteCarloDialog, pressViewRow } from './support/workbenchMenus'

// issue #864 (Lumi, 2026-12-11) — Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y with the focus on a control that holds no typed
// text (a select, a checkbox, a radio, a range) are the app's Undo and Redo. Before, every INPUT and SELECT
// counted as typing: the key reached the browser, whose page-wide undo put back the Inspector's Label (still on
// the page after a typed rename), moved the focus into it and was stored as a new edit, with no Redo. A text
// field keeps its own undo, and a dialog keeps the document's history out of reach (#393 B), as before.

const G = {
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'a', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'A', activation: 'automatic', mode: 'pushAny' } },
    { id: 'p', type: 'pool', position: { x: 300, y: 0 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    { id: 'q', type: 'pool', position: { x: 300, y: 200 }, data: { kind: 'pool', label: 'Q', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  ],
  edges: [{ id: 'ea', type: 'loop', source: 'a', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }],
}
type L = { __loop: Record<string, { getState: () => any }> }
const history = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as L).__loop.graph.getState()
    return { past: g.past.length as number, future: g.future.length as number, label: g.nodes.find((n: any) => n.id === 'a').data.label as string }
  })
const labelField = (page: Page) => page.locator('.inspector').getByRole('textbox', { name: 'Label', exact: true })

/** select A and TYPE a new Label (the browser's own undo stack has it), leave the field, wait past the
 *  600 ms field-edit coalescing window: one history entry, and the Label field stays on the page */
async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, JSON.stringify(G))
  await page.locator('.react-flow__node[data-id="a"]').click()
  await labelField(page).click()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('Alpha')
  await page.keyboard.press('Tab')
  await expect.poll(() => history(page)).toEqual({ past: 1, future: 0, label: 'Alpha' })
  await page.waitForTimeout(700)
}

/** the three keys on a focused control: Undo, Redo (Ctrl+Shift+Z), Undo again and Redo (Ctrl+Y) */
async function undoRedoOn(page: Page, control: Locator, keepsFocus = true) {
  await control.focus()
  await expect(control).toBeFocused()
  const value = await control.evaluate((el) => ((el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio' ? String((el as HTMLInputElement).checked) : (el as HTMLInputElement).value))
  const steps: [string, { past: number; future: number; label: string }][] = [
    ['Control+z', { past: 0, future: 1, label: 'A' }],
    ['Control+Shift+z', { past: 1, future: 0, label: 'Alpha' }],
    ['Control+z', { past: 0, future: 1, label: 'A' }],
    ['Control+y', { past: 1, future: 0, label: 'Alpha' }],
  ]
  for (const [i, [key, want]] of steps.entries()) {
    // an Inspector control leaves the page with the first Undo, which puts back the selection the edit was made
    // under (nothing selected here), as an Undo from the canvas does; the keys after it come from wherever the
    // focus went, and only the first one is pressed on the control
    if (keepsFocus) await expect(control, `${key}: the focus stays on the control`).toBeFocused()
    else if (i === 0) await expect(control).toBeFocused()
    await page.keyboard.press(key)
    await expect.poll(() => history(page), `${key}: the app's history`).toEqual(want)
  }
  if (!keepsFocus) return
  await expect(control).toBeFocused()
  const after = await control.evaluate((el) => ((el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio' ? String((el as HTMLInputElement).checked) : (el as HTMLInputElement).value))
  expect(after, 'the control itself did not change').toBe(value)
}

test.describe('Undo and Redo with the focus on a control that holds no text (#864)', () => {
  test('the Filter panel’s checkbox', async ({ page }) => {
    await load(page)
    await pressViewRow(page, 'filter')
    await undoRedoOn(page, page.locator('.lgr-filter').getByRole('checkbox').first())
  })

  test('the Mode select of the node just renamed (its Label field still on the page)', async ({ page }) => {
    await load(page)
    await openPanelDetails(page)
    await expect(labelField(page)).toHaveCount(1)
    await undoRedoOn(page, page.locator('.inspector select').first(), false)
  })

  test('a connection’s end radio', async ({ page }) => {
    await load(page)
    const p = await reachablePointOnEdge(page, 'ea')
    await page.mouse.click(p.x, p.y)
    await openPanelDetails(page)
    const ends = page.locator('.inspector .ends')
    await ends.locator('.ends__toggle').click()
    await undoRedoOn(page, ends.getByRole('radio', { checked: true }).first(), false)
  })

  test('the Speed range', async ({ page }) => {
    await load(page)
    let range = page.locator('input[type="range"]').first()
    if (!(await range.isVisible())) {
      await page.getByRole('button', { name: 'Run settings' }).click()
      range = page.locator('input[type="range"]').first()
    }
    await undoRedoOn(page, range)
  })

  test('a text field keeps its own undo: the app’s history is not undone from the Label field', async ({ page }) => {
    await load(page)
    await labelField(page).focus()
    await page.keyboard.press('Control+z')
    await expect(labelField(page)).toHaveValue('A')
    expect((await history(page)).future, 'the app’s Undo did not run').toBe(0)
  })

  test('a dialog keeps the document’s history out of reach: a checkbox in the Monte Carlo dialog', async ({ page }) => {
    await load(page)
    await openMonteCarloDialog(page)
    const dlg = page.locator('.mcdlg[role="dialog"]')
    // the dialog puts its first focus on Runs a frame after opening
    await expect(dlg.locator('input[type="number"]').first()).toBeFocused()
    const box = dlg.getByRole('checkbox').first()
    await box.focus()
    await expect(box).toBeFocused()
    for (const key of ['Control+z', 'Control+Shift+z', 'Control+y']) {
      await page.keyboard.press(key)
      expect(await history(page), key).toEqual({ past: 1, future: 0, label: 'Alpha' })
      await expect(box).toBeFocused()
    }
  })
})
