import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { modelVersionForSchema } from './modelVersion'
import { REPO_ROOT, TEMPLATE_FILES } from './templateFiles.fixture'

// #636 — every bundled Template's file is read by `deserialize` when
// src/model/templates.ts loads, and a file that does not read stops that module
// from loading. This test does NOT import that module: it reads each file
// itself, so a schema this version does not know fails here by the Template's
// id, before any test that loads the module.

describe('the Template files, read before src/model/templates.ts is loaded', () => {
  it('lists ten Templates, each from its own example file', () => {
    expect(TEMPLATE_FILES.map((t) => [t.id, t.path])).toEqual(TEMPLATE_FILES.map((t) => [t.id, `examples/${t.id}.json`]))
    expect(TEMPLATE_FILES).toHaveLength(10)
    expect(new Set(TEMPLATE_FILES.map((t) => t.id)).size).toBe(10)
  })

  it('has a schema this version knows in every file', () => {
    const versions = TEMPLATE_FILES.map(({ id, path }) => {
      const schema = (JSON.parse(readFileSync(resolve(REPO_ROOT, path ?? ''), 'utf8')) as { schema?: unknown }).schema
      return [id, modelVersionForSchema(schema) ?? `unknown schema ${JSON.stringify(schema)}`]
    })
    expect(versions).toEqual([
      ['equilibrium', 1],
      ['deadlock', 1],
      ['desalination', 7],
      ['coffee-roasting-batch', 6],
      ['coffee-roastery', 2],
      ['mmo-progression', 1],
      ['gacha-general', 2],
      ['gacha-standard', 2],
      ['gacha-pickup', 2],
      ['gacha-banner-zones', 2],
    ])
  })
})
