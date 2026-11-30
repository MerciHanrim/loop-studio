// issue #625 item 3 — one @xyflow/system, the one @xyflow/react requires and package.json pins; both pins
// exact, no override (the rules: ./xyflow-lock.mjs).
//
//   node scripts/check-xyflow-lock.mjs          (package.json and package-lock.json at the repository root)
//   node scripts/check-xyflow-lock.mjs <dir>    (another folder's — how the check itself is tested)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { xyflowLockProblems } from './xyflow-lock.mjs'

const DIR = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url))
const read = (name) => JSON.parse(readFileSync(join(DIR, name), 'utf8'))
const pkg = read('package.json')
const lock = read('package-lock.json')
const problems = xyflowLockProblems(pkg, lock)
if (problems.length) {
  console.error(`check-xyflow-lock: ${problems.length} problem(s)\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exitCode = 1
} else {
  const r = lock.packages['node_modules/@xyflow/react']
  console.log(`check-xyflow-lock: ok — @xyflow/react ${r.version} and one @xyflow/system ${lock.packages['node_modules/@xyflow/system'].version}, both pinned exactly`)
}
