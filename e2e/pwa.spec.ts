import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { expectAboutIsPackageVersion, readAboutVersion } from './support/appVersion'
import { expectShownNoticesAre, manifestNoticesSha, openAbout, openLicences, sha256 } from './support/licenses'
import { openFileSubmenu, openMonteCarloDialog } from './support/workbenchMenus'

// Runs under playwright.pwa.config.ts — three pre-built `--mode pwa` generations
// (stamps pwagenA/B/C) served by e2e/support/pwa-serve.mjs, which switches which
// one it serves on `POST /__gen?to=`. No in-test builds. Each test gets a fresh
// BrowserContext ⇒ a clean service worker + Cache Storage, and pins the
// generation it starts from, so order / retries do not matter.
// No `window.__loop` bridge (prod build) — DOM / navigator driven throughout.

const ORIGIN = 'http://localhost:4174'
const ALT_ORIGIN = 'http://127.0.0.1:4174' // reaches the same content, NOT an allowed origin

// docs/guided-tour.md — keep the first-run Welcome card out of these DOM-driven
// tests (this spec doesn't use the shared `./support/loop` fixture). Context-
// scoped so the second page some tests open (`context.newPage()`) is covered.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    try {
      // issue #297 - a remembered personal browser: no storage gate in front of
      // these tests, which are about the service worker, not the gate
      if (!localStorage.getItem('loop-studio:storage-mode'))
        localStorage.setItem('loop-studio:storage-mode', 'personal')
      if (!localStorage.getItem('loop-studio/guided-tour/1'))
        localStorage.setItem('loop-studio/guided-tour/1', 'dismissed')
    } catch {
      /* ignore */
    }
  })
})

const setGen = (page: Page, to: 'a' | 'b' | 'c') =>
  page.request.post(`${ORIGIN}/__gen?to=${to}`).then((r) => expect(r.ok()).toBe(true))

const ready = (page: Page) => page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
const controller = (page: Page) =>
  page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)
// the toolbar redesign removed the visible `.toolbar__build` stamp; the
// same version/sha text now lives only in the brand row's title/aria-label
// tooltip (docs/toolbar-responsive.md)
const stamp = (page: Page) => page.locator('.toolbar__brand').getAttribute('title').then((t) => t ?? '')
const nodeCount = (page: Page) => page.locator('.react-flow__node').count()

/** first visit → SW active; one reload → the page is controlled */
async function installAndControl(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  await ready(page)
  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
}

