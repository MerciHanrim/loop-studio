import { readFileSync } from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { expect, openApp, resetAll, test } from './support/loop'
import { openFileSubmenu, pickTemplate } from './support/workbenchMenus'

// SEMANTICS-R.md loop-revision/1 — the Slice 1C surface through the real UI:
//  • Export ▾ gains "Project revision" / "Make a proposal" (two-phase commit);
//  • importing a proposal opens the non-destructive Review overlay and mutates
//    NOTHING until Apply / Open-as-a-document;
//  • whole Apply = one atomic loadDoc (+1 simulationRev, paused@0, one undo
//    entry that also restores the project header), a fresh revision id, and an
//    `appliedProposal` record;
//  • non-`exact` whole Apply needs an explicit confirmation;
//  • a wrong project / Cancel changes nothing;
//  • plain Graph / Workspace Export never carries a `project` header.

const textOf = async (dl: Download): Promise<string> => readFileSync((await dl.path())!, 'utf8')

/** #872 — a proposal file with its first node renamed and its digest kept honest
 *  (dev source module, as `editedProposal` below): a proposal that changes
 *  something. One identical to its base changes nothing, so its Apply is refused. */
const renamedProposal = (page: Page, text: string): Promise<string> =>
  page.evaluate(async (t) => {
    const M = await import('/src/model/revision.ts')
    const f = JSON.parse(t)
    f.nodes[0].data.label = `${f.nodes[0].data.label ?? ''} (proposed)`
    f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
    return JSON.stringify(f)
  }, text)

// docs/workbench.md §WB2.2 — the export formats are the rows of File ▸
// Export; `openFileMenu` opens File and that submenu, a no-op once they are
// open.
async function openFileMenu(page: Page): Promise<void> {
  await openFileSubmenu(page, 'export')
}
const exportItem = (page: Page, name: RegExp | string) =>
  page
    .locator('.toolbar__actions .menu__pop .menu__item')
    .filter({ has: page.locator('.menu__name', { hasText: name }) })

/** open File ▾, click one of its (flattened) Export rows, answer the in-app
 *  disclosure dialog if it appears (Slice 2b — Project revision now
 *  discloses via ConfirmDialog), and return the download it produced (or
 *  null). `'cancel'` NEEDS the dialog and waits for it, so a dialog that never
 *  showed fails here instead of passing as "nothing downloaded" (#623 item 7). */
async function exportVia(
  page: Page,
  item: RegExp | string,
  choice: 'accept' | 'cancel' | null = 'accept',
): Promise<Download | null> {
  await openFileMenu(page)
  const wait = page.waitForEvent('download', { timeout: 3000 }).catch(() => null)
  await exportItem(page, item).click()
  const dlg = page.locator('.mcdlg--confirm')
  if (choice === 'cancel') await expect(dlg).toBeVisible()
  if (choice && (await dlg.isVisible().catch(() => false))) {
    const name = choice === 'cancel' ? /^cancel$/i : /export revision|save workspace/i
    await dlg.getByRole('button', { name }).click()
    await expect(dlg).toHaveCount(0)
  }
  return wait
}

async function setFile(page: Page, name: string, text: string): Promise<void> {
  await page.setInputFiles('.toolbar__actions input[type=file]', {
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(text, 'utf8'),
  })
}

type Snap = {
  nodes: number
  edges: number
  simRev: number
  canUndo: boolean
  dirty: boolean
  simStatus: string
  step: number
  open: null | {
    projectId: string
    revisionId: string
    role: string
    parentId: string | null
    applied: null | { proposalId: string; baseId: string; baseDigest: string }
  }
  headerRevisionId: string | null
}

const snap = (page: Page): Promise<Snap> =>
  page.evaluate(() => {
    const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
    const g = L.graph.getState()
    const p = L.project.getState()
    const s = L.sim.getState()
    let headerRevisionId: string | null = null
    try {
      headerRevisionId =
        JSON.parse(localStorage.getItem('loop-studio:graph:v1') ?? '{}').project?.revisionId ?? null
    } catch {
      headerRevisionId = null
    }
    return {
      nodes: g.nodes.length,
      edges: g.edges.length,
      simRev: g.simulationRev,
      canUndo: g.canUndo,
      dirty: p.dirty,
      simStatus: s.status,
      step: s.stepIndex,
      open: p.open
        ? {
            projectId: p.open.projectId,
            revisionId: p.open.revisionId,
            role: p.open.role,
            parentId: p.open.parentId,
            applied: p.open.appliedProposal ?? null,
          }
        : null,
      headerRevisionId,
    }
  })

async function seedGraph(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop.graph.getState()
    g.newGraph()
    g.addNodeAt('pool', { x: 0, y: 0 })
    g.addNodeAt('drain', { x: 220, y: 0 })
  })
}

