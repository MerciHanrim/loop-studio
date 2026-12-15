import type { Page } from '@playwright/test'
import { expect, importGraph, openApp, resetAll, test } from './support/loop'
import { pickLocale } from './support/workbenchMenus'

// #938 (Lumi, 2026-12-15) — in Korean, one word per node kind. A new node's default name used to be a translated
// word (저장소, 공급원, 배출구, 변환기, 종료점, 매개변수) beside the tool row's and the Inspector's transliterated
// kind names (풀, 소스, 드레인, 컨버터, 엔드, 파라미터). Now the default name is the tool row's word. Only new
// nodes follow: a name already saved in a document, or written by a person, stays as it is when the document is
// opened and when the language changes.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const KINDS = ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register'] as const

const labels = (page: Page) =>
  page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().nodes.map((n: any) => n.data.label as string))

const lastLabel = async (page: Page) => (await labels(page)).at(-1)

test.describe('Korean node-kind words', () => {
  test.skip(({ isMobile }) => isMobile, 'the tool row and the Inspector are the desktop layout\'s')

  test('a node added from the tool row is named with the button\'s word, which the Inspector\'s kind chip shows too', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickLocale(page, 'ko')
    for (const k of KINDS) {
      const chip = page.locator(`.toolbar__palette .chip--${k}`).first()
      const word = ((await chip.getAttribute('aria-label')) ?? (await chip.innerText())).trim()
      await chip.click()
      await expect.poll(() => lastLabel(page), { message: k }).toBe(word)
      await expect(page.locator('.inspector__kind').first(), k).toHaveText(word)
    }
    expect(await labels(page)).toEqual(['풀', '소스', '드레인', '게이트', '컨버터', '엔드', '파라미터', '레지스터'])
  })

  test('a node added from the Insert menu gets the menu item\'s word', async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await pickLocale(page, 'ko')
    await page.getByRole('button', { name: '삽입', exact: true }).click()
    await page.getByRole('menuitem', { name: '컨버터', exact: true }).click()
    await expect.poll(() => lastLabel(page)).toBe('컨버터')
  })

  test('names saved in a document and names a person wrote stay as they are, when opened and across language changes', async ({ page }) => {
    await openApp(page)
    await pickLocale(page, 'ko')
    await importGraph(
      page,
      JSON.stringify({
        schema: 'loop-studio/graph',
        version: 1,
        nodes: [
          { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: '저장소', initial: 0 } },
          { id: 'b', type: 'source', position: { x: 0, y: 160 }, data: { kind: 'source', label: '공급원' } },
          { id: 'c', type: 'pool', position: { x: 260, y: 0 }, data: { kind: 'pool', label: '내 탱크', initial: 0 } },
        ],
        edges: [],
      }),
    )
    expect(await labels(page)).toEqual(['저장소', '공급원', '내 탱크'])
    // a new Pool is 풀 — numbered by its own name, not 저장소 2
    await page.locator('.toolbar__palette .chip--pool').first().click()
    await expect.poll(() => labels(page)).toEqual(['저장소', '공급원', '내 탱크', '풀'])
    // a person renames the new one; then the language goes to English and back
    await page.evaluate(() => {
      const g = (window as unknown as Bridge).__loop.graph.getState()
      const id = g.nodes.at(-1).id
      g.updateNodeData(id, { label: '원두 재고' })
    })
    await pickLocale(page, 'en')
    expect(await labels(page)).toEqual(['저장소', '공급원', '내 탱크', '원두 재고'])
    await pickLocale(page, 'ko')
    expect(await labels(page)).toEqual(['저장소', '공급원', '내 탱크', '원두 재고'])
  })
})
