import type { Page } from '@playwright/test'
import { ensureTimelineOpen, expect, importGraph, openApp, resetAll, test, waitForAppReady } from './support/loop'
import { openFileSubmenu, openMonteCarloDialog } from './support/workbenchMenus'

// docs/localization.md Slice 1 + the language-menu follow-up.
//   • the language control is a trigger button + a registry-driven overlay
//     `listbox` (search box appears at 6+ enabled locales); it changes no
//     Toolbar height and no Canvas geometry;
//   • `<html lang>` tracks the active locale; the choice persists at
//     `loop-studio/ui-locale/1` and survives a reload; a corrupt stored value is
//     ignored (browser locale → en);
//   • `?lang=<code>` (dev/e2e only, §L11) forces a locale without persisting;
//   • §L12 #5 — a locale switch moves NOTHING that belongs to the document or
//     the committed engine result, including any exported payload.

type Bridge = {
  __loop: Record<string, { getState: () => any }> & {
    revisionIO: { currentTargetDigest: () => string }
    rf: { getViewport: () => { x: number; y: number; zoom: number }; setViewport: (v: unknown, o?: unknown) => void }
  }
}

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

const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang)
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('loop-studio/ui-locale/1'))

/** open the desktop `Settings ▾` menu — Theme/Language now live there
 *  (Hanrim's visual review, 2026-09-15), not as standalone toolbar pills. */
async function openSettings(page: Page): Promise<void> {
  await page.locator('.toolbar__actions .wb-viewmenu > .wb-mb').click()
}

/** open the language menu (desktop — inside `Settings ▾` — or inside the
 *  mobile More sheet) and pick a locale by its registered code. On desktop
 *  the trigger only exists once `Settings ▾` is open (Hanrim's visual
 *  review, 2026-09-15 — Language is now a Settings row, not a standalone
 *  toolbar pill); Settings is closed again behind us afterward so callers
 *  see the same "nothing left open" state as before that move. */
async function pickLocale(page: Page, code: string, scope = '') {
  const trigger = page.locator(`${scope} .lang-switch`.trim()).first()
  let openedSettings = false
  if (!scope && !(await trigger.isVisible().catch(() => false))) {
    await page.locator('.toolbar__actions .wb-viewmenu > .wb-mb').click()
    openedSettings = true
  }
  if ((await trigger.getAttribute('aria-expanded')) === 'true') {
    await page.keyboard.press('Escape')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  }
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const item = page.locator(`${scope} .lang-menu__item[data-locale="${code}"]`.trim())
  await expect(item).toBeVisible()
  await item.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(() => htmlLang(page)).toBe(code)
  if (openedSettings) await page.keyboard.press('Escape')
}

/** every document-owned + committed-engine surface, normalised (§L12 #5) */
const snapshot = (page: Page) =>
  page.evaluate(() => {
    const l = (window as unknown as Bridge).__loop
    const g = l.graph.getState()
    const s = l.sim.getState()
    return {
      digest: l.revisionIO.currentTargetDigest(),
      graph: JSON.stringify({
        nodes: g.nodes.map((n: any) => [n.id, n.type, n.position, n.data]),
        edges: g.edges.map((e: any) => [e.id, e.source, e.target, e.sourceHandle, e.targetHandle, e.data]),
      }),
      canUndo: g.canUndo,
      canRedo: g.canRedo,
      simulationRev: g.simulationRev,
      viewport: l.rf.getViewport(),
      d: [...document.querySelectorAll('.react-flow__edge path.react-flow__edge-path')].map((p) => p.getAttribute('d')),
      hit: [...document.querySelectorAll('.react-flow__edge path.react-flow__edge-interaction')].map((p) => p.getAttribute('d')),
      values: s.values,
      stepIndex: s.stepIndex,
      status: s.status,
    }
  })

