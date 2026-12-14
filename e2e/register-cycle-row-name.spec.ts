import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, test } from './support/loop'
import { pickLocale } from './support/workbenchMenus'

// #919 — docs/register-expression-authoring.md §RXA3.5: the Inspector's read-back row for a Register on a
// dependency cycle names that Register at both ends, "— cycle: Net worth → … → Net worth". Before the fix the
// name was empty ("— cycle:  → … → "), for a longer cycle and a self-reference alike. Delta → Beta → Alpha →
// Delta (and Beta ↔ Alpha) is one cycle; Selfie refers to itself; Down is downstream of the cycle, a control
// whose row (depends on an invalid reference) has no name in it and does not change. The engine's verdict is
// untouched (the Model panel still shows the codes).

const REGS: Record<string, { label: string; expr: string; x: number; y: number }> = {
  r_d: { label: 'Delta', expr: '@r_b', x: 0, y: 0 },
  r_b: { label: 'Beta', expr: '@r_a', x: 240, y: 0 },
  r_a: { label: 'Alpha', expr: '@r_b + @r_d', x: 480, y: 0 },
  r_s: { label: 'Selfie', expr: '@r_s + 1', x: 0, y: 240 },
  r_x: { label: 'Down', expr: '@r_a * 2', x: 240, y: 240 },
}
const GRAPH = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: Object.entries(REGS).map(([id, r]) => ({ id, type: 'register', position: { x: r.x, y: r.y }, data: { kind: 'register', label: r.label, expr: r.expr } })),
  edges: [],
})

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
const nodeName = (page: Page) => page.locator('.wb-panel__name').first()
const resultLine = (page: Page) => page.locator('.regrb__line--result').first()
// names are wrapped in bidi isolates (U+2068 … U+2069) for the row; compare the visible text
const visible = (s: string) => s.replace(/[⁦-⁩]/g, '')

async function rowOf(page: Page, id: string): Promise<string> {
  await node(page, id).click()
  await expect(nodeName(page)).toHaveText(REGS[id].label)
  if (!(await resultLine(page).isVisible())) await page.locator('#wb-toggle-right').click()
  await expect(resultLine(page)).toBeVisible()
  return visible(await resultLine(page).innerText())
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await importGraph(page, GRAPH)
})

test('a Register on a longer cycle and a self-reference name themselves; downstream is unchanged', async ({ page }) => {
  for (const id of ['r_d', 'r_b', 'r_a', 'r_s']) {
    const name = REGS[id].label
    expect(await rowOf(page, id), id).toBe(`— cycle: ${name} → … → ${name}`)
  }
  expect(await rowOf(page, 'r_x')).toBe('— depends on an invalid reference')
})

test('Korean: the same row, the Register’s own name at both ends', async ({ page }) => {
  await pickLocale(page, 'ko')
  expect(await rowOf(page, 'r_d')).toBe('— 순환: Delta → … → Delta')
  expect(await rowOf(page, 'r_s')).toBe('— 순환: Selfie → … → Selfie')
  expect(await rowOf(page, 'r_x')).toBe('— 잘못된 참조에 의존함')
})