/** the Workbox precache list currently advertised by /sw.js (unique, sorted) */
async function swPrecache(page: Page): Promise<string[]> {
  const sw = await page.request.get(`${ORIGIN}/sw.js`).then((r) => r.text())
  return [...new Set([...sw.matchAll(/\{\s*url:\s*"([^"]+)"/g)].map((m) => m[1]))].sort()
}
/** what the single Workbox cache actually holds, normalised to bare paths */
function cachedPaths(page: Page): Promise<{ cacheName: string; paths: string[]; allKeys: string[] }> {
  return page.evaluate(async () => {
    const keys = await caches.keys()
    const wb = keys.find((k) => k.includes('workbox-precache')) ?? keys[0]
    const reqs = await (await caches.open(wb)).keys()
    const paths = reqs.map((r) => new URL(r.url).pathname.replace(/^\//, '')).sort()
    return { cacheName: wb, paths, allKeys: keys }
  })
}

async function stageUpdate(page: Page, to: 'a' | 'b' | 'c'): Promise<void> {
  await setGen(page, to)
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()))
  await page.waitForFunction(() =>
    navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting),
  )
}

// ── install + first-visit lifecycle ──────────────────────────────────────

test('installable conditions, first-visit lifecycle, no bar on first install', async ({ page }) => {
  await setGen(page, 'a')
  await page.goto('/')
  await expect(page.locator('.canvas .react-flow')).toBeVisible()

  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(href).toBeTruthy()
  const mani = await page.evaluate((h) => fetch(h as string).then((r) => r.json()), href)
  expect(mani).toMatchObject({ name: 'Loop Studio', display: 'standalone', id: '/', start_url: '/', scope: '/' })
  const icons = mani.icons as { sizes: string; purpose?: string }[]
  expect(icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  expect(icons.some((i) => i.purpose === 'maskable')).toBe(true)

  await ready(page)
  const s1 = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration()
    return { has: !!r, active: r?.active?.state ?? null }
  })
  expect(s1).toEqual({ has: true, active: 'activated' })
  expect(await controller(page)).toBeNull() // first install ⇒ not controlled
  await expect(page.locator('.pwa-update')).toHaveCount(0)

  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  expect(await controller(page)).toMatch(/\/sw\.js$/)
  await expect(page.locator('.pwa-update')).toHaveCount(0)
})

test('after install the cache holds exactly the advertised precache set', async ({ page }) => {
  await setGen(page, 'a')
  await installAndControl(page)
  const advertised = await swPrecache(page)
  const { cacheName, paths } = await cachedPaths(page)
  expect(cacheName).toMatch(/workbox-precache/)
  expect(paths).toEqual(advertised) // one generation, nothing extra, nothing missing
  expect(paths).toContain('index.html')
  expect(paths).toContain('manifest.webmanifest')
  expect(paths.some((p) => /^assets\/mc\.worker-.*\.js$/.test(p))).toBe(true)
})

// ── offline ──────────────────────────────────────────────────────────────

test('offline cold boot: app + deterministic Step work with the network down', async ({
  page,
  context,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  await context.setOffline(true)

  const p2 = await context.newPage()
  await p2.goto('/')
  await expect(p2.locator('.canvas .react-flow')).toBeVisible()
  const before = await nodeCount(p2)
  await p2.locator('.toolbar__palette .chip--pool').click()
  await expect(p2.locator('.react-flow__node')).toHaveCount(before + 1)
  await p2.locator('.pb-btn[title="Advance one step"]').click()
  await expect(p2.locator('.pstrip__step')).toContainText('step 1')

  await context.setOffline(false)
})

// issue #301 — the precached THIRD_PARTY_NOTICES.txt, with the network down:
// the About dialog's licence view shows it, and its file link opens it
test('offline: the third-party licences open in About and as their file, from the precache', async ({ page, context }) => {
  await setGen(page, 'a')
  await installAndControl(page)
  expect(await swPrecache(page)).toContain('THIRD_PARTY_NOTICES.txt')
  await context.setOffline(true)

  const p2 = await context.newPage()
  await p2.goto('/')
  await expect(p2.locator('.canvas .react-flow')).toBeVisible()
  expect(await controller(p2)).not.toBeNull()
  await openAbout(p2)
  const dlg = await openLicences(p2)
  await expectShownNoticesAre(p2, 'pwa')
  const [tab] = await Promise.all([context.waitForEvent('page'), dlg.locator('[data-licenses-file]').click()])
  await tab.waitForLoadState()
  expect(new URL(tab.url()).pathname).toBe('/THIRD_PARTY_NOTICES.txt')
  const body = await tab.evaluate(() => document.body.innerText)
  expect(body.startsWith('Loop Studio\nCopyright © 2026 Hanrim. All rights reserved.')).toBe(true)
  expect(sha256(await tab.evaluate(async () => (await fetch(location.href)).text()))).toBe(manifestNoticesSha('pwa'))
  await tab.close()

  await context.setOffline(false)
})

test('offline Monte-Carlo: the precached worker chunk runs a real distribution', async ({
  page,
  context,
}) => {
  await setGen(page, 'a')
  await installAndControl(page) // the sample graph is Source ─2→ Pool ─1→ Drain
  await context.setOffline(true)

  const p2 = await context.newPage()
  await p2.goto('/')
  await expect(p2.locator('.canvas .react-flow')).toBeVisible()

  await openMonteCarloDialog(p2)
  const dlg = p2.locator('.mcdlg[aria-labelledby="mcdlg-title"]')
  await expect(dlg).toBeVisible()
  const nums = dlg.locator('.mcdlg__field input[type="number"]')
  await nums.nth(0).fill('40')
  await nums.nth(1).fill('12')
  await dlg.locator('.mcdlg__foot .btn--primary').click()
  await p2.keyboard.press('Escape')

  await expect(p2.locator('.dist')).toBeVisible({ timeout: 20_000 })
  await expect(p2.locator('.timeline__viewtab.is-on')).toHaveText('Distribution')

  await context.setOffline(false)
})

test('offline: a #g1= share link opens from cache and strips the fragment', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    ;(window as unknown as { __clip: string[] }).__clip = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (t: string) =>
          void (window as unknown as { __clip: string[] }).__clip.push(t),
      },
    })
  })
  await setGen(page, 'a')
  await installAndControl(page)

  await page.locator('.toolbar__palette .chip--drain').click()
  const distinct = await nodeCount(page)
  // the §U4 disclosure is an in-app ConfirmDialog now
  await page.locator('.toolbar__actions button', { hasText: /^Share$/ }).click()
  await page.locator('.mcdlg--confirm').getByRole('button', { name: /create link/i }).click()
  const url = await page.locator('.share-pop__url').inputValue()
  const payload = url.split('#g1=')[1]
  expect(payload).toMatch(/^[A-Za-z0-9_-]+$/)

  await context.setOffline(true)
  const p2 = await context.newPage()
  // The first page's graph is in localStorage by now (the untouched boot
  // sample is autosaved 400 ms after boot; the pending write is also flushed
  // on the install reload), so this second page is NOT a pristine boot and
  // the link asks before replacing — accept. This test used to pass only
  // when p2 opened inside that 400 ms window.
  p2.once('dialog', (d) => {
    expect(d.message()).toMatch(/replaced/i)
    void d.accept()
  })
  await p2.goto(`/#g1=${payload}`)
  await expect(p2.locator('.react-flow__node')).toHaveCount(distinct)
  expect(await p2.evaluate(() => location.hash)).toBe('')
  await context.setOffline(false)
})