test.describe('i18n — Slice 1 (Toolbar + Play bar)', () => {
  test('the language menu switches the UI immediately and sets <html lang>', async ({ page }) => {
    await openApp(page)
    await resetAll(page)

    expect(await htmlLang(page)).toBe('en')
    await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('Play')
    await expect(page.locator('.toolbar__tag')).toHaveText('preview')

    await pickLocale(page, 'ko')
    expect(await stored(page)).toBe('ko')
    await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('재생')
    await expect(page.locator('.toolbar__tag')).toHaveText('미리보기')
    await expect(page.locator('.toolbar__palette .chip--pool')).toContainText('풀')

    await pickLocale(page, 'en')
    await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('Play')
  })

  test('the chosen locale survives a reload (no flash — resolved before mount)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickLocale(page, 'ko')
    await page.reload()
    await waitForAppReady(page)
    expect(await htmlLang(page)).toBe('ko')
    await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('재생')
  })

  test('a new node in a Korean UI gets the Korean default name, fixed at placement (§L3.4a)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickLocale(page, 'ko')
    await page.locator('.toolbar__palette .chip--source').click()
    const lastLabel = () =>
      page.evaluate(() => {
        const g = (window as unknown as Bridge).__loop.graph.getState()
        return g.nodes[g.nodes.length - 1]?.data?.label
      })
    expect(await lastLabel()).toBe('소스') // node.default.source (ko), resolved at placement; #938: the tool row's word
    // switching the UI language afterwards never renames a placed node
    await pickLocale(page, 'en')
    expect(await lastLabel()).toBe('소스')
  })

  test('auto-names number per language and reuse a freed number (§L3.4a)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    const g = () => (window as unknown as Bridge).__loop.graph.getState()
    const labels = () => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.map((n: any) => n.data.label))

    // three pools in EN → Pool, Pool 2, Pool 3
    await pickLocale(page, 'en')
    for (let i = 0; i < 3; i++) await page.locator('.toolbar__palette .chip--pool').click()
    expect(await labels()).toEqual(['Pool', 'Pool 2', 'Pool 3'])

    // switch to KO and add two → 풀, 풀 2 — independent of the EN Pools
    await pickLocale(page, 'ko')
    for (let i = 0; i < 2; i++) await page.locator('.toolbar__palette .chip--pool').click()
    expect(await labels()).toEqual(['Pool', 'Pool 2', 'Pool 3', '풀', '풀 2'])

    // delete "Pool 2", then add one more EN pool → the freed number is reused
    await pickLocale(page, 'en')
    await page.evaluate(() => {
      const s = (window as unknown as Bridge).__loop.graph.getState()
      const id = s.nodes.find((n: any) => n.data.label === 'Pool 2').id
      s.removeNode(id)
    })
    await page.locator('.toolbar__palette .chip--pool').click()
    expect(await labels()).toContain('Pool 2')

    // a language switch renamed nothing that already existed
    expect(await labels()).toEqual(expect.arrayContaining(['Pool', 'Pool 3', '풀', '풀 2', 'Pool 2']))
    void g
  })

  test('a locale switch (×4) moves no GraphDoc / digest / undo / viewport / SimState', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await page.evaluate(() => {
      const s = (window as any).__loop.sim.getState()
      s.advance()
      s.advance()
    })
    await page.evaluate(() =>
      (window as unknown as Bridge).__loop.rf.setViewport({ x: 37, y: -12, zoom: 0.8 }, { duration: 0 }),
    )
    // React Flow must have drawn the edge path before the baseline (else `d` is
    // `[]` in `before` and populated in `after` — a timing-only mismatch)
    await expect(page.locator('.react-flow__edge path.react-flow__edge-path')).toHaveCount(1)
    const before = await snapshot(page)
    for (const code of ['ko', 'en', 'ko', 'en']) await pickLocale(page, code)
    expect(await snapshot(page)).toEqual(before) // byte-for-byte
  })

  test('?lang= forces a locale without touching localStorage; a corrupt stored value is ignored', async ({ page }) => {
    await page.goto('/?lang=ko')
    await waitForAppReady(page)
    await expect.poll(() => htmlLang(page)).toBe('ko')
    expect(await stored(page)).toBeNull()

    await page.evaluate(() => localStorage.setItem('loop-studio/ui-locale/1', 'KO_bad_value'))
    await page.goto('/')
    await waitForAppReady(page)
    expect(await htmlLang(page)).toBe('en')
    expect(await stored(page)).toBe('KO_bad_value') // left exactly as it was
  })
})

