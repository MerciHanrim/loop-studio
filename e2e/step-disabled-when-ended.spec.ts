import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { closeMenu, menuRow } from './support/workbenchMenus'

// #883 — once the run has ended, Step is disabled in the run bar, in the phone run bar and in Run ▸ Step:
// nothing follows the end, Replay starts over. When the run ends with focus on Step, focus moves to the
// primary button (Replay) first; focus anywhere else is left alone. Reset and Replay enable Step again.
// Runs under `chromium` (desktop) and `mobile` (390 × 844, touch).

/** Src → P → End; the state line from P opens End once P holds `endAt`, so the run ends at step `endAt` */
const endsAt = (endAt: number, initial = 0) =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
      { id: 'pool', type: 'pool', position: { x: 240, y: 0 }, data: { kind: 'pool', label: 'Pool', activation: 'passive', initial, capacity: null, mode: 'pullAny' } },
      { id: 'end', type: 'end', position: { x: 480, y: 0 }, data: { kind: 'end', label: 'End', activation: 'automatic' } },
    ],
    edges: [
      { id: 'f', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
      { id: 'r', type: 'loop', source: 'pool', target: 'end', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
      { id: 'c', type: 'loop', source: 'pool', target: 'end', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'activator', expr: `>= ${endAt}` } },
    ],
  })
/** Src → P (holding 1) → End: End takes P's unit on the first step, so the run ends at step 1 */
const ENDS_AT_1 = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
    { id: 'p', type: 'pool', position: { x: 220, y: 0 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 1, capacity: null, mode: 'pullAny' } },
    { id: 'fin', type: 'end', position: { x: 440, y: 0 }, data: { kind: 'end', label: 'Fin', activation: 'automatic' } },
  ],
  edges: [
    { id: 'e_sp', type: 'loop', source: 'src', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
    { id: 'e_pf', type: 'loop', source: 'p', target: 'fin', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
  ],
})
/** Src → P, no End: the run never ends */
const NEVER_ENDS = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'Src', activation: 'automatic', mode: 'pushAny' } },
    { id: 'pool', type: 'pool', position: { x: 240, y: 0 }, data: { kind: 'pool', label: 'Pool', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  ],
  edges: [{ id: 'f', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }],
})

type Sim = { __loop: { sim: { getState: () => { status: string; stepIndex: number; commitEpoch: number; advance: () => unknown } } } }
const sim = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as Sim).__loop.sim.getState()
    return { status: s.status, step: s.stepIndex, epoch: s.commitEpoch }
  })
/** the run bar shown at this size: the desktop strip, or the phone's */
const bar = (page: Page, mobile: boolean) => page.locator(mobile ? '.pstrip--mobile' : '.pstrip:not(.pstrip--mobile)').first()
const stepBtn = (page: Page, mobile: boolean) => bar(page, mobile).locator('.pstrip__step-btn')
const primaryBtn = (page: Page, mobile: boolean) => bar(page, mobile).locator('.pb-btn--primary')
/** what holds the keyboard: the run bar's Step, its primary button, the page body, or something else */
const focusIs = (page: Page, mobile: boolean) =>
  page.evaluate((m) => {
    const strip = document.querySelector(m ? '.pstrip--mobile' : '.pstrip:not(.pstrip--mobile)')
    const a = document.activeElement
    if (!a || a === document.body) return 'body'
    if (a === strip?.querySelector('.pstrip__step-btn')) return 'step'
    if (a === strip?.querySelector('.pb-btn--primary')) return 'primary'
    return 'other'
  }, mobile)

async function load(page: Page, graph: string) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, graph)
}

test('a Step press that ends the run disables Step, moves its focus to Replay, and a further press changes nothing', async ({ page, isMobile }) => {
  await load(page, ENDS_AT_1)
  const step = stepBtn(page, isMobile)
  await expect(step).toBeEnabled()
  await step.focus()
  await step.press('Enter')
  await expect.poll(async () => (await sim(page)).status).toBe('ended')
  await expect(step).toBeDisabled()
  await expect(primaryBtn(page, isMobile)).toContainText('Replay')
  expect(await focusIs(page, isMobile), 'focus moved from Step to Replay, not to the page body').toBe('primary')
  const before = await sim(page)
  await step.click({ force: true })
  await page.waitForTimeout(300)
  expect(await sim(page), 'a press on the disabled Step changes nothing').toEqual(before)
  if (!isMobile) await expect(bar(page, false).locator('.pstrip__step-now')).toContainText('ended')
})