// issue #300 - sealing and opening a protected link need no network at all
test('offline: a #p1= protected link asks for its password and opens from cache', async ({ page, context }) => {
  const password = 'pwa e2e password 31' // never a real one
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } })
  })
  await setGen(page, 'a')
  await installAndControl(page)

  await page.locator('.toolbar__palette .chip--drain').click()
  const distinct = await nodeCount(page)
  await context.setOffline(true) // the link is made offline too
  await page.locator('.toolbar__actions button', { hasText: /^Share$/ }).click()
  const dlg = page.locator('.mcdlg--share[data-share-create]')
  await dlg.locator('[data-share-protect="option"]').check()
  await dlg.locator('[data-share-protect="password"]').fill(password)
  await dlg.locator('[data-share-protect="confirm"]').fill(password)
  await dlg.getByRole('button', { name: /create link/i }).click()
  const url = await page.locator('.share-pop__url').inputValue()
  const payload = url.split('#p1=')[1]
  expect(payload).toMatch(/^[A-Za-z0-9_-]+$/)

  // one more node after the link was made: what this browser stores now differs
  // from what the link carries, so the count at the end can only come from the link
  await page.keyboard.press('Escape')
  await page.locator('.toolbar__palette .chip--drain').click()
  await page.waitForFunction(
    (n) => (JSON.parse(localStorage.getItem('loop-studio:graph:v1') ?? '{}').nodes ?? []).length === n,
    distinct + 1,
  )

  const p2 = await context.newPage()
  p2.once('dialog', (d) => {
    expect(d.message()).toMatch(/replaced/i)
    void d.accept()
  })
  await p2.goto(`/#p1=${payload}`)
  const prompt = p2.locator('[data-protected-open="prompt"]')
  await expect(prompt).toBeVisible()
  await expect(p2.locator('.react-flow__node')).toHaveCount(distinct + 1)
  expect(await p2.evaluate(() => location.hash)).toBe('')
  await prompt.locator('[data-protected-open="password"]').fill(password)
  await prompt.getByRole('button', { name: 'Open' }).click()
  await expect(prompt).toHaveCount(0)
  await expect(p2.locator('.react-flow__node')).toHaveCount(distinct)
  await context.setOffline(false)
})