test.describe('i18n — Slice 2a (Canvas / Inspector / Timeline + palette tip)', () => {
  test('the palette tip has three separate lines, is aria-describedby-linked, and localizes', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)

    const chip = page.locator('.palette-item .chip--source')
    const tip = page.locator('#palette-tip-source')
    await expect(chip).toHaveAttribute('aria-describedby', 'palette-tip-source')
    // three DISTINCT element lines — never one concatenated string
    await expect(tip.locator('.palette-tip__name')).toHaveText('Source')
    await expect(tip.locator('.palette-tip__desc')).toHaveCount(1)
    await expect(tip.locator('.palette-tip__how')).toHaveText('Click, or drag onto the canvas, to add one.')
    // the button's accessible name stays the short name
    await expect(chip).toHaveAccessibleName('Source')

    await pickLocale(page, 'ko')
    await expect(tip.locator('.palette-tip__name')).toHaveText('소스')
    await expect(tip.locator('.palette-tip__how')).toHaveText('클릭하거나 캔버스로 끌어다 놓아 추가하세요.')
    await expect(chip).toHaveAccessibleName('소스')
  })

  test('the Toolbar height is identical in EN and KO (CJK metrics are capped)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    const h = () =>
      page.evaluate(() => Math.round(document.querySelector('.toolbar')!.getBoundingClientRect().height * 100) / 100)
    const en = await h()
    await pickLocale(page, 'ko')
    expect(await h()).toBe(en)
    await pickLocale(page, 'en') // leave the session in EN for the next spec
  })

  test('showing a palette tip (hover / focus) moves no Toolbar height, viewport, node box, or edge d', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)

    const geom = () =>
      page.evaluate(() => {
        const tb = document.querySelector('.toolbar') as HTMLElement
        const boxes = [...document.querySelectorAll('.react-flow__node')].map((n) => {
          const r = (n as HTMLElement).getBoundingClientRect()
          return [n.getAttribute('data-id'), Math.round(r.width), Math.round(r.height)]
        })
        return {
          toolbarH: Math.round((tb?.getBoundingClientRect().height ?? 0) * 10) / 10,
          viewport: (window as any).__loop.rf.getViewport(),
          boxes: JSON.stringify(boxes),
          d: [...document.querySelectorAll('.react-flow__edge path.react-flow__edge-path')].map((p) => p.getAttribute('d')),
        }
      })

    await expect
      .poll(async () => {
        const g = await geom()
        return g.d.length > 0 && g.d.every(Boolean) // `[].every` is vacuously true
      })
      .toBe(true)
    const before = await geom()

    // keyboard focus surfaces the tip (:focus-within); hover surfaces it too
    await page.locator('.palette-item .chip--gate').focus()
    await expect(page.locator('#palette-tip-gate')).toBeVisible()
    await page.locator('.palette-item .chip--register').hover()
    await expect(page.locator('#palette-tip-register')).toBeVisible()

    expect(await geom()).toEqual(before)
  })

  test('Inspector chrome localizes; the node/edge model data does not', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await pickLocale(page, 'ko')

    // select the source node through the store bridge
    await page.evaluate(() => (window as any).__loop.graph.getState().setSelection('src', null))
    const insp = page.locator('aside.inspector')
    await expect(insp.locator('.field__label').first()).toHaveText('이름') // "Label"
    await expect(insp.getByRole('button', { name: '삭제' })).toBeVisible() // "Delete"
    // the user's label value is still the English default it was created with
    await expect(insp.locator('.field input').first()).toHaveValue('S')
    // the kind chip names the kind in the reader's language (the workbench,
    // 2026-10, docs/workbench.md §WB6 — it was the raw enum token before);
    // the token itself stays on the element
    await expect(insp.locator('.inspector__kind')).toHaveText('소스')
    await expect(insp.locator('.inspector__kind')).toHaveAttribute('data-kind', 'source')
  })

  test('register diagnostics localise: a parse error keeps the raw CODE; an eval verdict is a localized message (docs/register-expression-authoring.md §RXA3.5)', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const g = (window as any).__loop.graph.getState()
      g.loadJSON(
        JSON.stringify({
          schema: 'loop-studio/graph',
          version: 1,
          nodes: [
            { id: 'r1', type: 'register', position: { x: 0, y: 0 }, data: { kind: 'register', label: 'R', expr: '1 / 0' } },
          ],
          edges: [],
        }),
      )
      g.setSelection('r1', null)
    })
    await expect(page.locator('.react-flow__node[data-id="r1"]')).toBeVisible()

    // eval verdict — the read-back's `→` line, localised (never the raw EVAL code)
    const result = page.locator('aside.inspector .regrb__line--result')
    await expect(result).toContainText('1 / 0')
    await pickLocale(page, 'ko')
    await expect(result).toContainText('0으로 나눌 수 없음') // localised verdict
    await expect(result).not.toContainText('EVAL_DIV_ZERO') // raw code never shown

    // a PARSE error still surfaces the stable CODE verbatim + a localised message
    await page.locator('.regexpr input[role="combobox"]').fill('1 +')
    const parse = page.locator('aside.inspector .regrb--parse')
    await expect(parse).toContainText(/EXPR_[A-Z_]+/) // code — never translated
    // §L2.11 — the position is a 1-based CHARACTER offset, so KO says
    // `N번째 문자`, not the table-column word it used to borrow
    await expect(parse).toContainText('번째 문자') // message localised
  })

  test('Timeline chrome localizes; the EN axis text stays "step N"', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await ensureTimelineOpen(page)

    await expect(page.locator('.timeline__head')).toContainText('Timeline')
    await page.evaluate(() => {
      const s = (window as any).__loop.sim.getState()
      s.advance()
      s.advance()
    })
    const enTicks = await page.evaluate(() =>
      [...document.querySelectorAll('.timeline__svg .timeline__tick')]
        .map((s) => (s.textContent ?? '').trim())
        .filter((s) => s.startsWith('step ')),
    )
    expect(enTicks.length).toBeGreaterThan(0) // EN axis unchanged — "step N"

    await pickLocale(page, 'ko')
    await expect(page.locator('.timeline__head')).toContainText('타임라인')
    const koTicks = await page.evaluate(() =>
      [...document.querySelectorAll('.timeline__svg .timeline__tick')]
        .map((s) => (s.textContent ?? '').trim())
        .filter((s) => /단계$/.test(s)),
    )
    expect(koTicks.length).toBeGreaterThan(0) // KO axis — "N단계"
  })

  test('a locale round-trip with a model graph + Inspector open moves nothing document-owned', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await page.evaluate(() => {
      const s = (window as any).__loop.sim.getState()
      s.advance()
      s.advance()
      ;(window as any).__loop.graph.getState().setSelection('pool', null)
    })
    await expect(page.locator('.react-flow__edge path.react-flow__edge-path')).toHaveCount(1)
    const before = await snapshot(page)
    for (const code of ['ko', 'en', 'ko', 'en']) await pickLocale(page, code)
    expect(await snapshot(page)).toEqual(before)
  })

  test('Inspector <select> options: value = wire token, label = localized, switch is a no-op', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await page.evaluate(() => (window as any).__loop.graph.getState().setSelection('pool', null))

    const flowSel = page.locator('aside.inspector select').filter({ has: page.locator('option[value="pullAny"]') })
    const actSel = page.locator('aside.inspector select').filter({ has: page.locator('option[value="automatic"]') })

    // EN: option TEXT is the current display text; the stored value is the token
    await expect(actSel).toHaveValue('passive') // pool default activation
    await expect(flowSel).toHaveValue('pullAny')
    await expect(actSel.locator('option[value="automatic"]')).toHaveText('automatic')
    await expect(flowSel.locator('option[value="pushAny"]')).toHaveText('push any')

    await expect(page.locator('.react-flow__edge path.react-flow__edge-path')).toHaveCount(1)
    const before = await snapshot(page)
    const inspW = () =>
      page.evaluate(() => Math.round(document.querySelector('aside.inspector')!.getBoundingClientRect().width))
    const w0 = await inspW()

    await pickLocale(page, 'ko')

    // KO: the option label is translated; the <select> VALUE is unchanged
    await expect(actSel).toHaveValue('passive')
    await expect(flowSel).toHaveValue('pullAny')
    await expect(actSel.locator('option[value="automatic"]')).toHaveText('자동')
    await expect(flowSel.locator('option[value="pushAny"]')).toHaveText('아무 경로로 보내기')
    // every <option value> is still the bare wire token
    const optValues = await page.evaluate(() =>
      [...document.querySelectorAll('aside.inspector select option')].map((o) => (o as HTMLOptionElement).value),
    )
    expect(optValues).toContain('pullAny')
    expect(optValues).toContain('automatic')
    expect(optValues.some((v) => /[가-힣]/.test(v))).toBe(false)

    // the switch alone fired no change / edit: GraphDoc, digest, undo, sim all held
    expect(await snapshot(page)).toEqual(before)
    // KO labels did not resize the Inspector
    expect(await inspW()).toBe(w0)

    await pickLocale(page, 'en')
    expect(await snapshot(page)).toEqual(before)
  })

  // the desktop zoom is the workbench status bar's (docs/workbench.md §WB8);
  // React Flow's own Controls, on the phone only, are e2e/canvas-aria-locale.spec.ts's
  test('Slice 2b-1 chrome — the Share button and the status bar\'s zoom localize', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)

    const shareBtn = page.locator('.toolbar__actions button', { hasText: /^Share$/ })
    // by its icon, so the check reads the name the language gives it
    const zoomIn = page.locator('.wb-status button').filter({ has: page.locator('svg[data-icon="plus"]') })
    await expect(shareBtn).toBeVisible()
    await expect(zoomIn).toHaveAttribute('aria-label', 'Zoom in')

    await pickLocale(page, 'ko')
    await expect(page.locator('.toolbar__actions button', { hasText: '공유' })).toBeVisible()
    await expect(zoomIn).toHaveAttribute('aria-label', '확대')
    await expect(page.locator('.wb-status')).toHaveAttribute('aria-label', '상태')

    await pickLocale(page, 'en')
  })

  test('Slice 2b-2b — the Monte Carlo dialog localizes; a locale switch keeps its config', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)

    await openMonteCarloDialog(page)
    const dlg = page.locator('.mcdlg[role="dialog"]')
    await expect(dlg.locator('#mcdlg-title')).toHaveText('Monte Carlo')
    const cfg = () => page.evaluate(() => JSON.stringify((window as any).__loop.mc.getState().config))
    const before = await cfg()

    await page.evaluate(() => (window as any).__loop.i18n.getState().setLocale('ko'))
    await expect(dlg.locator('#mcdlg-title')).toHaveText('몬테카를로')
    await expect(dlg.getByRole('button', { name: /회 실행/ })).toBeVisible() // "Run N runs"
    expect(await cfg()).toBe(before) // opening a dialog + switching locale changed no config

    await page.evaluate(() => (window as any).__loop.i18n.getState().setLocale('en'))
  })

  test('Export menu display names localize; the JSON format token and file bytes do not', async ({
    page,
  }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)

    // File ▸ Export (docs/workbench.md §WB2.2)
    const openExport = () => openFileSubmenu(page, 'export')
    const item = (name: RegExp) =>
      page.locator('.toolbar__actions .menu__pop .menu__name', { hasText: name })
    // the submenu, then File
    const closeBoth = async () => {
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
    }

    await openExport()
    await expect(item(/^Graph JSON$/)).toBeVisible()
    await expect(item(/^Project revision$/)).toBeVisible()
    await closeBoth()

    // the EN Graph JSON export, for the byte comparison
    const enFile = await page.evaluate(() => (window as any).__loop.graph.getState().exportJSON({}))

    await pickLocale(page, 'ko')
    await openExport()
    await expect(item(/^그래프 JSON$/)).toBeVisible() // display name translated, "JSON" kept
    await expect(item(/^워크스페이스 JSON$/)).toBeVisible()
    await expect(item(/^프로젝트 리비전$/)).toBeVisible()
    await closeBoth()

    const koFile = await page.evaluate(() => (window as any).__loop.graph.getState().exportJSON({}))
    expect(koFile).toBe(enFile) // the downloaded file is byte-identical across locales
    expect(koFile).toContain('loop-studio/graph') // schema id unchanged
    expect(/[가-힣]/.test(koFile.replace(/"label":"[^"]*"/g, ''))).toBe(false)

    await pickLocale(page, 'en')
  })
})

