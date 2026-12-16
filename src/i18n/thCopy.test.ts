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
import en from './locales/en'
import th from './locales/th'
import { th as tplTh, thFrames } from './templateLabels/th'

// docs/localization.md §L2.19 — the `th` copy contracts.
//
// WHY THIS FILE LOOKS DIFFERENT FROM `trCopy.test.ts`
//
// Thai writes with NO SPACES between words. Every technique the Latin-script
// copy guards lean on — split on whitespace, look at "words", count tokens —
// is meaningless here: one Thai sentence is a single whitespace-free run. So
// the untranslated check is built on UNICODE SCRIPT RUNS instead. A character
// is judged by the script it belongs to, never by where a space is.
//
// The Turkish slot-suffix contract is deliberately NOT carried over. Thai is
// not agglutinative and has no case suffixes, so `{label}` needs no classifier
// noun in front of a suffix; what it needs is a visible BOUNDARY, which is why
// a runtime label is wrapped in `“…”`.
//
// WHAT IS DELIBERATELY NOT LOCKED
//
//   * the spelling of `ทางระบาย` for Drain. The surfaces must AGREE, and that
//     is pinned; the word itself is provisional until a native review, so
//     settling on something else later moves all the surfaces together and
//     this file keeps passing without being edited to bless a new string.
//   * `“…”` as the quotation mark. It is the Royal Institute's Thai mark and
//     is the right default, but what a screen reader does with it was never
//     measured.

const EN = en as Record<string, string>
const TH = th as Record<string, string>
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
  ['desalination', desalinationDoc],
  // the coffee roasting batch
  ['coffee-roasting-batch', coffeeRoastingBatchDoc],
  ['gacha-banner-zones', gachaBannerZonesDoc],
  // 2026-10 — the three gacha Templates added with the workbench redesign
  ['gacha-general', gachaGeneralDoc],
  ['gacha-standard', gachaStandardDoc],
  ['gacha-pickup', gachaPickupDoc],
] as [string, GraphDocLike][]) {
  const m: Record<string, string> = {}
  for (const n of doc.nodes ?? []) if (n.data?.label) m[n.id] = n.data.label
  for (const f of doc.frames ?? []) if (f.label) m[f.id] = f.label
  EN_TPL[id] = m
}

/** Every runtime string `th` ships, as `[surface, id, value]`. The three
 *  surfaces are checked TOGETHER on purpose: the `pt-BR` lesson was that a
 *  guard reading only the catalog misses what the overlays carry. (A fourth,
 *  the module label overlay, left with the bundled modules in v0.29.0.) */
const RUNTIME: [string, string, string][] = [
  ...KEYS.map((k) => ['catalog', k, TH[k]] as [string, string, string]),
  ...Object.entries(tplTh).flatMap(([t, map]) =>
    Object.entries(map).map(([id, v]) => ['template/' + t, id, v] as [string, string, string]),
  ),
  ...Object.entries(thFrames).flatMap(([t, map]) =>
    Object.entries(map).map(([id, v]) => ['frame/' + t, id, v] as [string, string, string]),
  ),
]

