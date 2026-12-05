import type { Locator, Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { openFileSubmenu, pickTemplate } from './support/workbenchMenus'

// docs/localization.md Slice 2b — the shared in-app ConfirmDialog contract,
// exercised through the Share disclosure (the first flow moved off
// window.confirm). The point is the DIALOG behaviour; Share-specific assertions
// live in share.spec.ts.

// #806 (diagnostic) — the config traces only a first RETRY, so a first try that fails and then passes
// on the retry leaves no trace of the failure. This file keeps the trace of a failed FIRST try (a try
// that passes deletes its trace; the retry is not traced). CI uploads it even when the job is green
// (".github/workflows/ci.yml", "Upload a first-try failure of confirm-dialog.spec.ts"). `trace` is a
// worker option, so this file runs in a worker of its own. No timeout or assertion changes.
test.use({ trace: 'retain-on-first-failure' })

const G = JSON.stringify({
  schema: 'loop-studio/graph',
  version: 1,
  nodes: [
    { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'S', activation: 'automatic', mode: 'pushAny' } },
    { id: 'pool', type: 'pool', position: { x: 240, y: 0 }, data: { kind: 'pool', label: 'P', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' } },
  ],
  edges: [
    { id: 'e', type: 'loop', source: 'src', target: 'pool', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '2' } },
  ],
})

const shareBtn = (page: Page) => page.locator('.toolbar__actions button', { hasText: /^Share$/ })
const dlg = (page: Page) => page.locator('.mcdlg--confirm')

async function stubClipboard(page: Page) {
  await page.addInitScript(() => {
    ;(window as any).__clip = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (t: string) => void (window as any).__clip.push(t) },
    })
  })
}
const clip = (page: Page) => page.evaluate(() => (window as any).__clip as string[])

const snapshot = (page: Page) =>
  page.evaluate(() => {
    const l = (window as any).__loop
    const g = l.graph.getState()
    const s = l.sim.getState()
    return {
      digest: l.revisionIO.currentTargetDigest(),
      canUndo: g.canUndo,
      canRedo: g.canRedo,
      simulationRev: g.simulationRev,
      viewport: l.rf.getViewport(),
      status: s.status,
      values: JSON.stringify(s.values),
      hash: location.hash,
      href: location.href,
      project: JSON.stringify(l.project?.getState?.().open ?? null),
      nodes: g.nodes.length,
    }
  })

test.beforeEach(async ({ page }) => {
  await stubClipboard(page)
  await openApp(page)
  await resetAll(page)
  await importGraph(page, G)
})

test('nothing external happens before Confirm; opening + cancelling is a pure no-op', async ({ page }) => {
  const before = await snapshot(page)

  await shareBtn(page).click()
  await expect(dlg(page)).toBeVisible()
  // dialog is OPEN — still no clipboard write, no address-bar change, no doc change
  expect(await clip(page)).toEqual([])
  expect(await snapshot(page)).toEqual(before)

  await dlg(page).getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg(page)).toHaveCount(0)
  expect(await clip(page)).toEqual([])
  expect(await snapshot(page)).toEqual(before)
})