test.describe('i18n — the language MENU: geometry & baseline', () => {
  test('opening / using the menu changes no Toolbar height, viewport, node box, or edge d', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)

    const geom = () =>
      page.evaluate(() => {
        const tb = document.querySelector('.toolbar') as HTMLElement
        const nodeBoxes = [...document.querySelectorAll('.react-flow__node')].map((n) => {
          const r = (n as HTMLElement).getBoundingClientRect()
          return [n.getAttribute('data-id'), Math.round(r.width), Math.round(r.height)]
        })
        const measured = (window as any).__loop.graph
          .getState()
          .nodes.map((n: any) => [n.id, n.measured?.width ?? n.width ?? null, n.measured?.height ?? n.height ?? null])
        return {
          toolbarH: Math.round((tb?.getBoundingClientRect().height ?? 0) * 10) / 10,
          viewport: (window as any).__loop.rf.getViewport(),
          nodeBoxes: JSON.stringify(nodeBoxes),
          measured: JSON.stringify(measured),
          d: [...document.querySelectorAll('.react-flow__edge path.react-flow__edge-path')].map((p) => p.getAttribute('d')),
        }
      })

    // wait until React Flow has measured the nodes and drawn the edge path, so
    // the baseline is the settled geometry (not a pre-measure frame).
    await expect
      .poll(async () => {
        const g = await geom()
        return g.d.every(Boolean) && !g.measured.includes('null')
      })
      .toBe(true)

    const before = await geom()
    // open the menu, move focus around, pick KO, reopen, pick EN
    await openSettings(page)
    await page.locator('.lang-switch').click()
    await expect(page.locator('.lang-menu__pop')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.locator('.lang-menu__item[data-locale="ko"]').click()
    await expect.poll(() => htmlLang(page)).toBe('ko')
    await pickLocale(page, 'en')

    expect(await geom()).toEqual(before)
  })
})

