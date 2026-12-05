import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

// issue #621 item 2 — `gen-known-labels.mjs` read the registry with a regex:
// a locale code in double quotes was dropped, and a re-indented closing `]`
// made the non-base list empty. Either way the generator wrote a smaller
// `known.generated.ts` (the Korean, or every translated, official label gone)
// and from then on `--check` compared that file with the same wrong read, so
// `check-template-labels` stayed green (reproduced on main `b88c63e2`).
//
// The generator runs here as a process with a fixture registry
// (LOOP_REGISTRY_FILE), a fixture copy of examples/ (LOOP_TEMPLATE_EXAMPLES_DIR,
// #798) and a scratch output file (LOOP_KNOWN_LABELS_OUT); the rest is the real
// tree, and the committed file is never rewritten.

const root = resolve(import.meta.dirname, '..')
const script = resolve(root, 'scripts/gen-known-labels.mjs')
const REGISTRY = readFileSync(resolve(root, 'src/i18n/registry.ts'), 'utf8')
const COMMITTED = readFileSync(resolve(root, 'src/i18n/templateLabels/known.generated.ts'), 'utf8')

const dirs = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const scratchDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'loop-known-labels-'))
  dirs.push(d)
  return d
}

/** run the generator; `registry` stands in for registry.ts, `examples` for examples/, `out` for the output file */
function run({ registry, examples, out, check = false } = {}) {
  const env = { ...process.env }
  delete env.LOOP_REGISTRY_FILE
  delete env.LOOP_KNOWN_LABELS_OUT
  delete env.LOOP_TEMPLATE_EXAMPLES_DIR
  if (examples !== undefined) env.LOOP_TEMPLATE_EXAMPLES_DIR = examples
  if (registry !== undefined) {
    const file = join(scratchDir(), 'registry.ts')
    writeFileSync(file, registry)
    env.LOOP_REGISTRY_FILE = file
  }
  if (out !== undefined) env.LOOP_KNOWN_LABELS_OUT = out
  return spawnSync(process.execPath, [script, ...(check ? ['--check'] : [])], { cwd: root, encoding: 'utf8', env })
}
/** regenerate into a fresh scratch file and return the run and what it wrote */
function regenerate(registry) {
  const out = join(scratchDir(), 'known.generated.ts')
  const r = run({ registry, out })
  return { r, written: existsSync(out) ? readFileSync(out, 'utf8') : null }
}

/** `text` with `from` replaced exactly once (fails the test if it is not there once) */
function once(text, from, to) {
  const n = text.split(from).length - 1
  expect(n, `fixture: ${JSON.stringify(from)} occurs once`).toBe(1)
  return text.replace(from, to)
}

// the closing `]` of SHIPPED_LOCALES: the first `\n  },\n]\n` after its declaration
const shippedStart = REGISTRY.indexOf('const SHIPPED_LOCALES')
const shippedEnd = REGISTRY.indexOf('\n  },\n]\n', shippedStart)

describe('gen-known-labels: the normal registry', () => {
  it('regenerates the committed file byte for byte', () => {
    const { r, written } = regenerate(undefined)
    expect(r.status, r.stderr).toBe(0)
    expect(written).toBe(COMMITTED)
  })
  it('`--check` passes on the committed file', () => {
    const r = run({ check: true })
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('is up to date')
  })
  it('`--check` fails on a file that lost one label (control)', () => {
    const out = join(scratchDir(), 'known.generated.ts')
    writeFileSync(out, once(COMMITTED, '"Active character", ', ''))
    const r = run({ out, check: true })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('is STALE')
  })
})

describe('gen-known-labels: the registry read does not depend on quoting or indentation', () => {
  it('a locale code in double quotes keeps that locale (`ko`)', () => {
    const { r, written } = regenerate(once(REGISTRY, "code: 'ko',", 'code: "ko",'))
    expect(r.status, r.stderr).toBe(0)
    expect(written).toBe(COMMITTED)
  })
  it("an indented closing `]` keeps every locale", () => {
    expect(shippedStart).toBeGreaterThan(0)
    expect(shippedEnd).toBeGreaterThan(shippedStart)
    const fixture = REGISTRY.slice(0, shippedEnd) + '\n  },\n  ]\n' + REGISTRY.slice(shippedEnd + '\n  },\n]\n'.length)
    const { r, written } = regenerate(fixture)
    expect(r.status, r.stderr).toBe(0)
    expect(written).toBe(COMMITTED)
  })
})

describe('gen-known-labels: no non-base locale is a failure, never a smaller file', () => {
  it('a registry that ships only the base locale stops the generator and writes nothing', () => {
    // keep SHIPPED_LOCALES' first entry (`en`) and drop the rest
    const enEnd = REGISTRY.indexOf('\n  },\n', shippedStart) + '\n  },'.length
    expect(REGISTRY.slice(shippedStart, enEnd)).toContain("code: 'en'")
    expect(REGISTRY.slice(shippedStart, enEnd)).not.toContain("code: 'ko'")
    const fixture = REGISTRY.slice(0, enEnd) + '\n]\n' + REGISTRY.slice(shippedEnd + '\n  },\n]\n'.length)
    const { r, written } = regenerate(fixture)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('no non-base locales')
    expect(written).toBeNull()
  })
})

