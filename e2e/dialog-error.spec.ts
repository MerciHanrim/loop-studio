import type { Page } from '@playwright/test'
import { expect, openApp, test } from './support/loop'
import { openMonteCarloDialog } from './support/workbenchMenus'

// #898 step 3 (Lumi, 2026-12-15, S3) — an error in a dialog that reads the open document. The dialog is wrapped where
// it is mounted (`DialogBoundary`), so an error in the dialog component's OWN render is caught as well as one in a
// component drawn inside it. A small recovery dialog takes its place: the dialog's title, Close, one line. Focus starts
// on Close and stays inside; Escape and Close go through the owner's close, and focus goes back to what opened it; the
// dialog then opens again from fresh. Saving stops as after a panel's error, and stays stopped through closing and
// opening again, until a reload.
// The errors come from the development-only probes: `__loop.crash.arm('render', 'dialog')` makes the probe drawn inside
// the open dialog throw (a child), `'dialog-self'` makes the dialog's own render throw at its next render
// (`crashInRender`).

const WORK_KEY = 'loop-studio:graph:v1'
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

const stopped = (page: Page) => page.locator('[data-dialog-stopped]')
const stoppedClose = (page: Page) => stopped(page).locator('.mcdlg__x')
const notice = (page: Page) => page.locator('[data-panel-error-notice]')
const record = (page: Page) => page.evaluate((k) => localStorage.getItem(k), WORK_KEY)
const labelIn = (text: string | null, id: string): unknown =>
  text === null ? null : (JSON.parse(text).nodes as { id: string; data: { label: unknown } }[]).find((n) => n.id === id)?.data.label
const act = (page: Page, code: string) => page.evaluate((c) => new Function('__loop', c)((window as unknown as { __loop: unknown }).__loop), code)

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

function expectOnlyTheError(errors: string[], says: RegExp): void {
  expect(errors.length, 'the error was reported').toBeGreaterThan(0)
  expect(errors.filter((e) => !says.test(e) && !/error boundary|The above error occurred|DialogBoundary|PanelBoundary/i.test(e))).toEqual([])
  errors.length = 0
}

async function savedRename(page: Page, name: string): Promise<string> {
  await act(page, `__loop.graph.getState().updateNodeData('tank', { label: ${JSON.stringify(name)} })`)
  await expect.poll(async () => labelIn(await record(page), 'tank')).toBe(name)
  return (await record(page))!
}

/** an edit, then three times the debounce: the record is still `saved`, byte for byte */
async function editIsNotSaved(page: Page, saved: string, name: string): Promise<void> {
  await act(page, `__loop.graph.getState().updateNodeData('tank', { label: ${JSON.stringify(name)} })`)
  await page.waitForTimeout(1200)
  expect(await record(page)).toBe(saved)
}