// ── registration gate (real browser, not just the unit test) ────────────

// issue #302 - the installed app opens in the stored theme at its first frame,
// with the network down: the boot script is part of the precached page
test('offline: a stored dark theme is on at the first frame, before any menu', async ({ page, context }) => {
  await installAndControl(page)
  await page.evaluate(() => localStorage.setItem('loop-studio:theme', 'dark'))
  await context.addInitScript(() => {
    const w = window as unknown as { __firstFrameTheme?: string | null }
    requestAnimationFrame(() => {
      w.__firstFrameTheme = document.documentElement.getAttribute('data-theme')
    })
  })
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __firstFrameTheme?: string | null }).__firstFrameTheme)).toBe('dark')
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark')
  await expect(page.locator('.menu__pop')).toHaveCount(0)
  expect(await page.evaluate(() => document.querySelectorAll('head script[data-storage-boot]').length)).toBe(1)
  await context.setOffline(false)
})

// once installed, the precached app says which version it is with the network
// down (the in-app release notes this test also read were removed in 2026-10)
test('offline: About opens from the precached app and shows the package.json version', async ({ page, context }) => {
  await installAndControl(page)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  await page.locator('[data-tour="help-trigger"]').click()
  await page.getByRole('menuitem', { name: 'About Loop Studio' }).click()
  expectAboutIsPackageVersion((await readAboutVersion(page)).version)
  await context.setOffline(false)
})

test('a PWA build opened from a NON-allowed origin does not register a SW', async ({ page }) => {
  await setGen(page, 'a')
  await page.goto(`${ALT_ORIGIN}/`) // 127.0.0.1 ≠ the baked http://localhost:4174
  await expect(page.locator('.canvas .react-flow')).toBeVisible()

  // the artifact IS a PWA build — the manifest link is present…
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1)
  // …but registration is refused on this origin (§P7)
  await page.waitForTimeout(1000)
  const regs = await page.evaluate(() =>
    navigator.serviceWorker.getRegistrations().then((r) => r.length),
  )
  expect(regs).toBe(0)
  expect(await controller(page)).toBeNull()
})

// ── update lifecycle (pre-built generations, no in-test builds) ─────────

test('waiting worker ⇒ bar; no auto reload; Dismiss keeps it hidden for that worker; a new generation re-shows it', async ({
  page,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  const base = (await stamp(page)).trim()
  await page.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))

  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBe(true)
  expect((await stamp(page)).trim()).toBe(base) // not reloaded

  await page.locator('.pwa-update button', { hasText: 'Dismiss' }).click()
  await expect(page.locator('.pwa-update')).toHaveCount(0)
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update())) // same worker
  await page.waitForTimeout(400)
  await expect(page.locator('.pwa-update')).toHaveCount(0)

  await stageUpdate(page, 'c') // a genuinely different worker
  await expect(page.locator('.pwa-update')).toBeVisible()
})

