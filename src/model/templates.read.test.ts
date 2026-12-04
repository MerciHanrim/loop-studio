import { afterEach, describe, expect, it, vi } from 'vitest'
import deadlockDoc from '../../examples/deadlock.json'
import { TEMPLATE_FILES } from './templateFiles.fixture'
import { TEMPLATES } from './templates'

// #636 — every Template is read from its example file by `deserialize`, as an
// Import reads a file, and a file that does not read stops the module from
// loading, with the Template's id.

describe('the Templates, read by deserialize', () => {
  afterEach(() => {
    vi.doUnmock('../../examples/deadlock.json')
    vi.resetModules()
  })

  it('are the Templates templates.schema.test.ts checks before this module is loaded', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(TEMPLATE_FILES.map((t) => t.id))
  })

  it('each carries the model version of its file, the three model 1 files included', () => {
    expect(TEMPLATES.map((t) => [t.id, t.modelVersion])).toEqual([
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

  it('a file with a schema this version does not know stops the module from loading, with its id', async () => {
    vi.resetModules()
    vi.doMock('../../examples/deadlock.json', () => ({ default: { ...deadlockDoc, schema: 'loop-studio/graph/99' } }))
    await expect(import('./templates')).rejects.toThrow(
      'The Template "deadlock" does not read (not-loop-studio: This does not look like a Loop Studio graph file.)',
    )
  })

  it('a file whose nodes or edges are missing stops the module from loading, with its id', async () => {
    vi.resetModules()
    vi.doMock('../../examples/deadlock.json', () => ({ default: { ...deadlockDoc, edges: undefined } }))
    await expect(import('./templates')).rejects.toThrow(
      'The Template "deadlock" does not read (missing-nodes-edges: Graph file is missing its nodes or edges.)',
    )
  })
})
