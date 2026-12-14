import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { ensureTimelineOpen, expect, importGraph, openApp, test } from './support/loop'
import { showStrip } from './support/timelineTabs'

// SEMANTICS-M6.md — a run rule through the real run path. The document here is built
// for this spec and is no bundled Template. It has no line that reads the table: only
// the rule does, so the run must hand the table to the engine for the rule alone.
// The rule's cases are in src/engine/run-rule.test.ts.

type Bridge = { __loop: Record<string, { getState: () => any }> }

const pool = (id: string, initial: number) => ({ id, type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: id, activation: 'passive', initial, capacity: null, mode: 'pullAny', resourceType: 'water' } })
const line = (id: string, source: string, target: string, flow: string, unit?: string) => ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', data: { kind: 'resource', flow, ...(unit ? { unit } : {}) } })

const document = (extraNodes: unknown[] = [], extraEdges: unknown[] = [], target = 'ro') =>
  JSON.stringify({
    schema: 'loop-studio/graph/6', version: 1,
    nodes: [
      pool('tank', 1000),
      { id: 'ro', type: 'converter', position: { x: 240, y: 0 }, data: { kind: 'converter', label: 'RO', activation: 'automatic', mode: 'pullAny', run: { table: 'demand', rated: 'feed' } } },
      { ...pool('store', 0), position: { x: 480, y: 0 } },
      ...extraNodes,
    ],
    edges: [line('feed', 'tank', target, '100', 'CMH'), line('product', 'ro', 'store', '100', 'CMH'), ...extraEdges],
    kinds: [{ name: 'water', conserved: false, baseUnit: 'm³', rateUnits: [{ name: 'CMH', factor: '1', per: 'h' }] }],
    time: { step: { value: 1, unit: 'h' } },
    timetables: [{ id: 'demand', label: 'Demand', source: 'test', unit: 'CMH', timeUnit: 'h', read: 'hold', after: 'hold', end: '10', points: [['0', '25']] }],
  })

const advance = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().advance())
const values = (page: Page) => page.evaluate(() => (window as unknown as Bridge).__loop.sim.getState().values as Record<string, number>)

test('a rule that alone reads a table sets the run', async ({ page }) => {
  await openApp(page)
  await importGraph(page, document())
  await advance(page)
  await expect.poll(async () => (await values(page))?.tank).toBe(975)
  await advance(page)
  await expect.poll(async () => (await values(page))?.store).toBe(50)
})

test('a stage held below its target says which Pool held it', async ({ page }) => {
  await openApp(page)
  await importGraph(page, document().replace('"initial":1000', '"initial":10'))
  await advance(page)
  // the run bar's line, and its live region for a screen reader, say the same
  await expect(page.getByText(/ran below its target: .*tank.* held .*10 m³.* of the .*25 m³.* it needed\. Steps in a row: 1\./).first()).toBeVisible()
})

test('a bad rule refuses the file, naming the stage', async ({ page }) => {
  await openApp(page)
  const bad = document().replace('"rated":"feed"', '"rated":"feed","lowest":"2"')
  const error = await page.evaluate((text) => {
    try {
      ;(window as unknown as Bridge).__loop.graph.getState().loadJSON(text)
      return null
    } catch (e) {
      return (e as Error).message
    }
  }, bad)
  expect(error).toContain('"ro"')
})

test('a `/graph/6` file opens at version 6, with its rule', async ({ page }) => {
  await openApp(page)
  await importGraph(page, document())
  const run = await page.evaluate(() => {
    const g = (window as unknown as Bridge).__loop.graph.getState()
    return { version: g.modelVersion, run: g.nodes.find((n: { id: string }) => n.id === 'ro').data.run }
  })
  expect(run).toEqual({ version: 6, run: { table: 'demand', rated: 'feed' } })
})

test('a rule on a group with a Gate is refused before Play, and moves nothing', async ({ page }) => {
  await openApp(page)
  const gate = { id: 'g', type: 'gate', position: { x: 120, y: 0 }, data: { kind: 'gate', label: 'Split', activation: 'automatic', distribution: 'deterministic', mode: 'pullAny' } }
  await importGraph(page, document([gate], [line('in', 'tank', 'g', '100')], 'ro').replace('"source":"tank","target":"ro"', '"source":"g","target":"ro"'))
  // before any step: the run bar says so, Play is off, and Show finds the stage
  await expect(page.getByText(/Can’t run: the run rule on .*RO.* cannot steer a group with a Gate/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as Bridge).__loop.graph.getState().selectedNodeId)).toBe('ro')
  await advance(page)
  expect((await values(page))?.tank ?? 1000).toBe(1000)

  // Monte Carlo reads the same refusal: the dialog says it, and a batch does not start
  await page.evaluate(() => (window as unknown as Bridge).__loop.mc.getState().openDialog())
  await expect(page.locator('.mcdlg__refused')).toContainText('cannot steer a group with a Gate')
  await expect(page.getByRole('button', { name: /^Run \d+ runs$/ })).toBeDisabled()
})

