// #898 (Lumi, 2026-12-14: D1–D6) — a render error shows the error screen, not an empty page, and the work record
// keeps what was saved before it: no debounced save, no pagehide flush and no later change writes it again, Play and
// a Monte Carlo batch stop, and an error while the app is first drawn sends the next start of the tab to the
// recovery screen. The error is caused by the development-only probe (`src/dev/crashProbe.tsx`) with a sound
// document. Until #950 two cases used a store value no component can draw, an object as a node's name (the
// Inspector's own action, the case that used to write `{}` over the record); #950 refuses that value where it comes
// in (the reader and `updateNodeData`, e2e/node-label-text.spec.ts), so those two cases now use the probe too and
// keep their checks.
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

const screen = (page: Page) => page.locator('[data-crash]')
const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const labelIn = (text: string | null, id: string): unknown =>
  text === null ? null : (JSON.parse(text).nodes as { id: string; data: { label: unknown } }[]).find((n) => n.id === id)?.data.label
/** #973 — what a record says about the model: node ids, kinds, names, positions and starting amounts; connection ids,
 *  ends, kinds and flows. The defaults a save writes out and the layout of the text are left out. */
const modelOf = (text: string | null): unknown => {
  if (text === null) return null
  const g = JSON.parse(text) as {
    nodes: { id: string; type: string; position: unknown; data: { kind: string; label: unknown; initial?: unknown } }[]
    edges: { id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string; data: { kind: string; flow?: unknown } }[]
  }
  return {
    nodes: g.nodes.map((n) => ({ id: n.id, type: n.type, kind: n.data.kind, label: n.data.label, position: n.position, initial: n.data.initial })),
    edges: g.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, kind: e.data.kind, flow: e.data.flow })),
  }
}
/** #973 — the save a normal start began (DOC is not in the app's own form, so the first save after a start rewrites
 *  it, 400 ms after the first change such as a size measurement) is written now, not at a moment the test races */
const flushSave = (page: Page) => act(page, `__loop.autosave.flush()`)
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

/** the console lines a caught render error makes (React's report of it): checked, then cleared from the fixture */
function expectOnlyTheRenderError(errors: string[], says: RegExp): void {
  expect(errors.length, 'the render error was reported').toBeGreaterThan(0)
  expect(errors.filter((e) => !says.test(e) && !/error boundary|The above error occurred|AppErrorBoundary/i.test(e))).toEqual([])
  errors.length = 0
}

/** rename the Pool through the store and wait for its save to land */
async function savedRename(page: Page, name: string): Promise<string> {
  await act(page, `__loop.graph.getState().updateNodeData('tank', { label: ${JSON.stringify(name)} })`)
  await expect.poll(async () => labelIn(await record(page), 'tank')).toBe(name)
  return (await record(page))!
}