// #798 — an example the generator could not read used to give an empty Map:
// write mode wrote a shorter file (62 lines for Desalination) with exit 0 and no
// word about the file, and `--check` could only say STALE.
describe('#798 — gen-known-labels: an example that does not read stops it before it writes', () => {
  /** a copy of examples/ with each `<id>.json` of `changes` replaced by its text (removed when undefined) */
  function examplesWith(changes) {
    const dir = join(scratchDir(), 'examples')
    cpSync(resolve(root, 'examples'), dir, { recursive: true })
    for (const [id, text] of Object.entries(changes)) {
      if (text === undefined) rmSync(join(dir, `${id}.json`))
      else writeFileSync(join(dir, `${id}.json`), text)
    }
    return dir
  }
  /** an output file that already holds the committed bytes */
  function committedCopy() {
    const out = join(scratchDir(), 'known.generated.ts')
    writeFileSync(out, COMMITTED)
    return out
  }
  const desalination = () => JSON.parse(readFileSync(resolve(root, 'examples/desalination.json'), 'utf8'))

  it('a copy of the real examples gives the committed file (control)', () => {
    const out = join(scratchDir(), 'known.generated.ts')
    const r = run({ examples: examplesWith({}), out })
    expect(r.status, r.stderr).toBe(0)
    expect(readFileSync(out, 'utf8')).toBe(COMMITTED)
  })
  it('write mode: exit 1, the file and the reason named, and the existing output keeps its bytes', () => {
    const dir = examplesWith({ desalination: '{' })
    const out = committedCopy()
    const before = readFileSync(out)
    const r = run({ examples: dir, out })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`${resolve(dir, 'desalination.json')} does not read (it is not valid JSON: `)
    expect(r.stderr).toContain('nothing was written')
    expect(r.stdout).toBe('')
    expect(readFileSync(out).equals(before)).toBe(true)
  })
  // Lumi's review of #811: a node object without a non-empty string id was
  // written under `7`, `""` or `undefined`, with exit 0
  it.each([
    ['no id', (n) => delete n.id, 'has no non-empty string `id`'],
    ['a number', (n) => (n.id = 7), 'has no non-empty string `id`'],
    ['an empty string', (n) => (n.id = ''), 'has no non-empty string `id`'],
  ])('a node whose id is %s stops it, and the existing output keeps its bytes', (_, change, reason) => {
    const doc = desalination()
    change(doc.nodes[0])
    const dir = examplesWith({ desalination: JSON.stringify(doc) })
    const out = committedCopy()
    const before = readFileSync(out)
    const r = run({ examples: dir, out })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`${resolve(dir, 'desalination.json')} does not read (\`nodes[0]\` ${reason})`)
    expect(r.stdout).toBe('')
    expect(readFileSync(out).equals(before)).toBe(true)
  })
  it('write mode with no output file yet creates none', () => {
    const out = join(scratchDir(), 'known.generated.ts')
    const r = run({ examples: examplesWith({ desalination: undefined }), out })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('desalination.json does not read (there is no such file)')
    expect(existsSync(out)).toBe(false)
  })
  it('`--check` names the file and the reason instead of STALE', () => {
    const doc = desalination()
    doc.nodes = {}
    const dir = examplesWith({ desalination: JSON.stringify(doc) })
    const r = run({ examples: dir, out: committedCopy(), check: true })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`${resolve(dir, 'desalination.json')} does not read (\`nodes\` is not a list)`)
    expect(r.stderr).toContain('was not compared')
    expect(r.stderr).not.toContain('STALE')
  })
  it('names every example that does not read', () => {
    const r = run({ examples: examplesWith({ desalination: '[]', deadlock: '{"edges": []}' }), out: committedCopy() })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('desalination.json does not read (it is not a JSON object)')
    expect(r.stderr).toContain('deadlock.json does not read (it has no `nodes` list)')
  })
  it('an absent `frames`, `timetables` or `phases` still reads: the file is written without them', () => {
    const doc = desalination()
    expect(doc.frames.length).toBeGreaterThan(0)
    expect(doc.timetables.length).toBeGreaterThan(0)
    delete doc.frames
    delete doc.timetables
    const out = join(scratchDir(), 'known.generated.ts')
    const r = run({ examples: examplesWith({ desalination: JSON.stringify(doc) }), out })
    expect(r.status, r.stderr).toBe(0)
    const written = readFileSync(out, 'utf8')
    expect(COMMITTED).toContain('"f_intake": [')
    expect(written).not.toContain('"f_intake": [')
    expect(COMMITTED).toContain('"demand:source": [')
    expect(written).not.toContain('"demand:source": [')
  })
})
