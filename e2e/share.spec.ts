import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test, waitForAppReady } from './support/loop'

// SEMANTICS-U.md loop-share/1 — the `Share` button (§U7), the §U3.1 8 KiB hard
// reject, the Clipboard-API fallback, and the boot-time `#g1=` load (§U5),
// exercised through the real UI.

type Bridge = {
  __loop: Record<string, { getState: () => any } & Record<string, unknown>> & {
    autosave: { flush: () => void }
  }
}

/** Stub `navigator.clipboard.writeText` so tests can read what was copied and
 *  force the failure path. `window.__clipMode = 'fail'` makes it throw. */
async function stubClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    ;(window as any).__clipWrites = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (t: string) => {
          if ((window as any).__clipMode === 'fail') throw new Error('denied')
          ;(window as any).__clipWrites.push(t)
        },
      },
    })
  })
}

const clipWrites = (page: Page) => page.evaluate(() => (window as any).__clipWrites as string[])
const locationParts = (page: Page) =>
  page.evaluate(() => ({ hash: location.hash, href: location.href, origin: location.origin, pathname: location.pathname }))

/** A real cross-document load of `url` (Playwright treats a hash-only `goto` as
 *  same-document and would not remount `ShareLoader`), then wait for the app to
 *  boot AND for `ShareLoader` to settle the fragment (a `#g<n>` fragment is
 *  gone once consumed; a foreign fragment stays). */
async function freshGoto(page: Page, url: string): Promise<void> {
  await page.goto('about:blank')
  await page.goto(url)
  await waitForAppReady(page)
  await page.waitForFunction(() => Boolean((window as any).__loop))
  await page.waitForFunction(() => !/^#g\d/.test(location.hash), undefined, { timeout: 5000 })
}

const shareBtn = (page: Page) => page.locator('.toolbar__actions button', { hasText: /^Share$/ })
const sharePop = (page: Page) => page.locator('.share-pop')

// §U4 — the disclosure is an in-app ConfirmDialog now (docs/localization.md
// Slice 2b), not window.confirm. Nothing runs until "Create link" is clicked.
const disclosure = (page: Page) => page.locator('.mcdlg--confirm')
async function openShare(page: Page, choice: 'accept' | 'cancel' = 'accept') {
  await shareBtn(page).click()
  await expect(disclosure(page)).toBeVisible()
  await expect(disclosure(page)).toContainText(/anyone with it/i)
  const name = choice === 'accept' ? /create link|링크 만들기/i : /^cancel$|^취소$/i
  await disclosure(page).getByRole('button', { name }).click()
}

// A share link is always built on this fixed public base (vite `define`
// `__SHARE_BASE_URL__`), never on `location` — so a link made on localhost / a
// Preview deploy / file:// still opens for its recipient.
const SHARE_BASE = 'https://cozy-loop-studio.pages.dev/'
/** open a share `url`'s payload against the LOCAL server (the url itself points
 *  at the production host, which the tests must not navigate to). */
const openPayloadLocally = (page: Page, url: string) =>
  freshGoto(page, `/#g1=${url.split('#g1=')[1]}`)

/** Build a distinctive graph through the bridge: Source "α ⚙" ─3→ Pool "β 보물". */
async function seedGraph(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    g.newGraph()
    g.addNodeAt('source', { x: 0, y: 0 })
    g.addNodeAt('pool', { x: 240, y: 0 })
    const [s, p] = (window as unknown as Bridge).__loop.graph.getState().nodes
    const gs = (window as unknown as Bridge).__loop.graph.getState()
    gs.updateNodeData(s.id, { label: 'α ⚙' })
    gs.updateNodeData(p.id, { label: 'β 보물' })
    gs.onConnect({ source: s.id, target: p.id, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
    const e = (window as unknown as Bridge).__loop.graph.getState().edges[0]
    gs.setEdgeData(e.id, { kind: 'resource', flow: '3' })
  })
}

const labelsOf = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Bridge).__loop.graph.getState().nodes.map((n: any) => n.data.label).sort(),
  )

test.beforeEach(async ({ page }) => {
  await stubClipboard(page)
  await openApp(page)
  await resetAll(page)
})