test.describe('i18n — the language MENU: a11y & N-locale generality', () => {
  test('Tab out of the open menu closes it and does not trap focus', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await openSettings(page)
    const trigger = page.locator('.toolbar .lang-switch')
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.lang-menu__pop')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.locator('.lang-menu__pop')).toBeHidden()
    await expect(trigger).not.toBeFocused() // focus advanced past the trigger, not trapped
  })

  test('language switch a11y — haspopup listbox / expanded / option / aria-selected / keyboard', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await openSettings(page)
    const trigger = page.locator('.toolbar .lang-switch')
    await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')

    // Enter opens. From the six-language threshold the picker is a combobox:
    // the search box owns focus, so it — not the listbox — is what carries
    // aria-activedescendant (§L5.4).
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const pop = page.locator('.lang-menu__pop')
    const list = pop.locator('[role="listbox"]')
    await expect(list).toBeVisible()
    // §L2.0a — the shipped languages are past the six-language threshold, so
    // the search box appears (the dev pseudo-locale still does not count
    // towards it) and focus lands in the box rather than on the listbox.
    const search = pop.locator('input[role="combobox"]')
    await expect(search).toHaveCount(1)
    await expect(search).toBeFocused()
    const opts = list.locator('[role="option"]')
    // the eighteen shipped languages plus en-XA (dev pseudo)
    await expect(opts).toHaveCount(19)
    // §L5.6 — the DISPLAY order: shipped locales by English name ("Arabic",
    // "Chinese" and "Dutch" sort ahead of "English"), the DEV pseudo-locale last
    // and out of the sorted set. The registry array's own order is data and is
    // never what the user sees.
    expect(await opts.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.locale))).toEqual([
      'ar', 'zh-Hans', 'zh-Hant', 'nl', 'en', 'fr', 'de', 'it', 'ja', 'ko',
      'pt-BR', 'pt-PT', 'ru', 'es-419', 'es-ES', 'th', 'tr', 'vi',
      'en-XA',
    ])
    await expect(list.locator('[data-locale="en"]')).toHaveAttribute('aria-selected', 'true')
    await expect(list.locator('[data-locale="ko"]')).toHaveAttribute('aria-selected', 'false')
    await expect(list.locator('[data-locale="ko"] .menu__name')).toHaveText('한국어')
    await expect(list.locator('[data-locale="ja"] .menu__name')).toHaveText('日本語')
    await expect(list.locator('[data-locale="de"] .menu__name')).toHaveText('Deutsch')
    await expect(list.locator('[data-locale="zh-Hans"] .menu__name')).toHaveText('简体中文')

    // ArrowDown / End / Home move the active option, not the selection.
    // The attribute lives on the FOCUSED element, which is now the search
    // box; the listbox must not also claim it.
    await expect(list).not.toHaveAttribute('aria-activedescendant', /./)
    const activeId = () => search.getAttribute('aria-activedescendant')
    // §L5.6 — the list is in DISPLAY order (English name, pseudo last), not
    // registry order, and focus starts on the ACTIVE option. In an English UI
    // that is `en`, so ArrowDown lands on `fr`, End on the pseudo locale and
    // Home on the first shipped one, `ar`.
    await page.keyboard.press('ArrowDown')
    await expect.poll(activeId).toContain('opt-fr')
    await page.keyboard.press('End')
    await expect.poll(activeId).toContain('opt-en-XA')
    await page.keyboard.press('Home')
    await expect.poll(activeId).toMatch(/opt-ar$/)
    expect(await htmlLang(page)).toBe('en') // nothing selected yet

    // Escape closes and returns focus to the trigger
    await page.keyboard.press('Escape')
    await expect(pop).toBeHidden()
    await expect(trigger).toBeFocused()

    // Space opens, ArrowDown + Enter selects the option after the active one,
    // which in display order (§L5.6) is `fr`.
    await page.keyboard.press(' ')
    await expect(page.locator('.lang-menu__pop')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(() => htmlLang(page)).toBe('fr')
    await expect(page.locator('.lang-menu__pop')).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test('a 3rd (dev pseudo) locale is directly selectable — no UI code change', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickLocale(page, 'en-XA')
    expect(await htmlLang(page)).toBe('en-XA')
    // the list now marks en-XA selected
    await page.locator('.toolbar__actions .wb-viewmenu > .wb-mb').click()
    await page.locator('.toolbar .lang-switch').click()
    await expect(page.locator('.lang-menu__item[data-locale="en-XA"]')).toHaveAttribute('aria-selected', 'true')
  })

  test('rapid selections settle on the last request; label / <html lang> / catalog agree', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await openSettings(page)
    await page.locator('.lang-switch').click()
    await page.locator('.lang-menu__item[data-locale="ko"]').click()
    await page.locator('.lang-switch').click()
    await page.locator('.lang-menu__item[data-locale="en"]').click()
    await page.locator('.lang-switch').click()
    await page.locator('.lang-menu__item[data-locale="ko"]').click()
    await page.waitForTimeout(200)

    const s = await page.evaluate(() => {
      const st = (window as any).__loop.i18n?.getState?.() ?? null
      return {
        lang: document.documentElement.lang,
        // the row variant has two spans (a static "Language" label, then the
        // current value + a `›` glyph in its own sibling span) -- `[lang]`
        // uniquely picks the innermost span holding just the native name
        label: document.querySelector('.lang-switch span[lang]')?.textContent?.trim() ?? null,
        active: st?.activeLocale ?? null,
        loading: st?.loading ?? null,
      }
    })
    expect(s.lang).toBe('ko')
    expect(s.label).toBe('한국어')
    if (s.active != null) expect(s.active).toBe('ko')
    if (s.loading != null) expect(s.loading).toBe(false)
  })
})

