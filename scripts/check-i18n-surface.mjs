// docs/localization.md §L13 (Slice 3) — the inventory reconcile. A conservative
// static scan of every `.tsx` under src/ for a user-facing English string that
// is NOT wrapped in `t(...)`: JSX text, a string literal child (`{'…'}`), and
// an `aria-label` / `title` / `placeholder` value written as a literal. Runs in
// the `checks` CI job.
//
//   node scripts/check-i18n-surface.mjs
//
// It is deliberately narrow (two or more capitalised / lower words, or an
// attribute value starting with an ASCII letter) and carries a small allowlist
// of format tokens and wire values that are shown verbatim by design (§L3.4).
//
// #867: parts 1 and 2 read the TSX syntax tree, not single lines, so a text
// node over several lines, an attribute written as `{'…'}`, `{"…"}` or
// `` {`…`} `` and a `.tsx` outside src/components are all seen. Not yet read: a
// literal inside a conditional or `||` / `??`, and a template with a
// substitution (their parts are fragments; left for a later pass).

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { checkRoot, listFiles } from './file-walk.mjs'
import { parseErrors, parseSource } from './ts-source.mjs'

// LOOP_CHECK_ROOT: tests only (scripts/check-walks.test.mjs) — a copy of the tree
const root = checkRoot()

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
// #867: the line skip this script had (SVG / URL / comment / import lines, and
// any line with `aria-hidden`) is gone. On the syntax tree an attribute, a
// comment or an import is never text, so it had nothing left to do; and text
// hidden from assistive technology is still on screen, so `aria-hidden` is no
// reason to leave English untranslated.

// #635: the shared walk, in the style this script had (`stat`)
const walk = (dir) => listFiles(dir, { links: 'stat', keepFile: (name) => /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) })

/** a static string reads as English prose: a capitalised word + a lowercase word, or three lowercase words */
const isProse = (txt) => /[A-Z][a-z]+ [a-z]+/.test(txt) || /[a-z]+ [a-z]+ [a-z]+/.test(txt)
const ATTRS = new Set(['aria-label', 'title', 'placeholder'])
/** the text of `'…'`, `"…"` or `` `…` `` with no substitution; null for anything else */
const literalText = (e) => (e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null)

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
// #867: every .tsx under src/ (tests excepted), read as a syntax tree
const tsxFiles = walk(SRC)
for (const file of tsxFiles) {
  const rel = file.slice(root.length + 1).replace(/\\/g, '/')
  const sf = parseSource(file, readFileSync(file, 'utf8'), ts.ScriptKind.TSX)
  if (parseErrors(sf).length) {
    hits.push(`${rel}: did not parse cleanly - refusing to report it as clean`)
    continue
  }
  /** the line of the first non-space character in [pos, end) */
  const lineAt = (pos, end) => {
    const lead = sf.text.slice(pos, end).search(/\S/)
    return sf.getLineAndCharacterOfPosition(pos + Math.max(lead, 0)).line + 1
  }
  const visit = (n) => {
    // 1) JSX text that reads as English prose — one node however many lines it
    //    spans, its whitespace runs read as one space. Short single words and
    //    symbol / number runs don't match.
    if (n.kind === ts.SyntaxKind.JsxText) {
      const txt = n.text.replace(/\s+/g, ' ').trim()
      if (txt && !ALLOW.has(txt) && isProse(txt)) hits.push(`${rel}:${lineAt(n.pos, n.end)}  JSX text  “${txt}”`)
    }
    // 1b) a string literal child, <p>{'English text'}</p>, read like JSX text
    if (ts.isJsxExpression(n) && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      const v = literalText(n.expression)
      const txt = v === null ? '' : v.replace(/\s+/g, ' ').trim()
      if (txt && !ALLOW.has(txt) && isProse(txt)) hits.push(`${rel}:${lineAt(n.pos, n.end)}  JSX string child  “${txt}”`)
    }
    // 2) aria-label / title / placeholder written as "…", {'…'}, {"…"} or {`…`}
    //    whose value starts with an ASCII letter (the attribute's own name, so
    //    `data-title` / `data-placeholder` markers are not read)
    if (ts.isJsxAttribute(n) && n.initializer && ATTRS.has(n.name.getText(sf))) {
      const init = n.initializer
      const v = ts.isStringLiteral(init) ? init.text : ts.isJsxExpression(init) ? literalText(init.expression) : null
      if (v !== null && /^[A-Za-z]/.test(v) && !ALLOW.has(v)) hits.push(`${rel}:${lineAt(n.pos, n.end)}  ${n.name.getText(sf)}  “${v}”`)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

if (hits.length) {
  console.error('check-i18n-surface: untranslated user-facing string(s) found —\n')
  for (const h of hits) console.error('  ' + h)
  console.error(
    '\nWrap each in t(\'…\') with a catalog key, or add it to ALLOW in this script if it is a format token / wire value shown verbatim by design.',
  )
  process.exit(1)
}
console.log(`check-i18n-surface: ok (${tsxFiles.length} .tsx files scanned, no untranslated UI strings)`)
