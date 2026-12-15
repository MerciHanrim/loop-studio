import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, routesSettled, test } from './support/loop'
import { pickTemplate } from './support/workbenchMenus'

// docs/canvas-text-layer.md §CTL3 / §CTL4 (#946) — a name shown because its 1.5 s wait ended before the
// lines were known (the routes not settled, or the lines still being read) is TENTATIVE (`data-tentative`):
// it is chosen again, once, when the routes have settled and the lines are read whole. The same place keeps
// the name where it is; another moves it once. The place is then kept as before (a route change is no reason).
//
// Routes that settle late are made here without timing: the route generation runs in slices posted through
// its own MessageChannel (routeMap.ts `taskScheduler`); an init script holds that one channel's messages
// (React's scheduler has its own) from just before the gacha Template opens. Its routed lines then wait for
// their first route: none is drawn, and the canvas is busy, for as long as the test holds them. The release
// posts the held messages and the generation finishes. (A read still going when the wait ends needs a slow
// machine: it was checked with CPU throttling for #946, not here.)

type W = {
  __loop: {
    graph: { getState: () => { nodes: { id: string; selected?: boolean; position: { x: number; y: number } }[]; setSelection: (n: string | null, e: string | null) => void; onNodesChange: (c: object[]) => void } }
    rf: { setViewport: (v: { x: number; y: number; zoom: number }) => void }
    routeMap: { pending: () => boolean }
  }
  __canvasTextRechoices?: { kind: string; text: string; reason: string }[]
  __routesHeld?: boolean
  __releaseRoutes?: () => void
}

