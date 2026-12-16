import { describe, expect, it } from 'vitest'

import { BUILTIN_RESOURCE_TYPES } from '../model/model'
import { BASE_LOCALE, LOCALES } from './registry'

// Copy contracts that live BETWEEN locales rather than inside any one of them.
//
// `check:i18n` proves every catalog has the same keys and the same ICU argument
// shape as `en`, and each locale's own review reads it against `en`. Neither can
// see a rule that exists in the TRANSLATIONS but not in the English source:
//
//   - `language.*` names a language a reader has to recognise by sight, so a
//     one-character slip is invisible to every mechanical check and to a
//     reader of the other language;
//   - the feedback link leads to GitHub Discussions, and every UI, `en`
//     included, names GitHub in the link itself (until 2026-12-16 it led to an
//     English-only form and every non-English UI said so instead);
//   - `inspector.resourceType.placeholder` lists the five BUILTIN_RESOURCE_TYPES,
//     which the model matches BYTE-EQUAL. Translating them reads perfectly and
//     tells the user to type a value the product will not recognise.
//
// Both shipped broken in #266 (`스페인어(라턴아메리카)`, and `es-419` alone
// without the English-form marker). This file is where that class of rule goes.

/** every shipped language other than the base — the pseudo QA locale is not a
 *  language a user has (§L5.4) and is excluded the same way the picker does */
const TRANSLATED = LOCALES.filter((l) => !l.pseudo && l.code !== BASE_LOCALE).map((l) => l.code)

type SurfaceMarkers = {
  /** how this language says the link opens in a new tab */
  newTab: RegExp
}

/** the destination named in every feedback label — a product name, the same
 *  in every language */
const GITHUB = / · GitHub$/

/** EXHAUSTIVE over `TRANSLATED` — the assertion below fails the moment a
 *  language is registered without a row here, which is the point: the next
 *  locale must decide how it says "new tab" before it can ship. */
// locale-subset-file: every table here is over TRANSLATED locales, so `en` is
// absent file-wide by construction.
// locale-subset: TRANSLATED only. `en` is the source the new-tab wording is
// translated from, so a row for it would assert nothing.
// §L2.0 (2026-10) — Korean is the one translated locale. The rows of the
// sixteen archived languages are in
// `archive/i18n/tests/localeSurfaceCopy.multilocale.test.ts`.
const MARKERS: Record<string, SurfaceMarkers> = {
  ko: { newTab: /새 탭/ },
  ja: { newTab: /新しいタブ/ },
  de: { newTab: /Tab/ },
  'zh-Hans': { newTab: /新标签页/ },
  'zh-Hant': { newTab: /新分頁/ },
  fr: { newTab: /onglet/i },
  it: { newTab: /scheda/i },
  nl: { newTab: /tabblad/i },
  'es-419': { newTab: /pestaña/i },
  'es-ES': { newTab: /pestaña/i },
  'pt-BR': { newTab: /aba/i },
  'pt-PT': { newTab: /separador/i },
  ru: { newTab: /вкладк/i },
  tr: { newTab: /sekme/i },
  th: { newTab: /แท็บ/ },
  vi: { newTab: /tab mới/i },
  ar: { newTab: /تبويب/ },
}

const catalogOf = async (code: string) => {
  const entry = LOCALES.find((l) => l.code === code)
  if (!entry) throw new Error(`no registry entry for ${code}`)
  return entry.catalog()
}