// docs/toolbar-responsive.md — the fixed Tier-1 canonical order is
// `Module → File → Data → Share → Settings → Help`; Import/Export are now
// inside `File ▾`'s own popover, not flat top-level buttons, so Share's
// position is checked against Data/Settings instead.
// The workbench (docs/workbench.md §WB2, 2026-10): the menu bar reads File ·
// Edit · View · Insert · Data · Run · Help, with Share at the far end — still
// a standalone button, not a menu.
test('Share sits at the far end of the menu bar, after Help, kept standalone', async ({ page }) => {
  const labels = await page.locator('.toolbar__actions .toolbar__slot button').allInnerTexts()
  const compact = labels.map((s) => s.trim()).filter(Boolean)
  expect(compact).toContain('Share')
  expect(compact.indexOf('Share')).toBeGreaterThan(compact.indexOf('Help'))
  expect(compact.indexOf('Share'), 'nothing after Share').toBe(compact.length - 1)
  const share = page.locator('.toolbar__actions .toolbar__slot button', { hasText: /^Share$/ })
  // it opens its dialog (`aria-haspopup="dialog"`), never a menu
  await expect(share, 'a button that acts, not a menu trigger').not.toHaveAttribute('aria-haspopup', /^(menu|true)$/)
})

test('happy path: disclosure → link copied, shown selectably, address bar untouched', async ({
  page,
}) => {
  await seedGraph(page)
  const before = await locationParts(page)

  await openShare(page)

  await expect(sharePop(page)).toBeVisible()
  await expect(page.locator('.share-pop__status')).toHaveText(/copied/i)
  const url = await page.locator('.share-pop__url').inputValue()
  // built on the fixed PUBLIC base, not on this localhost origin
  expect(url).toMatch(
    new RegExp(`^${SHARE_BASE.replace(/[.]/g, '\\.')}#g1=[A-Za-z0-9_-]+$`),
  )
  expect(url).not.toContain('localhost')
  expect(url).not.toMatch(/\bnull\b/)

  expect(await clipWrites(page)).toEqual([url]) // exactly what the field shows
  const after = await locationParts(page)
  expect(after.href).toBe(before.href) // Share never touches the address bar
  expect(after.hash).toBe('')
})

test('the link base is the production URL even on a non-production host', async ({ page }) => {
  await seedGraph(page)
  await openShare(page)
  const url = await page.locator('.share-pop__url').inputValue()
  expect(url.startsWith(`${SHARE_BASE}#g1=`)).toBe(true)
  expect(url).not.toContain(new URL(page.url()).host) // not the dev host
})

test('disclosure cancelled ⇒ nothing: no popover, no clipboard write, no address change', async ({
  page,
}) => {
  await seedGraph(page)
  const before = await locationParts(page)
  await openShare(page, 'cancel')
  await page.waitForTimeout(200)
  await expect(disclosure(page)).toHaveCount(0)
  await expect(sharePop(page)).toHaveCount(0)
  expect(await clipWrites(page)).toEqual([])
  expect((await locationParts(page)).href).toBe(before.href)
})

test('Clipboard API denied ⇒ the link is still shown for manual copy', async ({ page }) => {
  await seedGraph(page)
  await page.evaluate(() => ((window as any).__clipMode = 'fail'))
  await openShare(page)

  await expect(sharePop(page)).toBeVisible()
  await expect(page.locator('.share-pop__status')).toHaveText(/copy this link/i)
  const url = await page.locator('.share-pop__url').inputValue()
  expect(url).toContain('#g1=')
  expect(await clipWrites(page)).toEqual([]) // nothing landed on the clipboard
})

test('over 8 KiB ⇒ alert, and NEITHER the clipboard NOR the address bar change', async ({
  page,
}) => {
  await seedGraph(page)
  await page.evaluate(() => ((window as any).__shareMaxBytes = 200)) // DEV seam: tiny cap
  const before = await locationParts(page)

  // the too-large notice stays a native alert (a terminal error, not a confirm)
  const seen: string[] = []
  page.on('dialog', (d) => {
    seen.push(`${d.type()}:${d.message().slice(0, 20)}`)
    void d.accept()
  })
  await openShare(page)
  await page.waitForTimeout(300)

  expect(seen.some((s) => s.startsWith('alert'))).toBe(true)
  await expect(sharePop(page)).toHaveCount(0)
  expect(await clipWrites(page)).toEqual([])
  expect((await locationParts(page)).href).toBe(before.href)
})

