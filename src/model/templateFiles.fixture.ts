// #636 — the bundled Templates and their example files, read from the SOURCE of
// src/model/templates.ts, never by loading it: that module reads every file by
// `deserialize` as it loads, and a file that does not read stops it from
// loading. templates.schema.test.ts checks the files through this list before
// that module is loaded; templates.read.test.ts checks that it is the TEMPLATES list.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const REPO_ROOT = resolve(import.meta.dirname, '../..')
const source = readFileSync(resolve(REPO_ROOT, 'src/model/templates.ts'), 'utf8')

/** the example files templates.ts imports: variable name → path from the repo root */
const imported = new Map(
  [...source.matchAll(/^import (\w+) from '\.\.\/\.\.\/(examples\/[\w-]+\.json)'$/gm)].map((m) => [m[1], m[2]] as const),
)

/** each entry's `templateFile('<id>', <variable>)` call, in source order, with
 *  the file that variable is imported from (undefined when it is not one) */
export const TEMPLATE_FILES: readonly { id: string; path: string | undefined }[] = [
  ...source.matchAll(/templateFile\('([\w-]+)', (\w+)\)/g),
].map((m) => ({ id: m[1], path: imported.get(m[2]) }))
