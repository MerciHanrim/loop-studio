import { describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { importErrorMessage } from '../ui/importError'
import { classifyStoredText, deserialize, GraphFileError } from './serialize'

// #876 (reviewer's decision, 2026-12-13) — every entry of a file's `edges` must be a plain object whose `id`,
// `source` and `target` are non-empty strings, or the document is refused whole with `bad-edge`. Checked on the
// raw entries, before `badEdgeValue` and normalizing read them. Before: `null` reached `badEdgeValue` and threw
// a TypeError whose own English text was the message; a number, a string, `[]` or `{}` was taken as a
// connection with no id and no ends, and a connection missing its id or an end opened as it was, replaced the
// document and stayed in the stored record. Nothing is made up for a missing field and no entry is dropped.

const NODES = [
  { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
  { id: 'tank', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 0 } },
]
const FEED = { id: 'feed', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } }
const doc = (edges: unknown[], nodes: unknown[] = NODES) => JSON.stringify({ schema: 'loop-studio/graph', version: 1, layoutVersion: 1, nodes, edges })

const refusal = (text: string): GraphFileError => {
  try {
    deserialize(text)
  } catch (e) {
    if (e instanceof GraphFileError) return e
    throw e
  }
  throw new Error('read, not refused')
}

const { id: _id, ...noId } = FEED
const { source: _source, ...noSource } = FEED
const { target: _target, ...noTarget } = FEED

describe('#876 deserialize — an entry that is not a connection refuses the document', () => {
  it.each([
    ['null', null],
    ['a number', 1],
    ['a string', 'feed'],
    ['true', true],
    ['an array', []],
    ['an array holding a connection', [FEED]],
    ['an empty object', {}],
    ['no id (ends only)', noId],
    ['no source', noSource],
    ['no target', noTarget],
    ['an id only', { id: 'feed' }],
    ['a number id', { ...FEED, id: 5 }],
    ['an empty id', { ...FEED, id: '' }],
    ['a null id', { ...FEED, id: null }],
    ['a number source', { ...FEED, source: 7 }],
    ['an empty source', { ...FEED, source: '' }],
    ['an object target', { ...FEED, target: { id: 'tank' } }],
    ['an empty target', { ...FEED, target: '' }],
  ])('%s ⇒ bad-edge', (_, entry) => {
    const e = refusal(doc([FEED, entry]))
    expect(e.code).toBe('bad-edge')
    expect(e.message).toBe('A connection in this file has no id or is missing one of its ends.')
  })

  it('the entry is checked before anything else reads it: null never reaches the value checks', () => {
    // a later connection whose flow is a number would be `bad-edge-value`; the entry check comes first
    const badFlow = { ...FEED, id: 'f2', data: { kind: 'resource', flow: 2 } }
    expect(refusal(doc([badFlow, null])).code).toBe('bad-edge')
    expect(refusal(doc([null, badFlow])).code).toBe('bad-edge')
  })

  it('a node entry the canvas cannot draw is still named first (the nodes are checked before the connections)', () => {
    expect(refusal(doc([null], [{ id: 'src' }])).code).toBe('bad-node')
  })
})

describe('#876 deserialize — connections that carry their id and both ends still read', () => {
  it('a full connection reads as written', () => {
    expect(deserialize(doc([FEED])).edges).toEqual([FEED])
  })
  it('an id and both ends with the optional fields left out read, filled in as before', () => {
    const [e] = deserialize(doc([{ id: 'feed', source: 'src', target: 'tank' }])).edges
    expect(e).toMatchObject({ id: 'feed', source: 'src', target: 'tank', type: 'loop', data: { kind: 'resource', flow: '1' } })
  })
  it('an empty edges list reads', () => {
    expect(deserialize(doc([])).edges).toEqual([])
  })
  it('an end that names no node in the file is not this check (a separate observation, not decided here)', () => {
    expect(() => deserialize(doc([{ ...FEED, source: 'ghost' }]))).not.toThrow()
  })
})

describe('#876 the stored record', () => {
  it('a record that already holds such an entry is unreadable for that reason (it goes to recovery and is held)', () => {
    expect(classifyStoredText(doc([1]))).toMatchObject({ kind: 'unreadable', reason: 'bad-edge', newer: false })
    expect(classifyStoredText(doc([null]))).toMatchObject({ kind: 'unreadable', reason: 'bad-edge', newer: false })
  })
  it('a record whose connections carry an id and both ends reads', () => {
    expect(classifyStoredText(doc([FEED])).kind).toBe('ok')
  })
})

describe('#876 the message', () => {
  const CATALOGS = import.meta.glob('../i18n/locales/*/index.ts', { import: 'default', eager: true }) as Record<string, Record<string, string>>
  const en = CATALOGS['../i18n/locales/en/index.ts']!['import.error.badEdge']
  it('the refusal is said with the file sentence, not a script error', () => {
    expect(importErrorMessage(refusal(doc([null])), t)).toBe('A connection in this file has no id or is missing one of its ends.')
  })
  it('every language carries its own sentence', () => {
    const locales = Object.keys(CATALOGS)
    expect(locales.length).toBe(18)
    for (const file of locales) {
      const text = CATALOGS[file]!['import.error.badEdge']
      expect(typeof text, file).toBe('string')
      expect(text!.length, file).toBeGreaterThan(0)
      if (!file.includes('/en/')) expect(text, file).not.toBe(en)
    }
  })
})

describe('#876 files written before this check still read', () => {
  const FILES = {
    ...(import.meta.glob('../../test/fixtures/templates-before-step4/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
    ...(import.meta.glob('../../test/fixtures/revision-before-624/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
    ...(import.meta.glob('../../test/fixtures/revision-renderer-state-v0.34.1/revision.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
    ...(import.meta.glob('../../test/fixtures/workspace-v2-engine-revision-1.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
  }
  const files = Object.keys(FILES).sort()
  it('the list holds the old templates, a proposal, a revision and a Workspace', () => {
    expect(files.length).toBeGreaterThan(7)
  })
  it.each(files)('%s', (file) => {
    expect(classifyStoredText(FILES[file]!).kind).not.toBe('unreadable')
  })
})
