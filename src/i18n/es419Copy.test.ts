import { describe, expect, it } from 'vitest'

import en from './locales/en'
import es419 from './locales/es-419'
import { es419 as es419Templates, es419Frames } from './templateLabels/es-419'

// docs/localization.md §L2.13 — the mechanical half of the `es-419` copy
// review. `check:i18n` already proves the key set and the ICU ARGUMENT SHAPE
// match `en`; what it cannot see is the prose itself, so everything here is a
// property of the Spanish text.
//
// SCOPE IS THE POINT. A word is only banned where it would be wrong:
//
//   - the Iberian style words are rejected everywhere, because there is no
//     surface in this product where `vosotros` or `fichero` is right;
//   - a glossary alternate is rejected only on the surface that owns the term
//     (`registro` is the wrong word for a Register node and the RIGHT word for
//     a log or a record, `puntuación` for a score, `gráfico` for a chart);
//   - `grafo` vs `gráfico` is decided per key BY THE ENGLISH SOURCE — English
//     says "graph" or it says "chart", and the Spanish must follow;
//   - an English token is allowed either everywhere (a product name, a file
//     format, a Spanish/English homograph) or on named keys only (the sample
//     CSV's own headers, the resource-type tokens, the gacha vocabulary). A
//     blanket token allowlist would hide an untranslated sentence elsewhere.
//
// `móvil` is deliberately on no list. It is the ordinary Latin American word
// for a phone and the catalog uses it against `computadora`.

type Key = keyof typeof en

const entries = Object.entries(es419) as [Key, string][]

// The bundled modules (`buffered-step`, `reward-split`) and their label
// overlay were removed in the v0.29.0 workbench redesign; File ▸ Save / Insert
// saved structure replaced them, so the surface is the catalog plus Templates.
const templateLabels: [string, string][] = [
  ...Object.entries(es419Templates).flatMap(([tpl, map]) =>
    Object.entries(map).map(([node, label]) => [`tpl:${tpl}:${node}`, label] as [string, string]),
  ),
  ...Object.entries(es419Frames).flatMap(([tpl, map]) =>
    Object.entries(map).map(([f, label]) => [`frame:${tpl}:${f}`, label] as [string, string]),
  ),
]

/** every Spanish string the product can show */
const surface: [string, string][] = [...entries, ...templateLabels]

