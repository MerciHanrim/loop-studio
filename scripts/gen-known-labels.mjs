// docs/template-label-overlay.md §TLO11 — generator for the static "official
// label" index that lets the §TLO11 relabel keep working when per-locale
// template-label dicts are lazy-loaded (docs/localization.md §L4.5).
//
//   node scripts/gen-known-labels.mjs          # rewrite the generated file
//
// An example (`examples/<id>.json`) that does not read stops it with exit 1
// before anything is written or compared, naming the file and the reason (#798).
//
// `relabel.ts` needs, synchronously, at the instant `activeLocale` flips:
//   • KNOWN_OFFICIAL_LABELS[nodeId] — every string that is an official label
//     for that node id in SOME shipped locale (EN canonical included), so a
//     current label can be classified as "official" (→ switch) vs "a user
//     rename" (→ keep). This must be COMPLETE regardless of which locale
//     chunks have loaded, so it is generated here at build time.
//   • AMBIGUOUS_NODE_IDS — node ids shared by two templates whose official
//     target label is NOT identical in every locale; never switched. (The CI
//     drift check in check-template-labels.mjs fails first, so this is a
//     defense-in-depth and is empty today.)
//
// The lazily-loaded dict still supplies the TARGET string for the language
// being switched TO — only the classification data is frozen here.
//
// Source-text driven (same idiom as check-template-labels.mjs) — no JSON import
// attribute, no app transpile.

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { baseLocale, nonBaseCodes, RegistryParseError } from './registry-source.mjs'
// #635 / #798: the fail-closed reader of examples/<id>.json and the canonical
// `id -> English label` map, shared with check-template-labels
import { canonicalLabels, readTemplateExample, TemplateExampleError } from './template-source.mjs'

const root = resolve(import.meta.dirname, '..')
const read = (p) => readFileSync(resolve(root, p), 'utf8')
const OUT = 'src/i18n/templateLabels/known.generated.ts'
// Tests only (scripts/gen-known-labels.test.mjs): a scratch output file, so a
// test never rewrites the committed one. The fixture registry is read through
// `registry-source.mjs` (LOOP_REGISTRY_FILE).
const OUT_FILE = process.env.LOOP_KNOWN_LABELS_OUT

// ── registry: base + shipped non-base locales (never named literally) ──
// issue #621 item 2 — read through the shared fail-closed reader, the
// TypeScript parser rather than a regex: a regex lost a locale written in
// double quotes, and an indented closing `]` gave an empty list, and either
// way this wrote a smaller file that `--check` then compared with the same
// wrong read. The reader throws when it sees no non-base locale.
let BASE_LOCALE
let NON_BASE
try {
  BASE_LOCALE = baseLocale()
  NON_BASE = nonBaseCodes()
} catch (e) {
  if (!(e instanceof RegistryParseError)) throw e
  console.error(`gen-known-labels: ${e.message}`)
  process.exit(1)
}

