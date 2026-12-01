// docs/template-label-overlay.md §TLO11 — the ONLY post-open label translation.
//
// `openTemplate` seeds a bundled Template's node `label`s once, at menu open
// (§TLO3). §TLO11 adds one narrow, deliberate exception to "a language switch
// never re-translates an open document": when the UI language changes, the
// OFFICIAL bundled-template node labels — and only those — follow the new
// language, in the live graph and in every undo/redo snapshot.
//
// "Official" is decided by an exact string match, with no per-document state:
// a node is switched iff
//   1. its `id` is a known bundled-template node id, AND
//   2. its current `label` is EXACTLY (`===`) one of that id's official labels
//      in some shipped locale (the English canonical included).
// A user rename, a `Foo 2` de-dup suffix, or a user-made node is never one of
// those strings, so it is left untouched. The precise contract is "preserve a
// user label that is not one of the official labels" — a rename that happens to
// land exactly on another locale's official string is, by that rule, switched.
//
// docs/localization.md §L4.5 — per-locale template-label dicts are lazy, so the
// "is this string official in SOME locale" classification (`known`) comes from
// the build-time seed `known.generated.ts` (always complete). The TARGET string
// for the language being switched TO is read from that language's dictionary,
// which `src/i18n/store.ts` guarantees is resident before `activeLocale` flips.

import type { SavedFrame } from '../../model/serialize'
import { TEMPLATES } from '../../model/templates'
import type { Timetable } from '../../model/timetable'
import type { LoopNode } from '../../model/types'
import { BASE_LOCALE } from '../registry'
import type { DocPhase } from '../../model/phases'
import { loadedTemplateFrameLabelDict, loadedTemplateLabelDict, loadedTemplatePhaseLabelDict, loadedTemplateTableLabelDict, templateLabelDictLocales } from './dicts'
import {
  AMBIGUOUS_FRAME_IDS,
  AMBIGUOUS_NODE_IDS,
  KNOWN_OFFICIAL_FRAME_LABELS,
  KNOWN_OFFICIAL_LABELS,
  KNOWN_OFFICIAL_PHASE_LABELS,
  KNOWN_OFFICIAL_TABLE_LABELS,
} from './known.generated'

export type OfficialTemplateLabelIndex = {
  /** node id → every string that is an official label for that id in SOME
   *  shipped locale (the English canonical included). From the build-time seed
   *  — complete regardless of which locale chunks have loaded. */
  known: ReadonlyMap<string, ReadonlySet<string>>
  /** locale code → (node id → that locale's official label for the id; the
   *  English canonical when the locale has no dictionary entry for it).
   *  `BASE_LOCALE` is always present; a non-base locale's map exists only once
   *  its dictionary chunk has been loaded. */
  byLocale: ReadonlyMap<string, ReadonlyMap<string, string>>
  /** node ids whose official target label is NOT identical across the templates
   *  that share the id — never switched (the CI drift check fails first). */
  ambiguous: ReadonlySet<string>
}

/** EN canonical `id -> label`, straight from the TEMPLATES graphs. Built once. */
let enTargets: ReadonlyMap<string, string> | null = null
function baseTargets(): ReadonlyMap<string, string> {
  if (enTargets) return enTargets
  const m = new Map<string, string>()
  for (const tpl of TEMPLATES) for (const n of tpl.graph.nodes) m.set(n.id, n.data.label)
  return (enTargets = m)
}

let knownIndex: ReadonlyMap<string, ReadonlySet<string>> | null = null
function knownMap(): ReadonlyMap<string, ReadonlySet<string>> {
  if (knownIndex) return knownIndex
  const m = new Map<string, ReadonlySet<string>>()
  for (const [id, labels] of Object.entries(KNOWN_OFFICIAL_LABELS)) m.set(id, new Set(labels))
  return (knownIndex = m)
}

/** cache: locale → its resolved `id -> official label` target map */
const localeTargets = new Map<string, ReadonlyMap<string, string>>()

/** Build (once, cached) the `id -> official label` map for `locale`.
 *  `undefined` ONLY for a locale that HAS a dictionary loader whose chunk is not
 *  resident (an invariant violation — the switch should have loaded it). A
 *  locale with no dictionary at all (`BASE_LOCALE`, the dev pseudo-locale, a
 *  future EN-fallback locale) resolves to the English canonical. */
function targetsFor(locale: string): ReadonlyMap<string, string> | undefined {
  if (locale === BASE_LOCALE || !templateLabelDictLocales.includes(locale)) return baseTargets()
  const hit = localeTargets.get(locale)
  if (hit) return hit
  const dict = loadedTemplateLabelDict(locale)
  if (!dict) return undefined
  const m = new Map<string, string>()
  for (const tpl of TEMPLATES) {
    const perTpl = dict[tpl.id]
    for (const n of tpl.graph.nodes) m.set(n.id, perTpl?.[n.id] ?? n.data.label)
  }
  localeTargets.set(locale, m)
  return m
}

