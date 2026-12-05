import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { openInputsTab } from './support/workbenchMenus'

// #782 — the Kinds panel's Units field lost or changed what was typed without a word:
// A  a text with some parts the §M4-1 read cannot take stored the rest and dropped those parts;
// B  a non-blank text with nothing readable removed every stored unit, as a blank does;
// C  the field's 32-character limit (meant for one unit name, not the list) cut a list or a
//    factor while typing or pasting, and a longer list read from a file could not be edited.
// Now (Lumi): a text with any unreadable part is not stored; its draft stays with an error
// naming those parts, shown once the edit is confirmed (the accent Hex's rule); only a blank
// clears; the list has no length limit (the 32-byte limit stays per unit name, and on the
// Base unit field). Each case below failed on main 03309732.

type Bridge = { __loop: Record<string, { getState: () => any }> }
type Decl = { name: string; factor: string; per?: string }
const KIND = { name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }
const doc = (kind: object) =>
  JSON.stringify({
    schema: 'loop-studio/graph/5',
    version: 1,
    nodes: [{ id: 'tank', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', activation: 'passive', initial: 5, capacity: null, mode: 'pullAny', resourceType: 'water' } }],
    edges: [],
    kinds: [kind],
    time: { step: { value: 1, unit: 'h' } },
  })
const units = (page: Page) => page.getByLabel('Units of water')
const error = (page: Page) => page.locator('.mp-row__unread')
const parts = (page: Page) => error(page).locator('.mp-row__unread-part')
const water = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    const k = g.kinds.find((x: { name: string }) => x.name === 'water')
    return { units: (k?.units ?? null) as Decl[] | null, rateUnits: (k?.rateUnits ?? null) as Decl[] | null, past: g.past.length as number }
  })
const focused = (page: Page) => units(page).evaluate((el) => el === document.activeElement)

async function kinds(page: Page, kind: object = KIND) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, doc(kind))
  const panel = page.locator('#wb-panel-left')
  if (!(await panel.isVisible())) await page.locator('#wb-toggle-left').click()
  await expect(panel).toBeVisible()
  await openInputsTab(page)
  if (!(await units(page).isVisible())) await page.getByRole('button', { name: 'Expand the Kinds panel' }).click()
  await expect(units(page)).toBeVisible()
}