// ── template ids, from src/model/templates.ts ──
const templatesSrc = read('src/model/templates.ts')
const arrBody = /export const TEMPLATES[^[]*\[([\s\S]*)\n\]/.exec(templatesSrc)?.[1] ?? ''
const TEMPLATE_IDS = [...arrBody.matchAll(/^\s*id:\s*'([a-z][\w-]*)'/gm)].map((m) => m[1])
if (TEMPLATE_IDS.length === 0) {
  console.error('gen-known-labels: could not read any template id from src/model/templates.ts')
  process.exit(1)
}

// ── #798: every Template's example, read once, before anything is built ──
// An example that does not read stops the run here, in write mode and in
// `--check`, naming the file and the reason. Before, the readers returned an
// empty Map for it: write mode wrote a shorter file with exit 0 and no word
// about the example, and `--check` could only say STALE.
const EXAMPLES = new Map()
const unread = []
for (const tplId of TEMPLATE_IDS) {
  try {
    EXAMPLES.set(tplId, readTemplateExample(root, tplId))
  } catch (e) {
    if (!(e instanceof TemplateExampleError)) throw e
    unread.push(e.message)
  }
}
if (unread.length > 0) {
  for (const m of unread) console.error(`gen-known-labels: ${m}`)
  console.error(
    process.argv.includes('--check')
      ? `gen-known-labels: ${OUT} was not compared; fix the example, then run \`npm run gen:known-labels\`.`
      : `gen-known-labels: nothing was written; fix the example and run \`npm run gen:known-labels\` again.`,
  )
  process.exit(1)
}

// ── which non-base locales ship a template-label dictionary module ──
const dictsSrc = read('src/i18n/templateLabels/dicts.ts')
const loaderBlock = /DICT_LOADERS[^{]*\{([\s\S]*?)\n\}/.exec(dictsSrc)?.[1] ?? ''
const DICT_LOCALES = [...loaderBlock.matchAll(/^\s*'?([a-zA-Z][\w-]*)'?\s*:\s*\(\)/gm)].map(
  (m) => m[1],
)

// `id -> localized label` for (template, locale) from the dict source
function localizedLabels(tplId, locale) {
  const src = read(`src/i18n/templateLabels/${locale}.ts`)
  const block = new RegExp(`'${tplId}'\\s*:\\s*\\{([\\s\\S]*?)\\n\\s*\\}`).exec(src)
  const out = new Map()
  for (const m of (block?.[1] ?? '').matchAll(
    /^\s*([A-Za-z_$][\w$]*|'[^']+')\s*:\s*'([^']*)'/gm,
  )) {
    out.set(m[1].replace(/'/g, ''), m[2])
  }
  return out
}

// canonical `frameId -> English title` for a template, from its read example
function canonicalFrames(tplId) {
  return new Map(EXAMPLES.get(tplId).frames.map((f) => [f.id, f.label]))
}

// the `export const <identifier>Frames = { … }` slice of a dict source (to EOF
// or the next `export const`) — the flat sibling of the node map (§TLO12).
//
// The identifier is NOT the locale code. A dict file names its exports after
// the code CAMEL-CASED (`zh-Hans` -> `zhHansFrames`, `es-419` -> `es419Frames`,
// `pt-BR` -> `ptBRFrames`), so building the name from the code here searched
// for `zh-HansFrames` and found nothing. The old code then returned an EMPTY
// slice WITHOUT COMPLAINING, and every hyphenated locale contributed zero frame
// titles to `KNOWN_OFFICIAL_FRAME_LABELS`. MEASURED on `f76e6f1`: 38 shipped
// frame titles across `zh-Hans`, `zh-Hant`, `es-419`, `es-ES`, `pt-BR` and
// `pt-PT` were missing, so `relabelFramesForLocale` classified each of them as
// a user rename and preserved it forever — a document created in Simplified
// Chinese kept `对比` in an English UI while its node labels switched.
//
// So: find the ONE frames export in the file rather than reconstructing its
// name, which would duplicate a naming rule that lives in the dict files. Zero
// or two-or-more is a build failure, never a silent skip.
function frameDictSlice(locale) {
  const path = `src/i18n/templateLabels/${locale}.ts`
  const src = read(path)
  const hits = [...src.matchAll(/^export const ([A-Za-z_$][\w$]*Frames)\b/gm)]
  if (hits.length !== 1) {
    const found = hits.length ? ' (found ' + hits.map((h) => h[1]).join(', ') + ')' : ''
    throw new Error(
      'gen-known-labels: expected exactly one `export const <name>Frames` in ' +
        path +
        ', got ' +
        hits.length +
        found +
        '. A frame map that cannot be located must fail the build, not vanish ' +
        'from KNOWN_OFFICIAL_FRAME_LABELS.',
    )
  }
  const rest = src.slice(hits[0].index)
  const nextExport = rest.slice(1).search(/\nexport const /)
  return nextExport < 0 ? rest : rest.slice(0, nextExport + 1)
}

// `frameId -> localized title` for (template, locale) from the frame dict source
function localizedFrames(tplId, locale) {
  const slice = frameDictSlice(locale)
  const block = new RegExp(`'${tplId}'\\s*:\\s*\\{([\\s\\S]*?)\\n\\s*\\}`).exec(slice)
  const out = new Map()
  for (const m of (block?.[1] ?? '').matchAll(
    /^\s*([A-Za-z_$][\w$]*|'[^']+')\s*:\s*'([^']*)'/gm,
  )) {
    out.set(m[1].replace(/'/g, ''), m[2])
  }
  return out
}

// canonical `tableId -> label` and `tableId:source -> source` from its read example
function canonicalTables(tplId) {
  return new Map(EXAMPLES.get(tplId).timetables.flatMap((t) => [[t.id, t.label], [`${t.id}:source`, t.source]]))
}

// the same, localized, from the one `<name>Tables` export of a dict source
function localizedTables(tplId, locale) {
  const src = read(`src/i18n/templateLabels/${locale}.ts`)
  const hit = /^export const [A-Za-z_$][\w$]*Tables\b/m.exec(src)
  const out = new Map()
  if (!hit) return out
  const rest = src.slice(hit.index)
  const nextExport = rest.slice(1).search(/\nexport const /)
  const slice = nextExport < 0 ? rest : rest.slice(0, nextExport + 1)
  const block = new RegExp(`'${tplId}'\\s*:\\s*\\{([\\s\\S]*?)\\n\\s*\\}`).exec(slice)
  for (const m of (block?.[1] ?? '').matchAll(/^\s*([A-Za-z_$][\w$]*|'[^']+')\s*:\s*'([^']*)'/gm)) {
    out.set(m[1].replace(/'/g, ''), m[2])
  }
  return out
}

// canonical `phaseId -> name` from its read example (docs/run-phases.md)
function canonicalPhases(tplId) {
  return new Map(EXAMPLES.get(tplId).phases.map((p) => [p.id, p.label]))
}

// the same, localized, from the one `<name>Phases` export of a dict source
function localizedPhases(tplId, locale) {
  const src = read(`src/i18n/templateLabels/${locale}.ts`)
  const hit = /^export const [A-Za-z_$][\w$]*Phases\b/m.exec(src)
  const out = new Map()
  if (!hit) return out
  const rest = src.slice(hit.index)
  const nextExport = rest.slice(1).search(/\nexport const /)
  const slice = nextExport < 0 ? rest : rest.slice(0, nextExport + 1)
  const block = new RegExp(`'${tplId}'\\s*:\\s*\\{([\\s\\S]*?)\\n\\s*\\}`).exec(slice)
  for (const m of (block?.[1] ?? '').matchAll(/^\s*([A-Za-z_$][\w$]*|'[^']+')\s*:\s*'([^']*)'/gm)) {
    out.set(m[1].replace(/'/g, ''), m[2])
  }
  return out
}

// ── build the index ──
const known = new Map() // id -> Set<string>
const targetByLocale = new Map() // locale -> Map<id, label>
const ambiguous = new Set()

const addKnown = (id, label) => {
  if (label == null || label === '') return
  let s = known.get(id)
  if (!s) known.set(id, (s = new Set()))
  s.add(label)
}
const setTarget = (locale, id, label) => {
  if (label == null || label === '') return
  let m = targetByLocale.get(locale)
  if (!m) targetByLocale.set(locale, (m = new Map()))
  const prev = m.get(id)
  if (prev !== undefined && prev !== label) ambiguous.add(id)
  else m.set(id, label)
}

for (const tplId of TEMPLATE_IDS) {
  const canon = canonicalLabels(EXAMPLES.get(tplId))
  if (canon.size === 0) continue
  for (const [id, enLabel] of canon) {
    addKnown(id, enLabel)
    setTarget(BASE_LOCALE, id, enLabel)
  }
  for (const locale of NON_BASE) {
    if (!DICT_LOCALES.includes(locale)) continue
    const loc = localizedLabels(tplId, locale)
    for (const [id, enLabel] of canon) {
      const label = loc.get(id) ?? enLabel
      addKnown(id, label)
      setTarget(locale, id, label)
    }
  }
}

// ── frame titles (§TLO12) — same shape, own maps ──
const knownFrames = new Map() // frameId -> Set<string>
const frameTargetByLocale = new Map()
const ambiguousFrames = new Set()
const addKnownFrame = (id, label) => {
  if (label == null || label === '') return
  let s = knownFrames.get(id)
  if (!s) knownFrames.set(id, (s = new Set()))
  s.add(label)
}
const setFrameTarget = (locale, id, label) => {
  if (label == null || label === '') return
  let m = frameTargetByLocale.get(locale)
  if (!m) frameTargetByLocale.set(locale, (m = new Map()))
  const prev = m.get(id)
  if (prev !== undefined && prev !== label) ambiguousFrames.add(id)
  else m.set(id, label)
}
for (const tplId of TEMPLATE_IDS) {
  const canon = canonicalFrames(tplId)
  if (canon.size === 0) continue
  for (const [id, enLabel] of canon) {
    addKnownFrame(id, enLabel)
    setFrameTarget(BASE_LOCALE, id, enLabel)
  }
  for (const locale of NON_BASE) {
    if (!DICT_LOCALES.includes(locale)) continue
    const loc = localizedFrames(tplId, locale)
    for (const [id, enLabel] of canon) {
      const label = loc.get(id) ?? enLabel
      addKnownFrame(id, label)
      setFrameTarget(locale, id, label)
    }
  }
}

// ── emit ──
const sortedIds = [...known.keys()].sort()
const entries = sortedIds
  .map((id) => {
    const labels = [...known.get(id)].sort().map((s) => JSON.stringify(s))
    return `  ${JSON.stringify(id)}: [${labels.join(', ')}],`
  })
  .join('\n')
const ambiguousArr = [...ambiguous].sort().map((s) => JSON.stringify(s))

// ── a table's name and source — every official string per key ──
const knownTables = new Map()
for (const tplId of TEMPLATE_IDS) {
  const canon = canonicalTables(tplId)
  const add = (key, text) => {
    if (text == null || text === '') return
    if (!knownTables.has(key)) knownTables.set(key, new Set())
    knownTables.get(key).add(text)
  }
  for (const [key, text] of canon) add(key, text)
  for (const locale of NON_BASE) {
    if (!DICT_LOCALES.includes(locale)) continue
    const loc = localizedTables(tplId, locale)
    for (const key of canon.keys()) add(key, loc.get(key))
  }
}
const tableEntries = [...knownTables.keys()]
  .sort()
  .map((key) => `  ${JSON.stringify(key)}: [${[...knownTables.get(key)].sort().map((s) => JSON.stringify(s)).join(', ')}],`)
  .join('\n')

// ── a phase's name — every official string per phase id ──
const knownPhases = new Map()
for (const tplId of TEMPLATE_IDS) {
  const canon = canonicalPhases(tplId)
  const add = (key, text) => {
    if (text == null || text === '') return
    if (!knownPhases.has(key)) knownPhases.set(key, new Set())
    knownPhases.get(key).add(text)
  }
  for (const [key, text] of canon) add(key, text)
  for (const locale of NON_BASE) {
    if (!DICT_LOCALES.includes(locale)) continue
    const loc = localizedPhases(tplId, locale)
    for (const key of canon.keys()) add(key, loc.get(key))
  }
}
const phaseEntries = [...knownPhases.keys()]
  .sort()
  .map((key) => `  ${JSON.stringify(key)}: [${[...knownPhases.get(key)].sort().map((s) => JSON.stringify(s)).join(', ')}],`)
  .join('\n')

const sortedFrameIds = [...knownFrames.keys()].sort()
const frameEntries = sortedFrameIds
  .map((id) => {
    const labels = [...knownFrames.get(id)].sort().map((s) => JSON.stringify(s))
    return `  ${JSON.stringify(id)}: [${labels.join(', ')}],`
  })
  .join('\n')
const ambiguousFramesArr = [...ambiguousFrames].sort().map((s) => JSON.stringify(s))

const banner = `// GENERATED by scripts/gen-known-labels.mjs — DO NOT EDIT.
// Run \`npm run gen:known-labels\` after changing a template graph or a
// templateLabels/<locale>.ts dict; \`npm run check:template-labels\` fails on drift.
//
// docs/template-label-overlay.md §TLO11 — the frozen "is this an official
// label" classification data, so the §TLO11 relabel survives lazy per-locale
// dicts (docs/localization.md §L4.5). The TARGET string for the language being
// switched to still comes from that language's (lazily-loaded) dict.
`

const body = `${banner}
/** node id → every string that is an official label for that id in SOME shipped
 *  locale (the ${BASE_LOCALE.toUpperCase()} canonical included). */
export const KNOWN_OFFICIAL_LABELS: Readonly<Record<string, readonly string[]>> = {
${entries}
}

/** node ids shared by two templates whose official target label is not
 *  identical across every locale — never switched (the CI drift check fails
 *  first, so this is empty today). */
export const AMBIGUOUS_NODE_IDS: readonly string[] = [${
  ambiguousArr.length ? `\n  ${ambiguousArr.join(',\n  ')},\n` : ''
}]

/** §TLO12 — frame id → every string that is an official frame title for that id
 *  in SOME shipped locale (the ${BASE_LOCALE.toUpperCase()} canonical included). Empty until a
 *  template ships \`frames\` (#4B). */
export const KNOWN_OFFICIAL_FRAME_LABELS: Readonly<Record<string, readonly string[]>> = {${
  frameEntries ? `\n${frameEntries}\n` : ''
}}

/** a table id, or \`<id>:source\` → every official string for it in some shipped locale */
export const KNOWN_OFFICIAL_TABLE_LABELS: Readonly<Record<string, readonly string[]>> = {${
  tableEntries ? `\n${tableEntries}\n` : ''
}}

/** docs/run-phases.md — a phase id → every official name for it in some shipped locale */
export const KNOWN_OFFICIAL_PHASE_LABELS: Readonly<Record<string, readonly string[]>> = {${
  phaseEntries ? `\n${phaseEntries}\n` : ''
}}

/** §TLO12 — frame ids shared by two templates whose official title is not
 *  identical across every locale — never switched (the CI drift check fails
 *  first). */
export const AMBIGUOUS_FRAME_IDS: readonly string[] = [${
  ambiguousFramesArr.length ? `\n  ${ambiguousFramesArr.join(',\n  ')},\n` : ''
}]
`

const target = OUT_FILE ?? resolve(root, OUT)
const prev = (() => {
  try {
    return readFileSync(target, 'utf8')
  } catch {
    return null
  }
})()

if (process.argv.includes('--check')) {
  if (prev === body) {
    console.log(`gen-known-labels: ${OUT} is up to date`)
    process.exit(0)
  }
  console.error(`gen-known-labels: ${OUT} is STALE — run \`npm run gen:known-labels\``)
  process.exit(1)
}

if (prev === body) {
  console.log(`gen-known-labels: ${OUT} already current`)
} else {
  writeFileSync(target, body)
  console.log(`gen-known-labels: wrote ${OUT} (${sortedIds.length} ids)`)
}