const addNode = (page: Page, kind: string) =>
  page.evaluate(
    (k) =>
      (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop.graph
        .getState()
        .addNodeAt(k, { x: 400, y: 120 }),
    kind,
  )

test.describe('loop-revision/1 — Slice 1C', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.review.getState().close()
      try {
        localStorage.removeItem('loop-studio:author')
      } catch {
        /* ignore */
      }
    })
    // accept the Project-revision disclosure + any alert by default
    page.on('dialog', (d) => {
      d.accept().catch(() => {})
    })
    await seedGraph(page)
  })

  test('Export → Project revision writes a project header; Graph / Workspace never do', async ({
    page,
  }) => {
    const rev = await exportVia(page, /Project revision/)
    expect(rev).not.toBeNull()
    const revFile = JSON.parse(await textOf(rev!))
    expect(revFile.project).toMatchObject({ schema: 'loop-revision/1', role: 'revision', parentId: null })
    expect(revFile.project.contentDigest).toMatch(/^[0-9a-f]{64}$/)
    // the chip now reflects an open revision
    await expect(page.locator('.rev-chip')).toContainText('rev ')

    // with a project OPEN, the plain exports must still be header-free
    const graph = await exportVia(page, /Graph JSON/)
    expect(JSON.parse(await textOf(graph!)).project).toBeUndefined()

    const ws = await exportVia(page, /Workspace JSON/)
    expect(JSON.parse(await textOf(ws!)).project).toBeUndefined()
  })

  // SEMANTICS-R.md §R2, test 2a — "Undo across the edit moves content only —
  // `revisionId` does not change". Until 2026-11-15 Ctrl+Z after an export put
  // back the header the undone entry carried (whole-code review, S1): here,
  // no project at all, also after a reload, and a next export that began
  // another project than the file just written. The cases, with the long
  // undo / redo walk, are in src/store/revisionExportUndo.test.ts; these two
  // go through File ▸ Export, the keyboard and a reload.
  const key = async (page: Page, combo: string) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(combo)
  }
  const headerOf = async (dl: Download | null) => JSON.parse(await textOf(dl!)).project as { projectId: string; revisionId: string; parentId: string | null }

  test('a plain document, edited and exported: Ctrl+Z keeps the project and the revision, and so does a reload', async ({ page }) => {
    await addNode(page, 'gate')
    const file = await headerOf(await exportVia(page, /Project revision/))
    await expect.poll(async () => (await snap(page)).open?.revisionId).toBe(file.revisionId)
    const nodes = (await snap(page)).nodes

    await key(page, 'Control+z') // the edit made before the export
    await expect.poll(async () => (await snap(page)).nodes).toBe(nodes - 1)
    await expect.poll(() => snap(page)).toMatchObject({
      open: { projectId: file.projectId, revisionId: file.revisionId, parentId: null },
      dirty: true, // the content is not the exported one any more
      headerRevisionId: file.revisionId,
    })
    await expect(page.locator('.rev-chip')).toHaveClass(/rev-chip--dirty/)

    await page.reload()
    await expect(page.locator('.rev-chip')).toBeVisible()
    await expect.poll(() => snap(page)).toMatchObject({
      nodes: nodes - 1,
      open: { projectId: file.projectId, revisionId: file.revisionId },
      dirty: true,
    })

    // and the next file continues the project: a child of the one written
    const next = await headerOf(await exportVia(page, /Project revision/))
    expect(next.projectId).toBe(file.projectId)
    expect(next.parentId).toBe(file.revisionId)
  })

  test('r1, two edits, r2: Ctrl+Z, Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y all stay on r2, and the next file is its child', async ({ page }) => {
    const r1 = await headerOf(await exportVia(page, /Project revision/))
    await addNode(page, 'gate')
    await addNode(page, 'pool')
    const r2 = await headerOf(await exportVia(page, /Project revision/))
    expect(r2.parentId).toBe(r1.revisionId)
    await expect.poll(async () => (await snap(page)).open?.revisionId).toBe(r2.revisionId)
    const nodes = (await snap(page)).nodes
    const on = (count: number, dirty: boolean) =>
      expect.poll(() => snap(page), `${count} nodes`).toMatchObject({
        nodes: count,
        open: { projectId: r1.projectId, revisionId: r2.revisionId, parentId: r1.revisionId },
        dirty,
        headerRevisionId: r2.revisionId,
      })

    await key(page, 'Control+z')
    await on(nodes - 1, true)
    await key(page, 'Control+z') // the content r1 was written from, and still r2
    await on(nodes - 2, true)
    await key(page, 'Control+Shift+z')
    await on(nodes - 1, true)
    await key(page, 'Control+y') // the exported content again: saved
    await on(nodes, false)
    await key(page, 'Control+z')
    await on(nodes - 1, true)

    const r3 = await headerOf(await exportVia(page, /Project revision/))
    expect(r3.projectId).toBe(r1.projectId)
    expect(r3.parentId, 'a child of r2, not a sibling').toBe(r2.revisionId)
  })

  test('Make a proposal is gated until a project exists, then carries base.content', async ({
    page,
  }) => {
    await openFileMenu(page)
    await expect(exportItem(page, /Make a proposal/)).toBeDisabled()
    await page.keyboard.press('Escape') // close File

    await exportVia(page, /Project revision/)
    const prop = await exportVia(page, /Make a proposal/)
    expect(prop).not.toBeNull()
    const f = JSON.parse(await textOf(prop!))
    expect(f.project.role).toBe('proposal')
    expect(f.project.base.content).toBeTruthy()
    expect(f.project.base.contentDigest).toMatch(/^[0-9a-f]{64}$/)
  })

  test('importing a proposal opens Review and mutates nothing; author shows as unverified', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const prop = await exportVia(page, /Make a proposal/)
    const proposalText = await textOf(prop!)

    await addNode(page, 'gate') // the open doc drifts from the base
    const before = await snap(page)

    await setFile(page, 'p.json', proposalText)
    await expect(page.locator('.review')).toBeVisible()
    await expect(page.locator('.review')).toContainText('unverified')
    await expect(page.locator('.review__foot')).toContainText('Nothing is written to a file')

    // Import ≠ Apply — the graph, the sim, the undo stack and the open revision
    // are all exactly where they were.
    const during = await snap(page)
    expect(during.nodes).toBe(before.nodes)
    expect(during.edges).toBe(before.edges)
    expect(during.simRev).toBe(before.simRev)
    expect(during.canUndo).toBe(before.canUndo)
    expect(during.step).toBe(before.step)
    expect(during.open!.revisionId).toBe(before.open!.revisionId)
    expect(during.open!.applied).toBeNull()
  })

  test('non-exact whole Apply needs confirmation; Cancel leaves everything intact', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const r0 = (await snap(page)).open!.revisionId
    const prop = await exportVia(page, /Make a proposal/)
    const proposalText = await textOf(prop!)

    await addNode(page, 'gate') // diverge from the base
    const before = await snap(page)

    await setFile(page, 'p.json', proposalText)
    await expect(page.locator('.review')).toBeVisible()

    // first click only arms the confirmation (§R7A.4)
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review__warn')).toBeVisible()
    await expect(page.locator('.review__actions button', { hasText: 'Apply anyway' })).toBeVisible()

    // Cancel → no state change at all
    await page.locator('.review__actions button', { hasText: 'Cancel' }).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await snap(page)
    expect(after.open!.revisionId).toBe(r0)
    expect(after.nodes).toBe(before.nodes)
    expect(after.simRev).toBe(before.simRev)
    expect(after.open!.applied).toBeNull()
  })

  test('exact whole Apply lands with no confirmation; +1 simulationRev, paused@0, new revision + appliedProposal', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const r0 = (await snap(page)).open!.revisionId
    const prop = await exportVia(page, /Make a proposal/)
    const proposalText = await renamedProposal(page, await textOf(prop!))
    const proposalId = JSON.parse(proposalText).project.revisionId

    const before = await snap(page)
    await setFile(page, 'p.json', proposalText) // target IS the base ⇒ exact
    await expect(page.locator('.review')).toBeVisible()
    await expect(page.locator('.review')).toContainText('exactly the base')

    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review')).toBeHidden()

    const after = await snap(page)
    expect(after.open!.revisionId).not.toBe(r0)
    expect(after.open!.parentId).toBe(r0)
    expect(after.open!.role).toBe('revision')
    expect(after.open!.applied).toEqual({
      proposalId,
      baseId: r0,
      baseDigest: JSON.parse(proposalText).project.base.contentDigest,
    })
    expect(after.simRev).toBe(before.simRev + 1)
    expect(after.step).toBe(0)
    expect(after.simStatus).not.toBe('running')
    expect(after.headerRevisionId).toBe(after.open!.revisionId)
  })

  test('#832: the Apply revision exported unchanged carries its provenance; the session keeps it through a reload, and opening the file brings it', async ({ page }) => {
    await exportVia(page, /Project revision/)
    const proposalText = await renamedProposal(page, await textOf((await exportVia(page, /Make a proposal/))!))
    await setFile(page, 'p.json', proposalText)
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review')).toBeHidden()
    const { open } = await snap(page)
    expect(open!.applied).not.toBeNull()

    const fileText = await textOf((await exportVia(page, /Project revision/))!)
    const header = JSON.parse(fileText).project
    expect(header.revisionId).toBe(open!.revisionId)
    expect(header.appliedProposal).toEqual(open!.applied)
    expect((await snap(page)).open!.applied).toEqual(open!.applied)

    await page.reload()
    await openApp(page)
    expect((await snap(page)).open).toMatchObject({ revisionId: open!.revisionId, applied: open!.applied })

    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.graph.getState().newGraph()
    })
    await setFile(page, 'rA.json', fileText)
    await expect.poll(async () => (await snap(page)).open?.revisionId ?? null).toBe(open!.revisionId)
    expect((await snap(page)).open!.applied).toEqual(open!.applied)
  })

  test('one Undo restores the pre-Apply graph AND the project header together', async ({ page }) => {
    await exportVia(page, /Project revision/)
    const r0 = (await snap(page)).open!.revisionId
    const prop = await exportVia(page, /Make a proposal/)
    const proposalText = await textOf(prop!)

    await addNode(page, 'gate')
    const preApply = await snap(page) // 3 nodes, dirty, still r0

    await setFile(page, 'p.json', proposalText)
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await page.locator('.review__actions button', { hasText: 'Apply anyway' }).click()
    await expect(page.locator('.review')).toBeHidden()

    const applied = await snap(page)
    expect(applied.open!.revisionId).not.toBe(r0)
    expect(applied.nodes).toBe(2) // proposal graph (== base) adopted whole

    // the workbench's Undo is in the tool row, still inside `.toolbar`
    await page.locator('.toolbar button[title^="Undo"]').click()

    const undone = await snap(page)
    expect(undone.nodes).toBe(preApply.nodes) // graph back
    expect(undone.open!.revisionId).toBe(r0) // header back
    expect(undone.open!.applied).toBeNull()
    expect(undone.headerRevisionId).toBe(r0) // autosave record back
  })

  test('a proposal for a different project cannot be applied, only opened as a document', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const prop = await exportVia(page, /Make a proposal/)
    const f = JSON.parse(await textOf(prop!))
    f.project.projectId = `proj_${'Z'.repeat(26)}`
    const before = await snap(page)

    await setFile(page, 'p.json', JSON.stringify(f))
    await expect(page.locator('.review')).toBeVisible()
    await expect(page.locator('.review')).toContainText('different project')
    await expect(page.locator('.review__actions button', { hasText: 'Apply proposal' })).toHaveCount(0)

    // Apply is impossible; only "Open as a document" is offered.
    await page.locator('.review__actions button', { hasText: 'Open as a document' }).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await snap(page)
    expect(after.open!.role).toBe('proposal')
    expect(after.open!.revisionId).toBe(f.project.revisionId) // the proposal's own id
    expect(after.open!.projectId).not.toBe(before.open!.projectId) // its own (foreign) project
  })

  test('re-exporting an edited proposal keeps the original base.content and digest (§R6)', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const r0 = (await snap(page)).open!.revisionId
    const prop = await exportVia(page, /Make a proposal/)
    const p0 = JSON.parse(await textOf(prop!))
    const baseDigest0 = p0.project.base.contentDigest

    // Open the proposal as a document, edit it, re-export
    await setFile(page, 'p.json', JSON.stringify(p0))
    await page.locator('.review__actions button', { hasText: 'Open as a document' }).click()
    await expect(page.locator('.rev-chip')).toContainText('proposal')
    await addNode(page, 'converter')

    const prop2 = await exportVia(page, /Make a proposal/)
    const p2 = JSON.parse(await textOf(prop2!))
    expect(p2.project.role).toBe('proposal')
    expect(p2.project.base.revisionId).toBe(r0) // pinned
    expect(p2.project.base.contentDigest).toBe(baseDigest0) // pinned
    expect(p2.project.parentId).toBe(r0)
    // the proposed top-level graph is the EDITED one
    expect(p2.nodes.length).toBeGreaterThan(p0.nodes.length)
  })

  test('Apply re-classifies at the click: a target edited after an exact Review needs confirmation', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const prop = await exportVia(page, /Make a proposal/)
    const proposalText = await renamedProposal(page, await textOf(prop!))

    await setFile(page, 'p.json', proposalText)
    await expect(page.locator('.review')).toContainText('exactly the base') // exact at open time

    // edit the target through the normal editor AFTER the Review is open
    await addNode(page, 'gate')

    // first Apply click now returns needs-confirmation (re-checked), not a silent apply
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review__warn')).toBeVisible()
    await expect(page.locator('.review__actions button', { hasText: 'Apply anyway' })).toBeVisible()
    // and the graph was not touched by that first click
    expect((await snap(page)).open!.applied).toBeNull()
  })

  test('proposal reboot rule (§R8): reload drops the proposal header, keeps the graph, re-import restores it', async ({
    page,
  }) => {
    await exportVia(page, /Project revision/)
    const r0 = (await snap(page)).open!.revisionId
    const prop = await exportVia(page, /Make a proposal/)
    const proposalText = await textOf(prop!)

    await setFile(page, 'p.json', proposalText)
    await page.locator('.review__actions button', { hasText: 'Open as a document' }).click()
    await expect(page.locator('.rev-chip')).toContainText('proposal')
    await addNode(page, 'converter')
    const nodesBefore = (await snap(page)).nodes
    // wait for graphStore's debounced autosave to actually hit localStorage
    await expect
      .poll(() =>
        page.evaluate(() => {
          try {
            return JSON.parse(localStorage.getItem('loop-studio:graph:v1') ?? '{}').nodes?.length ?? 0
          } catch {
            return 0
          }
        }),
      )
      .toBe(nodesBefore)

    // ── reload ──
    await page.reload()
    await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))

    const after = await snap(page)
    expect(after.nodes).toBe(nodesBefore) // the graph work is kept
    expect(after.open).toBeNull() // the proposal header is dropped (no pinned base to restore)
    await expect(page.locator('.boot-notice')).toBeVisible()
    // re-export / apply are unavailable while there is no project
    await openFileMenu(page)
    await expect(exportItem(page, /Make a proposal/)).toBeDisabled()
    await page.keyboard.press('Escape') // close File

    await page.locator('.boot-notice button', { hasText: 'Dismiss' }).click()
    await expect(page.locator('.boot-notice')).toBeHidden()

    // ── re-importing the original proposal file restores the pinned base ──
    await setFile(page, 'p.json', proposalText)
    await page.locator('.review__actions button', { hasText: 'Open as a document' }).click()
    await expect(page.locator('.rev-chip')).toContainText('proposal')
    const prop2 = await exportVia(page, /Make a proposal/)
    expect(JSON.parse(await textOf(prop2!)).project.base.revisionId).toBe(r0)
  })
})

