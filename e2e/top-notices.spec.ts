import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'

// Issue #808 — the four notices at the top (App.tsx `.boot-notices`): the start notice
// (a proposal reopened as a plain graph), a language that did not load, the autosave being
// refused, and the changes a reload could not keep (#795). This file pins what they do
// whatever their place: the order they stack in, the button each one has and what it does,
// the autosave notice staying until a write succeeds. It runs on the desktop (`chromium`)
// and on the phone (`mobile`).

type Bridge = {
  __loop: Record<string, { getState: () => any; setState: (s: object) => void }> & {
    autosave: { store: { getState: () => any; setState: (s: object) => void }; flush: () => void }
  }
}

/** the pending autosave written now: a raised notice is not cleared a moment later by a
 *  successful write of an edit made before it (an edit's write lands 400 ms after it) */
const settleAutosave = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.autosave.flush())

/** every write refused from now on, as a full storage refuses it (autosave.spec's #614 tests):
 *  the autosave notice then stays through the edits a test makes */
const refuseWrites = (page: Page) =>
  page.evaluate(() => {
    Storage.prototype.setItem = function () {
      throw new DOMException('quota', 'QuotaExceededError')
    }
  })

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
const buttonOnTop = (notice: ReturnType<Page['locator']>) =>
  notice.locator('button').evaluate((btn) => {
    const b = btn.getBoundingClientRect()
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return hit === btn || btn.contains(hit)
  })

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await resetAll(page)
  await settleAutosave(page)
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
      expect(await buttonOnTop(n), `${name}: its button is on top`).toBe(true)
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

// Issue #808 — where the notices are: a strip in the page under the toolbar. On main
// `c47887ad` the column was fixed at the top over the menu bar and the tool row: at 1280x800
// the autosave notice took the clicks of Insert, Data, Run and Help, and with long words the
// canvas under the tool row too. Measured in the study (out-2 / out-3 of the #808 report).

/** the top stack: the strip under the toolbar that holds the notices (and on the phone the update bar and the open-file card) */
const STRIP = '.top-stack'
type Box = { l: number; t: number; r: number; b: number }
const rect = (page: Page, sel: string) =>
  page.locator(sel).first().evaluate((e): Box => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } })

/** the visible buttons of the toolbar (menu bar, tool row, actions), each with the element on top at its centre */
const toolbarHits = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.toolbar button')]
      // `visibilityProperty`: the toolbar's overflow button ("More actions") is laid out but hidden while everything fits
      .filter((b) => b.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && b.getBoundingClientRect().width > 0)
      .map((b) => {
        const r = b.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return { name: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 30), onTop: hit === b || b.contains(hit), underNotice: !!hit?.closest('.boot-notice') }
      }),
  )

/** the (one) node moved so that its centre is `dy` px below the top of the canvas pane, centred across it */
async function nodeUnderStrip(page: Page, dy: number) {
  const node = page.locator('.react-flow__node').first()
  await expect(node).toBeVisible()
  const pane = await rect(page, '.react-flow')
  const target = { x: (pane.l + pane.r) / 2, y: pane.t + dy }
  const id = await node.getAttribute('data-id')
  const b = (await node.boundingBox())!
  await page.evaluate(
    ([nid, tx, ty, bx, by]) => {
      const g = (window as unknown as Bridge).__loop.graph.getState()
      const m = /scale\(([\d.]+)\)/.exec((document.querySelector('.react-flow__viewport') as HTMLElement).style.transform)
      const z = m ? Number(m[1]) : 1
      const p = g.nodes.find((n: { id: string }) => n.id === nid).position
      // placed, and not selected (a new node starts selected), so the click below is what selects it
      g.onNodesChange([
        { type: 'position', id: nid, position: { x: p.x + (tx - bx) / z, y: p.y + (ty - by) / z }, dragging: false },
        { type: 'select', id: nid, selected: false },
      ])
    },
    [id, target.x, target.y, b.x + b.width / 2, b.y + b.height / 2] as const,
  )
  await expect.poll(async () => { const c = (await node.boundingBox())!; return Math.abs(c.y + c.height / 2 - target.y) < 12 }).toBe(true)
  return node
}
const isSelected = (node: ReturnType<Page['locator']>) => node.getAttribute('class').then((c) => /\bselected\b/.test(c ?? ''))