test('Update ⇒ one reload, new generation only, no stale hashed URLs, stamp matches', async ({
  page,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  const oldPrecache = await swPrecache(page)
  const oldHashed = oldPrecache.filter((u) => /assets\/.*-[A-Za-z0-9_-]{6,}\.(js|css)$/.test(u))
  expect(oldHashed.length).toBeGreaterThan(0)
  await page.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))

  await stageUpdate(page, 'c')
  await expect(page.locator('.pwa-update')).toBeVisible()

  await Promise.all([
    page.waitForEvent('load'),
    page.locator('.pwa-update button', { hasText: 'Update' }).click(),
  ])
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)

  // reloaded exactly once
  expect(await page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBeUndefined()

  const newPrecache = await swPrecache(page) // /sw.js is now generation C's
  const { allKeys, paths } = await cachedPaths(page)

  expect(allKeys.filter((k) => k.includes('workbox-precache'))).toHaveLength(1)
  expect(paths).toEqual(newPrecache) // the cache holds exactly generation C's set

  // the chunks that actually differ between A and C (the stamped index bundle)
  // must be gone; a chunk whose content did not change keeps its URL — fine.
  const rotated = oldHashed.filter((u) => !newPrecache.includes(u))
  expect(rotated.length).toBeGreaterThan(0)
  for (const stale of rotated) expect(paths).not.toContain(stale)

  expect(await stamp(page)).toMatch(/pwagenC/) // the served shell is generation C
})

// #837 — two tabs of generation A, B waiting, both show the bar. Update in tab 1 activates B, which then controls
// tab 2 too, while tab 2 still runs A's code. Tab 2 keeps A and its bar (nothing reloads it by itself), and its
// own Update reloads it once into B. Before, its Update only cleared the bar, since no worker was waiting.
test('two tabs: after Update in tab 1, tab 2 keeps A and the bar, and its own Update reloads it once into B (#837)', async ({
  context,
  page,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  const tab2 = await context.newPage()
  await tab2.goto('/')
  await expect(tab2.locator('.canvas .react-flow')).toBeVisible()
  expect(await controller(tab2)).not.toBeNull()
  await tab2.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))
  const tab2Loads: number[] = []
  tab2.on('load', () => tab2Loads.push(1))
  const questions: string[] = []
  tab2.on('dialog', (d) => {
    questions.push(d.type())
    void d.dismiss()
  })

  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()
  await expect(tab2.locator('.pwa-update')).toBeVisible()

  await Promise.all([page.waitForEvent('load'), page.locator('.pwa-update button', { hasText: 'Update' }).click()])
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  expect(await stamp(page)).toMatch(/pwagenB/)

  // tab 2: controlled by B now, still A's code, the bar still up, not reloaded
  await tab2.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !r?.waiting))
  await tab2.waitForTimeout(1000)
  expect(await stamp(tab2)).toMatch(/pwagenA/)
  expect(await tab2.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBe(true)
  await expect(tab2.locator('.pwa-update')).toBeVisible()
  expect(tab2Loads).toHaveLength(0)
  // a visibility re-check finds no worker waiting and keeps the bar
  await tab2.bringToFront()
  await tab2.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await tab2.waitForTimeout(500)
  await expect(tab2.locator('.pwa-update')).toBeVisible()

  await Promise.all([tab2.waitForEvent('load'), tab2.locator('.pwa-update button', { hasText: 'Update' }).click()])
  await expect(tab2.locator('.canvas .react-flow')).toBeVisible()
  expect(await stamp(tab2)).toMatch(/pwagenB/)
  expect(await tab2.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBeUndefined()
  await expect(tab2.locator('.pwa-update')).toHaveCount(0)
  await tab2.waitForTimeout(1000)
  expect(tab2Loads).toHaveLength(1) // once
  expect(questions).toEqual([]) // the diagram is saved: no question
})

// #837, the control — a page that was NOT controlled when it started (the first visit, which installed the worker)
// is never served by an older worker. When another tab applies an update it is not taken over (no
// `clientsClaim`), sees no controllerchange, and shows no bar.
test('the control: the first-visit page, uncontrolled, is not marked as left on older code when another tab updates (#837)', async ({
  context,
  page,
}) => {
  await setGen(page, 'a')
  await page.goto('/')
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  await ready(page)
  expect(await controller(page)).toBeNull() // the first visit: installed, not controlled
  const tab2 = await context.newPage()
  await tab2.goto('/')
  await expect(tab2.locator('.canvas .react-flow')).toBeVisible()
  expect(await controller(tab2)).not.toBeNull()

  await stageUpdate(tab2, 'b')
  await expect(tab2.locator('.pwa-update')).toBeVisible()
  await expect(page.locator('.pwa-update')).toHaveCount(0)
  await Promise.all([tab2.waitForEvent('load'), tab2.locator('.pwa-update button', { hasText: 'Update' }).click()])
  expect(await stamp(tab2)).toMatch(/pwagenB/)

  await page.bringToFront()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(1000)
  expect(await controller(page)).toBeNull()
  await expect(page.locator('.pwa-update')).toHaveCount(0)
})

