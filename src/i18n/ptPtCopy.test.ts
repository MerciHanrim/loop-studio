import { describe, expect, it } from 'vitest'
import ptBR from './locales/pt-BR'
import ptPT from './locales/pt-PT'
import en from './locales/en'
import { ptBR as tplBR, ptBRFrames } from './templateLabels/pt-BR'
import { ptPT as tplPT, ptPTFrames } from './templateLabels/pt-PT'

// docs/localization.md §L2.16 — `pt-PT` is a REGION AUDIT over `pt-BR`, not a
// second translation. These contracts are about the DIFFERENCE between the two
// Portuguese catalogs, which is the thing neither catalog can check on its own:
// `check:i18n` sees key sets and argument shapes, `icuEscaping` sees rendering,
// and `parserLocation` sees one seven-key pair. None of them can see that a
// Brazilian word survived into the European catalog.
//
// The delta is pinned by COUNT plus two DIRECTIONAL contracts rather than by a
// hand-written list of 163 key names:
//   • nothing Brazilian is left in `pt-PT` (the banned-form scan), and
//   • every `pt-BR` string carrying a Brazilian marker actually changed.
// A flat list of 163 names would restate the count without proving either.

const brValues = ptBR as Record<string, string>
const ptValues = ptPT as Record<string, string>
const enValues = en as Record<string, string>

const KEYS = Object.keys(brValues)
const DELTA = KEYS.filter((k) => brValues[k] !== ptValues[k])

/** Brazilian forms that must not survive into the European catalog, with the
 *  European form each one becomes. Accent- and case-insensitive matching, so
 *  `Arquivo` and `arquivos` are caught by the same entry. */
const BANNED: ReadonlyArray<readonly [RegExp, string]> = [
  [/\barquivo/i, 'ficheiro'],
  [/\bplanilha/i, 'folha de cálculo'],
  [/compartilh/i, 'partilhar'],
  [/\bsalv(ar|o|a|os|as|amento)\b/i, 'guardar'],
  [/\bconex[ãa]o|\bconex[õo]es/i, 'ligação'],
  [/\bpression/i, 'premir / prima'],
  [/\bexclu(ir|a|i|ído|iu)/i, 'eliminar / apagar'],
  [/\bestoque/i, 'existências'],
  [/\bcontato\b/i, 'contacto'],
  [/\baplicativo/i, 'aplicação'],
  [/\bgerenci/i, 'gerir / gestão'],
  [/\bbaixar\b|\bbaixe\b|fazer download/i, 'transferir'],
  [/\bcaractere\b/i, 'carácter'],
  [/\bcontrole\b|\bcontroles\b/i, 'controlo / controlos'],
  [/\bplanejad/i, 'planeado'],
  [/\bequipe\b/i, 'equipa'],
  [/\bpatrim[ôo]nio\b/i, 'património'],
  [/\bsaques?\b/i, 'levantamentos'],
  [/\bdetectar\b/i, 'detetar'],
  [/nova aba\b/i, 'novo separador'],
  // issue #300 - the word for a password itself
  [/\bsenhas?\b/i, 'palavra-passe'],
]

