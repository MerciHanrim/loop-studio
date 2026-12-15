// #898 step 2 (Lumi, 2026-12-15: S1, P, R) — an error in a panel (the left panel, the Inspector, the analysis area's
// chart or its run row) after the diagram opened: the panel is replaced in place by a line with Try again, the page
// stays, and it stops saving as after a root error. One notice at the top says so, with Save a copy and Reload; Try
// again that draws the panel again does not start saving again. An error in a panel before the diagram opened goes to
// the root's error screen and the tab's recovery screen, as before.
//
// The errors come from the development-only probe (`src/dev/crashProbe.tsx`, drawn inside each panel's boundary),
// and once from a value only the run row draws: a phase whose name is an object, put straight into the store (no
// reader or UI path makes one). That value is the case that showed why: with saving left on, the next save wrote it
// into the work record.
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, openApp, test, waitForAppReady } from './support/loop'

const WORK_KEY = 'loop-studio:graph:v1'
const DID_NOT_OPEN = 'loop-studio:did-not-open'
const DOC = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  layoutVersion: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
    { id: 'tank', type: 'pool', position: { x: 240, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 1 } },
  ],
  edges: [{ id: 'feed', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }],
})

const notice = (page: Page) => page.locator('[data-panel-error-notice]')
const line = (page: Page, place: string) => page.locator(`[data-panel-error="${place}"]`)
const crashScreen = (page: Page) => page.locator('[data-crash]')
const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const labelIn = (text: string | null, id: string): unknown =>
  text === null ? null : (JSON.parse(text).nodes as { id: string; data: { label: unknown } }[]).find((n) => n.id === id)?.data.label
const act = (page: Page, code: string) => page.evaluate((c) => new Function('__loop', c)((window as unknown as { __loop: unknown }).__loop), code)

/** put `text` into the work record once, before the first load of this tab */
async function seedRecord(page: Page, text: string): Promise<void> {
  await page.addInitScript(
    ([k, v]) => {
      try {
        if (sessionStorage.getItem('__record_seeded')) return
        sessionStorage.setItem('__record_seeded', '1')
        localStorage.setItem(k, v)
      } catch {
        /* ignore */
      }
    },
    [WORK_KEY, text] as const,
  )
}

/** the console lines a caught error makes (React's report of it): checked, then cleared from the fixture */
function expectOnlyTheError(errors: string[], says: RegExp): void {
  expect(errors.length, 'the error was reported').toBeGreaterThan(0)
  expect(errors.filter((e) => !says.test(e) && !/error boundary|The above error occurred|PanelBoundary|AppErrorBoundary/i.test(e))).toEqual([])
  errors.length = 0
}

/** rename the Pool through the store and wait for its save to land */
async function savedRename(page: Page, name: string): Promise<string> {
  await act(page, `__loop.graph.getState().updateNodeData('tank', { label: ${JSON.stringify(name)} })`)
  await expect.poll(async () => labelIn(await record(page), 'tank')).toBe(name)
  return (await record(page))!
}

/** an edit, then three times the debounce: the record is still `saved`, byte for byte */
async function editIsNotSaved(page: Page, saved: string, name: string): Promise<void> {
  await act(page, `__loop.graph.getState().updateNodeData('tank', { label: ${JSON.stringify(name)} })`)
  await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText(name)
  await page.waitForTimeout(1200)
  expect(await record(page)).toBe(saved)
}

