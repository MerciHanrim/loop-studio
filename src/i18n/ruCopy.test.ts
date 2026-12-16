import IntlMessageFormat from 'intl-messageformat'
import { describe, expect, it } from 'vitest'
import en from './locales/en'
import ru from './locales/ru'
import { ru as tplRu, ruFrames } from './templateLabels/ru'

// docs/localization.md §L2.17 — `ru` is the first Cyrillic catalog and the
// first with a four-arm plural. The contracts here are the ones no other gate
// can see: `check:i18n` compares key sets and argument shapes, `icuEscaping`
// renders, `parserLocation` covers one seven-key pair. None of them knows
// which SCRIPT the text is in, whether a plural arm spells its numeral out, or
// whether a Latin token is a product name or an untranslated sentence.

const enValues = en as Record<string, string>
const ruValues = ru as Record<string, string>
const KEYS = Object.keys(enValues)

/** The Russian alphabet. Any other Cyrillic letter means a different Cyrillic
 *  LANGUAGE leaked in — `ї`, `ў`, `ђ`, `є` are all `Script=Cyrillic` and would
 *  sail through a script check. */
const RU_ALPHABET = new Set('абвгдеёжзийклмнопрстуфхцчшщъыьэюяАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ')

/** ICU structure is not prose: slot names and the plural / select keywords are
 *  syntax, and Russian legitimately has `few` and `many` arms that English
 *  does not. Strip them before looking for Latin words. */
const stripIcu = (s: string) =>
  s
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/\b(zero|one|two|few|many|other|plural|select|selectordinal|offset)\b/g, ' ')

/** Every Latin RUN, as an exact string, so a mixed-script homoglyph (Cyrillic
 *  `С` inside `CSV`, Latin `a` inside a Russian word) cannot hide — the token
 *  must match byte for byte. Internal `.`/`-`/`+`/`_` are kept only BETWEEN
 *  alphanumerics, so `Machinations.io`, `item_id`, `p50` and `Cmd+Z` survive
 *  while a sentence-final `Studio.` tokenises as `Studio`. */
const latinRuns = (s: string) =>
  stripIcu(s).match(/[A-Za-z][A-Za-z0-9]*(?:[._+-][A-Za-z0-9]+)*/g) ?? []

