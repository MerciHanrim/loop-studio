import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, importGraph, openApp, readRiskyFactory, resetAll, test } from './support/loop'
import { keepPanelDetailsOpen } from './support/panel'
import { openMonteCarloDialog, openRunSettings } from './support/workbenchMenus'

// issue #422 item 2 (Lumi, 2026-11-01) — Seed, Runs, Steps and Base seed:
// typing changes the field's draft only; a valid number is set when the edit
// is confirmed, by Enter or by leaving the field. A blank confirmed sets
// nothing: the value from before the edit, and the run's step, stay as they
// were. A valid number keeps the field's old range rule. Until now every
// keystroke was set at once: a blank became Seed 0 (resetting the run), Runs
// and Steps 1, Base seed 0, and clearing `500` set `50` and `5` on the way.

type Bridge = {
  __loop: {
    sim: { getState: () => { seed: number; stepIndex: number; stepOnce: () => void } }
    mc: { getState: () => { config: { runs: number; steps: number; baseSeed: number } } }
  }
}
const sim = (page: Page) => page.evaluate(() => { const s = (window as unknown as Bridge).__loop.sim.getState(); return { seed: s.seed, step: s.stepIndex } })
const mc = (page: Page) => page.evaluate(() => { const c = (window as unknown as Bridge).__loop.mc.getState().config; return { runs: c.runs, steps: c.steps, baseSeed: c.baseSeed } })
const stepOnce = async (page: Page) => {
  const at = (await sim(page)).step
  await page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().stepOnce())
  await expect.poll(async () => (await sim(page)).step).toBe(at + 1)
}

async function load(page: Page) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, readRiskyFactory())
}

/** clear the field with the keyboard, one Backspace per character, from its
 *  end, reading `read` after every key: it must stay `same` all the way */
async function backspaceToBlank(field: Locator, read: () => Promise<object>, same: object) {
  await field.focus()
  await field.press('End')
  const n = (await field.inputValue()).length
  for (let i = 0; i < n; i++) {
    await field.press('Backspace')
    expect(await read(), `after Backspace ${i + 1} of ${n}`).toEqual(same)
  }
  await expect(field).toHaveValue('')
}

