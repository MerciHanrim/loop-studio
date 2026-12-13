import type { Locator, Page } from '@playwright/test'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'

// #882 — `[` / `]` (the neighbour walk) go by the typed character, so layouts that type them with AltGr or
// Option reach the walk. A real AltGr or Option layout cannot be set in headless Chromium: each key here is a
// KeyboardEvent dispatched on the focused element with the flags those layouts deliver (Windows AltGr: Ctrl +
// Alt, with the AltGraph state; Linux AltGr: the AltGraph state alone; macOS Option: Alt). This is a
// simulation only; it does not stand for a check on a real layout. Cmd, Ctrl without Alt, an IME
// composition, and the existing guards (#422 canvas focus, a field, a dialog) keep the key out; `f` keeps
// its bare-key rule.

type Bridge = { __loop: { ui: { getState: () => { focusMode: boolean } }; graph: { getState: () => { selectedNodeId: string | null } } } }
const state = (page: Page) =>
  page.evaluate(() => {
    const w = (window as unknown as Bridge).__loop
    return { focus: w.ui.getState().focusMode, selected: w.graph.getState().selectedNodeId }
  })
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)

type Flags = { ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; shiftKey?: boolean; modifierAltGraph?: boolean; isComposing?: boolean }
/** dispatch a keydown for `key` with `flags` on the focused element */
async function sendKey(page: Page, key: string, flags: Flags) {
  await page.evaluate(
    ({ key, flags }) => {
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...flags }))
    },
    { key, flags },
  )
}

async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, readRiskyFactory())
}
/** select ore_stock by a click, so focus is on the node: the canvas has the keyboard */
async function startOnStock(page: Page) {
  await node(page, 'ore_stock').click()
  await expect.poll(async () => (await state(page)).selected).toBe('ore_stock')
}

const STEP: [string, Flags][] = [
  ['Ctrl + Alt + AltGraph (Windows AltGr)', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
  ['Ctrl + Alt without the AltGraph state', { ctrlKey: true, altKey: true }],
  ['the AltGraph state alone (Linux AltGr)', { modifierAltGraph: true }],
  ['Alt alone (macOS Option)', { altKey: true }],
]
const NO_STEP: [string, Flags][] = [
  ['Ctrl alone', { ctrlKey: true }],
  ['Cmd alone', { metaKey: true }],
  ['Cmd + Alt', { metaKey: true, altKey: true }],
  ['an IME composition', { isComposing: true }],
]

test.describe('[ and ] go by the typed character (#882, simulated key events)', () => {
  test('with the AltGr and Option flags the walk steps forward and back, as a bare key does', async ({ page }) => {
    await load(page)
    // the bare keys as the reference: ] → ore_router, [ → ore_source
    await startOnStock(page)
    await sendKey(page, ']', {})
    await expect.poll(async () => (await state(page)).selected).toBe('ore_router')
    await startOnStock(page)
    await sendKey(page, '[', {})
    await expect.poll(async () => (await state(page)).selected).toBe('ore_source')

    for (const [name, flags] of STEP) {
      await startOnStock(page)
      await sendKey(page, ']', flags)
      await expect.poll(async () => (await state(page)).selected, `${name} ]`).toBe('ore_router')
      await startOnStock(page)
      await sendKey(page, '[', flags)
      await expect.poll(async () => (await state(page)).selected, `${name} [`).toBe('ore_source')
    }
  })

  test('Cmd, Ctrl without Alt and an IME composition leave the selection where it is', async ({ page }) => {
    await load(page)
    for (const [name, flags] of NO_STEP) {
      for (const key of [']', '[']) {
        await startOnStock(page)
        await sendKey(page, key, flags)
        await page.waitForTimeout(80)
        expect(await state(page), `${name} ${key}`).toEqual({ focus: false, selected: 'ore_stock' })
      }
    }
  })

  test('the existing guards still apply to an AltGr ]: a left-panel tab, a field, a dialog', async ({ page }) => {
    await load(page)
    await startOnStock(page)
    const altGr: Flags = { ctrlKey: true, altKey: true, modifierAltGraph: true }
    const stays = async (target: Locator, what: string) => {
      await target.focus()
      await expect(target).toBeFocused()
      await sendKey(page, ']', altGr)
      await page.waitForTimeout(80)
      expect(await state(page), what).toEqual({ focus: false, selected: 'ore_stock' })
    }
    await stays(page.locator('.wb-tabs [role="tab"]').first(), 'a left-panel tab (#422)')
    await stays(page.locator('.inspector').getByRole('textbox', { name: 'Label', exact: true }), 'the Inspector Label field')

    // a dialog over the canvas (About): the key arrives with focus in the dialog and the walk stays out
    await startOnStock(page)
    await page.getByRole('button', { name: 'Help', exact: true }).click()
    await page.getByRole('menuitem', { name: /About/ }).click()
    const dialog = page.getByRole('dialog').first()
    await expect(dialog).toBeVisible()
    await sendKey(page, ']', altGr)
    await page.waitForTimeout(80)
    expect((await state(page)).selected, 'a dialog open').toBe('ore_stock')
  })

  test('f keeps its rule: bare f toggles the Focus view, f with Alt or Ctrl + Alt does not', async ({ page }) => {
    await load(page)
    await startOnStock(page)
    await sendKey(page, 'f', { altKey: true })
    await sendKey(page, 'f', { ctrlKey: true, altKey: true, modifierAltGraph: true })
    await page.waitForTimeout(80)
    expect((await state(page)).focus).toBe(false)
    await sendKey(page, 'f', {})
    await expect.poll(async () => (await state(page)).focus).toBe(true)
  })
})