test('round-trip: opening the copied link restores the graph and strips the fragment', async ({
  page,
}) => {
  await seedGraph(page)
  const expected = await labelsOf(page)

  await openShare(page)
  const url = await page.locator('.share-pop__url').inputValue()

  // clear persistence so the shared link opens on a pristine boot (no prompt).
  // Settle the pending autosave FIRST: the pagehide flush on the navigation
  // below would otherwise re-persist the graph after the clear.
  await page.evaluate(() => {
    ;(window as unknown as Bridge).__loop.autosave.flush()
    localStorage.clear()
  })
  await openPayloadLocally(page, url) // url points at production; open its payload here

  expect(await labelsOf(page)).toEqual(expected)
  expect((await locationParts(page)).hash).toBe('')
  const st = await page.evaluate(() => {
    const L = (window as unknown as Bridge).__loop
    return { sim: L.sim.getState().status, rev: L.graph.getState().simulationRev, pristine: L.graph.getState().pristineSample }
  })
  expect(st.sim).not.toBe('running')
  expect(st.rev).toBe(1) // exactly one bump from the load
  expect(st.pristine).toBe(false)
})

test('foreign fragment (#section) is left in the address bar; app boots normally', async ({
  page,
}) => {
  await freshGoto(page, '/#section-2')
  expect((await locationParts(page)).hash).toBe('#section-2')
})

test('an unsupported `#g2=` link boots normally and the dead fragment is stripped', async ({
  page,
}) => {
  await freshGoto(page, '/#g2=AAAABBBB')
  expect((await locationParts(page)).hash).toBe('')
  // no console.error (the base fixture asserts this); a console.warn is expected
})

test('a malformed `#g1` link boots normally and the fragment is stripped', async ({ page }) => {
  await freshGoto(page, '/#g1')
  expect((await locationParts(page)).hash).toBe('')
})

test('a modified session prompts before replacing; Cancel keeps the graph, OK replaces it', async ({
  page,
}) => {
  await seedGraph(page)
  const original = await labelsOf(page)

  await openShare(page) // the disclosure is an in-app dialog
  const url = await page.locator('.share-pop__url').inputValue()

  // diverge the graph so the next boot is NOT pristine, and let the store's
  // debounced (400 ms) localStorage save land before we navigate away
  await page.evaluate(() => {
    const gs = (window as unknown as Bridge).__loop.graph.getState()
    gs.addNodeAt('end', { x: 500, y: 0 })
    gs.updateNodeData(gs.nodes.at(-1).id, { label: 'DIVERGED' })
  })
  await page.waitForTimeout(600)

  // Cancel the replace → keep the diverged graph, fragment still stripped
  page.once('dialog', (d) => {
    expect(d.message()).toMatch(/replaced/i)
    void d.dismiss()
  })
  await openPayloadLocally(page, url)
  expect(await labelsOf(page)).toContain('DIVERGED')
  expect((await locationParts(page)).hash).toBe('')

  // Accept the replace → the shared graph wins
  page.once('dialog', (d) => void d.accept())
  await openPayloadLocally(page, url)
  expect(await labelsOf(page)).toEqual(original)
  expect((await locationParts(page)).hash).toBe('')
})

// ── saved frames travel with the link and never leak across documents ────
const frameSnap = (page: Page) =>
  page.evaluate(() => (window as unknown as Bridge).__loop.frame.getState().snapshot())

