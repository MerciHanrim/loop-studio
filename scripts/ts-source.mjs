// #635 — TypeScript-source helpers shared by the check scripts. Each was copied
// into more than one script, where a fix could land in one copy only.

import ts from 'typescript'

/**
 * The `kind` for a caller that lets TypeScript choose the script kind from the
 * file name (`.tsx` → TSX, `.ts` → TS, …), as `createSourceFile` does when it is
 * given no kind. Passed explicitly, so a call that forgets its kind is an error
 * and not a silent choice by name.
 */
export const BY_NAME = Symbol('by file name')

/**
 * Parse one source text: `ts.createSourceFile` with parent pointers set.
 *
 * `createSourceFile` RECOVERS from a syntax error instead of throwing, and
 * records it in `parseDiagnostics` (read it through `parseErrors`). What a caller
 * does with those errors stays the caller's: this function neither checks nor
 * refuses.
 *
 * @param {string} name the file name the tree carries (and, with `BY_NAME`, the one the kind is chosen from)
 * @param {string} text
 * @param {ts.ScriptKind | typeof BY_NAME} kind required
 * @param {ts.ScriptTarget | ts.CreateSourceFileOptions} [target] `Latest` unless the caller hands its own through
 */
export function parseSource(name, text, kind, target = ts.ScriptTarget.Latest) {
  if (kind !== BY_NAME && !(typeof kind === 'number' && typeof ts.ScriptKind[kind] === 'string')) {
    throw new Error(`parseSource(${name}): kind must be a ts.ScriptKind or BY_NAME, not ${String(kind)}`)
  }
  return ts.createSourceFile(name, text, target, true, kind === BY_NAME ? undefined : kind)
}

/** The syntax errors `createSourceFile` recorded for a tree; empty when it parsed cleanly. */
export function parseErrors(sf) {
  return sf.parseDiagnostics ?? []
}

/**
 * The enclosing function chain of a node, as `Outer>inner`, or `<module>` at
 * module level. Named: a function declaration, a method, and an arrow function
 * or function expression that is a variable's initialiser (named after the
 * variable). Anything else (an anonymous callback, a class) adds no name.
 *
 * The names are the keys that the rows of `icu-argument-disposition.json`
 * (check-icu-arguments) and `isolate-obligations.json` (check-isolate-arguments)
 * match against, so a change in this format moves which row a call site
 * matches. Moved here unchanged from those two scripts.
 */
export function enclosingOf(node, sf) {
  const names = []
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) names.push(p.name.text)
    else if (ts.isMethodDeclaration(p) && p.name) names.push(p.name.getText(sf))
    else if (
      (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) &&
      ts.isVariableDeclaration(p.parent) &&
      p.parent.name
    ) {
      names.push(p.parent.name.getText(sf))
    }
  }
  return names.length ? names.reverse().join('>') : '<module>'
}
