import { describe, expect, it } from 'vitest'
import { pluralArms, pluralBlocks } from './icuPlural'
import en from './locales/en'
import tr from './locales/tr'
import { tr as tplTr, trFrames } from './templateLabels/tr'

// docs/localization.md §L2.18 — the `tr` copy contracts.
//
// WHAT THIS FILE DELIBERATELY DOES NOT LOCK
//
//   * the quotation marks. `«»` is a provisional house choice for this
//     catalog, still pending a native-speaker and screen-reader review.
//
// The word for Drain WAS provisional and is now settled on `Gider` (see that
// section below). The 8x3 surface-agreement and prose-derived contracts stay
// exactly as they were — they say the surfaces MATCH, independently of which
// word is current, so a later rename still moves all of them together.
//
// Turkish is a Latin-script language, so the `ru` trick of "a Latin run is
// only allowed where English has the same run" says nothing here. Two
// mechanical checks replace it: the alphabet (Turkish has no q, w or x, so a
// word carrying one must be a token English put there) and untranslated
// values (a value byte-identical to its English original must be on a list).

const EN = en as Record<string, string>
const TR = tr as Record<string, string>
const KEYS = Object.keys(EN)

describe('tr copy — the first Turkish catalog', () => {
  it('has exactly the base key set', () => {
    expect(Object.keys(TR).sort()).toEqual(KEYS.slice().sort())
    expect(KEYS).toHaveLength(1671) /* games menu (2026-12-16): −6 (the General and Standard gacha notes);#937: +1 (`workbench.edit.selectAll`);#898 step 2: +3 (`panelError.line`, `.notice`, `.notice.temporary`);#950: +1 (`import.error.badNodeLabel`);#904: +1 (`rel.gate.runRefused`);#901: +3 (`playbar.diag.runStoppedZeroRate`, `.runStoppedNoReason`, `.runShortNoReason`);#898: +12 (`crash.*` ×10, `recovery.didNotOpen.title` / `.body`);#857: +1 (`review.hunk.kindSplit`);#876: +1 (`import.error.badEdge`);#872: +1 (`review.class.alreadyHeld`);#871: +2 (`review.hunk.needsNode`, `.missingNode`);#869: +4 (`playbar.diag.rangeExceeded`, `.rangeExceededLine`, `.stepFailed`, `timeline.outOfRange`);#863: +1 (`dist.settingsDiffer`);#895: +4 (a negative Parameter as a flow: `playbar.refused.flow.negativeParam`; the Gate panel when a line out of it refuses the run: `rel.gate.refused`, `.refusedRow`, `.edgeRefused`);#856: +3 (a flow the run cannot read);#855: +9 (the proposal's imported tables, the import wizard's two sentences);#854: +1 (`inspector.hiddenByFilter`);#890 review: +6 (over both limits);#853: +16 (the row limit: five refresh keys, eleven over-limit read keys);#843: +4 (`import.refresh.review.namesChanged`, `.namesKept`, `.namesList`, `.nameChange`);#849: +1 (`import.error.badEdgeFlow`);#831: +2 (`import.refresh.columnEvents.storedColumn`, `.incomingOption`);#830: +1 (`import.fileNotUtf8`);#834: +4 (`autosave.replaceNote`, `toolbar.newGraph.confirmUnsaved`, `import.replace.confirmUnsaved`, `templates.replace.confirmUnsaved`);#835: +2 (`pwa.textUnsaved`, `pwa.unsaved.body`);#823 review, third list: +6 (`recovery.overLimit.references`, `overLimit.reference.line`, `overLimit.references.note`, `import.refresh.missingRefs`, `.missingRef.line`, `import.issue.missing-foreign-key-table`);#823 review: +1 (`recovery.overLimit.changed`);#823 read side: +14 (`recovery.overLimit.*`, `overLimit.prompt.*`, `import.refresh.orphans`, `.orphansNote`);#823: +1 (`import.issue.document-table-limit-exceeded`);#818 part C, review: +2 (`storage.unfinished.title`, `.body`);#818 part C: +7 (`storage.delete.waiting`, `.waitingLong`, `.keepWaiting`, `.noLocks`, `.workUnmarked`, `storage.wait.title`, `storage.wait.body`);#818: +11 (`autosave.failed.changed`, `autosave.failed.removed`, nine `autosave.changed.*`);#782: +1 (`panels.kinds.unitsUnread`);#795 refresh step: +3 (`autosave.failed.refreshQuota`, `import.refresh.storageShort`, `import.refresh.refreshAnyway`);#795 step 2: +2 (`autosave.failed.importQuota`, `import.review.storageShort`);#795: +1 (`autosave.earlierUnsaved`);#645: −6 (`inspector.legacy.*` ×3, `enum.stateMode.*` ×3, the retired node mode's Convert), +1 (`import.error.badStateMode`);#644: −1 (`templates.button`, the Templates button nothing mounted);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −6 (the phone rail's desktop-only buttons: `canvas.filter.open`, `canvas.panMode.on` / `.off` / `.rowLabel`, `canvas.regionSelect.on`, `canvas.frame.drawing`);#619 follow-up: +12 (`content.problem.*` ×10, `revision.export.refused`, `import.commitError.openDiagram`); #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 (`templates.coffeeRoastingBatch.name` / `blurb`, `help.examples.coffeeRoastingBatch.p1`–`p4`); #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 (help.examples.desalination.p4 to p6); #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination Template: +5 (templates.desalination.name / blurb, help.examples.desalination.p1–p3); #471 U1 stage 2: +25 (kinds.finding.outOfRange,inspector.field.authoredUnit, inspector.unit.* ×7, panels.kinds.units / unitsFor / unitsHint, panels.time.* ×11, modules.promote.title.v4 / body.v4); #471 (b): +24 (panels.kinds.* ×12, panels.empty.kinds, kinds.finding.* ×8, modules.promote.title.v3 / body.v3, playbar.refused.kinds); #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1 (inspector.icon.name.cash); follow-up 1: +2 (inspector.icon.name.rain-cloud / recycling); #478: +18 (inspector.icon.title / none / group.* ×2 / name.* ×14); #477: +13 (node.gate.state.* ×5, node.gate.why.* ×7, node.gate.moved); #471 Deploy 2: +5 (playbar.refused, playbar.refused.show, inspector.refused.splitRejoin, playbar.diag.multiSupplyLoss / multiSupplyHeld); #423 B: +2 (storage.delete.allFailed, import.fileReadFailed); #420 item 3: +23 (review round 2 added recovery.changedTitle / nowReadable / nowGone; review round 1 added recovery.changed); +19 (recovery.*, autosave.failed.held, storage.switch.unreadable / readFailed); #420 follow-up: +4 (review.gate.invalidTarget / invalidContent, review.openDoc.replace.title / body); #420 PR B: +2 (revision.export.unknownKind / invalidContent); #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.button / menuLabel, the removed SettingsMenu); #392: +1 (import.error.badNode); 2026-10 restore: +16 (the `language.*` names of the restored locales); 0.29.0 workbench redesign: +158 −148 (docs/localization.md §L2.0a); 0.28.4: +3 (the three release-note lines); 0.28.3: +4 (the four release-note lines); 0.28.2: +3 (the three release-note lines); 0.28.1: +4 (the four release-note lines); 0.28.0: +3 (the three release-note lines); §ER19 Reverse: +13 (inspector.ends.reverse.*); §ER18 grips: +2 (inspector.ends.noGrip.source / target); 0.27.0: +3 (the three release-note lines); the connection Ends group (docs/edge-routing.md §ER18): +24 (inspector.ends.*, canvas.endGrip.source / target); 0.26.2: +4 (the four release-note lines); 0.26.0: +5 (the five release-note lines); the node structure: +1 (inspector.field.currentAmount, the Pool's read-only current amount); issue #344: +2 (the 0.25.0 release note is five lines, was three); issue #344 Step 3: +9 (the connection shape and bend-point strings and the keyboard bend notice); issue #344 Step 1: +3 (three 0.25.0 release-note lines); issue #344 Step 1: +1 (canvas.tidy, the Tidy to grid rail button); issue #330 PR 3: +3 (three 0.24.0 release-note lines); issue #330 PR 3: +9 (the phone Playback speed sheet); issue #330 PR 2: +3 (three 0.23.0 release-note lines); issue #330 PR 1: +5 (five 0.22.0 release-note lines); issue #300: +33; issue #301 decision 1: +4 (share.unavailable and the three 0.17.1 release-note lines); the session chip: +3 (the three 0.17.2 release-note lines); the licence screen: +12 (nine strings of the view and the three 0.18.0 release-note lines); the menu keyboard: +3 (the three 0.18.1 release-note lines); the tour announcement: +4 (tour.nav.announce and the three 0.18.2 release-note lines); the flow colour: +20 (the sixteen strings of the Colour section and the four 0.19.0 release-note lines); the flow colour views: +4 (the four 0.20.0 release-note lines); compact nodes: +3 (the three 0.21.0 release-note lines); Focus dimming: +3 (the three 0.21.1 release-note lines); value rows: +3 (the three 0.21.2 release-note lines); the edit lock: +4 (canvas.lock.name, its fixed accessible name, and the three 0.21.3 release-note lines); the locked rail and the phone search: +4 (the four 0.21.4 release-note lines)
  })
})

// ------------------------------------------------------------------ script
describe('nothing from another script leaked in', () => {
  // The `pt-BR` lesson: a single Cyrillic letter passed every gate that read
  // the file and was caught only by a RUNTIME Script check on the values.
  const FOREIGN = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}]/u

  it('every catalog value is Latin plus shared punctuation', () => {
    const bad = KEYS.filter((k) => FOREIGN.test(TR[k])).map((k) => k + ': ' + TR[k])
    expect(bad).toEqual([])
  })

  // (the module label overlay left with the bundled modules in v0.29.0)
  it('every template label too', () => {
    const bad: string[] = []
    for (const [tplId, map] of Object.entries(tplTr)) {
      for (const [id, v] of Object.entries(map)) if (FOREIGN.test(v)) bad.push(tplId + '/' + id + ': ' + v)
    }
    for (const [tplId, map] of Object.entries(trFrames)) {
      for (const [id, v] of Object.entries(map)) if (FOREIGN.test(v)) bad.push(tplId + '/' + id + ': ' + v)
    }
    expect(bad).toEqual([])
  })
})

// ------------------------------------------------------- the Turkish alphabet
describe('q, w and x only appear inside a token English put there', () => {
  // Turkish has no q / w / x. A word carrying one is either a borrowed token
  // (`Workspace`, `Excel`, `xlsx`) or a mistake, and the difference is decided
  // by the ENGLISH value of the SAME key — never by a hand-kept allowlist,
  // which would rot.
  //
  // SYNTAX IS NOT PROSE. ICU argument names (`{workers}`, `{max}`, `{rows}`,
  // `{when}`) and plural keywords are removed from BOTH sides first: they are
  // the message's machinery, they are identical in every locale, and leaving
  // them in would let a genuinely stray word hide behind a slot that happens
  // to share its spelling. MEASURED before this was tightened: 35 of the 35
  // q/w/x words in the catalog were slot names or English tokens.
  // Remove the GRAMMAR, keep the PROSE. An earlier version deleted every
  // `{...}` group, which also deleted the body of each plural arm — the check
  // then said nothing about the sentence a reader of a counted message sees.
  // MEASURED: with that version, `qwerty` injected inside an arm passed.
  const stripSyntax = (s: string) =>
    s
      // a plain slot carries no prose
      .replace(/\{\s*[A-Za-z0-9_]+\s*\}/g, ' ')
      // the header of a plural / select block, and any offset
      .replace(/\{\s*[A-Za-z0-9_]+\s*,\s*(?:plural|select|selectordinal)\s*,/g, ' ')
      .replace(/\boffset\s*:\s*-?\d+/g, ' ')
      // an arm keyword, but NOT the arm's body
      .replace(/(?:^|[\s}])(?:zero|one|two|few|many|other|=\d+)\s*\{/g, ' ')
      // whatever braces are left are structure, not words
      .replace(/[{}]/g, ' ')

  /** Case fold that also handles `İ`: `'İ'.toLowerCase()` is `i` + U+0307 and
   *  NFC does not recompose it, so a bare `toLowerCase()` comparison would
   *  miss a match. Decompose, drop a combining mark that sits on a Latin
   *  letter, recompose. */
  const LATIN = /[A-Za-zÀ-ɏ]/
  const fold = (s: string) => {
    const d = s.normalize('NFD').toLowerCase()
    let out = ''
    for (const ch of d) {
      if (/\p{M}/u.test(ch) && LATIN.test(out.slice(-1))) continue
      out += ch
    }
    return out.normalize('NFC')
  }

  const WORDS = (s: string) => stripSyntax(s).match(/[\p{L}\p{N}][\p{L}\p{N}._+-]*/gu) ?? []
  const HAS_QWX = /[qwxQWX]/

  it('each one is a word the English original of that key also contains', () => {
    const stray: string[] = []
    for (const k of KEYS) {
      const enWords = new Set<string>()
      for (const w of WORDS(EN[k])) {
        enWords.add(fold(w))
        for (const part of w.split(/[._+-]/)) enWords.add(fold(part))
      }
      for (const w of WORDS(TR[k])) {
        if (!HAS_QWX.test(w)) continue
        const folded = fold(w)
        const parts = w.split(/[._+-]/).map(fold)
        if (enWords.has(folded) || parts.some((p) => enWords.has(p))) continue
        stray.push(k + ': ' + w)
      }
    }
    expect(stray).toEqual([])
  })

  it('the body of a plural arm is prose, and IS checked', () => {
    // The hole this closes: stripping every `{...}` group also strips each
    // arm's sentence, and the check then passes over the copy a reader of a
    // counted message actually sees.
    const msg = '{n, plural, one {# qwerty seçildi} other {# düğüm seçildi}}'
    expect(WORDS(msg)).toContain('qwerty')
    expect(WORDS(msg)).toContain('seçildi')
    // …while the grammar around it is gone
    expect(WORDS(msg)).not.toContain('plural')
    expect(WORDS(msg)).not.toContain('one')
    expect(WORDS(msg)).not.toContain('other')
    expect(WORDS(msg)).not.toContain('n')
  })

  it('a URL, an ICU slot and a code token are not read as ordinary words', () => {
    // These three shapes are what a naive word split gets wrong. `stripSyntax`
    // removes the slot; the other two are single tokens that must match the
    // English side as a whole or by part.
    expect(WORDS('görmek için {workers} kişi')).toEqual(['görmek', 'için', 'kişi'])
    expect(WORDS('https://tally.so/r/9qkk6Y adresinde')).toContain('9qkk6Y')
    expect(WORDS('`loop-model/2` sürümü')).toContain('loop-model')
    // and the fold is what makes the dotted capital comparable
    expect(fold(String.fromCharCode(0x130))).toBe('i')
    expect(fold('WORKSPACE')).toBe('workspace')
  })
})

// ------------------------------------------------------------ untranslated
describe('a value left in English is declared, not accidental', () => {
  /** Keys whose Turkish value is byte-identical to English ON PURPOSE, each
   *  for one of three reasons: a file-format or product name that is not
   *  translated anywhere (`Graph JSON`, `Workspace JSON`, `Monte Carlo`,
   *  `CSV`), a placeholder or example the user types verbatim, or a string
   *  made only of symbols and slots. MEASURED, then declared: a fourteenth
   *  entry appearing here means a sentence was left untranslated. */
  const SAME_AS_ENGLISH = [
    'export.graphJson.name', // Graph JSON
    'export.workspaceJson.name', // Workspace JSON
    'inspector.run.tank', // Tank: the catalog's own word for a Pool a rule reads
    'help.contextual.hint.mc.name', // Monte Carlo
    'import.qs.mapping', // the worked example's column mapping, typed verbatim
    'inspector.edge.flowParam.resolved', // = {value}
    'inspector.edge.flowPlaceholder', // 1, all, 2D6, 1-3, 25%
    'inspector.expr.activatorPlaceholder', // >= 5
    'inspector.expr.labelPlaceholder', // +1 · -2 · =S
    'mc.title', // Monte Carlo
    'mobile.speed.normal', // Normal — the Turkish word (issue #330 PR 3)
    'playbar.mc', // Monte Carlo
    'playbar.mc.withNote', // Monte Carlo · {note}
    'playbar.phase.full', // {name} ({range}): punctuation around two arguments
    'regExpr.row.generic', // — {code}
    'timeline.csv', // CSV
    'tour.nav.position', // {n} / {total}
    'tour.nav.announce', // {n} / {total}. {title}. {body} - issue #308
    'inspector.ends.summary', // {from} → {to} — §ER18, the Ends group's summary
    'import.refresh.review.nameChange', // {table} · {key}: {before} → {after} — #843, the refresh review's name list
    // 2026-10 — the strings the workbench redesign added
    'rel.gate.weight', // {w, number}
    'rel.gate.chance', // {chance, number, ::percent .#}
    'rel.gate.chanceBelow', // < {min, number, ::percent .#}
    'workbench.run.mc', // Monte Carlo…
    'workbench.tab.model', // Model — the Turkish word
    'templates.gachaPickup.name', // Pickup gacha — both words the catalog keeps (`pickup garantisi`, `gacha`)
  ]

  it('the identical-to-English set is exactly the declared one', () => {
    const same = KEYS.filter((k) => TR[k] === EN[k]).sort()
    expect(same).toEqual(SAME_AS_ENGLISH.slice().sort())
  })
})

// ------------------------------------------------------------------ plural
describe('every plural keeps its ICU shape', () => {
  const PLURAL_KEYS = KEYS.filter((k) => /\{\s*\w+\s*,\s*plural\s*,/.test(EN[k]))

  it('there are as many plural messages as in English', () => {
    const trPlural = KEYS.filter((k) => /\{\s*\w+\s*,\s*plural\s*,/.test(TR[k]))
    expect(trPlural.sort()).toEqual(PLURAL_KEYS.slice().sort())
  })

  // The walk lives in `icuPlural.ts`, with its fixtures. It used to be
  // `split(/(?=\{…plural,)/).slice(1)` inline here, and that was WRONG: a
  // zero-width match at index 0 does not split in JavaScript —
  // `'abc'.split(/(?=a)/)` is `['abc']` — so `.slice(1)` threw away the only
  // block whenever the message STARTED with its plural. MEASURED when the same
  // idiom was copied into `thCopy.test.ts` and a deliberately broken plural
  // passed: this guard was seeing 6 blocks across 19 keys and examining the
  // other 14 as nothing. It was green because there was nothing left to fail.

  it('each key has exactly as many blocks as its English original', () => {
    const bad: string[] = []
    for (const k of PLURAL_KEYS) {
      const want = pluralBlocks(EN[k]).length
      const got = pluralBlocks(TR[k]).length
      if (got !== want) bad.push(k + ': en=' + want + ' tr=' + got)
    }
    expect(bad).toEqual([])
  })

  it('the walk reaches 23 keys and 28 blocks', () => {
    // MEASURED, and the reason it is not `blocks >= keys`: four keys carry
    // more than one block, so a counter that stopped at the first block of a
    // multi-block message would still clear a per-key floor. (2026-10: +1 key,
    // +2 blocks — `workbench.status.counts`, nodes and connections.)
    expect(PLURAL_KEYS).toHaveLength(23) // #843: +2 (`import.refresh.review.namesChanged`, `.namesKept`)
    expect(PLURAL_KEYS.reduce((n, k) => n + pluralBlocks(TR[k]).length, 0)).toBe(28)
    expect(PLURAL_KEYS.filter((k) => pluralBlocks(TR[k]).length > 1)).toHaveLength(4)
  })

  it('each plural block has exactly the `one` and `other` arms, and every arm keeps `#`', () => {
    const bad: string[] = []
    for (const k of PLURAL_KEYS) {
      for (const block of pluralBlocks(TR[k])) {
        const arms = pluralArms(block)
        const selectors = arms.map(([s]) => s)
        if (selectors.length !== 2 || !selectors.includes('one') || !selectors.includes('other')) {
          bad.push(k + ': arms ' + selectors.join(','))
        }
        // Turkish does not pluralise a noun after a numeral, so the two arms
        // may read the same — but both must still carry the count.
        for (const [sel, body] of arms) if (!body.includes('#')) bad.push(k + ': `' + sel + '` without #')
      }
    }
    expect(bad).toEqual([])
  })
})

// --------------------------------------------------- node kinds, 8 x 3 shape
describe('the eight node kinds name themselves the same way on every surface', () => {
  const KINDS = ['pool', 'source', 'drain', 'gate', 'converter', 'end', 'parameter', 'register'] as const

  it('palette, canvas and default label agree, kind by kind', () => {
    // This is the contract that survives the Drain decision: it says the three
    // surfaces MATCH, not what the word is.
    const mismatched: string[] = []
    for (const kind of KINDS) {
      const a = TR['palette.' + kind + '.name']
      const b = TR['canvas.nodeKind.' + kind]
      const c = TR['node.default.' + kind]
      if (!(a && b && c && a === b && b === c)) mismatched.push(kind + ': ' + [a, b, c].join(' | '))
    }
    expect(mismatched).toEqual([])
  })

  it('the eight names are distinct', () => {
    const names = KINDS.map((k) => TR['canvas.nodeKind.' + k])
    expect(new Set(names).size).toBe(KINDS.length)
  })

  it('a kind named in PROSE uses the same word as the kind itself', () => {
    // The 8x3 check above covers the three keys that ARE the name. A kind is
    // also named inside running sentences, and those are where a rename leaks:
    // settling Drain on `Yutak` and changing only the three names would leave
    // `Gider` in the tour and in the label-timing warning.
    //
    // The prose keys are DERIVED from English, not listed by hand, so a new
    // sentence that mentions a kind joins this check automatically.
    const EN_NAME: Record<(typeof KINDS)[number], string> = {
      pool: 'Pool',
      source: 'Source',
      drain: 'Drain',
      gate: 'Gate',
      converter: 'Converter',
      end: 'End',
      parameter: 'Parameter',
      register: 'Register',
    }
    const NAME_KEYS = new Set(
      KINDS.flatMap((k) => ['palette.' + k + '.name', 'canvas.nodeKind.' + k, 'node.default.' + k]),
    )
    const missing: string[] = []
    for (const kind of KINDS) {
      const word = TR['canvas.nodeKind.' + kind]
      // `End` is a common English word; require the capitalised node sense and
      // a neighbouring kind name so an ordinary "end" does not match.
      const re = new RegExp('(^|[^A-Za-z])' + EN_NAME[kind] + 's?([^A-Za-z]|$)')
      for (const k of KEYS) {
        if (NAME_KEYS.has(k)) continue
        if (!re.test(EN[k])) continue
        if (kind === 'end' && !/Gate|Converter|Drain/.test(EN[k])) continue
        if (!TR[k].includes(word)) missing.push(kind + ' -> ' + k + ': ' + TR[k])
      }
    }
    expect(missing).toEqual([])
  })
})

// ------------------------------------------------------------------ Register
describe('Register is one term, and never `Kayıt`', () => {
  // DECIDED: `Hesaplanan değer`. `Kayıt` means a record or a registration and
  // would contradict this node's defining property — it stores nothing.
  const REGISTER_TERM = 'Hesaplanan değer'
  const KEYS_NAMING_REGISTER = [
    'palette.register.name',
    'canvas.nodeKind.register',
    'node.default.register',
    'inspector.register.noStore',
    'panels.empty.summary',
    'regExpr.pick.listLabel',
    'regExpr.row.wrongKind',
    'regExpr.insert.hint',
    'regExpr.insert.wrongKind',
    'hint.importFirstCommit.body',
  ]

  it('every key that names it uses the one term', () => {
    const missing = KEYS_NAMING_REGISTER.filter(
      (k) => !TR[k].toLocaleLowerCase('tr').includes(REGISTER_TERM.toLocaleLowerCase('tr')),
    )
    expect(missing).toEqual([])
  })

  it('`Kayıt` appears in none of them', () => {
    const KAYIT = /(^|[^\p{L}])kay[ıi]t/iu
    const bad = KEYS_NAMING_REGISTER.filter((k) => KAYIT.test(TR[k]))
    expect(bad).toEqual([])
  })

  it('the ban is scoped — it is not a global forbidden word', () => {
    // `Kayıtlı çerçeveler` (saved frames) is correct Turkish and must stay
    // legal outside the Register keys.
    const elsewhere = KEYS.filter((k) => !KEYS_NAMING_REGISTER.includes(k) && /kay[ıi]t/i.test(TR[k]))
    expect(elsewhere.length).toBeGreaterThan(0)
  })
})

// --------------------------------------------------------------------- Drain
describe('Drain is `Gider`, and only the node kind is bare `Gider`', () => {
  // DECIDED by the full-catalog second review. `gider` is the one candidate
  // that carries BOTH senses English `Drain` carries: TDK sense 1 is the
  // channel a liquid flows away through, sense 2 is an expense. `Yutak` is the
  // engineering rendering of `Sink`, and English chose the concrete `Drain`
  // over `Sink` on purpose. `Çıkış` was rejected by measurement — it already
  // means the output buffer, in `modules.bufferedStep.blurb` and in the module
  // label overlay (`Çıkış kuyruğu`).
  //
  // The cost of `Gider` is that `gider` is also an ordinary noun, and three
  // template labels use it that way. The measured distinction is CASE plus a
  // modifier: the node kind is always the bare capitalised `Gider`, an expense
  // is always lowercase and modified (`Toplam gider`, `Su gideri`). That is
  // what this section pins, so a future label cannot blur the two.
  const DRAIN_TERM = 'Gider'
  const KEYS_NAMING_DRAIN = [
    'palette.drain.name',
    'canvas.nodeKind.drain',
    'node.default.drain',
    'inspector.labelTiming.warnSourceNotRouter',
    'inspector.ends.reverse.reason.labelRouterSource', // §ER19 Reverse
    'tour.desktop.pieces.body',
    'connect.refused.changeRouterSource', // 2026-10: the Connect tool's refusal
  ]
  // whole word, so `Giderilen` (from `gidermek`, to clear) is not a match
  const BARE = /(^|[^\p{L}])Gider([^\p{L}]|$)/u

  it('the English original of each of these keys mentions Drain', () => {
    // derived, not asserted by hand — a new sentence that names Drain in
    // English and is missed here makes this list wrong and the next test fail
    const derived = KEYS.filter((k) => /(^|[^A-Za-z])Drains?([^A-Za-z]|$)/.test(EN[k]))
    expect(derived.slice().sort()).toEqual(KEYS_NAMING_DRAIN.slice().sort())
  })

  it('every key that names it uses the one term', () => {
    const missing = KEYS_NAMING_DRAIN.filter((k) => !TR[k].includes(DRAIN_TERM))
    expect(missing).toEqual([])
  })

  it('`Yutak` and `Çıkış` appear in none of them', () => {
    const REJECTED = /(^|[^\p{L}])(Yutak|Çıkış)([^\p{L}]|$)/u
    expect(KEYS_NAMING_DRAIN.filter((k) => REJECTED.test(TR[k]))).toEqual([])
  })

  it('bare `Gider` appears nowhere else in the catalog', () => {
    const stray = KEYS.filter((k) => !KEYS_NAMING_DRAIN.includes(k) && BARE.test(TR[k]))
    expect(stray).toEqual([])
  })

  // (the module label overlay left with the bundled modules in v0.29.0)
  it('no template label is a bare `Gider` either', () => {
    const bad: string[] = []
    for (const [tpl, map] of Object.entries({ ...tplTr, ...trFrames })) {
      for (const [id, v] of Object.entries(map)) if (BARE.test(v)) bad.push(tpl + '/' + id + ': ' + v)
    }
    expect(bad).toEqual([])
  })

  it('the ban is on the bare capitalised form, not on the root', () => {
    // `Toplam gider` / `Su gideri` are correct Turkish for an expense and must
    // stay legal — otherwise this section would be a global forbidden word.
    const asExpense = Object.values(tplTr).flatMap((m) =>
      Object.values(m).filter((v) => /\p{L}\s+gider/u.test(v)),
    )
    expect(asExpense.length).toBeGreaterThan(0)
  })
})

// ------------------------------------------------------- a slot takes no suffix
describe('a runtime slot never carries a Turkish suffix', () => {
  // Turkish is agglutinative and the suffix's vowel harmony and buffer
  // consonant both depend on the last sound of the word it attaches to. A slot
  // holds text the user typed, so `{label}i sil` is wrong for half of what a
  // user can type and `{label}'in` only moves the same error behind an
  // apostrophe. The rule is that a CLASSIFIER NOUN takes the suffix instead
  // (`«{label}» çerçevesini`), and this is the invariant that enforces it.
  //
  // A plain slot only — `{n, plural, …}` opens with a comma, so the pattern
  // below cannot match it.
  const SLOT = '\\{\\s*[A-Za-z0-9_]+\\s*\\}'
  // ASCII ', RIGHT SINGLE QUOTATION MARK, MODIFIER LETTER APOSTROPHE — all
  // three are used to attach a Turkish suffix to a name in the wild.
  const APOS = [0x27, 0x2019, 0x02bc].map((c) => String.fromCharCode(c)).join('')
  const DIRECT = new RegExp(SLOT + '\\p{L}', 'u')
  const VIA_APOSTROPHE = new RegExp(SLOT + '[' + APOS + ']\\p{L}', 'u')

  it('no slot is followed directly by a letter', () => {
    expect(KEYS.filter((k) => DIRECT.test(TR[k]))).toEqual([])
  })

  it('no slot is followed by an apostrophe and a letter', () => {
    expect(KEYS.filter((k) => VIA_APOSTROPHE.test(TR[k]))).toEqual([])
  })

  it('the two patterns actually fire — both forms of the mistake are caught', () => {
    // Falsification in the test itself: the guards above only mean something
    // if these are the strings they would have rejected.
    const RSQ = String.fromCharCode(0x2019)
    expect(DIRECT.test('«{label}» çerçevesini sil')).toBe(false)
    expect(DIRECT.test('{label}i sil')).toBe(true)
    expect(DIRECT.test('{label} sil')).toBe(false)
    expect(VIA_APOSTROPHE.test('{label}' + RSQ + 'ın değeri')).toBe(true)
    expect(VIA_APOSTROPHE.test("{label}'in değeri")).toBe(true)
    expect(VIA_APOSTROPHE.test('{label}i sil')).toBe(false)
    // an ICU plural opener is not a slot
    expect(DIRECT.test('{n, plural, one {# düğüm} other {# düğüm}}')).toBe(false)
  })

  it('the catalog really does use slots, so the guards are not vacuous', () => {
    const withSlot = KEYS.filter((k) => new RegExp(SLOT).test(TR[k]))
    expect(withSlot.length).toBeGreaterThan(100)
  })
})

// ------------------------------------------------ parser position vs column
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

  it('the parser messages say `karakter` and never `sütun`', () => {
    for (const k of PARSER_KEYS) {
      expect(TR[k], k).toContain('karakter')
      expect(TR[k].includes('sütun'), k).toBe(false)
    }
  })

  it('the table messages say `sütun` and never `karakter`', () => {
    for (const k of TABLE_KEYS) {
      expect(TR[k], k).toContain('sütun')
      expect(TR[k].includes('karakter'), k).toBe(false)
    }
  })
})