/** TEST HOOK (#644) — relabelling reads `knownMap` / `targetsFor` directly; the
 *  tests read the lazily-built, process-wide index through this. `known` /
 *  `ambiguous` are static; `byLocale` carries `BASE_LOCALE` plus every non-base
 *  locale whose dictionary is currently resident. */
export function officialTemplateLabelIndex(): OfficialTemplateLabelIndex {
  const byLocale = new Map<string, ReadonlyMap<string, string>>()
  byLocale.set(BASE_LOCALE, baseTargets())
  for (const loc of templateLabelDictLocales) {
    const t = targetsFor(loc) // builds + caches it if the dict is resident
    if (t) byLocale.set(loc, t)
  }
  return {
    known: knownMap(),
    byLocale,
    ambiguous: new Set(AMBIGUOUS_NODE_IDS),
  }
}

// ── §TLO12 — frame titles, an exact mirror of the node path above ──────────

/** EN canonical `frameId -> title`, from the TEMPLATES graphs' `frames`. */
let enFrameTargets: ReadonlyMap<string, string> | null = null
function baseFrameTargets(): ReadonlyMap<string, string> {
  if (enFrameTargets) return enFrameTargets
  const m = new Map<string, string>()
  for (const tpl of TEMPLATES) for (const f of tpl.graph.frames ?? []) m.set(f.id, f.label)
  return (enFrameTargets = m)
}

let knownFrameIndex: ReadonlyMap<string, ReadonlySet<string>> | null = null
function knownFrameMap(): ReadonlyMap<string, ReadonlySet<string>> {
  if (knownFrameIndex) return knownFrameIndex
  const m = new Map<string, ReadonlySet<string>>()
  for (const [id, labels] of Object.entries(KNOWN_OFFICIAL_FRAME_LABELS)) m.set(id, new Set(labels))
  return (knownFrameIndex = m)
}

const localeFrameTargets = new Map<string, ReadonlyMap<string, string>>()

/** `frameId -> official title` for `locale`; `undefined` only for a registered
 *  locale whose dict chunk is not resident. `BASE_LOCALE` / unregistered → EN. */
function framesTargetsFor(locale: string): ReadonlyMap<string, string> | undefined {
  if (locale === BASE_LOCALE || !templateLabelDictLocales.includes(locale)) return baseFrameTargets()
  const hit = localeFrameTargets.get(locale)
  if (hit) return hit
  const dict = loadedTemplateFrameLabelDict(locale)
  if (!dict) return undefined
  const m = new Map<string, string>()
  for (const tpl of TEMPLATES) {
    const perTpl = dict[tpl.id]
    for (const f of tpl.graph.frames ?? []) m.set(f.id, perTpl?.[f.id] ?? f.label)
  }
  localeFrameTargets.set(locale, m)
  return m
}

/**
 * §TLO12 — re-seed the OFFICIAL bundled-template FRAME titles in `frames` for
 * `targetLocale`. Same contract as `relabelNodesForLocale`: a frame is switched
 * iff its `id` is a known official frame id AND its current `label` is EXACTLY
 * one of that id's official titles in some shipped locale. A user rename, a `""`
 * default, or an ambiguous id (shared across templates with divergent titles) is
 * left untouched. Returns the SAME array reference when nothing changed.
 */
export function relabelFramesForLocale(
  frames: readonly SavedFrame[],
  targetLocale: string,
): SavedFrame[] {
  if (frames.length === 0) return frames as SavedFrame[]
  const known = knownFrameMap()
  const targets = framesTargetsFor(targetLocale)
  if (!targets) {
    console.error(
      `[i18n] relabelFramesForLocale("${targetLocale}"): frame dictionary not resident — ` +
        `frames left unchanged. The locale switch should have loaded it first.`,
    )
    return frames as SavedFrame[]
  }
  const ambiguous = new Set(AMBIGUOUS_FRAME_IDS)

  let changed = false
  const next = frames.map((f) => {
    if (ambiguous.has(f.id)) return f
    const official = known.get(f.id)
    if (!official || !official.has(f.label)) return f // a user rename / "" default
    const want = targets.get(f.id)
    if (want === undefined || want === f.label) return f
    changed = true
    return { ...f, label: want }
  })
  return changed ? next : (frames as SavedFrame[])
}

// ── a table's name and source, on the same rule ──────────────────────────

const sourceKey = (id: string) => `${id}:source`

/** one locale's official strings for every Template's tables, or `undefined` for a
 *  registered locale whose chunk is not resident */
function tableTargetsFor(locale: string): ReadonlyMap<string, string> | undefined {
  const dict = locale === BASE_LOCALE || !templateLabelDictLocales.includes(locale) ? {} : loadedTemplateTableLabelDict(locale)
  if (!dict) return undefined
  const m = new Map<string, string>()
  for (const tpl of TEMPLATES) {
    for (const t of tpl.timetables ?? []) {
      m.set(t.id, dict[tpl.id]?.[t.id] ?? t.label)
      m.set(sourceKey(t.id), dict[tpl.id]?.[sourceKey(t.id)] ?? t.source)
    }
  }
  return m
}

