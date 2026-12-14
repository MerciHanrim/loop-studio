import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { openMonteCarloDialog } from './support/workbenchMenus'

// #887 — a step the engine refuses part-way (here a run rule whose fraction is finite at step 1 and not from
// step 2) fails the Monte Carlo run: no result is stored, the dialog says why once under "Run failed", and a
// previous result stays as it was. Play pauses at the refused step with the diagnostic shown, and Step stays.
// The same graph with a band of 1 is the control: every step is worked out.

const BAD_BAND = '0.' + '0'.repeat(300) + '1'
const doc = (band: string) =>
  JSON.stringify({
    schema: 'loop-studio/graph/6',
    version: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'src', activation: 'automatic', mode: 'pushAny' } },
      { id: 'sig', type: 'pool', position: { x: 320, y: 0 }, data: { kind: 'pool', label: 'sig', activation: 'passive', initial: 17_900_000, capacity: null, mode: 'pullAny' } },
      { id: 'tank', type: 'pool', position: { x: 0, y: 240 }, data: { kind: 'pool', label: 'tank', activation: 'passive', initial: 1e6, capacity: null, mode: 'pullAny' } },
      { id: 'ro', type: 'converter', position: { x: 320, y: 240 }, data: { kind: 'converter', label: 'ro', activation: 'automatic', mode: 'pullAny', run: { tank: 'sig', level: '0', band, side: 'fill' } } },
      { id: 'store', type: 'pool', position: { x: 640, y: 240 }, data: { kind: 'pool', label: 'store', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
    ],
    edges: [
      { id: 'fill', type: 'loop', source: 'src', target: 'sig', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '100000' } },
      { id: 'feed', type: 'loop', source: 'tank', target: 'ro', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '10' } },
      { id: 'out', type: 'loop', source: 'ro', target: 'store', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '10' } },
    ],
  })
// the parallel path relays a Worker's error with its own prefix (as it does #869's)
const REASON = /^(Monte-Carlo worker: )?run 1, step 2: Can't run "ro": its run rule asks for a fraction out of range\. Nothing moved\.$/

type L = {
  __loop: {
    sim: { getState: () => { status: string; stepIndex: number; diagnostics: string[] } }
    mc: { getState: () => { status: string; message: string; errorDetail: string; result: unknown; stale: boolean; setConfig: (c: object) => void } }
  }
}
const mc = (page: Page) =>
  page.evaluate(() => {
    const m = (window as unknown as L).__loop.mc.getState()
    return { status: m.status, message: m.message, errorDetail: m.errorDetail, stale: m.stale, result: m.result == null ? null : JSON.stringify(m.result) }
  })
const sim = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as L).__loop.sim.getState()
    return { status: s.status, step: s.stepIndex, diagnostics: s.diagnostics }
  })
const strip = (page: Page) => page.locator('.pstrip:not(.pstrip--mobile)').first()

async function load(page: Page, band: string) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, doc(band))
  await expect(page.locator('.react-flow__node[data-id="ro"]')).toBeVisible()
}

/** opens the dialog with `steps`, runs, and waits for the run to settle; the dialog stays open */
async function runMc(page: Page, steps: number) {
  await page.evaluate((n) => (window as unknown as L).__loop.mc.getState().setConfig({ runs: 4, steps: n, tracked: ['sig', 'tank', 'store'] }), steps)
  if (!(await page.locator('.mcdlg').isVisible())) await openMonteCarloDialog(page)
  const run = page.locator('.mcdlg').getByRole('button', { name: /^Run/ })
  await expect(run).toBeEnabled()
  await run.click()
  await expect.poll(async () => (await mc(page)).status).not.toBe('running')
}

test('a run refused part-way fails: the dialog says why once, no result is stored, nothing to export', async ({ page }) => {
  await load(page, BAD_BAND)
  await runMc(page, 5)
  const m = await mc(page)
  expect(m).toMatchObject({ status: 'error', message: 'failed', result: null })
  expect(m.errorDetail).toMatch(REASON)
  const failed = page.locator('.mcdlg [data-testid="mc-failed"]')
  await expect(failed).toHaveCount(1)
  await expect(failed.locator('.mcdlg__failed-title')).toHaveText('Run failed')
  await expect(failed.locator('.mcdlg__failed-detail')).toHaveText(REASON)
  await expect(page.locator('.dist')).toHaveCount(0) // no result panel, so no Export
  await expect(strip(page).locator('.pstrip__mc-btn')).toContainText('Run failed')
})

