import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'

// #625 item 5 — the Register expression field (src/components/RegisterExprField.tsx) keeps a local draft
// that reaches the model only once it parses (the v0.8.0 fix, #136). The draft gives way to the stored
// expression when the Inspector moves to another Register (the same field stays mounted; only the node
// changes) or the stored expression changes from outside the field, and from the first frame that shows
// it. Every animation frame from the change is recorded (before each paint): the Inspector's node name,
// the expression input's value, the read-back result line, and R1's stored expression.

type AnyLoop = Record<string, any>
type Frame = { n: string; v: string | null; r: string; m: string }

// R1 and R2 have the same expression, so going from one to the other changes the node alone
const G = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'x', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'X', value: 5 } },
    { id: 'reg1', type: 'register', position: { x: 320, y: 0 }, data: { kind: 'register', label: 'R1', expr: '1' } },
    { id: 'reg2', type: 'register', position: { x: 320, y: 240 }, data: { kind: 'register', label: 'R2', expr: '1' } },
    { id: 'reg3', type: 'register', position: { x: 640, y: 0 }, data: { kind: 'register', label: 'R3', expr: '@x + 1' } },
  ],
  edges: [],
})

const DRAFT = '@x * ' // invalid: a trailing operator
const FRAMES = 40

const input = (page: Page) => page.locator('.regexpr input[role="combobox"]')
const nodeName = (page: Page) => page.locator('.wb-panel__name').first()
const resultLine = (page: Page) => page.locator('.regrb__line--result').first()
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
const stored = (page: Page, id: string) =>
  page.evaluate((i) => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().nodes.find((n: any) => n.id === i)?.data.expr, id)
const updateNodeData = (page: Page, id: string, patch: Record<string, unknown>) =>
  page.evaluate(([i, p]) => (window as unknown as { __loop: AnyLoop }).__loop.graph.getState().updateNodeData(i, p), [id, patch] as const)

/** start recording every animation frame (FRAMES of them) */
const watch = (page: Page) =>
  page.evaluate((count) => {
    const w = window as unknown as { __rd: Frame[]; __loop: AnyLoop }
    w.__rd = []
    let n = 0
    const tick = () => {
      w.__rd.push({
        n: (document.querySelector('.wb-panel__name') as HTMLElement | null)?.innerText ?? '',
        v: (document.querySelector('.regexpr input[role="combobox"]') as HTMLInputElement | null)?.value ?? null,
        r: (document.querySelector('.regrb__line--result') as HTMLElement | null)?.innerText ?? '',
        m: w.__loop.graph.getState().nodes.find((x: any) => x.id === 'reg1')?.data.expr,
      })
      if (++n < count) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, FRAMES)
async function recorded(page: Page): Promise<Frame[]> {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __rd: unknown[] }).__rd.length)).toBe(FRAMES)
  return page.evaluate(() => (window as unknown as { __rd: Frame[] }).__rd)
}

/** R1 with an invalid draft over its last valid prefix, `@x ` */
async function typeInvalidDraft(page: Page) {
  await input(page).fill('')
  await input(page).pressSequentially(DRAFT, { delay: 20 })
  await expect(input(page)).toHaveValue(DRAFT)
  await expect.poll(() => stored(page, 'reg1')).toBe('@x ')
}

test.describe('the Register expression draft gives way to another Register or a new stored expression (#625 item 5)', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await node(page, 'reg1').click()
    await expect(input(page)).toHaveValue('1')
  })

  for (const [to, label, expr] of [
    ['reg2', 'R2', '1'],
    ['reg3', 'R3', '@x + 1'],
  ] as const) {
    test(`an invalid draft on R1, then ${label} (${to === 'reg2' ? 'the same expression' : 'another expression'}): ${label}'s expression from its first frame; back on R1, R1's stored one`, async ({ page }) => {
      await typeInvalidDraft(page)
      await watch(page)
      await node(page, to).click()
      await expect(nodeName(page)).toHaveText(label)
      await expect(input(page)).toHaveValue(expr)
      const frames = await recorded(page)
      const shown = frames.filter((f) => f.n === label)
      expect(shown.length, `frames recorded with ${label} in the Inspector`).toBeGreaterThan(0)
      expect(
        shown.filter((f) => f.v !== expr),
        `no frame shows ${label}'s name with R1's draft`,
      ).toEqual([])
      expect(await stored(page, to)).toBe(expr)

      // the abandoned draft never comes back
      await node(page, 'reg1').click()
      await expect(nodeName(page)).toHaveText('R1')
      await expect(input(page)).toHaveValue('@x ')
      expect(await stored(page, 'reg1')).toBe('@x ')
    })
  }

  test('R1’s stored expression changed from outside the field, then changed back: the input follows both times, never the draft', async ({ page }) => {
    await typeInvalidDraft(page)
    await watch(page)
    await updateNodeData(page, 'reg1', { expr: '@x + 3' })
    await expect(input(page)).toHaveValue('@x + 3')
    const frames = await recorded(page)
    expect(
      frames.filter((f) => f.m === '@x + 3' && f.v === DRAFT),
      'no frame shows the draft over the changed stored expression',
    ).toEqual([])

    // back to the expression the draft was typed over: the stored one shows, not the draft
    await updateNodeData(page, 'reg1', { expr: '@x ' })
    await expect(input(page)).toHaveValue('@x ')
    expect(await stored(page, 'reg1')).toBe('@x ')
  })

  test('with the edit lock on, the read-back follows the next Register', async ({ page }) => {
    await page.evaluate(() => (window as unknown as { __loop: AnyLoop }).__loop.ui.getState().setCanvasLocked(true))
    await expect(input(page)).toHaveCount(0)
    await expect(resultLine(page)).toHaveText('1 = 1')
    await watch(page)
    await node(page, 'reg3').click()
    await expect(nodeName(page)).toHaveText('R3')
    await expect(resultLine(page)).toHaveText('X 5 + 1 = 6')
    const frames = await recorded(page)
    expect(frames.filter((f) => f.n === 'R3' && f.r === '1 = 1'), 'no frame shows R3 with R1’s read-back').toEqual([])
  })

  // control: typing does not go through the reset (#136). The draft stays through every keystroke and
  // while other nodes change, and only valid prefixes reach the model.
  test('control: typing through an invalid state keeps every keystroke, and other nodes changing leave the draft', async ({ page }) => {
    await input(page).fill('')
    await watch(page)
    await input(page).pressSequentially(DRAFT, { delay: 20 })
    await expect(input(page)).toHaveValue(DRAFT)
    await expect(page.locator('.inspector__note--warn')).toBeVisible()
    await expect.poll(() => stored(page, 'reg1')).toBe('@x ')
    const typed = await recorded(page)
    expect(
      typed.filter((f) => f.v !== null && !DRAFT.startsWith(f.v)),
      'every frame shows a prefix of what was typed',
    ).toEqual([])

    await updateNodeData(page, 'x', { value: 7 })
    await updateNodeData(page, 'reg3', { expr: '@x + 2' })
    await updateNodeData(page, 'reg1', { label: 'R1b' })
    await expect(nodeName(page)).toHaveText('R1b')
    await watch(page)
    const held = await recorded(page)
    expect(held.filter((f) => f.v !== DRAFT), 'the draft stays while other nodes change').toEqual([])
    expect(await stored(page, 'reg1')).toBe('@x ')

    await input(page).pressSequentially('2', { delay: 20 })
    await expect(page.locator('.inspector__note--warn')).toHaveCount(0)
    await expect.poll(() => stored(page, 'reg1')).toBe('@x * 2')
    await expect(input(page)).toHaveValue('@x * 2')
  })
})
