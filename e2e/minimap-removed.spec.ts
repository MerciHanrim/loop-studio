import { readFileSync } from 'node:fs'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'
import { expectDocumentNodes, replaceDocument } from './support/replaceQuestion'
import { openViewMenu, pickTemplate } from './support/workbenchMenus'

const COFFEE = readFileSync(new URL('../examples/coffee-roastery.json', import.meta.url), 'utf8')

// The graph minimap was removed (v0.30.0). A browser that ran an earlier
// version may still hold its choice under `loop-studio:minimap-collapsed`
// (now a retired key, `RETIRED_STORAGE_KEYS`): the app starts and reads a
// document as usual, draws no minimap and no restore button, and leaves the
// stored value alone (no migration; "Reset all Loop Studio data" removes it).

for (const stored of ['0', '1'] as const) {
  test(`an old stored minimap choice ('${stored}') changes nothing: the app starts, a document and a Template open, no minimap is drawn`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.addInitScript((v) => {
      try {
        localStorage.setItem('loop-studio:minimap-collapsed', v)
      } catch {
        /* opaque origin */
      }
    }, stored)
    await openApp(page)
    await resetAll(page)

    // a document reads as usual
    await importGraph(page, readRiskyFactory())
    await expect(page.locator('.react-flow__node')).toHaveCount(18)
    // and a Template opens (#888: the replace question decided before the click, the Template's nodes in place after)
    await replaceDocument(page, { kind: 'template' }, () => pickTemplate(page, 'coffee-roastery'), () => expectDocumentNodes(page, COFFEE))
    await expect(page.locator('.react-flow__node').first()).toBeVisible()

    // no minimap, no restore button, no View row for it
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0)
    await expect(page.locator('.minimap-toggle')).toHaveCount(0)
    await openViewMenu(page)
    await expect(page.locator('.wb-viewmenu__pop [data-view-row]')).toHaveCount(5) // Focus, Filters, Activity overlay, Observation view (#538), Reset view
    await expect(page.locator('.wb-viewmenu__pop [data-view-row="minimap"]')).toHaveCount(0)

    // the stored value is left as it was
    expect(await page.evaluate(() => localStorage.getItem('loop-studio:minimap-collapsed'))).toBe(stored)
    expect(errors).toEqual([])
  })
}