test('Cancel / Escape / backdrop are the same cancel path', async ({ page }) => {
  const before = await snapshot(page)

  // Escape
  await shareBtn(page).click()
  await expect(dlg(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg(page)).toHaveCount(0)
  expect(await clip(page)).toEqual([])

  // backdrop (mousedown on the scrim, outside the dialog box)
  await shareBtn(page).click()
  await expect(dlg(page)).toBeVisible()
  await page.locator('.mcdlg__scrim').click({ position: { x: 5, y: 5 } })
  await expect(dlg(page)).toHaveCount(0)
  expect(await clip(page)).toEqual([])

  expect(await snapshot(page)).toEqual(before)
})

test('focus is trapped, initial focus is Cancel, and it returns to the trigger on close', async ({ page }) => {
  await shareBtn(page).focus()
  await page.keyboard.press('Enter') // open via keyboard
  await expect(dlg(page)).toBeVisible()

  // initial focus on Cancel — so a stray Enter never fires the confirm
  await expect(dlg(page).getByRole('button', { name: /^cancel$/i })).toBeFocused()

  // Tab cycles inside the dialog only. Since issue #300 the share dialog has a
  // third control, the `Protect with a password` box, which comes first in the
  // document: Cancel → Create link → (wraps) the box → Cancel.
  await page.keyboard.press('Tab')
  await expect(dlg(page).getByRole('button', { name: /create link/i })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dlg(page).locator('[data-share-protect="option"]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dlg(page).getByRole('button', { name: /^cancel$/i })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dlg(page)).toHaveCount(0)
  await expect(shareBtn(page)).toBeFocused() // focus back on the opener
})

test('a locale switch while the dialog is open re-renders it in the new locale', async ({ page }) => {
  await shareBtn(page).click()
  await expect(dlg(page)).toContainText('Create a share link?')

  await page.evaluate(() => (window as any).__loop.i18n.getState().setLocale('ko'))
  await expect(dlg(page)).toContainText('공유 링크를 만들까요?')
  await expect(dlg(page).getByRole('button', { name: '취소' })).toBeVisible()
  await expect(dlg(page).getByRole('button', { name: '링크 만들기' })).toBeVisible()

  await page.evaluate(() => (window as any).__loop.i18n.getState().setLocale('en'))
})

test('double-clicking Confirm runs the effect once', async ({ page }) => {
  await shareBtn(page).click()
  const confirm = dlg(page).getByRole('button', { name: /create link/i })
  await confirm.dblclick()
  await expect(page.locator('.share-pop')).toBeVisible()
  // exactly one clipboard write — the second click hit a closed dialog / busy guard
  expect(await clip(page)).toHaveLength(1)
})

// review, Lumi 2026-09-16 (useOutsideDismiss.ts): the test above uses
// Playwright's `.dblclick()`, whose two clicks land ~2ms apart — far faster
// than a real double-click, or the OS's own configured double-click
// interval (both can be 100-250ms+). A fix that only accounted for the fast
// case wouldn't actually be safe. This drives the same two clicks through
// CDP directly (`Input.dispatchMouseEvent` with an explicit `clickCount`,
// the same signal a real OS gives the browser for a real double-click) with
// a genuine 150ms wait in between, so it exercises the fix
// (`event.detail`-gated dismiss) rather than the frame-timing coincidence a
// fast synthetic double-click alone would have masked.
test('a slower (150ms apart) double-click on Confirm still keeps the panel open', async ({ page }) => {
  await shareBtn(page).click()
  const confirm = dlg(page).getByRole('button', { name: /create link/i })
  const box = (await confirm.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await page.waitForTimeout(150)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 2 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 2 })

  await expect(page.locator('.share-pop')).toBeVisible()
  expect(await clip(page)).toHaveLength(1)
})

// docs/localization.md Slice 2b — one E2E per destructive flow proving nothing
// runs before Confirm (Lumi's 2b-2 acceptance condition).
const exportItem = (page: Page, name: RegExp) =>
  page.locator('.toolbar__actions .menu__pop .menu__item').filter({ has: page.locator('.menu__name', { hasText: name }) })

test('Templates replace: Cancel loads nothing (no graph change, no rev bump)', async ({ page }) => {
  const before = await snapshot(page)
  await pickTemplate(page) // File ▸ Templates, the first one
  await expect(dlg(page)).toBeVisible()
  expect(await snapshot(page)).toEqual(before) // dialog OPEN — still nothing loaded
  await dlg(page).getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg(page)).toHaveCount(0)
  expect(await snapshot(page)).toEqual(before)
})

test('Export Project revision: Cancel writes no file and no project header', async ({ page }) => {
  const before = await snapshot(page)
  await openFileSubmenu(page, 'export')
  const dl = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
  await exportItem(page, /Project revision/).click()
  await expect(dlg(page)).toBeVisible()
  await dlg(page).getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg(page)).toHaveCount(0)
  expect(await dl).toBeNull() // no download
  expect(await snapshot(page)).toEqual(before) // no exportProjectRevision side effect
})

