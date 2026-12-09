// issue #836 — `check-pwa-closure.mjs` must fail, with the rule it names, on each break of a real build:
//
//   npm run build:pwa && node scripts/check-pwa-closure-mutations.mjs            # dist-pwa/
//   CF_PAGES_BRANCH=main npm run build && node scripts/check-pwa-closure-mutations.mjs dist
//
// The build passes the check as it is; then each mutation is applied to a COPY of it (the build folder is never
// written) and the check must exit 1 with exactly the failure tags listed. Until #836 the check passed all of
// these: it read references inside JS only in a form no build writes. `scripts/check-pwa-closure.test.mjs` runs
// the same mutations on a small fixture build.

import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const CHECK = fileURLToPath(new URL('./check-pwa-closure.mjs', import.meta.url))

const one = (dir, re) => {
  const hits = readdirSync(join(dir, 'assets')).filter((f) => re.test(f))
  if (hits.length !== 1) throw new Error(`expected exactly one assets/ file matching ${re}, found ${hits.length}`)
  return hits[0]
}
/** drop one file's entry from the Workbox precache list in sw.js */
const unprecache = (re) => (dir) => {
  const f = one(dir, re)
  const sw = readFileSync(join(dir, 'sw.js'), 'utf8')
  const entry = new RegExp(`\\{\\s*url:\\s*"(?:\\./)?assets/${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^}]*\\},?`)
  if (!entry.test(sw)) throw new Error(`no precache entry for assets/${f}`)
  writeFileSync(join(dir, 'sw.js'), sw.replace(entry, ''))
}
/** delete one file from assets/ (its references stay) */
const remove = (re) => (dir) => rmSync(join(dir, 'assets', one(dir, re)))
/** write every reference to one file in a form the walk does not read (the file and its precache entry stay) */
const unreadable = (re) => (dir) => {
  const f = one(dir, re)
  let n = 0
  for (const js of readdirSync(join(dir, 'assets')).filter((x) => x.endsWith('.js'))) {
    const p = join(dir, 'assets', js)
    const text = readFileSync(p, 'utf8')
    const next = text.split(`./${f}`).join(`./${f}?unread`)
    if (next !== text) {
      writeFileSync(p, next)
      n++
    }
  }
  if (!n) throw new Error(`nothing references ./${f}`)
}

export const MUTATIONS = [
  { name: 'the main app chunk not precached', apply: unprecache(/^startApp-[\w-]+\.js$/), expect: ['not-precached', 'policy'] },
  { name: 'the main app stylesheet not precached', apply: unprecache(/^startApp-[\w-]+\.css$/), expect: ['not-precached', 'policy'] },
  { name: 'a lazy chunk not precached', apply: unprecache(/^serialize-[\w-]+\.js$/), expect: ['not-precached', 'policy'] },
  { name: 'the Monte Carlo worker not precached', apply: unprecache(/^mc\.worker-[\w-]+\.js$/), expect: ['not-precached', 'policy'] },
  { name: 'a locale catalog chunk missing', apply: remove(/^locale-ko-[\w-]+\.js$/), expect: ['missing'] },
  { name: 'a template-label chunk missing', apply: remove(/^tmpl-labels-ko-[\w-]+\.js$/), expect: ['missing'] },
  { name: 'the main app chunk referenced in a form the walk does not read', apply: unreadable(/^startApp-[\w-]+\.js$/), expect: ['unreached'] },
]

/** run the check on `dir`: its exit code and the sorted, distinct failure tags */
export function runCheck(dir) {
  const r = spawnSync(process.execPath, [CHECK, dir], { encoding: 'utf8' })
  const tags = [...new Set([...`${r.stdout}${r.stderr}`.matchAll(/FAIL {2}\[([a-z-]+)\]/g)].map((m) => m[1]))].sort()
  return { code: r.status, tags }
}

/** the build as it is, then every mutation on its own copy; one result per run */
export function runMutations(buildDir) {
  const results = []
  const base = runCheck(buildDir)
  results.push({ name: 'the build as it is', expect: [], ...base, ok: base.code === 0 && base.tags.length === 0 })
  for (const m of MUTATIONS) {
    const copy = mkdtempSync(join(tmpdir(), 'loop-pwa-closure-'))
    try {
      cpSync(buildDir, copy, { recursive: true })
      m.apply(copy)
      const r = runCheck(copy)
      const expect = [...m.expect].sort()
      results.push({ name: m.name, expect, ...r, ok: r.code === 1 && JSON.stringify(r.tags) === JSON.stringify(expect) })
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }
  return results
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.cwd(), process.argv[2] ?? 'dist-pwa')
  let bad = 0
  for (const r of runMutations(dir)) {
    if (!r.ok) bad++
    console.log(`  ${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}: exit ${r.code}, tags [${r.tags.join(', ')}]${r.ok ? '' : `, expected exit ${r.expect.length ? 1 : 0} with [${r.expect.join(', ')}]`}`)
  }
  if (bad) {
    console.error(`\nprecache closure mutations FAILED (${bad})`)
    process.exit(1)
  }
  console.log(`\nprecache closure mutations passed — the build passes, each of ${MUTATIONS.length} breaks fails on its rule`)
}
