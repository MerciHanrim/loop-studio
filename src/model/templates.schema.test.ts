import { describe, expect, it } from 'vitest'
// `?raw` and a raw glob rather than `node:fs`: nothing under `src/` reads the
// filesystem (see readmeLocales.test.ts), and the text is what is checked here
import source from './templates.ts?raw'
import { modelVersionForSchema } from './modelVersion'

// #636 — every bundled Template's file is read by `deserialize` when
// src/model/templates.ts loads, and a file that does not read stops that module
// from loading. This test does NOT import that module: it lists the Templates
// from its source and reads each file itself, so a schema this version does not
// know fails here by the Template's id, independently of the module-load failure.
// templates.read.test.ts checks the loaded TEMPLATES against the same list.

/** every example file's text, by its path from the repo root */
const texts = Object.fromEntries(
  Object.entries(import.meta.glob<string>('../../examples/*.json', { eager: true, query: '?raw', import: 'default' })).map(
    ([path, text]) => [path.replace('../../', ''), text],
  ),
)

/** the example files templates.ts imports: variable name → path from the repo root */
const imported = new Map(
  [...source.matchAll(/^import (\w+) from '\.\.\/\.\.\/(examples\/[\w-]+\.json)'$/gm)].map((m) => [m[1], m[2]] as const),
)
/** each entry's `templateFile('<id>', <variable>)` call, in source order */
const files = [...source.matchAll(/templateFile\('([\w-]+)', (\w+)\)/g)].map((m) => ({ id: m[1], path: imported.get(m[2]) }))

describe('the Template files, checked without loading src/model/templates.ts', () => {
  it('lists ten Templates, each from its own example file', () => {
    expect(files.map((t) => [t.id, t.path])).toEqual(files.map((t) => [t.id, `examples/${t.id}.json`]))
    expect(files).toHaveLength(10)
  })

  it('has a schema this version knows in every file', () => {
    const versions = files.map(({ id, path }) => {
      const schema = (JSON.parse(texts[path ?? ''] ?? '{}') as { schema?: unknown }).schema
      return [id, modelVersionForSchema(schema) ?? `unknown schema ${JSON.stringify(schema)}`]
    })
    // the same list as templates.read.test.ts; 2026-12-16: the 3-zone comparison
    // moved ahead of Early MMO (the games' menu order)
    expect(versions).toEqual([
      ['equilibrium', 1],
      ['deadlock', 1],
      ['desalination', 7],
      ['coffee-roasting-batch', 6],
      ['coffee-roastery', 2],
      ['gacha-banner-zones', 2],
      ['mmo-progression', 1],
      ['gacha-general', 2],
      ['gacha-standard', 2],
      ['gacha-pickup', 2],
    ])
  })
})
