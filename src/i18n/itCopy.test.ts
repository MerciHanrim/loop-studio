// docs/localization.md §L2.22 — the Italian copy contract.
//
// WHY THIS FILE HAS A DIFFERENT SHAPE FROM `viCopy.test.ts`.
//
// Vietnamese was the first Latin-script locale, and its guard declared every
// ASCII word the translation keeps — workable there because Vietnamese is
// diacritic-dense, so a pure-ASCII run is unusual enough to enumerate (688
// words, scoped to a declared vocabulary).
//
// Italian is written almost entirely in ASCII. MEASURED on this catalog: 1,292
// distinct ASCII words. Declaring them would mean declaring the language, and
// a guard that lists the whole vocabulary asserts nothing.
//
// The shape that DOES work between two Latin languages is a per-key WORD
// INTERSECTION with the English source. A word that survives translation
// completely unchanged is one of four things — a proper noun, a unit or format
// token, a deliberate loanword, or an untranslated leak — and the first three
// are finite and declarable while the fourth is the defect. MEASURED before
// this file was written: 78 distinct words over 340 (word, key) pairs, which
// is a set a reader can actually check.
//
// The whole-value contract from the Vietnamese arc is kept as-is: an exact
// key-AND-value set of everything identical to English. A COUNT would hide a
// swap; the pairs do not.
//
// And the vacuity lesson is kept too. The module label overlay had no English
// side — English is canonical and has no overlay — so a naive English side
// silently became `''` for the 19 module labels and every comparison against
// it passed while looking at nothing. The modules were removed in v0.29.0, but
// every row here still asserts its English side is non-empty BEFORE comparing.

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
import en from './locales/en'
import itCat from './locales/it'
import { it as itTpl, itFrames } from './templateLabels/it'

const EN = en as unknown as Record<string, string>
const IT = itCat as unknown as Record<string, string>
const KEYS = Object.keys(EN)

type GraphDocLike = {
  nodes?: { id: string; data?: { label?: string } }[]
  frames?: { id: string; label?: string }[]
}

const TEMPLATES: ReadonlyArray<readonly [string, GraphDocLike]> = [
  ['equilibrium', equilibriumDoc as GraphDocLike],
  ['deadlock', deadlockDoc as GraphDocLike],
  ['coffee-roastery', coffeeRoasteryDoc as GraphDocLike],
  ['mmo-progression', mmoProgressionDoc as GraphDocLike],
  ['gacha-banner-zones', gachaBannerZonesDoc as GraphDocLike],
  // 2026-10 — the three gacha Templates added with the workbench redesign
  ['gacha-general', gachaGeneralDoc as GraphDocLike],
  ['gacha-standard', gachaStandardDoc as GraphDocLike],
  ['gacha-pickup', gachaPickupDoc as GraphDocLike],
  // #623 — the two Templates the list had missed: every Template the app offers is read
  ['desalination', desalinationDoc as GraphDocLike],
  ['coffee-roasting-batch', coffeeRoastingBatchDoc as GraphDocLike],
]
// (the bundled modules `buffered-step` / `reward-split` and their label
// overlay were removed in v0.29.0 — File ▸ Save / Insert saved structure
// replaced them — so the module surface is gone)

type Row = { surface: string; key: string; en: string; it: string }

/** Every runtime string the reader can see, with BOTH sides. */
const RUNTIME: Row[] = []
for (const k of KEYS) RUNTIME.push({ surface: 'catalog', key: k, en: EN[k]!, it: IT[k]! })
for (const [t, g] of TEMPLATES) {
  for (const n of g.nodes ?? []) {
    const label = n.data?.label
    if (label && itTpl[t]?.[n.id]) RUNTIME.push({ surface: `template/${t}`, key: n.id, en: label, it: itTpl[t]![n.id]! })
  }
  for (const fr of g.frames ?? []) {
    if (fr.label && itFrames[t]?.[fr.id]) RUNTIME.push({ surface: `frame/${t}`, key: fr.id, en: fr.label, it: itFrames[t]![fr.id]! })
  }
}

// ---------------------------------------------------------------- tokenizer
/** Drop ICU MACHINERY but keep ICU TEXT: the argument header (`{n, plural,`),
 *  the arm selectors (`one {`, `many {`, `=0 {`), the `#` placeholder and the
 *  plain `{slot}` references all go; the words inside the arms stay, because
 *  they are what the reader sees. */