// ── Slice 2 — per-hunk selective apply (§R7.2 / §R7A.3) ───────────────────

/** promote a 2-node graph, then build an edited proposal (adds `p_new`, changes
 *  the seeded pool's `initial` 0 → 42) with a valid `contentDigest`. Uses the
 *  dev source module for the digest so the router accepts it. */
async function editedProposal(page: Page): Promise<{ text: string; r0: string; sid: string }> {
  return page.evaluate(async () => {
    const M = await import('/src/model/revision.ts')
    const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
    const G = L.graph.getState()
    G.newGraph()
    G.addNodeAt('pool', { x: 0, y: 0 })
    G.addNodeAt('drain', { x: 200, y: 0 })
    const P = L.project.getState()
    P.commitRevisionExport(P.planRevision({}).plan)
    const r0 = L.project.getState().open.revisionId
    const sid = L.graph.getState().nodes[0].id
    const f = JSON.parse(P.planProposal({}).text)
    f.nodes.push({
      id: 'p_new',
      type: 'pool',
      position: { x: 60, y: 60 },
      data: { kind: 'pool', label: 'New', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' },
    })
    f.nodes.find((n: { id: string }) => n.id === sid).data.initial = 42
    f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
    return { text: JSON.stringify(f), r0, sid }
  })
}

const nodeInitial = (page: Page, id: string) =>
  page.evaluate(
    (nid) =>
      (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop.graph
        .getState()
        .nodes.find((n: { id: string }) => n.id === nid)?.data.initial,
    id,
  )

test.describe('loop-revision/1 — Slice 2 per-hunk apply', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.review.getState().close()
    })
    page.on('dialog', (d) => {
      d.accept().catch(() => {})
    })
  })

  test('"Choose changes" lists the hunks; applying a subset touches only those, atomically', async ({
    page,
  }) => {
    const { r0, sid, text } = await editedProposal(page)
    await setFile(page, 'p.json', text)
    await expect(page.locator('.review')).toBeVisible()

    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    const hunks = page.locator('.review__hunk')
    await expect(hunks).toHaveCount(2)
    await expect(hunks.filter({ hasText: 'Add node' })).toContainText('p_new')
    await expect(hunks.filter({ hasText: 'Change node' })).toContainText('data.initial')

    const simRevBefore = await page.evaluate(
      () => (window as unknown as { __loop: any }).__loop.graph.getState().simulationRev,
    )

    // deselect the "Add p_new" hunk → apply only the change
    await page.locator('.review__hunk', { hasText: 'Add node' }).locator('input[type=checkbox]').uncheck()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()

    expect(await nodeInitial(page, sid)).toBe(42) // the change WAS applied
    expect(
      await page.evaluate(() => (window as unknown as { __loop: any }).__loop.graph.getState().nodes.some((n: any) => n.id === 'p_new')),
    ).toBe(false) // the add was NOT

    const after = await page.evaluate(() => {
      const L = (window as unknown as { __loop: any }).__loop
      return {
        simRev: L.graph.getState().simulationRev,
        step: L.sim.getState().stepIndex,
        parent: L.project.getState().open.parentId,
        rev: L.project.getState().open.revisionId,
      }
    })
    expect(after.simRev).toBe(simRevBefore + 1)
    expect(after.step).toBe(0)
    expect(after.parent).toBe(r0)
    expect(after.rev).not.toBe(r0)

    // one undo restores the pre-apply graph AND the r0 header (the workbench's
    // Undo is in the tool row, still inside `.toolbar`)
    await page.locator('.toolbar button[title^="Undo"]').click()
    expect(await nodeInitial(page, sid)).toBe(0)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __loop: any }).__loop.project.getState().open.revisionId))
      .toBe(r0)
  })

  test('a field conflict shows base / yours / theirs and "keep mine" wins when chosen', async ({
    page,
  }) => {
    const { sid, text } = await editedProposal(page)
    // diverge the same field to a third value ⇒ the change hunk is a conflict
    await page.evaluate(
      (nid) => (window as unknown as { __loop: any }).__loop.graph.getState().updateNodeData(nid, { initial: 15 }),
      sid,
    )
    await setFile(page, 'p.json', text)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()

    const conflict = page.locator('.review__field-row--conflict')
    await expect(conflict).toBeVisible()
    await expect(conflict).toContainText('base')
    await expect(conflict).toContainText('yours')
    await expect(conflict).toContainText('theirs')

    // keep mine on the conflicting field
    await conflict.locator('label', { hasText: 'keep mine' }).locator('input').check()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()
    expect(await nodeInitial(page, sid)).toBe(15) // yours preserved
  })

  test('an invalid selection is refused before Apply, with an explanation and no change', async ({
    page,
  }) => {
    const built = await page.evaluate(async () => {
      const M = await import('/src/model/revision.ts')
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      const G = L.graph.getState()
      G.newGraph()
      G.addNodeAt('pool', { x: 0, y: 0 })
      G.addNodeAt('drain', { x: 200, y: 0 })
      const P = L.project.getState()
      P.commitRevisionExport(P.planRevision({}).plan)
      const sid = L.graph.getState().nodes[0].id
      const f = JSON.parse(P.planProposal({}).text)
      f.nodes.push({
        id: 'c',
        type: 'pool',
        position: { x: 80, y: 0 },
        data: { kind: 'pool', label: 'C', activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' },
      })
      f.edges.push({
        id: 'e_xc',
        type: 'loop',
        source: sid,
        target: 'c',
        sourceHandle: 'out',
        targetHandle: 'in',
        data: { kind: 'resource', flow: '1' },
      })
      f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
      return { text: JSON.stringify(f) }
    })
    const sigBefore = await page.evaluate(() =>
      JSON.stringify((window as unknown as { __loop: any }).__loop.graph.getState().nodes.map((n: any) => n.id)),
    )

    await setFile(page, 'p.json', built.text)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    // accept the edge, NOT node c
    await page.locator('.review__hunk', { hasText: 'Add edge' }).locator('input[type=checkbox]').check()
    await page.locator('.review__hunk', { hasText: 'Add node' }).locator('input[type=checkbox]').uncheck()

    // #871: the reason shows on the edge's row before Apply, and Apply selected stays off
    await expect(page.locator('.review__hunk', { hasText: 'Add edge' }).locator('[data-needs-node]')).toContainText('needs node')
    await expect(page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ })).toBeDisabled()
    await expect(page.locator('.review')).toBeVisible() // still open, nothing applied
    expect(
      await page.evaluate(() =>
        JSON.stringify((window as unknown as { __loop: any }).__loop.graph.getState().nodes.map((n: any) => n.id)),
      ),
    ).toBe(sigBefore)
  })

  test('node removal shows its edge dependency; the node alone is refused, node + dep applies', async ({
    page,
  }) => {
    const built = await page.evaluate(async () => {
      const M = await import('/src/model/revision.ts')
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      const G = L.graph.getState()
      G.newGraph()
      G.addNodeAt('pool', { x: 0, y: 0 })
      G.addNodeAt('drain', { x: 200, y: 0 })
      const [a, b] = L.graph.getState().nodes
      L.graph.getState().onConnect({ source: a.id, target: b.id, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
      const eid = L.graph.getState().edges[0].id
      const P = L.project.getState()
      P.commitRevisionExport(P.planRevision({}).plan)
      const f = JSON.parse(P.planProposal({}).text)
      f.nodes = f.nodes.filter((n: { id: string }) => n.id !== b.id) // proposal removes node b …
      f.edges = f.edges.filter((e: { id: string }) => e.id !== eid) // … and its edge
      f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
      return { text: JSON.stringify(f), bId: b.id, eid }
    })

    await setFile(page, 'p.json', built.text)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()

    const nodeHunk = page.locator('.review__hunk', { hasText: 'Remove node' })
    await expect(nodeHunk.locator('.review__hunk-dep')).toContainText(built.eid) // dependency is visible

    // deselect the standalone edge-removal hunk, keep the node ⇒ refused
    await page
      .locator('.review__hunk', { hasText: 'Remove edge' })
      .locator('input[type=checkbox]')
      .uncheck()
    await nodeHunk.locator('input[type=checkbox]').check()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review__warn')).toContainText(built.eid)
    await expect(page.locator('.review')).toBeVisible()

    // re-select the dependency ⇒ clean removal of both
    await page
      .locator('.review__hunk', { hasText: 'Remove edge' })
      .locator('input[type=checkbox]')
      .check()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()
    const after = await page.evaluate(() => {
      const g = (window as unknown as { __loop: any }).__loop.graph.getState()
      return { nodes: g.nodes.length, edges: g.edges.length }
    })
    expect(after.nodes).toBe(1)
    expect(after.edges).toBe(0)
  })

  test('editing the target while the hunk list is open re-computes it; apply runs on the fresh state', async ({
    page,
  }) => {
    const { sid, text } = await editedProposal(page) // proposal: add p_new + change sid.initial 0→42
    await setFile(page, 'p.json', text)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    // initially the change hunk is clean (target initial still 0)
    await expect(page.locator('.review__field-row--conflict')).toHaveCount(0)

    // edit the SAME field on the target through the normal editor
    await page.evaluate(
      (nid) => (window as unknown as { __loop: any }).__loop.graph.getState().updateNodeData(nid, { initial: 15 }),
      sid,
    )
    // the hunk list re-computes → the field is now a conflict
    await expect(page.locator('.review__field-row--conflict')).toBeVisible()
    await expect(page.locator('.review__field-row--conflict')).toContainText('15') // yours

    // resolve it and apply — runs against the fresh target
    await page
      .locator('.review__field-row--conflict label', { hasText: 'take theirs' })
      .locator('input')
      .check()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()
    expect(await nodeInitial(page, sid)).toBe(42)
  })

  // #625 item 5 — what Review keeps and what it starts over, pinned before its two
  // set-state effects go: a new proposal resets the view, the confirmation and the
  // error; the hand-made selection lasts until the plan is computed again
  const actions = (page: Page) => page.locator('.review__actions')
  const primary = (page: Page) => actions(page).locator('.btn--primary')

  test('a new proposal arriving starts Review over: no confirmation armed, no error, the whole view', async ({ page }) => {
    const { sid, text } = await editedProposal(page)
    const second = await page.evaluate(
      async ([t, id]) => {
        const M = await import('/src/model/revision.ts')
        const f = JSON.parse(t)
        f.nodes = f.nodes.filter((n: { id: string }) => n.id !== 'p_new')
        f.nodes.find((n: { id: string }) => n.id === id).data.initial = 43
        f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
        return JSON.stringify(f)
      },
      [text, sid] as const,
    )
    await setFile(page, 'p.json', text)
    await expect(primary(page)).toHaveText('Apply proposal')
    // the target edited after Review opened: the whole Apply asks first
    await addNode(page, 'gate')
    await primary(page).click()
    await expect(primary(page)).toHaveText('Apply anyway')
    await expect(page.locator('.review__warn')).toHaveCount(1)
    await setFile(page, 'q.json', second)
    await expect(primary(page)).toHaveText('Apply proposal')
    await expect(page.locator('.review__warn')).toHaveCount(0)
    // the list of changes, then another proposal: back to the whole view
    await actions(page).getByRole('button', { name: 'Choose changes' }).click()
    await expect(page.locator('.review__hunk')).toHaveCount(1)
    await setFile(page, 'p.json', text)
    await expect(primary(page)).toHaveText('Apply proposal')
    await expect(page.locator('.review__hunk')).toHaveCount(0)
    await expect(actions(page).getByRole('button', { name: 'Choose changes' })).toBeVisible()
  })

  // Observation (#625 item 5, not decided): a recompute checks a hunk unchecked by
  // hand again, with no note, and the next Apply takes it. Pinned as it is today;
  // a decision to keep the person's choices changes the last two expectations.
  test('a selection made by hand lasts through the whole view and back; a recomputed plan starts it from the defaults', async ({ page }) => {
    const { text } = await editedProposal(page)
    await setFile(page, 'p.json', text)
    await actions(page).getByRole('button', { name: 'Choose changes' }).click()
    const add = page.locator('.review__hunk', { hasText: 'Add node' }).locator('input[type=checkbox]')
    await add.uncheck()
    await expect(primary(page)).toHaveText('Apply 1 selected')
    await actions(page).getByRole('button', { name: 'Whole proposal' }).click()
    await expect(primary(page)).toHaveText('Apply proposal')
    await actions(page).getByRole('button', { name: 'Choose changes' }).click()
    await expect(add).not.toBeChecked()
    await expect(primary(page)).toHaveText('Apply 1 selected')
    // the target edited behind Review: the plan is computed again, from its defaults
    await addNode(page, 'gate')
    await expect(add).toBeChecked()
    await expect(primary(page)).toHaveText('Apply 2 selected')
  })

  test('"Apply anyway" stays armed when the document changes after it; the next press is refused and arms again; the one after applies', async ({ page }) => {
    const { text } = await editedProposal(page)
    await setFile(page, 'p.json', text)
    await addNode(page, 'gate')
    await primary(page).click()
    await expect(primary(page)).toHaveText('Apply anyway')
    // a saved-frames change behind Review moves the target (it does not bump simulationRev)
    await page.evaluate(() =>
      (window as unknown as { __loop: any }).__loop.frame
        .getState()
        .loadFrames([{ id: 'mine', label: 'Mine', rect: { x: 1, y: 1, w: 9, h: 9 } }]),
    )
    await expect(primary(page)).toHaveText('Apply anyway')
    await primary(page).click()
    await expect(page.locator('.review__warn', { hasText: 'The document changed since you confirmed' })).toBeVisible()
    await expect(primary(page)).toHaveText('Apply anyway')
    expect((await snap(page)).open!.applied).toBeNull()
    await primary(page).click()
    await expect(page.locator('.review')).toBeHidden()
    expect((await snap(page)).open!.applied).not.toBeNull()
  })

  test('structural conflict: a local edge onto a proposal-removed node ⇒ divergent + confirm, blocked in the hunk list', async ({
    page,
  }) => {
    const built = await page.evaluate(async () => {
      const M = await import('/src/model/revision.ts')
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      const G = L.graph.getState()
      G.newGraph()
      G.addNodeAt('pool', { x: 0, y: 0 })
      G.addNodeAt('drain', { x: 200, y: 0 })
      const [p0, d0] = L.graph.getState().nodes
      const P = L.project.getState()
      P.commitRevisionExport(P.planRevision({}).plan)
      const f = JSON.parse(P.planProposal({}).text)
      f.nodes = f.nodes.filter((n: { id: string }) => n.id !== d0.id) // proposal removes the drain
      f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
      return { text: JSON.stringify(f), pId: p0.id, dId: d0.id }
    })

    await setFile(page, 'p.json', built.text)
    await expect(page.locator('.review')).toBeVisible()

    // add a LOCAL edge onto the node the proposal removes
    await page.evaluate(
      ([src, tgt]) =>
        (window as unknown as { __loop: any }).__loop.graph
          .getState()
          .onConnect({ source: src, target: tgt, sourceHandle: 'out', targetHandle: 'in' }, 'flow'),
      [built.pId, built.dId],
    )

    // the class line is `divergent` — never "No field conflicts"
    await expect(page.locator('.review__class--divergent')).toBeVisible()
    await expect(page.locator('.review')).not.toContainText('No field conflicts')

    // whole apply confirms
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review__warn')).toBeVisible()

    // and in the hunk list the node removal is blocked with "yours added edge"
    // (switching mode also clears the armed confirmation)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    const nodeHunk = page.locator('.review__hunk', { hasText: 'Remove node' })
    await expect(nodeHunk.locator('.review__hunk-dep--blocked')).toContainText('yours added edge')
    await expect(nodeHunk.locator('input[type=checkbox]')).toBeDisabled()
  })

  test('node removal dependency is satisfied by retargeting the incident edge', async ({ page }) => {
    const built = await page.evaluate(async () => {
      const M = await import('/src/model/revision.ts')
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      const G = L.graph.getState()
      G.newGraph()
      G.addNodeAt('source', { x: 0, y: 0 })
      G.addNodeAt('pool', { x: 200, y: 0 })
      G.addNodeAt('drain', { x: 400, y: 0 })
      const [s, mid, d] = L.graph.getState().nodes
      L.graph.getState().onConnect({ source: s.id, target: mid.id, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
      const eid = L.graph.getState().edges[0].id
      const P = L.project.getState()
      P.commitRevisionExport(P.planRevision({}).plan)
      const f = JSON.parse(P.planProposal({}).text)
      f.nodes = f.nodes.filter((n: { id: string }) => n.id !== mid.id) // remove `mid`
      f.edges.find((e: { id: string }) => e.id === eid).target = d.id // retarget s→mid ⇒ s→d
      f.project.contentDigest = M.digestOfCanonical(M.canonicalContent({ nodes: f.nodes, edges: f.edges }))
      return { text: JSON.stringify(f), midId: mid.id, dId: d.id, eid }
    })

    await setFile(page, 'p.json', built.text)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()

    const nodeHunk = page.locator('.review__hunk', { hasText: 'Remove node' })
    await expect(nodeHunk.locator('.review__hunk-dep')).toContainText(built.eid)
    await expect(nodeHunk.locator('.review__hunk-dep')).toContainText('retarget')

    // accept the node removal AND take the edge's new endpoint
    await nodeHunk.locator('input[type=checkbox]').check()
    await page
      .locator('.review__field-row', { hasText: 'target' })
      .locator('label', { hasText: 'take theirs' })
      .locator('input')
      .check()
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()

    const after = await page.evaluate((eid) => {
      const g = (window as unknown as { __loop: any }).__loop.graph.getState()
      return { nodes: g.nodes.length, edgeTarget: g.edges.find((e: any) => e.id === eid)?.target }
    }, built.eid)
    expect(after.nodes).toBe(2) // source + drain
    expect(after.edgeTarget).toBe(built.dId)
  })
})


// ── SEMANTICS-R5.md §R5-6 — the graph-level saved-`frames` hunk through the
// Review UI (cosmetic diff row + per-hunk selective apply). ──────────────────
test.describe('loop-revision/5 — saved frames in Review', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.review.getState().close()
      L.frame.getState().loadFrames(null)
    })
    page.on('dialog', (d) => {
      d.accept().catch(() => {})
    })
  })

  const liveFrames = (page: Page) =>
    page.evaluate(() =>
      (window as unknown as { __loop: any }).__loop.frame.getState().frames.map((f: any) => ({ ...f, n: undefined })),
    )

  /** a proposal file carrying a top-level `frames` array (digest recomputed to
   *  cover it). Planned while the origin is clean. `seedFrames` seeds the editor
   *  + the committed base first; `mutateNodes` can also edit a node. */
  const framedProposal = (
    page: Page,
    proposedFrames: unknown,
    opts: { seedFrames?: unknown; changeSeededInitial?: number } = {},
  ) =>
    page.evaluate(
      async ([pf, o]) => {
        const M = await import('/src/model/revision.ts')
        const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
        const G = L.graph.getState()
        G.newGraph()
        G.addNodeAt('pool', { x: 0, y: 0 })
        G.addNodeAt('drain', { x: 200, y: 0 })
        const opt = o as { seedFrames?: unknown; changeSeededInitial?: number }
        if (opt.seedFrames) L.frame.getState().loadFrames(opt.seedFrames)
        const P = L.project.getState()
        P.commitRevisionExport(P.planRevision({}).plan)
        const r0 = L.project.getState().open.revisionId
        const sid = L.graph.getState().nodes[0].id
        const f = JSON.parse(P.planProposal({}).text)
        if (typeof opt.changeSeededInitial === 'number') {
          f.nodes.find((n: { id: string }) => n.id === sid).data.initial = opt.changeSeededInitial
        }
        if (pf === null) delete f.frames
        else f.frames = pf
        f.project.contentDigest = M.digestOfCanonical(
          M.canonicalContent({ nodes: f.nodes, edges: f.edges, frames: f.frames }),
        )
        return { text: JSON.stringify(f), r0, sid }
      },
      [proposedFrames, opts] as const,
    )

  const F = [
    { id: 'zf1', label: 'Intake', rect: { x: 0, y: 0, w: 120, h: 60 } },
    { id: 'zf2', label: 'Output', rect: { x: 200, y: 0, w: 90, h: 50 }, color: 'gold' },
  ]

  test('a frames-only proposal: the diff names it "frames", "Choose changes" shows one Saved-frames row, checking it swaps the whole array in atomically; one undo restores', async ({ page }) => {
    const { r0, text } = await framedProposal(page, F)
    await setFile(page, 'p.json', text)
    await expect(page.locator('.review')).toBeVisible()
    // the whole-diff summary calls it a cosmetic "frames" change (not empty)
    await expect(page.locator('.review__diff')).toContainText('frames')
    await expect(page.locator('.review__diff')).not.toContainText('Nodes')

    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    const framesRow = page.locator('.review__hunk', { hasText: 'Saved frames' })
    await expect(framesRow).toHaveCount(1)
    await expect(page.locator('.review__hunk')).toHaveCount(1) // no node/edge hunks
    const box = framesRow.locator('input[type=checkbox]')
    await expect(box).toBeChecked() // a CLEAN frames hunk is pre-accepted

    const simRevBefore = await page.evaluate(
      () => (window as unknown as { __loop: any }).__loop.graph.getState().simulationRev,
    )
    await page.locator('.review__actions button', { hasText: /^Apply \d+ selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()

    expect(await liveFrames(page)).toEqual(F.map((f) => ({ ...f, n: undefined })))
    const after = await page.evaluate(() => {
      const L = (window as unknown as { __loop: any }).__loop
      return { simRev: L.graph.getState().simulationRev, step: L.sim.getState().stepIndex, parent: L.project.getState().open.parentId }
    })
    expect(after.simRev).toBe(simRevBefore + 1) // ONE atomic step
    expect(after.step).toBe(0)
    expect(after.parent).toBe(r0)

    // one undo restores the pre-apply (empty) frames AND the r0 header together
    await page.evaluate(() => (window as unknown as { __loop: any }).__loop.graph.getState().undo())
    expect(await liveFrames(page)).toEqual([])
    expect(
      await page.evaluate(() => (window as unknown as { __loop: any }).__loop.project.getState().open.revisionId),
    ).toBe(r0)
  })

  test('leaving the frames row unchecked keeps the editor’s frames while a node change still applies', async ({ page }) => {
    const { sid, text } = await framedProposal(page, F, { changeSeededInitial: 77 })
    await setFile(page, 'p.json', text)
    await expect(page.locator('.review')).toBeVisible()
    // give the editor its own local frame (unrelated to the proposal)
    await page.evaluate(() =>
      (window as unknown as { __loop: any }).__loop.frame
        .getState()
        .loadFrames([{ id: 'mine', label: 'Mine', rect: { x: 1, y: 1, w: 9, h: 9 } }]),
    )
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    // the frames hunk vs. a local frame is a CONFLICT — NOT pre-accepted; leave it
    const framesRow = page.locator('.review__hunk', { hasText: 'Saved frames' })
    await expect(framesRow).toHaveClass(/review__hunk--conflict/)
    await expect(framesRow.locator('input[type=checkbox]')).not.toBeChecked()
    // the node change (data.initial) is clean ⇒ its "take theirs" radio is pre-set
    const changeRow = page.locator('.review__hunk', { hasText: 'Change node' })
    await expect(changeRow.locator('input[type=radio]').first()).toBeChecked()
    await page.locator('.review__actions button', { hasText: /^Apply 1 selected/ }).click()
    await expect(page.locator('.review')).toBeHidden()

    expect(
      await page.evaluate(
        (id) =>
          (window as unknown as { __loop: any }).__loop.graph
            .getState()
            .nodes.find((n: any) => n.id === id).data.initial,
        sid,
      ),
    ).toBe(77) // the node change applied
    expect(await liveFrames(page)).toEqual([{ id: 'mine', label: 'Mine', rect: { x: 1, y: 1, w: 9, h: 9 }, n: undefined }]) // frames KEPT
  })

  test('a divergent frames edit is a conflict row and gates the whole Apply behind a confirmation', async ({ page }) => {
    const { text } = await framedProposal(page, [{ id: 'zf1', label: 'Intake (theirs)', rect: { x: 0, y: 0, w: 120, h: 60 } }], { seedFrames: F })
    await setFile(page, 'p.json', text)
    await expect(page.locator('.review')).toBeVisible()
    // diverge the editor's frames locally (a third array)
    await page.evaluate(() =>
      (window as unknown as { __loop: any }).__loop.frame
        .getState()
        .loadFrames([{ id: 'zf1', label: 'Intake (mine)', rect: { x: 0, y: 0, w: 120, h: 60 } }]),
    )
    await expect(page.locator('.review__class')).toContainText('overlap') // divergent copy
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    const framesRow = page.locator('.review__hunk', { hasText: 'Saved frames' })
    await expect(framesRow).toHaveClass(/review__hunk--conflict/)
    await expect(framesRow.locator('input[type=checkbox]')).not.toBeChecked() // a conflict is NOT pre-accepted

    // the whole-proposal path now needs the explicit confirmation
    await page.locator('.review__actions button', { hasText: 'Whole proposal' }).click()
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review__warn')).toBeVisible()
    await expect(page.locator('.review__actions button', { hasText: 'Apply anyway' })).toBeVisible()
  })
})