// §L2.0 — English, Korean and the restored German and Japanese are the
// supported languages; the others are archived. A stored RETIRED code starts in English whatever the
// browser asks for, a stored `ko` is kept, and the browser language decides only
// when nothing valid is stored (`resolveInitialLocale` in src/i18n/registry.ts).
test.describe('§L2.0 — retired languages', () => {
  /** store `code` under the locale key, then boot again — the same idiom as the
   *  corrupt-stored-value test in Slice 1 */
  async function bootWithStored(page: Page, code: string) {
    await openApp(page)
    await page.evaluate((c) => localStorage.setItem('loop-studio/ui-locale/1', c), code)
    await page.reload()
    await waitForAppReady(page)
  }

  /** the picker's trigger names `code`, and its row is the ONE selected option */
  async function expectPickerSelected(page: Page, code: string) {
    await openSettings(page)
    const trigger = page.locator('.toolbar .lang-switch')
    await expect(trigger).toHaveAttribute('data-locale', code)
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator(`.lang-menu__item[data-locale="${code}"]`)).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.lang-menu__item[aria-selected="true"]')).toHaveCount(1)
  }

  test.describe('in a Korean browser (ko-KR)', () => {
    test.use({ locale: 'ko-KR' })

    // §L2.0a — every archived language is back, so no stored code is retired
    // any more (the rule itself is unit-tested on a hypothetical list in
    // src/i18n/registry.test.ts); an UNREGISTERED stored code is ignored
    test('a stored unregistered code (xx) is ignored: the browser language decides', async ({ page }) => {
      await bootWithStored(page, 'xx')
      await expect.poll(() => htmlLang(page)).toBe('ko')
      await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('재생')
      expect(await stored(page)).toBe('xx') // read, never rewritten
      await expectPickerSelected(page, 'ko')
    })

    test('with no stored value the browser language (ko-KR) boots in Korean', async ({ page }) => {
      await openApp(page)
      expect(await stored(page)).toBeNull()
      await expect.poll(() => htmlLang(page)).toBe('ko')
      await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('재생')
    })
  })

  test.describe('in an unsupported-language browser (sw-KE)', () => {
    test.use({ locale: 'sw-KE' })

    test('with no stored value an unsupported browser language (sw-KE) boots in English', async ({ page }) => {
      await openApp(page)
      expect(await stored(page)).toBeNull()
      await expect.poll(() => htmlLang(page)).toBe('en')
      await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('Play')
    })

    test('a stored ko is kept', async ({ page }) => {
      await bootWithStored(page, 'ko')
      await expect.poll(() => htmlLang(page)).toBe('ko')
      await expect(page.locator('.pstrip__group .pb-btn--primary')).toHaveText('재생')
      expect(await stored(page)).toBe('ko')
      await expectPickerSelected(page, 'ko')
    })

    test('a stored region tag (ko-KR) is not a code: it is ignored and the browser language decides', async ({
      page,
    }) => {
      // no case / separator repair (§L5.2 step 1): `ko-KR` never becomes `ko`,
      // so a sw-KE browser falls through to English
      await bootWithStored(page, 'ko-KR')
      await expect.poll(() => htmlLang(page)).toBe('en')
      expect(await stored(page)).toBe('ko-KR') // left exactly as it was
    })
  })
})