/** the route generation's own MessageChannel held from the moment `__routesHeld` is set */
function holdRouteGeneration(): void {
  const w = window as unknown as W
  const Native = window.MessageChannel
  class Channel extends Native {
    constructor() {
      super()
      if (!(new Error().stack ?? '').includes('routeMap')) return
      const port = this.port2
      const post = port.postMessage.bind(port)
      const held: unknown[] = []
      ;(port as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => { if (w.__routesHeld) held.push(m); else post(m) }
      w.__releaseRoutes = () => { w.__routesHeld = false; for (const m of held.splice(0)) post(m) }
    }
  }
  window.MessageChannel = Channel
}

/** the gacha Template opened with its routes held */
async function openHeld(page: Page): Promise<void> {
  await page.addInitScript(holdRouteGeneration)
  await openApp(page)
  await resetAll(page)
  await page.evaluate(() => { (window as unknown as W).__routesHeld = true })
  await pickTemplate(page, 'gacha-banner-zones')
  await expect(page.locator('.react-flow__node')).toHaveCount(63)
}
const release = async (page: Page) => {
  await page.evaluate(() => (window as unknown as W).__releaseRoutes!())
  await routesSettled(page)
}
const paths = (page: Page) => page.locator('.react-flow__edge-path').count()
const linesRechosen = (page: Page) => page.evaluate(() => ((window as unknown as W).__canvasTextRechoices ?? []).filter((r) => r.reason === 'lines').map((r) => `${r.kind} ${r.text}`))
const zoneChip = (page: Page, name: string) => page.locator('.canvas-text__chip[data-kind="zone"]', { hasText: name })
const place = async (page: Page, name: string) => `${await zoneChip(page, name).getAttribute('data-row')}/${await zoneChip(page, name).getAttribute('data-frac')}`
const ZONES = ['Comparison', 'General / Free', 'Premium Standard', 'Premium Pickup']
/** a later route change: a node nudged 8 px down, its routes generated again */
const nudge = async (page: Page, id: string) => {
  await page.evaluate((id) => {
    const g = (window as unknown as W).__loop.graph.getState()
    const n = g.nodes.find((m) => m.id === id)!
    g.onNodesChange([{ id, type: 'position', position: { x: n.position.x, y: n.position.y + 8 } }])
  }, id)
  await routesSettled(page)
}
/** the line points, every 4 px along each line on screen, inside the zone name's box */
const linePointsUnder = (page: Page, name: string) =>
  zoneChip(page, name).evaluate((c) => {
    const r = c.getBoundingClientRect()
    let n = 0
    for (const p of document.querySelectorAll<SVGGeometryElement>('.react-flow__edge-path')) {
      const m = p.getScreenCTM()
      if (!m) continue
      for (let s = 0, len = p.getTotalLength(); s <= len; s += 4) {
        const q = p.getPointAtLength(s)
        const x = m.a * q.x + m.c * q.y + m.e, y = m.b * q.x + m.d * q.y + m.f
        if (x > r.left && x < r.right && y > r.top && y < r.bottom) n++
      }
    }
    return n
  })

test.describe('canvas text layer — a place taken before the lines were known is chosen again, once (#946)', () => {
  test('zone names: shown when the wait ends, moved once (or left) when the routes settle, then kept', async ({ page }) => {
    await openHeld(page)
    // fitted as `flow-colour-views-visual.spec.ts` fits it
    await page.locator('.wb-status').getByRole('button', { name: 'Fit the whole diagram', exact: true }).click()
    // every zone name shown after its wait, tentative: no line is drawn yet
    await expect(page.locator('.canvas-text__chip[data-kind="zone"]')).toHaveCount(4)
    await expect(page.locator('.canvas-text__chip[data-kind="zone"][data-hidden]')).toHaveCount(0)
    await expect(page.locator('.canvas-text__chip[data-kind="zone"][data-tentative]')).toHaveCount(4)
    expect(await paths(page), 'no line drawn while the routes are held').toBe(0)
    const before: Record<string, string> = {}
    for (const n of ZONES) before[n] = await place(page, n)

    await release(page)
    await expect(page.locator('.canvas-text__chip[data-tentative]')).toHaveCount(0)
    const after: Record<string, string> = {}
    for (const n of ZONES) after[n] = await place(page, n)
    test.info().annotations.push({ type: 'places', description: ZONES.map((n) => `${n} ${before[n]} -> ${after[n]}`).join('; ') })
    // moved once: the two names whose place, chosen against no line, is crossed by a line once they are drawn
    expect(after['General / Free']).not.toBe(before['General / Free'])
    expect(after['Premium Pickup']).not.toBe(before['Premium Pickup'])
    expect(await linePointsUnder(page, 'Premium Pickup'), 'no line under Premium Pickup’s new place').toBe(0)
    // left where they were: the same place chosen again
    expect(after['Comparison']).toBe(before['Comparison'])
    expect(after['Premium Standard']).toBe(before['Premium Standard'])
    expect((await linesRechosen(page)).sort()).toEqual(['zone General / Free', 'zone Premium Pickup'])

    // kept: a later route change moves no name and chooses nothing again
    await nudge(page, 'fund_standard')
    for (const n of ZONES) expect(await place(page, n), n).toBe(after[n])
    expect(await linesRechosen(page)).toHaveLength(2)
    await expect(page.locator('.canvas-text__chip[data-tentative]')).toHaveCount(0)
  })

  test('the selected name: its side taken when the wait ended is chosen again once, as a new selection takes it, then kept', async ({ page }) => {
    await openHeld(page)
    // the view centred on the node at zoom 0.5 (its name on the layer, with a free side either way)
    await page.evaluate(() => {
      const w = window as unknown as W
      const n = w.__loop.graph.getState().nodes.find((m) => m.id === 'fund_free')!
      const el = document.querySelector('.react-flow__node[data-id="fund_free"]')!.getBoundingClientRect()
      const pane = document.querySelector('.react-flow')!.getBoundingClientRect()
      const z = 0.5
      const vz = Number(/scale\(([\d.]+)\)/.exec((document.querySelector('.react-flow__viewport') as HTMLElement).style.transform)?.[1] ?? '1')
      const cx = n.position.x + el.width / vz / 2, cy = n.position.y + el.height / vz / 2
      w.__loop.rf.setViewport({ x: pane.width / 2 - cx * z, y: pane.height / 2 - cy * z, zoom: z })
    })
    const select = (id: string | null) =>
      page.evaluate((id) => {
        const g = (window as unknown as W).__loop.graph.getState()
        g.onNodesChange(g.nodes.filter((n) => n.selected).map((n) => ({ id: n.id, type: 'select', selected: false })))
        g.setSelection(id, null)
        if (id) g.onNodesChange([{ id, type: 'select', selected: true }])
      }, id)
    const chip = page.locator('.canvas-text__chip[data-kind="node"]')
    await select('fund_free')
    await expect(chip).toHaveAttribute('data-hidden', 'provisional')
    await expect(chip).not.toHaveAttribute('data-hidden', /.+/)
    await expect(chip).toHaveAttribute('data-tentative', '')
    expect(await paths(page), 'no line drawn while the routes are held').toBe(0)
    const tentativeSide = await chip.getAttribute('data-side')

    await release(page)
    await expect(chip).not.toHaveAttribute('data-tentative', /.*/)
    const side = await chip.getAttribute('data-side')
    expect(side, 'chosen again against the lines').not.toBe(tentativeSide)
    expect(await linesRechosen(page)).toEqual([`node ${await chip.textContent()}`])

    // kept: a later route change does not choose it again
    await nudge(page, 'fund_standard')
    expect(await chip.getAttribute('data-side')).toBe(side)
    expect(await linesRechosen(page)).toHaveLength(1)

    // the side a new selection takes, the lines known: the same
    await select(null)
    await expect(chip).toHaveCount(0)
    await select('fund_free')
    await expect(chip).not.toHaveAttribute('data-hidden', /.+/)
    await expect(chip).not.toHaveAttribute('data-tentative', /.*/)
    expect(await chip.getAttribute('data-side')).toBe(side)
  })

  // #961 — with no free side the name stands at the fallback side (0 at 8 px), which covers a node, the
  // ring or a label, so each later draw rejects it and builds the same side again as a new object. That
  // was taken for a new side: held back while the routes were not settled, a new 1.5 s wait each time, and
  // the name never shown. The same side (direction and distance) is the kept side. (The test above is the
  // control: a side that really differs is still chosen again.)
  test('the selected name with no free side: shown at the fallback once its wait ends, and stays shown while the routes are held', async ({ page }) => {
    await openHeld(page)
    await page.locator('.wb-status').getByRole('button', { name: 'Fit the whole diagram', exact: true }).click()
    const chip = page.locator('.canvas-text__chip[data-kind="node"]')
    await page.evaluate(() => {
      const g = (window as unknown as W).__loop.graph.getState()
      g.setSelection('cmp1_hit_rate_free', null)
      g.onNodesChange([{ id: 'cmp1_hit_rate_free', type: 'select', selected: true }])
    })
    await expect(chip).toHaveAttribute('data-hidden', 'provisional')
    // every time the name goes from shown to hidden from here on. Each draw writes `data-hidden` again, so
    // a write is not a change; and two draws in one frame are reported together, so each write's state is
    // read from the records (the next one's old value, the attribute itself after the last)
    await chip.evaluate((c) => {
      const w = window as unknown as { __nodeChipHides?: number }
      w.__nodeChipHides = 0
      new MutationObserver((records) => {
        records.forEach((r, i) => {
          const after = i + 1 < records.length ? records[i + 1].oldValue : c.getAttribute('data-hidden')
          if (r.oldValue === null && after !== null) w.__nodeChipHides!++
        })
      }).observe(c, { attributes: true, attributeFilter: ['data-hidden'], attributeOldValue: true })
    })
    await expect(chip).not.toHaveAttribute('data-hidden', /.+/)
    expect(await chip.getAttribute('data-side')).toBe('0@8')
    await expect(chip).toHaveAttribute('data-fallback', '')
    expect(await paths(page), 'no line drawn while the routes are held').toBe(0)
    // the path this is about is taken: the kept fallback side is rejected and built again
    await expect(chip).toHaveAttribute('data-rechosen', '1')
    // still shown 3 s on (two more waits' worth), never hidden again
    await page.waitForTimeout(3000)
    await expect(chip).not.toHaveAttribute('data-hidden', /.+/)
    expect(await page.evaluate(() => (window as unknown as { __nodeChipHides: number }).__nodeChipHides), 'hidden again after it was shown').toBe(0)

    await release(page)
    await expect(chip).not.toHaveAttribute('data-hidden', /.+/)
    await expect(chip).not.toHaveAttribute('data-tentative', /.*/)
  })
})