// ── loop-model/2 (§M2-1) — the v0.10.0 legacy-envelope recovery through the
//    real Import path, plus the cross-version Review gate ────────────────────
test.describe('loop-model/2 — v2 revision files (v0.10.0 legacy recovery + version gate)', () => {
  const LEGACY_DIR = new URL('../examples/revision-legacy-v0.10.0/', import.meta.url)
  const legacy = (name: string) => readFileSync(new URL(name, LEGACY_DIR), 'utf8')
  const modelVersion = (page: Page): Promise<number> =>
    page.evaluate(
      () => (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop.graph.getState().modelVersion,
    )

  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.review.getState().close()
    })
  })

  test('a v0.10.0 v2 revision file imports as a v2 project with no warning; its proposal reviews as `unknown`', async ({
    page,
  }) => {
    const dialogs: string[] = []
    page.on('dialog', (d) => {
      dialogs.push(d.message())
      d.accept().catch(() => {})
    })
    await setFile(page, 'LR0.json', legacy('LR0.json'))
    await expect(page.locator('.rev-chip')).toBeVisible()
    expect(dialogs).toEqual([]) // no "project data does not match" alert
    expect(await modelVersion(page)).toBe(2)
    const s = await snap(page)
    expect(s.open?.role).toBe('revision')
    expect(s.dirty).toBe(false)

    // the legacy proposal onto it: reviewable, gated as `unknown` (never auto-exact)
    await setFile(page, 'LP1.json', legacy('LP1.json'))
    await expect(page.locator('.review')).toBeVisible()
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review__warn')).toBeVisible()
    await page.locator('.review__actions button', { hasText: 'Apply anyway' }).click()
    await expect(page.locator('.review')).toBeHidden()
    expect(await modelVersion(page)).toBe(2)
    const after = await snap(page)
    expect(after.open?.applied).not.toBeNull()
    expect(after.dirty).toBe(false)
  })

  test('a v2 proposal onto a v1 document is blocked in Review with the version-mismatch notice', async ({ page }) => {
    page.on('dialog', (d) => {
      d.accept().catch(() => {})
    })
    // open the legacy v2 project, then swap the live document for a v1 graph
    // that keeps the SAME project header (so only the version gate applies)
    await setFile(page, 'LR0.json', legacy('LR0.json'))
    await expect(page.locator('.rev-chip')).toBeVisible()
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any; setState: (p: object) => void }> }).__loop
      const open = L.project.getState().open
      L.graph.getState().newGraph()
      L.graph.getState().addNodeAt('pool', { x: 0, y: 0 })
      L.project.setState({ open, dirty: true })
    })
    expect(await modelVersion(page)).toBe(1)
    await setFile(page, 'LP1.json', legacy('LP1.json'))
    await expect(page.locator('.review')).toBeVisible()
    await expect(page.locator('.review__class--blocked')).toContainText(/different model version/i)
    await expect(page.locator('.review__actions button', { hasText: 'Apply proposal' })).toHaveCount(0)
    expect(await modelVersion(page)).toBe(1)
  })
})