test.describe('i18n — export / storage boundary (§L12 #5 extended)', () => {
  test('every export is byte-identical across ko → en → ko → en, and carries no locale token', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await importGraph(page, G)
    await page.evaluate(() => {
      const s = (window as any).__loop.sim.getState()
      s.advance()
      s.advance()
    })

    const capture = () =>
      page.evaluate(async () => {
        const l = (window as unknown as Bridge).__loop as any
        const g = l.graph.getState()
        const graphJSON = g.exportJSON({ runs: 200, steps: 30, baseSeed: 1 })
        const workspace = l.io.serializeWorkspaceFile(l.io.collectWorkspacePayload({ x: 0, y: 0, zoom: 1 }))
        const share = (await l.share.encodeShareText(graphJSON)).payload
        return {
          graphJSON,
          workspace,
          share,
          digest: l.revisionIO.currentTargetDigest(),
          series: JSON.stringify(l.sim.getState().series),
          labels: JSON.stringify([
            ...g.nodes.map((n: any) => [n.id, n.data.label ?? null]),
            ...g.edges.map((e: any) => [e.id, e.data?.label ?? null]),
          ]),
        }
      })

    const en1 = await capture()
    for (const code of ['ko', 'en', 'ko', 'en']) await pickLocale(page, code)
    const en2 = await capture()

    expect(en2).toEqual(en1)

    // By now React Flow's ResizeObserver has written `measured` onto the live
    // store nodes (the four locale switches above take far longer than a layout
    // pass). A clean payload here therefore proves `serialize()` strips that
    // renderer state — it is not a lucky pre-measurement capture. This is the
    // real defect the byte-identity check first surfaced: `measured` depends on
    // viewport / fonts / timing and must never be part of the document.
    const measured = await page.evaluate(() =>
      (window as unknown as Bridge).__loop.graph
        .getState()
        .nodes.every((node: { measured?: { width?: number } }) => (node.measured?.width ?? 0) > 0),
    )
    expect(measured, 'React Flow has measured the nodes by now').toBe(true)
    for (const key of ['"measured"', '"selected"', '"dragging"']) {
      expect(en2.graphJSON, `graphJSON must not contain ${key}`).not.toContain(key)
      expect(en2.workspace, `workspace must not contain ${key}`).not.toContain(key)
    }

    for (const [name, blob] of Object.entries(en2)) {
      for (const tok of ['loop-studio/ui-locale/1', 'activeLocale', 'requestedLocale', '"locale"', 'ui-locale']) {
        expect(blob, `${name} must not contain "${tok}"`).not.toContain(tok)
      }
    }
  })

  test('a `?lang=` dev override never propagates to a Share URL', async ({ page }) => {
    await page.goto('/?lang=ko')
    await waitForAppReady(page)
    await expect.poll(() => htmlLang(page)).toBe('ko')
    const url = await page.evaluate(async () => {
      const l = (window as unknown as Bridge).__loop as any
      const enc = await l.share.encodeShareText(l.graph.getState().exportJSON())
      return `https://x/#${l.share.SHARE_PREFIX}${enc.payload}`
    })
    expect(url).not.toContain('lang=')
    expect(url).not.toContain('ui-locale')
  })
})

test.describe('i18n — the language menu on mobile (in the More sheet)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the same menu component, invoked from MobileMoreMenu', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.locator('.mob-more').click()
    await expect(page.locator('.sheet')).toBeVisible()
    await pickLocale(page, 'ko', '.sheet')
    expect(await stored(page)).toBe('ko')
    await expect(page.locator('.toolbar__vr')).toHaveText('보기 및 실행 — 편집은 데스크톱에서')
  })

  test('the open menu stays inside the 390px viewport — no horizontal scroll', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.locator('.mob-more').click()
    await expect(page.locator('.sheet')).toBeVisible()

    const trigger = page.locator('.sheet .lang-switch').first()
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')

    const pop = page.locator('.sheet .lang-menu__pop')
    await expect(pop).toBeVisible()

    const box = await page.evaluate(() => {
      const r = document.querySelector('.sheet .lang-menu__pop')!.getBoundingClientRect()
      return {
        left: r.left,
        right: r.right,
        vw: document.documentElement.clientWidth,
        docScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })
    expect(box.left).toBeGreaterThanOrEqual(-1)
    expect(box.right).toBeLessThanOrEqual(box.vw + 1)
    expect(box.docScroll).toBeLessThanOrEqual(1)
  })
})