test.describe('a number field sets its value on Enter or blur; a blank sets nothing (#422)', () => {
  test('Seed: clearing 500 a character at a time sets nothing and keeps the run’s step; Enter or blur on the blank shows 500', async ({ page }) => {
    await load(page)
    await openRunSettings(page)
    const field = page.locator('.pstrip__seed')
    // a three-digit seed, set by Enter (a new seed resets the run), then a step taken
    await field.fill('500')
    expect((await sim(page)).seed).not.toBe(500) // typing alone sets nothing
    await field.press('Enter')
    expect((await sim(page)).seed).toBe(500)
    await stepOnce(page)
    const before = await sim(page)
    expect(before).toEqual({ seed: 500, step: 1 })

    // cleared one character at a time, then left: nothing set, the step kept
    await backspaceToBlank(field, () => sim(page), before)
    await field.blur()
    await expect(field).toHaveValue('500')
    expect(await sim(page)).toEqual(before)

    // the same, confirmed by Enter
    await backspaceToBlank(field, () => sim(page), before)
    await field.press('Enter')
    await expect(field).toHaveValue('500')
    expect(await sim(page)).toEqual(before)

    // a valid number typed is set on blur, and resets the run as a new seed does
    await field.fill('7')
    expect(await sim(page)).toEqual(before)
    await field.blur()
    expect(await sim(page)).toEqual({ seed: 7, step: 0 })
  })

  test('Runs, Steps and Base seed in the Monte Carlo dialog: the same rule, and the old range rules', async ({ page }) => {
    await load(page)
    await openMonteCarloDialog(page)
    const dlg = page.locator('.mcdlg[aria-labelledby="mcdlg-title"]')
    await expect(dlg).toBeVisible()
    const fields = dlg.locator('input[type="number"]')
    await expect(fields).toHaveCount(3)
    // multi-digit values, each set by Enter, so clearing them passes through shorter numbers
    for (const [i, v] of [[0, '500'], [1, '40'], [2, '123']] as const) {
      await fields.nth(i).fill(v)
      await fields.nth(i).press('Enter')
    }
    const before = await mc(page)
    expect(before).toEqual({ runs: 500, steps: 40, baseSeed: 123 })

    for (const i of [0, 1, 2]) {
      const field = fields.nth(i)
      const shown = await field.inputValue()
      await backspaceToBlank(field, () => mc(page), before)
      await field.blur()
      await expect(field).toHaveValue(shown)
      expect(await mc(page), `field ${i} after blur`).toEqual(before)
      await backspaceToBlank(field, () => mc(page), before)
      await field.press('Enter')
      await expect(field).toHaveValue(shown)
      expect(await mc(page), `field ${i} after Enter`).toEqual(before)
    }

    // a valid number is set on confirm, by the old range rules
    await fields.nth(0).fill('0')
    expect(await mc(page)).toEqual(before)
    await fields.nth(0).press('Enter')
    expect((await mc(page)).runs).toBe(1)
    await expect(fields.nth(0)).toHaveValue('1')
    await fields.nth(1).fill('2.7')
    await fields.nth(1).blur()
    expect((await mc(page)).steps).toBe(2)
    // #863 (Lumi, 2026-12-11, D1) — the Base seed takes the PlayBar Seed's rule (SEMANTICS-B1.md §B1.3): an
    // integer wraps into uint32 (-3 was clamped to 0 before), a fraction is refused and the seed kept
    await fields.nth(2).fill('-3')
    await fields.nth(2).press('Enter')
    expect((await mc(page)).baseSeed).toBe(4294967293)
    await expect(fields.nth(2)).toHaveValue('4294967293')
    await fields.nth(2).fill('2.7')
    await fields.nth(2).press('Enter')
    expect((await mc(page)).baseSeed).toBe(4294967293)
    await expect(fields.nth(2)).toHaveValue('4294967293')
  })
})

