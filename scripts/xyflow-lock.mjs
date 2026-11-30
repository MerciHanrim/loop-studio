// issue #625 item 3 — `@xyflow/react` and the `@xyflow/system` the canvas imports directly (the connection
// engine `XYHandle`, which `@xyflow/react` does not re-export) must be ONE system: every `@xyflow/react`
// release pins one exact system version, nearly every release a new one, so an update of react alone
// installs a second system beside the root's (reproduced 2026-11-30: `npm update @xyflow/react` on a caret
// range gave react 12.12.1 with its own system 0.0.84 nested, and the root's 0.0.81). Both are pinned
// exactly in package.json, without an override (an override to the root's system makes one copy, but one
// react was not released with), and this reads package.json and the lock file:
//   - both pins exact versions, and no override of either package;
//   - exactly one `@xyflow/system` in the lock;
//   - the lock's `@xyflow/react` is the pinned version, and the system it requires is the installed one;
//   - the installed system is package.json's pin.
// An update moves both pins together, to the system version the new react requires.

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
const REACT = '@xyflow/react'
const SYSTEM = '@xyflow/system'

/** everything wrong with the two packages in `pkg` (package.json) and `lock` (package-lock.json), as sentences */
export function xyflowLockProblems(pkg, lock) {
  const problems = []
  const pins = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  for (const name of [REACT, SYSTEM]) {
    const pin = pins[name]
    if (pin === undefined) problems.push(`package.json does not depend on ${name}`)
    else if (!EXACT.test(pin)) problems.push(`package.json gives ${name} the range "${pin}", not an exact version`)
  }
  // a key's string value replaces the package itself; an object value overrides what it depends on (below)
  const overridden = Object.entries(pkg.overrides ?? {})
    .filter(([, v]) => typeof v === 'string' || (v && typeof v === 'object' && '.' in v))
    .map(([k]) => k)
    .filter((k) => k === REACT || k === SYSTEM || k.startsWith(`${REACT}@`) || k.startsWith(`${SYSTEM}@`))
  if (overridden.length) problems.push(`package.json overrides ${overridden.join(', ')}`)
  const nested = Object.entries(pkg.overrides ?? {}).filter(([, v]) => v && typeof v === 'object' && SYSTEM in v)
  if (nested.length) problems.push(`package.json overrides ${SYSTEM} under ${nested.map(([k]) => k).join(', ')}`)

  const packages = lock.packages ?? {}
  const systems = Object.entries(packages).filter(([path]) => path === `node_modules/${SYSTEM}` || path.endsWith(`/node_modules/${SYSTEM}`))
  if (systems.length !== 1) {
    problems.push(`the lock file has ${systems.length} ${SYSTEM}: ${systems.map(([path, e]) => `${path} ${e.version}`).join(', ') || 'none'}`)
  }
  const react = packages[`node_modules/${REACT}`]
  const system = packages[`node_modules/${SYSTEM}`]
  if (!react) problems.push(`the lock file has no node_modules/${REACT}`)
  if (!system) problems.push(`the lock file has no node_modules/${SYSTEM}`)
  if (react && EXACT.test(pins[REACT] ?? '') && react.version !== pins[REACT]) {
    problems.push(`package.json pins ${REACT} ${pins[REACT]}; the lock file has ${react.version}`)
  }
  const wanted = react?.dependencies?.[SYSTEM]
  if (react && wanted === undefined) problems.push(`the lock file's ${REACT} ${react.version} names no ${SYSTEM}`)
  if (react && system && wanted !== undefined && wanted !== system.version) {
    problems.push(`${REACT} ${react.version} requires ${SYSTEM} ${wanted}; the one installed for the canvas is ${system.version}`)
  }
  if (system && EXACT.test(pins[SYSTEM] ?? '') && system.version !== pins[SYSTEM]) {
    problems.push(`package.json pins ${SYSTEM} ${pins[SYSTEM]}; the lock file has ${system.version}`)
  }
  return problems
}
