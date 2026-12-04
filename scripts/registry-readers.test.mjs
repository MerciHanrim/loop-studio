import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { parseEntriesText } from './registry-source.mjs'

// #635 — check-arrow-direction, check-locale-lists and check-i18n read the
// registry through the shared fail-closed reader (`registry-source.mjs`). The
// first two walked the whole file for any `{ code, direction }` object literal,
// and check-i18n read `BASE_LOCALE` with a regex. Those reads took a duplicate
// code, a second `direction` in one entry and an empty `SHIPPED_LOCALES` (the
// two pseudo entries kept the walk non-empty) as a registry. Each script runs
// here as a process on a fixture registry (LOOP_REGISTRY_FILE); the rest is the
// real tree.

const root = resolve(import.meta.dirname, '..')
const REGISTRY = readFileSync(resolve(root, 'src/i18n/registry.ts'), 'utf8')
const TIMEOUT = 120_000

const dirs = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** run `script` with `registry` standing in for registry.ts; stdout + stderr */
function run(script, registry) {
  const env = { ...process.env }
  delete env.LOOP_REGISTRY_FILE
  delete env.LOOP_CHECK_ROOT
  if (registry !== undefined) {
    const d = mkdtempSync(join(tmpdir(), 'loop-registry-readers-'))
    dirs.push(d)
    writeFileSync(join(d, 'registry.ts'), registry)
    env.LOOP_REGISTRY_FILE = join(d, 'registry.ts')
  }
  const r = spawnSync(process.execPath, [resolve(root, 'scripts', script)], { cwd: root, encoding: 'utf8', env })
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` }
}

/** `text` with `from` replaced exactly once (fails the test if it is not there once) */
function once(text, from, to) {
  expect(text.split(from).length - 1, `fixture: ${JSON.stringify(from)} occurs once`).toBe(1)
  return text.replace(from, to)
}

const START = 'const SHIPPED_LOCALES: readonly LocaleEntry[] = ['
const fixtures = {
  /** two entries with the code `ko` (the `ja` entry renamed) */
  duplicateCode: () => once(REGISTRY, "code: 'ja',", "code: 'ko',"),
  /** the `ar` entry with a second `direction`, `'ltr'`, before its own `'rtl'` */
  duplicateDirection: () => once(REGISTRY, "code: 'ar',", "code: 'ar',\n    direction: 'ltr',"),
  /** `SHIPPED_LOCALES = []`; the two pseudo-locales are still there */
  emptyShipped: () => {
    const at = REGISTRY.indexOf(START)
    expect(at, 'fixture: SHIPPED_LOCALES found').toBeGreaterThan(0)
    const end = REGISTRY.indexOf('\n]\n', at)
    expect(end, 'fixture: its closing bracket found').toBeGreaterThan(at)
    return REGISTRY.slice(0, at) + 'const SHIPPED_LOCALES: readonly LocaleEntry[] = []\n' + REGISTRY.slice(end + '\n]\n'.length)
  },
  /** a `{ code, direction }` literal that is not a registry entry */
  strayLiteral: () => REGISTRY + "\nexport const NOT_A_LOCALE = [{ code: 'xx', direction: 'rtl' }]\n",
}

describe('#635 — the shared reader: locale entries', () => {
  it('reads the 18 shipped and 2 pseudo entries with their directions', () => {
    const entries = parseEntriesText(REGISTRY)
    expect(entries).toHaveLength(20)
    expect(entries.filter((e) => e.pseudo).map((e) => e.code)).toEqual(['en-XA', 'ar-XB'])
    expect(entries.filter((e) => e.direction === 'rtl').map((e) => e.code)).toEqual(['ar', 'ar-XB'])
  })
  it('refuses a duplicate code, a second direction and an empty SHIPPED_LOCALES', () => {
    expect(() => parseEntriesText(fixtures.duplicateCode())).toThrow('duplicate locale code(s) in `SHIPPED_LOCALES`: ko')
    expect(() => parseEntriesText(fixtures.duplicateDirection())).toThrow('`SHIPPED_LOCALES[17]` has 2 `direction` properties')
    expect(() => parseEntriesText(fixtures.emptyShipped())).toThrow('`SHIPPED_LOCALES` is an empty array')
  })
  it('refuses a direction that is not ltr or rtl', () => {
    // the `ar` entry's own line (4-space indent; the pseudo `ar-XB` one has 6)
    const up = once(REGISTRY, "\n    direction: 'rtl',\n", "\n    direction: 'up',\n")
    expect(() => parseEntriesText(up)).toThrow(`\`SHIPPED_LOCALES[17].direction\` is "up", not 'ltr' or 'rtl'`)
  })
  it('is not misled by a { code, direction } literal outside the two lists', () => {
    expect(parseEntriesText(fixtures.strayLiteral())).toEqual(parseEntriesText(REGISTRY))
  })
})

describe('#635 — the three checks refuse what their own reads let through', () => {
  for (const script of ['check-arrow-direction.mjs', 'check-locale-lists.mjs']) {
    it(`${script}: passes on the real registry and on a stray literal; fails on a duplicate code, a second direction, an empty list`, { timeout: TIMEOUT }, () => {
      expect(run(script).status).toBe(0)
      expect(run(script, fixtures.strayLiteral()).status).toBe(0)
      const dup = run(script, fixtures.duplicateCode())
      expect(dup.status).not.toBe(0)
      expect(dup.out).toContain('duplicate locale code(s) in `SHIPPED_LOCALES`: ko')
      const dir = run(script, fixtures.duplicateDirection())
      expect(dir.status).not.toBe(0)
      expect(dir.out).toContain('`SHIPPED_LOCALES[17]` has 2 `direction` properties')
      const empty = run(script, fixtures.emptyShipped())
      expect(empty.status).not.toBe(0)
      expect(empty.out).toContain('`SHIPPED_LOCALES` is an empty array')
    })
  }
  it('check-i18n.mjs: passes on the real registry; fails on a duplicate code and an empty list', { timeout: TIMEOUT }, () => {
    expect(run('check-i18n.mjs').status).toBe(0)
    const dup = run('check-i18n.mjs', fixtures.duplicateCode())
    expect(dup.status).not.toBe(0)
    expect(dup.out).toContain('duplicate locale code(s) in `SHIPPED_LOCALES`: ko')
    const empty = run('check-i18n.mjs', fixtures.emptyShipped())
    expect(empty.status).not.toBe(0)
    expect(empty.out).toContain('`SHIPPED_LOCALES` is an empty array')
  })
})