// #967 (Lumi, 2026-12-15: F2, then F1 for the language list) — on an Android tablet View ▸ Language closed the moment
// it opened: focus went into the search field, the on-screen keyboard came up, the window resized and every menu
// closed on the resize. Opened by touch, focus now goes to the list, and the keyboard comes up only when the person
// taps the search field; a resize that keeps the width while focus is in that field (the keyboard) closes neither the
// list nor the View menu that holds it. Touch emulated, not a device; the keyboard is stood in for by a shorter window.
test.describe('#967 — the language list opened by touch', () => {
  test.use({ hasTouch: true })

  const focusIn = (page: Page) =>
    page.evaluate(() => {
      const a = document.activeElement
      return a?.classList.contains('lang-menu__search') ? 'search' : a?.classList.contains('lang-menu__list') ? 'list' : 'other'
    })
  const viewBtn = (page: Page) => page.locator('.toolbar__actions .wb-viewmenu > .wb-mb')
  const row = (page: Page) => page.locator('.wb-viewmenu__pop .lang-switch')
  const list = (page: Page) => page.locator('.lang-menu__pop')
  const viewPop = (page: Page) => page.locator('.wb-viewmenu__pop')

  async function desktop(page: Page) {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openApp(page)
    await viewBtn(page).tap()
    await expect(row(page)).toBeVisible()
  }

  test('a tap opens the list with focus on it, not on the search field; it stays open and a tapped language applies', async ({ page }) => {
    await desktop(page)
    await row(page).tap()
    await expect(list(page)).toBeVisible()
    await expect.poll(() => focusIn(page)).toBe('list')
    await page.waitForTimeout(500)
    await expect(list(page)).toBeVisible()
    await page.locator('.lang-menu__item[data-locale="de"]').tap()
    await expect.poll(() => htmlLang(page)).toBe('de')
    await expect(list(page)).toHaveCount(0)
  })

  test('the search field tapped, a shorter window (the keyboard) keeps the list and View open; a width change closes them', async ({ page }) => {
    await desktop(page)
    await row(page).tap()
    await expect(list(page)).toBeVisible()
    await page.locator('.lang-menu__search').tap()
    await expect.poll(() => focusIn(page)).toBe('search')

    await page.setViewportSize({ width: 1280, height: 460 })
    await page.waitForTimeout(500)
    await expect(list(page)).toBeVisible()
    await expect(viewPop(page)).toBeVisible()
    expect(await focusIn(page)).toBe('search')
    const box = await list(page).boundingBox()
    expect(box!.y + box!.height, 'the list inside the shorter window').toBeLessThanOrEqual(460)
    await page.keyboard.type('deu')
    await expect(page.locator('.lang-menu__item')).toHaveCount(1)

    // the keyboard goes: still open
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForTimeout(500)
    await expect(list(page)).toBeVisible()

    // a width change (a rotation, a window resized) closes them, as before
    await page.setViewportSize({ width: 1100, height: 800 })
    await expect(list(page)).toHaveCount(0)
    await expect(viewPop(page)).toHaveCount(0)
  })

  test('controls: a mouse or keyboard open focuses the search field as before; a shorter window with focus on the list still closes it', async ({ page }) => {
    await desktop(page)
    await row(page).click()
    await expect(list(page)).toBeVisible()
    await expect.poll(() => focusIn(page)).toBe('search')
    await page.keyboard.press('Escape')
    await expect(list(page)).toHaveCount(0)

    await row(page).focus()
    await page.keyboard.press('Enter')
    await expect(list(page)).toBeVisible()
    await expect.poll(() => focusIn(page)).toBe('search')
    await page.keyboard.press('Escape')
    await expect(list(page)).toHaveCount(0)

    // opened by touch, focus on the list (no text field): a height change closes as before
    await row(page).tap()
    await expect.poll(() => focusIn(page)).toBe('list')
    await page.setViewportSize({ width: 1280, height: 460 })
    await expect(list(page)).toHaveCount(0)
    await expect(viewPop(page)).toHaveCount(0)
  })

  test('the phone: More ▸ language by touch focuses the list; the search field tapped, a shorter window keeps it open', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openApp(page)
    await page.locator('.mob-more').tap()
    await expect(page.locator('.sheet')).toBeVisible()
    await page.locator('.sheet .lang-switch').first().tap()
    await expect(list(page)).toBeVisible()
    await expect.poll(() => focusIn(page)).toBe('list')
    await page.locator('.lang-menu__search').tap()
    await expect.poll(() => focusIn(page)).toBe('search')
    await page.setViewportSize({ width: 390, height: 520 })
    await page.waitForTimeout(500)
    await expect(list(page)).toBeVisible()
    await expect(page.locator('.sheet')).toBeVisible()
  })
})