// #615 item 2 — a field that allows a blank (Pool capacity: blank = unlimited;
// a Parameter's Min, Max and Step) stores its value as you type. A number input
// reports a half-typed `-` or `1e` as an empty value, the same as a blank, so
// typing a minus cleared the capacity to unlimited, saved it and reset the run,
// and it stayed so when `-5` was refused. The browser tells them apart
// (`validity.badInput`, measured true for `-` and `1e`, false for a real blank):
// a half-typed number is now an edit in progress — nothing stored, the hint
// shown, the stored value shown again on leaving. A real blank still clears.
test.describe('a half-typed number in a field that allows a blank is not stored as a blank (#615 item 2)', () => {
  type G = { __loop: { graph: { getState: () => any; setState: (s: unknown) => void }; autosave: { flush: () => void } } }
  const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })

  async function scene(page: Page): Promise<string> {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readFileSync(new URL('../examples/state-verification.json', import.meta.url), 'utf8'))
    await page.evaluate(() => (window as unknown as G).__loop.graph.getState().addNodeAt('parameter', { x: 900, y: 600 }))
    return page.evaluate(() => (window as unknown as G).__loop.graph.getState().nodes.at(-1).id as string)
  }
  /** the stored value, what the autosave wrote, and the run's step */
  const state = (page: Page, node: string, key: string) =>
    page.evaluate(
      ({ node, key }) => {
        const l = (window as unknown as G).__loop
        l.autosave.flush()
        const d = l.graph.getState().nodes.find((n: { id: string }) => n.id === node).data
        const rec = JSON.parse(localStorage.getItem('loop-studio:graph:v1') ?? 'null')
        const saved = rec?.nodes?.find((n: { id: string }) => n.id === node)?.data
        return { stored: d[key] ?? null, saved: saved?.[key] ?? null, step: (window as unknown as { __loop: { sim: { getState: () => { stepIndex: number } } } }).__loop.sim.getState().stepIndex }
      },
      { node, key },
    )
  const select = (page: Page, id: string) => page.evaluate((id) => (window as unknown as G).__loop.graph.setState({ selectedNodeId: id, selectedEdgeId: null }), id)

  /** set `start`, take one step of the run, then type `keys` after select-all */
  async function typeOver(page: Page, node: string, label: string, start: string, keys: string[]) {
    await select(page, node)
    const f = field(page, label)
    await f.fill(start)
    await f.press('Tab')
    await stepOnce(page)
    // the run's step just before typing (a repeated start value resets nothing)
    const stepBefore = await page.evaluate(() => (window as unknown as { __loop: { sim: { getState: () => { stepIndex: number } } } }).__loop.sim.getState().stepIndex)
    // held as an element: an invalid hint joins the field's accessible name
    const el = (await f.elementHandle())!
    await el.click()
    await el.press('Control+a')
    for (const k of keys) await el.press(k)
    return { el, stepBefore }
  }

  const BLANK_ALLOWED = [
    ['Pool capacity', 'buffer', 'Capacity (blank = unlimited)', 'capacity', '10'],
    ['Parameter Min', 'PARAM', 'Min (advisory)', 'min', '2'],
    ['Parameter Max', 'PARAM', 'Max (advisory)', 'max', '50'],
    ['Parameter Step', 'PARAM', 'Step (advisory)', 'step', '5'],
  ] as const

  for (const [name, nodeKey, label, key, start] of BLANK_ALLOWED) {
    test(`${name}: \`-\` and \`1e\` store nothing, keep the run, show the hint, and show the value again on leaving; a real blank still clears`, async ({ page }) => {
      const pid = await scene(page)
      const node = nodeKey === 'PARAM' ? pid : nodeKey
      // `-`: nothing stored, the run kept. `1e`: the `1` on the way is a valid
      // number and is stored as you type (as in every such field, the controls
      // too); the `e` must not then clear it.
      for (const [input, keys, value, runKept, shown] of [
        ['-', ['Minus'], Number(start), true, start],
        ['1e', ['1', 'e'], 1, false, '1'],
      ] as const) {
        const { el, stepBefore } = await typeOver(page, node, label, start, [...keys])
        const kept = { stored: value, saved: value, step: runKept ? stepBefore : 0 }
        expect.soft(await state(page, node, key), `${input}: typing`).toEqual(kept)
        expect.soft(await el.getAttribute('aria-invalid'), `${input}: the field says it is not a number yet`).toBe('true')
        // the visible hint: capacity's own rule; Min, Max and Step any finite number (#615 follow-up)
        await expect.soft(page.getByText(key === 'capacity' ? 'Enter a number that is 0 or greater.' : 'Enter a finite number.'), `${input}: the hint`).toBeVisible()
        await el.press('Tab')
        expect.soft(await el.inputValue(), `${input}: on leaving, the stored value again`).toBe(shown)
        expect(await state(page, node, key), `${input}: after leaving`).toEqual(kept)
      }
      // control: a real blank still clears (and, being a change, resets the run)
      const { el } = await typeOver(page, node, label, start, ['Backspace'])
      await el.press('Tab')
      expect(await state(page, node, key)).toEqual({ stored: null, saved: null, step: 0 })
    })
  }

  test('controls — Pool starting amount and Parameter value (no blank): `-` and a blank store nothing, as before', async ({ page }) => {
    const pid = await scene(page)
    for (const [node, label, key, start] of [['buffer', 'Starting amount', 'initial', '7'], [pid, 'Value', 'value', '4']] as const) {
      for (const keys of [['Minus'], ['Backspace']]) {
        const { el, stepBefore } = await typeOver(page, node, label, start, keys)
        expect.soft(await state(page, node, key)).toEqual({ stored: Number(start), saved: Number(start), step: stepBefore })
        await el.press('Tab')
        expect(await el.inputValue()).toBe(start)
      }
    }
  })
})