test('Reset enables Step again after the end', async ({ page, isMobile }) => {
  await load(page, ENDS_AT_1)
  await stepBtn(page, isMobile).click()
  await expect.poll(async () => (await sim(page)).status).toBe('ended')
  await expect(stepBtn(page, isMobile)).toBeDisabled()
  await bar(page, isMobile).locator('.pstrip__reset').click()
  await expect.poll(async () => (await sim(page)).status).toBe('idle')
  await expect(stepBtn(page, isMobile)).toBeEnabled()
  await stepBtn(page, isMobile).click()
  await expect.poll(async () => (await sim(page)).step, 'Step works again').toBe(1)
})

test('Replay enables Step again: Replay, then Pause before the end, leaves Step enabled', async ({ page, isMobile }) => {
  await load(page, endsAt(400, 0))
  const end = await page.evaluate(() => {
    const s = (window as unknown as Sim).__loop.sim
    for (let i = 0; i < 2000 && s.getState().status !== 'ended'; i++) s.getState().advance()
    return s.getState().status
  })
  expect(end).toBe('ended')
  await expect(stepBtn(page, isMobile)).toBeDisabled()
  await primaryBtn(page, isMobile).click() // Replay: from step 0, playing
  await expect(primaryBtn(page, isMobile)).toContainText('Pause')
  await primaryBtn(page, isMobile).click() // Pause, long before step 400
  await expect.poll(async () => (await sim(page)).status).toBe('paused')
  await expect(stepBtn(page, isMobile)).toBeEnabled()
})

test('control: a run that has not ended keeps Step enabled and the focus on Step', async ({ page, isMobile }) => {
  await load(page, NEVER_ENDS)
  const step = stepBtn(page, isMobile)
  await step.focus()
  for (let i = 1; i <= 3; i++) {
    await step.press('Enter')
    await expect.poll(async () => (await sim(page)).step).toBe(i)
  }
  expect((await sim(page)).status).not.toBe('ended')
  await expect(step).toBeEnabled()
  expect(await focusIs(page, isMobile)).toBe('step')
})

test('an end with the focus elsewhere leaves that focus alone', async ({ page, isMobile }) => {
  await load(page, ENDS_AT_1)
  const reset = bar(page, isMobile).locator('.pstrip__reset')
  await reset.focus()
  await page.evaluate(() => (window as unknown as Sim).__loop.sim.getState().advance())
  await expect.poll(async () => (await sim(page)).status).toBe('ended')
  await expect(stepBtn(page, isMobile)).toBeDisabled()
  await expect(reset).toBeFocused()
})

test('Run ▸ Step is disabled once the run has ended, and its own press keeps the menu rule', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the Run menu is the desktop menu bar')
  // the menu's own close and focus rule, read on a run that does not end (a case #883 leaves as it was)
  await load(page, NEVER_ENDS)
  await (await menuRow(page, 'run', /^Step$/)).click()
  await expect.poll(async () => (await sim(page)).step).toBe(1)
  await page.waitForTimeout(200)
  const menuRule = await focusIs(page, false)
  await importGraph(page, ENDS_AT_1)
  let row = await menuRow(page, 'run', /^Step$/)
  await expect(row).toBeEnabled()
  await row.click()
  await expect.poll(async () => (await sim(page)).status).toBe('ended')
  await page.waitForTimeout(200)
  expect(await focusIs(page, false), 'a menu press that ends the run keeps the menu rule; the run bar does not take the focus').toBe(menuRule)
  row = await menuRow(page, 'run', /^Step$/)
  await expect(row).toBeDisabled()
  await closeMenu(page, 'run')
  await bar(page, false).locator('.pstrip__reset').click()
  row = await menuRow(page, 'run', /^Step$/)
  await expect(row).toBeEnabled()
  await closeMenu(page, 'run')
})
