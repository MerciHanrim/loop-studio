import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

// issue #424 item 1 — `check-template-labels.mjs` must hold the dictionary
// loaders (`DICT_LOADERS` in src/i18n/templateLabels/dicts.ts) to EXACTLY the
// registry's non-base locales. Before: a locale dropped from the loaders was
// reported as "ok … no dictionary module — every template opens in English",
// and nothing else that runs in CI noticed it on purpose (reproduced with `ja`
// on main `5c072d96`). The same script runs here with a fixture copy of
// dicts.ts (LOOP_TEMPLATE_DICTS_FILE); everything else is the real tree.

const root = resolve(import.meta.dirname, '..')
const script = resolve(root, 'scripts/check-template-labels.mjs')
const DICTS = readFileSync(resolve(root, 'src/i18n/templateLabels/dicts.ts'), 'utf8')
const JA_LINE = "  ja: () => import('./ja').then((m) => ({ nodes: m.ja, frames: m.jaFrames ?? {}, tables: m.jaTables ?? {}, phases: m.jaPhases ?? {} })),\n"

const dirs = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
/** run the check with `text` standing in for dicts.ts (or the real file), `examples` for examples/ */
function run(text, examples) {
  const env = { ...process.env }
  delete env.LOOP_TEMPLATE_EXAMPLES_DIR
  if (examples !== undefined) env.LOOP_TEMPLATE_EXAMPLES_DIR = examples
  if (text !== undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'loop-tpl-dicts-'))
    dirs.push(dir)
    const file = join(dir, 'dicts.ts')
    writeFileSync(file, text)
    env.LOOP_TEMPLATE_DICTS_FILE = file
  }
  return spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env })
}

describe('check-template-labels: DICT_LOADERS and the registry name the same locales', () => {
  it('the real tree passes', () => {
    const r = run()
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
  })

  it('a registry locale dropped from the loaders (ja) fails, by name', () => {
    expect(DICTS).toContain(JA_LINE) // the fixture really removes something
    const r = run(DICTS.replace(JA_LINE, ''))
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/FAIL {2}ja: a non-base locale in the registry with no DICT_LOADERS entry/)
    expect(r.stdout).not.toMatch(/ok {4}ja: no dictionary module/)
  })

  it('a loader for a locale the registry does not ship fails, by name', () => {
    const extra = DICTS.replace(JA_LINE, JA_LINE + "  xx: () => import('./ja').then((m) => ({ nodes: m.ja, frames: {} })),\n")
    const r = run(extra)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/FAIL {2}xx: a DICT_LOADERS entry for a locale that is not a non-base locale in the registry/)
  })

  it('a loader block it cannot read fails closed', () => {
    const r = run(DICTS.replace('DICT_LOADERS', 'DICT_LOADERZ'))
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/could not read the DICT_LOADERS block/)
  })
})

