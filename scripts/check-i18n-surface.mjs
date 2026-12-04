// docs/localization.md §L13 (Slice 3) — the inventory reconcile. A conservative
// static scan of every component for a user-facing English string literal that
// is NOT wrapped in `t(...)`: JSX text nodes, and `aria-label` / `title` /
// `placeholder` attribute string literals. Runs in the `checks` CI job.
//
//   node scripts/check-i18n-surface.mjs
//
// It is deliberately narrow (two or more capitalised / lower words, or an
// attribute value starting with an ASCII letter) and carries a small allowlist
// of format tokens and wire values that are shown verbatim by design (§L3.4).

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkRoot, listFiles } from './file-walk.mjs'

// LOOP_CHECK_ROOT: tests only (scripts/check-walks.test.mjs) — a copy of the tree
const root = checkRoot()
const COMPONENTS = resolve(root, 'src/components')

// shown verbatim on purpose — format tokens, wire enum values, symbols, ids
const ALLOW = new Set([
  'JSON',
  'CSV',
  'LIVE',
  'DISTRIBUTION',
  'MC',
  'Loop Studio',
  'Graph JSON', // the format label; the human half is keyed separately
  'Workspace JSON',
  'React Flow attribution',
  // docs/guided-tour.md §GT7.1 — the About dialog copyright line is shown
  // byte-identical in every locale (like a wire token); never translated.
  'Copyright © 2026 Hanrim. All rights reserved.',
])
// substrings that mark a line as SVG / URL / comment / import noise — NOT a
// blanket "has an attribute" skip (a real JSX text node often shares its line
// with `className=…`), so this list stays deliberately small.
const SKIP_LINE = /xmlns=|viewBox=|\bd="M|https?:\/\/|aria-hidden|^\s*(?:\/\/|\*|import\b)|\/\* /

// #635: the shared walk, in the style this script had (`stat`)
const walk = (dir) => listFiles(dir, { links: 'stat', keepFile: (name) => /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) })

const hits = []
// 3) a string LITERAL handed straight to window.alert / confirm, or assigned
//    as a `message:` / exported `*_PROMPT` constant, anywhere under src/ that
//    is not a test / engine / model file — the stores and ui helpers escaped
//    the component-only scan (audit ①-5: revisionActions, shareLink, mcStore).
const SRC = resolve(root, 'src')
// #635: the shared walk, in the style this script had (`stat`); a folder named
// engine, model or i18n is not entered, at any depth, as before
const walkTs = (dir) =>
  listFiles(dir, {
    links: 'stat',
    keepFile: (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name),
    enterDir: (name) => !/^(engine|model|i18n)$/.test(name),
  })
for (const file of walkTs(SRC)) {
  const rel = file.slice(root.length + 1).replace(/\\/g, '/')
  const src = readFileSync(file, 'utf8')
  src.split('\n').forEach((line, i) => {
    if (/^\s*(?:\/\/|\*)/.test(line)) return
    for (const m of line.matchAll(/(?:window\.)?(?:alert|confirm)\(\s*(['"`])([A-Z][^'"`]{8,})\1/g)) {
      hits.push(`${rel}:${i + 1}  ${m[0].split('(')[0]}  “${m[2]}”`)
    }
    for (const m of line.matchAll(/\bmessage:\s*(['"`])([A-Z][a-z][^'"`]{8,})\1/g)) {
      hits.push(`${rel}:${i + 1}  message literal  “${m[2]}”`)
    }
  })
}
for (const file of walk(COMPONENTS)) {
  const rel = file.slice(root.length + 1).replace(/\\/g, '/')
  const src = readFileSync(file, 'utf8')
  src.split('\n').forEach((line, i) => {
    if (SKIP_LINE.test(line)) return
    // 1) a STATIC JSX text node (no `{}` interpolation) that reads as English
    //    prose — a capitalised word + a lowercase word, or three lowercase
    //    words in a row. Short single words and symbol/number runs don't match.
    for (const m of line.matchAll(/>([^<>{}]+)</g)) {
      const txt = m[1].trim()
      if (!txt || ALLOW.has(txt)) continue
      if (/[A-Z][a-z]+ [a-z]+/.test(txt) || /[a-z]+ [a-z]+ [a-z]+/.test(txt)) {
        hits.push(`${rel}:${i + 1}  JSX text  “${txt}”`)
      }
    }
    // 2) aria-label / title / placeholder = "English literal"
    //    (`(?<![\w-])` so `data-placeholder=` / `data-title=` markers don't match)
    for (const m of line.matchAll(/(?<![\w-])(aria-label|title|placeholder)="([A-Za-z][^"]*)"/g)) {
      if (!ALLOW.has(m[2])) hits.push(`${rel}:${i + 1}  ${m[1]}  “${m[2]}”`)
    }
  })
}

if (hits.length) {
  console.error('check-i18n-surface: untranslated user-facing string(s) found —\n')
  for (const h of hits) console.error('  ' + h)
  console.error(
    '\nWrap each in t(\'…\') with a catalog key, or add it to ALLOW in this script if it is a format token / wire value shown verbatim by design.',
  )
  process.exit(1)
}
console.log(`check-i18n-surface: ok (${walk(COMPONENTS).length} components scanned, no untranslated UI strings)`)