test.describe('#898 — a render error after the app is drawn', () => {
  test('control: an edit is saved, no error screen', async ({ page }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await savedRename(page, 'Edited')
    await expect(screen(page)).toHaveCount(0)
  })

  test('a render error: the error screen, not an empty page; the record keeps the last save, through the waiting save, a later change and pagehide', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    // a change and the error in one task: the change's save is still waiting on the debounce when the page fails
    await act(page, `__loop.graph.getState().updateNodeData('tank', { label: 'Pending' }); __loop.crash.arm('render')`)
    await expect(screen(page)).toBeVisible()
    await expect(screen(page).locator('h1')).toHaveText('Loop Studio stopped because of an error')
    await expect(page.locator('#root')).not.toBeEmpty()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)

    await page.waitForTimeout(1200) // three times the debounce
    expect(await record(page)).toBe(saved)
    await act(page, `__loop.graph.getState().updateNodeData('tank', { label: 'After' })`)
    await page.waitForTimeout(1200)
    expect(await record(page)).toBe(saved)

    // pagehide (the page's flush) and the next start: the diagram as last saved, drawn as usual
    await openApp(page)
    expect(await record(page)).toBe(saved)
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('Edited')
    await expect(screen(page)).toHaveCount(0)
  })

  test('the probe, with a sound document: Save a copy holds the last change the record never got', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    // the change and the error in one task: its save is still waiting on the timer
    await act(page, `__loop.graph.getState().updateNodeData('tank', { label: 'Last' }); __loop.crash.arm('render')`)
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    await page.waitForTimeout(1200)
    expect(await record(page)).toBe(saved)

    const download = page.waitForEvent('download')
    await screen(page).locator('[data-crash-action="save-copy"]').click()
    const file = await readFile((await (await download).path())!, 'utf8')
    expect(labelIn(file, 'tank')).toBe('Last')
    await expect(screen(page)).toBeVisible()
    expect(await record(page)).toBe(saved)
  })

  test('Save a copy that cannot be written out: the screen says so and stays', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await act(page, `URL.createObjectURL = () => { throw new Error('refused') }; __loop.crash.arm('render')`)
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    await screen(page).locator('[data-crash-action="save-copy"]').click()
    await expect(screen(page).locator('[data-crash-note="copy-failed"]')).toHaveText('The document could not be written out as a file.')
    await expect(screen(page).locator('[data-crash-action="reload"]')).toBeVisible()
  })

  test('an effect that throws while Play runs: Play stops, the record keeps the last save', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await flushSave(page) // #973 — the baseline is the record after the start's own save, read before the error
    const saved = await record(page)
    await act(page, `__loop.sim.getState().play()`)
    await expect.poll(() => act(page, `return __loop.sim.getState().status`)).toBe('running')
    await act(page, `__loop.crash.arm('effect')`)
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: an effect threw/)
    expect(await act(page, `return __loop.sim.getState().status`)).not.toBe('running')
    const step = await act(page, `return __loop.sim.getState().step`)
    await page.waitForTimeout(1200)
    expect(await act(page, `return __loop.sim.getState().step`)).toBe(step)
    expect(await record(page)).toBe(saved)
  })

  test('a Monte Carlo batch running at the error is cancelled; nothing is written', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await flushSave(page) // #973 — see the Play case
    const saved = await record(page)
    await act(page, `__loop.mc.getState().setConfig({ baseSeed: 1, runs: 20000, steps: 200, tracked: [] }); void __loop.mc.getState().run()`)
    await expect.poll(() => act(page, `const m = __loop.mc.getState(); return m.status + ' ' + m.message`)).toMatch(/^running/)
    await act(page, `__loop.crash.arm('render')`)
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    await expect.poll(() => act(page, `return __loop.mc.getState().status`)).not.toBe('running')
    const done = await act(page, `return __loop.mc.getState().completedRuns`)
    await page.waitForTimeout(1200)
    expect(await act(page, `return __loop.mc.getState().completedRuns`)).toBe(done)
    expect(await act(page, `return __loop.mc.getState().result === null || __loop.mc.getState().result === undefined`)).toBe(true)
    expect(await record(page)).toBe(saved)
  })

  test('the details: collapsed, named as not sent, and copied', async ({ page, context, errors, browserName }) => {
    test.skip(browserName !== 'chromium', 'clipboard permission is granted in Chromium only')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await seedRecord(page, DOC)
    await openApp(page)
    await act(page, `__loop.crash.arm('render')`)
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    const details = screen(page).locator('details')
    await expect(details).not.toHaveAttribute('open')
    await expect(details.locator('summary')).toHaveText('Error details (not sent anywhere)')
    await details.locator('summary').click()
    await expect(details.locator('[data-crash-details]')).toContainText('test-crash: a render threw')
    await details.locator('[data-crash-action="copy-details"]').click()
    await expect(details.locator('[data-crash-note="copied"]')).toHaveText('Copied.')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('test-crash: a render threw')
  })
})