// #615 item 1, the trigger delay — the field stored `Number(v)` on every key:
// a `-` removed the delay as a blank does, `-2` and `1.5` were stored and saved,
// and every key reset the run. It now takes the draft rule of the other number
// fields: a real blank removes the delay, only a whole number ≥ 0 is stored,
// and anything else is a draft that stores nothing, with the "not allowed"
// hint shown for it. A value already stored invalid (a file) keeps the
// engine's own 0 + diagnostic.
test.describe('the trigger delay stores only a whole number ≥ 0, or a blank (#615 item 1)', () => {
  type G = { __loop: { graph: { getState: () => any; setState: (s: unknown) => void }; autosave: { flush: () => void }; sim: { getState: () => { stepIndex: number } } } }
  const OK = 'delivered at (fired + delay + 1); 0 means the next step.'
  // the rule alone: right for a draft that is never stored and for a value
  // already stored invalid in a file
  const BAD = 'use a whole number ≥ 0.'
  const delay = (page: Page) => page.getByRole('spinbutton', { name: /^Delay — steps before the pulse is delivered/ })
  /** the stored delay ('removed' when the key is gone or undefined), the autosaved one, the run */
  const state = (page: Page) =>
    page.evaluate(() => {
      const l = (window as unknown as G).__loop
      l.autosave.flush()
      const g = l.graph.getState()
      const d = g.edges.find((e: { id: string }) => e.id === 't_pd_a').data
      const rec = JSON.parse(localStorage.getItem('loop-studio:graph:v1') ?? 'null')
      const sd = rec?.edges?.find((e: { id: string }) => e.id === 't_pd_a')?.data
      return { stored: d.delay ?? 'removed', saved: sd?.delay ?? 'removed', rev: g.simulationRev as number, step: l.sim.getState().stepIndex }
    })

  /** delay 2, one step taken, then `keys` typed after select-all; the state before typing */
  async function typeOver(page: Page, keys: string[]) {
    await page.evaluate(() => (window as unknown as G).__loop.graph.setState({ selectedEdgeId: 't_pd_a', selectedNodeId: null }))
    const f = delay(page)
    await f.fill('2')
    await f.press('Tab')
    await expect.poll(async () => (await state(page)).stored).toBe(2)
    await stepOnce(page)
    const before = await state(page)
    const el = (await f.elementHandle())!
    await el.click()
    await el.press('Control+a')
    for (const k of keys) await el.press(k)
    return { el, before }
  }
  const hintNow = (page: Page) => page.locator('.field__hint').filter({ hasText: /delivered at|use a whole number/ }).first()

  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, readFileSync(new URL('../examples/state-verification.json', import.meta.url), 'utf8'))
  })

  for (const [name, keys] of [['-', ['Minus']], ['-2', ['Minus', '2']]] as const) {
    test(`\`${name}\` on a delay of 2 stores nothing, keeps the autosave and the run, and shows the hint for it`, async ({ page }) => {
      const { el, before } = await typeOver(page, [...keys])
      expect.soft(await state(page), 'while typing').toEqual(before)
      expect.soft(await el.getAttribute('aria-invalid')).toBe('true')
      await expect.soft(hintNow(page)).toHaveText(BAD)
      await el.press('Tab')
      expect.soft(await el.inputValue(), 'on leaving, the stored delay again').toBe('2')
      await expect.soft(hintNow(page)).toHaveText(OK)
      expect(await state(page), 'after leaving').toEqual(before)
    })
  }

  test('`1.5`: the `1` on the way is stored (and resets the run); the `.` and the `5` change nothing more', async ({ page }) => {
    const { el, before } = await typeOver(page, ['1'])
    const afterOne = await state(page)
    expect(afterOne).toEqual({ stored: 1, saved: 1, rev: before.rev + 1, step: 0 })
    for (const k of ['Period', '5']) {
      await el.press(k)
      expect.soft(await state(page), `after ${k}`).toEqual(afterOne)
    }
    expect.soft(await el.getAttribute('aria-invalid'), '1.5 is not a whole number').toBe('true')
    await expect.soft(hintNow(page)).toHaveText(BAD)
    await el.press('Tab')
    expect.soft(await el.inputValue()).toBe('1')
    expect(await state(page), 'after leaving: 1.5 was never stored').toEqual(afterOne)
  })

  test('controls: a real blank removes the delay and `3` is stored, both resetting the run, as before', async ({ page }) => {
    const blank = await typeOver(page, ['Backspace'])
    await blank.el.press('Tab')
    expect(await state(page)).toMatchObject({ stored: 'removed', saved: 'removed', step: 0 })
    await expect(hintNow(page)).toHaveText(OK)
    const three = await typeOver(page, ['3'])
    expect(await state(page)).toMatchObject({ stored: 3, saved: 3, step: 0 })
    await three.el.press('Tab')
    await expect(hintNow(page)).toHaveText(OK)
  })

  test('a delay already stored invalid in a file is shown as it is, with the hint, and the engine still runs it as 0 with its diagnostic', async ({ page }) => {
    const doc = JSON.parse(readFileSync(new URL('../examples/state-verification.json', import.meta.url), 'utf8'))
    doc.edges.find((e: { id: string }) => e.id === 't_pd_a').data.delay = -2
    await importGraph(page, JSON.stringify(doc))
    await page.evaluate(() => (window as unknown as G).__loop.graph.setState({ selectedEdgeId: 't_pd_a', selectedNodeId: null }))
    await expect(delay(page)).toHaveValue('-2')
    await expect(delay(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(hintNow(page)).toHaveText(BAD)
    await page.getByRole('button', { name: 'Advance one step' }).click()
    await expect(page.getByTestId('run-diagnostics')).toContainText('State edge "t_pd_a" delay -2 is not an integer ≥ 0; treated as 0.')
  })
})

