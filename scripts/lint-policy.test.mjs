import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// issue #625 item 5 (Lumi, 2026-11-27) — `npm run lint` fails on a planted
// correctness error and on one more warning than the cap, and passes on the code
// as it is. The cap is read from the `lint` script, the one place it is set.

const ROOT = resolve(import.meta.dirname, '..')
const script = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.lint
const CAP = Number(/--max-warnings[ =](\d+)/.exec(script)?.[1])
const OXLINT = join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint')

/** oxlint with the repository's config and the script's cap, on `paths`: its exit code and the counts it
 *  reports. The JSON format is asked for: oxlint picks its default format by environment (on GitHub
 *  Actions it prints `::error …` annotations), and the counts must not depend on that. */
function lint(paths) {
  let out = ''
  let code = 0
  try {
    out = execFileSync(process.execPath, [OXLINT, '-c', join(ROOT, '.oxlintrc.json'), '--format', 'json', '--max-warnings', String(CAP), ...paths], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    code = e.status ?? 1
    out = `${e.stdout ?? ''}`
  }
  const diagnostics = JSON.parse(out).diagnostics
  const count = (severity) => diagnostics.filter((d) => d.severity === severity).length
  return { code, warnings: count('warning'), errors: count('error'), out: out.slice(0, 2000), raw: out }
}

const dir = mkdtempSync(join(tmpdir(), 'lint-policy-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const probe = (name, text) => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}

describe('the lint policy (#625 item 5)', () => {
  it('the lint script caps the warnings', () => {
    expect(script).toMatch(/^oxlint --max-warnings \d+$/)
    // 88 on 2026-11-27; 82 once no-unused-vars (1) and no-unsafe-optional-chaining (5) were fixed;
    // 79 once use-memo (1) and immutability (2) were; 75 once four exhaustive-deps warnings were;
    // 69 once Canvas's six were; 68 once TimelineChart's floor was; 66 once Canvas's two refs were;
    // 61 once RouteBends' and FrameLayer's five were; 59 once two set-state resets were;
    // 58 once View's row reset was; 56 once TimelineChart's two refs were; 50 once LoopEdge's six were;
    // 47 once the three position hooks' resets on close were; 46 once the run chart's gone pick was;
    // 45 once the toolbar's re-measure on a language or chip change was;
    // 44 once the Register expression draft's reset was; 43 once a hint's show and close were;
    // 42 once a Converter's outside mark spot was; 40 once the analysis area's clamp and view floor were;
    // 39 once the Monte Carlo estimate's "estimating" was; 38 once the notice rail's lookup was;
    // 37 once the run bar's steady message was; 35 once the Register expression field's two messages were;
    // 23 once nodes.tsx's node type map moved to a module of its own (#712, only-export-components 30 → 18);
    // 18 once the edge type map and the edge marker ids did (#712, 18 → 13);
    // 12 once six hooks moved out of their component files (#712, 13 → 7);
    // 9 once ModelPanels.tsx's shared helpers did (#712, 7 → 4);
    // 5 once the last four did (#712, 4 → 0, the rule then an error): the five set-state-in-effect
    // warnings kept visible as legitimate effects (#625 item 5);
    // 3 once the strips' status lines became one line in the strips area (#625 item 5): the three
    // measurement effects (the toolbar's pass and safety net, the end grips) still kept visible
    expect(CAP).toBe(3)
  })

  it('the code as it is passes, at the cap', { timeout: 60_000 }, () => {
    const r = lint(['.'])
    expect(r.errors, r.out.slice(-400)).toBe(0)
    expect(r.warnings).toBe(CAP)
    expect(r.code).toBe(0)
  })

  it('a planted correctness error fails: a comparison with NaN, a const reassigned', { timeout: 60_000 }, () => {
    const p = probe('correctness.ts', 'export function f(x: number): boolean {\n  const y = x\n  if (x === NaN) return true\n  // @ts-expect-error a planted reassignment\n  y = 2\n  return y > 0\n}\n')
    const r = lint([p])
    expect(r.errors, r.out).toBeGreaterThanOrEqual(2)
    expect(r.code).not.toBe(0)
  })

  it('the rules moved up are errors: an unused variable, an unsafe optional chain', { timeout: 60_000 }, () => {
    const unused = lint([probe('unused.ts', 'export function g(): number {\n  const unused = 1\n  return 2\n}\n')])
    expect(unused.errors, unused.out).toBe(1)
    expect(unused.out).toMatch(/no-unused-vars/)
    expect(unused.code).not.toBe(0)
    const chain = lint([probe('chain.ts', 'export function h(o?: { a: { b: number } }): number {\n  return (o?.a).b\n}\n')])
    expect(chain.errors, chain.out).toBeGreaterThanOrEqual(1)
    expect(chain.out).toMatch(/no-unsafe-optional-chaining/)
    expect(chain.code).not.toBe(0)
  })

  it('the rules moved up next are errors: a memo keyed on an expression, a prop written to', { timeout: 60_000 }, () => {
    const errorsOf = (r, rule) => JSON.parse(r.raw).diagnostics.filter((d) => d.severity === 'error' && d.code.includes(rule)).length
    const memo = lint([probe('memo.tsx', "import { useMemo } from 'react'\nexport function Tag({ a }: { a: string | null }) {\n  const v = useMemo(() => (a ? a.length : 0), [a !== null])\n  return <div>{v}</div>\n}\n")])
    expect(errorsOf(memo, 'use-memo'), memo.out).toBe(1)
    expect(memo.code).not.toBe(0)
    const prop = lint([probe('prop.tsx', 'export function Box({ o }: { o: { v: number } }) {\n  o.v = 1\n  return <div>{o.v}</div>\n}\n')])
    expect(errorsOf(prop, 'immutability'), prop.out).toBeGreaterThanOrEqual(1)
    expect(prop.code).not.toBe(0)
  })

  it('react/refs is an error: a ref written during render fails with exit code 1', { timeout: 60_000 }, () => {
    const r = lint([probe('refs.tsx', "import { useRef } from 'react'\nexport function Box({ v }: { v: number }) {\n  const last = useRef(0)\n  last.current = v\n  return <div>{v}</div>\n}\n")])
    const refs = JSON.parse(r.raw).diagnostics.filter((d) => d.code.includes('(refs)'))
    expect(refs.length, r.out).toBe(1)
    expect(refs[0].severity, r.out).toBe('error')
    expect(r.code).toBe(1)
  })

  it('react-hooks/exhaustive-deps is an error: an effect that reads a prop it does not list fails with exit code 1', { timeout: 60_000 }, () => {
    const r = lint([
      probe('deps.tsx', "import { useEffect } from 'react'\nexport function Title({ name }: { name: string }) {\n  useEffect(() => {\n    document.title = name\n  }, [])\n  return <div>{name}</div>\n}\n"),
    ])
    const deps = JSON.parse(r.raw).diagnostics.filter((d) => d.code.includes('(exhaustive-deps)'))
    expect(deps.length, r.out).toBe(1)
    expect(deps[0].severity, r.out).toBe('error')
    expect(r.errors, r.out).toBe(1)
    expect(r.code).toBe(1)
  })

  it('react/only-export-components is an error: a component file that also exports a function fails with exit code 1', { timeout: 60_000 }, () => {
    // #712: the rule moved up once the code had none left
    const r = lint([probe('exports.tsx', 'export function helper(): number {\n  return 1\n}\nexport function Card() {\n  return <div>{helper()}</div>\n}\n')])
    const exports = JSON.parse(r.raw).diagnostics.filter((d) => d.code.includes('(only-export-components)'))
    expect(exports.length, r.out).toBe(1)
    expect(exports[0].severity, r.out).toBe('error')
    expect(r.errors, r.out).toBe(1)
    expect(r.code).toBe(1)
  })

  it('one more warning than the cap fails: the code as it is and one new warning', { timeout: 60_000 }, () => {
    // the rule kept as a warning (react/set-state-in-effect: #625 item 5), in a file of its own; it was
    // react/only-export-components until that rule became an error (#712)
    const p = probe('warning.tsx', "import { useEffect, useState } from 'react'\nexport function Card() {\n  const [n, setN] = useState(0)\n  useEffect(() => {\n    setN(1)\n  }, [])\n  return <div>{n}</div>\n}\n")
    const alone = lint([p])
    expect(alone.errors, alone.out).toBe(0)
    expect(alone.warnings).toBe(1)
    const r = lint(['.', p])
    expect(r.warnings).toBe(CAP + 1)
    expect(r.errors).toBe(0)
    expect(r.code).not.toBe(0)
  })
})