test.describe('#898 — a render error while the app is first drawn', () => {
  test('the next start of the tab shows the recovery screen; Try again opens the diagram', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await page.goto('/?test-crash=render')
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    expect(await record(page)).toBe(DOC)
    expect(await page.evaluate((k) => sessionStorage.getItem(k), DID_NOT_OPEN)).toBe('1')

    await page.goto('/')
    const recovery = page.locator('main.recovery').filter({ hasNot: page.locator('[data-crash]') })
    await expect(recovery.locator('h1')).toHaveText('The saved diagram could not be shown')
    expect(await page.evaluate((k) => sessionStorage.getItem(k), DID_NOT_OPEN)).toBeNull()
    expect(await record(page)).toBe(DOC)
    await recovery.getByRole('button', { name: 'Try again' }).click()
    await waitForAppReady(page)
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('Tank')
    await savedRename(page, 'Opened again')
  })

  // A sound stored record whose first draw fails, twice: at the start, and again at Try again. Until #950 this used a
  // record with an object as a node's name; #950 makes the reader refuse that record (it goes to the unreadable
  // recovery screen, e2e/node-label-text.spec.ts), so the failure is the probe's. The probe reads `?test-crash=render`
  // on its first draw, and the recovery screen does not draw the app: loaded with that address, the recovery
  // screen's Try again starts the app in place and its first draw throws.
  test('a stored record whose first draw fails: the recovery screen; Download gives the record as stored; Try again shows the error screen again, not an empty page; the record is never written', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await page.goto('/?test-crash=render')
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    expect(await record(page)).toBe(DOC)
    expect(await page.evaluate((k) => sessionStorage.getItem(k), DID_NOT_OPEN)).toBe('1')

    // the next start, with the probe asked for again: the recovery screen (the probe is not drawn on it)
    await page.goto('/?test-crash=render')
    const recovery = page.locator('main.recovery').filter({ hasNot: page.locator('[data-crash]') })
    await expect(recovery.locator('h1')).toHaveText('The saved diagram could not be shown')
    const download = page.waitForEvent('download')
    await recovery.getByRole('button', { name: 'Download the saved diagram' }).click()
    expect(await readFile((await (await download).path())!)).toEqual(Buffer.from(DOC, 'utf8'))
    expect(await record(page)).toBe(DOC)

    await recovery.getByRole('button', { name: 'Try again' }).click()
    await expect(screen(page)).toBeVisible()
    await expect(page.locator('#root')).not.toBeEmpty()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    await page.waitForTimeout(1200) // three times the debounce
    expect(await record(page)).toBe(DOC)

    // the next start: the recovery screen again, with the record as stored
    await page.goto('/')
    await expect(recovery.locator('h1')).toHaveText('The saved diagram could not be shown')
    expect(await record(page)).toBe(DOC)
  })

  test('the note cannot be written: the next start draws the diagram as usual; the page never reloads by itself', async ({ page, errors }) => {
    await page.addInitScript((key) => {
      const orig = Storage.prototype.setItem
      Storage.prototype.setItem = function (k: string, v: string) {
        if (this === sessionStorage && k === key) throw new DOMException('refused', 'SecurityError')
        return orig.call(this, k, v)
      }
    }, DID_NOT_OPEN)
    await seedRecord(page, DOC)
    let loads = 0
    page.on('load', () => loads++)
    await page.goto('/?test-crash=render')
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    await page.waitForTimeout(2000)
    expect(loads).toBe(1)
    await expect(screen(page)).toBeVisible()

    await openApp(page)
    await expect(page.locator('.react-flow__node[data-id="tank"]')).toContainText('Tank')
    // #973 — a normal start, so the app may write the record again in its own form (defaults written out, indented):
    // the model it holds is compared, after that save is written
    await flushSave(page)
    expect(modelOf(await record(page))).toEqual(modelOf(DOC))
  })
})

test.describe('#898 — a temporary session', () => {
  test.use({ storageMode: 'temporary' })
  test('the screen says a reload starts empty; nothing is written to the browser', async ({ page, errors }) => {
    await openApp(page)
    const before = await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))
    await act(page, `__loop.graph.getState().addNodeAt('pool', { x: 0, y: 0 }); __loop.crash.arm('render')`)
    await expect(screen(page)).toBeVisible()
    expectOnlyTheRenderError(errors, /test-crash: a render threw/)
    await expect(screen(page).locator('.gate__lead')).toContainText('A temporary session keeps nothing in this browser')
    await page.waitForTimeout(1200)
    expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))).toBe(before)
    expect(await page.evaluate((k) => sessionStorage.getItem(k), DID_NOT_OPEN)).toBeNull()
  })
})