function stripIcu(s: string): string {
  return s
    .replace(/\{\s*[\w.]+\s*,\s*(?:plural|selectordinal|select|number|date|time)\s*,/g, ' ')
    .replace(/(?:^|[\s{}])(?:zero|one|two|few|many|other|=\d+)\s*\{/g, ' ')
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/[{}#]/g, ' ')
}

const wordsOf = (s: string): Set<string> =>
  new Set([...stripIcu(s).matchAll(/[\p{L}\p{M}][\p{L}\p{M}\p{N}_]*/gu)].map((m) => m[0].toLowerCase()))

/** Two-letter-or-shorter function words and articles that are the same string
 *  in both languages by coincidence, never by translation. Excluded from the
 *  intersection because they carry no evidence either way. */
const NEUTRAL = new Set([
  'a', 'e', 'i', 'o', 'in', 'la', 'le', 'il', 'di', 'da', 'un', 'no', 'non', 'per', 'con', 'al',
  'and', 'the', 'to', 'of', 'on', 'is', 'it', 'as', 'or', 'an', 'at', 'by', 'be', 'so',
])

// ------------------------------------------------- what survives, and why
/** Every word that appears UNCHANGED on both sides of a translated string,
 *  with the reason it is allowed to. Exhaustive: a word not listed here fails.
 *
 *  Grouped so the reasons stay legible, and the groups are asserted disjoint
 *  so a word cannot be quietly justified twice. */
const SURVIVING: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['product and company names, never translated', [
    'loop', 'studio', 'github', 'google', 'sheets', 'excel', 'numbers', 'machinations', 'io', 'alex',
    'mac', // the frame-move hint (issue #344)
  ]],
  ['file formats, units and metric tokens', [
    'csv', 'tsv', 'json', 'xlsx', 'kg', 'xp', 'p10', 'p50', 'p90', 'montecarloresult', 'utf', // utf — #830: `UTF-8` in `import.fileNotUtf8`
    'v1', 'v2', 'v3', 'g1', 'mc', 'id', 'min', 'max', 'mmo', // v3 — #471 (b): the kinds-model consent dialog
    'm³', 'kwh', // #471 desalination example: the cubic metre and the energy unit
    'post', 'membrane', 'dose', // #471 process example: Italian words too (post-trattamento, le membrane, la dose)
    'schunke', 'et', // #471 process example: the citation in the note
    'v4', 'mw', // #471 U1 stage 2: the units-model consent dialog, and the rate-unit example `MW = 1000/h` of the unit-list hint
    'erp', // 2026-10 — the Coffee roastery's example note
  ]],
  ['Monte Carlo — an Italian place name to begin with', ['monte', 'carlo']],
  ['an Italian word English shares, in the coffee roasting batch', ['gas']],
  // (`px`, `home`, `tab`, `windows`, `iphone`, `copyright` and `buffer` fired
  // only in the What's new notes and the module blurbs, both removed in v0.29.0)
  ['keyboard keys, as the OS prints them', ['ctrl', 'cmd', 'esc', 'alt', 'backspace']],
  ['loanwords Italian genuinely uses for these things', [
    'file', 'link', 'browser', 'desktop', 'server', 'offline', 'online', 'app', 'menu',
    'budget', 'benchmark', 'web', 'account', 'digest', 'repository', 'formula',
    'base', 'seed', 'item', 'drop',
  ]],
  ['gacha vocabulary kept in English — §L2.22 open item 4', [
    'pity', 'hard', 'pickup', 'premium', 'standard', 'banner', 'gacha', 'roll', 'lv',
    'ssr', 'sr',
    'pull', // 2026-10 — the gacha example notes write `pull` on both sides
  ]],
  ['canonical `resourceType` tokens, listed verbatim in a placeholder', [
    'gold', 'energy', 'player',
  ]],
  ['cognates that are the correct Italian word, not a leak', [
    'america',
  ]],
  // 2026-10 — `come` (Italian "as") in the Coffee roastery's example note,
  // spelled like an unrelated English word in the same source sentence
  ['Italian words that only look like an English word', ['come']],
  // issue #297 - the storage gate and the Storage and privacy area: `computer`
  // and `privacy` are the words Italian uses, `area` is Italian, Chrome and
  // HTML are names
  ['the storage gate (issue #297)', ['computer', 'privacy', 'area', 'chrome', 'html']],
  // issue #300 - password protection for share links: `password` is the word
  // Italian uses, HTTPS is a protocol name
  ['password protection for share links (issue #300)', ['password', 'https']],
  // issue #301 - the licence view: `open source`, `software` and `copyright`
  // are the words Italian uses for these things
  ['the third-party licence view (issue #301)', ['open', 'source', 'software']],
]

const DECLARED = new Set(SURVIVING.flatMap(([, ws]) => ws))

// ------------------------------------------------ identical to English
/** EXACT key AND value. A count would hide a swap between two rows; the pairs
 *  do not. MEASURED, then pinned. */
const IDENTICAL_TO_EN: ReadonlyArray<readonly [string, string]> = [
  ['catalog toolbar.buildTitle', 'Loop Studio v{version} · build {sha}'],
  ['catalog toolbar.file.button', 'File'],
  ['catalog toolbar.file.menuLabel', 'File'],
  ['catalog theme.auto', 'Auto'],
  ['catalog theme.option.system', 'Auto'],
  ['catalog playbar.seed', 'Seed'], // 2026-10: English capitalised it (`seed` → `Seed`)
  ['catalog playbar.mc', 'Monte Carlo'],
  ['catalog playbar.mc.withNote', 'Monte Carlo · {note}'],
  ['catalog playbar.phase.full', '{name} ({range})'], // punctuation around two arguments
  ['catalog playbar.mc.progress', 'Monte Carlo {pct}%'],
  ['catalog timeline.csv', 'CSV'],
  ['catalog revChip.rev', 'rev {id}'],
  ['catalog mc.title', 'Monte Carlo'],
  ['catalog review.field.base', 'base'],
  ['catalog share.protect.password', 'Password'], // issue #300: the Italian word
  ['catalog dist.seed', 'seed'],
  ['catalog tour.nav.position', '{n} / {total}'],
  // issue #308 - the step announcement, worded with the same full stops
  ['catalog tour.nav.announce', '{n} / {total}. {title}. {body}'],
  ['catalog help.contextual.hint.mc.name', 'Monte Carlo'],
  ['catalog canvas.frame.areaName', 'Area {n}'],
  ['catalog inspector.edge.flowPlaceholder', '1, all, 2D6, 1-3, 25%'],
  ['catalog inspector.edge.flowParam.resolved', '= {value}'],
  ['catalog inspector.ends.summary', '{from} → {to}'], // §ER18: the Ends group's summary, two names and an arrow
  ['catalog import.refresh.review.nameChange', '{table} · {key}: {before} → {after}'], // #843: four names around a separator and an arrow
  ['catalog inspector.expr.activatorPlaceholder', '>= 5'],
  ['catalog inspector.expr.labelPlaceholder', '+1   ·   -2   ·   =S'],
  ['catalog regExpr.row.generic', '— {code}'],
  ['catalog import.qs.mapping', 'item_id: {key} · item_name: {label} · price: {number} · drop_rate: {number}'],
  // 2026-10 — the workbench redesign: the Gate panel's three number formats,
  // the Run menu's Monte Carlo item and the zoom control (`Zoom` is the word
  // Italian uses)
  ['catalog rel.gate.weight', '{w, number}'],
  ['catalog rel.gate.chance', '{chance, number, ::percent .#}'],
  ['catalog rel.gate.chanceBelow', '< {min, number, ::percent .#}'],
  ['catalog workbench.run.mc', 'Monte Carlo…'],
  ['catalog workbench.zoom.level', 'Zoom'],
  ['template/mmo-progression xp', 'XP'],
  ['template/gacha-banner-zones roll_gate_free', 'Roll'],
  ['template/gacha-banner-zones ssr_hit_free', 'SSR'],
  ['template/gacha-banner-zones sr_hit_free', 'SR'],
  ['template/gacha-banner-zones r_hit_free', 'R'],
  ['template/gacha-banner-zones roll_gate_standard', 'Roll'],
  ['template/gacha-banner-zones ssr_hit_standard', 'SSR'],
  ['template/gacha-banner-zones sr_hit_standard', 'SR'],
  ['template/gacha-banner-zones r_hit_standard', 'R'],
  ['template/gacha-banner-zones pity_standard', 'Pity'],
  ['template/gacha-banner-zones pity_pickup', 'Pity'],
  ['template/gacha-banner-zones sr_hit_pickup', 'SR'],
  ['template/gacha-banner-zones r_hit_pickup', 'R'],
  ['frame/gacha-banner-zones zone_standard', 'Premium Standard'],
  ['frame/gacha-banner-zones zone_pickup', 'Premium Pickup'],
  // 2026-10 — the same kept gacha terms in the three new gacha Templates
  ['template/gacha-general roll', 'Roll'],
  ['template/gacha-standard roll', 'Roll'],
  ['template/gacha-standard pity', 'Pity'],
  ['template/gacha-pickup roll', 'Roll'],
  ['template/gacha-pickup pity', 'Pity'],
]

// ------------------------------------------------------------------ shape
describe('it copy — the surfaces exist and are complete', () => {
  it('has exactly the base key set', () => {
    expect(KEYS).toHaveLength(1671) /* games menu (2026-12-16): −6 (the General and Standard gacha notes);#937: +1 (`workbench.edit.selectAll`);#898 step 2: +3 (`panelError.line`, `.notice`, `.notice.temporary`);#950: +1 (`import.error.badNodeLabel`);#904: +1 (`rel.gate.runRefused`);#901: +3 (`playbar.diag.runStoppedZeroRate`, `.runStoppedNoReason`, `.runShortNoReason`);#898: +12 (`crash.*` ×10, `recovery.didNotOpen.title` / `.body`);#857: +1 (`review.hunk.kindSplit`);#876: +1 (`import.error.badEdge`);#872: +1 (`review.class.alreadyHeld`);#871: +2 (`review.hunk.needsNode`, `.missingNode`);#869: +4 (`playbar.diag.rangeExceeded`, `.rangeExceededLine`, `.stepFailed`, `timeline.outOfRange`);#863: +1 (`dist.settingsDiffer`);#895: +4 (a negative Parameter as a flow: `playbar.refused.flow.negativeParam`; the Gate panel when a line out of it refuses the run: `rel.gate.refused`, `.refusedRow`, `.edgeRefused`);#856: +3 (a flow the run cannot read: `playbar.refused.flow.plain`, `.unread`, `.negative`);#855: +9 (the proposal's imported tables: `review.diff.dataImports`, `review.err.needsTables`, `review.hunk.dataImportsTitle`, `.dataImportsBrings`, `.dataImportsChanges`, `.dataImportsRemoves`, `review.hunk.needsTable`; the import wizard: `import.review.unlinkedSameName`, `.unlinkedKeyOnly`);#854: +1 (`inspector.hiddenByFilter`);#890 review: +6 (over both limits: `overLimit.prompt.both.file`, `.both.link`, `recovery.overLimit.both.body`, `.both.open`, `.both.confirm.title`, `.both.confirm.body`);#853: +16 (the row limit: `import.refresh.review.rowLimit`, `.rowLimitAdds`, `.rowLimitMissing`, `.rowLimitReferenced`, `import.refresh.commitError.row-limit`, and eleven over-limit read keys: `overLimit.prompt.rows.file` / `.link`, `overLimit.rows.line`, `recovery.overLimit.rows`, `.rows.title`, `.rows.body`, `.rows.open`, `.rows.confirm.title`, `.rows.confirm.body`, `.rowParameters`, `.rowParametersNote`);#843: +4 (`import.refresh.review.namesChanged`, `.namesKept`, `.namesList`, `.nameChange`);#849: +1 (`import.error.badEdgeFlow`);#831: +2 (`import.refresh.columnEvents.storedColumn`, `.incomingOption`);#830: +1 (`import.fileNotUtf8`);#834: +4 (`autosave.replaceNote`, `toolbar.newGraph.confirmUnsaved`, `import.replace.confirmUnsaved`, `templates.replace.confirmUnsaved`);#835: +2 (`pwa.textUnsaved`, `pwa.unsaved.body`);#823 review, third list: +6 (`recovery.overLimit.references`, `overLimit.reference.line`, `overLimit.references.note`, `import.refresh.missingRefs`, `.missingRef.line`, `import.issue.missing-foreign-key-table`);#823 review: +1 (`recovery.overLimit.changed`);#823 read side: +14 (`recovery.overLimit.*`, `overLimit.prompt.*`, `import.refresh.orphans`, `.orphansNote`);#823: +1 (`import.issue.document-table-limit-exceeded`);#818 part C, review: +2 (`storage.unfinished.title`, `.body`);#818 part C: +7 (`storage.delete.waiting`, `.waitingLong`, `.keepWaiting`, `.noLocks`, `.workUnmarked`, `storage.wait.title`, `storage.wait.body`);#818: +11 (`autosave.failed.changed`, `autosave.failed.removed`, nine `autosave.changed.*`);#782: +1 (`panels.kinds.unitsUnread`);#795 refresh step: +3 (`autosave.failed.refreshQuota`, `import.refresh.storageShort`, `import.refresh.refreshAnyway`);#795 step 2: +2 (`autosave.failed.importQuota`, `import.review.storageShort`);#795: +1 (`autosave.earlierUnsaved`);#645: −6 (`inspector.legacy.*` ×3, `enum.stateMode.*` ×3, the retired node mode's Convert), +1 (`import.error.badStateMode`);#644: −1 (`templates.button`, the Templates button nothing mounted);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −6 (the phone rail's desktop-only buttons: `canvas.filter.open`, `canvas.panMode.on` / `.off` / `.rowLabel`, `canvas.regionSelect.on`, `canvas.frame.drawing`);#619 follow-up: +12 (`content.problem.*` ×10, `revision.export.refused`, `import.commitError.openDiagram`); #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 (`templates.coffeeRoastingBatch.name` / `blurb`, `help.examples.coffeeRoastingBatch.p1`–`p4`); #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 (help.examples.desalination.p4 to p6); #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination Template: +5 (templates.desalination.name / blurb, help.examples.desalination.p1–p3); #471 U1 stage 2: +25 (kinds.finding.outOfRange,inspector.field.authoredUnit, inspector.unit.* ×7, panels.kinds.units / unitsFor / unitsHint, panels.time.* ×11, modules.promote.title.v4 / body.v4); #471 (b): +24 (panels.kinds.* ×12, panels.empty.kinds, kinds.finding.* ×8, modules.promote.title.v3 / body.v3, playbar.refused.kinds); #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1 (inspector.icon.name.cash); follow-up 1: +2 (inspector.icon.name.rain-cloud / recycling); #478: +18 (inspector.icon.title / none / group.* ×2 / name.* ×14); #477: +13 (node.gate.state.* ×5, node.gate.why.* ×7, node.gate.moved); #471 Deploy 2: +5 (playbar.refused, playbar.refused.show, inspector.refused.splitRejoin, playbar.diag.multiSupplyLoss / multiSupplyHeld); #423 B: +2 (storage.delete.allFailed, import.fileReadFailed); #420 item 3: +23 (review round 2 added recovery.changedTitle / nowReadable / nowGone; review round 1 added recovery.changed); +19 (recovery.*, autosave.failed.held, storage.switch.unreadable / readFailed); #420 follow-up: +4 (review.gate.invalidTarget / invalidContent, review.openDoc.replace.title / body); #420 PR B: +2 (revision.export.unknownKind / invalidContent); #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.button / menuLabel, the removed SettingsMenu); #392: +1 (import.error.badNode); 2026-10 restore: +16 (the `language.*` names of the restored locales); 0.29.0 workbench redesign: +158 −148 (docs/localization.md §L2.0a); 0.28.4: +3 (the three release-note lines); 0.28.3: +4 (the four release-note lines); 0.28.2: +3 (the three release-note lines); 0.28.1: +4 (the four release-note lines); 0.28.0: +3 (the three release-note lines); §ER19 Reverse: +13 (inspector.ends.reverse.*); §ER18 grips: +2 (inspector.ends.noGrip.source / target); 0.27.0: +3 (the three release-note lines); the connection Ends group (docs/edge-routing.md §ER18): +24 (inspector.ends.*, canvas.endGrip.source / target); 0.26.2: +4 (the four release-note lines); 0.26.0: +5 (the five release-note lines); the node structure: +1 (inspector.field.currentAmount, the Pool's read-only current amount); issue #344: +2 (the 0.25.0 release note is five lines, was three); issue #344 Step 3: +9 (the connection shape and bend-point strings and the keyboard bend notice); issue #344 Step 1: +3 (three 0.25.0 release-note lines); issue #344 Step 1: +1 (canvas.tidy, the Tidy to grid rail button); issue #330 PR 3: +3 (three 0.24.0 release-note lines); issue #330 PR 3: +9 (the phone Playback speed sheet); issue #330 PR 2: +3 (three 0.23.0 release-note lines); issue #330 PR 1: +5 (five 0.22.0 release-note lines); issue #301 decision 1: +4 (share.unavailable and the three 0.17.1 release-note lines); the session chip: +3 (the three 0.17.2 release-note lines); the licence screen: +12 (nine strings of the view and the three 0.18.0 release-note lines); the menu keyboard: +3 (the three 0.18.1 release-note lines); the tour announcement: +4 (tour.nav.announce and the three 0.18.2 release-note lines); the flow colour: +20 (the sixteen strings of the Colour section and the four 0.19.0 release-note lines); the flow colour views: +4 (the four 0.20.0 release-note lines); compact nodes: +3 (the three 0.21.0 release-note lines); Focus dimming: +3 (the three 0.21.1 release-note lines); value rows: +3 (the three 0.21.2 release-note lines); the edit lock: +4 (canvas.lock.name, its fixed accessible name, and the three 0.21.3 release-note lines); the locked rail and the phone search: +4 (the four 0.21.4 release-note lines)
    expect(Object.keys(IT).sort()).toEqual([...KEYS].sort())
  })

  it('covers all three runtime surfaces, at the measured sizes', () => {
    const per: Record<string, number> = {}
    for (const r of RUNTIME) per[r.surface.split('/')[0]!] = (per[r.surface.split('/')[0]!] ?? 0) + 1
    // 2026-10 — the five older Templates are still 196 labels and 7 frames; the
    // three new gacha Templates add 17 + 21 + 31 labels and 0 + 1 + 2 frames;
    // the 19 module labels left with the modules (v0.29.0)
    expect(per).toEqual({ catalog: 1671, template: 319, frame: 19 }) // games menu: catalog −6;#937: catalog +1;#898 step 2: catalog +3;#950: catalog +1;#904: catalog +1;#901: catalog +3;#898: catalog +12;#857: catalog +1;#876: catalog +1;#872: catalog +1;#871: catalog +2;#869: catalog +4;#863: catalog +1;#895: catalog +4;#856: catalog +3;#855: catalog +9;#854: catalog +1;#890 review: catalog +6;#853: catalog +16;#843: catalog +4;#849: catalog +1;#831: catalog +2;#830: catalog +1;#834: catalog +4;#835: catalog +2;#823 review, third list: catalog +6;#823 review: catalog +1;#823 read side: catalog +14;#823: catalog +1;#818 part C, review: catalog +2;#818 part C: catalog +7;#818: catalog +11;#782: catalog +1;#795 refresh step: catalog +3;#795 step 2: catalog +2;#795: catalog +1 (`autosave.earlierUnsaved`);#645: catalog −6 +1;#644: catalog −1 (`templates.button`);#610: catalog +1 (`tour.desktop.inspector.bodyFolded`);#638: catalog −6 (the phone rail's desktop-only buttons);#623: +54 template labels and +9 frames, the desalination and coffee-roasting-batch Templates the list had missed; #619 follow-up: +12; #615: +1 `inspector.number.finiteHint`; moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 catalog; run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 desalination: +5; #471 U1 stage 2: +25; #471 (b): +24; #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1; follow-up 1: +2; #478: +18; #477: +13; #471 Deploy 2: +5; #423 B: +2; #420 item 3: +23; #420 follow-up: +4; #420 PR B: +2; #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.*); #392: +1 (import.error.badNode)
    expect(RUNTIME).toHaveLength(2009) /* games menu: −6 catalog;#937: +1 catalog;#898 step 2: +3 catalog;#950: +1 catalog;#904: +1 catalog;#901: +3 catalog;#898: +12 catalog;#857: +1 catalog;#876: +1 catalog;#872: +1 catalog;#871: +2 catalog;#869: +4 catalog;#863: +1 catalog;#895: +4 catalog;#856: +3 catalog;#855: +9 catalog;#854: +1 catalog;#890 review: +6 catalog;#853: +16 catalog;#843: +4 catalog;#849: +1 catalog;#831: +2 catalog;#830: +1 catalog;#834: +4 catalog;#835: +2 catalog;#823 review, third list: +6 catalog keys; */ /* #823 review: +1 catalog key; */ /* #823 read side: +14 catalog keys; */ /* #823: +1 catalog key; */ /* #818 part C, review: +2 catalog keys; */ /* #818 part C: +7 catalog keys; */ /* #818: +11 catalog keys; */ /* #782: +1 catalog key (`panels.kinds.unitsUnread`); */ /* #795 refresh step: +3 catalog keys; */ /* #795 step 2: +2 catalog keys; */ /* #795: +1 catalog key (`autosave.earlierUnsaved`); */ /* #645: −6 +1 catalog keys; */ /* #644: −1 catalog key (`templates.button`); */ /* #610: +1 catalog key (`tour.desktop.inspector.bodyFolded`); */ /*#638: −6 catalog keys (the phone rail's desktop-only buttons); */ /* #623: +63, the two Templates' labels and frames; */ /* #619 follow-up: +12; #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (§MV5b): +4; the check-needed mark: +8; #558 base unit: +2; #558: +10; the revision review of phases: +7; run phases: +5;the coffee roasting batch: +6; #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 catalog; #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination: +5; #471 U1 stage 2: +25; #471 (b): +24; #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1; follow-up 1: +2; #478: +18; #477: +13 (node.gate.*); #471 Deploy 2: +5; #423 B: +2; #420 item 3: +23; #420 follow-up: +4; #420 PR B: +2; #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title)
  })

  it('EVERY row has a non-empty ENGLISH side — the vacuity guard', () => {
    // An overlay with no English side (as the removed module overlay was)
    // silently becomes '' and every comparison below passes over nothing.
    // The Vietnamese arc shipped that bug with green shape assertions.
    const empty = RUNTIME.filter((r) => !r.en.trim()).map((r) => `${r.surface} ${r.key}`)
    expect(empty, 'a row with no English side compares against nothing').toEqual([])
  })

  it('EVERY row has a non-empty Italian side', () => {
    const empty = RUNTIME.filter((r) => !r.it.trim()).map((r) => `${r.surface} ${r.key}`)
    expect(empty).toEqual([])
  })
})

// -------------------------------------------------------------------- NFC
describe('it copy — normalisation', () => {
  it('every runtime string is NFC, on all three surfaces', () => {
    const bad = RUNTIME.filter((r) => r.it.normalize('NFC') !== r.it).map((r) => `${r.surface} ${r.key}`)
    expect(bad, 'Italian accents must be precomposed').toEqual([])
  })

  it('uses the typographic apostrophe, never the ASCII one, in prose', () => {
    // Italian elides constantly (`l'espressione`), so the apostrophe shows up
    // in roughly a third of the catalog. Mixing U+2019 and U+0027 would be
    // visible in the product, so it is pinned rather than left to chance.
    const bad = RUNTIME.filter((r) => /\w'\w/.test(r.it)).map((r) => `${r.surface} ${r.key}: ${r.it}`)
    expect(bad, 'use U+2019, not U+0027').toEqual([])
  })
})

// ----------------------------------------------------------------- plural
describe('it copy — the three-arm plural', () => {
  const plurals = RUNTIME.filter((r) => r.it.includes(', plural,'))

  it('the catalog actually has plural messages to check', () => {
    expect(plurals.length).toBeGreaterThan(10)
  })

  it('every plural message writes one, many AND other — never English two-arm', () => {
    // `Intl.PluralRules('it').resolvedOptions().pluralCategories` is
    // ['one','many','other']. `many` selects a non-zero integer multiple of
    // 1,000,000 and nothing else, so it is unreachable through this product's
    // own limits — but a missing arm is a silent fallthrough, and the English
    // source has no `many` at all, so copying its shape is the likely mistake.
    const missing: string[] = []
    for (const r of plurals) {
      for (const arm of [' one {', ' many {', ' other {']) {
        if (!r.it.includes(arm)) missing.push(`${r.surface} ${r.key}: no${arm.trim()} arm`)
      }
    }
    expect(missing).toEqual([])
  })

  it('the declared categories are exactly what Intl says', () => {
    expect([...new Intl.PluralRules('it').resolvedOptions().pluralCategories].sort()).toEqual([
      'many', 'one', 'other',
    ])
  })

  it('`many` fires where it was measured to, through Intl itself', () => {
    const pr = new Intl.PluralRules('it')
    expect(pr.select(1)).toBe('one')
    expect(pr.select(0)).toBe('other')
    expect(pr.select(999_999)).toBe('other')
    expect(pr.select(1_000_000)).toBe('many')
    expect(pr.select(1_000_001)).toBe('other')
    expect(pr.select(2_000_000)).toBe('many')
  })
})

// --------------------------------------------------- identical to English
describe('it copy — what is identical to English, exactly', () => {
  const actual = RUNTIME.filter((r) => r.en === r.it).map((r) => [`${r.surface} ${r.key}`, r.it] as const)

  it('is exactly the declared key/value set', () => {
    expect([...actual].sort()).toEqual([...IDENTICAL_TO_EN].sort())
  })

  // issue #308: 39 -> 40 (tour.nav.announce)
  it('the declared set is what it claims — 52 pairs, no duplicate key', () => {
    expect(IDENTICAL_TO_EN).toHaveLength(53) // #843: +1 (import.refresh.review.nameChange); run phases: +1 (playbar.phase.full); 2026-10: +10 (five catalog keys, five gacha Template labels); §ER18: +1 (inspector.ends.summary)
    expect(new Set(IDENTICAL_TO_EN.map(([k]) => k)).size).toBe(53)
  })
})

// ---------------------------------------------- the word intersection
describe('it copy — every word that survives EN → IT unchanged is declared', () => {
  const surviving = new Map<string, string[]>()
  for (const r of RUNTIME) {
    if (r.en === r.it) continue // covered by its own contract above
    const ew = wordsOf(r.en)
    for (const w of wordsOf(r.it)) {
      if (!ew.has(w) || NEUTRAL.has(w) || w.length < 2) continue
      if (!surviving.has(w)) surviving.set(w, [])
      surviving.get(w)!.push(`${r.surface} ${r.key}`)
    }
  }

  it('the intersection is non-empty — the tokenizer is doing something', () => {
    expect(surviving.size).toBeGreaterThan(20)
  })

  it('no word survives that is not declared with a reason', () => {
    const undeclared = [...surviving.entries()]
      .filter(([w]) => !DECLARED.has(w))
      .map(([w, keys]) => `${w} (${keys.length}) e.g. ${keys[0]}`)
    expect(undeclared, 'an undeclared survivor is an untranslated English word').toEqual([])
  })

  it('no declared word is dead — every one is actually load-bearing', () => {
    const dead = [...DECLARED].filter((w) => !surviving.has(w))
    expect(dead, 'a declared word that never fires is stale').toEqual([])
  })

  it('the reason groups are disjoint, so nothing is justified twice', () => {
    const seen = new Set<string>()
    const dupes: string[] = []
    for (const [, ws] of SURVIVING) {
      for (const w of ws) {
        if (seen.has(w)) dupes.push(w)
        seen.add(w)
      }
    }
    expect(dupes).toEqual([])
  })
})

// --------------------------------------------------------------- glossary
describe('it copy — one Italian word per concept, across all three surfaces', () => {
  /** [English concept, how it appears in English, the ONE Italian word]. The
   *  Italian side is a STEM where the word inflects, as `Parametr` always was:
   *  the 2026-10 strings are the first to use the plurals `Ripartitori`,
   *  `Convertitori` and `Valori calcolati`. */
  const GLOSSARY: ReadonlyArray<readonly [string, RegExp, string | RegExp]> = [
    ['Pool', /(^|[^A-Za-z])Pools?([^A-Za-z]|$)/, 'Serbatoi'],
    ['Source (the node kind)', /(^|[^A-Za-z])Source([^A-Za-z]|$)/, 'Sorgente'],
    ['Drain', /(^|[^A-Za-z])Drains?([^A-Za-z]|$)/, 'Scarico'],
    ['Gate', /(^|[^A-Za-z])Gates?([^A-Za-z]|$)/, 'Ripartitor'],
    ['Converter', /(^|[^A-Za-z])Converters?([^A-Za-z]|$)/, 'Convertitor'],
    ['Parameter', /(^|[^A-Za-z])Parameters?([^A-Za-z]|$)/, 'Parametr'],
    ['Register', /(^|[^A-Za-z])Registers?([^A-Za-z]|$)/, /valor[ei] calcolat[oi]/i],
  ]

  for (const [concept, enRe, itWord] of GLOSSARY) {
    it(`${concept} is always "${itWord}"`, () => {
      const has = (s: string) =>
        typeof itWord === 'string' ? s.toLowerCase().includes(itWord.toLowerCase()) : itWord.test(s)
      const missing = RUNTIME.filter((r) => enRe.test(r.en))
        .filter((r) => !has(r.it))
        .map((r) => `${r.surface} ${r.key}: ${r.it}`)
      expect(missing, `${concept} must read "${itWord}" everywhere`).toEqual([])
    })
  }

  it('Register is never "Registro" — it stores nothing', () => {
    const bad = RUNTIME.filter((r) => /\bRegistr[oi]\b/.test(r.it)).map((r) => `${r.surface} ${r.key}`)
    expect(bad, '`Registro` is a ledger and implies storage').toEqual([])
  })

  it('Gate is never "Cancello" — that is a door, and a port', () => {
    const bad = RUNTIME.filter((r) => /\bCancell[oi]\b/i.test(r.it)).map((r) => `${r.surface} ${r.key}`)
    expect(bad).toEqual([])
  })

  it('the five English-kept gacha terms are still English, by key', () => {
    // The word intersection CANNOT see `Pull`: English writes `Pulls per zone`
    // and Italian `Pull per zona`, so the tokens differ (`pulls` vs `pull`) and
    // nothing survives unchanged. Pinning the keys is what actually holds the
    // §L2.22 open-item-4 decision in place, and it goes red the day somebody
    // translates one of them without deciding to.
    const KEPT: ReadonlyArray<readonly [string, RegExp]> = [
      ['template/gacha-banner-zones pulls_per_zone', /^Pull\b/],
      ['template/gacha-banner-zones pulls_made_free', /^Pull\b/],
      ['template/gacha-banner-zones pity_standard', /^Pity$/],
      ['template/gacha-banner-zones zone2_standard_hard_pity', /Hard pity/],
      ['template/gacha-banner-zones roll_gate_free', /^Roll$/],
      ['frame/gacha-banner-zones zone_pickup', /Pickup/],
      ['catalog templates.gachaBannerZones.name', /\bbanner\b/],
    ]
    const wrong: string[] = []
    for (const [id, re] of KEPT) {
      const row = RUNTIME.find((r) => `${r.surface} ${r.key}` === id)
      expect(row, `${id} must exist — this list goes stale otherwise`).toBeDefined()
      if (row && !re.test(row.it)) wrong.push(`${id}: ${row.it}`)
    }
    expect(wrong, 'these stay English until a native reader says otherwise').toEqual([])
  })

  it('Canvas and Workspace never collide', () => {
    // `area di disegno` is the canvas; `spazio di lavoro` is the workspace.
    // One word for both would make the export dialog unreadable.
    const canvasRows = RUNTIME.filter((r) => /\bcanvas\b/i.test(r.en))
    expect(canvasRows.length).toBeGreaterThan(10)
    const wrong = canvasRows.filter((r) => !/area di disegno/i.test(r.it)).map((r) => `${r.surface} ${r.key}: ${r.it}`)
    expect(wrong).toEqual([])

    const wsRows = RUNTIME.filter((r) => /\bworkspace\b/i.test(r.en))
    expect(wsRows.length).toBeGreaterThan(4)
    const wsWrong = wsRows.filter((r) => !/spazio di lavoro/i.test(r.it)).map((r) => `${r.surface} ${r.key}: ${r.it}`)
    expect(wsWrong).toEqual([])
  })
})