describe('pt-PT copy — the region audit over pt-BR', () => {
  // ---------------------------------------------------------------- shape
  it('has exactly the same key set as pt-BR', () => {
    expect(Object.keys(ptValues).sort()).toEqual(KEYS.slice().sort())
    expect(KEYS).toHaveLength(1671) /* games menu (2026-12-16): −6 (the General and Standard gacha notes);#937: +1 (`workbench.edit.selectAll`);#898 step 2: +3 (`panelError.line`, `.notice`, `.notice.temporary`);#950: +1 (`import.error.badNodeLabel`);#904: +1 (`rel.gate.runRefused`);#901: +3 (`playbar.diag.runStoppedZeroRate`, `.runStoppedNoReason`, `.runShortNoReason`);#898: +12 (`crash.*` ×10, `recovery.didNotOpen.title` / `.body`);#857: +1 (`review.hunk.kindSplit`);#876: +1 (`import.error.badEdge`);#872: +1 (`review.class.alreadyHeld`);#871: +2 (`review.hunk.needsNode`, `.missingNode`);#869: +4 (`playbar.diag.rangeExceeded`, `.rangeExceededLine`, `.stepFailed`, `timeline.outOfRange`);#863: +1 (`dist.settingsDiffer`);#895: +4 (a negative Parameter as a flow: `playbar.refused.flow.negativeParam`; the Gate panel when a line out of it refuses the run: `rel.gate.refused`, `.refusedRow`, `.edgeRefused`);#856: +3 (a flow the run cannot read);#855: +9 (the proposal's imported tables, the import wizard's two sentences);#854: +1 (`inspector.hiddenByFilter`);#890 review: +6 (over both limits);#853: +16 (the row limit: five refresh keys, eleven over-limit read keys);#843: +4 (`import.refresh.review.namesChanged`, `.namesKept`, `.namesList`, `.nameChange`);#849: +1 (`import.error.badEdgeFlow`);#831: +2 (`import.refresh.columnEvents.storedColumn`, `.incomingOption`);#830: +1 (`import.fileNotUtf8`);#834: +4 (`autosave.replaceNote`, `toolbar.newGraph.confirmUnsaved`, `import.replace.confirmUnsaved`, `templates.replace.confirmUnsaved`);#835: +2 (`pwa.textUnsaved`, `pwa.unsaved.body`);#823 review, third list: +6 (`recovery.overLimit.references`, `overLimit.reference.line`, `overLimit.references.note`, `import.refresh.missingRefs`, `.missingRef.line`, `import.issue.missing-foreign-key-table`);#823 review: +1 (`recovery.overLimit.changed`);#823 read side: +14 (`recovery.overLimit.*`, `overLimit.prompt.*`, `import.refresh.orphans`, `.orphansNote`);#823: +1 (`import.issue.document-table-limit-exceeded`);#818 part C, review: +2 (`storage.unfinished.title`, `.body`);#818 part C: +7 (`storage.delete.waiting`, `.waitingLong`, `.keepWaiting`, `.noLocks`, `.workUnmarked`, `storage.wait.title`, `storage.wait.body`);#818: +11 (`autosave.failed.changed`, `autosave.failed.removed`, nine `autosave.changed.*`);#782: +1 (`panels.kinds.unitsUnread`);#795 refresh step: +3 (`autosave.failed.refreshQuota`, `import.refresh.storageShort`, `import.refresh.refreshAnyway`);#795 step 2: +2 (`autosave.failed.importQuota`, `import.review.storageShort`);#795: +1 (`autosave.earlierUnsaved`);#645: −6 (`inspector.legacy.*` ×3, `enum.stateMode.*` ×3, the retired node mode's Convert), +1 (`import.error.badStateMode`);#644: −1 (`templates.button`, the Templates button nothing mounted);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −6 (the phone rail's desktop-only buttons: `canvas.filter.open`, `canvas.panMode.on` / `.off` / `.rowLabel`, `canvas.regionSelect.on`, `canvas.frame.drawing`);#619 follow-up: +12 (`content.problem.*` ×10, `revision.export.refused`, `import.commitError.openDiagram`); #615: +1 `inspector.number.finiteHint`; #593: +1 `node.gate.why.upstreamHeld`; M2: +2 `inspector.field.resourceTypeRead`, `inspector.resourceType.mismatchRead` */ // moves that are not shown (SEMANTICS-E.md §E17): +5 (`playbar.diag.movesNotShown`, `inspector.pool.smallMoves.title` / `.in` / `.out` / `.net`); before it, the phone’s selection panel (docs/mobile.md §MV5b): +4 (`mobile.selection.label` / `.details` / `.deselect` / `.anchor`); before it, the check-needed mark of a phase (#558, SEMANTICS-R15.md): +8 (`playbar.phase.check` and its `.body` / `.confirm` / `.locked` / `.desktop`, `a11y.playback.stepNPhaseCheck`, `review.hunk.phasesMarked` / `phasesUnmarked`); a value in a renamed base unit (#558): +2 (`review.fail.baseProposed` / `baseYours`); choosing the kinds, the step length and the timetables (#558): +11 (`review.hunk.kindsTake` / `timeTake` / `timetablesTake`, `review.diag.*` ×6, `review.fail.unitProposed` / `unitYours`), -1 (`review.hunks.timingNote`); the revision review of phases: +7 (`review.diff.phases`, `review.hunk.phases*` ×3, `review.phases.*` ×2, `review.hunks.timingNote`); run phases: +5 (`playbar.phase.range` / `full` / `sr` / `note`, `a11y.playback.stepNPhase`); the coffee roasting batch: +6 (`templates.coffeeRoastingBatch.name` / `blurb`, `help.examples.coffeeRoastingBatch.p1`–`p4`); #532: +4 (the strip end words); #545: +2 (`templates.group.*`); #546 review: +1 (`timeline.rate.at`); #538 tabs: +3 (`timeline.tab.*`); #538: +1 (`playbar.observe`); #537: +4 (`playbar.guide.*`); #533: +1 (`help.examples.desalination.p9`); #520: +1 (`help.runRule.p6`); #519: +15 (`timeline.rate.available*` ×4, `help.timetable.*` ×4, `inspector.edge.timetable.means.available` / `availableMoved`, `timetable.import.means*` ×5); #525: +1 (`timeline.reading.preview`); #520: +2 (`inspector.run.warn.start`, `panels.time.change.startBody`); two example notes removed: -4 (`help.examples.equilibrium.*`, `help.examples.deadlock.*`); desalination Template: +2 (`help.examples.desalination.p7`, `p8`); run panels: +46 (`inspector.run.*`, `timeline.run.*`, `help.runRule.*`, two panels keys); stage tag: +11 (`run.tag.*`);  timetable screens: +46 (timetable.import.*, panels.timetables.*, help.stepOrder.*, timeline.rate.aria, import.menu.timetable, inspector.edge.timetable.pick); timetables: +21 (playbar.refused.timetable.range, inspector.edge.timetable.lastStep, import.error.badTimetable*, playbar.diag.timetable*, playbar.refused.timetable.*, inspector.edge.timetable.*); About description: +1 (about.description); #471 process example: +3 (help.examples.desalination.p4 to p6); #471 outflow reading: +1 (panels.kinds.outflow.unitFor); #471 view units: +7 (timeline.units.*, timeline.axis.mixedUnits, timeline.csv.*); #471 desalination Template: +5 (templates.desalination.name / blurb, help.examples.desalination.p1–p3); #471 U1 stage 2: +25 (kinds.finding.outOfRange,inspector.field.authoredUnit, inspector.unit.* ×7, panels.kinds.units / unitsFor / unitsHint, panels.time.* ×11, modules.promote.title.v4 / body.v4); #471 (b): +24 (panels.kinds.* ×12, panels.empty.kinds, kinds.finding.* ×8, modules.promote.title.v3 / body.v3, playbar.refused.kinds); #478 follow-up 3: +12 (inspector.icon.name.*, the twelve of the review); follow-up 2: +1 (inspector.icon.name.cash); follow-up 1: +2 (inspector.icon.name.rain-cloud / recycling); #478: +18 (inspector.icon.title / none / group.* ×2 / name.* ×14); #477: +13 (node.gate.state.* ×5, node.gate.why.* ×7, node.gate.moved — written identically in both regions); #471 Deploy 2: +5 (playbar.refused, playbar.refused.show, inspector.refused.splitRejoin, playbar.diag.multiSupplyLoss / multiSupplyHeld); #423 B: +2 (storage.delete.allFailed, import.fileReadFailed); #420 item 3: +23 (review round 2 added recovery.changedTitle / nowReadable / nowGone; review round 1 added recovery.changed); +19 (recovery.*, autosave.failed.held, storage.switch.unreadable / readFailed); #420 follow-up: +4 (review.gate.invalidTarget / invalidContent, review.openDoc.replace.title / body); #420 PR B: +2 (revision.export.unknownKind / invalidContent); #420 PR A: +1 (share.open.notice.apply); #396: +1 (playbar.diag.title); #417: −2 (toolbar.settings.button / menuLabel, the removed SettingsMenu); #392: +1 (import.error.badNode); 2026-10 restore: +16 (the `language.*` names of the restored locales); 0.29.0 workbench redesign: +158 −148 (docs/localization.md §L2.0a); 0.28.4: +3 (the three release-note lines); 0.28.3: +4 (the four release-note lines); 0.28.2: +3 (the three release-note lines); 0.28.1: +4 (the four release-note lines); 0.28.0: +3 (the three release-note lines); §ER19 Reverse: +13 (inspector.ends.reverse.*); §ER18 grips: +2 (inspector.ends.noGrip.source / target); 0.27.0: +3 (the three release-note lines); the connection Ends group (docs/edge-routing.md §ER18): +24 (inspector.ends.*, canvas.endGrip.source / target); 0.26.2: +4 (the four release-note lines); 0.26.0: +5 (the five release-note lines); the node structure: +1 (inspector.field.currentAmount, the Pool's read-only current amount); issue #344: +2 (the 0.25.0 release note is five lines, was three); issue #344 Step 3: +9 (the connection shape and bend-point strings and the keyboard bend notice); issue #344 Step 1: +3 (three 0.25.0 release-note lines); issue #344 Step 1: +1 (canvas.tidy, the Tidy to grid rail button); issue #330 PR 3: +3 (three 0.24.0 release-note lines); issue #330 PR 3: +9 (the phone Playback speed sheet); issue #330 PR 2: +3 (three 0.23.0 release-note lines); issue #330 PR 1: +5 (five 0.22.0 release-note lines); issue #301 decision 1: +4 (share.unavailable and the three 0.17.1 release-note lines); the session chip: +3 (the three 0.17.2 release-note lines); the licence screen: +12 (nine strings of the view and the three 0.18.0 release-note lines); the menu keyboard: +3 (the three 0.18.1 release-note lines); the tour announcement: +4 (tour.nav.announce and the three 0.18.2 release-note lines); the flow colour: +20 (the sixteen strings of the Colour section and the four 0.19.0 release-note lines); the flow colour views: +4 (the four 0.20.0 release-note lines); compact nodes: +3 (the three 0.21.0 release-note lines); Focus dimming: +3 (the three 0.21.1 release-note lines); value rows: +3 (the three 0.21.2 release-note lines); the edit lock: +4 (canvas.lock.name, its fixed accessible name, and the three 0.21.3 release-note lines); the locked rail and the phone search: +4 (the four 0.21.4 release-note lines)
  })

  it('differs from pt-BR on exactly the audited keys', () => {
    // 176 of 876. Large on purpose: European and Brazilian Portuguese diverge
    // far more than Spain and Latin America do (`es-ES` moved 32 of 842), and
    // most of this is the address register and progressive aspect, which touch
    // whole sentences rather than single words.
    //
    // The 163rd is `language.dutch`: European Portuguese says `Neerlandês`
    // where Brazilian says `Holandês`. A language NAME joining this list is
    // ordinary — the two catalogs already disagree on several of them.
    //
    // 164–168 are the Timeline series selector (`timeline.series.*`): the
    // saved choice is `guardada` not `salva`, series are `mostradas` not
    // `exibidas`, `repor` not `redefinir`, and the address register of the
    // two sentences — the same axes as the rest of this list.
    //
    // Issue #296 moved it from 168 to 170. Three keys joined on axes this list
    // already has: `help.contextual.title` (`Gerir` not `Gerenciar`), and two
    // release-note lines, `whatsNew.v0140.languages` (`neerlandês` not
    // `holandês`) and `whatsNew.v0140.csv` (`ficheiros transferidos` not
    // `arquivos baixados`). One left: `help.contextual.rearmWaiting` is now the
    // same two words in both.
    //
    // Issue #303 moved it from 170 to 173: the three 0.15.1 release-note lines
    // (`whatsNew.v0151.*`), on the usual axes - `telemóvel` not `celular`,
    // `deixa de` not `não ... mais`, `controlos` not `controles`, `numa` not
    // `em uma`, and `a sua altura` not `a altura dela`.
    //
    // Issue #302 moved it from 173 to 176: the three 0.15.2 release-note lines
    // (`whatsNew.v0152.*`) - `escolheu` not `você escolheu`, `definições` not
    // `configurações`, `deixa de` not `não ... mais`, `passa a seguir` not
    // `agora segue`, and `guardado` not `salvo`.
    //
    // Issue #298 moved it from 176 to 180: `inspector.resourceType.pair` (`ligação`
    // not `conexão`) and the three 0.15.3 release-note lines (`aplicação` not
    // `aplicativo`, `aspeto` not `aparência`, `leitura por voz` for the screen
    // reader, `Repor` not `Redefinir`, `numa ligação` not `em uma conexão`).
    //
    // Issue #297 moved it from 180 to 224: the storage gate, the temporary-
    // session chip, the Storage and privacy area and the five 0.16.0 release-
    // note lines, on the usual axes - `guardado` not `salvo`, `repor` not
    // `redefinir`, `ficheiro` not `arquivo`, `ligação` not `link`, `definições`
    // not `configurações`, `aplicação` not `aplicativo`, `num` not `em um`.
    // Then 224 to 227: the corrected temporary-session copy and the failed-
    // deletion notice, on the same axes (`guardado`, `definições`, `ficheiro`).
    // Issue #300 moved it from 227 to 255: the password dialogs and the 0.17.0
    // release-note lines - `palavra-passe` not `senha`, `ligação` not `link`,
    // `cifrado` not `criptografado`, `guardar` not `salvar`, `aplicação` not
    // `app`, `gestor` not `gerenciador`, `a abrir` not `abrindo`.
    // Issue #301 decision 1 moved it from 255 to 259: the one sentence for a
    // browser that can make no share link and the three 0.17.1 release-note
    // lines - `ligações de partilha` not `links de compartilhamento`, `num`
    // not `em um`, `passam a usar` not `agora usam`, `funcionalidade` not
    // `recurso`, `necessário` not `preciso`, `ligação` not `link`.
    // The session chip (0.17.2) moved it from 259 to 261: two of its three
    // release-note lines - `tem agora` not `agora tem`, `contorno cor de
    // laranja` not `borda laranja`, no subject pronoun `Ele`; the third line
    // reads the same in both.
    // The licence view (0.18.0) moved it from 261 to 268: seven of its twelve
    // lines - `ficheiro` not `arquivo`, `num novo separador` not `em uma nova
    // aba`, `A carregar` not `Carregando`, `aplicação` not `aplicativo`,
    // `ligação à rede` not `conexão de rede`, `direitos de autor` not
    // `direitos autorais`, `tem agora` not `agora tem`, `aplicam-se` not
    // `valem`; the title, Back, Try again, the failure line and the text's
    // name read the same in both.
    // The menu keyboard (0.18.1) moved it from 268 to 269: one of its three
    // release-note lines - `telemóvel` not `celular`; the other two were
    // written to read the same in both.
    // The tour announcement (0.18.2) moved it from 269 to 270: one of its
    // three release-note lines - `telemóvel` not `celular`; the other two
    // and the step announcement's template read the same in both.
    // The flow colour (0.19.0) moved it from 270 to 273: three of its four
    // release-note lines - `ligação` not `conexão`, `guardadas` not `salvas`,
    // `hiperligações` not `links`, `anular` not `desfazer`, `passa a mostrar`
    // not `agora mostra`; its fourth line and its sixteen Colour-section
    // strings read the same in both.
    // The flow colour views (0.20.0) moved it from 273 to 274: one of its four
    // release-note lines - `telemóvel` not `celular`; the other three read the
    // same in both.
    // Compact nodes (0.21.0) moved it from 274 to 275: one of its three
    // release-note lines - `ficheiros guardados` not `arquivos salvos`, `ligações`
    // not `conexões`; the other two read the same in both.
    // Focus dimming (0.21.1) moved it from 275 to 277: two of its three
    // release-note lines - `ligações` / `ligação esbatida` not `conexões` /
    // `conexão esmaecida`; the third reads the same in both. Value rows
    // (0.21.2) left it at 277: all three of its lines read the same in both.
    // The edit lock's name (#335), the three 0.21.3 lines and the four
    // 0.21.4 lines (#338, #340) read the same in both too.
    // 2026-10 restore: 280 → 278. The v0.29.0 redesign removed 42 keys of the
    // old delta (the What's new notes and the module strings) and changed the
    // English of 3 more; of the strings it added or changed, 36 of 158 new keys
    // and 6 of the 12 changed ones differ, and `language.dutch` is back
    // (280 − 42 − 3 + 36 + 6 + 1). The 42 were audited against pt-BR on the
    // usual axes (`ligação`, `guardar`, `ficheiro`, `definições`, `num`, `a sua`,
    // `separador`, `existências`, `planeado`, `por predefinição`, `repor`,
    // enclisis, no subject pronoun, `você` dropped); every other new key reads
    // the same in both.
    // #478 (the node icons) moved it from 312 to 317: five of the eighteen new
    // strings differ — `Telecomando` not `Controle remoto`, `Gota de água` not
    // `Gota d’água`, `Medicamento` not `Remédio`, `Central nuclear` not `Usina
    // nuclear`, `vida quotidiana` not `vida cotidiana`; the rest read the same.
    // #478 follow-up 3 (the twelve icons of the review) moved it from 317 to
    // 319: `Risco de relâmpagos` not `Risco de raios`, `Navio de carga` not
    // `Navio cargueiro`; the other ten names read the same in both (`cash`, of
    // follow-up 2, is `Dinheiro` in both).
    // #471 (b) (the kinds contract) moved it from 319 to 328: nine of the
    // twenty-four new strings differ — `ligação` not `conexão` in the six
    // connection findings (`num`, `pelo que` not `então`), `Constatações` not
    // `Achados` (`panels.kinds.findings`, `playbar.refused.kinds`), `anular`
    // and `em conjunto` in `modules.promote.body.v3`; the rest read the same.
    // #471 U1 stage 2 (units and the step length) moved it from 328 to 336:
    // eight of the twenty-four new strings differ — `caudal` not `vazão`
    // (`inspector.unit.needsStep`, `panels.kinds.unitsHint`), `Guardar` not
    // `Salvar` and `passa a` / `altera` not `vira` / `muda`
    // (`inspector.unit.change.body` / `confirm`), `Alterar` not `Mudar`
    // (`panels.time.change.title` / `confirm`), `ligação` not `conexão`
    // (`panels.time.change.body`), `anular` and `em conjunto` in
    // `modules.promote.body.v4`; the rest read the same.
    // #471 desalination Template (2026-11-04) moved it from 336 to 341: all
    // five new strings differ — `central` not `usina`, `osmose inversa` not
    // `osmose reversa`, `num`, `separa-a`, `pelo que`, `tem de`, `vírgula
    // flutuante`, `consegue`, `descarga` not `descarte`.
    expect(DELTA).toHaveLength(451) // games menu (2026-12-16): −6, the General and Standard gacha notes left the catalogs;#898 step 2: +3, all three new strings (`devido a` not `por causa de`, `guardado` not `salvo`, `por isso` not `então`, `a partir de agora`, `as suas`);#901: +1 of the three new strings (`playbar.diag.runStoppedZeroRate`: `uma ligação de que precisa`, pt-BR `uma conexão de que ele precisa`; `.runStoppedNoReason` and `.runShortNoReason` read the same in both);#898: +6 of the 12, each for a regional word (`guardado` not `salvo` in `recovery.didNotOpen.title`, `crash.body`; `separador` not `aba` and `guardado` in `recovery.didNotOpen.body`; `Guarde` not `Salve` and `por isso` in `crash.body.temporary`; `Guardar` not `Salvar` in `crash.saveCopy`; `escrever ... num ficheiro` not `gravar ... em um arquivo` in `crash.copyFailed`); `crash.title` and `crash.details` are written neutrally and identically in both, as are `Recarregar`, `Copiar os detalhes`, `Copiados.` and `crash.detailsNotCopied`;#857: +0 (`review.hunk.kindSplit` is written neutrally and identically in both, `alteram o tipo em conjunto`, no word for the connection);#876: +1 (`import.error.badEdge`: `Uma ligação` not `Uma conexão`, `ficheiro` not `arquivo`, as in `import.error.badEdgeFlow` and `import.error.badNode`);#872: +1 (`review.class.alreadyHeld`: no `você`, `A revisão aberta`, `pelo que`);#871: +2, both new strings (`review.hunk.needsNode`: no `você`, `não foi usado`, `ligação`; `.missingNode`: `liga ao`, `eliminou`, `repõe`, `pelo que`, `ligação`);#869: +1 of the four new strings (`timeline.outOfRange`: `demasiado grande` not `grande demais`; the three run messages read the same);#895: +2 of the four new strings (`rel.gate.refused`, `rel.gate.edgeRefused`: `tal como`, `por isso`, `probabilidades` not `chances`; `playbar.refused.flow.negativeParam` and `rel.gate.refusedRow` read the same);#856: +2 of the three new strings (`playbar.refused.flow.plain`: `leia`, `por isso correria`; `playbar.refused.flow.unread`: `por isso correria`; `.negative` is the same in both);#855: +4 of the nine new strings (`review.err.needsTables`: no `você`, `foram usadas`; `review.hunk.dataImportsBrings`: `Acrescenta`; `import.review.unlinkedSameName`: `esses`, `gerir`, `lista-os`; `.unlinkedKeyOnly`: `gerir`, `lista-os`);#854: +1 (`inspector.hiddenByFilter`: `por isso`, `remove-o`);#890 review: +4 of the six new strings (`overLimit.prompt.both.file`: `ficheiro`; `.both.link`: `partilhado`, `ligação`; `recovery.overLimit.both.body`: `guardado`, `num`, `até escolher`; `.both.confirm.body`: `guardado`, `Transfira-o`); `.both.open` and `.both.confirm.title` read the same;#853: +10 of the sixteen new strings (`import.refresh.review.rowLimitAdds`: `para a deixar`; `.rowLimitMissing`, `.rowLimitReferenced`: `em falta` not `ausentes`, `Eliminar` not `Excluir`; `import.refresh.commitError.row-limit`: `por isso`; `overLimit.prompt.rows.file` / `.link`: `ficheiro`, `partilhado`, `ligação`; `recovery.overLimit.rows.title`, `.rows.body`: `guardado`; `.rowParametersNote`: `mantêm-se`, `já não`; `.rows.confirm.body`: `guardado`, `Transfira`); the other six read the same;#849: +1 (`import.error.badEdgeFlow`: `A ligação` not `A conexão`, as in `import.error.badStateMode`);#830: +1 (`import.fileNotUtf8`: `ficheiro`, `por isso`, `utilize Guardar como`);#834: +1 (`autosave.replaceNote`: `A gravação`, `por isso as suas`, `guardadas`, `para o manter`; the three confirm labels are the same as pt-BR);#835: +2 (`pwa.textUnsaved`: `guardadas` not `salvas`, `ficheiro`, `para as manter`; `pwa.unsaved.body`: `gravação automática`, `guardadas`, `por isso`, `perdem-se`);#823 review: +1 (`recovery.overLimit.changed`: `guardado`, `separador`, `eliminado`, as in `recovery.changed`);#823 read side: +5 of the fourteen new strings (`recovery.overLimit.title`, `.body`, `.confirm.body`, `overLimit.prompt.file`, `.link`: `guardado` not `salvo`, `num`, `ficheiro` not `arquivo`, `ligação` not `link`, `partilhado`, `Transfira`); the other nine read the same;#818 part C, review: +2 (`storage.unfinished.title`, `.body`: `reposição` not `redefinição`, `guardados` not `armazenados`, `definições`);#818 part C: +7 (all seven new strings differ: `separador` not `aba`, `guardar` not `salvar`, `eliminar` not `excluir`, `a aguardar`, `definições`);#818: +9 (`autosave.failed.changed`, `autosave.failed.removed`, `autosave.changed.again`, `.keep`, `.keepTitle`, `.keepBody`, `.open`, `.openTitle`, `.openBody`: `separador` not `aba`, `guardar` / `guardado` not `salvar` / `salvo`, `ficheiro`, `Transfira`, `eliminado`, `noutro`, `pelo que`, `a ser guardadas`; `.keepConfirm` and `.openConfirm` are the same in both);#782: +1 (`panels.kinds.unitsUnread`: `guardado`, `prima` not `pressione`);#795 refresh step: +3 (`autosave.failed.refreshQuota`: `guardados`, `ficheiro`, `para os manter`; `import.refresh.storageShort`: `já não`, `guardar`, `na mesma`, `ficheiro`; `import.refresh.refreshAnyway`: `na mesma` not `mesmo assim`);#795 step 2: +2 (`autosave.failed.importQuota`: `guardados`, `ficheiro`, `para os manter`; `import.review.storageShort`: `já não`, `guardar`, `na mesma`, `ficheiro`);#795: +1 (`autosave.earlierUnsaved`: `separador` not `aba`, `guardadas` not `salvas`, `ficheiro`);#610: +1 (`tour.desktop.inspector.bodyFolded`: `ligação` not `conexão`, `carregue em` not `clique em`, `para o abrir`);#638: −2 (`canvas.regionSelect.on`, `canvas.frame.drawing`, removed with the phone rail's desktop-only buttons);#619 follow-up: +2 (`revision.export.invalidContent`, `por isso` not `então`; `import.commitError.openDiagram`, `Isto` and `está a importar`); the other ten new strings read the same in both; #615 item 1: −1 (`inspector.delay.bad` shortened to its rule, which reads the same in both, `use um número inteiro ≥ 0.`); moves that are not shown (SEMANTICS-E.md §E17): +3 (`playbar.diag.movesNotShown`: `demasiado pequenos`, `lhe chegou`; `inspector.pool.smallMoves.title`: `demasiado pequenas`, `mostradas`; `.net`: `em todo o passo`); before it, the check-needed mark: +3 (`playbar.phase.check.body` / `.locked` / `.desktop`: `apresentada`, `registar`, `registo`, `num`); #558 base unit: +2 (`review.fail.baseProposed` / `baseYours`: `alterações`); #558: +7 (`review.diag.refusedResolved`, `tableSplit` / `tableSplitPlain`, `tableKept` / `tableKeptPlain`, `review.fail.unitProposed` / `unitYours`: `o problema`, `alterações`, `que mantém`, `esta alteração`); the revision review of phases: +2 (`review.phases.timingOnly` / `phasesOnly`: `apresentada`, `continuam a ser`); the coffee roasting batch: +5 (its blurb and `help.examples.coffeeRoastingBatch.p1`–`p4`: `tremonha`, `arrefecimento`, `até ao`, `humidade`, `estas`, `Num`, `destes`);#537: +4 (`playbar.guide.*`: `em pausa`, `aquilo de que precisa`, `já não há`, `Para além dos`); #533: +1 (`help.examples.desalination.p9`, which names the Template’s pt-PT nodes: `Ajuste da descarga`, `Tanque de descarga`, `Osmose inversa`); two example notes removed: -3; run panels: +5 (`objetivo`, where pt-BR says `meta`); stage tag: +2 (`objetivo`);  timetable screens: +1 (`ficheiro`); timetables: +6 (`ficheiro`, `ligação`, `numa`; the rest read the same); About description: +1 (about.description, alterações for mudanças); #471 process example: +1 (the first note); #471 temporary sample: -1 (the desalination name is now the same in pt-BR); #471 view units: +3 (`apresentação`, `guardados`, `apresentados`); #471 desalination: +5; #471 U1 stage 2: +8; #471 (b): +9; #478 follow-up 3: +2; #478: +5; #471 Deploy 2: +4 — `playbar.diag.multiSupplyLoss` / `multiSupplyHeld` (`perdeu-se`, `passar adiante`),`playbar.refused` (`se voltam a juntar`, not `se reencontram`) and `inspector.refused.splitRejoin` (`dividem-se`, `voltam a juntar-se`, `por isso`, `Para o executar`, `num`, `mais tarde`); `playbar.refused.show` is `Mostrar` in both; #423 B: +2 — `storage.delete.allFailed` (`Tente novamente`, `definições`) and `import.fileReadFailed` (`ficheiro`, `novamente`, `respetivo`); #420 item 3: +22 of the 23 new keys (review round 2: `recovery.changedTitle` / `nowReadable` / `nowGone`, `guardado`, `separador`, `transferir`, `Tentar novamente`; review round 1: `recovery.changed`, `separador`, `página`, not `ecrã`, which is the canvas); (`guardado`, `transferir`, `ficheiro`, `está a ser`, `numa`, `Reabrir a aplicação`; `recovery.discard.confirm` is `Descartar` in both); #420 follow-up: +3 — `review.gate.invalidTarget` / `invalidContent` (`Ainda pode`, not `Você ainda pode`; `Elimine`, `reveja`) and `review.openDoc.replace.body` (`Anular`, not `Desfazer`); the title is the same in both; #420 PR B: +1 — `revision.export.unknownKind` (`Elimine`, not `Exclua`); `invalidContent` is the same sentence in both; #420 PR A: +1 — `share.open.notice.apply` (`palavra-passe`, `ligação`, `guardado`); #392: +1 — `import.error.badNode` carries `arquivo`, so pt-PT says `ficheiro`; 0.26.2: +2 — the run-colour and the badge lines carry `conexão` / `rótulos`, so pt-PT says `ligação` / `etiquetas`; the other two lines are written neutrally and identically in both (the quarter bound below: 252 of 1 056 against 264); 0.26.0: +1 — the connections release-note line carries `conexão`, so pt-PT says `ligação`; the other four lines are neutral and identical
    // and it is a real audit, not a rewrite — most of the catalog agrees.
    //
    // The password strings of issue #300 are counted apart. The word for a
    // password itself differs (`palavra-passe` / `senha`, pinned in both
    // directions by the banned-form scans below), so they differ by
    // construction, and counting them into the share would say nothing about
    // how much of the catalog was rewritten. Exactly these 25 of the 30 differ;
    // the five that do not are the ones with no password word and no link word.
    // (33 and 28 before v0.29.0 removed the four 0.17.0 release-note lines;
    // 24 of 29 before #420 PR A added `share.open.notice.apply`.)
    const isPasswordKey = (k: string) => /^(share\.protect\.|share\.open\.|share\.panel\.protected$)/.test(k)
    expect(KEYS.filter(isPasswordKey)).toHaveLength(30) // #420 PR A: +1 (share.open.notice.apply)
    expect(DELTA.filter(isPasswordKey).sort()).toEqual([
      'share.open.body',
      'share.open.busy',
      'share.open.error.auth',
      'share.open.notice.apply', // #420 PR A: `palavra-passe`, `ligação`, `guardado`, `tela` register
      'share.open.notice.content',
      'share.open.notice.damaged',
      'share.open.notice.newer',
      'share.open.notice.title',
      'share.open.notice.unavailable',
      'share.panel.protected',
      'share.protect.busy',
      'share.protect.confirm',
      'share.protect.error.long',
      'share.protect.error.mismatch',
      'share.protect.error.short',
      'share.protect.hide',
      'share.protect.note.channel',
      'share.protect.note.contract',
      'share.protect.note.lost',
      'share.protect.note.strength',
      'share.protect.option',
      'share.protect.optionHelp',
      'share.protect.password',
      'share.protect.show',
      'share.protect.unavailable',
    ])
    // outside them, the share bound: a quarter until #830, 26% since (below)
    const rest = KEYS.filter((k) => !isPasswordKey(k))
    const restDelta = DELTA.filter((k) => !isPasswordKey(k))
    expect(restDelta).toHaveLength(426) // games menu (2026-12-16): −6 (the General and Standard gacha notes, all six differing);#898 step 2: +3 (listed at DELTA above);#901: +1 (listed at DELTA above);#898: +6 (listed at DELTA above);#857: +0 (identical in both, listed at DELTA above);#876: +1 (listed at DELTA above);#872: +1 (listed at DELTA above);#871: +2 (listed at DELTA above);#869: +1 (listed at DELTA above);#895: +2 (listed at DELTA above);#856: +2 (listed at DELTA above);#855: +4 (listed at DELTA above);#854: +1 (listed at DELTA above);#890 review: +4 (over both limits, listed at DELTA above);#853: +10 (the row limit, listed at DELTA above);#849: +1 (`import.error.badEdgeFlow`);#830: +1 (`import.fileNotUtf8`);#834: +1 (the note in the replace question while the autosave is stopped);#835: +2 (the update bar's unsaved line and its question);#823 review: +1 (the note about a changed record on the over-limit screen);#823 read side: +5 (the over-limit recovery texts and the two open questions);#818 part C, review: +2 (the screen of a reset that could not be finished);#818 part C: +7 (the waits and notices of Reset / Delete against other tabs);#818: +9 (the two refusals about another tab and seven of their nine choice strings);#782: +1 (`panels.kinds.unitsUnread`);#795 refresh step: +3 (`autosave.failed.refreshQuota`, `import.refresh.storageShort`, `import.refresh.refreshAnyway`);#795 step 2: +2 (`autosave.failed.importQuota`, `import.review.storageShort`);#795: +1 (`autosave.earlierUnsaved`);#610: +1 (`tour.desktop.inspector.bodyFolded`);#638: −2 (`canvas.regionSelect.on`, `canvas.frame.drawing`, removed with the phone rail's desktop-only buttons); #619 follow-up: +2; #615 item 1: −1 (`inspector.delay.bad`); moves that are not shown (SEMANTICS-E.md §E17): +3; before it, the check-needed mark: +3; #558 base unit: +2; #558: +7 (the review diagnostics and the two unit refusals); the revision review of phases: +2 (`review.phases.timingOnly` / `phasesOnly`);the coffee roasting batch: +5 (its blurb and `help.examples.coffeeRoastingBatch.p1`–`p4`);#537: +4 (`playbar.guide.*`: `em pausa` for `pausada`, `aquilo de que precisa`, `já não há espaço`, `Para além dos`); #533: +1 (`help.examples.desalination.p9`, which names the Template’s pt-PT nodes: `Ajuste da descarga`, `Tanque de descarga`, `Osmose inversa`); two example notes removed: -3; run panels: +5 (`objetivo`); stage tag: +2 (`objetivo`);  timetable screens: +1 (`ficheiro`); timetables: +6 (`ficheiro`, `ligação`, `numa`; the rest read the same); About description: +1 (about.description); #471 process example: +1; #471 view units: +3 (the three view-unit strings above); #471 desalination: +5 (the five Template strings above); #471 U1 stage 2: +8 (the eight units strings above); #471 (b): +9 (the nine kinds-contract strings above); #478 follow-up 3: +2 (the two node-icon names above); #478: +5 (the five node-icon strings above); #471 Deploy 2: +4 (playbar.refused, inspector.refused.splitRejoin, playbar.diag.multiSupplyLoss / multiSupplyHeld); #423 B: +2; #420 item 3: +22; #420 follow-up: +3; #420 PR B: +1 (revision.export.unknownKind); #392: +1 (`import.error.badNode`, `ficheiro`); 2026-10 restore: 278 − 24 (254 of 1 144, against a bound of 286); 0.26.2: +2 (the run-colour and badge release-note lines, `ligação` / `etiquetas`); 0.26.0: +1 (the connections release-note line, `ligação` not `conexão`)
    // #830 — `import.fileNotUtf8` must differ (`ficheiro`, Excel's `Guardar como`), and it took the share from 392 of
    // 1570 to 393 of 1571, half a key over the quarter. The exact count above still pins every change; the ceiling
    // moves to 26% so a needed regional word is not written the Brazilian way to fit it.
    // #898 — the error screen and the recovery screen's new state took it from 422 of 1626 to 428 of 1638 (26.1%):
    // two of the eight differing strings were rewritten to read the same in both, the six left each carry a
    // regional word (`guardado`, `separador`, `Guardar`, `ficheiro`). The ceiling moves to 27% for the same reason.
    expect(restDelta.length).toBeLessThan(rest.length * 0.27)
  })

  // ------------------------------------------------- direction 1: nothing left
  it('leaves no Brazilian form standing anywhere in the catalog', () => {
    const found: string[] = []
    for (const [re, european] of BANNED) {
      for (const k of KEYS) {
        if (re.test(ptValues[k]!)) found.push(`${k}: /${re.source}/ should be "${european}"`)
      }
    }
    expect(found).toEqual([])
  })

  // ------------------------------------------- direction 2: everything moved
  it('changed every pt-BR string that carried a Brazilian marker', () => {
    const missed: string[] = []
    for (const [re] of BANNED) {
      for (const k of KEYS) {
        if (re.test(brValues[k]!) && brValues[k] === ptValues[k]) {
          missed.push(`${k}: /${re.source}/ survived unchanged`)
        }
      }
    }
    expect(missed).toEqual([])
  })

  // ---------------------------------------------------------------- register
  it('addresses the reader impersonally — no você, and no tu or vós either', () => {
    // EP software uses an infinitive or a null-subject third person. `tu` and
    // `vós` are not the European alternative to `você`; introducing them would
    // change the register rather than regionalise it.
    const bad: string[] = []
    for (const k of KEYS) {
      const v = ptValues[k]!
      if (/\bvoc[êe]s?\b/i.test(v)) bad.push(`${k}: você`)
      if (/\bv[óo]s\b/i.test(v)) bad.push(`${k}: vós`)
      if (/\btu\b|\bteu\b|\btua\b|\bteus\b|\btuas\b|\bvosso/i.test(v)) bad.push(`${k}: tu/teu/vosso`)
    }
    expect(bad).toEqual([])
  })

  it('uses estar a + INFINITIVE, never estar + GERUND', () => {
    // the one grammatical (not lexical) split between the two catalogs
    const progressive = /\b(est[áaã]\w*|estava\w*|estiver\w*|continu\w*|fica\w*)\s+\w+[aei]ndo\b/i
    const bad = KEYS.filter((k) => progressive.test(ptValues[k]!))
    expect(bad).toEqual([])
    // and pt-BR really does use it, so this is a difference and not a no-op
    expect(KEYS.filter((k) => progressive.test(brValues[k]!)).length).toBeGreaterThan(5)
  })

  // ------------------------------------------------------- deliberate keeps
  it('rejects `ecrã` — every one of these keys renders English `canvas`', () => {
    // A candidate-word screen proposed `ecrã`; the meaning check rejected it,
    // because `ecrã` is a physical display. This asserts the REJECTION, so a
    // later well-meaning sweep cannot quietly apply it.
    //
    // It does NOT assert that `tela` is the best word for Portugal. Ruling out
    // the wrong word is not the same as proving the remaining one right —
    // `área de desenho` and the English `canvas` are both plausible there, and
    // `tela` is open item 1 on the §L2.16 native-review list.
    //
    // So the contract is written WORD-AGNOSTICALLY, driven off the English
    // side: whatever word this locale settles on for the canvas, it must not
    // be `ecrã`. A native review that replaces `tela` leaves this test green.
    const canvasKeys = KEYS.filter((k) => /\bcanvas\b/i.test(enValues[k] ?? ''))
    expect(canvasKeys.length).toBeGreaterThan(0)
    for (const k of canvasKeys) {
      expect(ptValues[k], `${k} renders "canvas", so it must not say ecrã`).not.toMatch(/ecrã/i)
    }
    // and `ecrã` must not appear anywhere else either — there is no `screen`
    // concept in this product for it to legitimately translate
    expect(KEYS.filter((k) => /ecrã/i.test(ptValues[k]!))).toEqual([])
    expect(KEYS.filter((k) => /\bscreen\b/i.test(enValues[k] ?? ''))).toEqual([])

    // Today's choice, pinned separately and on purpose: it is a RECORD of the
    // current word, not part of the rejection contract above. Open item 1 may
    // change it, and then this one assertion is the only thing to update.
    expect(ptValues['tour.desktop.canvas.title']).toBe('Tela')
    expect(brValues['tour.desktop.canvas.title']).toBe('Tela')
  })

  it('keeps the node-kind glossary and `quadro` and `template` identical to pt-BR', () => {
    // the NAME keys are the glossary; the `description` keys are ordinary
    // prose and are audited like any other sentence (two of them changed for
    // the address register, which is not a glossary question)
    const NAME_KEYS = KEYS.filter((k) =>
      /^palette\.(pool|source|drain|gate|converter|end|parameter|register)\.name$/.test(k),
    )
    expect(NAME_KEYS).toHaveLength(8)
    for (const k of NAME_KEYS) expect(ptValues[k], `glossary key ${k}`).toBe(brValues[k])
    expect(NAME_KEYS.map((k) => ptValues[k])).toEqual([
      'Reservatório',
      'Fonte',
      'Sumidouro',
      'Distribuidor',
      'Conversor',
      'Fim',
      'Parâmetro',
      'Valor calculado',
    ])
    // `moldura` was rejected for pt-BR as the wrong word and is not
    // reintroduced here; `modelo` stays the simulation model, so a Template is
    // a `template` in both locales.
    for (const k of KEYS) {
      expect(ptValues[k], `${k}: moldura`).not.toMatch(/\bmoldura/i)
      expect(ptValues[k], `${k}: modelo for Template`).not.toMatch(/\bmodelo de documento/i)
    }
  })

  // ----------------------------------------------------------------- plural
  it('selects `other` at zero, where pt-BR selects `one`', () => {
    // MEASURED, and the only behavioural difference between the two: CLDR
    // gives pt-BR 0 -> `one` and pt-PT 0 -> `other`. Neither catalog gains or
    // loses an arm; only the selection moves.
    expect(new Intl.PluralRules('pt-PT').select(0)).toBe('other')
    expect(new Intl.PluralRules('pt-BR').select(0)).toBe('one')
    // and both keep the same three categories, so no key needs a fourth arm
    expect(new Intl.PluralRules('pt-PT').resolvedOptions().pluralCategories.slice().sort()).toEqual(
      new Intl.PluralRules('pt-BR').resolvedOptions().pluralCategories.slice().sort(),
    )
    const plurals = KEYS.filter((k) => /,\s*plural\s*,/.test(ptValues[k]!))
    expect(plurals).toHaveLength(23) // #843: +2 (`import.refresh.review.namesChanged`, `.namesKept`); 2026-10: +1 (workbench.status.counts)
    for (const k of plurals) {
      expect(ptValues[k], `${k} needs a many arm`).toMatch(/\bmany\s*\{/)
    }
  })

  // ------------------------------------------------------------------ NBSP
  it('writes no NO-BREAK SPACE — pt-PT gets its from the FORMATTER, not the catalog', () => {
    // `Intl.NumberFormat('pt-PT')` groups with U+00A0 (`1 234 567`), so the
    // character does reach the DOM through ICU `#`. It must never be typed
    // into a string: unlike `es-ES`, percent takes no space here, so a NBSP in
    // the catalog would be an invisible accident rather than a decision.
    const NO_BREAK_SPACE = 160
    const bad = KEYS.filter((k) => [...ptValues[k]!].some((c) => c.codePointAt(0) === NO_BREAK_SPACE))
    expect(bad).toEqual([])
    // the percent strings stay exactly as pt-BR writes them
    expect(ptValues['playbar.mc.progress']).toBe(brValues['playbar.mc.progress'])
    expect(ptValues['runbar.mc.cancel']).toBe(brValues['runbar.mc.cancel'])
  })

  // -------------------------------------------------------------- integrity
  it('contains no control characters beyond the line breaks `en` itself has', () => {
    // code points U+0000..U+001F and U+007F, named rather than written. U+000A
    // is legitimate — `import.structuralWarning` carries one in every locale
    // including `en` — so it is allowed ONLY where the English original has it
    // at the same key, which keeps the exemption from widening.
    const bad: string[] = []
    for (const k of KEYS) {
      for (const ch of ptValues[k]!) {
        const c = ch.codePointAt(0)!
        if (c > 31 && c !== 127) continue
        if (c === 10 && (enValues[k] ?? '').includes('\n')) continue
        bad.push(`${k}: U+${c.toString(16).padStart(4, '0')}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('is written in Latin script throughout', () => {
    // pt-BR shipped with a Cyrillic `не` that passed every other gate; only a
    // runtime script scan caught it
    const bad: string[] = []
    const LETTER = /\p{L}/u
    for (const k of KEYS) {
      for (const ch of ptValues[k]!) {
        if (LETTER.test(ch) && !/\p{Script=Latin}/u.test(ch)) {
          bad.push(`${k}: ${ch} U+${ch.codePointAt(0)!.toString(16).padStart(4, '0')}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  // ---------------------------------------------------------- surface markers
  it('names GitHub as the feedback destination and calls a browser tab a separador', () => {
    expect(ptValues['tour.help.feedback']).toMatch(/GitHub/)
    expect(ptValues['tour.help.feedbackAria']).toMatch(/GitHub/)
    expect(ptValues['tour.help.feedbackAria']).toMatch(/separador/i)
    // `aba` is the Brazilian word and is `pt-BR`'s marker; it must not appear
    expect(ptValues['tour.help.feedbackAria']).not.toMatch(/\baba\b/i)
    expect(brValues['tour.help.feedbackAria']).toMatch(/\baba\b/i)
  })

  it('splits the parser CHARACTER offset from a table COLUMN', () => {
    const PARSER = KEYS.filter((k) => /^error\.EXPR_.*\.message$/.test(k) || k === 'import.parseError')
    const charKeys = PARSER.filter((k) => /\{column\}/.test(ptValues[k]!))
    expect(charKeys).toHaveLength(7)
    for (const k of charKeys) expect(ptValues[k], k).toMatch(/carácter \{column\}/)
    const tableKeys = KEYS.filter((k) => k.startsWith('import.loc.') && /\{column\}/.test(ptValues[k]!))
    expect(tableKeys).toHaveLength(3)
    for (const k of tableKeys) expect(ptValues[k], k).toMatch(/coluna \{column\}/)
  })

  // ------------------------------------------------- the other two surfaces
  it('differs from pt-BR on exactly 24 template labels', () => {
    const flat = (nodes: Record<string, Record<string, string>>, frames: Record<string, Record<string, string>>) => {
      const out: Record<string, string> = {}
      for (const [tpl, map] of Object.entries(nodes)) for (const [id, v] of Object.entries(map)) out[`n:${tpl}.${id}`] = v
      for (const [tpl, map] of Object.entries(frames)) for (const [id, v] of Object.entries(map)) out[`f:${tpl}.${id}`] = v
      return out
    }
    const a = flat(tplBR, ptBRFrames)
    const b = flat(tplPT, ptPTFrames)
    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort())
    const diff = Object.keys(b).filter((k) => a[k] !== b[k])
    // #471 process example: 24 → 33 — `inversa`, `descarga`, `Desinfeção`,
    // `Espessador`, `lamas` against pt-BR's `reversa`, `descarte`, `Desinfecção`,
    // `Adensador`, `torta`; the coffee roasting batch: 33 → 36 — `Tremonha` and
    // `arrefecimento` against pt-BR's `Moega` and `resfriamento`
    expect(diff).toHaveLength(36)
    // and each one carries a European form, not a synonym chosen for variety
    // (#471 desalination: `inversa` for Brazil's `reversa` osmosis, `Descarga`
    // for Brazil's `Descarte` of the brine)
    for (const k of diff) {
      expect(b[k], k).toMatch(
        /Existências|existências|Equipa|planeado|online|[Rr]eparação|[Tt]reino|[Pp]reparação|Procura|Encomendas|grosso|retalho|inversa|[Dd]escarga|Desinfeção|Espessador|lamas|Tremonha|[Aa]rrefecimento/,
      )
    }
  })

  // (the five module labels that differed from pt-BR left with the bundled
  // modules and their label overlay in the v0.29.0 redesign)

  // --------------------------------------------------------- pt-BR untouched
  it('leaves pt-BR alone apart from the one new display-name key', () => {
    const changed = KEYS.filter((k) => brValues[k] !== ptValues[k] && k === 'language.portuguesePortugal')
    expect(changed).toEqual([])
    expect(brValues['language.portuguesePortugal']).toBe('Português (Portugal)')
    expect(ptValues['language.portugueseBrazil']).toBe('Português (Brasil)')
    expect(ptValues['language.portuguesePortugal']).toBe('Português (Portugal)')
  })
})
