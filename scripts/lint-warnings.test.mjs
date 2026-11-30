import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ALLOWED, RULE, capProblems, describe as describeWarning, warningProblems } from './lint-warnings.mjs'

// issue #625 item 5 (Lumi, 2026-11-30) — the three allowed lint warnings, named without line numbers. The
// check runs real oxlint (the repository's config) on the repository, and on copies of the two files with
// the allowed warnings, planted with a new warning, an allowed one gone or changed, or only moved lines.

const ROOT = resolve(import.meta.dirname, '..')
const TOOLBAR = 'src/components/toolbar/useToolbarOverflow.ts'
const GRIPS = 'src/components/edges/EndGrips.tsx'
const real = (file) => readFileSync(join(ROOT, file), 'utf8')

/** `text` with `from` replaced by `to`, where `from` is there exactly once (a plant that misses fails the test) */
function plant(text, from, to) {
  expect(text.split(from).length - 1, `planted text not found once: ${from.slice(0, 80)}`).toBe(1)
  return text.replace(from, () => to)
}
const SAFETY_NET_START = '  // safety net:'
const SAFETY_NET_END = '  }, [measuring, layout])\n'
/** the toolbar copy without its safety-net effect (one allowed warning gone), and without the constant only
 *  it reads, so the copy has no lint error of its own */
function withoutSafetyNet(text) {
  const a = text.indexOf(SAFETY_NET_START)
  const b = text.indexOf(SAFETY_NET_END)
  expect(a, 'safety net start').toBeGreaterThan(0)
  expect(b, 'safety net end').toBeGreaterThan(a)
  return plant(text.slice(0, a) + text.slice(b + SAFETY_NET_END.length), 'const OVERFLOW_SLACK = 4\n', '')
}
const SAFETY_NET = () => {
  const t = real(TOOLBAR)
  return t.slice(t.indexOf(SAFETY_NET_START), t.indexOf(SAFETY_NET_END) + SAFETY_NET_END.length)
}
const NEW_CARD = "import { useEffect, useState } from 'react'\nexport function Card() {\n  const [n, setN] = useState(0)\n  useEffect(() => {\n    setN(1)\n  }, [])\n  return <div>{n}</div>\n}\n"