// #615 follow-up — a Parameter's Value, Min, Max and Step take any finite
// number. A draft that is not one (`-`, `1e`, an overflow such as `1e400`)
// was marked with aria-invalid only, and `-` typed into an EMPTY Min, Max or
// Step was not marked at all: the number input reports '' before and after,
// so no change event reached the field. Each now shows "Enter a finite
// number." inside the field with aria-invalid while the draft is not a
// number, and drops both for a number, an allowed blank (Min, Max, Step) or on
// leaving. A blank Value is still not allowed. Nothing invalid is stored.
test.describe('a Parameter’s Value, Min, Max and Step say when the draft is not a finite number (#615)', () => {
  type G = { __loop: { graph: { getState: () => any }; autosave: { flush: () => void } } }
  const HINT = 'Enter a finite number.'
  const GRAPH = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'p', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'Rate', value: 5 } },
      { id: 'pool', type: 'pool', position: { x: 300, y: 0 }, data: { kind: 'pool', label: 'Stock', activation: 'passive', initial: 1, capacity: 10, mode: 'pullAny' } },
    ],
    edges: [],
  })
  async function scene(page: Page, id: string) {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, GRAPH)
    await keepPanelDetailsOpen(page)
    await page.locator(`.react-flow__node[data-id="${id}"]`).click()
  }
  // the Inspector's field; its name gains the hint while it shows, so match the start
  const input = (page: Page, name: RegExp) => page.locator('.inspector').getByRole('spinbutton', { name })
  // `has` is matched inside each label, so the inner locator starts from the page, not `.inspector`
  const hintOf = (page: Page, name: RegExp) => page.locator('.inspector label.field').filter({ has: page.getByRole('spinbutton', { name }) }).locator('.field__hint--bad')
  const stored = (page: Page, id: string, key: string) =>
    page.evaluate(
      ([i, k]) => {
        const l = (window as unknown as G).__loop
        l.autosave.flush()
        return l.graph.getState().nodes.find((n: { id: string }) => n.id === i).data[k] ?? null
      },
      [id, key] as const,
    )
  /** select all, then press `keys` one at a time */
  async function over(page: Page, name: RegExp, keys: string[]) {
    await input(page, name).click()
    await input(page, name).press('Control+a')
    for (const k of keys) await input(page, name).press(k)
  }
  async function expectMarked(page: Page, name: RegExp, hint: string, label: string) {
    await expect(input(page, name), `${label}: aria-invalid`).toHaveAttribute('aria-invalid', 'true')
    await expect(hintOf(page, name), `${label}: the hint`).toHaveText(hint)
  }
  async function expectClear(page: Page, name: RegExp, label: string) {
    await expect(input(page, name), `${label}: no aria-invalid`).not.toHaveAttribute('aria-invalid', 'true')
    await expect(hintOf(page, name), `${label}: no hint`).toHaveCount(0)
  }

  const FIELDS = [
    ['Value', /^Value/, 'value', false],
    ['Min', /^Min \(advisory\)/, 'min', true],
    ['Max', /^Max \(advisory\)/, 'max', true],
    ['Step', /^Step \(advisory\)/, 'step', true],
  ] as const

  for (const [title, name, key, blankAllowed] of FIELDS) {
    test(`${title}: \`-\`, \`1e\` and \`1e400\` show the hint; a number, ${blankAllowed ? 'a blank' : 'leaving'} and leaving clear it; nothing invalid is stored`, async ({ page }) => {
      await scene(page, 'p')
      // a stored start value
      await over(page, name, ['4', 'Tab'])
      expect(await stored(page, 'p', key)).toBe(4)

      // `-` → marked; then `3` makes `-3`, a number → cleared and stored
      await over(page, name, ['Minus'])
      await expectMarked(page, name, HINT, '`-`')
      expect(await stored(page, 'p', key)).toBe(4)
      await input(page, name).press('3')
      await expectClear(page, name, '`-3`')
      expect(await stored(page, 'p', key)).toBe(-3)

      // `1e` → marked (the `1` on the way is a number and is stored); leaving clears it
      await over(page, name, ['1', 'e'])
      await expectMarked(page, name, HINT, '`1e`')
      expect(await stored(page, 'p', key)).toBe(1)
      await input(page, name).press('Tab')
      await expectClear(page, name, '`1e`, left')
      await expect(input(page, name)).toHaveValue('1')

      // `1e400` → marked (an overflow); Backspace to `1e40`, a number → cleared
      await over(page, name, [...'1e400'])
      await expectMarked(page, name, HINT, '`1e400`')
      expect(await stored(page, 'p', key)).toBe(1e40)
      await input(page, name).press('Backspace')
      await expectClear(page, name, '`1e40`')

      // `-` then Backspace → a real blank
      await over(page, name, ['Minus'])
      await expectMarked(page, name, HINT, '`-` again')
      await input(page, name).press('Backspace')
      if (blankAllowed) {
        await expectClear(page, name, 'a blank (allowed)')
        expect(await stored(page, 'p', key)).toBeNull()
      } else {
        await expectMarked(page, name, HINT, 'a blank (not allowed)')
        expect(await stored(page, 'p', key)).toBe(1e40)
        await input(page, name).press('Tab')
        await expectClear(page, name, 'a blank, left')
        await expect(input(page, name)).toHaveValue('1e+40')
      }
    })
  }

  for (const [title, name, key] of FIELDS.filter((f) => f[3])) {
    test(`${title}: \`-\` typed into the empty field is marked too; leaving clears it`, async ({ page }) => {
      await scene(page, 'p')
      await expect(input(page, name)).toHaveValue('')
      await input(page, name).click()
      await input(page, name).press('Minus')
      await expectMarked(page, name, HINT, '`-` into the empty field')
      expect(await stored(page, 'p', key)).toBeNull()
      await input(page, name).press('Tab')
      await expectClear(page, name, 'left')
      await expect(input(page, name)).toHaveValue('')
      expect(await stored(page, 'p', key)).toBeNull()
    })
  }

  test('control: Pool capacity keeps its own hint and storing rule', async ({ page }) => {
    await scene(page, 'pool')
    const cap = /^Capacity/
    const CAP_HINT = 'Enter a number that is 0 or greater.'
    await over(page, cap, ['Minus'])
    await expectMarked(page, cap, CAP_HINT, '`-`')
    await input(page, cap).press('3')
    await expectMarked(page, cap, CAP_HINT, '`-3`')
    expect(await stored(page, 'pool', 'capacity')).toBe(10)
    await input(page, cap).press('Tab')
    await expectClear(page, cap, 'left')
    await expect(input(page, cap)).toHaveValue('10')
    await over(page, cap, ['Backspace'])
    await expectClear(page, cap, 'a blank (unlimited)')
    expect(await stored(page, 'pool', 'capacity')).toBeNull()
  })
})
