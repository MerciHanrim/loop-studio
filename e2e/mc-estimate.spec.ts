import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, readFixture, resetAll, test } from './support/loop'

// #625 item 5 — the Monte Carlo dialog's cost estimate (src/components/MonteCarloDialog.tsx): a probe, 300 ms
// after the dialog opens or the config changes, answers with an estimate for that config; until the answer
// for the current config is in, a dialog with no estimate on screen says "estimating…" and Run waits. An
// earlier probe's answer never stands for a newer config. Every animation frame from the page load is
// recorded by an init script (before each paint): the dialog, its cost box, the cost box's first label and
// memory line, whether Run is disabled. The memory a config should show is computed in the page from the
// engine's own estimate, formatted as the dialog formats it. The checks read the order of the observed
// states; an observation window is a count of frames.

type AnyLoop = Record<string, any>
type Frame = { mark?: string; dlg: boolean; cost: string; label: string; mem: string; runOff: boolean | null }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __me: Frame[] }
    w.__me = []
    const tick = () => {
      const dlg = document.querySelector('.mcdlg:not(.mcdlg--contextual-help)')
      const cost = dlg?.querySelector('.mcdlg__cost') as HTMLElement | null
      const lines = cost ? [...cost.querySelectorAll('.mcdlg__costline')] : []
      const runBtn = dlg?.querySelector('.btn--run') as HTMLButtonElement | null
      w.__me.push({
        dlg: !!dlg,
        cost: cost?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        label: (lines[0]?.querySelector('.mcdlg__costlabel') as HTMLElement | null)?.innerText ?? '',
        mem: (lines.at(-1)?.querySelector('[dir="ltr"]') as HTMLElement | null)?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        runOff: runBtn ? runBtn.disabled : null,
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
})

const mark = (page: Page, m: string) => page.evaluate((x) => void (window as unknown as { __me: Frame[] }).__me.push({ mark: x } as Frame), m)
/** the frames since `m` with the dialog open */
const since = (page: Page, m: string): Promise<Frame[]> =>
  page.evaluate((x) => {
    const fs = (window as unknown as { __me: Frame[] }).__me
    return fs.slice(fs.findIndex((f) => f.mark === x) + 1).filter((f) => !f.mark && f.dlg)
  }, m)
async function frames(page: Page, k: number) {
  const start = await page.evaluate(() => (window as unknown as { __me: Frame[] }).__me.length)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __me: Frame[] }).__me.length)).toBeGreaterThanOrEqual(start + k)
}
const mc = (page: Page, body: string) => page.evaluate((b) => new Function('mc', b)((window as unknown as { __loop: AnyLoop }).__loop.mc.getState()), body)
/** the memory line the dialog should show for the store's config now */
const expectedMem = (page: Page) =>
  page.evaluate(async () => {
    const M = await import('/src/engine/montecarlo.estimate.ts')
    const l = (window as unknown as { __loop: AnyLoop }).__loop
    const g = l.graph.getState()
    const b = (await M.estimateMonteCarloCost(g.nodes, g.edges, l.mc.getState().config)).memoryBytes
    return `~${b < 1e6 ? `${Math.round(b / 1e3)} KB` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`}`
  })
const mem = (s: string) => s.split(' ').slice(0, 2).join(' ')
const memShown = (page: Page) =>
  page.locator('.mcdlg__cost .mcdlg__costline').last().locator('[dir="ltr"]').innerText().then((s) => mem(s.replace(/\s+/g, ' ').trim()))
const estimateShown = (page: Page) => expect(page.locator('.mcdlg__cost .mcdlg__costline').first()).toBeVisible()
const isEstimating = (f: Frame) => f.cost.startsWith('estimating')

async function setUp(page: Page, runs: number, steps: number) {
  await openApp(page)
  await resetAll(page)
  await importGraph(page, readFixture())
  await mc(page, `mc.setConfig({ runs: ${runs}, steps: ${steps} })`)
}
/** every frame before the first estimate says "estimating…" with Run disabled; the first estimate is the config's */
async function expectEstimatingUntilTheEstimate(page: Page, m: string) {
  await estimateShown(page)
  await frames(page, 10)
  const fs = await since(page, m)
  const first = fs.findIndex((f) => !!f.mem)
  expect(first, 'frames recorded before the estimate').toBeGreaterThan(0)
  const before = fs.slice(0, first)
  expect(before.filter((f) => !isEstimating(f)), 'every frame before the first estimate says "estimating…"').toEqual([])
  expect(before.filter((f) => f.runOff !== true), 'Run is disabled in every frame before the first estimate').toEqual([])
  expect(mem(fs[first].mem), 'the first estimate is the config’s').toBe(await expectedMem(page))
}

test.describe('the Monte Carlo estimate: "estimating…" until the answer for the current config (#625 item 5)', () => {
  test('the first open: from the dialog’s first frame, "estimating…" and Run disabled until the estimate, which is the config’s', async ({ page }) => {
    await setUp(page, 200, 30)
    await mark(page, 'open')
    await mc(page, 'mc.openDialog()')
    await expectEstimatingUntilTheEstimate(page, 'open')
  })

  test('closed before the probe answers, then opened again: the same from the reopened dialog’s first frame', async ({ page }) => {
    await setUp(page, 200, 30)
    await mc(page, 'mc.openDialog()')
    await expect(page.locator('.mcdlg__cost')).toHaveText(/estimating/)
    await mc(page, 'mc.closeDialog()')
    await expect(page.locator('.mcdlg:not(.mcdlg--contextual-help)')).toHaveCount(0)
    await frames(page, 30) // past the debounce: the aborted probe has nothing to answer
    await mark(page, 'reopen')
    await mc(page, 'mc.openDialog()')
    await expectEstimatingUntilTheEstimate(page, 'reopen')
  })

  // controls: what the existing behaviour already did and must keep doing
  test('control: a config change with an estimate on screen — once the new estimate shows, no frame shows the old one', async ({ page }) => {
    await setUp(page, 200, 30)
    await mc(page, 'mc.openDialog()')
    await estimateShown(page)
    await frames(page, 20)
    const before = await memShown(page)
    await mark(page, 'change')
    await mc(page, 'mc.setConfig({ runs: 4000 })')
    const expected = await expectedMem(page)
    expect(expected).not.toBe(before)
    await expect.poll(() => memShown(page)).toBe(expected)
    await frames(page, 20)
    const fs = await since(page, 'change')
    const first = fs.findIndex((f) => mem(f.mem) === expected)
    expect(fs.slice(first).filter((f) => mem(f.mem) !== expected), 'every frame after the new estimate shows it').toEqual([])
  })

  test('control: three changes inside the debounce — no frame shows the estimate of an intermediate config', async ({ page }) => {
    await setUp(page, 1000, 100)
    await mc(page, 'mc.openDialog()')
    await estimateShown(page)
    await frames(page, 20)
    await mark(page, 'rapid')
    const middle: string[] = []
    for (const runs of [2000, 3000]) {
      await mc(page, `mc.setConfig({ runs: ${runs} })`)
      middle.push(await expectedMem(page))
    }
    await mc(page, 'mc.setConfig({ runs: 4000 })')
    const last = await expectedMem(page)
    await expect.poll(() => memShown(page)).toBe(last)
    await frames(page, 20)
    const fs = await since(page, 'rapid')
    expect(fs.filter((f) => middle.includes(mem(f.mem))), 'no frame shows 2000’s or 3000’s estimate').toEqual([])
  })

  test('control: two runs in a row, the config changed between them — the estimate after the second is the new config’s, measured', async ({ page }) => {
    await setUp(page, 50, 20)
    await mc(page, 'mc.openDialog()')
    await estimateShown(page)
    await mc(page, 'return mc.run()')
    await expect.poll(() => mc(page, 'return mc.status')).not.toBe('running')
    await expect(page.locator('.mcdlg__costlabel').first()).toHaveText(/measured/i)
    await expect.poll(() => memShown(page)).toBe(await expectedMem(page))
    const afterFirst = await memShown(page)
    await mark(page, 'second')
    await mc(page, 'mc.setConfig({ runs: 80 }); return mc.run()')
    await expect.poll(() => mc(page, 'return mc.status')).not.toBe('running')
    const expected = await expectedMem(page)
    expect(expected).not.toBe(afterFirst)
    await expect.poll(() => memShown(page)).toBe(expected)
    await expect(page.locator('.mcdlg__costlabel').first()).toHaveText(/measured/i)
    await frames(page, 20)
    const fs = await since(page, 'second')
    const first = fs.findIndex((f) => mem(f.mem) === expected)
    expect(fs.slice(first).filter((f) => mem(f.mem) !== expected), 'every frame after the new estimate shows it').toEqual([])
  })
})
