import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { pickTemplate } from './support/workbenchMenus'

// docs/canvas-text-layer.md §CTL3 / §CTL4 — "never hidden for good": a name held back waits at most 1.5 s,
// counted from when IT was first held back. #679: the layer kept ONE start for every name, so a name held
// back while another had been waiting was shown after what was left of the other's wait (measured under
// CPU-heavy work on the canvas-text-layer `:155` path: 291–579 ms instead of ~1.5 s).
//
// Here two names are held at different moments, on the 3-zone gacha Template with the routes held
// unsettled (as `:155` holds them): a zone renamed (a new name: its new place waits), then, 600 ms into
// its wait, a node selected. Each must be held for its own ~1.5 s. The moments are taken in the page, by
// a MutationObserver, and the node is selected inside the page at the zone's start + 600 ms, so the test
// does not depend on how long a round trip to the browser takes.

type W = {
  __loop: {
    routeMap: { pending: () => boolean; inputs: { setState: (p: object) => void; getState: () => { busy: boolean } } }
    frame: { getState: () => { renameFrame: (id: string, label: string) => void } }
    graph: { getState: () => { setSelection: (n: string | null, e: string | null) => void; onNodesChange: (c: object[]) => void } }
  }
  __canvasTextReads?: { lines: boolean; left: number }[]
  __unhold?: () => void
  __hold?: { zoneFrom: number | null; zoneTo: number | null; nodeFrom: number | null; nodeTo: number | null; selectedAt: number | null }
}

/** the gacha overview, and the layer settled: the lines read whole and no name held back */
async function settledOverview(page: Page): Promise<void> {
  await openApp(page)
  await resetAll(page)
  await pickTemplate(page, 'gacha-banner-zones')
  await expect(page.locator('.react-flow__node')).toHaveCount(63)
  await page.locator('.toolbar__actions .wb-viewmenu > .wb-mb').click()
  await page.locator('.wb-viewmenu__pop [data-view-row="reset"]').click()
  await expect(page.locator('.canvas-text__chip[data-kind="zone"]')).toHaveCount(4)
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__loop.routeMap.pending())).toBe(false)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const rs = ((window as unknown as W).__canvasTextReads ?? []).filter((r) => r.lines)
          return rs.length > 0 && rs[rs.length - 1].left === 0 && document.querySelectorAll('.canvas-text__chip[data-hidden="provisional"]').length === 0
        }),
      { message: 'the lines read whole and no name held back', timeout: 15_000 },
    )
    .toBe(true)
}

test.describe('canvas text layer — each name waits its own 1.5 s (§CTL3, #679)', () => {
  test('a node selected 600 ms into a renamed zone’s wait is held its own ~1.5 s, not what is left of the zone’s', async ({ page }) => {
    await settledOverview(page)
    const frameId = await page.locator('.lgr-frame', { has: page.locator('.lgr-frame__label', { hasText: 'Comparison' }) }).getAttribute('data-frame-id')
    expect(frameId).toBeTruthy()
    // a Template opens under the edit lock, which refuses a rename (a saved frame is document content)
    await page.evaluate(() => (window as unknown as { __loop: { ui: { getState: () => { setCanvasLocked: (b: boolean) => void } } } }).__loop.ui.getState().setCanvasLocked(false))
    await expect(page.locator('.canvas-text__chip[data-hidden="provisional"]')).toHaveCount(0)

    const rec = await page.evaluate(
      ({ frameId }) =>
        new Promise<NonNullable<W['__hold']>>((resolve) => {
          const w = window as unknown as W
          // the routes held unsettled: a new place cannot be kept before its wait ends
          const inputs = w.__loop.routeMap.inputs
          const set = inputs.setState
          w.__unhold = () => { inputs.setState = set }
          inputs.setState = (p: object) => set({ ...p, busy: true })
          set({ busy: true })
          const h = (w.__hold = { zoneFrom: null, zoneTo: null, nodeFrom: null, nodeTo: null, selectedAt: null } as NonNullable<W['__hold']>)
          const NAME = 'Comparison (renamed)'
          const done = () => h.zoneTo !== null && h.nodeTo !== null
          const mo = new MutationObserver(() => {
            const t = performance.now()
            for (const c of document.querySelectorAll<HTMLElement>('.canvas-text__chip')) {
              const held = c.dataset.hidden === 'provisional'
              if (c.dataset.kind === 'zone' && c.textContent === NAME) {
                if (held && h.zoneFrom === null) {
                  h.zoneFrom = t
                  // 600 ms into the zone's wait: a second name asks for a new place
                  window.setTimeout(() => {
                    const g = w.__loop.graph.getState()
                    h.selectedAt = performance.now()
                    g.setSelection('pity_pickup', null)
                    g.onNodesChange([{ id: 'pity_pickup', type: 'select', selected: true }])
                  }, 600)
                } else if (!c.dataset.hidden && h.zoneFrom !== null && h.zoneTo === null) h.zoneTo = t
              }
              if (c.dataset.kind === 'node') {
                if (held && h.nodeFrom === null) h.nodeFrom = t
                else if (!c.dataset.hidden && h.nodeFrom !== null && h.nodeTo === null) h.nodeTo = t
              }
            }
            if (done()) { mo.disconnect(); resolve(h) }
          })
          mo.observe(document.querySelector('.canvas-text')!, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-hidden'] })
          window.setTimeout(() => { mo.disconnect(); resolve(h) }, 8000)
          w.__loop.frame.getState().renameFrame(frameId!, NAME)
        }),
      { frameId },
    )
    await page.evaluate(() => (window as unknown as W).__unhold?.())

    const zoneHeld = rec.zoneTo! - rec.zoneFrom!
    const nodeHeld = rec.nodeTo! - rec.nodeFrom!
    test.info().annotations.push({ type: 'held-ms', description: `zone ${Math.round(zoneHeld)}, node ${Math.round(nodeHeld)}, node held ${Math.round(rec.nodeFrom! - rec.zoneFrom!)} ms after the zone` })
    expect(rec.zoneFrom, 'the renamed zone’s name was held back').not.toBeNull()
    expect(rec.nodeFrom, 'the node’s name was held back').not.toBeNull()
    expect(rec.zoneTo, 'the zone’s name was shown').not.toBeNull()
    expect(rec.nodeTo, 'the node’s name was shown').not.toBeNull()
    // the node was held while the zone still waited (else the test would prove nothing)
    expect(rec.nodeFrom! - rec.zoneFrom!).toBeGreaterThanOrEqual(400)
    expect(rec.nodeFrom!).toBeLessThan(rec.zoneTo!)
    // each name waits its own full wait (the routes never settled): the node as long as the zone, and
    // not the ~0.7–0.9 s left of the zone's that one start for the layer gave it
    expect(zoneHeld).toBeGreaterThanOrEqual(1300)
    expect(nodeHeld, 'the node’s own wait, not what was left of the zone’s').toBeGreaterThanOrEqual(1300)
    expect(Math.abs(nodeHeld - zoneHeld), 'both names wait the same length, each from its own start').toBeLessThanOrEqual(150)
    // and neither for good. The 1.5 s ceiling itself is `canvas-text-layer.spec.ts:155`'s; here a loaded
    // machine's late timer is allowed for (measured 2026-12-01 under CPU-heavy work: one zone at 1512 ms)
    expect(zoneHeld).toBeLessThanOrEqual(1700)
    expect(nodeHeld).toBeLessThanOrEqual(1700)
  })
})
