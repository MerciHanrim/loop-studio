// issue #625 item 5 (Lumi, 2026-11-30) — the lint warnings left are three measurement effects, kept in view
// as a design exception: the `lint` script's cap (`--max-warnings 3`) only counts them, so one of them gone
// and a new warning elsewhere would still pass. This names each allowed warning, and every warning oxlint
// reports must be one of them, each at most once; every allowed warning must still be reported.
//
// A warning is named WITHOUT its line number (lines move with any edit above it), by what it is about:
//   - the file and the rule;
//   - the function it is in (the hook or the component);
//   - the effect hook it is in and that effect's dependency list (as written, spaces dropped);
//   - the state setter the rule points at.
// So an edit elsewhere in the file passes, and a new warning, one gone, one moved to another effect, function
// or file, a different setter, a changed dependency list or a different effect hook fail. A changed allowed
// warning is a design decision: the list changes in the same change, and the cap with it.
//
// oxlint's JSON gives each label's span as a UTF-8 byte offset; the source is read with the TypeScript
// parser, and anything that cannot be read as above is a problem (fail closed), never a pass.
import ts from 'typescript'
import { parseErrors, parseSource } from './ts-source.mjs'

export const RULE = 'react(set-state-in-effect)'

/** the three measurement effects (#625 item 5, Lumi 2026-11-30: a design exception, cap 3) */
export const ALLOWED = [
  {
    file: 'src/components/toolbar/useToolbarOverflow.ts',
    rule: RULE,
    in: 'useToolbarOverflow',
    effect: 'useLayoutEffect',
    deps: '[measuring,readMetrics]',
    setter: 'setLayout',
    what: "the toolbar's measurement pass: the layout read from the expanded row, before paint",
  },
  {
    file: 'src/components/toolbar/useToolbarOverflow.ts',
    rule: RULE,
    in: 'useToolbarOverflow',
    effect: 'useLayoutEffect',
    deps: '[measuring,layout]',
    setter: 'setLayout',
    what: "the toolbar's safety net: the line still clipped at the computed collapse, before paint",
  },
  {
    file: 'src/components/edges/EndGrips.tsx',
    rule: RULE,
    in: 'EndGrips',
    effect: 'useLayoutEffect',
    deps: '[p.path,p.edgeId,tx,ty,zoom,size,store]',
    setter: 'setSpots',
    what: "the end grips' spots: the nearest free spot along the drawn line, by a hit test of the page",
  },
]

const KEYS = ['file', 'rule', 'in', 'effect', 'deps', 'setter']
const EFFECTS = new Set(['useEffect', 'useLayoutEffect', 'useInsertionEffect'])
export const nameOf = (w) => `${w.file} ${w.rule} in ${w.in}, ${w.effect} ${w.deps}, ${w.setter}`
const same = (a, b) => KEYS.every((k) => a[k] === b[k])

/** the function a node is in: a declaration's name, or the variable a function expression is assigned to */
function functionName(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) return n.name?.getText() ?? null
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent)) return n.parent.name.getText()
  }
  return null
}

/**
 * one oxlint diagnostic, read against its file's text: `{ warning }` named as in ALLOWED, or `{ problem }`.
 * `source` is the file's text, or undefined when it could not be read.
 */
export function describe(d, source) {
  const where = `${d.filename}:${d.labels?.[0]?.span?.line ?? '?'} ${d.code}`
  if (source === undefined) return { problem: `${where}: the file could not be read` }
  const span = d.labels?.[0]?.span
  if (!span || !Number.isInteger(span.offset) || !Number.isInteger(span.length)) return { problem: `${where}: the diagnostic has no span to read` }
  const bytes = Buffer.from(source, 'utf8')
  const pos = bytes.subarray(0, span.offset).toString('utf8').length
  const text = bytes.subarray(span.offset, span.offset + span.length).toString('utf8')
  const sf = parseSource(d.filename, source, d.filename.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  if (parseErrors(sf).length) return { problem: `${where}: the file does not parse (${ts.flattenDiagnosticMessageText(parseErrors(sf)[0].messageText, ' ')})` }
  const line = sf.getLineAndCharacterOfPosition(pos).line + 1
  if (line !== span.line) return { problem: `${where}: the span's offset is on line ${line}, the diagnostic says ${span.line}` }

  // the identifier the rule points at, at exactly that span
  let node = null
  const visit = (n) => {
    if (n.getStart(sf) <= pos && pos < n.getEnd()) {
      if (ts.isIdentifier(n) && n.getStart(sf) === pos) node = n
      else ts.forEachChild(n, visit)
    }
  }
  visit(sf)
  if (!node || node.text !== text) return { problem: `${where}: no identifier "${text}" at the span` }

  const base = { file: d.filename, rule: d.code, setter: node.text }
  // the effect it is in: the nearest call of an effect hook whose callback holds it
  let effect = null
  for (let n = node.parent; n && !effect; n = n.parent) {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && EFFECTS.has(n.expression.text)) effect = n
  }
  if (!effect) return { warning: { ...base, in: functionName(node), effect: null, deps: null } }
  const deps = effect.arguments[1]
  return {
    warning: {
      ...base,
      in: functionName(effect),
      effect: effect.expression.text,
      deps: deps ? deps.getText(sf).replace(/\s+/g, '').replace(/,\]$/, ']') : null,
    },
  }
}

/**
 * everything wrong with the warnings in `diagnostics` (oxlint's JSON, file names relative to the root),
 * as sentences; `read(file)` gives a file's text or undefined. Errors are the lint script's own concern.
 */
export function warningProblems(diagnostics, read, allowed = ALLOWED) {
  const problems = []
  const left = [...allowed]
  for (const d of diagnostics.filter((x) => x.severity === 'warning')) {
    const r = describe(d, read(d.filename))
    if (r.problem) {
      problems.push(r.problem)
      continue
    }
    const i = left.findIndex((a) => same(a, r.warning))
    if (i === -1) problems.push(`a warning not on the allowed list: ${d.filename}:${d.labels[0].span.line} — ${nameOf(r.warning)}`)
    else left.splice(i, 1)
  }
  for (const a of left) problems.push(`an allowed warning is no longer reported: ${nameOf(a)} (${a.what}) — a change to it changes the list and the cap in the same change`)
  return problems
}

/** the cap in the `lint` script must be the number of allowed warnings */
export function capProblems(pkg, allowed = ALLOWED) {
  const cap = /--max-warnings[ =](\d+)/.exec(pkg.scripts?.lint ?? '')?.[1]
  if (cap === undefined) return ['the lint script sets no --max-warnings']
  return Number(cap) === allowed.length ? [] : [`the lint script's cap is ${cap}; ${allowed.length} warnings are allowed`]
}