describe('copy contracts that hold ACROSS locales', () => {
  it('covers every translated locale, so a new language cannot skip these rules', () => {
    expect(
      Object.keys(MARKERS).sort(),
      'MARKERS is exhaustive over the shipped translated locales',
    ).toEqual([...TRANSLATED].sort())
  })

  // §L2.0 — the display-name checks for regional variants (`es-419`, `pt-BR`,
  // `pt-PT`) left with the `language.*` keys they read; see the archived copy.
  it('names the two shipped languages in each catalog', async () => {
    const ko = await catalogOf('ko')
    const en = await catalogOf(BASE_LOCALE)
    expect([ko['language.english'], ko['language.korean']]).toEqual(['영어', '한국어'])
    expect([en['language.english'], en['language.korean']]).toEqual(['English', 'Korean'])
  })

  it('names GitHub at the end of every feedback label, English included', async () => {
    const missing: string[] = []
    for (const code of [BASE_LOCALE, ...TRANSLATED]) {
      const cat = await catalogOf(code)
      const label = cat['tour.help.feedback']
      if (!GITHUB.test(label)) missing.push(`${code}: ${label}`)
    }
    expect(missing, 'the visible feedback label ends with "· GitHub"').toEqual([])
  })

  it('starts the accessible name with the visible label and keeps the new-tab notice', async () => {
    const missingLabel: string[] = []
    const missingTab: string[] = []
    for (const code of TRANSLATED) {
      const cat = await catalogOf(code)
      const aria = cat['tour.help.feedbackAria']
      if (!aria.startsWith(cat['tour.help.feedback'])) missingLabel.push(`${code}: ${aria}`)
      if (!MARKERS[code]!.newTab.test(aria)) missingTab.push(`${code}: ${aria}`)
    }
    expect(missingLabel, 'the accessible name begins with the label, GitHub and all').toEqual([])
    expect(missingTab, 'and still says the link opens in a new tab').toEqual([])
  })

  it('pins the English source', async () => {
    const en = await catalogOf(BASE_LOCALE)
    expect(en['tour.help.feedback']).toBe('Send feedback · GitHub')
    expect(en['tour.help.feedbackAria']).toBe('Send feedback · GitHub — opens in a new tab')
  })

  it('no catalog still says the feedback link leads to an English form', async () => {
    const stale = /영문|英語|englisch|英文|anglais|inglese|Engels|inglés|inglês|английск|İngilizce|ภาษาอังกฤษ|tiếng Anh|الإنجليزية/i
    const hits: string[] = []
    for (const code of TRANSLATED) {
      const cat = await catalogOf(code)
      for (const k of ['tour.help.feedback', 'tour.help.feedbackAria'] as const) {
        if (stale.test(cat[k])) hits.push(`${code} ${k}: ${cat[k]}`)
      }
    }
    expect(hits).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The resourceType placeholder lists CANONICAL TOKENS, not vocabulary.
//
// `BUILTIN_RESOURCE_TYPES` is `['Gold', 'Energy', 'XP', 'Player', 'Item']` and
// `sameResourceType` compares the normalised strings with `===`. A reader who
// types the translated word gets a CUSTOM type with the generic swatch and no
// built-in colour, so a translated placeholder is not a style choice — it is
// wrong instructions.
//
// MEASURED when Dutch was read back: FOUR shipped locales had translated them.
// `fr` had 4 of 5 wrong, `zh-Hans` and `zh-Hant` all 5, `de` 3 (`Gold` and `XP`
// happen to be spelled the same in German). Eleven other locales already kept
// all five, which is why this is a contract and not a preference.
describe('the resourceType placeholder keeps the canonical tokens', () => {
  it('every catalog contains all five BUILTIN_RESOURCE_TYPES verbatim', async () => {
    const missing: string[] = []
    for (const code of [BASE_LOCALE, ...TRANSLATED]) {
      const cat = await catalogOf(code)
      const value = cat['inspector.resourceType.placeholder']!
      for (const token of BUILTIN_RESOURCE_TYPES) {
        // word boundaries are useless here: CJK catalogs use no spaces
        if (!value.includes(token)) missing.push(`${code}: "${token}" not in ${value}`)
      }
    }
    expect(
      missing,
      'these are byte-matched model tokens — a reader must be able to type them',
    ).toEqual([])
  })

  it('the token list itself is the one the model uses', () => {
    // If a token is ever added, this test fails until every catalog carries it.
    expect([...BUILTIN_RESOURCE_TYPES]).toEqual(['Gold', 'Energy', 'XP', 'Player', 'Item'])
  })
})

// #610 — when the properties panel is folded, the tour's Inspector step points at the status bar's
// Properties button and tells the reader to press it after the tour. The button is named by its own
// label in that language (`workbench.panel.right`), or the reader looks for a word the screen does
// not show.
describe('the folded Inspector step names the Properties button as the button reads', () => {
  it('every catalog: the folded body contains that catalog’s Properties label', async () => {
    const wrong: string[] = []
    for (const code of [BASE_LOCALE, ...TRANSLATED]) {
      const cat = await catalogOf(code)
      const label = cat['workbench.panel.right']!
      const body = cat['tour.desktop.inspector.bodyFolded']!
      if (!body || !label || !body.includes(label)) wrong.push(`${code}: "${label}" not in ${body}`)
    }
    expect(wrong).toEqual([])
  })
})