/** ICU machinery out, arm BODIES kept — they are prose and must be checked */
const prose = (s: string) =>
  s
    // a number-format argument (`{w, number}`, `{chance, number, ::percent .#}`,
    // new with the 2026-10 Gate panel) is machinery as a whole
    .replace(/\{\s*[A-Za-z_][A-Za-z0-9_]*\s*,\s*number\b[^{}]*\}/g, ' ')
    .replace(/\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}/g, ' ')
    .replace(/\{\s*[A-Za-z_][A-Za-z0-9_]*\s*,\s*(?:plural|select|selectordinal)\s*,/g, ' ')
    .replace(/\b(?:zero|one|two|few|many|other)\s*\{/g, ' ')
    .replace(/[{}#]/g, ' ')

describe('es-419 copy — mechanical review', () => {
  it('carries no control character other than the newlines `en` also has', () => {
    // By CODE POINT, never a regex literal: a \u escape in this file is at
    // the mercy of whatever writes it, and a guard against control
    // characters must not be able to acquire one itself. Newline is the only
    // C0 this catalog is allowed — tab and CR included in the sweep.
    const control = (v: string) =>
      [...v].some((ch) => {
        const c = ch.codePointAt(0) as number
        return (c < 0x20 && ch !== '\n') || (c >= 0x7f && c <= 0x9f)
      })
    expect(
      surface.filter(([, v]) => control(v)).map(([k]) => k),
      'no C0/C1 control character anywhere on the Spanish surface',
    ).toEqual([])

    const newlines = (s: string) => (s.match(/\n/g) ?? []).length
    expect(
      entries.filter(([k, v]) => newlines(v) !== newlines(en[k])).map(([k]) => k),
      'a newline is layout, so it must survive translation exactly',
    ).toEqual([])
  })

  it('uses the same placeholder names as `en`, and no markup tags', () => {
    // a slot is `{name}` or the head of `{name, plural, …}`; an arm body such
    // as `one {se agregará # fila}` opens with a brace too and is not one
    const slots = (s: string) =>
      [
        ...s.matchAll(
          /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\}|,\s*(?:plural|select|selectordinal)\s*,)/g,
        ),
      ].map((m) => m[1])
    expect(
      entries
        .filter(([k, v]) => [...new Set(slots(en[k]))].sort().join() !== [...new Set(slots(v))].sort().join())
        .map(([k]) => k),
      'every `{name}` slot in `en` is present in es-419, and none is invented',
    ).toEqual([])

    expect(
      surface.filter(([, v]) => /<[a-zA-Z/]/.test(v)).map(([k]) => k),
      'this catalog carries no rich-text tags in any locale',
    ).toEqual([])
  })

  it('opens every question with `¿` and every exclamation with `¡`', () => {
    const questions = entries.filter(([, v]) => v.trim().endsWith('?'))
    expect(questions.length, 'the Spanish catalog does ask questions').toBeGreaterThan(0)
    expect(
      questions.filter(([, v]) => !v.includes('¿')).map(([k]) => k),
      'Spanish questions open with ¿',
    ).toEqual([])

    // Reported rather than assumed: the product writes no exclamations, so the
    // `¡` rule has nothing to apply to today. If a `!` is ever added, this
    // fails until it opens with `¡`.
    const exclamations = surface.filter(([, v]) => v.trim().endsWith('!'))
    expect(
      exclamations.filter(([, v]) => !v.includes('¡')).map(([k]) => k),
      'Spanish exclamations open with ¡',
    ).toEqual([])
    expect(exclamations.length, 'exclamation count on the Spanish surface').toBe(0)
  })

  // ---------------------------------------------------------------- style
  it('uses no Iberian form anywhere', () => {
    // The only list that is global: these are wrong on every surface, and none
    // of them has a second meaning that could make it right somewhere.
    const IBERIAN: [RegExp, string][] = [
      [/\bvosotros\b/i, 'second person plural; this locale uses `ustedes`'],
      [/\bvuestr[oa]s?\b/i, 'possessive of `vosotros`'],
      [/\bordenador(es)?\b/i, 'Latin America says `computadora`'],
      [/\bficheros?\b/i, 'Latin America says `archivo`'],
      [/\bcoger\b/i, 'vulgar in much of Latin America'],
    ]
    const hits: string[] = []
    for (const [key, value] of surface) {
      for (const [re, why] of IBERIAN) if (re.test(value)) hits.push(`${key}: ${why}`)
    }
    expect(hits).toEqual([])
  })

  // ------------------------------------------------------------- glossary
  it('keeps the node-kind glossary on one word each', () => {
    // the central contract: the three keys that NAME each kind
    const KINDS: [string, string][] = [
      ['pool', 'Depósito'],
      ['source', 'Fuente'],
      ['drain', 'Sumidero'],
      ['gate', 'Distribuidor'],
      ['converter', 'Convertidor'],
      ['end', 'Fin'],
      ['parameter', 'Parámetro'],
      ['register', 'Valor calculado'],
    ]
    for (const [kind, term] of KINDS) {
      for (const k of [`palette.${kind}.name`, `node.default.${kind}`, `canvas.nodeKind.${kind}`]) {
        expect(es419[k as Key], k).toBe(term)
      }
    }
  })

  it('uses the glossary term wherever English names a node kind', () => {
    // Derived from `en`, not from a hand-written key list, so a new string that
    // mentions a kind is covered the day it is added. `Source` and `End` are
    // NOT derivable — English uses "source" for an edge endpoint (`origen`) and
    // "end" for the end of a phase — so they rest on the contract above.
    // the Spanish side is a pattern, not a literal: the term inflects, and a
    // two-word term inflects in both halves (`Valores calculados`)
    const DERIVABLE: [RegExp, RegExp, RegExp | null, string][] = [
      [/\bpools?\b/i, /\bdepósitos?\b/i, /\bpiscinas?\b/i, 'a Pool is not a swimming pool'],
      [/\bgates?\b/i, /\bdistribuidor(es)?\b/i, /\bcompuertas?\b/i, '`compuerta` is a logic gate'],
      [/\bconverters?\b/i, /\bconvertidor(es)?\b/i, null, ''],
      [/\bdrains?\b/i, /\bsumideros?\b/i, /\bdesag(ü|u)es?\b/i, '`desagüe` is plumbing'],
      [
        /\bregisters?\b/i,
        /\bvalor(es)? calculad[oa]s?\b/i,
        /\bregistros?\b/i,
        '`registro` is a log or a record',
      ],
      [/\bparameters?\b/i, /\bparámetros?\b/i, null, ''],
    ]
    const missing: string[] = []
    const rejected: string[] = []
    // read through `prose`, so a slot NAME is not English text: `{gate}` (the
    // 2026-10 Gate panel's `rel.gate.edge*`) is the Gate's own label
    for (const [k, enText] of Object.entries(en) as [Key, string][]) {
      for (const [enWord, term, alternate, why] of DERIVABLE) {
        if (!enWord.test(prose(enText))) continue
        const es = prose(es419[k])
        if (!term.test(es)) missing.push(`${k}: expected ${term.source} — ${es}`)
        if (alternate?.test(es)) rejected.push(`${k}: ${why} — ${es}`)
      }
    }
    expect(rejected, 'a rejected alternate on the surface that owns the term').toEqual([])
    expect(missing, 'English names the node kind, so Spanish must too').toEqual([])
  })

  it('keeps the ruled template labels exactly as decided', () => {
    // (the ruled module labels — wallet, withdrawals, planned run — left with
    // the bundled modules in the v0.29.0 redesign)
    // `puntuación` is the Iberian score; Latin America says `puntaje`
    expect(es419Templates['mmo-progression']?.gear_score).toBe('Puntaje de equipo')
  })

  it('says `grafo` where English says graph, `gráfico` where it says chart', () => {
    // `Graph JSON` and `Graph or Workspace JSON` are FORMAT names and travel
    // verbatim; strip them from the English side when the Spanish kept them.
    const stripFormat = (enText: string, esText: string) =>
      esText.includes('Graph') ? enText.replace(/Graph/g, ' ') : enText

    const wrong: string[] = []
    for (const [k, es] of entries) {
      const source = stripFormat(en[k], es)
      const enGraph = /\bgraphs?\b/i.test(source)
      const enChart = /\bcharts?\b/i.test(source)
      const esGrafo = /\bgrafos?\b/i.test(es)
      const esGrafico = /\bgráficos?\b/i.test(es)
      if (enGraph && !esGrafo) wrong.push(`${k}: English says graph, Spanish does not say grafo — ${es}`)
      if (esGrafico && !enChart) wrong.push(`${k}: \`gráfico\` without a chart in the source — ${es}`)
      if (esGrafo && !enGraph) wrong.push(`${k}: \`grafo\` without a graph in the source — ${es}`)
    }
    expect(wrong).toEqual([])
  })

  // -------------------------------------------------------------- English
  it('leaves English standing only where the product means it to', () => {
    // allowed ANYWHERE: product names, file formats, and the Spanish words
    // that happen to be spelled like their English counterparts
    const GLOBAL = new Set(
      (
        'Loop Studio Graph JSON Workspace CSV TSV csv Monte Carlo MonteCarloResult MC GitHub id ID ' +
        'a base bytes contextual control editable error Error final literal local Local material ' +
        'no No normal panel Roles series Total use Use web zoom ' +
        // issue #297: a browser name, a file format, and two Spanish/English
        // homographs (`accidental`, `personal`) in the storage gate and area
        'Chrome HTML accidental personal ' +
        // issue #301: two Spanish/English homographs in the licence view
        'original software ' +
        // issue #300: the protocol the password dialogs name
        'HTTPS ' +
        // 2026-10 — Spanish/English homographs in the strings the workbench
        // redesign added (the Example notes, the Gate panel, the zoom control)
        'extra general General natural real total Zoom ' +
        // the coffee roasting batch: `gas` is the Spanish word too
        'gas'
      ).split(' '),
    )
    // allowed ONLY on the surface that owns it — the key set is the contract,
    // so the same word appearing in another sentence is an untranslated string
    const SCOPED: Record<string, readonly string[]> = {
      Alex: ['author.namePlaceholder'],
      // A country name spelled the same in Spanish and English. `Brasil` and
      // `España` never reach this scan because their Spanish spellings differ
      // from the English ones; `Portugal` does not differ.
      //
      // It is SCOPED, never GLOBAL. Listing it globally would silently forgive
      // it on any key `en` later phrases with the country name.
      //
      // BE PRECISE ABOUT WHAT THIS ENTRY DOES. The scan is differential — a
      // word reaches `where` only where the ENGLISH value of the SAME key also
      // contains it — so this entry constrains the word only among keys whose
      // English says "Portugal", which today is one key. It does NOT stop the
      // word leaking into a key whose English never had it; that was measured,
      // and it stayed green. The direct contract below the block covers that
      // case, and the two together are what pin the word.
      Portugal: ['language.portuguesePortugal'],
      all: ['inspector.edge.flowPlaceholder'],
      D: ['inspector.edge.flowPlaceholder'],
      S: [
        'inspector.expr.labelPlaceholder',
        'stateExpr.label.hint.empty',
        'stateExpr.label.hint.notAnAssignment',
        'inspector.labelTiming.warnSForm',
      ],
      Alt: ['hint.frameMove.body'],
      // (the What's new release notes — `whatsNew.*` — were removed in v0.29.0,
      // so every entry that only they owned left with them)
      // #638: `canvas.regionSelect.on` / `canvas.frame.drawing` left with the
      // phone rail's desktop-only buttons
      Esc: ['inspector.edge.route.addBendHint', 'panels.kinds.unitsUnread'], // #782: the Units field's kept draft
      Escape: [
        'canvas.frame.a11y.descSelected',
        'rf.node.a11y',
        'rf.node.a11yKeyboard',
        'rf.edge.a11y',
        'regExpr.insert.armed',
      ],
      Ctrl: ['toolbar.undo.title', 'toolbar.redo.title', 'hint.frameMove.body'],
      Mac: ['hint.frameMove.body'], // issue #344 — Ctrl / ⌘ moves a frame alone
      Cmd: ['toolbar.undo.title', 'toolbar.redo.title'],
      Z: ['toolbar.undo.title', 'toolbar.redo.title'],
      N: ['import.ignoreLastRows', 'import.issue.invalid-ignore-rows', 'import.issue.ragged-row'],
      // the sample CSV's own column headers, shown as data
      item: ['import.qs.mapping'],
      name: ['import.qs.mapping'],
      price: ['import.qs.mapping'],
      drop: ['import.qs.mapping'],
      rate: ['import.qs.mapping'],
      // resource-type tokens, which stay the canonical English advisory values
      Gold: ['inspector.resourceType.placeholder'],
      Energy: ['inspector.resourceType.placeholder'],
      // ... and the game's own unit in the Early MMO example note (2026-10)
      XP: ['help.examples.mmoProgression.p2', 'inspector.resourceType.placeholder'],
      Player: ['inspector.resourceType.placeholder'],
      Item: ['inspector.resourceType.placeholder'],
      // gacha vocabulary, only in the Templates that are about gacha — since
      // 2026-10 four of them, plus their Help ▸ Example notes
      // (`help.examples.gacha*`), both added with the redesign
      gacha: ['templates.gachaBannerZones.name', 'templates.group.gamesBlurb'], // #545: the Games group's description
      Gacha: [
        'help.examples.gachaStandard.p1',
        'help.examples.gachaStandard.p3',
        'help.examples.gachaPickup.p1',
        'help.examples.gachaPickup.p3',
        'help.examples.gachaBannerZones.p3',
        'templates.gachaGeneral.name',
        'templates.gachaStandard.name',
        'templates.gachaPickup.name',
      ],
      banner: [
        'help.examples.gachaBannerZones.p2',
        'help.examples.gachaBannerZones.p3',
        'help.examples.gachaGeneral.p1',
        'help.examples.gachaPickup.p1',
        'help.examples.gachaStandard.p1',
        'templates.gachaBannerZones.name',
        'templates.gachaGeneral.blurb',
        'templates.gachaStandard.blurb',
      ],
      banners: ['help.examples.gachaBannerZones.p1', 'templates.gachaBannerZones.blurb'],
      pity: [
        'help.examples.gachaBannerZones.p1',
        'help.examples.gachaBannerZones.p2',
        'help.examples.gachaGeneral.p1',
        'templates.gachaBannerZones.blurb',
        'templates.gachaGeneral.blurb',
      ],
      Pity: [
        'help.examples.gachaStandard.p1',
        'help.examples.gachaBannerZones.p1',
        'templates.gachaStandard.blurb',
        'templates.gachaPickup.blurb',
      ],
      Hard: ['help.examples.gachaStandard.p1', 'help.examples.gachaBannerZones.p1', 'templates.gachaStandard.blurb'],
      Premium: ['help.examples.gachaBannerZones.p1'],
      ticket: ['help.examples.gachaGeneral.p1', 'help.examples.gachaStandard.p2', 'help.examples.gachaStandard.p3'],
      tickets: ['help.examples.gachaStandard.p2'],
      // the rarity tiers, which are names in every locale
      SSR: [
        'help.examples.gachaGeneral.p1',
        'help.examples.gachaGeneral.p2',
        'help.examples.gachaStandard.p1',
        'help.examples.gachaStandard.p2',
        'help.examples.gachaStandard.p3',
        'help.examples.gachaPickup.p1',
        'help.examples.gachaPickup.p2',
        'help.examples.gachaPickup.p3',
        'help.examples.gachaBannerZones.p2',
        'help.examples.gachaBannerZones.p3',
        'templates.gachaStandard.blurb',
        'templates.gachaPickup.blurb',
      ],
      SR: ['help.examples.gachaGeneral.p1', 'help.examples.gachaStandard.p1', 'help.examples.gachaPickup.p3'],
      R: ['help.examples.gachaGeneral.p1', 'help.examples.gachaStandard.p1', 'help.examples.gachaPickup.p3'],
      MMO: ['help.examples.mmoProgression.p1', 'templates.group.gamesBlurb', 'templates.mmoProgression.name'], // #545: the Games group's description
      // 2026-10 — an acronym in the Coffee roastery's example note
      ERP: ['help.examples.coffeeRoastery.p3'],
      // the Spanish word IS `series` — the capitalised form starts these two
      // Timeline selector strings (the lowercase one is already global)
      Series: ['timeline.series.trigger', 'timeline.series.title'],
      // third-party application names
      // ... and the release note that says downloaded CSV files open in it (issue #296)
      Excel: ['import.qs.sources.summary', 'import.qs.sources.excel', 'import.fileNotUtf8'], // #830: Save As in Excel
      UTF: ['import.fileNotUtf8'], // #830: the encoding's name, `UTF-8`
      Google: ['import.qs.sources.summary', 'import.qs.sources.sheets'],
      Sheets: ['import.qs.sources.summary', 'import.qs.sources.sheets'],
      Numbers: ['import.qs.sources.excel'],
      xlsx: ['import.qs.notImported.list'],
      Machinations: ['about.notAffiliated'],
      io: ['about.notAffiliated'],
      // single letters that are coordinates, percentiles, a version or a URL
      // fragment, never words
      g: ['openhint.sub', 'tour.mobile.open.body'],
      p: ['dist.export.seriesCsv.blurb'],
      v: [
        'toolbar.buildTitle',
        'review.gate.versionMismatch',
        'review.fail.versionMismatch',
        'modules.promote.title',
        'modules.promote.body',
        'modules.promote.title.v3', // #471 (b): the kinds-model consent dialog
        'modules.promote.body.v3',
        'modules.promote.title.v4', // #471 U1 stage 2: the units-model consent dialog
        'modules.promote.body.v4',
      ],
      x: ['canvas.frame.a11y.moved', 'rf.node.moveCancelled', 'rf.node.moved'],
      y: ['canvas.frame.a11y.moved', 'rf.node.moveCancelled', 'rf.node.moved'],
      rev: ['revChip.rev'],
      // issue #330 PR 3 — the Spanish word IS `Normal` (the phone's Normal
      // speed), and `s` is the seconds symbol of the four per-step times
      Normal: ['mobile.speed.normal'],
      // #471 U1 stage 2 — and the plural `(s)` of the four step-length time units
      s: ['mobile.speed.slow.time', 'mobile.speed.normal.time', 'mobile.speed.fast.time', 'mobile.speed.veryFast.time', 'panels.time.unit.s', 'panels.time.unit.min', 'panels.time.unit.h', 'panels.time.unit.d'],
      // issue #344 step 3 — the Spanish adjective IS `manual` (Trazado manual)
      manual: ['inspector.edge.route.manual'],
      // #478 — the Spanish words ARE `control` (Control remoto) and `nuclear`
      // (Central nuclear), the names of two node icons
      Control: ['inspector.icon.name.remote'],
      nuclear: ['inspector.icon.name.nuclear-plant'],
      // #471 U1 stage 2 — the Spanish words ARE `balance` (El balance de) and
      // `factor` (nombre = factor); `MW` and `h` are the rate-unit example a
      // user types into the unit list (`MW = 1000/h`)
      balance: ['inspector.unit.change.verdicts', 'panels.time.change.body'],
      factor: ['panels.kinds.unitsHint'],
      MW: ['panels.kinds.unitsHint', 'help.examples.desalination.p2'],
      h: ['panels.kinds.unitsHint'],
      // #471 desalination — `CMD` and the `m` of `m³` are the plant's units,
      // written as in English
      CMD: ['help.examples.desalination.p2'],
      m: ['help.examples.desalination.p6'],
      // #471 process example — grid feeds A, B and C; `kg` and `kWh`, written as in
      // English; the citation in the last note
      A: ['help.examples.desalination.p4'],
      B: ['help.examples.desalination.p4'],
      C: ['help.examples.desalination.p4'],
      // the coffee roasting batch gives its masses in `kg` too
      kg: ['help.examples.coffeeRoastingBatch.p1', 'help.examples.coffeeRoastingBatch.p2', 'help.examples.coffeeRoastingBatch.p3', 'help.examples.desalination.p2', 'templates.coffeeRoastingBatch.blurb'],
      kWh: ['help.examples.desalination.p6'],
      Schunke: ['help.examples.desalination.p6'],
      et: ['help.examples.desalination.p6'],
      al: ['help.examples.desalination.p6'],
    }

    const WORD = /[A-Za-zÀ-ÖØ-öø-ÿ]+/gu
    const words = (s: string) => prose(s).match(WORD) ?? []
    const where = new Map<string, Set<string>>()
    for (const [k, enText] of Object.entries(en) as [Key, string][]) {
      const inEnglish = new Set(words(enText).map((w) => w.toLowerCase()))
      for (const w of words(es419[k])) {
        if (inEnglish.has(w.toLowerCase())) {
          if (!where.has(w)) where.set(w, new Set())
          where.get(w)!.add(k)
        }
      }
    }

    const unclassified = [...where.keys()].filter((w) => !GLOBAL.has(w) && !(w in SCOPED)).sort()
    expect(unclassified, 'unclassified English residue').toEqual([])

    // a scoped token must appear on EXACTLY the keys that own it
    const escaped: string[] = []
    for (const [w, keys] of Object.entries(SCOPED)) {
      const got = [...(where.get(w) ?? [])].sort()
      const want = [...keys].sort()
      if (got.join('|') !== want.join('|')) escaped.push(`${w}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`)
    }
    expect(escaped, 'a scoped English token appearing off its own surface').toEqual([])
  })

  // The SCOPED check above is DIFFERENTIAL: a word only reaches `where` when
  // the ENGLISH value of the same key contains it too. That is the right shape
  // for catching untranslated carry-over, but it cannot see a word that leaks
  // into a key whose English never had it — measured, not assumed: injecting
  // `Portugal` into `toolbar.new` (English "New") left the suite green.
  //
  // So the country name gets its own DIRECT contract, independent of `en`.
  // This is not a global ban on the word. It pins where the word is intended
  // to appear TODAY, so a new legitimate use has to update this list on
  // purpose instead of arriving unnoticed.
  it('lets the word Portugal appear on exactly one key, independent of the English source', () => {
    const WORD_SPLIT = /[^\p{Script=Latin}\p{M}]+/u
    const carries = (s: string) => s.split(WORD_SPLIT).includes('Portugal')

    const got = (Object.keys(es419) as Key[]).filter((k) => carries(es419[k])).sort()
    expect(got, 'keys whose es-419 value contains the word Portugal').toEqual([
      'language.portuguesePortugal',
    ])

    // and it really is there, so this is a contract and not a vacuous pass
    expect(es419['language.portuguesePortugal']).toBe('Portugués (Portugal)')
  })

  it('shows the raw wire edge kind through a slot, never as hardcoded English', () => {
    // `inspector.edge.kindLink` renders `ed.kind` — the wire token `resource`
    // or `state`, untranslated in EVERY locale, exactly as `en` does. It must
    // stay a slot: hardcoding either token would be an untranslated string
    // rather than raw model data.
    expect(es419['inspector.edge.kindLink']).toContain('{kind}')
    expect(es419['inspector.edge.kindLink']).not.toMatch(/\b(resource|state)\b/)
  })
})