const dirs = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
/** a folder with package.json and the two files (each as given, or the repository's), linted by the CLI */
function check({ toolbar = real(TOOLBAR), grips = real(GRIPS), extra = {}, pkg = real('package.json'), files } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lint-warnings-'))
  dirs.push(dir)
  const all = files ?? { [TOOLBAR]: toolbar, [GRIPS]: grips, ...extra }
  for (const [file, text] of Object.entries({ 'package.json': pkg, ...all })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-lint-warnings.mjs'), dir], { cwd: ROOT, encoding: 'utf8' })
  // the same folder under the lint script's cap alone (its --max-warnings), as `npm run lint` runs it
  const cap = /--max-warnings[ =](\d+)/.exec(JSON.parse(pkg).scripts.lint)[1]
  const lint = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint'), '-c', join(ROOT, '.oxlintrc.json'), '--format', 'json', '--max-warnings', cap, '.'], { cwd: dir, encoding: 'utf8' })
  return { status: r.status, out: r.stdout + r.stderr, capAlone: lint.status, lintOut: lint.stdout.slice(0, 2000) }
}
/** the cases the cap alone lets through: three warnings, no error, `npm run lint`'s exit code 0 */
const capPasses = (r) => expect(r.capAlone, r.lintOut).toBe(0)
const T = 60_000

describe('the allowed lint warnings (#625 item 5)', () => {
  it('the repository passes: the three measurement effects, each once, and the cap is three', { timeout: T }, () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-lint-warnings.mjs')], { cwd: ROOT, encoding: 'utf8' })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toMatch(/ok — the 3 allowed warnings and no other, the cap 3/)
    expect(ALLOWED.map((a) => [a.file, a.setter])).toEqual([
      [TOOLBAR, 'setLayout'],
      [TOOLBAR, 'setLayout'],
      [GRIPS, 'setSpots'],
    ])
  })

  it('the two files alone pass, and so do moved lines: no line number is pinned', { timeout: T }, () => {
    expect(check().status).toBe(0)
    const above = '// a planted comment\n'.repeat(7)
    const inside = plant(real(TOOLBAR), '    const m = readMetrics()\n', '    // a planted comment inside the measurement pass\n    const m = readMetrics()\n')
    const r = check({ toolbar: above + inside, grips: above + real(GRIPS) })
    expect(r.status, r.out).toBe(0)
    capPasses(r)
  })

  it('a new warning in another file fails (the cap alone fails too: four warnings)', { timeout: T }, () => {
    const r = check({ extra: { 'src/components/NewCard.tsx': NEW_CARD } })
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/a warning not on the allowed list: src\/components\/NewCard\.tsx:5 — .* in Card, useEffect \[\], setN/)
    expect(r.capAlone).toBe(1)
  })

  it('one allowed warning gone and a new one elsewhere fails, though the count stays three and the cap alone passes', { timeout: T }, () => {
    const r = check({ toolbar: withoutSafetyNet(real(TOOLBAR)), extra: { 'src/components/NewCard.tsx': NEW_CARD } })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/a warning not on the allowed list: src\/components\/NewCard\.tsx/)
    expect(r.out).toMatch(/an allowed warning is no longer reported: .*useToolbarOverflow\.ts .* useLayoutEffect \[measuring,layout\], setLayout \(the toolbar's safety net/)
  })

  it('an allowed warning gone fails (the cap alone passes: two warnings are under it)', { timeout: T }, () => {
    const r = check({ toolbar: withoutSafetyNet(real(TOOLBAR)) })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/1 problem\(s\)\n {2}- an allowed warning is no longer reported: .*\[measuring,layout\]/)
  })

  it('the same setter in another effect of the same file fails: the safety net replaced by a new effect', { timeout: T }, () => {
    const swapped = plant(plant(real(TOOLBAR), SAFETY_NET(), '  useLayoutEffect(() => {\n    if (measuring) return\n    setLayout({ collapsed: 0 })\n  }, [measuring])\n'), 'const OVERFLOW_SLACK = 4\n', '')
    const r = check({ toolbar: swapped })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/not on the allowed list: .*useToolbarOverflow\.ts:\d+ — .* in useToolbarOverflow, useLayoutEffect \[measuring\], setLayout/)
    expect(r.out).toMatch(/no longer reported: .*\[measuring,layout\], setLayout/)
  })

  it('an allowed effect with a changed dependency list fails', { timeout: T }, () => {
    const r = check({ toolbar: plant(real(TOOLBAR), '  }, [measuring, readMetrics])', '  }, [measuring, readMetrics, layout])') })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/not on the allowed list: .*useLayoutEffect \[measuring,readMetrics,layout\], setLayout/)
    expect(r.out).toMatch(/no longer reported: .*\[measuring,readMetrics\], setLayout/)
  })

  it('an allowed effect calling another setter first fails', { timeout: T }, () => {
    const r = check({ toolbar: plant(real(TOOLBAR), '    if (!measuring) return\n    const m = readMetrics()\n', '    if (!measuring) return\n    setMeasuring(true)\n    const m = readMetrics()\n') })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/not on the allowed list: .*\[measuring,readMetrics\], setMeasuring/)
  })

  it('an allowed effect in another effect hook fails: the end grips on useEffect', { timeout: T }, () => {
    const r = check({ grips: plant(real(GRIPS), '  useLayoutEffect(() => {\n    const dom = store.getState().domNode', '  useEffect(() => {\n    const dom = store.getState().domNode') })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/not on the allowed list: src\/components\/edges\/EndGrips\.tsx:\d+ — .* in EndGrips, useEffect \[p\.path,p\.edgeId,tx,ty,zoom,size,store\], setSpots/)
  })

  it('an allowed warning in another function fails: the component renamed', { timeout: T }, () => {
    const r = check({ grips: plant(real(GRIPS), 'export function EndGrips(p: Props) {', 'export function EndGripsMoved(p: Props) {') })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/not on the allowed list: .* in EndGripsMoved, useLayoutEffect/)
  })

  it('an allowed warning in another file fails: the end grips moved', { timeout: T }, () => {
    const r = check({ files: { [TOOLBAR]: real(TOOLBAR), 'src/components/edges/EndGripsMoved.tsx': real(GRIPS) } })
    capPasses(r)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/not on the allowed list: src\/components\/edges\/EndGripsMoved\.tsx/)
    expect(r.out).toMatch(/no longer reported: src\/components\/edges\/EndGrips\.tsx/)
  })

  it('an allowed warning twice fails: the safety net written twice (the cap alone fails too: four warnings)', { timeout: T }, () => {
    const r = check({ toolbar: plant(real(TOOLBAR), SAFETY_NET(), SAFETY_NET() + '\n' + SAFETY_NET()) })
    expect(r.capAlone).toBe(1)
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/1 problem\(s\)\n {2}- a warning not on the allowed list: .*\[measuring,layout\], setLayout/)
  })

  it('a cap that is not the number of allowed warnings fails', { timeout: T }, () => {
    const pkg = plant(real('package.json'), '"lint": "oxlint --max-warnings 3"', '"lint": "oxlint --max-warnings 4"')
    const r = check({ pkg })
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/the lint script's cap is 4; 3 warnings are allowed/)
    expect(capProblems({ scripts: { lint: 'oxlint' } })).toEqual(['the lint script sets no --max-warnings'])
  })
})

