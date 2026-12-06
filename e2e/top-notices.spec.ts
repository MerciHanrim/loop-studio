import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// Issue #808 — the four notices at the top (App.tsx `.boot-notices`): the start notice
// (a proposal reopened as a plain graph), a language that did not load, the autosave being
// refused, and the changes a reload could not keep (#795). This file pins what they do
// whatever their place: the order they stack in, the button each one has and what it does,
// the autosave notice staying until a write succeeds. It runs on the desktop (`chromium`)
// and on the phone (`mobile`).

type Bridge = { __loop: Record<string, { getState: () => any; setState: (s: object) => void }> & { autosave: { store: { getState: () => any; setState: (s: object) => void } } } }

const NOTICES = '.boot-notices > .boot-notice'
const boot = (page: Page) => page.locator('.boot-notices > .boot-notice').filter({ hasText: 'proposal' })
const language = (page: Page) => page.locator('.boot-notices > .boot-notice[role="status"]').filter({ hasText: '한국어' })
const autosave = (page: Page) => page.locator('.boot-notice--autosave')
const earlier = (page: Page) => page.locator('.boot-notice--earlier-unsaved')

/** each notice raised by the state its own component reads (the paths that set that state
 *  are pinned elsewhere: revision.spec, i18n-lazy.spec, autosave.spec, autosave-full-storage.spec) */
async function raiseAll(page: Page) {
  await page.evaluate(() => {
    const l = (window as unknown as Bridge).__loop
    l.project.setState({ bootNotice: 'proposalReboot' })
    l.i18n.setState({ loadError: { code: 'ko', current: 'en' } })
    l.autosave.store.getState().report({ ok: false, reason: 'quota' })
    l.autosave.store.setState({ earlierUnsaved: true })
  })
  await expect(page.locator(NOTICES)).toHaveCount(4)
}

/** the element on top at a button's centre is that button */
const buttonOnTop = (page: Page, notice: ReturnType<Page['locator']>) =>
  notice.locator('button').evaluate((btn) => {
    const b = btn.getBoundingClientRect()
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return hit === btn || btn.contains(hit)
  })

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
})

test.describe('#808 — the four top notices: order and buttons', () => {
  test('all four at once stack in one column, in order, with no overlap', async ({ page }) => {
    await raiseAll(page)
    const order = await page.locator(NOTICES).evaluateAll((els) =>
      els.map((e) => (e.classList.contains('boot-notice--autosave') ? 'autosave' : e.classList.contains('boot-notice--earlier-unsaved') ? 'earlier' : e.textContent!.includes('proposal') ? 'boot' : 'language')),
    )
    expect(order, 'App.tsx order').toEqual(['boot', 'language', 'autosave', 'earlier'])
    const boxes = await page.locator(NOTICES).evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { t: b.top, b: b.bottom, cx: b.left + b.width / 2 } }))
    for (let i = 1; i < boxes.length; i++) {
      expect(boxes[i]!.t, `notice ${i + 1} starts below notice ${i}`).toBeGreaterThanOrEqual(boxes[i - 1]!.b)
      expect(Math.abs(boxes[i]!.cx - boxes[0]!.cx), `notice ${i + 1} on the same centre line`).toBeLessThanOrEqual(1)
    }
  })

  test('each notice has its one button on top; the three Dismiss close their own notice only', async ({ page }) => {
    await raiseAll(page)
    for (const [name, n] of [['boot', boot(page)], ['language', language(page)], ['autosave', autosave(page)], ['earlier', earlier(page)]] as const) {
      await expect(n.locator('button'), `${name}: one button`).toHaveCount(1)
      expect(await buttonOnTop(page, n), `${name}: its button is on top`).toBe(true)
    }
    await expect(autosave(page).locator('button')).toHaveText('Export Graph JSON')
    await expect(autosave(page)).toHaveAttribute('role', 'alert')
    for (const n of [boot(page), language(page), earlier(page)]) await expect(n).toHaveAttribute('role', 'status')

    await earlier(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(earlier(page)).toHaveCount(0)
    await expect(page.locator(NOTICES)).toHaveCount(3)
    await language(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(language(page)).toHaveCount(0)
    await boot(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(boot(page)).toHaveCount(0)
    const state = await page.evaluate(() => {
      const l = (window as unknown as Bridge).__loop
      return { boot: l.project.getState().bootNotice, lang: l.i18n.getState().loadError, earlier: l.autosave.store.getState().earlierUnsaved }
    })
    expect(state).toEqual({ boot: null, lang: null, earlier: false })
    await expect(autosave(page), 'the autosave notice has no Dismiss and stays').toBeVisible()
  })

  test('the autosave notice: Export downloads the document and the notice stays; a successful write clears it', async ({ page }) => {
    await raiseAll(page)
    const dl = page.waitForEvent('download')
    await autosave(page).getByRole('button').click()
    expect((await dl).suggestedFilename()).toBe('loop-studio-graph.json')
    await expect(autosave(page)).toBeVisible()
    await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.store.getState().report({ ok: true }))
    await expect(autosave(page)).toHaveCount(0)
    await expect(page.locator(NOTICES)).toHaveCount(3)
  })
})