test('a link carries the document’s saved frames; opening it restores them and drops the session’s own', async ({
  page,
}) => {
  await seedGraph(page)
  await page.evaluate(() => {
    const f = (window as unknown as Bridge).__loop.frame.getState()
    const id = f.addFrame({ x: -40, y: -60, w: 420, h: 220 })
    f.renameFrame(id, 'Shared zone')
  })
  const expected = await frameSnap(page)
  expect(expected).toHaveLength(1)

  await openShare(page)
  const url = await page.locator('.share-pop__url').inputValue()

  // a fresh session with its OWN, different frame — it must not survive the link
  await page.evaluate(() => {
    ;(window as unknown as Bridge).__loop.autosave.flush()
    localStorage.clear()
  })
  await freshGoto(page, '/')
  await page.evaluate(() => {
    const f = (window as unknown as Bridge).__loop.frame.getState()
    const id = f.addFrame({ x: 900, y: 900, w: 50, h: 50 })
    f.renameFrame(id, 'Stale local frame')
  })
  // that frame edit makes this a MODIFIED session (and, since the pending
  // autosave is flushed on the navigation, a persisted one) — so the link
  // asks before replacing; accept it
  page.once('dialog', (d) => {
    expect(d.message()).toMatch(/replaced/i)
    void d.accept()
  })
  await openPayloadLocally(page, url)

  expect(await frameSnap(page)).toEqual(expected)
  await expect(page.locator('.frame-layer__label, .lgr-frame__label').filter({ hasText: 'Shared zone' })).toHaveCount(1)
  await expect(page.locator('text=Stale local frame')).toHaveCount(0)
})

// #420 — a link whose node entry has no `data`. Fixed payloads — `encodeShareText`
// of a `loop-studio/graph` document with `nodes: [a pool "P", { id: 'n',
// position: { x: 0, y: 80 } }]`, no edges — so the spec does not depend on the
// encoder at runtime. At `layoutVersion: 0` (issue #344) the old re-placement met
// it: before #420 the loader rejected inside `loadDoc`, the fragment stayed (so
// `freshGoto`'s wait for it to go timed out) and the Welcome card, which waits
// for the boot to settle, never appeared. At `layoutVersion: 1` it passed the
// reader and failed during the apply, with part of it applied. Since #645 the
// reader refuses both (`bad-node`), before any store change.
const NO_DATA_PAYLOADS = {
  'layoutVersion 0': 'eJxljk0KwjAQhe_y1iNG3cicwpUb6SKa0A7GTGjSYim5u7QqLtw9Pt7fjHzr_MOCEVTTJpfBiW7b3qYOhNH3WTSCd4RgJx3K-UsMIarzGXyZIQ6MBEKZkl-kagAhaZayumc8wXtjCBPYVIKzxS74LtH9AsFefQDjBIJEKWID-FArfSbif-m78mhqbQjeteujpr4ACuxErw',
  'layoutVersion 1': 'eJxljk0KwjAQhe_y1iNG3cicwpUb6SKa0A7GTGjSYim5u7QKCu4eH-9vRr51_mHBCKppk8vgRLdtb1MHwuj7LBrBO0Kwkw7l_EOiOp_BlxniwEgglCn5RaoGEJJmKat7xhO8N4YwgU0lOFvsgu8S3TcQ7NUHME4gSJQiNoAPtdJnIv6XviuPptaG4F27PmrqCwuLRLA',
}

for (const [layout, payload] of Object.entries(NO_DATA_PAYLOADS)) test(`#420 / #645 — a link with a node that has no data (${layout}) on a first run: fragment stripped, the current document kept, the Welcome card still appears`, async ({ page }) => {
  // first-run state: the support fixture seeds the tour as dismissed; override
  // it the way guided-tour.spec.ts does (registered later, so it wins)
  await page.addInitScript(() => {
    try {
      if (sessionStorage.getItem('__tour_seeded')) return
      sessionStorage.setItem('__tour_seeded', '1')
      localStorage.removeItem('loop-studio/guided-tour/1')
    } catch {
      /* ignore */
    }
  })
  await freshGoto(page, `/#g1=${payload}`) // waits for the app AND for the fragment to be gone
  expect((await locationParts(page)).hash).toBe('')
  // the link's own nodes never arrived (the e2e fixture boots an empty document, so the count itself says nothing)
  const ids = await page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.map((n: { id: string }) => n.id))
  expect(ids).not.toContain('n')
  expect(ids).not.toContain('p')
  await expect(page.locator('.tour-card')).toBeVisible() // the boot settled: `consumeShareLink` resolved
})