// docs/mobile.md §MV3a / the Canvas edit-lock (uiStore.canvasLocked) is a
// safety guard against accidental edits — it must not be silently dropped by
// a reload the user didn't ask to make, an update-and-reload included. No
// `window.__loop` bridge in this prod build, so this drives the real Templates
// menu + the real Update button, not a store call.
test('applying a waiting update keeps a locked Template locked after reload', async ({ page }) => {
  await setGen(page, 'a')
  await installAndControl(page)

  // Templates are rows of File ▸ Templates (docs/workbench.md §WB2.2)
  await openFileSubmenu(page, 'templates')
  // the one Template that opens locked (the Early MMO opens editable since
  // issue #428); #545 — in the submenu's Games group
  await page.locator('.toolbar__filemenu [data-template-group="games"]').click()
  await page.getByRole('menuitem', { name: /3-zone gacha banner comparison/ }).click()
  const replaceDlg = page.locator('.mcdlg--confirm')
  await expect(replaceDlg).toBeVisible()
  await replaceDlg.getByRole('button', { name: 'Load template' }).click()
  await expect(page.locator('.canvas.canvas--locked')).toBeVisible() // examples/gacha-banner-zones.json ships canvasLocked: true

  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()
  await Promise.all([
    page.waitForEvent('load'),
    page.locator('.pwa-update button', { hasText: 'Update' }).click(),
  ])
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)

  await expect(page.locator('.canvas.canvas--locked')).toBeVisible()
})

test('Update with a run in progress asks once more; cancel keeps the run and does not reload', async ({
  page,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  const base = (await stamp(page)).trim()
  await page.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))

  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()

  await page.locator('.pb-btn--primary', { hasText: 'Play' }).click()
  await expect(page.locator('.pb-btn--primary', { hasText: 'Pause' })).toBeVisible()

  // the "run in progress" prompt is an in-app ConfirmDialog now
  await page.locator('.pwa-update button', { hasText: 'Update' }).click()
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await expect(dlg).toContainText(/run is in progress/i)
  await dlg.getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg).toHaveCount(0)
  await page.waitForTimeout(600)

  expect(await page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBe(true)
  await expect(page.locator('.pb-btn--primary', { hasText: 'Pause' })).toBeVisible()
  expect((await stamp(page)).trim()).toBe(base)
})

test('Update with a run in progress — confirm applies and reloads', async ({ page }) => {
  await setGen(page, 'a')
  await installAndControl(page)
  await page.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))
  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()
  await page.locator('.pb-btn--primary', { hasText: 'Play' }).click()
  await expect(page.locator('.pb-btn--primary', { hasText: 'Pause' })).toBeVisible()

  await page.locator('.pwa-update button', { hasText: 'Update' }).click()
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await Promise.all([
    page.waitForEvent('load'),
    dlg.getByRole('button', { name: /apply and reload|적용하고 다시 로드/i }).click(),
  ])
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  // reloaded exactly once (the sentinel is gone)
  expect(await page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBeUndefined()
})

// issue #759 — the bar also asks when a Monte Carlo run is in flight (`PwaUpdateBar`:
// playback running OR Monte Carlo running); the two tests above start only the playback
// run. Every wait below is on what the screen shows: the cost estimate back (Run enabled),
// the run in flight (the play strip's Monte Carlo progress), the run over (its
// distribution) — never a fixed delay. 20,000 runs x 200 steps of the sample graph keep
// the run in flight for seconds, far longer than Update + Cancel take.
const mcProgress = (page: Page) => page.locator('.pstrip__mcprog')

