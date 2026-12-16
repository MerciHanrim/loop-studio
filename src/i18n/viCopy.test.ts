import { describe, expect, it } from 'vitest'
import coffeeRoasteryDoc from '../../examples/coffee-roastery.json'
import coffeeRoastingBatchDoc from '../../examples/coffee-roasting-batch.json'
import deadlockDoc from '../../examples/deadlock.json'
import desalinationDoc from '../../examples/desalination.json'
import equilibriumDoc from '../../examples/equilibrium.json'
import gachaBannerZonesDoc from '../../examples/gacha-banner-zones.json'
import gachaGeneralDoc from '../../examples/gacha-general.json'
import gachaPickupDoc from '../../examples/gacha-pickup.json'
import gachaStandardDoc from '../../examples/gacha-standard.json'
import mmoProgressionDoc from '../../examples/mmo-progression.json'
import { pluralArms, pluralBlocks } from './icuPlural'
import { foldForSearch } from './languageOptions'
import en from './locales/en'
import vi from './locales/vi'
import { vi as tplVi, viFrames } from './templateLabels/vi'

// docs/localization.md §L2.21 — the `vi` copy contracts.
//
// WHY THIS FILE LOOKS DIFFERENT FROM `thCopy.test.ts`
//
// Thai is its own script, so a Thai catalog with an English sentence left in it
// announces itself: the characters are from the wrong script. Vietnamese is
// LATIN. `Monte Carlo` and `Pan mode off — drag empty canvas to pan` are the
// same alphabet as `Bể chứa`, so no character class, no script run and no
// "which alphabet is this" test can tell a finished translation from one that
// was never started.
//
// So the primary contract here is an EXACT KEY-AND-VALUE SET: every runtime
// string whose value equals its English original is declared below, with the
// value written out. Nothing may be identical to English without appearing in
// that list, and the list carries the string itself, so silently swapping one
// English leftover for another fails too.
//
// Behind it sit two derived contracts that catch PARTIAL non-translation — an
// English head word in front of a translated clause, which is what actually
// happened while this locale was being written:
//
//   * the exact set of strings carrying an ASCII-only word that is also in
//     their English original, and
//   * the exact vocabulary those words may come from.
//
// Both were MEASURED, then declared. The tokenizer splits on Unicode letters,
// never on the ASCII class: `sửa` is one word, not `s` + `a`, and a scan that
// gets that wrong reports forty-two phantom leaks.
//
// WHAT IS DELIBERATELY NOT LOCKED
//
//   * the spelling of `Bộ chia` for Gate, or `Giá trị tính toán` for
//     Register. The SURFACES must agree and that is pinned; the words are
//     provisional until a native review, so a later rename moves every surface
//     together and this file keeps passing without being edited to bless a new
//     string.
//   * `Pickup` staying English. It is what Vietnamese gacha players write
//     today, but that was read off other locales and the genre press, not off a
//     native reviewer. It is declared per key below, not waived script-wide.
//   * whether `hạt giống` is the right word for a random seed. It is what ru,
//     th, fr and de all do in their own languages — none of the thirteen keep
//     `seed` — and what is pinned is that ALL SIX places naming it agree.

const EN = en as Record<string, string>
const VI = vi as Record<string, string>
const KEYS = Object.keys(EN)

/** The canonical English template labels, read from the graphs themselves so
 *  this file cannot drift from what `check:template-labels` compares against. */
type GraphDocLike = {
  nodes?: { id: string; data?: { label?: string } }[]
  frames?: { id: string; label?: string }[]
}
const EN_TPL: Record<string, Record<string, string>> = {}
for (const [id, doc] of [
  ['equilibrium', equilibriumDoc],
  ['deadlock', deadlockDoc],
  ['mmo-progression', mmoProgressionDoc],
  ['coffee-roastery', coffeeRoasteryDoc],
  ['gacha-banner-zones', gachaBannerZonesDoc],
  // 2026-10 — the three gacha Templates added with the workbench redesign
  ['gacha-general', gachaGeneralDoc],
  ['gacha-standard', gachaStandardDoc],
  ['gacha-pickup', gachaPickupDoc],
  // #471 (2026-11-04) — the desalination Template
  ['desalination', desalinationDoc],
  // the coffee roasting batch
  ['coffee-roasting-batch', coffeeRoastingBatchDoc],
] as [string, GraphDocLike][]) {
  const m: Record<string, string> = {}
  for (const n of doc.nodes ?? []) if (n.data?.label) m[n.id] = n.data.label
  for (const f of doc.frames ?? []) if (f.label) m[f.id] = f.label
  EN_TPL[id] = m
}

/** Every runtime string `vi` ships, as `[surface, id, value]`. The three
 *  surfaces are checked TOGETHER on purpose: the `pt-BR` lesson was that a
 *  guard reading only the catalog misses what the overlays carry, and the one
 *  English label that survived this locale's first pass — `General / Free` —
 *  was on the FRAME surface, not in the catalog at all. (A fourth, the module
 *  label overlay, left with the bundled modules in v0.29.0.) */
const RUNTIME: [string, string, string][] = [
  ...KEYS.map((k) => ['catalog', k, VI[k]] as [string, string, string]),
  ...Object.entries(tplVi).flatMap(([t, map]) =>
    Object.entries(map).map(([id, v]) => ['template/' + t, id, v] as [string, string, string]),
  ),
  ...Object.entries(viFrames).flatMap(([t, map]) =>
    Object.entries(map).map(([id, v]) => ['frame/' + t, id, v] as [string, string, string]),
  ),
]

/** The English counterpart of a runtime string, for the derived checks.
 *
 *  The vacuity lesson is kept: the removed module overlay had no English side,
 *  and the first version of this file fell back to `''` for it, which made
 *  every English-comparison check on those 19 labels silently VACUOUS. The
 *  canonical labels are read from the graphs, as the template ones are. */
