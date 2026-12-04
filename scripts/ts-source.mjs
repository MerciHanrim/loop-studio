// #635 — TypeScript-source helpers shared by the check scripts. Each was copied
// into more than one script, where a fix could land in one copy only.

import ts from 'typescript'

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