describe('ru copy — the first Cyrillic catalog', () => {
  // ------------------------------------------------------------------ shape
  it('has exactly the base key set', () => {
    expect(Object.keys(ruValues).sort()).toEqual(KEYS.slice().sort())
    expect(KEYS).toHaveLength(1671) /* games menu (2026-12-16): −6 (the General and Standard gacha notes);#937: +1 (`workbench.edit.selectAll`);#898 step 2: +3 (`panelError.line`, `.notice`, `.notice.temporary`);#950: +1 (`import.error.badNodeLabel`);#904: +1 (`rel.gate.runRefused`);#901: +3 (`playbar.diag.runStoppedZeroRate`, `.runStoppedNoReason`, `.runShortNoReason`);#898: +12 (`crash.*` ×10, `recovery.didNotOpen.title` / `.body`);#857: +1 (`review.hunk.kindSplit`);#876: +1 (`import.error.badEdge`);#872: +1 (`review.class.alreadyHeld`);#871: +2 (`review.hunk.needsNode`, `.missingNode`);#869: +4 (`playbar.diag.rangeExceeded`, `.rangeExceededLine`, `.stepFailed`, `timeline.outOfRange`);#863: +1 (`dist.settingsDiffer`);#895: +4 (a negative Parameter as a flow: `playbar.refused.flow.negativeParam`; the Gate panel when a line out of it refuses the run: `rel.gate.refused`, `.refusedRow`, `.edgeRefused`);#856: +3 (a flow the run cannot read);#855: +9 (the proposal's imported tables, the import wizard's two sentences);#854: +1 (`inspector.hiddenByFilter`);#890 review: +6 (over both limits);#853: +16 (the row limit: five refresh keys, eleven over-limit read keys);#843: +4 (`import.refresh.review.namesChanged`, `.namesKept`, `.namesList`, `.nameChange`);#849: +1 (`import.error.badEdgeFlow`);#831: +2 (`import.refresh.columnEvents.storedColumn`, `.incomingOption`);#830: +1 (`import.fileNotUtf8`);#834: +4 (`autosave.replaceNote`, `toolbar.newGraph.confirmUnsaved`, `import.replace.confirmUnsaved`, `templates.replace.confirmUnsaved`);#835: +2 (`pwa.textUnsaved`, `pwa.unsaved.body`);#823 review, third list: +6 (`recovery.overLimit.references`, `overLimit.reference.line`, `overLimit.references.note`, `import.refresh.missingRefs`, `.missingRef.line`, `import.issue.missing-foreign-key-table`);#823 review: +1 (`recovery.overLimit.changed`);#823 read side: +14 (`recovery.overLimit.*`, `overLimit.prompt.*`, `import.refresh.orphans`, `.orphansNote`);#823: +1 (`import.issue.document-table-limit-exceeded`);#818 part C, review: +2 (`storage.unfinished.title`, `.body`);#818 part C: +7 (`storage.delete.waiting`, `.waitingLong`, `.keepWaiting`, `.noLocks`, `.workUnmarked`, `storage.wait.title`, `storage.wait.body`);#818: +11 (`autosave.failed.changed`, `autosave.failed.removed`, nine `autosave.changed.*`);#782: +1 (`panels.kinds.unitsUnread`);#795 refresh step: +3 (`autosave.failed.refreshQuota`, `import.refresh.storageShort`, `import.refresh.refreshAnyway`);#795 step 2: +2 (`autosave.failed.importQuota`, `import.review.storageShort`);#795: +1 (`autosave.earlierUnsaved`);#645: −6 (`inspector.legacy.*` ×3, `enum.stateMode.*` ×3, the retired node mode's Convert), +1 (`import.error.badStateMode`);#644: −1 (`templates.button`, the Templates button nothing mounted);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −6 (the phone rail's desktop-only buttons: `canvas.filter.open`, `canvas.panMode.on` / `.off` / `.rowLabel`, `canvas.regionSelect.on`, `canvas.frame.drawing`);#619 follow-up: +12 (`content.problem.*` ×10, `revision.export.refused`, `import.commitError.openDiagram`); #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 (`templates.coffeeRoastingBatch.name` / `blurb`, `help.examples.coffeeRoastingBatch.p1`–`p4`); #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 (help.examples.desalination.p4 to p6); #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination Template: +5 (templates.desalination.name / blurb, help.examples.desalination.p1–p3); #471 U1 stage 2: +25 (kinds.finding.outOfRange,inspector.field.authoredUnit, inspector.unit.* ×7, panels.kinds.units / unitsFor / unitsHint, panels.time.* ×11, modules.promote.title.v4 / body.v4); #471 (b): +24 (panels.kinds.* ×12, panels.empty.kinds, kinds.finding.* ×8, modules.promote.title.v3 / body.v3, playbar.refused.kinds); #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1 (inspector.icon.name.cash); follow-up 1: +2 (inspector.icon.name.rain-cloud / recycling); #478: +18 (inspector.icon.title / none / group.* ×2 / name.* ×14); #477: +13 (node.gate.state.* ×5, node.gate.why.* ×7, node.gate.moved); #471 Deploy 2: +5 (playbar.refused, playbar.refused.show, inspector.refused.splitRejoin, playbar.diag.multiSupplyLoss / multiSupplyHeld); #423 B: +2 (storage.delete.allFailed, import.fileReadFailed); #420 item 3: +23 (review round 2 added recovery.changedTitle / nowReadable / nowGone; review round 1 added recovery.changed); +19 (recovery.*, autosave.failed.held, storage.switch.unreadable / readFailed); #420 follow-up: +4 (review.gate.invalidTarget / invalidContent, review.openDoc.replace.title / body); #420 PR B: +2 (revision.export.unknownKind / invalidContent); #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.button / menuLabel, the removed SettingsMenu); #392: +1 (import.error.badNode); 2026-10 restore: +16 (the `language.*` names of the restored locales); 0.29.0 workbench redesign: +158 −148 (docs/localization.md §L2.0a); 0.28.4: +3 (the three release-note lines); 0.28.3: +4 (the four release-note lines); 0.28.2: +3 (the three release-note lines); 0.28.1: +4 (the four release-note lines); 0.28.0: +3 (the three release-note lines); §ER19 Reverse: +13 (inspector.ends.reverse.*); §ER18 grips: +2 (inspector.ends.noGrip.source / target); 0.27.0: +3 (the three release-note lines); the connection Ends group (docs/edge-routing.md §ER18): +24 (inspector.ends.*, canvas.endGrip.source / target); 0.26.2: +4 (the four release-note lines); 0.26.0: +5 (the five release-note lines); the node structure: +1 (inspector.field.currentAmount, the Pool's read-only current amount); issue #344: +2 (the 0.25.0 release note is five lines, was three); issue #344 Step 3: +9 (the connection shape and bend-point strings and the keyboard bend notice); issue #344 Step 1: +3 (three 0.25.0 release-note lines); issue #344 Step 1: +1 (canvas.tidy, the Tidy to grid rail button); issue #330 PR 3: +3 (three 0.24.0 release-note lines); issue #330 PR 3: +9 (the phone Playback speed sheet); issue #330 PR 2: +3 (three 0.23.0 release-note lines); issue #330 PR 1: +5 (five 0.22.0 release-note lines); issue #301 decision 1: +4 (share.unavailable and the three 0.17.1 release-note lines); the session chip: +3 (the three 0.17.2 release-note lines); the licence screen: +12 (nine strings of the view and the three 0.18.0 release-note lines); the menu keyboard: +3 (the three 0.18.1 release-note lines); the tour announcement: +4 (tour.nav.announce and the three 0.18.2 release-note lines); the flow colour: +20 (the sixteen strings of the Colour section and the four 0.19.0 release-note lines); the flow colour views: +4 (the four 0.20.0 release-note lines); compact nodes: +3 (the three 0.21.0 release-note lines); Focus dimming: +3 (the three 0.21.1 release-note lines); value rows: +3 (the three 0.21.2 release-note lines); the edit lock: +4 (canvas.lock.name, its fixed accessible name, and the three 0.21.3 release-note lines); the locked rail and the phone search: +4 (the four 0.21.4 release-note lines)
  })

  // ----------------------------------------------------------------- script
  it('is written in Cyrillic, with Common and Inherited allowed', () => {
    const bad: string[] = []
    for (const k of KEYS) {
      for (const ch of ruValues[k]!) {
        if (ch.codePointAt(0)! < 128) continue
        if (/\p{Script=Cyrillic}|\p{Script=Common}|\p{Script=Inherited}/u.test(ch)) continue
        bad.push(`${k}: ${ch} U+${ch.codePointAt(0)!.toString(16).toUpperCase()}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('uses only letters of the RUSSIAN alphabet', () => {
    // A script check cannot tell Russian from Ukrainian, Belarusian, Bulgarian
    // or Serbian — they are all `Script=Cyrillic`. This is the part that can:
    // `ї` / `ў` / `ђ` / `є` are rejected by name.
    const bad: string[] = []
    for (const k of KEYS) {
      for (const ch of ruValues[k]!) {
        if (!/\p{Script=Cyrillic}/u.test(ch)) continue
        if (!RU_ALPHABET.has(ch)) {
          bad.push(`${k}: ${ch} U+${ch.codePointAt(0)!.toString(16).toUpperCase()}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  it('keeps every Latin run on a key whose ENGLISH source has the same run', () => {
    // The general contract, which needs no hand-written list: a Latin token may
    // stay only where the English original contains that exact token. That
    // covers `CSV`, `JSON`, `Enter`, `p50`, `item_id`, `Alex` and the rest
    // without ever forgiving an English WORD that the translation simply left
    // behind, because an untranslated sentence would carry runs the English
    // source has in a DIFFERENT key — and matching is exact, so a homoglyph
    // fails too.
    const stray: string[] = []
    for (const k of KEYS) {
      // hyphenation is orthography, not a different token: `en` writes
      // `Monte-Carlo` and `Shift-drag` where the Russian sentence writes
      // `Monte Carlo` and `Shift+перетаскивание`, so each English run also
      // contributes its parts.
      const allowed = new Set<string>()
      for (const tok of latinRuns(enValues[k] ?? '')) {
        allowed.add(tok)
        for (const part of tok.split(/[-+._]/)) if (part) allowed.add(part)
      }
      for (const tok of latinRuns(ruValues[k]!)) {
        if (!allowed.has(tok)) stray.push(`${k}: ${JSON.stringify(tok)}`)
      }
    }
    expect(stray).toEqual([])
  })

  it('leaves no English SENTENCE standing', () => {
    // the complement of the rule above: a key whose Russian value is mostly
    // Latin words is an untranslated string even if every token also appears
    // in `en`
    const untranslated = KEYS.filter((k) => {
      // measured on the STRIPPED form: `{pct}` and the plural keywords are
      // syntax, and counting their letters made `Monte Carlo {pct} %` look
      // like an English sentence
      const v = stripIcu(ruValues[k]!)
      const cyr = (v.match(/\p{Script=Cyrillic}/gu) ?? []).length
      const lat = (v.match(/[A-Za-z]/g) ?? []).length
      return lat > 12 && cyr === 0 && ruValues[k] !== enValues[k]
    })
    expect(untranslated).toEqual([])
  })

  // ----------------------------------------------------------------- plural
  it('gives every plural four arms, and never spells the numeral out', () => {
    const plurals = KEYS.filter((k) => /,\s*plural\s*,/.test(ruValues[k]!))
    expect(plurals).toHaveLength(23) // #843: +2 (`import.refresh.review.namesChanged`, `.namesKept`); 2026-10: +1 (workbench.status.counts)

    for (const k of plurals) {
      for (const arm of ['one', 'few', 'many', 'other']) {
        expect(ruValues[k], `${k} needs a ${arm} arm`).toMatch(new RegExp(`\\b${arm}\\s*\\{`))
      }
      // `one` selects 1, 21, 101 and 1 000 001 — an arm that wrote `одна`
      // instead of `#` would render "21 одна строка"
      for (const m of ruValues[k]!.matchAll(/\b(one|few|many|other)\s*\{([^{}]*)\}/g)) {
        expect(m[2], `${k} / ${m[1]} must keep #`).toContain('#')
      }
    }
  })

  it('selects the arm CLDR says, at the values that separate them', () => {
    const pr = new Intl.PluralRules('ru')
    expect(pr.resolvedOptions().pluralCategories.slice().sort()).toEqual([
      'few',
      'many',
      'one',
      'other',
    ])
    // the four that matter, measured rather than asserted from memory
    expect([0, 1, 2, 5, 21, 22, 25, 101, 1000000].map((n) => pr.select(n))).toEqual([
      'many',
      'one',
      'few',
      'many',
      'one',
      'few',
      'many',
      'one',
      'many',
    ])
    // and `other` is UNREACHABLE from a non-negative integer — it exists for
    // decimals, which is why its wording is not a copy of `few`
    const reachable = new Set<string>()
    for (let n = 0; n <= 3000; n++) reachable.add(pr.select(n))
    expect(reachable.has('other')).toBe(false)
    expect(pr.select(1.5)).toBe('other')
  })

  it('renders the four arms correctly through the real formatter', () => {
    const f = new IntlMessageFormat(ruValues['import.refresh.rowCount']!, 'ru')
    expect(f.format({ n: 1 })).toBe('1 строка')
    expect(f.format({ n: 2 })).toBe('2 строки')
    expect(f.format({ n: 5 })).toBe('5 строк')
    expect(f.format({ n: 21 })).toBe('21 строка') // `one`, not "одна"
    expect(f.format({ n: 22 })).toBe('22 строки')
    expect(f.format({ n: 0 })).toBe('0 строк')
  })

  // ------------------------------------------------------------------- NBSP
  it('writes a NO-BREAK SPACE before the percent sign, in exactly two keys', () => {
    // MEASURED: `Intl.NumberFormat('ru', {style:'percent'})` emits `84 %` with
    // U+00A0. Asserted by CODE POINT so the source never has to contain an
    // escape sequence.
    const NO_BREAK_SPACE = 160
    const withNbsp = KEYS.filter((k) =>
      [...ruValues[k]!].some((c) => c.codePointAt(0) === NO_BREAK_SPACE),
    )
    expect(withNbsp.sort()).toEqual(['playbar.mc.progress', 'runbar.mc.cancel'])
    for (const k of withNbsp) {
      const i = ruValues[k]!.indexOf('%')
      expect(ruValues[k]!.codePointAt(i - 1), `${k}: code point before %`).toBe(NO_BREAK_SPACE)
      expect(ruValues[k], `${k} must not use an ordinary space`).not.toContain(' %')
    }
    // and the user-typed example is untouched — `25%` is what a user types
    expect(ruValues['inspector.edge.flowPlaceholder']).toBe(
      enValues['inspector.edge.flowPlaceholder'],
    )
  })

  // --------------------------------------------------------------------- ё
  it('writes ё where the standard spelling has it', () => {
    // NOT a claim of full automation: without a dictionary nothing can prove a
    // catalog spells every ё-word correctly. What IS pinned is the explicit
    // list of words that carry it today, so flattening one to `е` shows up in
    // the diff and has to be argued for (§L2.17 open items).
    const yo = new Set<string>()
    for (const k of KEYS) {
      for (const w of ruValues[k]!.match(/\p{Script=Cyrillic}+/gu) ?? []) {
        if (w.includes('ё') || w.includes('Ё')) yo.add(w.toLowerCase())
      }
    }
    // 2026-10 restore: twelve words left with the What's new notes removed in
    // v0.29.0 (`включённом`, `изменённые`, `обведён`, `обновлённые`,
    // `приглушённая`, `размещённые`, `растёт`, `скруглённые`, `скруглёнными`,
    // `сохранённого`, `сохранённое`, `сохранённой` — each one only in a
    // `whatsNew.*` line), and the strings the redesign added bring twelve
    // (`жёстким`, `зелёного`, `зелёное`, `перестаёт`, `применённое`,
    // `продаётся`, `путём`, `счёт`, `счётчик`, `счётчика`, `упрощённая`,
    // `ёмкостью`)
    expect([...yo].sort()).toEqual([
      'берёт', // timetable screens: help.stepOrder
      'ведёт', // #871: review.hunk.missingNode
      // `введённое` left with #615 item 1: `inspector.delay.bad` keeps its rule only
      'вернёт', // #420 follow-up: review.openDoc.replace.body
      'вернётся',
      'включён',
      'войдёт', // #853: overLimit.rows.line
      'всё',
      'выдаётся', // the coffee roasting batch: help.examples.coffeeRoastingBatch.p1
      'даёт',
      'ещё',
      'её',
      'ждёт',
      'жёстким',
      'завершён', // #818 part C: storage.unfinished.title
      'задаёт',
      'задаётся',
      'заменён',
      // issue #300: the password dialogs (`защищённая ссылка`, `надёжен`,
      // `не передаёт`), here and below
      'защищённая',
      'защищённую',
      'защищённый',
      'зелёного',
      'зелёное',
      'идёт',
      'изменён',
      'имён', // #843: import.refresh.review.namesChanged
      'моё',
      'надёжен',
      'надёжна',
      'надёжного',
      'нашёл', // #420 item 3: recovery.body
      'несохранённые',
      'несёт',
      'неё',
      'нём', // the Ends group (§ER18): `не может в нём заканчиваться`
      'обновлён',
      'обновлённые', // #795 refresh step: autosave.failed.refreshQuota
      'объединённые',
      'округлённое', // #471 U1 stage 2: inspector.unit.change.confirm
      'остаётся',
      'отдаёт', // timetable screens: help.stepOrder
      'передаёт',
      'передаётся',
      'перемещён',
      'перемещённое', // #519: the strip legend of a table of what is available
      'перестаёт',
      'подключён',
      'прервёт',
      'приведён',
      'применённое',
      'пришёлся', // §ER19 Reverse: `один из концов этой метки пришёлся бы на узел`
      'продаётся',
      'пройдёт', // the Ends group (§ER18): `линия не пройдёт через него`
      'прошёл',
      // `путём` left on 2026-12-16 with the Standard gacha's notes
      'развёрнуто', // §ER19 Reverse: `Направление развёрнуто`
      'разделённые',
      'растёт', // run panels: help.runRule
      'расчёта', // desalination Template: help.examples.desalination.p6
      'самолёт', // #478: the node icon `Самолёт`
      'своё',
      'свёрнута', // #610: tour.desktop.inspector.bodyFolded, `Панель свойств свёрнута`
      'создаёт',
      'солёность', // #471 process example: the note on what is not computed
      // issue #297: the storage gate and the Storage and privacy area
      'сохранён', // #830: `import.fileNotUtf8`
      'сохранённая',
      'сохранённой',
      'сохранённую',
      'сохранённые',
      'сохранённый',
      // `счёт` and `счётчика` left on 2026-12-16 with the General and Standard gacha notes
      'счётчик',
      'твёрдые', // #471 process example: the note on what is not computed, here and below
      'твёрдыми',
      'трёх',
      'тёмная',
      // issue #325: the flow-colour notices (`на тёмном холсте`, `на тёмных
      // узлах`) and a 0.19.0 release-note line (`обведён кольцом`)
      'тёмном',
      'тёмных',
      'удалён',
      'удаётся', // #420 item 3: recovery.stillUnreadable
      'упрощённая',
      'упрощённый',
      'учёт',
      'чём', // #619 follow-up: import.commitError.invalid-result-graph, `ни при чём`
      'шёл', // #856: playbar.refused.flow.plain / .unread, `он шёл бы как 1`
      'щёлкните', // 0.27.0: the side-choice line, `щёлкните или коснитесь маркера`
      'ёмкости',
      'ёмкость',
    ])
  })

  // ---------------------------------------------------------------- register
  it('addresses the reader politely — no ты, and вы stays lowercase', () => {
    const bad: string[] = []
    for (const k of KEYS) {
      const v = ruValues[k]!
      if (/\bты\b|\bтвой\b|\bтвоя\b|\bтвоё\b|\bтвои\b|\bтебе\b|\bтебя\b/i.test(v)) {
        bad.push(`${k}: ты/твой`)
      }
      // `Вы` capitalised mid-sentence is the letter-writing register, not UI
      if (/[^.!?…]\s+Вы\b/.test(v)) bad.push(`${k}: capitalised Вы mid-sentence`)
    }
    expect(bad).toEqual([])
  })

  // --------------------------------------------------------------- glossary
  it('fixes one word per node kind', () => {
    const NAME_KEYS = KEYS.filter((k) =>
      /^palette\.(pool|source|drain|gate|converter|end|parameter|register)\.name$/.test(k),
    )
    expect(NAME_KEYS).toHaveLength(8)
    expect(NAME_KEYS.map((k) => ruValues[k])).toEqual([
      'Накопитель',
      'Источник',
      'Сток',
      'Распределитель',
      'Преобразователь',
      'Конец',
      'Параметр',
      'Вычисляемое значение',
    ])
    // `Регистр` would read as a CPU register (or as letter case) — never used
    expect(KEYS.filter((k) => /\bРегистр/i.test(ruValues[k]!))).toEqual([])
    // and the kind names agree across the three surfaces that repeat them
    for (const kind of ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register']) {
      expect(ruValues[`canvas.nodeKind.${kind}`], kind).toBe(ruValues[`palette.${kind}.name`])
      expect(ruValues[`node.default.${kind}`], kind).toBe(ruValues[`palette.${kind}.name`])
    }
  })

  it('keeps Шаблон and Модель apart', () => {
    // Unlike Portuguese and Spanish, Russian has two separate words and
    // neither is taken, so the anglicism those catalogs had to keep is not
    // needed here.
    expect(ruValues['templates.menuLabel']).toContain('Шаблон') // #644: was the removed button's key, the same word
    expect(ruValues['modules.promote.title']).toContain('модель')
    expect(KEYS.filter((k) => /\bTemplate\b/.test(ruValues[k]!))).toEqual([])
  })

  // ------------------------------------------------------- parser vs column
  it('splits the parser CHARACTER offset from a table COLUMN', () => {
    const parser = KEYS.filter(
      (k) => /^error\.EXPR_.*\.message$/.test(k) || k === 'import.parseError',
    ).filter((k) => /\{column\}/.test(ruValues[k]!))
    expect(parser).toHaveLength(7)
    for (const k of parser) expect(ruValues[k], k).toMatch(/символ(е)? \{column\}/)

    const table = KEYS.filter(
      (k) => k.startsWith('import.loc.') && /\{column\}/.test(ruValues[k]!),
    )
    expect(table).toHaveLength(3)
    for (const k of table) expect(ruValues[k], k).toMatch(/столбец \{column\}/)

    // and neither group borrows the other's word
    for (const k of parser) expect(ruValues[k], k).not.toMatch(/столбец/)
    for (const k of table) expect(ruValues[k], k).not.toMatch(/символ/)
  })

  // -------------------------------------------------------------- integrity
  it('contains no control characters beyond the line breaks `en` itself has', () => {
    const bad: string[] = []
    for (const k of KEYS) {
      for (const ch of ruValues[k]!) {
        const c = ch.codePointAt(0)!
        if (c > 31 && c !== 127) continue
        if (c === 10 && (enValues[k] ?? '').includes('\n')) continue
        bad.push(`${k}: U+${c.toString(16).padStart(4, '0')}`)
      }
    }
    expect(bad).toEqual([])
  })

  // --------------------------------------------------- the other two surfaces
  it('translates every template-label slot into Cyrillic, keeping the token set', () => {
    const flat: Record<string, string> = {}
    for (const [tpl, map] of Object.entries(tplRu)) {
      for (const [id, v] of Object.entries(map)) flat[`n:${tpl}.${id}`] = v
    }
    for (const [tpl, map] of Object.entries(ruFrames)) {
      for (const [id, v] of Object.entries(map)) flat[`f:${tpl}.${id}`] = v
    }
    // 2026-10: 203 → 275, the three gacha Templates added with the redesign
    // (69 labels and 3 frames); #471 (2026-11-04): 275 → 284, the nine node
    // labels of the desalination Template
    expect(Object.keys(flat)).toHaveLength(338) // the coffee roasting batch: +11 labels, +4 frames; #471 process example: +28 labels, +5 frames; #533: +6 delivery labels

    // the gacha mechanism names and rarity letters stay Latin on purpose
    const LATIN_LABEL_OK = /^(SSR|SR|R|XP|Pity|Premium|Standard|Pickup|Hard|pity|вес|Доля)$/
    const stray: string[] = []
    for (const [k, v] of Object.entries(flat)) {
      const hasCyr = /\p{Script=Cyrillic}/u.test(v)
      const runs = latinRuns(v)
      if (!hasCyr && runs.length && !runs.every((t) => LATIN_LABEL_OK.test(t))) {
        stray.push(`${k}: ${v}`)
      }
    }
    expect(stray).toEqual([])
  })

  // (the module overlay — `Кошелёк`, `Приёмка` — left with the bundled modules
  // in the v0.29.0 redesign; File ▸ Save / Insert saved structure replaced them)

  // ------------------------------------------------------ feedback markers
  it('names GitHub as the feedback destination and calls a browser tab a вкладка', () => {
    expect(ruValues['tour.help.feedback']).toMatch(/GitHub/)
    expect(ruValues['tour.help.feedbackAria']).toMatch(/GitHub/)
    expect(ruValues['tour.help.feedbackAria']).toMatch(/вкладк/i)
  })
})