test('#860 — a stage on Parameter lines that ran its target reads Run on every screen, not Stopped', async ({ page }) => {
  // a tank rule asking half a run (Signal at 0 of band 1), on two lines that read Parameter p = 100: the
  // engine moves 50 a step. The report read `@p` as no rate and said the stage did not run.
  const plain = (s: string) => s.replace(/[⁦-⁩]/g, '')
  const doc = JSON.stringify({
    schema: 'loop-studio/graph/6', version: 1,
    nodes: [
      { ...pool('sig', 0), data: { ...pool('sig', 0).data, label: 'Signal' } },
      pool('tank', 1000),
      { id: 'p', type: 'parameter', position: { x: 0, y: 240 }, data: { kind: 'parameter', label: 'p', value: 100 } },
      { id: 'ro', type: 'converter', position: { x: 240, y: 0 }, data: { kind: 'converter', label: 'RO', activation: 'automatic', mode: 'pullAny', run: { tank: 'sig', level: '0.5', band: '1', side: 'fill' } } },
      { ...pool('store', 0), position: { x: 480, y: 0 } },
    ],
    edges: [line('feed', 'tank', 'ro', '@p'), line('product', 'ro', 'store', '@p')],
  })
  await openApp(page)
  await importGraph(page, doc)
  await ensureTimelineOpen(page)
  await advance(page)
  await advance(page)
  await expect.poll(async () => (await values(page))?.store).toBe(100)

  // the canvas tag and the run row
  await expect(page.locator('.react-flow__node[data-id="ro"] .stage-tag__state')).toHaveText(/Run/)
  expect(plain(await page.locator('.react-flow__node[data-id="ro"] .stage-tag__state').innerText())).toBe('Run 50 %')
  await expect(page.getByText(/did not run/)).toHaveCount(0)

  // the Timeline: the stage's strip
  await showStrip(page, 'run:ro')
  const strip = page.locator('[data-run-strip="ro"]')
  await expect(strip).toBeVisible()
  expect(plain((await strip.getAttribute('aria-label'))!)).toBe('Run of RO. Last step: target 50 %, ran 50 %.')

  // the run's CSV (one file here: no unit is shown, so the button saves it): the stage's target,
  // moved and state columns
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.timeline__legend .timeline__csv').click()])
  expect(dl.suggestedFilename()).toBe('loop-studio-run.csv')
  const rows = readFileSync((await dl.path())!, 'utf8').replace(/^﻿/, '').trimEnd().split('\r\n').map((r) => r.split(','))
  expect(rows[0].slice(-3)).toEqual(['RO (target) [ro]', 'RO (moved) [ro]', 'RO (state) [ro]'])
  expect(rows[2].slice(-3)).toEqual(['0.5', '0.5', 'met']) // step 1, under the head and step 0
  expect(rows[3].slice(-3)).toEqual(['0.5', '0.5', 'met'])

  // the Timeline's step reading, for a keyboard
  await page.locator('.timeline__plot').focus()
  await page.keyboard.press('End')
  await expect(page.locator('.timeline__reading')).toContainText('RO')
  expect(plain(await page.locator('.timeline__reading').innerText())).toContain('Run 50 %')
})

test('#901 — a stage held by a line at rate 0 says so in the run row; a target at the floor still says it is too small', async ({ page }) => {
  // the feed reads Parameter p = 0, so the stage moves nothing with no Pool short: the run row said
  // "its target is too small to move anything", the words of a target at or under 10⁻⁹
  const plain = (s: string) => s.replace(/[⁦-⁩]/g, '')
  const doc = (level: string, feed: string) =>
    JSON.stringify({
      schema: 'loop-studio/graph/6', version: 1,
      nodes: [
        { ...pool('sig', 0), data: { ...pool('sig', 0).data, label: 'Signal' } },
        pool('tank', 1000),
        { id: 'p', type: 'parameter', position: { x: 0, y: 240 }, data: { kind: 'parameter', label: 'p', value: 0 } },
        { id: 'ro', type: 'converter', position: { x: 240, y: 0 }, data: { kind: 'converter', label: 'RO', activation: 'automatic', mode: 'pullAny', run: { tank: 'sig', level, band: '1', side: 'fill' } } },
        { ...pool('store', 0), position: { x: 480, y: 0 } },
      ],
      edges: [line('feed', 'tank', 'ro', feed), line('product', 'ro', 'store', '10')],
    })
  const row = page.getByText(/did not run: a connection it needs/).first()
  await openApp(page)
  await importGraph(page, doc('0.5', '@p'))
  await advance(page)
  await expect(row).toBeVisible()
  expect(plain(await row.innerText())).toContain('RO did not run: a connection it needs ran at a rate of 0 this step. Steps in a row: 1.')
  await expect(page.getByText(/too small to move anything/)).toHaveCount(0)
  expect((await values(page))?.store).toBe(0)

  // the control: lines above 0 and a target at the floor
  await importGraph(page, doc('0.0000000001', '10'))
  await advance(page)
  await expect(page.getByText(/too small to move anything/).first()).toBeVisible()
  await expect(page.getByText(/ran at a rate of 0/)).toHaveCount(0)
})