const englishFor = (surface: string, id: string): string => {
  if (surface === 'catalog') return EN[id] ?? ''
  const tpl = surface.replace(/^(template|frame)\//, '')
  return EN_TPL[tpl]?.[id] ?? ''
}

// ------------------------------------------------------------------ shape
describe('vi copy — the first locale English hides inside', () => {
  it('has exactly the base key set', () => {
    expect(Object.keys(VI).sort()).toEqual(KEYS.slice().sort())
    expect(KEYS).toHaveLength(1671) /* games menu (2026-12-16): −6 (the General and Standard gacha notes);#937: +1 (`workbench.edit.selectAll`);#898 step 2: +3 (`panelError.line`, `.notice`, `.notice.temporary`);#950: +1 (`import.error.badNodeLabel`);#904: +1 (`rel.gate.runRefused`);#901: +3 (`playbar.diag.runStoppedZeroRate`, `.runStoppedNoReason`, `.runShortNoReason`);#898: +12 (`crash.*` ×10, `recovery.didNotOpen.title` / `.body`);#857: +1 (`review.hunk.kindSplit`);#876: +1 (`import.error.badEdge`);#872: +1 (`review.class.alreadyHeld`);#871: +2 (`review.hunk.needsNode`, `.missingNode`);#869: +4 (`playbar.diag.rangeExceeded`, `.rangeExceededLine`, `.stepFailed`, `timeline.outOfRange`);#863: +1 (`dist.settingsDiffer`);#895: +4 (a negative Parameter as a flow: `playbar.refused.flow.negativeParam`; the Gate panel when a line out of it refuses the run: `rel.gate.refused`, `.refusedRow`, `.edgeRefused`);#856: +3 (a flow the run cannot read);#855: +9 (the proposal's imported tables, the import wizard's two sentences);#854: +1 (`inspector.hiddenByFilter`);#890 review: +6 (over both limits);#853: +16 (the row limit: five refresh keys, eleven over-limit read keys);#843: +4 (`import.refresh.review.namesChanged`, `.namesKept`, `.namesList`, `.nameChange`);#849: +1 (`import.error.badEdgeFlow`);#831: +2 (`import.refresh.columnEvents.storedColumn`, `.incomingOption`);#830: +1 (`import.fileNotUtf8`);#834: +4 (`autosave.replaceNote`, `toolbar.newGraph.confirmUnsaved`, `import.replace.confirmUnsaved`, `templates.replace.confirmUnsaved`);#835: +2 (`pwa.textUnsaved`, `pwa.unsaved.body`);#823 review, third list: +6 (`recovery.overLimit.references`, `overLimit.reference.line`, `overLimit.references.note`, `import.refresh.missingRefs`, `.missingRef.line`, `import.issue.missing-foreign-key-table`);#823 review: +1 (`recovery.overLimit.changed`);#823 read side: +14 (`recovery.overLimit.*`, `overLimit.prompt.*`, `import.refresh.orphans`, `.orphansNote`);#823: +1 (`import.issue.document-table-limit-exceeded`);#818 part C, review: +2 (`storage.unfinished.title`, `.body`);#818 part C: +7 (`storage.delete.waiting`, `.waitingLong`, `.keepWaiting`, `.noLocks`, `.workUnmarked`, `storage.wait.title`, `storage.wait.body`);#818: +11 (`autosave.failed.changed`, `autosave.failed.removed`, nine `autosave.changed.*`);#782: +1 (`panels.kinds.unitsUnread`);#795 refresh step: +3 (`autosave.failed.refreshQuota`, `import.refresh.storageShort`, `import.refresh.refreshAnyway`);#795 step 2: +2 (`autosave.failed.importQuota`, `import.review.storageShort`);#795: +1 (`autosave.earlierUnsaved`);#645: −6 (`inspector.legacy.*` ×3, `enum.stateMode.*` ×3, the retired node mode's Convert), +1 (`import.error.badStateMode`);#644: −1 (`templates.button`, the Templates button nothing mounted);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −6 (the phone rail's desktop-only buttons: `canvas.filter.open`, `canvas.panMode.on` / `.off` / `.rowLabel`, `canvas.regionSelect.on`, `canvas.frame.drawing`);#619 follow-up: +12 (`content.problem.*` ×10, `revision.export.refused`, `import.commitError.openDiagram`); #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 (`templates.coffeeRoastingBatch.name` / `blurb`, `help.examples.coffeeRoastingBatch.p1`–`p4`); #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 (help.examples.desalination.p4 to p6); #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination Template: +5 (templates.desalination.name / blurb, help.examples.desalination.p1–p3); #471 U1 stage 2: +25 (kinds.finding.outOfRange,inspector.field.authoredUnit, inspector.unit.* ×7, panels.kinds.units / unitsFor / unitsHint, panels.time.* ×11, modules.promote.title.v4 / body.v4); #471 (b): +24 (panels.kinds.* ×12, panels.empty.kinds, kinds.finding.* ×8, modules.promote.title.v3 / body.v3, playbar.refused.kinds); #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1 (inspector.icon.name.cash); follow-up 1: +2 (inspector.icon.name.rain-cloud / recycling); #478: +18 (inspector.icon.title / none / group.* ×2 / name.* ×14); #477: +13 (node.gate.state.* ×5, node.gate.why.* ×7, node.gate.moved); #471 Deploy 2: +5 (playbar.refused, playbar.refused.show, inspector.refused.splitRejoin, playbar.diag.multiSupplyLoss / multiSupplyHeld); #423 B: +2 (storage.delete.allFailed, import.fileReadFailed); #420 item 3: +23 (review round 2 added recovery.changedTitle / nowReadable / nowGone; review round 1 added recovery.changed); +19 (recovery.*, autosave.failed.held, storage.switch.unreadable / readFailed); #420 follow-up: +4 (review.gate.invalidTarget / invalidContent, review.openDoc.replace.title / body); #420 PR B: +2 (revision.export.unknownKind / invalidContent); #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.button / menuLabel, the removed SettingsMenu); #392: +1 (import.error.badNode); 2026-10 restore: +16 (the `language.*` names of the restored locales); 0.29.0 workbench redesign: +158 −148 (docs/localization.md §L2.0a); 0.28.4: +3 (the three release-note lines); 0.28.3: +4 (the four release-note lines); 0.28.2: +3 (the three release-note lines); 0.28.1: +4 (the four release-note lines); 0.28.0: +3 (the three release-note lines); §ER19 Reverse: +13 (inspector.ends.reverse.*); §ER18 grips: +2 (inspector.ends.noGrip.source / target); 0.27.0: +3 (the three release-note lines); the connection Ends group (docs/edge-routing.md §ER18): +24 (inspector.ends.*, canvas.endGrip.source / target); 0.26.2: +4 (the four release-note lines); 0.26.0: +5 (the five release-note lines); the node structure: +1 (inspector.field.currentAmount, the Pool's read-only current amount); issue #344: +2 (the 0.25.0 release note is five lines, was three); issue #344 Step 3: +9 (the connection shape and bend-point strings and the keyboard bend notice); issue #344 Step 1: +3 (three 0.25.0 release-note lines); issue #344 Step 1: +1 (canvas.tidy, the Tidy to grid rail button); issue #330 PR 3: +3 (three 0.24.0 release-note lines); issue #330 PR 3: +9 (the phone Playback speed sheet); issue #330 PR 2: +3 (three 0.23.0 release-note lines); issue #330 PR 1: +5 (five 0.22.0 release-note lines); issue #301 decision 1: +4 (share.unavailable and the three 0.17.1 release-note lines); the session chip: +3 (the three 0.17.2 release-note lines); the licence screen: +12 (nine strings of the view and the three 0.18.0 release-note lines); the menu keyboard: +3 (the three 0.18.1 release-note lines); the tour announcement: +4 (tour.nav.announce and the three 0.18.2 release-note lines); the flow colour: +20 (the sixteen strings of the Colour section and the four 0.19.0 release-note lines); the flow colour views: +4 (the four 0.20.0 release-note lines); compact nodes: +3 (the three 0.21.0 release-note lines); Focus dimming: +3 (the three 0.21.1 release-note lines); value rows: +3 (the three 0.21.2 release-note lines); the edit lock: +4 (canvas.lock.name, its fixed accessible name, and the three 0.21.3 release-note lines); the locked rail and the phone search: +4 (the four 0.21.4 release-note lines)
  })

  it('covers all three runtime surfaces', () => {
    expect(RUNTIME.filter(([s]) => s === 'catalog')).toHaveLength(1671) /* games menu (2026-12-16): −6 (the General and Standard gacha notes);#937: +1 (`workbench.edit.selectAll`);#898 step 2: +3 (`panelError.*`);#950: +1 (`import.error.badNodeLabel`);#904: +1 (`rel.gate.runRefused`);#901: +3 (`playbar.diag.runStoppedZeroRate`, `.runStoppedNoReason`, `.runShortNoReason`);#898: +12 (`crash.*` ×10, `recovery.didNotOpen.title` / `.body`);#857: +1 (`review.hunk.kindSplit`);#876: +1 (`import.error.badEdge`);#872: +1 (`review.class.alreadyHeld`);#871: +2 (`review.hunk.needsNode`, `.missingNode`);#869: +4 (`playbar.diag.rangeExceeded`, `.rangeExceededLine`, `.stepFailed`, `timeline.outOfRange`);#863: +1 (`dist.settingsDiffer`);#895: +4 (a negative Parameter as a flow: `playbar.refused.flow.negativeParam`; the Gate panel when a line out of it refuses the run: `rel.gate.refused`, `.refusedRow`, `.edgeRefused`);#856: +3 (a flow the run cannot read);#855: +9 (the proposal's imported tables, the import wizard's two sentences);#854: +1 (`inspector.hiddenByFilter`);#890 review: +6 (over both limits);#853: +16;#843: +4;#849: +1 (`import.error.badEdgeFlow`);#831: +2 (`import.refresh.columnEvents.storedColumn`, `.incomingOption`);#830: +1 (`import.fileNotUtf8`);#834: +4 (`autosave.replaceNote`, `toolbar.newGraph.confirmUnsaved`, `import.replace.confirmUnsaved`, `templates.replace.confirmUnsaved`);#835: +2 (`pwa.textUnsaved`, `pwa.unsaved.body`);#823 review, third list: +6 (`recovery.overLimit.references`, `overLimit.reference.line`, `overLimit.references.note`, `import.refresh.missingRefs`, `.missingRef.line`, `import.issue.missing-foreign-key-table`);#823 review: +1 (`recovery.overLimit.changed`);#823 read side: +14 (`recovery.overLimit.*`, `overLimit.prompt.*`, `import.refresh.orphans`, `.orphansNote`);#823: +1 (`import.issue.document-table-limit-exceeded`);#818 part C, review: +2 (`storage.unfinished.title`, `.body`);#818 part C: +7 (`storage.delete.waiting`, `.waitingLong`, `.keepWaiting`, `.noLocks`, `.workUnmarked`, `storage.wait.title`, `storage.wait.body`);#818: +11;#782: +1;#795 refresh step: +3;#795 step 2: +2;#795: +1;#645: −6 +1;#644: −1 (`templates.button`);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −6 (the phone rail's desktop-only buttons: `canvas.filter.open`, `canvas.panMode.on` / `.off` / `.rowLabel`, `canvas.regionSelect.on`, `canvas.frame.drawing`);#619 follow-up: +12 (`content.problem.*` ×10, `revision.export.refused`, `import.commitError.openDiagram`); #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 (`templates.coffeeRoastingBatch.name` / `blurb`, `help.examples.coffeeRoastingBatch.p1`–`p4`); #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 (help.examples.desalination.p4 to p6); #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination: +5; #471 U1 stage 2: +25; #471 (b): +24;#478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1 (inspector.icon.name.cash); follow-up 1: +2 (inspector.icon.name.rain-cloud / recycling); #478: +18; #477: +13; #471 Deploy 2: +5; #423 B: +2; #420 item 3: +23; #420 follow-up: +4; #420 PR B: +2; #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.*); #392: +1 (import.error.badNode)
    // 2026-10 — the three new gacha Templates add 69 labels and 3 frames; the
    // 19 module labels left with the modules (v0.29.0)
    expect(RUNTIME.filter(([s]) => s.startsWith('template/'))).toHaveLength(319) // the coffee roasting batch: +11; #471 process example: +28; #471 desalination: +9; #533 deliveries: +6
    expect(RUNTIME.filter(([s]) => s.startsWith('frame/'))).toHaveLength(19) // the coffee roasting batch: +4
  })

  it('has no empty value anywhere', () => {
    expect(RUNTIME.filter(([, , v]) => !v || !v.trim()).map(([s, k]) => s + ':' + k)).toEqual([])
  })
})

// --------------------------------------------------------- identical to en
/** EVERY runtime string equal to its English original, with its value.
 *
 *  This is the primary contract, and the reason is in the header: with a Latin
 *  script nothing else can see an untranslated string. The first pass of this
 *  locale had NINETEEN more entries here — the `enum.*` dropdown values, both
 *  `seed` labels and the Tab delimiter — and every one of the other thirteen
 *  locales translates all nineteen. A count would have hidden that behind a
 *  number; the pairs do not.
 *
 *  Each entry is one of four things, and nothing else qualifies:
 *    · a product name (`Monte Carlo`) or a file's name (`Graph JSON`)
 *    · a placeholder or format example the user types back verbatim
 *    · a rarity letter or mechanism name the genre writes in English
 *    · a banner's proper name (`Premium Standard`), as in ru, tr and th */
const IDENTICAL_TO_EN: [string, string][] = [
  ['catalog:export.graphJson.name', 'Graph JSON'],
  ['catalog:export.workspaceJson.name', 'Workspace JSON'],
  ['catalog:help.contextual.hint.mc.name', 'Monte Carlo'],
  ['catalog:import.qs.mapping', 'item_id: {key} · item_name: {label} · price: {number} · drop_rate: {number}'],
  ['catalog:inspector.edge.flowParam.resolved', '= {value}'],
  ['catalog:inspector.edge.flowPlaceholder', '1, all, 2D6, 1-3, 25%'],
  ['catalog:inspector.ends.summary', '{from} → {to}'], // §ER18: the Ends group's summary
  ['catalog:import.refresh.review.nameChange', '{table} · {key}: {before} → {after}'], // #843: the refresh review's name list
  ['catalog:inspector.expr.activatorPlaceholder', '>= 5'],
  ['catalog:inspector.expr.labelPlaceholder', '+1   ·   -2   ·   =S'],
  ['catalog:mc.title', 'Monte Carlo'],
  ['catalog:playbar.mc', 'Monte Carlo'],
  ['catalog:playbar.mc.progress', 'Monte Carlo {pct}%'],
  ['catalog:playbar.mc.withNote', 'Monte Carlo · {note}'],
  ['catalog:playbar.phase.full', '{name} ({range})'],
  ['catalog:regExpr.row.generic', '— {code}'],
  // 2026-10 — the Gate panel's three number formats and the Run menu's
  // `Monte Carlo…`
  ['catalog:rel.gate.weight', '{w, number}'],
  ['catalog:rel.gate.chance', '{chance, number, ::percent .#}'],
  ['catalog:rel.gate.chanceBelow', '< {min, number, ::percent .#}'],
  ['catalog:workbench.run.mc', 'Monte Carlo…'],
  ['catalog:timeline.csv', 'CSV'],
  ['catalog:tour.nav.position', '{n} / {total}'],
  // issue #308 - the step announcement, worded with the same full stops
  ['catalog:tour.nav.announce', '{n} / {total}. {title}. {body}'],
  ['frame/gacha-banner-zones:zone_pickup', 'Premium Pickup'],
  ['frame/gacha-banner-zones:zone_standard', 'Premium Standard'],
  ['template/gacha-banner-zones:pity_pickup', 'Pity'],
  ['template/gacha-banner-zones:pity_standard', 'Pity'],
  // 2026-10 — the same kept term in two of the three new gacha Templates
  ['template/gacha-pickup:pity', 'Pity'],
  ['template/gacha-standard:pity', 'Pity'],
  ['template/gacha-banner-zones:r_hit_free', 'R'],
  ['template/gacha-banner-zones:r_hit_pickup', 'R'],
  ['template/gacha-banner-zones:r_hit_standard', 'R'],
  ['template/gacha-banner-zones:sr_hit_free', 'SR'],
  ['template/gacha-banner-zones:sr_hit_pickup', 'SR'],
  ['template/gacha-banner-zones:sr_hit_standard', 'SR'],
  ['template/gacha-banner-zones:ssr_hit_free', 'SSR'],
  ['template/gacha-banner-zones:ssr_hit_standard', 'SSR'],
  ['template/mmo-progression:xp', 'XP'],
]

describe('a string identical to English is declared, with its value', () => {
  it('the set of identical strings is exactly the declared one', () => {
    const actual = RUNTIME.filter(([s, id, v]) => v === englishFor(s, id)).map(
      ([s, id, v]) => [s + ':' + id, v] as [string, string],
    )
    expect(actual.slice().sort((a, b) => a[0].localeCompare(b[0]))).toEqual(
      IDENTICAL_TO_EN.slice().sort((a, b) => a[0].localeCompare(b[0])),
    )
    expect(IDENTICAL_TO_EN).toHaveLength(38) // #843: +1 (import.refresh.review.nameChange); run phases: +1 (playbar.phase.full); 2026-10: +6 (four catalog keys, two gacha Template labels); §ER18: +1 (inspector.ends.summary); issue #308: +1 (tour.nav.announce)
  })

  it('every declared pair still reads back the value it declares', () => {
    // Belt and braces: the check above compares two lists built the same way,
    // so a bug in `englishFor` could make both sides wrong together. This
    // reads the live value by id instead.
    const live = new Map(RUNTIME.map(([s, id, v]) => [s + ':' + id, v]))
    for (const [k, v] of IDENTICAL_TO_EN) expect(live.get(k), k).toBe(v)
  })

  it('the dropdown values a user reads are NOT among them', () => {
    // The nineteen that were. Named explicitly so the specific regression this
    // file was written for cannot come back quietly as "one more declaration".
    const REGRESSED = [
      'playbar.seed', 'dist.seed', 'import.delimiterTab',
      'enum.activation.passive', 'enum.activation.automatic',
      'enum.activation.onStart', 'enum.activation.interactive',
      'enum.flowMode.pullAny', 'enum.flowMode.pullAll',
      'enum.flowMode.pushAny', 'enum.flowMode.pushAll',
      'enum.distribution.deterministic', 'enum.distribution.probabilistic',
      'enum.format.int', 'enum.format.float', 'enum.format.percent',
    ]
    // #645: −3 (`enum.stateMode.*`, removed with the retired node mode's Convert)
    expect(REGRESSED).toHaveLength(16)
    expect(REGRESSED.filter((k) => VI[k] === EN[k])).toEqual([])
  })
})

// ------------------------------------------------------------ ASCII words
/** ICU syntax, then the plain slots. What remains is prose plus whatever ASCII
 *  the translation deliberately kept. The arm BODIES survive — the `tr` hole
 *  was stripping whole `{…}` groups and losing the sentences inside. */
const stripIcu = (s: string) =>
  s
    // a number-format argument (`{w, number}`, `{chance, number, ::percent .#}`,
    // new with the 2026-10 Gate panel) is syntax as a whole
    .replace(/\{\s*[A-Za-z0-9_]+\s*,\s*number\b[^{}]*\}/g, ' ')
    .replace(/\{\s*[A-Za-z0-9_]+\s*,\s*(?:plural|select|selectordinal)\s*,/g, ' ')
    .replace(/\b(?:zero|one|two|few|many|other|=\d+)\s*\{/g, ' ')
    .replace(/\boffset\s*:\s*-?\d+/g, ' ')
    .replace(/\{\s*[A-Za-z0-9_]+\s*\}/g, ' ')
    .replace(/[{}]/g, ' ')

/** Words, split on the UNICODE letter class, then narrowed to the ones that are
 *  pure ASCII.
 *
 *  Splitting on `[A-Za-z]+` instead — which is what every previous locale's
 *  guard does, because in those scripts it is equivalent — is WRONG here and
 *  quietly so: it cuts `sửa` into `s` and `a`, `phóng to` keeps its real `to`,
 *  and the result is a list of phantom English words long enough to bury the
 *  four real ones. A Vietnamese word that carries any diacritic simply never
 *  reaches this list; the ones that survive are exactly the ambiguous set. */
const asciiWords = (s: string) =>
  [...stripIcu(s).matchAll(/[\p{L}\p{M}][\p{L}\p{M}\p{N}_]*/gu)]
    .map((m) => m[0])
    .filter((w) => /^[A-Za-z][A-Za-z0-9_]*$/.test(w))
    .map((w) => w.toLowerCase())

/** Proper nouns: brands, products and one country. */
const ASCII_PROPER = [
  'loop', 'studio', 'machinations', 'io', 'github', 'google', 'sheets',
  'excel', 'numbers', 'monte', 'carlo', 'mc', 'mmo', 'brazil',
  'chrome', // the storage gate (issue #297)
  'mac', // the frame-move hint (issue #344)
  'erp', // 2026-10: a kind of product, named in the Coffee roastery's example note
]
// (2026-10: `windows`, `iphone`, `home`, `end`, `menu` and `px` fired only in
// the What's new notes, and `resource` / `state` only in the edge-type
// strings — all removed in v0.29.0)
/** File formats and the export commands named after them. */
const ASCII_FILE_FORMAT = ['json', 'csv', 'tsv', 'xlsx', 'graph', 'workspace', 'montecarloresult', 'html', 'utf'] // utf — #830: `UTF-8`
/** Keyboard keys, as printed on the key. A translated key name would tell the
 *  reader to press something that is not on their keyboard. */
const ASCII_KEYBOARD = [
  'enter', 'space', 'shift', 'backspace', 'delete', 'escape', 'esc', 'alt',
  'ctrl', 'cmd', 'z', 'v',
]
/** Wire tokens: stored enum values, model-version tags, expression syntax,
 *  share-URL fragments and the axis letters in the a11y messages. Every one is
 *  something the user types or the document stores verbatim. */
const ASCII_WIRE = [
  'id', 'n', 's', 'x', 'y', 'v1', 'v2', 'g1', 'd6', 'all', 'p10', 'p50', 'p90',
  'v3', // #471 (b): the kinds-model consent dialog
  'kwh', // #471 desalination example: the energy unit
  'a', 'b', 'c', // #471 process example: grid feeds and electrical panels A, B and C
  'schunke', 'et', 'al', // #471 process example: the citation in the last note
  'v4', 'mw', 'h', // #471 U1 stage 2: the units-model consent dialog; the rate-unit example `MW = 1000/h` a user types into the unit list
  'timing', 'when',
  'https', // issue #300: the protocol the password dialogs name
]
/** The spreadsheet column names in the quick-start mapping example. */
const ASCII_COLUMN = ['item_id', 'item_name', 'price', 'drop_rate']
/** Loanwords Vietnamese writes as they are: a browser `tab`, the `web`, and the
 *  two words the gacha genre uses untranslated in Vietnamese as well. */
const ASCII_LOANWORD = ['tab', 'web', 'banner', 'gacha']
/** Placeholder examples, the canonical `resourceType` tokens a user may type,
 *  the rarity letters, and the one unit. `gold` is here only because
 *  `inspector.resourceType.placeholder` lists the tokens verbatim — the mmo
 *  template's resource itself reads `Vàng`.
 *
 *  `free` and `general` were here until the full EN↔VI read-back: the gacha
 *  FRAME said `Thường / Miễn phí` while five node labels INSIDE it still said
 *  `General / Free`, so the same banner had two names. The nodes now follow the
 *  frame and neither word is kept anywhere. */
const ASCII_EXAMPLE = [
  'alex', 'gold', 'energy', 'xp', 'player', 'item',
  'premium', 'standard', 'r', 'sr', 'ssr', 'kg',
]
/** Vietnamese words that happen to be pure ASCII AND to spell an English word
 *  present in the same English original: `so sánh` (compare) against "so", and
 *  `phóng to` (zoom in) against "to". Neither is a leak; both are here so the
 *  set below can stay exact. */
const ASCII_VIETNAMESE = ['so', 'to']

const ASCII_GROUPS: [string, string[]][] = [
  ['proper noun', ASCII_PROPER],
  ['file format', ASCII_FILE_FORMAT],
  ['keyboard key', ASCII_KEYBOARD],
  ['wire token', ASCII_WIRE],
  ['column name', ASCII_COLUMN],
  ['loanword', ASCII_LOANWORD],
  ['example', ASCII_EXAMPLE],
  ['Vietnamese', ASCII_VIETNAMESE],
]
const ASCII_GLOBAL = new Set(ASCII_GROUPS.flatMap(([, g]) => g))

/** The three gacha mechanism names are allowed PER KEY, not catalog-wide.
 *  `Pity` and `Pickup` are the terms the genre uses in Vietnamese too, but they
 *  are the vocabulary of the gacha templates — letting them float free would
 *  make `Pickup` legal in, say, a toolbar tooltip. Since 2026-10 there are four
 *  gacha Templates (three added with the redesign) and Help ▸ Example notes
 *  for each, so those keys join. */
const ASCII_KEY_SCOPED: Record<string, string[]> = {
  pity: [
    'catalog:templates.gachaBannerZones.blurb',
    'template/gacha-banner-zones:pity_pickup',
    'template/gacha-banner-zones:pity_standard',
    'template/gacha-banner-zones:zone2_standard_hard_pity',
    'template/gacha-banner-zones:zone3_pickup_hard_pity',
    // 2026-10
    'catalog:help.examples.gachaBannerZones.p1',
    'catalog:help.examples.gachaBannerZones.p2',
    // 2026-12-16: the General and Standard gacha notes left; the Pickup note explains the ceiling
    'catalog:help.examples.gachaPickup.p1',
    'catalog:templates.gachaGeneral.blurb',
    'catalog:templates.gachaPickup.blurb',
    'catalog:templates.gachaStandard.blurb',
    'frame/gacha-pickup:pity_block',
    'frame/gacha-standard:pity_block',
    'template/gacha-pickup:hard_pity',
    'template/gacha-pickup:pity',
    'template/gacha-standard:hard_pity',
    'template/gacha-standard:pity',
  ],
  hard: [
    'template/gacha-banner-zones:zone2_standard_hard_pity',
    'template/gacha-banner-zones:zone3_pickup_hard_pity',
    // 2026-10
    'catalog:help.examples.gachaBannerZones.p1',
    'catalog:help.examples.gachaPickup.p1', // 2026-12-16, in place of the Standard gacha's note
    'catalog:templates.gachaStandard.blurb',
    'template/gacha-pickup:hard_pity',
    'template/gacha-standard:hard_pity',
  ],
  pickup: [
    // 2026-10
    'catalog:help.examples.gachaBannerZones.p1',
    'catalog:help.examples.gachaBannerZones.p2',
    'catalog:help.examples.gachaBannerZones.p3',
    'catalog:help.examples.gachaPickup.p1',
    'catalog:help.examples.gachaPickup.p2',
    'catalog:help.examples.gachaPickup.p3',
    'catalog:templates.gachaPickup.blurb',
    'catalog:templates.group.gamesBlurb', // 2026-12-16: the Games row names the Pickup gacha
    'catalog:templates.gachaPickup.name',
    'frame/gacha-pickup:pickup_block',
    'template/gacha-pickup:off_count',
    'template/gacha-pickup:off_ssr',
    'template/gacha-pickup:owed_route',
    'template/gacha-pickup:pickup_count',
    'template/gacha-pickup:pickup_owed',
    'template/gacha-pickup:pickup_rate',
    'template/gacha-pickup:pickup_split',
    'template/gacha-pickup:pickup_ssr',
    'template/gacha-pickup:w_off',
    'template/gacha-pickup:w_pickup',
    // before 2026-10
    'catalog:templates.gachaBannerZones.blurb',
    'frame/gacha-banner-zones:zone_pickup',
    'template/gacha-banner-zones:cmp3_hit_rate_pickup',
    'template/gacha-banner-zones:cmp4_pickup_rate_pickup',
    'template/gacha-banner-zones:missed_pickup_pickup',
    'template/gacha-banner-zones:pickup_count_pickup',
    'template/gacha-banner-zones:pickup_hit_pickup',
    'template/gacha-banner-zones:ssr_count_pickup',
    'template/gacha-banner-zones:zone3_pickup_hard_pity',
    'template/gacha-banner-zones:zone3_pickup_w_pickup',
    'template/gacha-banner-zones:zone3_pickup_w_r',
    'template/gacha-banner-zones:zone3_pickup_w_sr',
    'template/gacha-banner-zones:zone3_pickup_w_ssr',
    'template/gacha-banner-zones:zone3_pickup_w_standard',
  ],
}

/** Every runtime string that shares an ASCII word with its English original.
 *  A string NOT on this list must have translated every word it kept, so an
 *  English head word in front of a Vietnamese clause — `activator — bật / tắt
 *  đích`, which is exactly what this locale shipped in its first pass —
 *  announces itself here before any vocabulary question is asked. */
const ASCII_KEYS = [
  'catalog:timetable.import.file', // `CSV`
  'catalog:about.description',
  'catalog:about.notAffiliated',
  'catalog:about.repo',
  'catalog:about.repoAria',
  'catalog:author.namePlaceholder',
  'catalog:autosave.exportButton',
  'catalog:autosave.replaceNote', // #834: `Graph JSON`
  'catalog:canvas.frame.a11y.desc',
  'catalog:canvas.frame.a11y.descSelected',
  'catalog:canvas.frame.a11y.moved',
  'catalog:canvas.frame.a11y.resize',
  'catalog:canvas.regionSelect.off',
  'catalog:dist.export.json.blurb',
  'catalog:dist.export.runsCsv',
  'catalog:dist.export.seriesCsv',
  'catalog:dist.export.seriesCsv.blurb',
  'catalog:dist.export.summaryCsv',
  'catalog:export.graphJson.name',
  'catalog:export.projectRevision.blurb',
  'catalog:export.projectRevision.disclosure.body',
  'catalog:export.workspace.reject',
  'catalog:export.workspaceJson.name',
  'catalog:help.contextual.hint.mc.desc',
  'catalog:help.contextual.hint.mc.name',
  'catalog:help.contextual.intro',
  'catalog:hint.frameMove.body',
  'catalog:hint.mc.body',
  'catalog:import.commitError.parameter-id-collision',
  'catalog:import.commitError.source-table-id-collision',
  'catalog:import.delimiterTab',
  'catalog:import.error.invalidJson',
  'catalog:import.error.notLoopStudio',
  'catalog:import.ignoreLastRows',
  'catalog:import.issue.duplicate-source-table-id',
  'catalog:import.issue.missing-key-column',
  'catalog:import.issue.missing-source-column-id',
  'catalog:import.issue.ragged-row',
  // (2026-10: every `whatsNew.*` line and `inspector.edge.type.resource` /
  // `.state` were removed in v0.29.0)
  'catalog:inspector.ends.reverse.reason.stateMode', // §ER19: Loop Studio, where a mode has no effect
  'catalog:inspector.edge.route.addBendHint',
  'catalog:inspector.edge.route.editHint',
  'catalog:inspector.hiddenByFilter', // #854: the Delete key
  'catalog:import.fileNotUtf8', // #830: `UTF-8`, `Excel`, `CSV UTF-8`
  'catalog:import.parseError',
  'catalog:import.parseErrorsBlockValidation',
  'catalog:import.pasteAria',
  'catalog:import.pasteDataRequired',
  'catalog:import.pastePlaceholder',
  'catalog:import.qs.body',
  'catalog:import.qs.download',
  'catalog:import.qs.fullGuideAria',
  'catalog:import.qs.mapping',
  'catalog:import.qs.notImported.formulas',
  'catalog:import.qs.notImported.list',
  'catalog:import.qs.sources.excel',
  'catalog:import.qs.sources.privacy',
  'catalog:import.qs.sources.sheets',
  'catalog:import.qs.sources.summary',
  'catalog:import.refresh.exportCsv',
  'catalog:import.refreshIssue.duplicate-source-column-id',
  'catalog:import.roleHelp.ignored',
  'catalog:import.roleHelp.key',
  'catalog:inspector.edge.flowParam.hint',
  'catalog:inspector.edge.flowPlaceholder',
  'catalog:inspector.expr.labelPlaceholder',
  'catalog:inspector.labelTiming.unsupported',
  'catalog:inspector.labelTiming.warnSForm',
  'catalog:import.error.badStateMode', // #645: Loop Studio (replaces the removed `inspector.legacy.note`)
  'catalog:import.error.badEdgeFlow', // #849: Loop Studio
  'catalog:import.error.badNodeLabel', // #950: Loop Studio
  'catalog:inspector.parameter.noPorts',
  'catalog:inspector.resourceType.placeholder',
  'catalog:language.portugueseBrazil',
  'catalog:mc.title',
  'catalog:mobile.more.importSub',
  'catalog:modules.promote.body',
  'catalog:modules.promote.body.v3', // #471 (b)
  'catalog:modules.promote.title.v3', // #471 (b)
  'catalog:modules.promote.body.v4', // #471 U1 stage 2
  'catalog:modules.promote.title.v4', // #471 U1 stage 2
  'catalog:panels.kinds.unitsHint', // #471 U1 stage 2: `MW = 1000/h`
  'catalog:panels.kinds.unitsUnread', // #782: `Esc`
  'catalog:help.examples.desalination.p2', // #471 desalination: `CMD`, `MW`
  'catalog:help.examples.desalination.p4', // #471 process example: grid feeds A, B and C
  'catalog:help.examples.desalination.p6', // #471 process example: `kWh`, the citation
  'template/desalination:gridA',
  'template/desalination:gridB',
  'template/desalination:gridC',
  'template/desalination:panelA',
  'template/desalination:panelB',
  'template/desalination:panelC',
  'catalog:modules.promote.title',
  'catalog:openhint.sub',
  'catalog:palette.parameter.description',
  'catalog:playbar.mc',
  'catalog:playbar.mc.progress',
  'catalog:playbar.mc.progress.title',
  'catalog:playbar.mc.withNote',
  'catalog:proposal.tooLarge',
  'catalog:pwa.text',
  'catalog:pwa.textUnsaved', // #835: `Loop Studio`
  'catalog:regExpr.insert.armed',
  'catalog:review.differentProject',
  'catalog:review.fail.versionMismatch',
  'catalog:review.gate.invalidTarget', // #420 follow-up: `Loop Studio`
  'catalog:review.gate.versionMismatch',
  'catalog:revision.export.noSecureRandom',
  'catalog:recovery.body', // #420 item 3: `Loop Studio`
  'catalog:recovery.didNotOpen.body', // #898: `Loop Studio`
  'catalog:crash.title', // #898: `Loop Studio`
  'catalog:recovery.newer',
  'catalog:recovery.storageError.body',
  'catalog:revision.export.tooLarge',
  'catalog:revision.export.unknownKind', // #420 PR B: `Loop Studio`
  'catalog:content.problem.unknownKind', // #619 follow-up: `Loop Studio`
  'catalog:rf.edge.a11y',
  'catalog:rf.node.a11y',
  'catalog:rf.node.a11yKeyboard',
  'catalog:rf.node.moveCancelled',
  'catalog:rf.node.moved',
  'catalog:runbar.mc.cancel',
  // issue #300: `Loop Studio` and `HTTPS` in the password dialogs
  'catalog:share.open.notice.content',
  'catalog:share.open.notice.newer',
  'catalog:share.open.notice.unavailable',
  'catalog:share.protect.note.contract',
  'catalog:share.protect.note.lost',
  'catalog:share.protect.unavailable',
  'catalog:share.tooLarge',
  'catalog:stateExpr.label.hint.empty',
  'catalog:stateExpr.label.hint.notAnAssignment',
  'catalog:templates.gachaBannerZones.blurb',
  'catalog:templates.gachaBannerZones.name',
  'catalog:templates.group.gamesBlurb', // #545: "MMO" and "gacha", as in the game Templates' names
  'catalog:templates.mmoProgression.name',
  'catalog:timeline.csv',
  'catalog:timeline.csv.shown',
  'catalog:timeline.csvTitle',
  'catalog:toolbar.buildTitle',
  'catalog:toolbar.redo.title',
  'catalog:toolbar.undo.title',
  'catalog:tour.desktop.canvas.body',
  'catalog:tour.help.about',
  'catalog:tour.help.feedback', // 2026-12-16: `GitHub` (the link moved to Discussions)
  'catalog:tour.help.feedbackAria',
  'catalog:tour.mobile.canvas.body',
  'catalog:tour.mobile.open.body',
  'catalog:tour.welcome.title',
  'frame/gacha-banner-zones:zone_pickup',
  'frame/gacha-banner-zones:zone_standard',
  'template/coffee-roastery:cafe_retail_demand_kg',
  'template/coffee-roastery:daily_roast_kg',
  'template/coffee-roastery:green_wholesale_kg',
  'template/coffee-roastery:online_orders',
  'template/gacha-banner-zones:cmp2_hit_rate_standard',
  'template/gacha-banner-zones:cmp3_hit_rate_pickup',
  'template/gacha-banner-zones:cmp4_pickup_rate_pickup',
  'template/gacha-banner-zones:forced_ssr_standard',
  'template/gacha-banner-zones:missed_pickup_pickup',
  'template/gacha-banner-zones:pickup_count_pickup',
  'template/gacha-banner-zones:pickup_hit_pickup',
  'template/gacha-banner-zones:pity_pickup',
  'template/gacha-banner-zones:pity_standard',
  'template/gacha-banner-zones:r_count_free',
  'template/gacha-banner-zones:r_count_pickup',
  'template/gacha-banner-zones:r_count_standard',
  'template/gacha-banner-zones:r_hit_free',
  'template/gacha-banner-zones:r_hit_pickup',
  'template/gacha-banner-zones:r_hit_standard',
  'template/gacha-banner-zones:sr_count_free',
  'template/gacha-banner-zones:sr_count_pickup',
  'template/gacha-banner-zones:sr_count_standard',
  'template/gacha-banner-zones:sr_hit_free',
  'template/gacha-banner-zones:sr_hit_pickup',
  'template/gacha-banner-zones:sr_hit_standard',
  'template/gacha-banner-zones:ssr_count_free',
  'template/gacha-banner-zones:ssr_count_pickup',
  'template/gacha-banner-zones:ssr_count_standard',
  'template/gacha-banner-zones:ssr_hit_free',
  'template/gacha-banner-zones:ssr_hit_standard',
  'template/gacha-banner-zones:ssr_split_open_pickup',
  'template/gacha-banner-zones:standard_count_pickup',
  'template/gacha-banner-zones:standard_hit_pickup',
  'template/gacha-banner-zones:zone1_free_w_r',
  'template/gacha-banner-zones:zone1_free_w_sr',
  'template/gacha-banner-zones:zone1_free_w_ssr',
  'template/gacha-banner-zones:zone2_standard_hard_pity',
  'template/gacha-banner-zones:zone2_standard_w_r',
  'template/gacha-banner-zones:zone2_standard_w_sr',
  'template/gacha-banner-zones:zone2_standard_w_ssr',
  'template/gacha-banner-zones:zone3_pickup_hard_pity',
  'template/gacha-banner-zones:zone3_pickup_w_pickup',
  'template/gacha-banner-zones:zone3_pickup_w_r',
  'template/gacha-banner-zones:zone3_pickup_w_sr',
  'template/gacha-banner-zones:zone3_pickup_w_ssr',
  'template/gacha-banner-zones:zone3_pickup_w_standard',
  'template/mmo-progression:hunt_xp',
  'template/mmo-progression:quest_xp',
  'template/mmo-progression:r_efflevel',
  'template/mmo-progression:r_huntshare',
  'template/mmo-progression:xp',
  'template/mmo-progression:xp_earned',
  'template/mmo-progression:z1_xp_meter',
  'template/mmo-progression:z2_xp_meter',
  'template/mmo-progression:z3_xp_meter',
  // issue #301 - the licence view: `Loop Studio` in its lead
  'catalog:licenses.lead',
  // the storage gate and the Storage and privacy area (issue #297)
  'catalog:gate.lead',
  'catalog:gate.portable.note',
  'catalog:gate.title',
  'catalog:storage.switch.readFailed', // #420 item 3: `Loop Studio`
  'catalog:storage.delete.all',
  'catalog:storage.delete.allBody',
  'catalog:storage.delete.allTitle',
  // #818 part C — `Loop Studio` in the waits and notices of Reset / Delete
  'catalog:storage.delete.noLocks',
  'catalog:storage.delete.waiting',
  'catalog:storage.delete.waitingLong',
  'catalog:storage.delete.workUnmarked',
  'catalog:storage.unfinished.body',
  'catalog:storage.wait.body',
  'catalog:storage.statement',
  // 2026-10 — the strings the workbench redesign added: `Loop Studio` in a
  // refused connection, the Run menu's `Monte Carlo…`, the Example notes and
  // the three new gacha Templates (their names, blurbs, frames and labels —
  // the rarity letters and the kept gacha terms)
  'catalog:connect.refused.stateMode',
  'catalog:workbench.run.mc',
  'catalog:help.examples.coffeeRoastery.p3',
  // the coffee roasting batch: its masses in `kg`
  'catalog:templates.coffeeRoastingBatch.blurb',
  'catalog:help.examples.coffeeRoastingBatch.p1',
  'catalog:help.examples.coffeeRoastingBatch.p2',
  'catalog:help.examples.coffeeRoastingBatch.p3',
  'catalog:help.examples.gachaBannerZones.p1',
  'catalog:help.examples.gachaBannerZones.p2',
  'catalog:help.examples.gachaBannerZones.p3',
  'catalog:help.examples.gachaPickup.p1',
  'catalog:help.examples.gachaPickup.p2',
  'catalog:help.examples.gachaPickup.p3',
  'catalog:help.examples.mmoProgression.p1',
  'catalog:help.examples.mmoProgression.p2',
  'catalog:templates.gachaGeneral.blurb',
  'catalog:templates.gachaGeneral.name',
  'catalog:templates.gachaPickup.blurb',
  'catalog:templates.gachaPickup.name',
  'catalog:templates.gachaStandard.blurb',
  'catalog:templates.gachaStandard.name',
  'frame/gacha-pickup:pickup_block',
  'frame/gacha-pickup:pity_block',
  'frame/gacha-standard:pity_block',
  'template/gacha-general:r_count',
  'template/gacha-general:r_result',
  'template/gacha-general:sr_count',
  'template/gacha-general:sr_result',
  'template/gacha-general:ssr_count',
  'template/gacha-general:ssr_hit_rate',
  'template/gacha-general:ssr_result',
  'template/gacha-general:w_r',
  'template/gacha-general:w_sr',
  'template/gacha-general:w_ssr',
  'template/gacha-pickup:forced_ssr',
  'template/gacha-pickup:hard_pity',
  'template/gacha-pickup:off_count',
  'template/gacha-pickup:off_ssr',
  'template/gacha-pickup:owed_route',
  'template/gacha-pickup:pickup_count',
  'template/gacha-pickup:pickup_owed',
  'template/gacha-pickup:pickup_rate',
  'template/gacha-pickup:pickup_split',
  'template/gacha-pickup:pickup_ssr',
  'template/gacha-pickup:pity',
  'template/gacha-pickup:r_count',
  'template/gacha-pickup:r_result',
  'template/gacha-pickup:sr_count',
  'template/gacha-pickup:sr_result',
  'template/gacha-pickup:ssr_count',
  'template/gacha-pickup:ssr_hit_rate',
  'template/gacha-pickup:ssr_result',
  'template/gacha-pickup:w_off',
  'template/gacha-pickup:w_pickup',
  'template/gacha-pickup:w_r',
  'template/gacha-pickup:w_sr',
  'template/gacha-pickup:w_ssr',
  'template/gacha-standard:forced_ssr',
  'template/gacha-standard:hard_pity',
  'template/gacha-standard:pity',
  'template/gacha-standard:r_count',
  'template/gacha-standard:r_result',
  'template/gacha-standard:sr_count',
  'template/gacha-standard:sr_result',
  'template/gacha-standard:ssr_count',
  'template/gacha-standard:ssr_hit_rate',
  'template/gacha-standard:ssr_result',
  'template/gacha-standard:w_r',
  'template/gacha-standard:w_sr',
  'template/gacha-standard:w_ssr',
]

describe('a kept English word is declared, twice over — by key and by word', () => {
  const sharedWith = (surface: string, id: string, v: string) => {
    const enW = new Set(asciiWords(englishFor(surface, id)))
    return [...new Set(asciiWords(v))].filter((w) => enW.has(w))
  }

  it('the strings keeping an English word are exactly the declared ones', () => {
    const actual = RUNTIME.filter(([s, id, v]) => sharedWith(s, id, v).length > 0).map(
      ([s, id]) => s + ':' + id,
    )
    expect(actual.slice().sort()).toEqual(ASCII_KEYS.slice().sort())
    expect(ASCII_KEYS).toHaveLength(289) // games menu (2026-12-16): −5 (the General gacha's p1, p2 and the Standard gacha's p1–p3 left the catalogs);feedback to GitHub Discussions: +1 (`GitHub` in `tour.help.feedback`; `.feedbackAria` already kept `tab`);#950: +1 (`Loop Studio` in `import.error.badNodeLabel`);#898: +2 (`Loop Studio` in `crash.title`, `recovery.didNotOpen.body`);#854: +1 (`Delete` in `inspector.hiddenByFilter`);#849: +1 (`Loop Studio` in `import.error.badEdgeFlow`);#830: +1 (`UTF-8`, `Excel`, `CSV` in `import.fileNotUtf8`);#834: +1 (`Graph JSON` in `autosave.replaceNote`);#835: +1 (`Loop Studio` in `pwa.textUnsaved`);#818 part C, review: +1 (`Loop Studio` in `storage.unfinished.body`);#818 part C: +5 (`Loop Studio` in `storage.delete.waiting`, `.waitingLong`, `.noLocks`, `.workUnmarked`, `storage.wait.body`);#782: +1 (panels.kinds.unitsUnread, `Esc`);#638: −2 (`canvas.frame.drawing`, `canvas.regionSelect.on`, `Esc`, removed with the phone rail's desktop-only buttons);#619 follow-up: +1 (content.problem.unknownKind, `Loop Studio`); the coffee roasting batch: +4 (its blurb and notes p1–p3, `kg`);#545: +1 (templates.group.gamesBlurb, `MMO`, `gacha`); desalination Template: -1 (p1 no longer names `Delivery`); timetable screens: +1 (timetable.import.file, `CSV`); About description: +1 (about.description, `Loop Studio`); #471 process example: +9; #471 view units: +1 (timeline.csv.shown, CSV); #471 desalination: +1 (help.examples.desalination.p2, the plant's units); #471 U1 stage 2: +3 (modules.promote.title.v4 / body.v4, `v4`; panels.kinds.unitsHint, `MW = 1000/h`); #471 (b): +2 (modules.promote.title.v3 / body.v3, `v3`); #471 Deploy 2: ±0 (playbar.diag.multiSupplyLoss / multiSupplyHeld carried `Loop Studio` until review 3 dropped the cause sentence); #420 item 3: +4 (recovery.body / newer / storageError.body, storage.switch.readFailed — `Loop Studio`); #420 follow-up: +1 (review.gate.invalidTarget, `Loop Studio`); #420 PR B: +1 (revision.export.unknownKind, `Loop Studio`); 2026-10: −27 (the 25 removed `whatsNew.*` lines and the two removed edge-type strings), +71 (the strings the redesign added, listed above); 0.28.3: +1 (Delete in one release-note line); 0.28.2: +1 (banner gacha, the Template's own name, in one release-note line); 0.28.1: +1 (MMO in the note that the example left the Templates list); §ER19 Reverse: +1 (Loop Studio in the no-effect reason); 0.26.2: +3 (the `+N` of two release-note lines, the Vietnamese `so` of a third); 0.26.0: +2 (Loop Studio in one release-note line, the gacha banner comparison in another); issue #344 Step 3: +2 (Esc / Shift / Delete in the two bend hints), -1 (the edge note no longer names Monte Carlo); issue #344 Step 1: +1 (Alt / Ctrl / Mac in one 0.25.0 release-note line); issue #330 PR 3: +1 (the `+N` of one 0.24.0 release-note line); issue #330 PR 1: +1 (the `+N` of one 0.22.0 release-note line); issue #307: +3 (the three 0.18.1 release-note lines); issue #308: +1 (one 0.18.2 release-note line); issue #325: +1 (one 0.19.0 release-note line)
  })

  it('the kept vocabulary is exactly the declared one', () => {
    const seen = new Set<string>()
    for (const [s, id, v] of RUNTIME) for (const w of sharedWith(s, id, v)) seen.add(w)
    const declared = new Set([...ASCII_GLOBAL, ...Object.keys(ASCII_KEY_SCOPED)])
    expect([...seen].sort()).toEqual([...declared].sort())
    expect(declared.size).toBe(90) // #830: +1 (utf); #471 process example: +6; #471 desalination: +1 (mld); #471 U1 stage 2: +3 (v4, mw, h); #471 (b): +1 (v3); 2026-10: −8 (the removed What's new and edge-type words above), +1 (erp); issue #344: +1 (px, the 0.25.0 release note); issue #344 Step 1: +1 (mac); issue #307: +2 (home, end)
  })

  it('the groups are disjoint, and they add up', () => {
    // Otherwise a word could be quietly moved between groups, and the reason it
    // is kept — which is the whole content of this list — would rot.
    expect(ASCII_GROUPS.map(([, g]) => g.length)).toEqual([17, 9, 12, 27, 4, 4, 12, 2]) // #830: the file-format group +1 (utf); #471 desalination: the wire group +1 (mld); #471 U1 stage 2: the wire group +3 (v4, mw, h); #471 (b): the wire group +1 (v3); 2026-10: was [18, 8, 14, 18, 4, 5, 13, 2]
    const all = ASCII_GROUPS.flatMap(([, g]) => g)
    expect(all).toHaveLength(ASCII_GLOBAL.size)
    for (const w of Object.keys(ASCII_KEY_SCOPED)) expect(ASCII_GLOBAL.has(w)).toBe(false)
  })

  it('a key-scoped word appears in exactly the keys that declare it', () => {
    for (const [word, keys] of Object.entries(ASCII_KEY_SCOPED)) {
      const actual = RUNTIME.filter(([s, id, v]) => sharedWith(s, id, v).includes(word)).map(
        ([s, id]) => s + ':' + id,
      )
      expect(actual.sort(), word).toEqual(keys.slice().sort())
    }
  })

  it('and, behind that, a declared word appears only where English put it', () => {
    // The SECONDARY contract, and the one that keeps the two lists above from
    // being a licence: `standard` cannot drift from the gacha template into a
    // tooltip that is already on the key list for an unrelated reason.
    //
    // It is scoped to the DECLARED words, which is where it differs from the
    // same check in `thCopy.test.ts`. There the rule is "no Latin word may
    // appear that English did not put there", and it can be, because Thai prose
    // contains no Latin at all. Vietnamese prose is written in ASCII whenever a
    // syllable happens to carry no diacritic — `thu`, `cho`, `khi`, `sang` —
    // and measured on this catalog the unscoped form reports 688 of them. Every
    // one is correct Vietnamese, so the unscoped rule here would not be a
    // stricter check, it would be a broken one.
    // `ASCII_VIETNAMESE` is excluded because those two words are not kept
    // English at all — asking where English put `so sánh` is meaningless.
    const declared = new Set(
      [...ASCII_GLOBAL, ...Object.keys(ASCII_KEY_SCOPED)].filter(
        (w) => !ASCII_VIETNAMESE.includes(w),
      ),
    )
    const bad: string[] = []
    for (const [surface, id, v] of RUNTIME) {
      // Vietnamese does not mark plural, so an English `banners` licenses
      // `banner` — and only that, never the other way round.
      const allowed = new Set(
        asciiWords(englishFor(surface, id)).flatMap((w) =>
          w.endsWith('s') ? [w, w.slice(0, -1)] : [w],
        ),
      )
      for (const w of asciiWords(v)) {
        if (declared.has(w) && !allowed.has(w)) bad.push(surface + ':' + id + ' — ' + w)
      }
    }
    expect(bad).toEqual([])
  })

  it('the tokenizer splits on letters, not on the ASCII class', () => {
    // The check that keeps the check honest. `[A-Za-z]+` cuts a Vietnamese word
    // at every diacritic and turns `sửa` into `s` and `a`; measured on this
    // catalog that invented 51 phantom hits and 7 phantom words, `a` alone
    // appearing in 42 strings.
    expect(asciiWords('Việc chỉnh sửa nằm trên máy tính.')).toEqual([])
    expect(asciiWords('Bộ kích hoạt — bật / tắt đích')).toEqual([])
    expect(asciiWords('activator — bật / tắt đích')).toEqual(['activator'])
    // …and what SURVIVES the fix is still Vietnamese, not English: both of
    // these are real words of `phóng to thu nhỏ` (zoom in and out). That is why
    // the check above is scoped to the declared vocabulary.
    expect(asciiWords('phóng to thu nhỏ')).toEqual(['to', 'thu'])
  })
})

// ------------------------------------------------------------------ script
describe('every character is Latin, and every string is NFC', () => {
  const ALLOWED = /^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]*$/u

  it('no character comes from a script outside the allowed set', () => {
    const bad: string[] = []
    for (const [surface, id, v] of RUNTIME) {
      if (ALLOWED.test(v)) continue
      const offenders = [...v].filter(
        (c) => !/[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(c),
      )
      bad.push(
        surface + ':' + id + ' — ' +
          offenders.map((c) => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase()).join(' '),
      )
    }
    expect(bad).toEqual([])
  })

  it('Vietnamese-specific letters are actually present — the check is not vacuous', () => {
    // `ă đ ơ ư` and the tone-mark block are what make this Vietnamese rather
    // than any other Latin locale. A pure-ASCII catalog would pass everything
    // above this line.
    const VIET = /[ăđơưẠ-ỹ]/
    expect(RUNTIME.filter(([, , v]) => VIET.test(v)).length).toBeGreaterThan(700)
  })

  it('every runtime string is NFC, on all four surfaces', () => {
    // Vietnamese is the first locale where this is load-bearing rather than
    // hygiene: `ế` can be written as one code point or as three, they render
    // identically, and only NFC-vs-NFC comparison makes a stored label, a
    // search query and a test fixture line up.
    const bad = RUNTIME.filter(([, , v]) => v.normalize('NFC') !== v).map(([s, k]) => s + ':' + k)
    expect(bad).toEqual([])
  })

  it('no runtime string carries a combining mark at all', () => {
    // Stronger than NFC, and measured: every Vietnamese letter this catalog
    // uses has a precomposed form, so a surviving U+0300..U+031B means a string
    // was pasted from a source that decomposes — the most likely way NFC breaks
    // later.
    const bad = RUNTIME.filter(([, , v]) => /\p{M}/u.test(v)).map(([s, k]) => s + ':' + k)
    expect(bad).toEqual([])
  })

  it('the native name is NFC too', () => {
    // It is the one string rendered while ANOTHER locale is active, so it never
    // goes through the vi catalog's own load path.
    expect(VI['language.vietnamese']).toBe('Tiếng Việt')
    expect(VI['language.vietnamese'].normalize('NFC')).toBe(VI['language.vietnamese'])
    expect([...VI['language.vietnamese']].some((c) => /\p{M}/u.test(c))).toBe(false)
  })
})

// ------------------------------------------------------------------ search
describe('the search surface folds NFC and NFD to the same thing', () => {
  // The picker's search is independent of the display font and of the catalog's
  // own normalisation: the string being folded is whatever an IME produced.
  // Telex and VNI both emit precomposed forms, but a paste from a decomposing
  // source does not, and `ơ`/`ư` are the interesting pair because their mark —
  // U+031B COMBINING HORN — is the one Vietnamese mark that is not a tone.
  const HORN = String.fromCharCode(0x31b)

  it('a bare `o + horn` folds like `ơ`, and `u + horn` like `ư`', () => {
    expect(foldForSearch('o' + HORN)).toBe(foldForSearch('ơ'))
    expect(foldForSearch('u' + HORN)).toBe(foldForSearch('ư'))
    expect(foldForSearch('o' + HORN)).toBe('o')
    expect(foldForSearch('u' + HORN)).toBe('u')
  })

  it('a decomposed endonym folds like the composed one', () => {
    for (const s of [VI['language.vietnamese'], 'Tiếng Đức', 'Tiếng Bồ Đào Nha']) {
      expect(foldForSearch(s.normalize('NFD')), s).toBe(foldForSearch(s.normalize('NFC')))
    }
  })

  it('`đ` folds to `d` — the one letter no mark rule reaches', () => {
    expect(foldForSearch('đ')).toBe('d')
    expect(foldForSearch('Đ')).toBe('d')
    // and it is not a mark, so NFD does not reach it either
    expect('đ'.normalize('NFD')).toBe('đ')
  })
})

// --------------------------------------------------- node kinds, 8 x 3 shape
describe('the eight node kinds name themselves the same way on every surface', () => {
  const KINDS = ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register'] as const

  it('palette, canvas and default label agree, kind by kind', () => {
    const mismatched: string[] = []
    for (const kind of KINDS) {
      const a = VI['palette.' + kind + '.name']
      const b = VI['canvas.nodeKind.' + kind]
      const c = VI['node.default.' + kind]
      if (!(a && b && c && a === b && b === c)) mismatched.push(kind + ': ' + [a, b, c].join(' | '))
    }
    expect(mismatched).toEqual([])
  })

  it('the eight names are distinct', () => {
    const names = KINDS.map((k) => VI['canvas.nodeKind.' + k])
    expect(new Set(names).size).toBe(KINDS.length)
  })
})

// ---------------------------------------------------------------- glossary
describe('one English noun, one Vietnamese term, everywhere English names it', () => {
  // The WORDS are provisional (native review). What is pinned is that every
  // string whose English original names a product noun carries the SAME
  // Vietnamese term, so a later rename moves all of them together.
  const GLOSSARY: [string, RegExp, string, number][] = [
    // 2026-10: Pool 26 → 27, Drain 6 → 7, Gate 7 → 10, Converter 6 → 7 — the
    // Connect tool's refusals and hints, the Gate panel and the Example notes
    // added with the redesign, net of the strings it removed
    ['Pool', /(^|[^A-Za-z])Pools?([^A-Za-z]|$)/, 'Bể chứa', 38], // moves that are not shown (SEMANTICS-E.md §E17): +1 (playbar.diag.movesNotShown); before it, #538 tabs: +1 (timeline.tab.stock); run rules: +1 (playbar.refused.run.tank); timetable screens: +3 (help.stepOrder.title, p1, p2); #471 (b): +4 (panels.empty.kinds, kinds.finding.poolEnds / annotation / poolNoKind); #471 Deploy 2: +1 (inspector.refused.splitRejoin); §ER19 Reverse: +3 (three refusal reasons)
    ['Source', /(^|[^A-Za-z])Sources?([^A-Za-z]|$)/, 'Nguồn', 4],
    ['Drain', /(^|[^A-Za-z])Drains?([^A-Za-z]|$)/, 'Điểm xả', 7], // §ER19 Reverse: +1
    ['Gate', /(^|[^A-Za-z])Gates?([^A-Za-z]|$)/, 'Bộ chia', 13], // #895: +1 (rel.gate.refused); run panels: +1 (inspector.run.shape); run rules: +1 (playbar.refused.run.shape); #471 Deploy 2: ±0 (the two notices named the Gate until review 3 dropped the cause sentence); §ER19 Reverse: +1
    ['Converter', /(^|[^A-Za-z])Converters?([^A-Za-z]|$)/, 'Bộ chuyển đổi', 8], // run panels: +1 (help.runRule.p1); §ER19 Reverse: +1
    ['Parameter', /(^|[^A-Za-z])Parameters?([^A-Za-z]|$)/, 'Tham số', 35], // #895: +1 (`playbar.refused.flow.negativeParam`); #855: +3 (`review.err.needsTables`, `import.review.unlinkedSameName`, `.unlinkedKeyOnly`); #853: +2 (`recovery.overLimit.rowParameters`, `.rowParametersNote`); #843: +2 (`import.refresh.review.namesChanged`, `.namesKept`); #823 read side: +3 (`recovery.overLimit.parameters`, `.parametersNote`, `import.refresh.orphans`)
    ['Register', /(^|[^A-Za-z])Registers?([^A-Za-z]|$)/, 'Giá trị tính toán', 11],
    ['Template', /(^|[^A-Za-z])Templates?([^A-Za-z]|$)/, 'Mẫu', 3], // 0.28.1: +1 (the MMO example left the Templates list); #644: −1 (`templates.button`)
  ]

  it('English names each noun in the number of keys this locale must keep in step', () => {
    // Pinned so a future English edit that adds a surface cannot make the loop
    // below silently check fewer strings.
    for (const [name, re, , count] of GLOSSARY) {
      expect(KEYS.filter((k) => re.test(EN[k])), name).toHaveLength(count)
    }
  })

  it('every one of them carries the one term, on every surface', () => {
    // Case-insensitively. English capitalises a node kind wherever it names
    // one; Vietnamese capitalises a noun only at the start of a sentence, so
    // `Tham số` and `tham số` are the same term and four strings — among them
    // `import.status.counts`, where it sits inside a plural arm — correctly use
    // the lower-case form.
    //
    // Walked over RUNTIME rather than the catalog, so the 196 node labels, the
    // 7 frame titles and the 19 module labels are inside the contract too.
    const bad: string[] = []
    for (const [name, re, term] of GLOSSARY) {
      for (const [surface, id, v] of RUNTIME) {
        if (!re.test(englishFor(surface, id))) continue
        if (!v.toLowerCase().includes(term.toLowerCase())) {
          bad.push(name + ' / ' + surface + ':' + id + ': ' + v)
        }
      }
    }
    expect(bad).toEqual([])
  })

  it('and today the overlays name none of them — measured, not assumed', () => {
    // MEASURED across all 275 overlay slots (222 before 2026-10: +72 for the
    // three new gacha Templates, −19 module labels): not one English template
    // label or frame title names a node kind. That is why the counts
    // above are catalog counts and still describe the whole contract.
    //
    // It is asserted rather than left implicit because it is the kind of fact
    // that stops being true quietly: the moment a bundled Template ships a node
    // called `Gate`, this goes red and the check above starts requiring
    // `Bộ chia` in that label — which is the behaviour wanted, reached by
    // a failing test rather than by someone remembering.
    const named = RUNTIME.filter(([s]) => s !== 'catalog').filter(([surface, id]) =>
      GLOSSARY.some(([, re]) => re.test(englishFor(surface, id))),
    )
    expect(named.map(([s, id]) => s + ':' + id)).toEqual([])
    // non-vacuous: the overlay surfaces ARE being read, and they do have
    // English originals to test
    const overlay = RUNTIME.filter(([s]) => s !== 'catalog')
    expect(overlay).toHaveLength(338) // the coffee roasting batch: +11 labels, +4 frames; #471 process example: +28 labels, +5 frames; #471 desalination: +9 node labels; #533: +6 delivery labels
    expect(overlay.filter(([s, id]) => !englishFor(s, id))).toEqual([])
  })

  it('`khung vẽ` is the canvas, with two declared compressions', () => {
    // English says "empty canvas" in two status strings where Vietnamese says
    // `vùng trống` — the empty AREA — and naming the canvas again would read as
    // a translation, not as Vietnamese. Thai compresses the same two. They are
    // listed rather than waived so a third cannot join them quietly. (#638: three
    // more left with the phone rail's desktop-only buttons — `canvas.frame.drawing`,
    // `canvas.panMode.off`, `canvas.regionSelect.on`.)
    const CANVAS = /(^|[^A-Za-z])canvas(es)?([^A-Za-z]|$)/i
    const COMPRESSED = [
      'canvas.frame.draw',
      'canvas.regionSelect.off',
    ]
    const missing = KEYS.filter(
      (k) => CANVAS.test(EN[k]) && !VI[k].toLowerCase().includes('khung vẽ'),
    )
    expect(missing.sort()).toEqual(COMPRESSED.slice().sort())
    for (const k of COMPRESSED) expect(VI[k], k).toContain('vùng trống')
  })
})

// ------------------------------------------------------------------ Register
describe('Register is a calculated value, never `Sổ ghi`', () => {
  // A Register STORES NOTHING — it recomputes every step — so a name built on
  // "record" or "ledger" would describe the opposite of what it does, and
  // `ghi` is already the verb in the save and export copy.
  const REGISTER_KEYS = [
    'palette.register.name',
    'canvas.nodeKind.register',
    'node.default.register',
    'inspector.register.noStore',
    'panels.empty.summary',
    'regExpr.pick.listLabel',
    'regExpr.row.wrongKind',
    'regExpr.insert.hint',
    'regExpr.insert.wrongKind',
  ]

  it('every key that names it uses the one term', () => {
    const term = VI['canvas.nodeKind.register']
    expect(term).toBe('Giá trị tính toán')
    expect(REGISTER_KEYS.filter((k) => !VI[k].includes(term))).toEqual([])
  })

  it('`Sổ ghi` appears nowhere at all', () => {
    expect(RUNTIME.filter(([, , v]) => v.includes('Sổ ghi')).map(([s, k]) => s + ':' + k)).toEqual([])
  })
})

// ---------------------------------------------------------------- state mode
describe('the three state modes read the same in the enum and in the picker', () => {
  // `enum.stateMode.*` labels the stored value; `inspector.edge.mode.*` was the
  // sentence the user picked from. They were the same three things, and the
  // first pass of this locale had the enum translated while the picker still
  // opened with the English word. The picker sentences were removed in v0.29.0
  // (the Connect tool chooses the kind now), and #645 removed the enum with the
  // retired node mode's Convert control, so the three declared terms stay
  // distinct here and the activator preview still names its own.
  const MODES: [string, string][] = [
    ['trigger', 'kích phát'],
    ['activator', 'bộ kích hoạt'],
    ['label', 'nhãn'],
  ]

  it('the three terms are distinct', () => {
    expect(new Set(MODES.map(([, t]) => t)).size).toBe(3)
  })

  it('the activator preview names the activator, not a generic condition', () => {
    for (const k of [
      'inspector.activator.preview.unknown',
      'inspector.activator.preview.notParam',
      'inspector.activator.preview.nonFinite',
      'inspector.activator.preview.overflow',
    ]) {
      expect(VI[k], k).toContain('bộ kích hoạt')
    }
  })
})

// ------------------------------------------------------------------- seed
describe('a random seed is `hạt giống` on all six surfaces that name it', () => {
  // The label was translated and the tooltip beside it was not. Both render at
  // once, so the mismatch was visible in the product before it was visible to
  // any guard.
  const SEED_KEYS = KEYS.filter((k) => /(^|[^A-Za-z])[Ss]eeds?([^A-Za-z]|$)/.test(EN[k]))

  it('English names a seed in exactly six keys', () => {
    expect(SEED_KEYS.sort()).toEqual(
      [
        'dist.export.runsCsv.blurb',
        'dist.seed',
        'mc.field.baseSeed',
        'playbar.seed',
        'playbar.seed.title',
        'tour.desktop.playback.body',
      ].sort(),
    )
  })

  it('all six carry the one term, and none of them still says `seed`', () => {
    for (const k of SEED_KEYS) {
      expect(VI[k].toLowerCase(), k).toContain('hạt giống')
      expect(/(^|[^A-Za-z])seeds?([^A-Za-z]|$)/i.test(VI[k]), k).toBe(false)
    }
  })
})

// ------------------------------------------------------------------ plural
describe('every plural block has exactly the `other` arm', () => {
  // `Intl.PluralRules('vi')` declares ONE category. A stray `one {…}` would
  // still parse and still render — ICU would simply never select it — so only a
  // check on the SELECTORS can see it.
  //
  // The walk itself lives in `icuPlural.ts`, with its fixtures. What is pinned
  // HERE is that the walk actually reached this catalog: the block count is
  // compared per key against English and asserted as a total, so a guard that
  // stops seeing blocks fails loudly instead of passing over nothing.
  const PLURAL_KEYS = KEYS.filter((k) => /\{\s*\w+\s*,\s*plural\s*,/.test(EN[k]))

  it('the same keys carry a plural as in English', () => {
    const viPlural = KEYS.filter((k) => /\{\s*\w+\s*,\s*plural\s*,/.test(VI[k]))
    expect(viPlural.slice().sort()).toEqual(PLURAL_KEYS.slice().sort())
  })

  it('each key has exactly as many blocks as its English original', () => {
    const bad: string[] = []
    for (const k of PLURAL_KEYS) {
      const want = pluralBlocks(EN[k]).length
      const got = pluralBlocks(VI[k]).length
      if (got !== want) bad.push(k + ': en=' + want + ' vi=' + got)
    }
    expect(bad).toEqual([])
  })

  it('the walk reaches 23 keys and 28 blocks', () => {
    // MEASURED. Four keys carry more than one block — `import.status.counts`
    // has three, `import.issueSummary`, `import.summary` and (2026-10)
    // `workbench.status.counts` two each — so `blocks >= keys` would not have
    // caught a walker that found only the first block of a multi-block message.
    expect(PLURAL_KEYS).toHaveLength(23) // #843: +2 (`import.refresh.review.namesChanged`, `.namesKept`)
    expect(PLURAL_KEYS.reduce((n, k) => n + pluralBlocks(VI[k]).length, 0)).toBe(28)
    expect(PLURAL_KEYS.filter((k) => pluralBlocks(VI[k]).length > 1)).toHaveLength(4)
  })

  it('each block selects only `other`, and every arm keeps `#`', () => {
    const bad: string[] = []
    for (const k of PLURAL_KEYS) {
      for (const block of pluralBlocks(VI[k])) {
        const arms = pluralArms(block)
        if (arms.length !== 1 || arms[0][0] !== 'other') {
          bad.push(k + ': arms ' + arms.map(([s]) => s).join(','))
        }
        for (const [sel, body] of arms) if (!body.includes('#')) bad.push(k + ': `' + sel + '` without #')
      }
    }
    expect(bad).toEqual([])
  })

  it('0, 1, 2 and a million all reach that one arm', () => {
    const pr = new Intl.PluralRules('vi-VN')
    expect([0, 1, 2, 1_000_000].map((n) => pr.select(n))).toEqual(['other', 'other', 'other', 'other'])
  })
})

// ------------------------------------------------- parser position vs column
describe('a parser position is a character, a table column is a column', () => {
  const PARSER_KEYS = [
    'error.EXPR_SYNTAX.message',
    'error.EXPR_UNCLOSED_PAREN.message',
    'error.EXPR_UNCLOSED_REF.message',
    'error.EXPR_BAD_ESCAPE.message',
    'error.EXPR_NUMBER_RANGE.message',
    'error.EXPR_BAD_TOKEN.message',
    'import.parseError',
  ]
  const TABLE_KEYS = [
    'import.loc.tableColumnHeader',
    'import.loc.tableRowColumn',
    'import.loc.tableRowColumnHeader',
  ]

  it('the parser messages say `ký tự thứ` and never `cột`', () => {
    for (const k of PARSER_KEYS) {
      expect(VI[k], k).toContain('ký tự thứ')
      expect(VI[k].includes('cột'), k).toBe(false)
    }
  })

  it('the table messages say `cột` and never `ký tự thứ`', () => {
    for (const k of TABLE_KEYS) {
      expect(VI[k], k).toContain('cột')
      expect(VI[k].includes('ký tự thứ'), k).toBe(false)
    }
  })
})