test.describe('#898 step 2 — an error in a panel after the diagram opened', () => {
  test.skip(({ isMobile }) => isMobile, 'the left panel, the desktop Inspector and the run row are desktop parts')

  test('control: no error, no line, no notice; an edit is saved', async ({ page }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await savedRename(page, 'Edited')
    await expect(page.locator('[data-panel-error]')).toHaveCount(0)
    await expect(notice(page)).toHaveCount(0)
  })

  test('a phase named by an object: the run row gives way to the line, the chart stays; the record stays as saved, byte for byte, through the waiting save, a later edit and pagehide', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    // the value and an edit in one task: the edit's save is still waiting on the debounce when the run row fails
    await act(page, `__loop.graph.getState().updateNodeData('tank', { label: 'Pending' }); __loop.graph.setState({ phases: [{ id: 'p1', label: {}, from: 1, to: 5 }] })`)
    await expect(line(page, 'playbar')).toBeVisible()
    expectOnlyTheError(errors, /Objects are not valid as a React child/)
    await expect(page.locator('.timeline .pstrip')).toHaveCount(0)
    await expect(page.locator('.timeline .timeline__plot')).toBeVisible()
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('Pending')
    await expect(notice(page)).toHaveCount(1)
    await expect(notice(page)).toContainText('nothing more is saved in this browser from this page')
    await expect(crashScreen(page)).toHaveCount(0)

    await page.waitForTimeout(1200) // three times the debounce
    expect(await record(page)).toBe(saved)
    await editIsNotSaved(page, saved, 'After')

    // pagehide (the page's flush) and the next start: the diagram as last saved, with no phase, and no notice
    await openApp(page)
    expect(await record(page)).toBe(saved)
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('Edited')
    await expect(notice(page)).toHaveCount(0)
    await expect(page.locator('[data-panel-error]')).toHaveCount(0)
  })

  test('a sound document, the Inspector fails: its line in place, the canvas goes on; Save a copy holds an edit made after the error', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    await act(page, `__loop.crash.arm('render', 'inspector')`)
    await expect(line(page, 'inspector')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in inspector/)
    await expect(page.locator('.rightcol')).toBeVisible()
    await expect(notice(page)).toHaveCount(1)
    await editIsNotSaved(page, saved, 'Later')

    const download = page.waitForEvent('download')
    await notice(page).locator('[data-panel-error-action="save-copy"]').click()
    const file = await readFile((await (await download).path())!, 'utf8')
    expect(labelIn(file, 'tank')).toBe('Later')
    expect(await record(page)).toBe(saved)
    await expect(notice(page).locator('[data-panel-error-note]')).toHaveCount(0)
  })

  test('Try again draws the left panel again, and saving stays stopped until a reload; a second panel error adds no second notice', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    await act(page, `__loop.crash.arm('render', 'left')`)
    await expect(line(page, 'left')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in left/)
    await expect(page.locator('.wb-left')).toBeVisible()
    await expect(page.locator('.wb-left .wb-row[data-node="tank"]')).toHaveCount(0)

    // still armed: Try again fails again and stays in its line; the root does not take the page
    await line(page, 'left').locator('[data-panel-error-action="retry"]').click()
    await expect(line(page, 'left')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in left/)
    await expect(crashScreen(page)).toHaveCount(0)

    await act(page, `__loop.crash.disarm()`)
    await line(page, 'left').locator('[data-panel-error-action="retry"]').click()
    await expect(page.locator('.wb-left .wb-row[data-node="tank"]')).toBeVisible()
    await expect(line(page, 'left')).toHaveCount(0)
    await expect(notice(page)).toHaveCount(1)
    await editIsNotSaved(page, saved, 'After retry')

    // a second panel stops: still one notice
    await act(page, `__loop.crash.arm('render', 'inspector')`)
    await expect(line(page, 'inspector')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in inspector/)
    await expect(notice(page)).toHaveCount(1)
    await act(page, `__loop.crash.disarm()`)

    // Reload: saving is back on the next start
    await notice(page).locator('[data-panel-error-action="reload"]').click()
    await waitForAppReady(page)
    expect(await record(page)).toBe(saved)
    await expect(notice(page)).toHaveCount(0)
    await savedRename(page, 'Saved again')
  })

  test('the chart fails: the run row stays with its buttons, the line takes the chart\'s place', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    await act(page, `__loop.crash.arm('render', 'chart')`)
    await expect(line(page, 'chart')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in chart/)
    const area = page.locator('[data-analysis-stopped]')
    await expect(area.locator('.pstrip')).toBeVisible()
    await expect(area.locator('.pstrip button').first()).toBeEnabled()
    await expect(notice(page)).toHaveCount(1)
    await editIsNotSaved(page, saved, 'Later')
  })

  test('Play is paused when a panel stops', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const status = () => page.evaluate(() => (window as unknown as { __loop: { sim: { getState: () => { status: string } } } }).__loop.sim.getState().status)
    await act(page, `__loop.sim.getState().play()`)
    await expect.poll(status).toBe('running')
    await act(page, `__loop.crash.arm('render', 'inspector')`)
    await expect(line(page, 'inspector')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in inspector/)
    await expect.poll(status).toBe('paused')
  })
})

test.describe('#898 step 2 — an error in a panel while the app is first drawn', () => {
  test.skip(({ isMobile }) => isMobile, 'the left panel is a desktop part')

  test('control: it goes to the root error screen, and the next start of the tab to the recovery screen', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await page.goto('/?test-crash=render&test-crash-at=left')
    await expect(crashScreen(page)).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in left/)
    await expect(line(page, 'left')).toHaveCount(0)
    expect(await record(page)).toBe(DOC)
    expect(await page.evaluate((k) => sessionStorage.getItem(k), DID_NOT_OPEN)).toBe('1')

    await page.goto('/')
    const recovery = page.locator('main.recovery').filter({ hasNot: page.locator('[data-crash]') })
    await expect(recovery.locator('h1')).toHaveText('The saved diagram could not be shown')
    expect(await record(page)).toBe(DOC)
  })
})

test.describe('#898 step 2 — a temporary session', () => {
  test.use({ storageMode: 'temporary' })
  test.skip(({ isMobile }) => isMobile, 'the desktop Inspector')

  test('the notice says a reload starts empty; nothing is written to the browser', async ({ page, errors }) => {
    await openApp(page)
    const before = await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))
    await act(page, `__loop.graph.getState().addNodeAt('pool', { x: 0, y: 0 }); __loop.crash.arm('render', 'inspector')`)
    await expect(line(page, 'inspector')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in inspector/)
    await expect(notice(page)).toContainText('A temporary session keeps nothing in this browser')
    await page.waitForTimeout(1200)
    expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))).toBe(before)
  })
})

test.describe('#898 step 2 — the phone\'s Inspector sheet', () => {
  test.skip(({ isMobile }) => !isMobile, 'the sheet is the phone\'s')

  test('the sheet keeps its place and its close; the line\'s Try again can be pressed', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')
    await act(page, `__loop.graph.getState().setSelection('tank', null); __loop.ui.getState().openOverlay('inspector')`)
    const sheet = page.locator('.sheet--inspector')
    await expect(sheet).toBeVisible()

    await act(page, `__loop.crash.arm('render', 'inspector')`)
    await expect(sheet.locator('[data-panel-error="inspector"]')).toBeVisible()
    expectOnlyTheError(errors, /test-crash: a render threw in inspector/)
    await expect(notice(page)).toHaveCount(1)
    expect(await record(page)).toBe(saved)

    await act(page, `__loop.crash.disarm()`)
    await sheet.locator('[data-panel-error-action="retry"]').click()
    await expect(sheet.locator('[data-panel-error]')).toHaveCount(0)
    await expect(sheet.locator('fieldset.inspector-ro')).toBeVisible()
  })
})
