import { expect, importGraph, openApp, test } from './support/loop'

// #875 (review MO2) — SEMANTICS-M §M3.4: every Register on a dependency cycle
// shows `M_REG_CYCLE`, whichever order the file declares them in. Alpha reads
// Beta and Delta, Beta reads Alpha, Delta reads Beta: Delta is on the cycle
// Alpha → Delta → Beta → Alpha, reached through a cross edge. Before the fix,
// declared Alpha, Beta, Delta, Delta showed `M_REG_DEPENDS_ON_INVALID`.

const REGS: Record<string, { label: string; expr: string; x: number }> = {
  r_a: { label: 'Alpha', expr: '@r_b + @r_d', x: 0 },
  r_b: { label: 'Beta', expr: '@r_a', x: 220 },
  r_d: { label: 'Delta', expr: '@r_b', x: 440 },
  r_e: { label: 'Echo', expr: '@r_a', x: 660 }, // downstream of the cycle, not on it
}
const graph = (order: string[]) =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'pool', type: 'pool', position: { x: 0, y: -200 }, data: { kind: 'pool', label: 'Gold', initial: 0 } },
      ...order.map((id) => ({ id, type: 'register', position: { x: REGS[id].x, y: 0 }, data: { kind: 'register', label: REGS[id].label, expr: REGS[id].expr } })),
    ],
    edges: [],
  })

for (const order of [
  ['r_a', 'r_b', 'r_d', 'r_e'],
  ['r_e', 'r_d', 'r_b', 'r_a'],
]) {
  const declared = order.map((id) => REGS[id].label).join(', ')
  test(`declared ${declared}: every cycle member shows the cycle code, the downstream one depends on invalid`, async ({ page }) => {
    await openApp(page)
    await importGraph(page, graph(order))
    const tab = page.locator('.wb-left [role="tab"]', { hasText: 'Inputs' })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    const rows = page.locator('.wb-left .mp-row--reg')
    await expect(rows).toHaveCount(4)
    for (const label of ['Alpha', 'Beta', 'Delta']) {
      await expect(rows.filter({ hasText: label }).locator('.mp-row__code'), label).toHaveText('M_REG_CYCLE')
    }
    await expect(rows.filter({ hasText: 'Echo' }).locator('.mp-row__code')).toHaveText('M_REG_DEPENDS_ON_INVALID')
  })
}