test('a failed run leaves the previous result as it was', async ({ page }) => {
  await load(page, BAD_BAND)
  await runMc(page, 1) // step 1 is worked out: a complete result
  const before = await mc(page)
  expect(before).toMatchObject({ status: 'done', stale: false })
  expect(JSON.parse(before.result!).config.steps).toBe(1)
  await expect(page.locator('.mcdlg [data-testid="mc-failed"]')).toHaveCount(0)

  await runMc(page, 5) // reaches the refused step 2
  const after = await mc(page)
  expect(after).toMatchObject({ status: 'error', stale: false })
  expect(after.errorDetail).toMatch(REASON)
  expect(after.result).toBe(before.result) // not replaced, not merged with the failed run's steps
  await expect(page.locator('.mcdlg [data-testid="mc-failed"] .mcdlg__failed-detail')).toHaveText(REASON)

  // a later run that completes clears the failure note
  await runMc(page, 1)
  expect((await mc(page)).status).toBe('done')
  await expect(page.locator('.mcdlg [data-testid="mc-failed"]')).toHaveCount(0)
})

test('control: the same graph with a band of 1 completes, with no failure note', async ({ page }) => {
  await load(page, '1')
  await runMc(page, 5)
  const m = await mc(page)
  expect(m.status).toBe('done')
  expect(JSON.parse(m.result!).completedRuns).toBe(4)
  await expect(page.locator('.mcdlg [data-testid="mc-failed"]')).toHaveCount(0)
})

test('Play pauses at the refused step with the diagnostic shown, and Step stays available', async ({ page }) => {
  await load(page, BAD_BAND)
  await strip(page).locator('.pb-btn--primary').click() // Play
  await expect.poll(async () => (await sim(page)).status).toBe('paused')
  const s = await sim(page)
  expect(s.step).toBe(1) // step 1 committed, step 2 refused
  expect(s.diagnostics).toEqual([`Can't run "ro": its run rule asks for a fraction out of range. Nothing moved.`])
  await expect(page.getByTestId('run-diagnostics')).toContainText('fraction out of range')
  await page.waitForTimeout(1500) // a running Play would keep beating
  expect((await sim(page)).status).toBe('paused')
  const stepBtn = strip(page).locator('.pstrip__step-btn')
  await expect(stepBtn).toBeEnabled()
  await stepBtn.click() // refused again: still step 1, still paused
  await page.waitForTimeout(800)
  expect(await sim(page)).toMatchObject({ status: 'paused', step: 1 })
})

// #935 — every run of this batch is refused at step 2. On the parallel path each run is its own job here, and the
// batch used to fail with whichever worker's error arrived first. The page's Worker is wrapped so that the error
// reply of the job starting at run 1 reaches the driver 300 ms late; the failure still names run 1, the run the
// synchronous reference names (SEMANTICS-B2.md §MC3.1). The core count is pinned so the driver uses 4 workers,
// and the jobs handed out are counted, so the parallel path is the one taken.
test('the failure names run 1 even when run 1’s worker answers last', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => 5 })
    const w = window as unknown as { __mcJobs: number[]; __mcHeld: number }
    w.__mcJobs = []
    w.__mcHeld = 0
    const Native = window.Worker
    class Holding extends Native {
      job: number | null = null
      postMessage(msg: unknown, ...rest: unknown[]) {
        const m = msg as { type?: string; startRun?: number }
        if (m?.type === 'job') {
          this.job = m.startRun ?? null
          w.__mcJobs.push(this.job ?? -1)
        }
        return (super.postMessage as (...a: unknown[]) => void)(msg, ...rest)
      }
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        super.onmessage = fn && ((ev: MessageEvent) => {
          if ((ev.data as { type?: string })?.type === 'error' && this.job === 0) {
            w.__mcHeld++
            setTimeout(() => fn.call(this, ev), 300)
          } else fn.call(this, ev)
        })
      }
      get onmessage() {
        return super.onmessage
      }
    }
    window.Worker = Holding as unknown as typeof Worker
  })
  await load(page, BAD_BAND)
  await runMc(page, 5)
  const m = await mc(page)
  expect(m).toMatchObject({ status: 'error', message: 'failed', result: null })
  expect(m.errorDetail).toMatch(REASON)
  const { jobs, held } = await page.evaluate(() => {
    const w = window as unknown as { __mcJobs: number[]; __mcHeld: number }
    return { jobs: w.__mcJobs, held: w.__mcHeld }
  })
  expect(jobs.length, 'the parallel path handed out jobs to more than one worker').toBeGreaterThan(1)
  expect(held, 'run 1’s error reply was the one held back').toBe(1)
})

test('control: Play on the band-1 graph keeps running past step 2', async ({ page }) => {
  await load(page, '1')
  await strip(page).locator('.pb-btn--primary').click()
  await expect.poll(async () => (await sim(page)).step, { timeout: 20_000 }).toBeGreaterThan(3)
  expect((await sim(page)).status).toBe('running')
})