/** starts a Monte Carlo run and closes its dialog, the run kept going */
async function startMonteCarloAndKeepRunning(page: Page): Promise<void> {
  await openMonteCarloDialog(page)
  const dlg = page.locator('.mcdlg[aria-labelledby="mcdlg-title"]')
  await expect(dlg).toBeVisible()
  const nums = dlg.locator('.mcdlg__field input[type="number"]')
  await nums.nth(0).fill('20000')
  await nums.nth(0).press('Tab')
  await nums.nth(1).fill('200')
  await nums.nth(1).press('Tab')
  const run = dlg.locator('.mcdlg__foot .btn--run')
  await expect(run).toHaveText(/20000/)
  await expect(run).toBeEnabled({ timeout: 30_000 }) // disabled while the cost is "estimating…"
  await run.click()
  await expect(dlg.locator('.mcdlg__progress')).toBeVisible()
  await expect(mcProgress(page)).toBeVisible()
  // while the dialog is open its scrim covers the bar: Update cannot be pressed
  const update = await page.locator('.pwa-update button', { hasText: 'Update' }).boundingBox()
  expect(update).not.toBeNull()
  const covered = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest('.mcdlg__scrim'),
    [update!.x + update!.width / 2, update!.y + update!.height / 2],
  )
  expect(covered).toBe(true)
  await dlg.getByRole('button', { name: /close \(keep running\)/i }).click()
  await expect(dlg).toHaveCount(0)
}

test('Update with a Monte Carlo run in flight asks once more; cancel keeps the run and the bar, and does not reload', async ({
  page,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  const base = (await stamp(page)).trim()
  await page.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))
  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()

  await startMonteCarloAndKeepRunning(page)
  await expect(mcProgress(page)).toBeVisible() // in flight right before Update
  await page.locator('.pwa-update button', { hasText: 'Update' }).click()
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await expect(dlg).toContainText(/run is in progress/i)
  await dlg.getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg).toHaveCount(0)

  await expect(mcProgress(page)).toBeVisible() // still in flight right after Cancel
  await expect(page.locator('.pwa-update')).toBeVisible()
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting))).toBe(true)

  // the run ends on its own, in the same page: no reload happened meanwhile
  await expect(mcProgress(page)).toHaveCount(0, { timeout: 90_000 })
  await expect(page.locator('.dist')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBe(true)
  expect((await stamp(page)).trim()).toBe(base)
  await expect(page.locator('.pwa-update')).toBeVisible()
})

test('Update with a Monte Carlo run in flight — confirm reloads once into the new generation and the run is over', async ({
  page,
}) => {
  await setGen(page, 'a')
  await installAndControl(page)
  await page.evaluate(() => ((window as unknown as { __sentinel: boolean }).__sentinel = true))
  await stageUpdate(page, 'b')
  await expect(page.locator('.pwa-update')).toBeVisible()

  await startMonteCarloAndKeepRunning(page)
  await expect(mcProgress(page)).toBeVisible() // in flight right before Update
  let loads = 0
  page.on('load', () => loads++)
  await page.locator('.pwa-update button', { hasText: 'Update' }).click()
  const dlg = page.locator('.mcdlg--confirm')
  await expect(dlg).toBeVisible()
  await expect(dlg).toContainText(/run is in progress/i)
  await Promise.all([
    page.waitForEvent('load'),
    dlg.getByRole('button', { name: /apply and reload|적용하고 다시 로드/i }).click(),
  ])
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await expect(page.locator('.canvas .react-flow')).toBeVisible()
  // reloaded exactly once, into generation B, with no run in flight and no update waiting
  expect(loads).toBe(1)
  expect(await page.evaluate(() => (window as unknown as { __sentinel?: boolean }).__sentinel)).toBeUndefined()
  expect(await stamp(page)).toContain('pwagenB')
  await expect(mcProgress(page)).toHaveCount(0)
  await expect(page.locator('.pwa-update')).toHaveCount(0)
})
