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

// #631 — the Register expression on the shared draft rule (docs/draft-fields.md): live, a blank is invalid, an
// invalid draft is kept. Lumi: Escape cancels the unfinished draft only (the valid prefix already stored stays)
// and an overlay Inspector still closes; with the `@` list open, "No matching node" too, the first Escape closes
// the list only; the parse warning still shows while typing, now with `aria-invalid` and `aria-describedby`; a
// blank is never stored and keeps its draft, marked, while the Register still computes its previous expression;
// a change of the stored expression from outside still replaces the draft, told apart from the field's own
// commits (plain typing, an operator button, an `@` pick: the draft and the caret are never reset by them).
test.describe('the Register expression on the shared draft rule (#631)', () => {
  const R = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'x', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'X', value: 5 } },
      { id: 'reg1', type: 'register', position: { x: 320, y: 0 }, data: { kind: 'register', label: 'R1', expr: '@x + 1' } },
    ],
    edges: [],
  })
  const warning = (page: Page) => page.locator('.regexpr .regrb').first()
  const caret = (page: Page) => input(page).evaluate((el) => (el as HTMLInputElement).selectionStart)
  const focused = (page: Page) => input(page).evaluate((el) => el === document.activeElement)
  async function open(page: Page, width = 1280) {
    await page.setViewportSize({ width, height: 800 })
    await openApp(page)
    await resetAll(page)
    await importGraph(page, R)
    await node(page, 'reg1').click()
    if (!(await input(page).isVisible())) await page.locator('#wb-toggle-right').click()
    await expect(input(page)).toHaveValue('@x + 1')
  }
  /** the invalid `@x * ` over its stored valid prefix `@x ` */
  async function invalidDraft(page: Page) {
    await input(page).fill('')
    await input(page).pressSequentially(DRAFT, { delay: 20 })
    await expect(input(page)).toHaveValue(DRAFT)
    await expect.poll(() => stored(page, 'reg1')).toBe('@x ')
  }
  async function marked(page: Page) {
    await expect(input(page)).toHaveAttribute('aria-invalid', 'true')
    const describedBy = await input(page).getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveClass(/inspector__note--warn/)
  }
  async function notMarked(page: Page) {
    await expect(input(page)).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.regexpr .inspector__note--warn')).toHaveCount(0)
  }

  test('as before: an invalid draft and its warning stay after leaving the field, and the valid prefix stays stored', async ({ page }) => {
    await open(page)
    await invalidDraft(page)
    await expect(page.locator('.regexpr .regrb--parse')).toBeVisible()
    await input(page).press('Tab')
    await expect(input(page)).toHaveValue(DRAFT)
    await expect(page.locator('.regexpr .regrb--parse')).toBeVisible()
    expect(await stored(page, 'reg1')).toBe('@x ')
  })

  test('the warning marks the field while typing: aria-invalid, and aria-describedby pointing at the warning', async ({ page }) => {
    await open(page)
    await invalidDraft(page)
    await marked(page)
    await input(page).pressSequentially('2', { delay: 20 })
    await expect.poll(() => stored(page, 'reg1')).toBe('@x * 2')
    await notMarked(page)
  })

  test('Escape cancels the unfinished draft: the stored valid prefix shows, unmarked, the focus stays, and nothing more is stored', async ({ page }) => {
    await open(page)
    await invalidDraft(page)
    await input(page).press('Escape')
    await expect(input(page)).toHaveValue('@x ')
    await notMarked(page)
    expect(await focused(page)).toBe(true)
    await input(page).press('Tab')
    expect(await stored(page, 'reg1')).toBe('@x ')
  })

  test('with the @ list open the first Escape closes the list only; the next one cancels the draft', async ({ page }) => {
    await open(page)
    await input(page).fill('')
    await input(page).pressSequentially('1 + @', { delay: 20 })
    await expect(page.locator('.regref')).toBeVisible()
    await input(page).press('Escape')
    await expect(page.locator('.regref')).toHaveCount(0)
    await expect(input(page)).toHaveValue('1 + @')
    await input(page).press('Escape')
    // the last valid prefix typed on the way, `1 ` (a trailing space parses)
    await expect(input(page)).toHaveValue('1 ')
    expect(await stored(page, 'reg1')).toBe('1 ')
  })

  test('at 860 px, the "No matching node" list takes the first Escape too: the overlay Inspector stays open; the next Escape closes it', async ({ page }) => {
    await open(page, 860)
    await input(page).fill('')
    await input(page).pressSequentially('1 + @zzzz', { delay: 20 })
    await expect(page.locator('.regref')).toContainText('No matching node')
    await input(page).press('Escape')
    await expect(page.locator('.regref')).toHaveCount(0)
    await expect(page.locator('#wb-panel-right')).toBeVisible()
    await input(page).press('Escape')
    await expect(page.locator('#wb-panel-right')).toBeHidden()
  })

  test('at 860 px, Escape cancels an invalid draft and closes the overlay Inspector; reopened, it shows the stored prefix', async ({ page }) => {
    await open(page, 860)
    await invalidDraft(page)
    await input(page).press('Escape')
    await expect(page.locator('#wb-panel-right')).toBeHidden()
    await page.locator('#wb-toggle-right').click()
    await expect(input(page)).toHaveValue('@x ')
    await notMarked(page)
    expect(await stored(page, 'reg1')).toBe('@x ')
  })

  test('a blank is never stored: it stays, marked, its text unchanged, while the Register still computes its previous expression', async ({ page }) => {
    await open(page)
    await expect(node(page, 'reg1')).toContainText('6')
    await input(page).fill('')
    await expect(warning(page)).toHaveText('The expression is empty.')
    await marked(page)
    await input(page).press('Tab')
    await expect(input(page)).toHaveValue('')
    await marked(page)
    expect(await stored(page, 'reg1')).toBe('@x + 1')
    await expect(node(page, 'reg1')).toContainText('6')
  })

  test('as before: a stored expression changed from outside replaces an invalid draft', async ({ page }) => {
    await open(page)
    await invalidDraft(page)
    await updateNodeData(page, 'reg1', { expr: '42' })
    await expect(input(page)).toHaveValue('42')
    await notMarked(page)
  })

  test("the field's own commits never reset the draft or the caret: typing in the middle", async ({ page }) => {
    await open(page)
    await input(page).click()
    await input(page).press('Home')
    await input(page).press('ArrowRight')
    await input(page).press('ArrowRight')
    expect(await caret(page)).toBe(2)
    // `@x  + 1` stores, `@x * + 1` and `@x *  + 1` do not, `@x * 2 + 1` stores
    await input(page).pressSequentially(' * 2', { delay: 20 })
    await expect(input(page)).toHaveValue('@x * 2 + 1')
    expect(await caret(page)).toBe(6)
    await expect.poll(() => stored(page, 'reg1')).toBe('@x * 2 + 1')
  })

  test("the field's own commits never reset the draft or the caret: an operator button, then typing", async ({ page }) => {
    await open(page)
    await input(page).click()
    // at the end, after `1` (a caret right after `@x` opens the `@` list, which covers the buttons), so
    // `× 2` there makes a valid expression
    await input(page).press('End')
    await expect(page.locator('.regref')).toHaveCount(0)
    await page.locator('.regexpr__op[aria-label="Multiply"]').click()
    await expect(input(page)).toBeFocused()
    const v = await input(page).inputValue()
    const c = (await caret(page)) ?? 0
    expect(v).not.toBe('@x + 1')
    await input(page).pressSequentially('2', { delay: 20 })
    await expect(input(page)).toHaveValue(v.slice(0, c) + '2' + v.slice(c))
    expect(await caret(page)).toBe(c + 1)
    await expect.poll(() => stored(page, 'reg1')).toBe(v.slice(0, c) + '2' + v.slice(c))
  })

  test("the field's own commits never reset the draft or the caret: an @ pick, then typing", async ({ page }) => {
    await open(page)
    await input(page).fill('')
    await input(page).pressSequentially('1 + @', { delay: 20 })
    await expect(page.locator('.regref')).toBeVisible()
    await input(page).press('Enter')
    // the caret now sits right after the picked `@x`, so the list may show again (today too); a space closes it
    await expect(input(page)).toHaveValue(/@x/)
    const v = await input(page).inputValue()
    const c = (await caret(page)) ?? 0
    expect(v).toContain('@x')
    await input(page).pressSequentially(' * 2', { delay: 20 })
    await expect(input(page)).toHaveValue(v.slice(0, c) + ' * 2' + v.slice(c))
    expect(await caret(page)).toBe(c + 4)
    await expect.poll(() => stored(page, 'reg1')).toBe(v.slice(0, c) + ' * 2' + v.slice(c))
  })
})