// #420 follow-up — Review of a proposal while the OPEN document holds a node of
// a kind Loop Studio does not know. Before: `reviewModel` threw during the
// overlay's render and the whole UI went blank (seen in a browser). Now Review
// shows a refusal naming the node, Apply is not offered, and "Open as a
// document" — the one way forward, which replaces the open document for good —
// asks first; Cancel and Escape leave everything as it was.
test.describe('#420 — Review onto an open document that cannot be projected', () => {
  type L = Record<string, { getState: () => any; setState: (p: object) => void }> & { revisionIO: Record<string, (...a: any[]) => any> }
  /** a project, a routed proposal of it, then a bad node in the open document, then Review */
  async function openBrokenReview(page: Page): Promise<void> {
    await page.evaluate(async () => {
      const l = (window as unknown as { __loop: L }).__loop
      let s = 0
      const mint = (p: string) => `${p}_${String(s++).padStart(26, '0')}`
      const g = l.graph.getState()
      g.newGraph()
      g.addNodeAt('pool', { x: 0, y: 0 })
      const plan = l.project.getState().planRevision({ now: '2026-10-30T00:00:00Z', mint })
      l.project.getState().commitRevisionExport(plan.plan)
      const pp = l.project.getState().planProposal({ now: '2026-10-30T01:00:00Z', mint })
      const routed = await l.revisionIO.routeImport(pp.text)
      l.graph.setState({
        nodes: [...l.graph.getState().nodes, { id: 'w', type: 'widget', position: { x: 40, y: 260 }, data: { kind: 'widget', label: 'Wonder' } }],
      })
      l.review.getState().open(routed)
    })
  }
  const state = (page: Page) =>
    page.evaluate(() => {
      const l = (window as unknown as { __loop: L }).__loop
      const g = l.graph.getState()
      return {
        ids: g.nodes.map((n: { id: string }) => n.id).sort(),
        past: g.past.length,
        future: g.future.length,
        revisionId: l.project.getState().open?.revisionId ?? null,
      }
    })

  test('the refusal names the node, the screen stays, Apply is not offered', async ({ page }) => {
    await openApp(page)
    await openBrokenReview(page)
    await expect(page.locator('.review')).toBeVisible()
    await expect(page.locator('.review__class--blocked')).toContainText(/does not know/)
    await expect(page.locator('.review__class--blocked')).toContainText('Wonder')
    await expect(page.locator('.review__class--blocked')).toContainText('widget')
    await expect(page.locator('.review__actions button', { hasText: 'Apply proposal' })).toHaveCount(0)
    await expect(page.locator('[role=toolbar]').first()).toBeVisible() // the app is still there
  })

  test('"Open as a document" asks first; Cancel and Escape change nothing; Confirm replaces the document', async ({ page }) => {
    await openApp(page)
    await openBrokenReview(page)
    const before = await state(page)
    expect(before.ids).toContain('w')
    const openAsDoc = page.locator('.review__actions button', { hasText: 'Open as a document' })
    const confirm = page.locator('.mcdlg--confirm')

    await openAsDoc.click()
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText(/Undo cannot bring it back/)
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toHaveCount(0)
    await expect(page.locator('.review')).toBeVisible()
    expect(await state(page)).toEqual(before)

    await openAsDoc.click()
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(page.locator('.review')).toBeVisible() // Escape cancels the confirmation only
    expect(await state(page)).toEqual(before)

    await openAsDoc.click()
    await confirm.getByRole('button', { name: 'Open as a document' }).click()
    await expect(page.locator('.review')).toHaveCount(0)
    const after = await state(page)
    expect(after.ids).not.toContain('w') // the proposal's document replaced the open one
    expect(after.past).toBe(0) // another document: no Undo back to the old one
  })
})

