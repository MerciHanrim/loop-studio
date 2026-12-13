import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { ensureTimelineOpen, expect, importGraph, openApp, test } from './support/loop'
import { confirmReplace } from './support/replaceQuestion'
import { fileExportRow, openFileMenu, pickTemplate } from './support/workbenchMenus'

// #878 (reviewer's decision, 2026-12-13) — File ▸ New gives a new, empty document the AUTOMATIC
// Timeline series choice: in the app, in the autosave record (no field), after a reload, and in the
// Export of the empty document. Until #878 New kept the previous document's choice in all four (an
// unticked Pool, or "Show all", which also lifted the 8-series cap in the new document). Cancelling
// New keeps the document and its choice; a Template still brings its own choice.

type L = { __loop: Record<string, { getState: () => any }> }
const KEY = 'loop-studio:graph:v1'
const pool = (id: string, label: string, x: number) => ({ id, type: 'pool', position: { x, y: 0 }, data: { kind: 'pool', label, activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } })
const THREE_POOLS = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [pool('a', 'Alpha', 0), pool('b', 'Beta', 220), pool('c', 'Gamma', 440)], edges: [] })
const trigger = (page: Page) => page.locator('.timeline__series')
const popover = (page: Page) => page.locator('.tl-series')

const state = (page: Page) =>
  page.evaluate((k) => {
    const l = (window as unknown as L).__loop
    const raw = localStorage.getItem(k)
    const rec = raw ? JSON.parse(raw) : null
    return {
      shown: l.sim.getState().timelineSeries,
      record: rec ? (rec.recommendedRunConfig?.timelineSeries ?? 'absent') : 'no record',
      nodes: l.graph.getState().nodes.length,
    }
  }, KEY)

/** the three-Pool document, its Timeline open, the series changed in the real selector */
async function changedChoice(page: Page, how: 'untick' | 'show-all') {
  await openApp(page)
  await importGraph(page, THREE_POOLS)
  await ensureTimelineOpen(page)
  await trigger(page).click()
  await expect(popover(page)).toBeVisible()
  if (how === 'untick') await popover(page).getByRole('checkbox', { name: 'Gamma' }).uncheck()
  else await popover(page).getByRole('button', { name: 'Show all' }).click()
  await page.keyboard.press('Escape')
  const want = how === 'untick' ? ['a', 'b'] : 'all'
  await expect.poll(() => state(page)).toEqual({ shown: want, record: want, nodes: 3 })
  return want
}

async function fileNew(page: Page) {
  await openFileMenu(page)
  await page.locator('.toolbar__filemenu-pop').getByRole('menuitem', { name: 'New', exact: true }).click()
}

for (const how of ['untick', 'show-all'] as const) {
  test(`File ▸ New after ${how === 'untick' ? 'a Pool is unticked' : '"Show all"'}: the new document shows the automatic choice, in the record, after a reload and in its Export`, async ({ page }, info) => {
    await changedChoice(page, how)
    await fileNew(page)
    await confirmReplace(page)
    await expect.poll(() => state(page)).toEqual({ shown: 'auto', record: 'absent', nodes: 0 })

    const [dl] = await Promise.all([page.waitForEvent('download'), (await fileExportRow(page, 'Graph JSON')).click()])
    const file = info.outputPath(`empty-${how}.json`)
    await dl.saveAs(file)
    const exported = JSON.parse(readFileSync(file, 'utf8'))
    expect(exported.nodes).toEqual([])
    expect(exported.recommendedRunConfig ?? {}).not.toHaveProperty('timelineSeries')

    await page.reload()
    await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
    await expect.poll(() => state(page)).toEqual({ shown: 'auto', record: 'absent', nodes: 0 })
  })
}

test('control: File ▸ New CANCELLED keeps the document and its choice', async ({ page }) => {
  const want = await changedChoice(page, 'show-all')
  await fileNew(page)
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await expect.poll(() => state(page)).toEqual({ shown: want, record: want, nodes: 3 })
  await expect(trigger(page)).toHaveText('Series 3/3')
})

test('control: a Template after "Show all" still brings its own choice', async ({ page }) => {
  await changedChoice(page, 'show-all')
  await pickTemplate(page, 'desalination')
  await confirmReplace(page)
  const want = ['brine', 'filtered', 'permeate', 'product']
  await expect.poll(() => state(page)).toMatchObject({ shown: want, record: want })
})