/** The English counterpart of a runtime string, for the derived checks. */
const englishFor = (surface: string, id: string): string => {
  if (surface === 'catalog') return EN[id] ?? ''
  const tpl = surface.replace(/^(template|frame)\//, '')
  return EN_TPL[tpl]?.[id] ?? ''
}

// ------------------------------------------------------------------ shape
describe('th copy — the first no-space script', () => {
  it('has exactly the base key set', () => {
    expect(Object.keys(TH).sort()).toEqual(KEYS.slice().sort())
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

// ------------------------------------------------------------------ script
describe('only Thai, Common and Inherited scripts appear', () => {
  // Script — not "alphabet", and not a whitespace split. `Common` covers
  // digits, spaces and punctuation; `Inherited` covers the combining marks
  // that sit on a Thai base. Latin is judged separately below, because it IS
  // allowed — but only where English put it.
  const ALLOWED = /^[\p{Script=Thai}\p{Script=Common}\p{Script=Inherited}\p{Script=Latin}]*$/u

  it('no character comes from a script outside the allowed set', () => {
    const bad: string[] = []
    for (const [surface, id, v] of RUNTIME) {
      if (ALLOWED.test(v)) continue
      const offenders = [...v].filter(
        (c) => !/[\p{Script=Thai}\p{Script=Common}\p{Script=Inherited}\p{Script=Latin}]/u.test(c),
      )
      bad.push(surface + ':' + id + ' — ' + offenders.map((c) => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase()).join(' '))
    }
    expect(bad).toEqual([])
  })

  it('Thai characters are actually present — the check is not vacuous', () => {
    const thai = RUNTIME.filter(([, , v]) => /\p{Script=Thai}/u.test(v))
    expect(thai.length).toBeGreaterThan(900)
  })
})

// ------------------------------------------------------------------ Latin
/** ICU syntax, then the plain slots. What remains is prose plus whatever
 *  Latin the translation deliberately kept. The arm BODIES survive — the `tr`
 *  hole was stripping whole `{…}` groups and losing the sentences inside. */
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

/** Latin words, lower-cased. Split on the LETTER class, never on whitespace —
 *  `Monte-Carlo` and `JSON.` must tokenise the same on both sides. */
const latinWords = (s: string) => [...stripIcu(s).matchAll(/[A-Za-z][A-Za-z0-9]*/gu)].map((m) => m[0].toLowerCase())

/** WHY THIS IS A HARDCODED POLICY LIST AND NOT A DERIVED RULE
 *
 *  The first version of this section derived the allowance: "a Latin word in a
 *  Thai value must appear in the English original of the same key". That is a
 *  real contract and it is kept below — but on its own it has a hole big
 *  enough to drive an untranslated sentence through. Copy any fragment of the
 *  English original into the Thai value and it passes, BECAUSE the words are
 *  in the English original. Partial non-translation is exactly the failure
 *  this file exists to catch, and the derived rule is blind to it.
 *
 *  So the primary contract is two closed sets, both MEASURED then declared:
 *  which strings may carry a Latin run at all, and which words those runs may
 *  be. A long list is the right shape here — it is a translation policy, not a
 *  cache of something computable. Adding an English word to a key that is
 *  already on the key list still fails, on the vocabulary set or on the
 *  derived check behind it. */

/** Brand and product names. Never translated in any locale. */
const LATIN_BRAND = [
  'loop', 'studio', 'machinations', 'io', 'github', 'google', 'sheets',
  'excel', 'numbers', 'monte', 'carlo', 'mc', 'mmo',
  'chrome', // the storage gate (issue #297)
  'mac', // the frame-move hint (issue #344)
  'erp', // 2026-10: a kind of product, named in the Coffee roastery's example note
]
// (2026-10: `windows`, `iphone`, `home`, `end`, `tab` and `px` fired only in
// the What's new notes, and `resource` / `state` only in the edge-type
// strings — all removed in v0.29.0)
/** File formats and the export commands named after them. `Graph JSON` and
 *  `Runs CSV` are the names of the files the product writes. */
const LATIN_FILE_FORMAT = [
  'json', 'csv', 'tsv', 'xlsx', 'graph', 'workspace', 'runs', 'series',
  'utf', // #830: `UTF-8` in `import.fileNotUtf8`
  'summary', 'montecarloresult', 'html',
]
/** Keyboard keys, as printed on the key. A translated key name would tell the
 *  reader to press something that is not on their keyboard. */
const LATIN_KEYBOARD = [
  'enter', 'space', 'shift', 'backspace', 'delete', 'escape', 'esc', 'alt',
  'ctrl', 'cmd', 'z',
]
/** Wire tokens: column names, model-version tags, expression syntax, share-URL
 *  fragments and the axis letters in the a11y messages. Every one of these is
 *  something the user types or the document stores verbatim. */
const LATIN_WIRE = [
  'id', 'name', 'price', 'rate', 'drop', 'item', 'n', 's', 'x', 'y', 'v',
  'v1', 'v2', 'g1', 'd6', 'all', 'p10', 'p50', 'p90',
  'v3', // #471 (b): the kinds-model consent dialog
  'm', 'kg', 'kwh', // #471 desalination example: the metre of `m³`, and the mass and energy units
  'a', 'b', 'c', // #471 process example: grid feeds and electrical panels A, B and C
  'schunke', 'et', 'al', // #471 process example: the citation in the last note
  'v4', 'mw', 'h', // #471 U1 stage 2: the units-model consent dialog; the rate-unit example `MW = 1000/h` a user types into the unit list
  'timing', 'when',
  'https', // issue #300: the protocol the password dialogs name
]
/** Placeholder examples and the gacha template's own proper nouns — the banner
 *  zone names and the rarity letters, which are the graph's vocabulary, not
 *  the UI's. */
const LATIN_EXAMPLE = [
  'alex', 'gold', 'energy', 'xp', 'player', 'free', 'general', 'premium',
  'standard', 'r', 'sr', 'ssr',
]
const LATIN_GROUPS: [string, string[]][] = [
  ['brand', LATIN_BRAND],
  ['file format', LATIN_FILE_FORMAT],
  ['keyboard key', LATIN_KEYBOARD],
  ['wire token', LATIN_WIRE],
  ['example', LATIN_EXAMPLE],
]
const LATIN_GLOBAL = new Set(LATIN_GROUPS.flatMap(([, g]) => g))

/** The three gacha mechanism names are allowed PER KEY, not catalog-wide.
 *  `Pity` and `Pickup` are the terms the genre uses in Thai too, but they are
 *  the vocabulary of the gacha templates — letting them float free would make
 *  `Pickup` legal in, say, a toolbar tooltip. Since 2026-10 there are four
 *  gacha Templates (three added with the redesign) and Help ▸ Example notes
 *  for each, so those keys join. */
const LATIN_KEY_SCOPED: Record<string, string[]> = {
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

/** Every runtime string that carries a Latin run at all. A string NOT on this
 *  list must be pure Thai, so a sentence left in English announces itself here
 *  before any vocabulary question is asked. */
const LATIN_KEYS = [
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
  'catalog:export.projectRevision.disclosure.body',
  'catalog:export.workspace.reject',
  'catalog:export.workspaceJson.name',
  'catalog:help.contextual.hint.mc.desc',
  'catalog:help.contextual.hint.mc.name',
  'catalog:help.contextual.intro',
  'catalog:hint.frameMove.body',
  'catalog:hint.mc.body',
  'catalog:import.error.invalidJson',
  'catalog:import.error.notLoopStudio',
  'catalog:import.ignoreLastRows',
  'catalog:import.issue.invalid-ignore-rows',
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
  'catalog:import.qs.download',
  'catalog:import.qs.fullGuideAria',
  'catalog:import.qs.mapping',
  'catalog:import.qs.notImported.formulas',
  'catalog:import.qs.notImported.list',
  'catalog:import.qs.sources.excel',
  'catalog:import.qs.sources.sheets',
  'catalog:import.qs.sources.summary',
  'catalog:import.refresh.exportCsv',
  'catalog:import.roleHelp.ignored',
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
  'catalog:mc.title',
  'catalog:mobile.more.importSub',
  'catalog:modules.promote.body',
  'catalog:modules.promote.body.v3', // #471 (b)
  'catalog:modules.promote.title.v3', // #471 (b)
  'catalog:modules.promote.body.v4', // #471 U1 stage 2
  'catalog:modules.promote.title.v4', // #471 U1 stage 2
  'catalog:panels.kinds.unitsHint', // #471 U1 stage 2: `MW = 1000/h`
  'catalog:panels.kinds.unitsUnread', // #782: `Esc`
  'catalog:help.examples.desalination.p2', // #471 desalination: `CMD`, `MW`, `kg`
  'catalog:help.examples.desalination.p4', // #471 process example: grid feeds A, B and C
  'catalog:help.examples.desalination.p6', // #471 process example: `kWh`, `m³`, the citation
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
  'catalog:review.fail.versionMismatch',
  'catalog:review.gate.invalidTarget', // #420 follow-up: `Loop Studio`
  'catalog:review.gate.versionMismatch',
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
  'catalog:templates.group.gamesBlurb', // #545: "MMO", as in the MMO Template's name
  'catalog:templates.mmoProgression.name',
  'catalog:timeline.csv',
  'catalog:timeline.csv.shown',
  'catalog:timeline.csvTitle',
  'catalog:toolbar.buildTitle',
  'catalog:toolbar.redo.title',
  'catalog:toolbar.undo.title',
  'catalog:tour.help.about',
  'catalog:tour.help.feedback', // 2026-12-16: `GitHub` (the link moved to Discussions)
  'catalog:tour.help.feedbackAria',
  'catalog:tour.mobile.open.body',
  'catalog:tour.welcome.title',
  'frame/gacha-banner-zones:zone_pickup',
  'frame/gacha-banner-zones:zone_standard',
  'template/gacha-banner-zones:cmp1_hit_rate_free',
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

describe('a Latin run is declared, twice over — by key and by word', () => {
  const withLatin = RUNTIME.filter(([, , v]) => latinWords(v).length > 0).map(
    ([s, id]) => s + ':' + id,
  )

  it('the strings carrying a Latin run are exactly the declared ones', () => {
    expect(withLatin.slice().sort()).toEqual(LATIN_KEYS.slice().sort())
    expect(LATIN_KEYS).toHaveLength(269) // games menu (2026-12-16): −5 (the General gacha's p1, p2 and the Standard gacha's p1–p3 left the catalogs);feedback to GitHub Discussions: +2 (`GitHub` in `tour.help.feedback`, `.feedbackAria`);#950: +1 (`Loop Studio` in `import.error.badNodeLabel`);#898: +2 (`Loop Studio` in `crash.title`, `recovery.didNotOpen.body`);#854: +1 (`Delete` in `inspector.hiddenByFilter`);#849: +1 (`Loop Studio` in `import.error.badEdgeFlow`);#830: +1 (`UTF-8`, `Excel`, `CSV` in `import.fileNotUtf8`);#834: +1 (`Graph JSON` in `autosave.replaceNote`);#835: +1 (`Loop Studio` in `pwa.textUnsaved`);#818 part C, review: +1 (`Loop Studio` in `storage.unfinished.body`);#818 part C: +5 (`Loop Studio` in `storage.delete.waiting`, `.waitingLong`, `.noLocks`, `.workUnmarked`, `storage.wait.body`);#782: +1 (panels.kinds.unitsUnread, `Esc`);#638: −2 (`canvas.frame.drawing`, `canvas.regionSelect.on`, `Esc`, removed with the phone rail's desktop-only buttons);#619 follow-up: +1 (content.problem.unknownKind, `Loop Studio`); the coffee roasting batch: +4 (its blurb and notes p1–p3, `kg`);#545: +1 (templates.group.gamesBlurb, `MMO`); timetable screens: +1 (timetable.import.file, `CSV`); About description: +1 (about.description, `Loop Studio`); #471 process example: +8; #471 view units: +1 (timeline.csv.shown, CSV); #471 desalination: +1 (help.examples.desalination.p2, the plant's units); #471 U1 stage 2: +3 (modules.promote.title.v4 / body.v4, `v4`; panels.kinds.unitsHint, `MW = 1000/h`); #471 (b): +2 (modules.promote.title.v3 / body.v3, `v3`); #471 Deploy 2: ±0 (playbar.diag.multiSupplyLoss / multiSupplyHeld carried `Loop Studio` until review 3 dropped the cause sentence); #420 item 3: +4 (recovery.body / newer / storageError.body, storage.switch.readFailed — `Loop Studio`); #420 follow-up: +1 (review.gate.invalidTarget, `Loop Studio`); #420 PR B: +1 (revision.export.unknownKind, `Loop Studio`); 2026-10: −20 (the 18 removed `whatsNew.*` lines and the two removed edge-type strings), +70 (the strings the redesign added, listed above); 0.28.3: +1 (Delete in one release-note line); 0.28.1: +1 (MMO in the note that the example left the Templates list); §ER19 Reverse: +1 (Loop Studio in the no-effect reason); 0.26.2: +2 (the `+N` of two release-note lines); 0.26.0: +1 (Loop Studio in one release-note line); issue #344 Step 3: +2 (Esc / Shift / Delete in the two bend hints), -1 (the edge note no longer names Monte Carlo); issue #344 Step 1: +1 (Alt / Ctrl / Mac in one 0.25.0 release-note line); issue #330 PR 3: +1 (the `+N` of one 0.24.0 release-note line); issue #330 PR 1: +1 (the `+N` of one 0.22.0 release-note line); issue #307: +2 (two 0.18.1 release-note lines); issue #308: +1 (one 0.18.2 release-note line); issue #325: +1 (one 0.19.0 release-note line)
  })

  it('the Latin vocabulary is exactly the declared one', () => {
    const seen = new Set<string>()
    for (const [, , v] of RUNTIME) for (const w of latinWords(v)) seen.add(w)
    const declared = new Set([...LATIN_GLOBAL, ...Object.keys(LATIN_KEY_SCOPED)])
    expect([...seen].sort()).toEqual([...declared].sort())
    expect(declared.size).toBe(89) // #830: +1 (utf); #471 process example: +7; #471 desalination: +2 (mld, m); #471 U1 stage 2: +3 (v4, mw, h); #471 (b): +1 (v3); 2026-10: −8 (the removed What's new and edge-type words above), +1 (erp); issue #344: +1 (px, the 0.25.0 release note); issue #344 Step 1: +1 (mac); issue #307: +3 (home, end, tab)
  })

  it('the groups are disjoint, and they add up', () => {
    // Otherwise a word could be quietly moved between groups, and the reason
    // it is allowed — which is the whole content of this list — would rot.
    const counts = LATIN_GROUPS.map(([, g]) => g.length)
    expect(counts).toEqual([16, 12, 11, 35, 12]) // #830: the file-format group +1 (utf); #471 desalination: the wire group +2 (mld, m); #471 U1 stage 2: the wire group +3 (v4, mw, h); #471 (b): the wire group +1 (v3); 2026-10: was [17, 11, 14, 24, 13]
    const all = LATIN_GROUPS.flatMap(([, g]) => g)
    expect(all).toHaveLength(LATIN_GLOBAL.size)
    for (const w of Object.keys(LATIN_KEY_SCOPED)) expect(LATIN_GLOBAL.has(w)).toBe(false)
  })

  it('a key-scoped word appears in exactly the keys that declare it', () => {
    for (const [word, keys] of Object.entries(LATIN_KEY_SCOPED)) {
      const actual = RUNTIME.filter(([, , v]) => latinWords(v).includes(word)).map(
        ([s, id]) => s + ':' + id,
      )
      expect(actual.sort(), word).toEqual(keys.slice().sort())
    }
  })

  it('and, behind that, every Latin word is in the English original of the same string', () => {
    // The SECONDARY contract. The two sets above say which words may appear at
    // all; this says they may only appear where English put them, so `Standard`
    // cannot drift from the gacha template into a tooltip that is already on
    // the key list for an unrelated reason.
    const bad: string[] = []
    for (const [surface, id, v] of RUNTIME) {
      const allowed = new Set(latinWords(englishFor(surface, id)))
      for (const w of latinWords(v)) if (!allowed.has(w)) bad.push(surface + ':' + id + ' — ' + w)
    }
    expect(bad).toEqual([])
  })

  it('the gacha mechanism names really are the English ones', () => {
    // `Pity` / `Hard pity` / `Pickup` stay English the way every other locale
    // keeps them; `drop` and `loot` are transliterated instead. Both are
    // consequences of the rule above, asserted here so the DECISION is visible.
    const g = tplTh['gacha-banner-zones']
    expect(g.pity_standard).toBe('Pity')
    expect(g.pity_pickup).toBe('Pity')
    expect(g.zone2_standard_hard_pity).toContain('Hard pity')
    expect(g.zone3_pickup_hard_pity).toContain('Hard pity')
    const mmo = tplTh['mmo-progression']
    expect(mmo.drop).toBe('ดรอป')
    expect(mmo.loot_feed).toContain('ลูท')
  })

  it('a value identical to its English original is on the declared list', () => {
    const identical = KEYS.filter((k) => EN[k] === TH[k]).sort()
    expect(identical).toEqual(
      [
        'dist.export.runsCsv',
        'dist.export.seriesCsv',
        'dist.export.summaryCsv',
        'export.graphJson.name',
        'export.workspaceJson.name',
        'help.contextual.hint.mc.name',
        'import.qs.mapping',
        'inspector.edge.flowParam.resolved',
        'inspector.edge.flowPlaceholder',
        'inspector.ends.summary', // §ER18: {from} → {to}
        'import.refresh.review.nameChange', // #843: {table} · {key}: {before} → {after}
        'inspector.expr.activatorPlaceholder',
        'inspector.expr.labelPlaceholder',
        'mc.title',
        'playbar.mc',
        'playbar.mc.progress',
        'playbar.mc.withNote',
        'playbar.phase.full', // {name} ({range}): punctuation around two arguments
        'regExpr.row.generic',
        // 2026-10 — the Gate panel's three number formats and the Run menu's
        // `Monte Carlo…`
        'rel.gate.chance',
        'rel.gate.chanceBelow',
        'rel.gate.weight',
        'workbench.run.mc',
        'timeline.csv',
        'tour.nav.position',
      ].sort(),
    )
  })
})

// ------------------------------------------------------------------ quotes
describe('the quotation mark is the Thai one', () => {
  const GUILLEMET = /[«»]/

  it('no runtime string carries a guillemet', () => {
    // `«…»` is the French / Russian mark `tr` uses. Thai punctuation does not
    // share it. Source COMMENTS that explain this are not runtime data and are
    // not read here — this walks the loaded values only.
    expect(RUNTIME.filter(([, , v]) => GUILLEMET.test(v)).map(([s, k]) => s + ':' + k)).toEqual([])
  })

  it('a label IS wrapped, so the check is not vacuous', () => {
    const wrapped = RUNTIME.filter(([, , v]) => /“[^”]*”/.test(v))
    expect(wrapped.length).toBeGreaterThan(10)
  })
})

// --------------------------------------------------- node kinds, 8 x 3 shape
describe('the eight node kinds name themselves the same way on every surface', () => {
  const KINDS = ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register'] as const

  it('palette, canvas and default label agree, kind by kind', () => {
    const mismatched: string[] = []
    for (const kind of KINDS) {
      const a = TH['palette.' + kind + '.name']
      const b = TH['canvas.nodeKind.' + kind]
      const c = TH['node.default.' + kind]
      if (!(a && b && c && a === b && b === c)) mismatched.push(kind + ': ' + [a, b, c].join(' | '))
    }
    expect(mismatched).toEqual([])
  })

  it('the eight names are distinct', () => {
    const names = KINDS.map((k) => TH['canvas.nodeKind.' + k])
    expect(new Set(names).size).toBe(KINDS.length)
  })
})

// ------------------------------------------------------------------ Drain
describe('Drain reads the same wherever English names it', () => {
  // The WORD is provisional (native review). What is pinned is that every
  // surface whose English original names Drain uses the SAME Thai term, so a
  // later rename moves all of them together.
  const DRAIN_KEYS = KEYS.filter((k) => /(^|[^A-Za-z])Drains?([^A-Za-z]|$)/.test(EN[k]))

  it('English names Drain in the keys this locale must keep in step', () => {
    expect(DRAIN_KEYS.sort()).toEqual(
      [
        'canvas.nodeKind.drain',
        'connect.refused.changeRouterSource', // 2026-10: the Connect tool's refusal
        'inspector.ends.reverse.reason.labelRouterSource',
        'inspector.labelTiming.warnSourceNotRouter',
        'node.default.drain',
        'palette.drain.name',
        'tour.desktop.pieces.body',
      ].sort(),
    )
  })

  it('all of them carry the one term', () => {
    const term = TH['canvas.nodeKind.drain']
    expect(term).toBeTruthy()
    expect(DRAIN_KEYS.filter((k) => !TH[k].includes(term))).toEqual([])
  })
})

// ------------------------------------------------------------------ Register
describe('Register is a calculated value, never `บันทึก`', () => {
  // `บันทึก` is both "a record" and "save", and save is already a BUTTON
  // (`author.save`, `export.workspace.confirm`). Using it for this node kind
  // would make the kind and an action the same word — and this node stores
  // nothing, which is the property the name has to carry.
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
    const term = TH['canvas.nodeKind.register']
    expect(REGISTER_KEYS.filter((k) => !TH[k].includes(term))).toEqual([])
  })

  it('`บันทึก` appears in none of them', () => {
    expect(REGISTER_KEYS.filter((k) => TH[k].includes('บันทึก'))).toEqual([])
  })

  it('the ban is scoped — `บันทึก` is correct Thai elsewhere', () => {
    // `author.save` and the autosave copy must stay free to use it.
    const elsewhere = KEYS.filter((k) => !REGISTER_KEYS.includes(k) && TH[k].includes('บันทึก'))
    expect(elsewhere.length).toBeGreaterThan(0)
  })
})

// ------------------------------------------------------------------ plural
describe('every plural block has exactly the `other` arm', () => {
  // `Intl.PluralRules('th')` declares ONE category. A stray `one {…}` would
  // still parse and still render — ICU would simply never select it — so only
  // a check on the SELECTORS can see it.
  //
  // The walk itself lives in `icuPlural.ts`, with its fixtures. What is pinned
  // HERE is that the walk actually reached this catalog: the block count is
  // compared per key against English and asserted as a total, so a guard that
  // stops seeing blocks fails loudly instead of passing over nothing.
  const PLURAL_KEYS = KEYS.filter((k) => /\{\s*\w+\s*,\s*plural\s*,/.test(EN[k]))

  it('the same keys carry a plural as in English', () => {
    const thPlural = KEYS.filter((k) => /\{\s*\w+\s*,\s*plural\s*,/.test(TH[k]))
    expect(thPlural.slice().sort()).toEqual(PLURAL_KEYS.slice().sort())
  })

  it('each key has exactly as many blocks as its English original', () => {
    const bad: string[] = []
    for (const k of PLURAL_KEYS) {
      const want = pluralBlocks(EN[k]).length
      const got = pluralBlocks(TH[k]).length
      if (got !== want) bad.push(k + ': en=' + want + ' th=' + got)
    }
    expect(bad).toEqual([])
  })

  it('the walk reaches 23 keys and 28 blocks', () => {
    // MEASURED. Four keys carry more than one block —
    // `import.status.counts` has three, `import.issueSummary`,
    // `import.summary` and (2026-10) `workbench.status.counts` two each — so
    // `blocks >= keys` would not have caught a walker that found only the
    // first block of a multi-block message.
    expect(PLURAL_KEYS).toHaveLength(23) // #843: +2 (`import.refresh.review.namesChanged`, `.namesKept`)
    expect(PLURAL_KEYS.reduce((n, k) => n + pluralBlocks(TH[k]).length, 0)).toBe(28)
    expect(PLURAL_KEYS.filter((k) => pluralBlocks(TH[k]).length > 1)).toHaveLength(4)
  })

  it('each block selects only `other`, and every arm keeps `#`', () => {
    const bad: string[] = []
    for (const k of PLURAL_KEYS) {
      for (const block of pluralBlocks(TH[k])) {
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
    const pr = new Intl.PluralRules('th-TH')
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

  it('the parser messages say `ตำแหน่งอักขระ` and never `คอลัมน์`', () => {
    for (const k of PARSER_KEYS) {
      expect(TH[k], k).toContain('ตำแหน่งอักขระ')
      expect(TH[k].includes('คอลัมน์'), k).toBe(false)
    }
  })

  it('the table messages say `คอลัมน์` and never `ตำแหน่งอักขระ`', () => {
    for (const k of TABLE_KEYS) {
      expect(TH[k], k).toContain('คอลัมน์')
      expect(TH[k].includes('ตำแหน่งอักขระ'), k).toBe(false)
    }
  })
})

// --------------------------------------------------- external product strings
// docs/localization.md §L2.19 — `import.qs.sources.sheets` quotes the Google
// Sheets DOWNLOAD menu so a reader can find it, so the wording tracks the
// product rather than our own judgement.
//
// This pins the Thai CSV label observed in the Google Sheets product UI,
// verified 2026-09-27. The catalog had shipped the dictionary term
// `เครื่องหมายจุลภาค`, taken from Google's public Thai help; the product showed
// the loanword `คอมมา`. The dictionary word reads more "correct", which is
// exactly why a key-level pin is needed rather than a vocabulary rule — a
// later reviewer polishing the Thai would otherwise restore it.
//
// If Google rewords the menu, this test is the place that says so: re-verify
// against the product UI and update both, rather than editing from help pages.
describe('th copy — the quoted Google Sheets menu', () => {
  it('names the .csv item the way the product does, not the way a dictionary does', () => {
    const v = TH['import.qs.sources.sheets']!
    expect(v).toContain('ค่าที่คั่นด้วยคอมมา (.csv)')
    expect(v.includes('เครื่องหมายจุลภาค'), 'the dictionary term is not what Sheets shows').toBe(false)
  })

  it('keeps the first two menu levels the product uses', () => {
    const v = TH['import.qs.sources.sheets']!
    expect(v).toContain('ไฟล์')
    expect(v).toContain('ดาวน์โหลด')
  })
})