/** type a text, leave the field with Tab, and expect it kept unstored with these parts named */
async function expectKept(page: Page, text: string, unread: string[]) {
  const before = await water(page)
  await units(page).fill(text)
  await units(page).press('Tab')
  await expect(parts(page)).toHaveText(unread)
  await expect(error(page)).toContainText('Not saved')
  await expect(units(page)).toHaveValue(text)
  await expect(units(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(units(page)).toHaveAttribute('aria-describedby', (await error(page).getAttribute('id')) ?? '')
  expect(await water(page)).toEqual(before)
}

test.describe('A: some parts unreadable', () => {
  for (const [id, text, unread] of [
    ['a bad factor', 'CMH=1/h, L=0.001, mL=abc', ['mL=abc']],
    ['no =', 'CMH=1/h, L=0.001, mL 0.000001', ['mL 0.000001']],
    ['a per that is not a time', 'CMH=1/h, L=0.001, MW=1000/week', ['MW=1000/week']],
    ['the base unit’s name', 'CMH=1/h, L=0.001, m³=1', ['m³=1']],
    ['a name taken earlier', 'CMH=1/h, L=0.001, L=2', ['L=2']],
    ['a factor out of range', 'CMH=1/h, L=0.001, T=1e20', ['T=1e20']],
    // the commas split a decimal comma, and both pieces are named
    ['a decimal comma', 'CMH=1/h, L=0,001', ['L=0', '001']],
  ] as const) {
    test(`${id}: nothing is stored, the draft stays, the unreadable parts are named`, async ({ page }) => {
      await kinds(page)
      await expectKept(page, text, [...unread])
    })
  }

  test('Enter keeps the draft and the focus; typing hides the error; a readable text is stored on Enter, which leaves the field', async ({ page }) => {
    await kinds(page)
    await units(page).fill('CMH=1/h, L=0.001, mL=abc')
    await expect(error(page)).toHaveCount(0) // never while typing
    await units(page).press('Enter')
    await expect(parts(page)).toHaveText(['mL=abc'])
    expect(await focused(page)).toBe(true)
    await units(page).press('Backspace')
    await expect(error(page)).toHaveCount(0)
    await expect(units(page)).not.toHaveAttribute('aria-invalid', 'true')
    await units(page).fill('CMH=1/h, L=0.001, mL=0.000001')
    await units(page).press('Enter')
    await expect.poll(async () => (await water(page)).units).toEqual([{ name: 'L', factor: '0.001' }, { name: 'mL', factor: '0.000001' }])
    expect((await water(page)).rateUnits).toEqual([{ name: 'CMH', factor: '1', per: 'h' }])
    expect(await focused(page)).toBe(false)
    await expect(error(page)).toHaveCount(0)
  })

  test('Escape drops the kept draft and its error; the stored units show', async ({ page }) => {
    await kinds(page)
    await units(page).fill('CMH=1/h, L=0,001')
    await units(page).press('Enter')
    await expect(parts(page)).toHaveText(['L=0', '001'])
    await units(page).press('Escape')
    await expect(error(page)).toHaveCount(0)
    await expect(units(page)).toHaveValue('CMH=1/h')
  })

  test('the field going away drops the kept draft and stores nothing (DF2 item 6)', async ({ page }) => {
    await kinds(page)
    const before = await water(page)
    await units(page).fill('CMH=1/h, mL=abc')
    await units(page).press('Tab')
    await expect(parts(page)).toHaveText(['mL=abc'])
    await page.getByRole('button', { name: 'Collapse the Kinds panel' }).click()
    await expect(units(page)).toBeHidden()
    await page.getByRole('button', { name: 'Expand the Kinds panel' }).click()
    await expect(units(page)).toHaveValue('CMH=1/h')
    await expect(error(page)).toHaveCount(0)
    expect(await water(page)).toEqual(before)
  })
})

test.describe('B: nothing readable keeps the stored units; only a blank clears', () => {
  for (const text of ['abc', 'x=1.2345678901234567', 'L=abc']) {
    test(`${JSON.stringify(text)}: CMH stays, the draft stays`, async ({ page }) => {
      await kinds(page)
      await expectKept(page, text, [text])
    })
  }

  // commas were typed, not left blank (Lumi, #810 review): kept and named, never a clear
  for (const [text, unread] of [
    [',', ','],
    [' , ', ','],
  ] as const) {
    test(`commas only ${JSON.stringify(text)}: CMH stays, the draft stays`, async ({ page }) => {
      await kinds(page)
      await expectKept(page, text, [unread])
    })
  }

  for (const [id, text] of [
    ['a blank', ''],
    ['spaces only', '   '],
  ] as const) {
    test(`${id} clears the units (as before), with no error`, async ({ page }) => {
      await kinds(page)
      await units(page).fill(text)
      await units(page).press('Tab')
      await expect.poll(async () => (await water(page)).rateUnits).toBe(null)
      expect((await water(page)).units).toBe(null)
      await expect(error(page)).toHaveCount(0)
    })
  }
})

test.describe('C: no length limit on the list', () => {
  const LIST_38 = 'CMH=1/h, L=0.001, mL=0.000001, kL=1000'
  const LIST_33 = 'CMH=1/h, L=0.001, mL=0.0000012345'

  test('the Units field has no maxlength; the Base unit keeps its 32', async ({ page }) => {
    await kinds(page)
    expect(await units(page).getAttribute('maxlength')).toBe(null)
    expect(await page.getByLabel('Base unit of water').getAttribute('maxlength')).toBe('32')
  })

  test('a 38-character list typed key by key is stored whole', async ({ page }) => {
    await kinds(page)
    await units(page).click()
    await units(page).press('Control+a')
    await units(page).press('Delete')
    await units(page).pressSequentially(LIST_38)
    await expect(units(page)).toHaveValue(LIST_38)
    await units(page).press('Tab')
    await expect.poll(async () => (await water(page)).units).toEqual([
      { name: 'L', factor: '0.001' },
      { name: 'mL', factor: '0.000001' },
      { name: 'kL', factor: '1000' },
    ])
  })

  test('a 38-character list pasted is stored whole', async ({ page, context }) => {
    await kinds(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate((t) => navigator.clipboard.writeText(t), LIST_38)
    await units(page).click()
    await units(page).press('Control+a')
    await units(page).press('Control+v')
    await expect(units(page)).toHaveValue(LIST_38)
    await units(page).press('Tab')
    await expect.poll(async () => (await water(page)).units?.map((u) => u.name)).toEqual(['L', 'mL', 'kL'])
  })

  test('a 33-character list keeps its last digit: the factor stored is the one typed', async ({ page }) => {
    await kinds(page)
    await units(page).fill(LIST_33)
    await expect(units(page)).toHaveValue(LIST_33)
    await units(page).press('Tab')
    await expect.poll(async () => (await water(page)).units).toEqual([
      { name: 'L', factor: '0.001' },
      { name: 'mL', factor: '0.0000012345' },
    ])
  })

  test('a list over 32 characters read from a file can be extended and corrected', async ({ page }) => {
    await kinds(page, { ...KIND, units: [{ name: 'L', factor: '0.001' }, { name: 'mL', factor: '0.000001' }, { name: 'kL', factor: '1000' }] })
    await expect(units(page)).toHaveValue('L=0.001, mL=0.000001, kL=1000, CMH=1/h')
    await units(page).click()
    await units(page).press('End')
    await units(page).pressSequentially(', g=1')
    await expect(units(page)).toHaveValue('L=0.001, mL=0.000001, kL=1000, CMH=1/h, g=1')
    await units(page).press('Tab')
    await expect.poll(async () => (await water(page)).units?.map((u) => u.name)).toEqual(['L', 'mL', 'kL', 'g'])
    // one character of the stored text changed (it shows the amount units first): CMH per hour becomes per day
    await expect(units(page)).toHaveValue('L=0.001, mL=0.000001, kL=1000, g=1, CMH=1/h')
    await units(page).click()
    await units(page).press('End')
    await units(page).press('Backspace')
    await units(page).pressSequentially('d')
    await expect(units(page)).toHaveValue('L=0.001, mL=0.000001, kL=1000, g=1, CMH=1/d')
    await units(page).press('Tab')
    await expect.poll(async () => (await water(page)).rateUnits).toEqual([{ name: 'CMH', factor: '1', per: 'd' }])
    expect((await water(page)).units?.map((u) => u.name)).toEqual(['L', 'mL', 'kL', 'g'])
  })
})