// #625 item 5 — Review is computed against the document content it is judged
// against, all of it. The changes below are made THROUGH THE STORE: with the
// desktop Review open the page behind is inert and its shortcuts stand down, so
// a person cannot edit there; this pins the computation, not a reachable
// defect. Before, the Review recomputed only on a few signals (simulationRev,
// frames, phases, the open header), and a change to node labels only (a
// language switch on a frameless Template did that) left the list and its
// digest as they were: "Apply N selected" then refused with "the document
// changed" on every press. #858: a language switch no longer changes an open
// revision's document, so the trigger is a node rename, which moves none of
// the old signals (`simulationRev` is checked unchanged). A frame added is a
// control on its own: frames were one of the old signals.
async function reviewWithOneUnchecked(page: Page) {
  {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.review.getState().close()
    })
    await pickTemplate(page, 'gacha-general')
    const confirm = page.locator('.mcdlg--confirm .mcdlg__foot .btn--primary')
    if (await confirm.isVisible().catch(() => false)) await confirm.click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __loop: any }).__loop.graph.getState().nodes.length)).toBeGreaterThan(5)
    // gacha-general has no saved frames and no phases: a language switch changes node labels only
    expect(await page.evaluate(() => {
      const L = (window as unknown as { __loop: any }).__loop
      return [L.frame.getState().frames.length, L.graph.getState().phases.length]
    })).toEqual([0, 0])
    const text = await page.evaluate(async () => {
      const M = await import('/src/model/revision.ts')
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      const P = () => L.project.getState()
      P().commitRevisionExport(P().planRevision({}).plan)
      const pool = (id: string, x: number) => ({
        id,
        type: 'pool',
        position: { x, y: 1400 },
        data: { kind: 'pool', label: id, activation: 'passive', initial: 0, capacity: null, mode: 'pullAny' },
      })
      const added = [pool('p_new_a', 1400), pool('p_new_b', 1600)]
      const f = JSON.parse(P().planProposal({}).text)
      f.nodes.push(...added)
      const g = L.graph.getState()
      f.project.contentDigest = M.digestOfCanonical(
        M.canonicalContent(
          { nodes: [...g.nodes, ...added], edges: g.edges, frames: L.frame.getState().snapshot(), dataImports: L.dataImport.getState().snapshot(), kinds: g.kinds, time: g.time, timetables: g.timetables, phases: g.phases },
          { modelVersion: g.modelVersion },
        ),
      )
      return JSON.stringify(f)
    })
    await setFile(page, 'p.json', text)
    await page.locator('.review__actions button', { hasText: 'Choose changes' }).click()
    const first = page.locator('.review__hunk input[type=checkbox]').first()
    await first.uncheck()
    await expect(page.locator('.review__actions .btn--primary')).toHaveText('Apply 1 selected')
    return first
  }
}

