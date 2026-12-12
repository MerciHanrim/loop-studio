import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { fileExportRow, openMonteCarloDialog } from './support/workbenchMenus'

// issue #863 — the Monte Carlo Base seed follows the PlayBar Seed's rule (SEMANTICS-B1.md §B1.3; Lumi,
// 2026-12-11): a typed integer is wrapped into uint32 at once (5000000000 shows 705032704), a fraction is
// refused. Until then the dialog kept 5000000000, the run used it, the exported file held it, and opening the
// file wrapped it to 705032704: the reopened document ran differently. Now a run, its Graph JSON or Workspace
// export, and the reopened file keep the same seed and the same runs. A file that already holds a seed above
// 2^32 - 1 is read as before (D2); its past runs are not reproduced by this.

const G = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
    { id: 'pool', type: 'pool', position: { x: 240, y: 0 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  ],
  // a die each step: another seed gives other runs
  edges: [{ id: 'e', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1d6' } }],
})
type L = { __loop: Record<string, { getState: () => any }> }
const cfgSeed = (page: Page) => page.evaluate(() => (window as unknown as L).__loop.mc.getState().config.baseSeed as number)
const seedField = (page: Page) => page.locator('.mcdlg[role="dialog"]').getByLabel('base seed')
/** the result in the store: its seed, its run seeds and the Pool's final values */
const resultNow = (page: Page) =>
  page.evaluate(() => {
    const r = (window as unknown as L).__loop.mc.getState().result
    return r ? { baseSeed: r.config.baseSeed as number, runSeeds: r.runSeeds as number[], finals: r.final.pool.values as number[] } : null
  })

async function typeSeed(page: Page, text: string): Promise<string> {
  return typeField(page, 'base seed', text)
}
/** type into one of the dialog's number fields (`runs`, `steps`, `base seed`), confirm it, close the dialog */
async function typeField(page: Page, label: string, text: string): Promise<string> {
  await openMonteCarloDialog(page)
  const field = page.locator('.mcdlg[role="dialog"]').getByLabel(label, { exact: true })
  await field.fill(text)
  await field.press('Enter')
  const shown = await field.inputValue()
  await page.keyboard.press('Escape')
  return shown
}
const differs = (page: Page) => page.locator('.dist__differs')
const DIFFERS_TEXT = 'Results use different settings — run again to use the current settings.'
/** the Distribution panel's Export ▸ JSON: the result file as the user gets it */
async function exportResultJson(page: Page, path: string) {
  const exportBtn = page.locator('.dist__stats .menu button', { hasText: 'Export' })
  await expect(exportBtn, 'Export stays on: the result is valid for its own settings').toBeEnabled()
  await exportBtn.click()
  const dl = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'JSON' }).click()
  await (await dl).saveAs(path)
  return JSON.parse(readFileSync(path, 'utf8'))
}
async function runNow(page: Page) {
  await page.evaluate(() => (window as unknown as L).__loop.mc.getState().setConfig({ runs: 20, steps: 10 }))
  await page.evaluate(() => (window as unknown as L).__loop.mc.getState().run())
  await expect.poll(() => page.evaluate(() => (window as unknown as L).__loop.mc.getState().status), { timeout: 20_000 }).toBe('done')
  return (await resultNow(page))!
}
async function exportAs(page: Page, kind: 'Graph JSON' | 'Workspace JSON', path: string) {
  const dl = page.waitForEvent('download')
  await (await fileExportRow(page, kind)).click()
  if (kind === 'Workspace JSON') await page.getByRole('button', { name: 'Save workspace' }).click()
  await (await dl).saveAs(path)
  return JSON.parse(readFileSync(path, 'utf8'))
}
/** open the file through the toolbar's file input; confirm the replace question when it comes */
async function openFile(page: Page, path: string, seed: number) {
  await page.setInputFiles('.toolbar__actions input[type=file]', path)
  const replace = page.getByRole('button', { name: 'Replace' })
  await expect.poll(async () => (await replace.isVisible()) || (await cfgSeed(page)) === seed).toBe(true)
  if (await replace.isVisible()) await replace.click()
  await expect.poll(() => cfgSeed(page)).toBe(seed)
}
async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, G)
}

