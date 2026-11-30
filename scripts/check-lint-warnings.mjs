// issue #625 item 5 — the lint warnings are the three allowed measurement effects, each once, and the
// `lint` script's cap is their number (the list and the rules: ./lint-warnings.mjs).
//
//   node scripts/check-lint-warnings.mjs          (the repository)
//   node scripts/check-lint-warnings.mjs <dir>    (another folder, linted with the repository's config and
//                                                  its own package.json — how the check itself is tested)
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWED, capProblems, warningProblems } from './lint-warnings.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIR = process.argv[2] ?? ROOT
const OXLINT = join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint')

// the JSON format is asked for: oxlint picks its default format by environment (GitHub annotations on CI).
// No --max-warnings here: the count is the lint script's check, this one names them.
let out
try {
  out = execFileSync(process.execPath, [OXLINT, '-c', join(ROOT, '.oxlintrc.json'), '--format', 'json', '.'], { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
} catch (e) {
  out = `${e.stdout ?? ''}` // errors exit 1; the warnings are still in the report
}
let diagnostics
try {
  diagnostics = JSON.parse(out).diagnostics
} catch {
  console.error(`check-lint-warnings: oxlint's report could not be read:\n${out.slice(0, 2000)}`)
  process.exit(1)
}
if (!Array.isArray(diagnostics)) {
  console.error('check-lint-warnings: oxlint\'s report has no diagnostics list')
  process.exit(1)
}
const read = (file) => {
  try {
    return readFileSync(join(DIR, file), 'utf8')
  } catch {
    return undefined
  }
}
const problems = [...capProblems(JSON.parse(readFileSync(join(DIR, 'package.json'), 'utf8'))), ...warningProblems(diagnostics, read)]
if (problems.length) {
  console.error(`check-lint-warnings: ${problems.length} problem(s)\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exitCode = 1
} else {
  console.log(`check-lint-warnings: ok — the ${ALLOWED.length} allowed warnings and no other, the cap ${ALLOWED.length}`)
}