/** the list was computed again: its defaults came back (the hand-unchecked hunk
 *  is checked again, as on any recompute), and Apply selected applies */
async function recomputedAndApplies(page: Page, first: ReturnType<Page['locator']>) {
  await expect(first).toBeChecked()
  await page.locator('.review__actions .btn--primary').click()
  await expect(page.locator('.review')).toBeHidden()
  const ids = await page.evaluate(() => (window as unknown as { __loop: any }).__loop.graph.getState().nodes.map((n: { id: string }) => n.id))
  expect(ids).toEqual(expect.arrayContaining(['p_new_a', 'p_new_b']))
}

test.describe('#625 — Review follows the content it is judged against', () => {
  test('a node renamed through the store on a frameless Template (simulationRev unchanged) recomputes the list; Apply selected applies', async ({ page }) => {
    const first = await reviewWithOneUnchecked(page)
    const revs = await page.evaluate(() => {
      const g = (window as unknown as { __loop: any }).__loop.graph.getState()
      const before = g.simulationRev
      g.updateNodeData(g.nodes[0].id, { label: 'Renamed while reviewing' })
      return [before, (window as unknown as { __loop: any }).__loop.graph.getState().simulationRev]
    })
    expect(revs[1]).toBe(revs[0]) // a label: none of the signals the Review used to recompute on
    await recomputedAndApplies(page, first)
  })

  test('control: a frame added through the store recomputes the list; Apply selected applies', async ({ page }) => {
    const first = await reviewWithOneUnchecked(page)
    await page.evaluate(() => (window as unknown as { __loop: any }).__loop.frame.getState().addFrame({ x: 0, y: 2000, w: 400, h: 300 }))
    await recomputedAndApplies(page, first)
  })
})

