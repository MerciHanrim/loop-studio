import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { pickTemplate } from './support/workbenchMenus'

// #627 — the desktop's rule for asking before a Template replaces the open diagram: it asks when the canvas has
// anything on it (`Toolbar.tsx`, `hasContent`), and not otherwise. The phone's rule is different (it asks unless
// the session is the untouched first-boot sample: `mobile.spec.ts`). Lumi, 2026-12-02: each surface keeps its own
// rule; these tests pin the desktop's, so moving the Template action into one module cannot change it.

const dlg = (page: Page) => page.locator('.mcdlg--confirm')
const state = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as { __loop: { graph: { getState: () => { pristineSample: boolean; nodes: unknown[]; edges: unknown[]; simulationRev: number } } } }).__loop.graph.getState()
    return { pristine: g.pristineSample, nodes: g.nodes.length, edges: g.edges.length, rev: g.simulationRev }
  })

test('the untouched first-boot sample: the desktop asks before a Template replaces it (it has content)', async ({ page }) => {
  // a genuine first boot: no saved graph, so the store opens the sample as `pristineSample`
  await page.addInitScript(() => {
    try {
      localStorage.clear()
      localStorage.setItem('loop-studio:storage-mode', 'personal') // the clear took the storage gate's answer too
      localStorage.setItem('loop-studio/guided-tour/1', 'dismissed')
    } catch {
      /* private mode — fine */
    }
  })
  await openApp(page)
  const before = await state(page)
  expect(before.pristine, 'the session is the untouched sample').toBe(true)
  expect(before.nodes, 'the sample has content').toBeGreaterThan(0)
  await pickTemplate(page)
  await expect(dlg(page)).toBeVisible()
  await dlg(page).getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg(page)).toHaveCount(0)
  expect(await state(page), 'Cancel loads nothing').toEqual(before)
})

test('an empty canvas that is not the sample: the desktop loads the Template without asking', async ({ page }) => {
  await openApp(page)
  await page.evaluate(() => (window as unknown as { __loop: { graph: { getState: () => { newGraph: () => void } } } }).__loop.graph.getState().newGraph())
  const before = await state(page)
  expect(before, 'an empty diagram, not the untouched sample').toMatchObject({ pristine: false, nodes: 0, edges: 0 })
  await pickTemplate(page)
  await expect.poll(async () => (await state(page)).nodes).toBeGreaterThan(0) // the Template applied
  await expect(dlg(page)).toHaveCount(0) // and nothing asked
  expect((await state(page)).rev, 'exactly one simulationRev bump').toBe(before.rev + 1)
})