/** the recovery dialog: its title, focus on Close, Tab and Shift+Tab stay there, the notice at the top */
async function expectRecovery(page: Page, title: string): Promise<void> {
  await expect(stopped(page)).toBeVisible()
  await expect(stopped(page).locator('.mcdlg__head')).toContainText(title)
  await expect(stopped(page).locator('[data-panel-error="dialog"]')).toContainText('This part stopped because of an error.')
  await expect(stoppedClose(page)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(stoppedClose(page)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(stoppedClose(page)).toBeFocused()
  await expect(notice(page)).toHaveCount(1)
  await expect(page.locator('[data-crash]')).toHaveCount(0)
}

/** what the Monte Carlo dialog gives focus back to (`mcReturnFocus`) */
const mcOpenerFocused = (page: Page) =>
  page.evaluate(() => {
    const shown = (el: Element | null) => (el && el.getClientRects().length > 0 ? el : null)
    const want = shown(document.querySelector('.pstrip__mc button')) ?? shown(document.querySelector('[data-menu="run"] > .wb-mb')) ?? shown(document.querySelector('.toolbar__overflow-btn'))
    return want !== null && document.activeElement === want
  })

test.describe('#898 step 3 — an error in a dialog that reads the document (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'the phone case is its own test below')

  test('control: Monte Carlo opens and closes with no recovery dialog, and an edit is saved', async ({ page }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await openMonteCarloDialog(page)
    await expect(page.locator('.mcdlg')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.mcdlg')).toHaveCount(0)
    await expect(stopped(page)).toHaveCount(0)
    await savedRename(page, 'Edited')
    await expect(notice(page)).toHaveCount(0)
  })

  test('Monte Carlo, a component inside it throws while it is open: recovery dialog, Escape, focus back, opens again; saving stays stopped', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')
    await openMonteCarloDialog(page)
    await page.locator('.mcdlg input').first().focus()

    await act(page, `__loop.crash.arm('render', 'dialog')`)
    await expectRecovery(page, 'Monte Carlo')
    expectOnlyTheError(errors, /test-crash: a render threw in dialog/)
    await editIsNotSaved(page, saved, 'After the error')

    await page.keyboard.press('Escape')
    await expect(stopped(page)).toHaveCount(0)
    expect(await mcOpenerFocused(page)).toBe(true)

    await act(page, `__loop.crash.disarm()`)
    await openMonteCarloDialog(page)
    await expect(page.locator('.mcdlg:not(.mcdlg--stopped)')).toBeVisible()
    await expect(stopped(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await editIsNotSaved(page, saved, 'After opening again')
    await expect(notice(page)).toHaveCount(1)
  })

  test("Monte Carlo, its own render throws as it opens: recovery dialog, Close, focus back, opens again", async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')

    await act(page, `__loop.crash.arm('render', 'dialog-self')`)
    await openMonteCarloDialog(page).catch(() => {}) // the helper waits for the real dialog
    await expectRecovery(page, 'Monte Carlo')
    expectOnlyTheError(errors, /test-crash: a dialog's own render threw/)

    await stoppedClose(page).click()
    await expect(stopped(page)).toHaveCount(0)
    expect(await mcOpenerFocused(page)).toBe(true)

    await act(page, `__loop.crash.disarm()`)
    await openMonteCarloDialog(page)
    await expect(page.locator('.mcdlg:not(.mcdlg--stopped)')).toBeVisible()
    await page.keyboard.press('Escape')
    await editIsNotSaved(page, saved, 'After opening again')
  })

  test('the data-import wizard at its second step, its own render throws: recovery dialog, Escape, focus back to Data, opens again at the first step', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const saved = await savedRename(page, 'Edited')
    const dataBtn = page.getByRole('button', { name: 'Data' })
    const wizard = page.locator('.mcdlg--dataimport')
    await dataBtn.click()
    await page.getByRole('menuitem').first().click()
    await expect(wizard).toBeVisible()
    await wizard.locator('.import__table').first().getByLabel('Table name').fill('Items')
    await wizard.getByPlaceholder('Paste CSV or TSV text here').fill('item_key,weight\nitm_a,10')
    const head = wizard.locator('.import__table').first().locator('.import__preview thead tr').first()
    await head.locator('select').nth(0).selectOption('key')
    await head.locator('select').nth(1).selectOption('number')
    await wizard.getByRole('button', { name: 'Next' }).click()
    await expect(wizard.locator('.import__placement')).toBeVisible()

    // armed, then the wizard's next render (Back) throws in its own render
    await act(page, `__loop.crash.arm('render', 'dialog-self')`)
    await wizard.getByRole('button', { name: 'Back' }).click()
    await expectRecovery(page, 'Import')
    expectOnlyTheError(errors, /test-crash: a dialog's own render threw/)
    await editIsNotSaved(page, saved, 'After the error')

    await page.keyboard.press('Escape')
    await expect(stopped(page)).toHaveCount(0)
    await expect(wizard).toHaveCount(0)
    await expect(dataBtn).toBeFocused()

    await act(page, `__loop.crash.disarm()`)
    await dataBtn.click()
    await page.getByRole('menuitem').first().click()
    await expect(wizard).toBeVisible()
    await expect(wizard.locator('.import__placement')).toHaveCount(0)
    await expect(wizard.locator('.import__table').first().getByLabel('Table name')).toHaveValue('')
    await page.keyboard.press('Escape')
    await editIsNotSaved(page, saved, 'After opening again')
  })

  test('the data-import wizard, a component inside it throws at the first step: Close, focus back to Data', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    const dataBtn = page.getByRole('button', { name: 'Data' })
    await dataBtn.click()
    await page.getByRole('menuitem').first().click()
    await expect(page.locator('.mcdlg--dataimport')).toBeVisible()
    await act(page, `__loop.crash.arm('render', 'dialog')`)
    await expectRecovery(page, 'Import')
    expectOnlyTheError(errors, /test-crash: a render threw in dialog/)
    await stoppedClose(page).click()
    await expect(stopped(page)).toHaveCount(0)
    await expect(dataBtn).toBeFocused()
  })
})

/** a revision of the open document and a proposal of it (as e2e/review-dialog-contract.spec.ts). The revision's
 *  header is written to the work record at once (`setAutosaveProjectHeader`), so the saved bytes are read after it */
async function prepareReview(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const w = window as unknown as { __loop: Record<string, any>; __proposal: unknown }
    const l = w.__loop
    let s = 0
    const mint = (p: string) => `${p}_${String(s++).padStart(26, '0')}`
    const plan = l.project.getState().planRevision({ now: '2026-12-15T00:00:00Z', mint })
    l.project.getState().commitRevisionExport(plan.plan)
    const pp = l.project.getState().planProposal({ now: '2026-12-15T01:00:00Z', mint })
    w.__proposal = await l.revisionIO.routeImport(pp.text)
  })
}
const openReview = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __loop: Record<string, any>; __proposal: unknown }
    w.__loop.review.getState().open(w.__proposal)
  })

test.describe('#898 step 3 — Review on the phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('its own render throws as it opens: the recovery dialog (not a sheet), Escape, focus back, opens again as a sheet', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await prepareReview(page)
    const saved = await savedRename(page, 'Edited')
    const more = page.locator('.mob-more')
    await more.focus()

    await act(page, `__loop.crash.arm('render', 'dialog-self')`)
    await openReview(page)
    await expectRecovery(page, 'Review')
    expectOnlyTheError(errors, /test-crash: a dialog's own render threw/)
    await expect(page.locator('.sheet--review')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await expect(stopped(page)).toHaveCount(0)
    await expect(more).toBeFocused()
    await editIsNotSaved(page, saved, 'After the error')

    await act(page, `__loop.crash.disarm()`)
    await openReview(page)
    await expect(page.locator('.sheet--review')).toBeVisible()
    await expect(stopped(page)).toHaveCount(0)
  })

  test('a component inside it throws while the sheet is open: recovery dialog, Close, focus back', async ({ page, errors }) => {
    await seedRecord(page, DOC)
    await openApp(page)
    await prepareReview(page)
    const more = page.locator('.mob-more')
    await more.focus()
    await openReview(page)
    await expect(page.locator('.sheet--review')).toBeVisible()

    await act(page, `__loop.crash.arm('render', 'dialog')`)
    await expectRecovery(page, 'Review')
    expectOnlyTheError(errors, /test-crash: a render threw in dialog/)
    await expect(page.locator('.sheet--review')).toHaveCount(0)

    await stoppedClose(page).click()
    await expect(stopped(page)).toHaveCount(0)
    await expect(more).toBeFocused()
  })
})