test.describe('#808 — the notices sit in the page under the toolbar (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop sizes')

  test('1280x800, all four up: the strip lies between the toolbar and the canvas; every toolbar button is on top and each menu opens on a click', async ({ page }) => {
    await raiseAll(page)
    const toolbar = await rect(page, '.toolbar')
    const strip = await rect(page, STRIP)
    const pane = await rect(page, '.react-flow')
    expect(Math.round(strip.t), 'the strip starts at the toolbar’s bottom').toBe(Math.round(toolbar.b))
    expect(pane.t, 'the canvas starts below the strip').toBeGreaterThanOrEqual(strip.b - 0.5)
    const hits = await toolbarHits(page)
    expect(hits.length).toBeGreaterThan(10)
    expect(hits.filter((h) => !h.onTop), 'toolbar buttons not on top at their centre').toEqual([])
    const triggers = page.locator('.wb-mb')
    const n = await triggers.count()
    expect(n).toBe(7)
    for (let i = 0; i < n; i++) {
      const t = triggers.nth(i)
      const b = (await t.boundingBox())!
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
      await expect(t, `menu ${i + 1} opens on a click`).toHaveAttribute('aria-expanded', 'true')
      // an open menu reaches down over the strip and is drawn over it
      const overStrip = await page.evaluate((s) => {
        // every menu bar popover is a `.menu__pop` (the View menu's is a group of rows, not role="menu")
        const pop = [...document.querySelectorAll<HTMLElement>('.toolbar .menu__pop')].find((m) => m.checkVisibility())
        if (!pop) return 'no menu'
        const r = pop.getBoundingClientRect()
        const y = Math.min(r.bottom - 4, s.b - 4)
        if (y <= s.t || r.bottom <= s.t) return 'not over the strip'
        const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), y)
        return pop.contains(hit) ? 'menu on top' : `covered by ${hit?.className}`
      }, strip)
      expect(['menu on top', 'not over the strip'], `menu ${i + 1}: ${overStrip}`).toContain(overStrip)
      await page.keyboard.press('Escape')
      await expect(t).toHaveAttribute('aria-expanded', 'false')
    }
  })

  // the German words of a refused write wrap to two lines or more; on main the notice then
  // reached below the tool row and took the clicks on the canvas there (study out-2 / out-3)
  for (const [w, h] of [[1280, 800], [1024, 768], [768, 1024]] as const) {
    test(`${w}x${h}, German, the storage refusing writes: a node just under the strip is selected by a click`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h })
      await page.evaluate(() => (window as unknown as Bridge).__loop.i18n.getState().setLocale('de'))
      await page.waitForFunction(() => document.documentElement.lang === 'de')
      await refuseWrites(page)
      await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().addNodeAt('pool', { x: 0, y: 0 }))
      await settleAutosave(page)
      await expect(autosave(page)).toBeVisible()
      await expect(autosave(page)).toHaveAttribute('data-reason', 'quota')
      const strip = await rect(page, STRIP)
      const pane = await rect(page, '.react-flow')
      expect(pane.t, 'the canvas starts below the strip').toBeGreaterThanOrEqual(strip.b - 0.5)
      const hits = await toolbarHits(page)
      expect(hits.filter((x) => !x.onTop), 'toolbar buttons not on top').toEqual([])
      const node = await nodeUnderStrip(page, 20)
      await settleAutosave(page)
      await expect(autosave(page), 'the notice is still up').toBeVisible()
      expect(await rect(page, STRIP), 'the strip is unchanged').toEqual(strip)
      const c = (await node.boundingBox())!
      expect(c.y + c.height / 2, 'the node’s centre is on the canvas, below the strip').toBeGreaterThan(strip.b)
      expect(await isSelected(node)).toBe(false)
      await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2)
      await expect.poll(() => isSelected(node), { message: 'the click selected the node' }).toBe(true)
    })
  }
})

test.describe('#808 — the canvas keeps its picture when a notice comes and goes', () => {
  test('a node stays where it is on screen', async ({ page }) => {
    await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().addNodeAt('pool', { x: 0, y: 0 }))
    await settleAutosave(page)
    const node = page.locator('.react-flow__node').first()
    await expect(node).toBeVisible()
    const at = async () => { const b = (await node.boundingBox())!; return Math.round(b.y) }
    const before = await at()
    await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.store.getState().report({ ok: false, reason: 'quota' }))
    await expect(autosave(page)).toBeVisible()
    const strip = await rect(page, STRIP)
    expect(strip.b - strip.t, 'the strip takes room').toBeGreaterThan(30)
    await expect.poll(at, { message: 'unmoved with the notice' }).toBe(before)
    await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.store.getState().report({ ok: true }))
    await expect(autosave(page)).toHaveCount(0)
    await expect.poll(at, { message: 'unmoved after it' }).toBe(before)
  })
})