test('Export Workspace JSON: Cancel writes no file', async ({ page }) => {
  await page.evaluate(() => {
    const s = (window as any).__loop.sim.getState()
    s.advance()
    s.advance()
  })
  await openFileSubmenu(page, 'export')
  const dl = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
  await exportItem(page, /Workspace JSON/).click()
  await expect(dlg(page)).toBeVisible()
  await expect(dlg(page)).toContainText(/save this workspace/i)
  await dlg(page).getByRole('button', { name: /^cancel$/i }).click()
  await expect(dlg(page)).toHaveCount(0)
  expect(await dl).toBeNull()
})

// A rapid double-click dispatched as two separate Playwright commands
// (`.dblclick()`, or two `.click()`s) round-trips through CDP with enough of
// a gap between them for the first click's own effect — the dialog closing —
// to detach the button before the second command lands. That race is a
// Playwright-harness artifact, not the real guard under test, so both clicks
// are fired synchronously in-page instead: this is what actually reproduces
// "two clicks handled in the same tick" against the `firedRef` guard in
// ConfirmDialog.tsx.
async function syncDoubleClick(locator: Locator) {
  const handle = await locator.elementHandle()
  await handle!.evaluate((el) => {
    ;(el as HTMLElement).click()
    ;(el as HTMLElement).click()
  })
}

test('Export Project revision: a rapid double-click on Confirm downloads exactly once', async ({ page }) => {
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))

  await openFileSubmenu(page, 'export')
  await exportItem(page, /Project revision/).click()
  await expect(dlg(page)).toBeVisible()

  await syncDoubleClick(dlg(page).getByRole('button', { name: /^export revision$/i }))
  await expect(dlg(page)).toHaveCount(0)
  await page.waitForTimeout(300) // let a stray second download land if the guard failed
  expect(downloads).toHaveLength(1)
})

test('Export Workspace JSON: a rapid double-click on Confirm downloads exactly once', async ({ page }) => {
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))

  await openFileSubmenu(page, 'export')
  await exportItem(page, /Workspace JSON/).click()
  await expect(dlg(page)).toBeVisible()

  await syncDoubleClick(dlg(page).getByRole('button', { name: /^save workspace$/i }))
  await expect(dlg(page)).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(downloads).toHaveLength(1)
})

// [P2] review round 2, 2026-09-16 — the two tests above only prove the guard
// blocks a SECOND click within one open; they say nothing about whether it
// correctly re-arms for the NEXT open. A guard that never resets (stuck
// permanently closed) would make every one-open test above pass trivially —
// it would just also silently break every later confirm, forever. This test
// opens the SAME dialog twice, running a synchronous double-click each time,
// and checks each open landed exactly one download of its own.
test('Export Project revision: the guard re-arms for a second open, one download per open', async ({ page }) => {
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))

  await openFileSubmenu(page, 'export')
  await exportItem(page, /Project revision/).click()
  await expect(dlg(page)).toBeVisible()
  await syncDoubleClick(dlg(page).getByRole('button', { name: /^export revision$/i }))
  await expect(dlg(page)).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(downloads).toHaveLength(1) // exactly one from the first open

  await openFileSubmenu(page, 'export')
  await exportItem(page, /Project revision/).click()
  await expect(dlg(page)).toBeVisible()
  await syncDoubleClick(dlg(page).getByRole('button', { name: /^export revision$/i }))
  await expect(dlg(page)).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(downloads).toHaveLength(2) // one more from the second open — not stuck, not doubled
})
