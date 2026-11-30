import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openApp, routesSettled, test } from './support/loop'
import { openPanelDetails, WORKBENCH_ROOMY_VIEWPORT } from './support/panel'
import { reachablePointOnEdge } from './support/edgePoint'

// docs/edge-routing.md §ER18 — the end grips' spots are measured from the drawn page (src/components/edges/
// EndGrips.tsx), again whenever the line, the view or the grip size changes. #625 item 5 keeps that a layout
// effect, measured before the paint; these pin what it gives on the screen. Every animation frame from a
// change is recorded (before each paint): what drives the measurement (the selection, the view's transform,
// the line's path) and what each end shows (a grip at its transform, or the no-spot mark) with the Ends
// group's no-spot line. The checks read the frames whose driver already shows its final state; an
// observation window is a count of frames (40). On the small node-structure fixture, as connection-ends.

const FIXTURE = readFileSync(new URL('./fixtures/node-structure-small.json', import.meta.url), 'utf8')
test.use({ viewport: WORKBENCH_ROOMY_VIEWPORT })
type AnyLoop = Record<string, any>
type Frame = { k: string; g: string; s: string }

async function open(page: Page) {
  await openApp(page)
  await page.setInputFiles('.toolbar__actions input[type=file]', { name: 'node-structure-small.json', mimeType: 'application/json', buffer: Buffer.from(FIXTURE, 'utf8') })
  await expect(page.locator('.react-flow__node')).toHaveCount(7)
  await view(page, 40, 60, 1)
  await routesSettled(page)
}
const view = (page: Page, x: number, y: number, zoom: number) =>
  page.evaluate(([x, y, zoom]) => (window as unknown as { __loop: AnyLoop }).__loop.rf.setViewport({ x, y, zoom }, { duration: 0 }), [x, y, zoom] as const)
async function select(page: Page, id: string) {
  const p = await reachablePointOnEdge(page, id)
  await page.mouse.click(p.x, p.y)
}

/** what each end shows, now */
const grips = (page: Page) =>
  page.evaluate(() =>
    (['source', 'target'] as const)
      .map((e) => {
        const g = document.querySelector(`.end-grip[data-end="${e}"]`) as HTMLElement | null
        if (g) return `${e}:grip ${g.style.transform}`
        return document.querySelector(`.end-grip-none[data-end="${e}"]`) ? `${e}:mark` : `${e}:-`
      })
      .join(' / '),
  )

/** records 40 frames from now, while `change` runs, and returns them */
async function framesOf(page: Page, edgeId: string, change: () => Promise<unknown>): Promise<Frame[]> {
  await page.evaluate((id) => {
    const w = window as unknown as { __gf: Frame[] }
    w.__gf = []
    const key = () => {
      const sel = document.querySelector(`.react-flow__edge.selected[data-id="${id}"]`) ? 'selected' : 'not selected'
      const vp = (document.querySelector('.react-flow__viewport') as HTMLElement | null)?.style.transform ?? ''
      const d = document.querySelector(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)?.getAttribute('d') ?? ''
      return `${sel}|${vp}|${d}`
    }
    const shows = () =>
      (['source', 'target'] as const)
        .map((e) => {
          const g = document.querySelector(`.end-grip[data-end="${e}"]`) as HTMLElement | null
          if (g) return `${e}:grip ${g.style.transform}`
          return document.querySelector(`.end-grip-none[data-end="${e}"]`) ? `${e}:mark` : `${e}:-`
        })
        .join(' / ')
    const status = () => (document.querySelector('.inspector .ends .ends__status')?.textContent ?? '').trim()
    let n = 0
    const tick = () => {
      w.__gf.push({ k: key(), g: shows(), s: status() })
      if (++n < 40) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, edgeId)
  await change()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __gf: Frame[] }).__gf.length)).toBe(40)
  return page.evaluate(() => (window as unknown as { __gf: Frame[] }).__gf)
}
/** the frames whose driver is already in its final state */
const settled = (fs: Frame[]) => fs.filter((f) => f.k === fs.at(-1)!.k)