// On main `c47887ad` the phone's three top surfaces were each fixed over the top: the notices
// (210 px wide, all four reaching the bottom of a 390x844 screen) covered the top bar's "Open
// a file" and the update bar's Update; once the notices moved into the page, the open-file card
// (fixed at the top bar + 16 px) covered the start and language notices' Dismiss and the update
// bar (the top bar + 6 px) the autosave notice's Export. All three are now in the top stack.

/** everything at once on the phone: the four notices (`held` = the longest autosave words),
 *  the update bar (its Update counted in `window.__applied`) and the open-file card */
async function raisePhoneAll(page: Page, reason: 'quota' | 'held') {
  await page.evaluate((r) => {
    const l = (window as unknown as Bridge).__loop
    l.project.setState({ bootNotice: 'proposalReboot' })
    l.i18n.setState({ loadError: { code: 'ko', current: l.i18n.getState().activeLocale } })
    l.autosave.store.getState().report({ ok: false, reason: r })
    l.autosave.store.setState({ earlierUnsaved: true })
    l.pwa.getState().setApplyFn(() => {
      const w = window as unknown as { __applied?: number }
      w.__applied = (w.__applied ?? 0) + 1
    })
    l.pwa.getState().markWaiting({})
    l.graph.setState({ pristineSample: true })
  }, reason)
  await expect(page.locator(NOTICES)).toHaveCount(4)
  await expect(page.locator('.pwa-update')).toBeVisible()
  await expect(page.locator('.openhint')).toBeVisible()
}

/** the surfaces in the top stack, in page order: each one's box */
const stackParts = (page: Page) =>
  page.locator(`${NOTICES}, .top-stack .pwa-update, .top-stack .openhint`).evaluateAll((els) =>
    els.map((e) => { const b = e.getBoundingClientRect(); return { cls: e.className, l: b.left, t: b.top, r: b.right, b: b.bottom } }),
  )

/** every button in the top stack, scrolled into view inside it the way a finger would: the element on top at its centre */
const stackButtonsOnTop = (page: Page) =>
  page.locator('.top-stack button').evaluateAll((btns) =>
    btns.map((btn) => {
      btn.scrollIntoView({ block: 'nearest' })
      const b = btn.getBoundingClientRect()
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return { name: (btn.textContent ?? '').trim(), onTop: hit === btn || btn.contains(hit) }
    }),
  )