test.describe('the Monte Carlo base seed is a uint32 (#863)', () => {
  test('typed values: an integer wraps at once, as the PlayBar Seed does; a fraction is refused', async ({ page }) => {
    await load(page)
    for (const [text, shown] of [
      ['5000000000', '705032704'],
      ['4294967296', '0'],
      ['-5', '4294967291'],
      ['4294967295', '4294967295'],
    ] as const) {
      expect(await typeSeed(page, text), `${text}: the field shows the stored seed`).toBe(shown)
      expect(await cfgSeed(page)).toBe(Number(shown))
    }
    await typeSeed(page, '77')
    expect(await typeSeed(page, '3.7'), 'a fraction is refused: the seed stays').toBe('77')
    expect(await cfgSeed(page)).toBe(77)
  })

  test('Graph JSON: the run, the file and the reopened document keep one seed, and the reopened document runs the same', async ({ page }, info) => {
    await load(page)
    await typeSeed(page, '5000000000')
    const before = await runNow(page)
    expect(before.baseSeed).toBe(705032704)
    const doc = await exportAs(page, 'Graph JSON', info.outputPath('graph.json'))
    expect(doc.recommendedRunConfig.baseSeed, 'the file holds the seed the run used').toBe(705032704)
    await importGraph(page, G) // another document in between
    await typeSeed(page, '1')
    await openFile(page, info.outputPath('graph.json'), 705032704)
    await openMonteCarloDialog(page)
    await expect(seedField(page)).toHaveValue('705032704')
    await page.keyboard.press('Escape')
    expect(await runNow(page), 'the reopened document runs the same runs').toEqual(before)
  })

  test('Workspace JSON: the restored result and the restored settings have the same seed, and a new run gives the same result', async ({ page }, info) => {
    await load(page)
    await typeSeed(page, '5000000000')
    const before = await runNow(page)
    const doc = await exportAs(page, 'Workspace JSON', info.outputPath('workspace.json'))
    expect(doc.recommendedRunConfig.baseSeed).toBe(705032704)
    expect(doc.workspace.mc.config.baseSeed).toBe(705032704)
    await importGraph(page, G)
    await typeSeed(page, '1')
    await openFile(page, info.outputPath('workspace.json'), 705032704)
    await expect.poll(() => resultNow(page).then((r) => r?.baseSeed)).toBe(705032704)
    expect(await resultNow(page), 'the restored result is the run that was saved').toEqual(before)
    await expect(differs(page), 'the restored result and the restored settings agree').toHaveCount(0)
    expect(await runNow(page), 'a new run under the restored settings gives the same result').toEqual(before)
  })
})

// #863 D3 (Lumi, 2026-12-11) — a result keeps the seed and numbers it ran with; when the settings in the
// dialog no longer match it (runs, steps or seed), the Distribution panel says so, apart from `stale` (which
// follows the graph). Export stays on and exports the result's own settings.
test.describe('the Distribution panel says when the result used other settings (#863)', () => {
  test('the note follows runs, steps and seed, goes away when they match again, and Export keeps the result’s settings', async ({ page }, info) => {
    await load(page)
    await typeSeed(page, '5')
    const before = await runNow(page) // runs 20, steps 10, seed 5
    await expect(differs(page), 'a fresh run matches its settings').toHaveCount(0)
    for (const [label, other, back] of [
      ['base seed', '6', '5'],
      ['steps', '11', '10'],
      ['runs', '21', '20'],
    ] as const) {
      await typeField(page, label, other)
      await expect(differs(page), `${label} ${other}: the note shows`).toHaveText(DIFFERS_TEXT)
      await expect(page.locator('.dist__stale'), 'it is not the graph’s stale mark').toHaveCount(0)
      if (label === 'base seed') {
        const r = await exportResultJson(page, info.outputPath('result.json'))
        expect(r.config, 'Export writes the settings the result ran with').toMatchObject({ baseSeed: 5, runs: 20, steps: 10 })
        expect(r.runSeeds).toEqual(before.runSeeds)
      }
      await typeField(page, label, back)
      await expect(differs(page), `${label} back to ${back}: the note goes away`).toHaveCount(0)
    }
    expect(await resultNow(page), 'the result on screen never changed').toEqual(before)
  })

  test('a Workspace whose result ran with other settings shows the note as soon as it opens', async ({ page }, info) => {
    await load(page)
    await typeSeed(page, '5')
    const before = await runNow(page)
    await typeSeed(page, '9')
    await exportAs(page, 'Workspace JSON', info.outputPath('workspace.json'))
    await importGraph(page, G)
    await typeSeed(page, '1')
    await openFile(page, info.outputPath('workspace.json'), 9)
    await expect.poll(() => resultNow(page)).toEqual(before)
    await expect(differs(page), 'restored result (seed 5) under restored settings (seed 9)').toHaveText(DIFFERS_TEXT)
  })

  test('a Workspace written before the fix with a seed above 2^32 - 1: the result keeps it, the note shows, Export keeps it', async ({ page }, info) => {
    // written by main b606368e (the #863 study, scratch/i863 R2): result and settings both say 5000000000.
    // The reader wraps the settings to 705032704 as before (D2); the result is kept as it ran.
    // The fixture's `engineRevision` follows ENGINE_REVISION (26 since #868): a result saved by an older
    // engine is shown stale and Export turns off, which is not what this test is about.
    await load(page)
    await openFile(page, 'e2e/mc-seed-above-uint32-workspace.json', 705032704)
    await expect.poll(() => resultNow(page).then((r) => r?.baseSeed)).toBe(5000000000)
    await expect(page.locator('.dist__stats')).toContainText('5000000000')
    await expect(differs(page)).toHaveText(DIFFERS_TEXT)
    const r = await exportResultJson(page, info.outputPath('result.json'))
    expect(r.config.baseSeed).toBe(5000000000)
    await typeSeed(page, '705032704')
    await expect(differs(page), 'the settings cannot be set back to 5000000000: the note stays until a run').toHaveText(DIFFERS_TEXT)
    await runNow(page)
    await expect(differs(page), 'a run under the current settings').toHaveCount(0)
  })
})