// #798 — an example the check could not read gave one derived failure per locale
// and check (51 for Desalination, one of them saying the file did not exist when
// it was not JSON), or, for five broken shapes, a TypeError stack. Now it is one
// FAIL naming the file and the reason; that Template's other checks are skipped
// and every other Template is checked as before. Fixture copies of examples/
// come in through LOOP_TEMPLATE_EXAMPLES_DIR.
describe('#798 — check-template-labels: an example that does not read is one failure', () => {
  /** a copy of examples/ with each `<id>.json` of `changes` replaced by its text (removed when undefined) */
  function examplesWith(changes) {
    const dir = join(mkdtempSync(join(tmpdir(), 'loop-tpl-examples-')), 'examples')
    dirs.push(dirname(dir))
    cpSync(resolve(root, 'examples'), dir, { recursive: true })
    for (const [id, text] of Object.entries(changes)) {
      if (text === undefined) rmSync(join(dir, `${id}.json`))
      else writeFileSync(join(dir, `${id}.json`), text)
    }
    return dir
  }
  const example = (id) => JSON.parse(readFileSync(resolve(root, `examples/${id}.json`), 'utf8'))
  const failLines = (r) => r.stderr.split('\n').filter((l) => l.includes('FAIL  '))
  /** the ok lines of every Template but `id` (and the closing summary) */
  const othersOk = (r, id) => r.stdout.split('\n').filter((l) => l.startsWith('  ok    ') && !l.includes(id))
  // the unbroken copy's run, made once: each case below compares with it
  let controlRun
  const control = () => (controlRun ??= run(undefined, examplesWith({})))

  it('a copy of the real examples passes (control)', () => {
    const r = control()
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
  })
  // one test per shape: each runs the script once (nine runs in one test took
  // 12 s under the full suite's load)
  const desal = example('desalination')
  const batch = example('coffee-roasting-batch')
  it.each([
    ['desalination', undefined, 'there is no such file'],
    ['desalination', '{', 'it is not valid JSON: '],
    ['desalination', '[]', 'it is not a JSON object'],
    ['desalination', JSON.stringify({ ...desal, nodes: {} }), '`nodes` is not a list'],
    ['desalination', JSON.stringify({ ...desal, nodes: [null, ...desal.nodes] }), '`nodes[0]` is not an object'],
    ['desalination', JSON.stringify({ ...desal, nodes: [{ ...desal.nodes[0], id: undefined }, ...desal.nodes.slice(1)] }), '`nodes[0]` has no non-empty string `id`'],
    ['desalination', JSON.stringify({ ...desal, nodes: [{ ...desal.nodes[0], id: 7 }, ...desal.nodes.slice(1)] }), '`nodes[0]` has no non-empty string `id`'],
    ['desalination', JSON.stringify({ ...desal, nodes: [{ ...desal.nodes[0], id: '' }, ...desal.nodes.slice(1)] }), '`nodes[0]` has no non-empty string `id`'],
    ['desalination', JSON.stringify({ ...desal, frames: [null, ...desal.frames] }), '`frames[0]` is not an object'],
    ['desalination', JSON.stringify({ ...desal, timetables: {} }), '`timetables` is not a list'],
    ['coffee-roasting-batch', JSON.stringify({ ...batch, phases: {} }), '`phases` is not a list'],
  ])('%s, broken (%#): one FAIL by file and reason, no TypeError, the other Templates checked as before', (id, text, reason) => {
    const ok = control()
    const dir = examplesWith({ [id]: text })
    const r = run(undefined, dir)
    expect(r.status).toBe(1)
    expect(r.stderr).not.toContain('TypeError')
    const fails = failLines(r)
    expect(fails).toHaveLength(1)
    expect(fails[0].startsWith(`  FAIL  ${id}: ${resolve(dir, `${id}.json`)} does not read (${reason}`), fails[0]).toBe(true)
    expect(fails[0]).toMatch(/\); its dictionary, frame, table and phase checks are skipped$/)
    expect(r.stdout).toContain('  skip  known.generated.ts sync: an example above does not read')
    const others = othersOk(ok, id).filter((l) => !l.includes('known.generated.ts is in sync'))
    expect(others.length).toBeGreaterThan(100)
    expect(othersOk(r, id)).toEqual(others)
  })
  it('two broken examples are two failures', () => {
    const r = run(undefined, examplesWith({ desalination: '{', deadlock: '{"edges": []}' }))
    expect(r.status).toBe(1)
    const fails = failLines(r)
    expect(fails).toHaveLength(2)
    expect(fails[0]).toContain('deadlock.json does not read (it has no `nodes` list)')
    expect(fails[1]).toContain('desalination.json does not read (it is not valid JSON: ')
  })
  it('an absent `frames` still reads: the dictionary check reports the frame titles, not the file', () => {
    const doc = example('desalination')
    delete doc.frames
    const r = run(undefined, examplesWith({ desalination: JSON.stringify(doc) }))
    expect(r.status).toBe(1)
    expect(r.stderr).not.toContain('does not read')
    expect(r.stderr).toMatch(/FAIL {2}desalination \/ ko: frame dict has \d+ entr\(y\/ies\) but the template ships no frames/)
  })
})