/** re-seed the official label and source of a document's tables for `targetLocale`: a
 *  string is switched only when it is exactly an official one for that id, so a table
 *  a person renamed stays as it is. Returns the same array when nothing changed. */
export function relabelTablesForLocale(tables: readonly Timetable[], targetLocale: string): Timetable[] {
  if (tables.length === 0) return tables as Timetable[]
  const targets = tableTargetsFor(targetLocale)
  if (!targets) {
    console.error(`[i18n] relabelTablesForLocale("${targetLocale}"): dictionary not resident — tables left unchanged.`)
    return tables as Timetable[]
  }
  const switched = (key: string, now: string) => (KNOWN_OFFICIAL_TABLE_LABELS[key]?.includes(now) ? (targets.get(key) ?? now) : now)
  let changed = false
  const next = tables.map((t) => {
    const label = switched(t.id, t.label)
    const source = switched(sourceKey(t.id), t.source)
    if (label === t.label && source === t.source) return t
    changed = true
    return { ...t, label, source }
  })
  return changed ? next : (tables as Timetable[])
}

// ── a phase's name (docs/run-phases.md), on the same rule ─────────────────

/** one locale's official name for every Template phase, or `undefined` for a
 *  registered locale whose chunk is not resident */
function phaseTargetsFor(locale: string): ReadonlyMap<string, string> | undefined {
  const dict = locale === BASE_LOCALE || !templateLabelDictLocales.includes(locale) ? {} : loadedTemplatePhaseLabelDict(locale)
  if (!dict) return undefined
  const m = new Map<string, string>()
  for (const tpl of TEMPLATES) for (const p of tpl.phases ?? []) m.set(p.id, dict[tpl.id]?.[p.id] ?? p.label)
  return m
}

/** re-seed the official names of a document's phases for `targetLocale`: a name is
 *  switched only when it is exactly an official one for that id. Returns the same
 *  array when nothing changed. */
export function relabelPhasesForLocale(phases: readonly DocPhase[], targetLocale: string): DocPhase[] {
  if (phases.length === 0) return phases as DocPhase[]
  const targets = phaseTargetsFor(targetLocale)
  if (!targets) {
    console.error(`[i18n] relabelPhasesForLocale("${targetLocale}"): dictionary not resident — phases left unchanged.`)
    return phases as DocPhase[]
  }
  let changed = false
  const next = phases.map((p) => {
    const label = KNOWN_OFFICIAL_PHASE_LABELS[p.id]?.includes(p.label) ? (targets.get(p.id) ?? p.label) : p.label
    if (label === p.label) return p
    changed = true
    return { ...p, label }
  })
  return changed ? next : (phases as DocPhase[])
}

/** Test seam — drop the caches so a stubbed `TEMPLATES` / dictionary / a
 *  freshly-loaded locale is re-read. */
export function __rebuildOfficialTemplateLabelIndex(): void {
  enTargets = null
  knownIndex = null
  localeTargets.clear()
  enFrameTargets = null
  knownFrameIndex = null
  localeFrameTargets.clear()
}

/**
 * Re-seed the OFFICIAL bundled-template labels in `nodes` for `targetLocale`
 * (§TLO11). Returns the SAME array reference when nothing changed, so a caller
 * can skip the write — a re-select or a same-locale boot is a no-op.
 *
 * `targetsFor` returns `undefined` only for a locale that HAS a dictionary
 * loader whose chunk is not resident — an invariant violation (`store.ts` loads
 * it before flipping `activeLocale`): the nodes are then left untouched (never a
 * half-English rewrite) and an error is logged. Every other code — `en`, the
 * dev pseudo-locale, a future EN-fallback locale, an unregistered code — maps
 * to the English canonical.
 */
export function relabelNodesForLocale(
  nodes: readonly LoopNode[],
  targetLocale: string,
): LoopNode[] {
  const known = knownMap()
  const targets = targetsFor(targetLocale)
  if (!targets) {
    console.error(
      `[i18n] relabelNodesForLocale("${targetLocale}"): dictionary not resident — ` +
        `nodes left unchanged. The locale switch should have loaded it first.`,
    )
    return nodes as LoopNode[]
  }
  const ambiguous = new Set(AMBIGUOUS_NODE_IDS)

  let changed = false
  const next = nodes.map((n) => {
    const cur = n.data.label
    if (ambiguous.has(n.id)) return n
    const official = known.get(n.id)
    if (!official || !official.has(cur)) return n // not one of the official strings
    const want = targets.get(n.id)
    if (want === undefined || want === cur) return n
    changed = true
    return { ...n, data: { ...n.data, label: want } }
  })
  return changed ? (next as LoopNode[]) : (nodes as LoopNode[])
}