describe('reading a warning fails closed', () => {
  const src = real(GRIPS)
  const report = JSON.parse(spawnSync(process.execPath, [join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint'), '-c', join(ROOT, '.oxlintrc.json'), '--format', 'json', GRIPS], { cwd: ROOT, encoding: 'utf8' }).stdout)
  const d = report.diagnostics.find((x) => x.severity === 'warning')

  it('the end grips warning reads as allowed; its span offset counts UTF-8 bytes (the file has non-ASCII text above it)', () => {
    expect(Buffer.byteLength(src.slice(0, src.indexOf('setSpots((cur)')), 'utf8')).toBeGreaterThan(src.indexOf('setSpots((cur)'))
    expect(describeWarning(d, src)).toEqual({ warning: { file: GRIPS, rule: RULE, in: 'EndGrips', effect: 'useLayoutEffect', deps: '[p.path,p.edgeId,tx,ty,zoom,size,store]', setter: 'setSpots' } })
  })

  it('a file that cannot be read, does not parse, or whose span is elsewhere is a problem, not a pass', () => {
    const read = (text) => (file) => (file === GRIPS ? text : undefined)
    expect(warningProblems([d], read(undefined)).join('\n')).toMatch(/the file could not be read/)
    expect(warningProblems([d], read(src + '\nexport const broken = (\n')).join('\n')).toMatch(/the file does not parse/)
    const moved = { ...d, labels: [{ ...d.labels[0], span: { ...d.labels[0].span, offset: d.labels[0].span.offset + 1 } }] }
    expect(warningProblems([moved], read(src)).join('\n')).toMatch(/no identifier "etSpots/)
    expect(warningProblems([{ ...d, labels: [] }], read(src)).join('\n')).toMatch(/no span to read/)
  })

  it('another rule at an allowed spot is not allowed', () => {
    expect(warningProblems([{ ...d, code: 'react(some-other-rule)' }], () => src, [ALLOWED[2]]).join('\n')).toMatch(/not on the allowed list: .*react\(some-other-rule\) in EndGrips/)
  })
})