test.describe('the end grips, measured again before the paint (§ER18, #625 item 5)', () => {
  test('a selection, a zoom both ways, an end losing and regaining its spot: from the first frame of each, the grips are where they end', async ({ page }) => {
    await open(page)
    const cases: [string, string, () => Promise<unknown>][] = [
      ['select e_leave', 'e_leave', () => select(page, 'e_leave')],
      ['zoom 1 → 2', 'e_leave', () => view(page, 40, 60, 2)],
      ['zoom 2 → 0.5', 'e_leave', () => view(page, 40, 60, 0.5)],
      ['zoom 0.5 → 1', 'e_leave', () => view(page, 40, 60, 1)],
      ['select e_triage', 'e_triage', () => select(page, 'e_triage')],
      // e_triage at zoom 1.5: its target end has no free spot (connection-ends: an end with no free spot)
      ['e_triage zoom 1 → 1.5', 'e_triage', () => view(page, 40, 60, 1.5)],
      ['e_triage zoom 1.5 → 1', 'e_triage', () => view(page, 40, 60, 1)],
    ]
    for (const [name, edgeId, change] of cases) {
      const before = await grips(page)
      const fs = await framesOf(page, edgeId, change)
      if (name === 'select e_leave') await openPanelDetails(page)
      const end = fs.at(-1)!
      const after = settled(fs)
      // the change is taken: what the ends show is not what they showed before
      expect(end.g, `${name}: the grips change`).not.toBe(before)
      expect(after.length, `${name}: frames in the final state`).toBeGreaterThanOrEqual(30)
      expect(after.filter((f) => f.g !== end.g), `${name}: no frame shows the grips of before`).toEqual([])
      if (name !== 'select e_leave') expect(after.filter((f) => f.s !== end.s), `${name}: no frame shows the Ends line of before`).toEqual([])
      if (name === 'e_triage zoom 1 → 1.5') {
        expect(end.g, 'at 1.5 the target end is a mark').toMatch(/target:mark$/)
        expect(end.s).toBe('The canvas has no free spot for this connection’s end grip here; move the end from this group.')
      }
    }
  })

  test('an end moved with the side popover: the grips are measured again on the new line, from its first frame, where a fresh selection puts them', async ({ page }) => {
    await open(page)
    await select(page, 'e_leave')
    await expect(page.locator('.end-grip')).toHaveCount(2)
    const before = await grips(page)
    const pathBefore = await page.locator('.react-flow__edge[data-id="e_leave"] path.react-flow__edge-path').getAttribute('d')
    // the connection stays selected while its line changes
    await page.locator('.end-grip[data-end="source"]').click()
    const side = page.locator('.end-popover__side[aria-pressed="false"]').first()
    await expect(side).toBeVisible()
    const fs = await framesOf(page, 'e_leave', () => side.click())
    const end = fs.at(-1)!
    const after = settled(fs)
    // the line is another one now, and the start end with it
    expect(end.k.split('|')[2], 'the line changed').not.toBe(pathBefore)
    expect(end.k.split('|')[0], 'still selected').toBe('selected')
    expect(end.g, 'the grips changed').not.toBe(before)
    expect(after.length, 'frames on the new line').toBeGreaterThanOrEqual(30)
    expect(after.filter((f) => f.g !== end.g), 'no frame on the new line shows the grips of before').toEqual([])
    // a fresh selection measures from nothing: the grips must be the same
    await page.locator('.react-flow__pane').click({ position: { x: 12, y: 12 } })
    await expect(page.locator('.end-grip, .end-grip-none')).toHaveCount(0)
    await select(page, 'e_leave')
    await expect(page.locator('.end-grip, .end-grip-none')).toHaveCount(2)
    expect(await grips(page), 'where a fresh selection puts them').toBe(end.g)
  })
})