test.describe('#808 — the phone: the notices, the update bar and the open-file card in the page', () => {
  test.skip(({ isMobile }) => !isMobile, 'the phone layout')

  for (const [w, h] of [[390, 844], [320, 640]] as const) {
    for (const [locale, reason] of [['en', 'quota'], ['de', 'held']] as const) {
      test(`${w}x${h} ${locale} ${reason}: all six at once, none over another; past half the screen the stack scrolls; every button works by a real click`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h })
        if (locale !== 'en') {
          await page.evaluate((x) => (window as unknown as Bridge).__loop.i18n.getState().setLocale(x), locale)
          await page.waitForFunction((x) => document.documentElement.lang === x, locale)
        }
        await raisePhoneAll(page, reason)
        const toolbar = await rect(page, '.toolbar')
        const strip = await rect(page, STRIP)
        const pane = await rect(page, '.react-flow')
        expect(Math.round(strip.t), 'the stack starts at the top bar’s bottom').toBe(Math.round(toolbar.b))
        expect(strip.b - strip.t, 'the stack takes at most half the screen').toBeLessThanOrEqual(h / 2 + 1)
        expect(pane.t, 'the canvas starts below the stack').toBeGreaterThanOrEqual(strip.b - 0.5)
        expect(await page.locator(STRIP).evaluate((e) => getComputedStyle(e).overflowY), 'the stack scrolls when it is full').toBe('auto')
        // the six do not overlap one another, and each lies within the screen's width
        const parts = await stackParts(page)
        expect(parts.map((p) => p.cls.split(' ')[0]), 'page order').toEqual(['boot-notice', 'boot-notice', 'boot-notice', 'boot-notice', 'pwa-update', 'openhint'])
        for (let i = 1; i < parts.length; i++) expect(parts[i]!.t, `${parts[i]!.cls} starts below the one before`).toBeGreaterThanOrEqual(parts[i - 1]!.b)
        for (const p of parts) expect(p.l >= 0 && p.r <= w, `${p.cls} within the width`).toBe(true)
        expect((await toolbarHits(page)).filter((x) => !x.onTop), 'top-bar buttons not on top').toEqual([])
        const onTop = await stackButtonsOnTop(page)
        expect(onTop).toHaveLength(7)
        expect(onTop.filter((b) => !b.onTop), 'stack buttons not on top at their centre').toEqual([])

        // real clicks (each scrolled into view in the stack first, as a finger would)
        const chooser = page.waitForEvent('filechooser')
        await page.locator('.openhint button').click()
        await chooser
        const dl = page.waitForEvent('download')
        await autosave(page).getByRole('button').click()
        expect((await dl).suggestedFilename()).toBe('loop-studio-graph.json')
        await page.locator('.pwa-update button').first().click()
        // #835 — the autosave is refused here, so Update asks first in the app; confirmed by a real click too
        const ask = page.locator('.mcdlg--confirm')
        await expect(ask, 'Update asks before the unsaved changes are lost').toBeVisible()
        expect(await page.evaluate(() => (window as unknown as { __applied?: number }).__applied ?? 0), 'nothing applied before the confirm').toBe(0)
        await ask.locator('.btn--primary').click()
        await expect(ask).toHaveCount(0)
        expect(await page.evaluate(() => (window as unknown as { __applied?: number }).__applied), 'Update applied once').toBe(1)
        for (let left = 3; left > 0; left--) {
          await page.locator(`${NOTICES}:not(.boot-notice--autosave) button`).first().click()
          await expect(page.locator(NOTICES)).toHaveCount(left)
        }
        await page.locator('.pwa-update button').nth(1).click()
        await expect(page.locator('.pwa-update')).toHaveCount(0)
        await expect(autosave(page), 'the autosave notice stays').toBeVisible()
        await expect(page.locator('.openhint')).toBeVisible()
      })
    }
  }

  for (const [w, h] of [[390, 844], [320, 640]] as const) {
  test(`${w}x${h}, a sheet open: it starts below the stack; the notices and the update bar stay above its scrim and work; the open-file card is under it`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await raisePhoneAll(page, 'quota')
    await page.locator('.mob-more').click()
    await expect(page.locator('.sheet-scrim')).toBeVisible()
    const onTop = await stackButtonsOnTop(page)
    expect(onTop.filter((b) => !b.onTop).map((b) => b.name), 'only the card’s button is covered').toEqual(['Open a file'])
    // the sheet's panel starts below the stack: its head and every row are on top of nothing of the stack's
    const stack = await rect(page, STRIP)
    const sheet = await rect(page, '.sheet')
    expect(sheet.t, 'the sheet starts below the stack').toBeGreaterThanOrEqual(stack.b - 0.5)
    const sheetButtons = await page.locator('.sheet button').evaluateAll((btns) =>
      btns.filter((b) => (b as HTMLElement).checkVisibility()).map((btn) => {
        btn.scrollIntoView({ block: 'nearest' })
        const b = btn.getBoundingClientRect()
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        return { name: (btn.getAttribute('aria-label') ?? btn.textContent ?? '').trim().slice(0, 24), onTop: hit === btn || btn.contains(hit) }
      }),
    )
    expect(sheetButtons.length).toBeGreaterThan(3)
    expect(sheetButtons.filter((b) => !b.onTop), 'sheet buttons not on top').toEqual([])
    await page.locator('.sheet').getByRole('button', { name: /close/i }).first().click()
    await expect(page.locator('.sheet-scrim'), 'the sheet’s Close works').toHaveCount(0)
    await page.locator('.mob-more').click()
    await expect(page.locator('.sheet-scrim')).toBeVisible()
    expect(await page.locator('.openhint').evaluate((e) => (e as HTMLElement).inert), 'the card is out of the keyboard order too').toBe(true)
    await page.locator('.pwa-update button').nth(1).click()
    await expect(page.locator('.pwa-update')).toHaveCount(0)
    await earlier(page).getByRole('button').click()
    await expect(earlier(page)).toHaveCount(0)
    await expect(page.locator('.sheet-scrim'), 'the sheet stays open').toBeVisible()
  })
  }

  test('a dialog open: it is on top of the stack, and the stack is inert until it closes', async ({ page }) => {
    await raisePhoneAll(page, 'quota')
    // the update's run-in-progress confirm (PwaUpdateBar): a run in flight when Update is pressed
    await page.evaluate(() => (window as unknown as Bridge).__loop.sim.setState({ status: 'running' }))
    await page.locator('.pwa-update button').first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const dialogButtons = await dialog.locator('button').evaluateAll((btns) =>
      btns.map((btn) => { const b = btn.getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return hit === btn || btn.contains(hit) }),
    )
    expect(dialogButtons.every(Boolean), 'the dialog’s buttons are on top').toBe(true)
    const inert = await page.locator('.top-stack button').evaluateAll((btns) => btns.map((b) => !!b.closest('[inert]')))
    expect(inert.every(Boolean), 'every stack button is inert behind the dialog').toBe(true)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { __applied?: number }).__applied ?? 0), 'Cancel applied nothing').toBe(0)
    const back = await page.locator('.top-stack button').evaluateAll((btns) => btns.map((b) => !!b.closest('[inert]')))
    expect(back.some(Boolean), 'nothing left inert').toBe(false)
    await page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().reset())
  })
})

