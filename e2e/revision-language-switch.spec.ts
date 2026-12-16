import type { Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { openExampleFile } from './support/replaceQuestion'
import { pickTemplate } from './support/workbenchMenus'

// #858 (docs/template-label-overlay.md §TLO11 / §TLO12) — while a Project revision or proposal header is open, a
// language switch through Settings ▸ Language keeps the document's official Template strings, so the revision
// chip stays clean, Make a proposal is allowed and an unchanged proposal stays `exact`. A reload in a non-English
// interface keeps it too. With no header open, the switch relabels as before. The revision export and the proposal
// go through the store (the file dialogs are not the question); the switch, the reload and the chip are real.

type L = { __loop: Record<string, any> }

const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang)

async function pickLocale(page: Page, code: string) {
  const trigger = page.locator('.lang-switch').first()
  let openedSettings = false
  if (!(await trigger.isVisible().catch(() => false))) {
    await page.locator('.toolbar__actions .wb-viewmenu > .wb-mb').click()
    openedSettings = true
  }
  if ((await trigger.getAttribute('aria-expanded')) === 'true') await page.keyboard.press('Escape')
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const item = page.locator(`.lang-menu__item[data-locale="${code}"]`)
  await expect(item).toBeVisible()
  await item.click()
  await expect.poll(() => htmlLang(page)).toBe(code)
  if (openedSettings) await page.keyboard.press('Escape')
}

/** the document's text and both history stacks, the header's flag, the chip */
const state = (page: Page) =>
  page.evaluate(() => {
    const X = (window as unknown as L).__loop
    const g = X.graph.getState()
    return {
      text: JSON.stringify({
        nodes: g.nodes.map((n: { id: string; data: { label?: string } }) => [n.id, n.data.label]),
        frames: X.frame.getState().frames.map((f: { id: string; label: string }) => [f.id, f.label]),
        timetables: g.timetables.map((t: { id: string; label: string }) => [t.id, t.label]),
        phases: g.phases.map((p: { id: string; label: string }) => [p.id, p.label]),
        past: g.past.length,
        future: g.future.length,
      }),
      dirty: X.project.getState().dirty,
      role: X.project.getState().open?.role ?? null,
    }
  })
const chipChanged = (page: Page) => page.locator('.rev-chip.rev-chip--dirty')

/** 2026-12-16 — the General and Standard gachas left File ▸ Templates (`menu: false`); they open from their model
 *  files, with the file's English labels, which a switch relabels as the Template's (§TLO11) */
const HIDDEN = new Set(['gacha-general', 'gacha-standard'])

async function exportedTemplate(page: Page, id: string): Promise<string> {
  await page.evaluate(() => {
    const X = (window as unknown as L).__loop
    X.project.getState().clear()
    X.review.getState().close()
  })
  if (HIDDEN.has(id)) {
    await openExampleFile(page, id)
  } else {
    await pickTemplate(page, id)
    const confirm = page.locator('.mcdlg--confirm .mcdlg__foot .btn--primary')
    if (await confirm.isVisible().catch(() => false)) await confirm.click()
  }
  await expect.poll(() => page.evaluate(() => (window as unknown as L).__loop.graph.getState().nodes.length)).toBeGreaterThan(3)
  return page.evaluate(() => {
    const P = (window as unknown as L).__loop.project.getState()
    const plan = P.planRevision({})
    if (!plan.ok) throw new Error('plan')
    P.commitRevisionExport(plan.plan)
    const p0 = (window as unknown as L).__loop.project.getState().planProposal({})
    if (!p0.ok) throw new Error('p0')
    return p0.text as string
  })
}

const proposalAllowed = (page: Page) => page.evaluate(() => (window as unknown as L).__loop.project.getState().planProposal({}).ok as boolean)
const classify = (page: Page, text: string) =>
  page.evaluate(async (t) => {
    const X = (window as unknown as L).__loop
    const r = await X.revisionIO.routeImport(t)
    if (r.kind !== 'proposal') return r.kind
    return X.revisionIO.classifyPendingProposal(r).classification as string
  }, text)

test.describe('#858 — a language switch keeps an open revision unchanged', () => {
  for (const id of ['gacha-general', 'coffee-roasting-batch']) {
    test(`${id}, exported in English, then 한국어, then a reload, then English: the revision stays unchanged throughout`, async ({ page }) => {
      await openApp(page)
      await resetAll(page)
      const p0 = await exportedTemplate(page, id)
      const before = await state(page)
      expect(before.dirty).toBe(false)
      await pickLocale(page, 'ko')
      await expect.poll(() => state(page)).toEqual(before)
      await expect(chipChanged(page)).toHaveCount(0)
      expect(await proposalAllowed(page)).toBe(true)
      expect(await classify(page, p0)).toBe('exact')
      await page.reload()
      await expect.poll(() => htmlLang(page)).toBe('ko')
      await expect.poll(() => state(page)).toEqual(before)
      await expect(chipChanged(page)).toHaveCount(0)
      await pickLocale(page, 'en')
      await expect.poll(() => state(page)).toEqual(before)
    })
  }

  test('exported in a Korean interface, two reloads and a switch to English: unchanged, the proposal exact', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickLocale(page, 'ko')
    const p0 = await exportedTemplate(page, 'gacha-general')
    const before = await state(page)
    for (let i = 0; i < 2; i++) {
      await page.reload()
      await expect.poll(() => htmlLang(page)).toBe('ko')
      await expect.poll(() => state(page)).toEqual(before)
    }
    await pickLocale(page, 'en')
    await expect.poll(() => state(page)).toEqual(before)
    await expect(chipChanged(page)).toHaveCount(0)
    expect(await classify(page, p0)).toBe('exact')
  })

  test('an edited (changed) revision: its text, history and the changed mark are the same after the switch', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await exportedTemplate(page, 'gacha-general')
    await page.evaluate(() => {
      const g = (window as unknown as L).__loop.graph.getState()
      g.updateNodeData(g.nodes[0].id, { label: 'edited' })
    })
    await expect(chipChanged(page)).toHaveCount(1)
    const before = await state(page)
    expect(before.dirty).toBe(true)
    await pickLocale(page, 'ko')
    await expect.poll(() => state(page)).toEqual(before)
    await expect(chipChanged(page)).toHaveCount(1)
  })

  test('a proposal opened as a document keeps its text through the switch', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    const p0 = await exportedTemplate(page, 'gacha-general')
    await page.evaluate(async (t) => {
      const X = (window as unknown as L).__loop
      const r = await X.revisionIO.routeImport(t)
      if (r.kind !== 'proposal') throw new Error('route ' + r.kind)
      X.revisionIO.openPendingProposalAsDocument(r)
    }, p0)
    await expect.poll(() => state(page).then((s) => s.role)).toBe('proposal')
    const before = await state(page)
    await pickLocale(page, 'ko')
    await expect.poll(() => state(page)).toEqual(before)
  })

  test('closing the header relabels nothing; the next switch relabels the Template again', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await exportedTemplate(page, 'gacha-general')
    const english = await page.evaluate(() => (window as unknown as L).__loop.graph.getState().nodes[0].data.label as string)
    await pickLocale(page, 'ko')
    await page.evaluate(() => (window as unknown as L).__loop.project.getState().clear())
    const first = () => page.evaluate(() => (window as unknown as L).__loop.graph.getState().nodes[0].data.label as string)
    expect(await first()).toBe(english)
    await pickLocale(page, 'en')
    await pickLocale(page, 'ko')
    await expect.poll(first).not.toBe(english)
  })
})