// ── #827 — a revision and a proposal hold the document, not the canvas state.
//    The two files are v0.34.1's own output (File ▸ Export of the starting
//    document, its first node dragged and selected, its first connection
//    selected): three nodes, two connections, `selected: true` on `sample-source`
//    and on `sample-e1`. Until the fix, whoever opened such a file got that
//    selection, and the Delete key removed it with nothing clicked. Everything
//    here goes through the file input, real clicks, the keyboard and File ▸
//    Export; the store is only read. ──────────────────────────────────────────
test.describe('#827 — the canvas state stays out of a revision file and out of a document opened from one', () => {
  const OLD_DIR = new URL('../test/fixtures/revision-renderer-state-v0.34.1/', import.meta.url)
  const old = (name: string) => readFileSync(new URL(name, OLD_DIR), 'utf8')
  const REVISION = old('revision.json')
  const PROPOSAL = old('proposal.json')
  const header = (text: string) => JSON.parse(text).project as { revisionId: string; contentDigest: string }

  type Canvas = {
    nodes: number
    edges: number
    /** what the store's objects say, what is drawn, and what Properties shows */
    selected: { nodeFlags: string[]; edgeFlags: string[]; drawnNodes: number; drawnEdges: number; nodeId: string | null; edgeId: string | null }
    /** every node has been measured: the canvas has drawn this document */
    drawn: boolean
    canUndo: boolean
    revisionId: string | null
    dirty: boolean
  }
  const canvas = (page: Page): Promise<Canvas> =>
    page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      const g = L.graph.getState()
      const p = L.project.getState()
      return {
        nodes: g.nodes.length,
        edges: g.edges.length,
        selected: {
          nodeFlags: g.nodes.filter((n: { selected?: boolean }) => n.selected).map((n: { id: string }) => n.id),
          edgeFlags: g.edges.filter((e: { selected?: boolean }) => e.selected).map((e: { id: string }) => e.id),
          drawnNodes: document.querySelectorAll('.react-flow__node.selected').length,
          drawnEdges: document.querySelectorAll('.react-flow__edge.selected').length,
          nodeId: g.selectedNodeId ?? null,
          edgeId: g.selectedEdgeId ?? null,
        },
        drawn: g.nodes.length > 0 && g.nodes.every((n: { measured?: { width?: number } }) => typeof n.measured?.width === 'number'),
        canUndo: g.canUndo,
        revisionId: p.open?.revisionId ?? null,
        dirty: p.dirty,
      }
    })
  const NOTHING_SELECTED = { nodeFlags: [], edgeFlags: [], drawnNodes: 0, drawnEdges: 0, nodeId: null, edgeId: null }
  const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)

  /** the document is on the canvas (every node measured), and nothing in it is selected */
  async function expectOpenedWithNothingSelected(page: Page): Promise<void> {
    await expect(page.locator('.react-flow__node')).toHaveCount(3)
    await expect.poll(async () => (await canvas(page)).drawn, { message: 'the canvas has measured every node of the opened document' }).toBe(true)
    const c = await canvas(page)
    expect(c.selected).toEqual(NOTHING_SELECTED)
    expect({ nodes: c.nodes, edges: c.edges }).toEqual({ nodes: 3, edges: 2 })
  }
  /** the Delete key, nothing clicked since the open: nothing is removed and there is nothing to undo. Then the
   *  same key after a click on a node removes that node, so the key did reach the canvas. */
  async function expectDeleteRemovesNothing(page: Page): Promise<void> {
    const before = await canvas(page)
    await page.keyboard.press('Delete')
    await page.keyboard.press('Backspace')
    await expect(page.locator('.react-flow__node')).toHaveCount(3)
    const after = await canvas(page)
    expect({ nodes: after.nodes, edges: after.edges, canUndo: after.canUndo }).toEqual({ nodes: 3, edges: 2, canUndo: before.canUndo })
    await node(page, 'sample-drain').click()
    await expect.poll(async () => (await canvas(page)).selected.nodeFlags).toEqual(['sample-drain'])
    await page.keyboard.press('Delete')
    await expect(page.locator('.react-flow__node')).toHaveCount(2)
  }

  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await resetAll(page)
    await page.evaluate(() => {
      const L = (window as unknown as { __loop: Record<string, { getState: () => any }> }).__loop
      L.project.getState().clear()
      L.review.getState().close()
    })
    page.on('dialog', (d) => {
      d.accept().catch(() => {})
    })
  })

  test('a revision file written before the fix opens as its project with nothing selected, and the Delete key removes nothing', async ({ page }) => {
    await setFile(page, 'revision.json', REVISION)
    await expectOpenedWithNothingSelected(page)
    // its digest was verified: the project is open on the file's revision, unchanged
    const c = await canvas(page)
    expect(c.revisionId).toBe(header(REVISION).revisionId)
    expect(c.dirty).toBe(false)
    await expect(page.locator('.rev-chip')).toContainText('rev ')
    await expectDeleteRemovesNothing(page)
  })

  test('a proposal written before the fix is reviewed and applied, and nothing is selected after the Apply', async ({ page }) => {
    await setFile(page, 'revision.json', REVISION)
    await expectOpenedWithNothingSelected(page)
    // renamed (#872): the file as written is its base, so its Apply would change nothing
    await setFile(page, 'proposal.json', await renamedProposal(page, PROPOSAL))
    await expect(page.locator('.review')).toBeVisible()
    await expect(page.locator('.review')).toContainText('exactly the base')
    expect((await canvas(page)).selected).toEqual(NOTHING_SELECTED)
    await page.locator('.review__actions button', { hasText: 'Apply proposal' }).click()
    await expect(page.locator('.review')).toBeHidden()
    const applied = await snap(page)
    expect(applied.open!.parentId).toBe(header(REVISION).revisionId)
    expect(applied.open!.applied!.proposalId).toBe(header(PROPOSAL).revisionId)
    await expectOpenedWithNothingSelected(page)
    await expectDeleteRemovesNothing(page)
  })

  test('a Graph JSON with the canvas state written into it by hand opens with nothing selected, and the Delete key removes nothing', async ({ page }) => {
    const doc = JSON.parse(REVISION) as Record<string, unknown>
    delete doc.project
    expect(JSON.stringify(doc)).toContain('"selected":true')
    await setFile(page, 'graph.json', JSON.stringify(doc))
    await expectOpenedWithNothingSelected(page)
    expect((await canvas(page)).revisionId).toBeNull()
    await expectDeleteRemovesNothing(page)
  })

  test('an unchanged revision is the same file with a node selected, another, two, none, a connection, and after a reload', async ({ page }) => {
    await setFile(page, 'revision.json', REVISION)
    await expectOpenedWithNothingSelected(page)
    const first = await textOf((await exportVia(page, /Project revision/))!)
    // the file's own revision and digest, and the document's fields only
    expect(header(first)).toMatchObject({ revisionId: header(REVISION).revisionId, contentDigest: header(REVISION).contentDigest })
    const written = JSON.parse(first) as { nodes: object[]; edges: object[] }
    for (const n of written.nodes) expect(Object.keys(n)).toEqual(['id', 'type', 'position', 'data'])
    for (const e of written.edges) expect(Object.keys(e)).toEqual(['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'type', 'data'])

    const sameFileWith = async (state: { nodeFlags: string[]; edgeFlags: string[] }) => {
      await expect.poll(async () => { const s = (await canvas(page)).selected; return { nodeFlags: s.nodeFlags, edgeFlags: s.edgeFlags } }, { message: 'the selection this export is made with' }).toEqual(state)
      expect(await textOf((await exportVia(page, /Project revision/))!)).toBe(first)
      const c = await canvas(page)
      expect({ revisionId: c.revisionId, dirty: c.dirty }).toEqual({ revisionId: header(REVISION).revisionId, dirty: false })
    }
    await node(page, 'sample-source').click()
    await sameFileWith({ nodeFlags: ['sample-source'], edgeFlags: [] })
    await node(page, 'sample-pool').click()
    await sameFileWith({ nodeFlags: ['sample-pool'], edgeFlags: [] })
    await node(page, 'sample-drain').click({ modifiers: ['Control'] })
    await sameFileWith({ nodeFlags: ['sample-pool', 'sample-drain'], edgeFlags: [] })
    await page.locator('.react-flow__pane').click({ position: { x: 12, y: 12 } })
    await sameFileWith({ nodeFlags: [], edgeFlags: [] })
    await page.locator('.react-flow__edge[data-id="sample-e1"]').locator('.react-flow__edge-interaction, .react-flow__edge-path').first().click({ force: true })
    await sameFileWith({ nodeFlags: [], edgeFlags: ['sample-e1'] })

    // a reload: the stored record brings the same revision back
    await expect.poll(async () => (await snap(page)).headerRevisionId).toBe(header(REVISION).revisionId)
    await page.reload()
    await page.waitForFunction(() => Boolean((window as unknown as { __loop?: unknown }).__loop))
    await expectOpenedWithNothingSelected(page)
    await sameFileWith({ nodeFlags: [], edgeFlags: [] })
  })
})