// Issue #818 — the autosave notice about another tab's record has three buttons, where every
// other notice has one. Its text takes a line of its own and the buttons the line under it,
// wrapping where the width is short. Pinned here by its state alone (how that state comes
// about, and what each button does: two-tabs-save.spec); on the desktop and on the phone.
test.describe('#818 — the autosave notice with three choices', () => {
  const SIZES = { desktop: [[1280, 800]], phone: [[390, 844], [320, 640]] } as const
  for (const locale of ['en', 'de'] as const) {
    test(`${locale}: the three buttons lie inside the notice and the window, apart from one another, each on top`, async ({ page, isMobile }) => {
      for (const [w, h] of isMobile ? SIZES.phone : SIZES.desktop) {
        await page.setViewportSize({ width: w, height: h })
        if (locale !== 'en') {
          await page.evaluate((x) => (window as unknown as Bridge).__loop.i18n.getState().setLocale(x), locale)
          await page.waitForFunction((x) => document.documentElement.lang === x, locale)
        }
        await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.store.getState().report({ ok: false, reason: 'changed' }))
        await expect(autosave(page)).toHaveAttribute('data-reason', 'changed')
        await expect(autosave(page).locator('button')).toHaveCount(3)
        const strip = await rect(page, STRIP)
        expect(strip.b - strip.t, `${w}x${h}: the stack takes at most half the window`).toBeLessThanOrEqual(h / 2 + 1)
        const box = await rect(page, '.boot-notice--autosave')
        expect(box.l >= 0 && box.r <= w, `${w}x${h}: the notice within the width`).toBe(true)
        const buttons = await autosave(page).locator('button').evaluateAll((btns) =>
          btns.map((btn) => {
            btn.scrollIntoView({ block: 'nearest' })
            const b = btn.getBoundingClientRect()
            const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
            const text = btn.parentElement!.parentElement!.querySelector('.boot-notice__text')!.getBoundingClientRect()
            return { l: b.left, t: b.top, r: b.right, b: b.bottom, onTop: hit === btn || btn.contains(hit), clipped: btn.scrollWidth > btn.clientWidth + 1, textBottom: text.bottom }
          }),
        )
        for (const [i, b] of buttons.entries()) {
          expect(b.l >= box.l && b.r <= box.r, `${w}x${h}: button ${i} inside the notice`).toBe(true)
          expect(b.t, `${w}x${h}: button ${i} below the text`).toBeGreaterThanOrEqual(b.textBottom)
          expect(b.onTop, `${w}x${h}: button ${i} on top at its centre`).toBe(true)
          expect(b.clipped, `${w}x${h}: button ${i} shows its whole label`).toBe(false)
          for (const o of buttons.slice(i + 1)) {
            const apart = b.r <= o.l || o.r <= b.l || b.b <= o.t || o.b <= b.t
            expect(apart, `${w}x${h}: button ${i} apart from the next ones`).toBe(true)
          }
        }
        await page.evaluate(() => (window as unknown as Bridge).__loop.autosave.store.getState().report({ ok: true }))
        await expect(autosave(page)).toHaveCount(0)
      }
    })
  }
})
