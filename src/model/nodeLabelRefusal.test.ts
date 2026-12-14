import { describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { unwrapIsolates } from '../i18n/bidiIsolate'
import { importErrorMessage } from '../ui/importError'
import { classifyStoredText, deserialize, GraphFileError } from './serialize'

// #950 (reviewer's decision, 2026-12-15) — a node's `label` that is there and is not a string (`null` included)
// refuses the document when it is read, naming the node by its id. Such a file used to open: an object label took
// the page off with a render error, and a number, an array, a boolean or `null` was kept and saved as it was. A
// missing label reads as before (the kind's default name, or '' for a Parameter and a Register), and so does ''.

const KINDS: Record<string, Record<string, unknown>> = {
  pool: { initial: 0, capacity: null },
  source: { activation: 'automatic', mode: 'pushAny' },
  drain: { activation: 'passive', mode: 'pullAny' },
  converter: { activation: 'passive', mode: 'pullAny' },
  gate: { activation: 'passive', mode: 'pullAny' },
  end: {},
  parameter: { value: 1 },
  register: { expression: '1' },
}

/** a document with an ordinary Pool first and one node `n1` of `kind` whose data is `extra` beside its kind */
const doc = (kind: string, extra: Record<string, unknown>) =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'ok', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Fine', initial: 0 } },
      { id: 'n1', type: kind, position: { x: 200, y: 0 }, data: { kind, ...KINDS[kind], ...extra } },
    ],
    edges: [],
  })

const refusal = (text: string): GraphFileError => {
  try {
    deserialize(text)
  } catch (e) {
    if (e instanceof GraphFileError) return e
    throw e
  }
  throw new Error('read, not refused')
}
const label = (text: string) => (deserialize(text).nodes.find((n) => n.id === 'n1')!.data as { label: unknown }).label

const BAD: [string, unknown][] = [
  ['an object', {}],
  ['a number', 42],
  ['0', 0],
  ['an array', ['a']],
  ['true', true],
  ['false', false],
  ['null', null],
]

describe('#950 deserialize — a node label that is not text refuses the document', () => {
  for (const kind of Object.keys(KINDS)) {
    it.each(BAD)(`${kind}: %s ⇒ bad-label, naming the node`, (_, value) => {
      const e = refusal(doc(kind, { label: value }))
      expect(e.code).toBe('bad-label')
      expect(e.labelNode).toBe('n1')
    })
  }

  it('the first such node is named when there are several', () => {
    const d = JSON.parse(doc('pool', { label: 1 })) as { nodes: { id: string; data: Record<string, unknown> }[] }
    d.nodes[0]!.data.label = {}
    expect(refusal(JSON.stringify(d)).labelNode).toBe('ok')
  })

  it('a node with no id, position or data is still `bad-node` (that check comes first)', () => {
    const d = JSON.parse(doc('pool', { label: 1 })) as { nodes: Record<string, unknown>[] }
    delete d.nodes[0]!.position
    expect(refusal(JSON.stringify(d)).code).toBe('bad-node')
  })
})

describe('#950 deserialize — the labels a node may carry still read', () => {
  it.each(['Tank', '', '  spaced  ', '42', '탱크'])('text %j is kept as written', (text) => {
    for (const kind of Object.keys(KINDS)) expect(label(doc(kind, { label: text })), kind).toBe(text)
  })
  it('a missing label reads as before: the kind default for a flow kind, "" for a Parameter and a Register', () => {
    expect(label(doc('pool', {}))).toBe('Pool')
    expect(label(doc('source', {}))).toBe('Source')
    expect(label(doc('parameter', {}))).toBe('')
    expect(label(doc('register', {}))).toBe('')
  })
  it('a connection label is not this check (it is made into text as before)', () => {
    const d = JSON.parse(doc('pool', { label: 'Tank' })) as { edges: unknown[] }
    d.edges = [{ id: 'e', source: 'ok', target: 'n1', type: 'loop', sourceHandle: 'out', targetHandle: 'in', label: 5, data: { kind: 'resource', flow: '1' } }]
    expect(() => deserialize(JSON.stringify(d))).not.toThrow()
  })
  it('a `data` that is not a plain object is not read here (it opens as before; the Inspector says it cannot be read)', () => {
    const d = JSON.parse(doc('pool', { label: 'Tank' })) as { nodes: Record<string, unknown>[] }
    d.nodes[1] = { id: 'n1', type: 'pool', position: { x: 0, y: 0 }, data: ['not', 'an', 'object'] }
    expect(() => deserialize(JSON.stringify(d))).not.toThrow()
  })
})

describe('#950 the stored record', () => {
  it('a record that already holds such a label is unreadable for that reason (it goes to recovery and is held)', () => {
    for (const [, value] of BAD) expect(classifyStoredText(doc('pool', { label: value }))).toMatchObject({ kind: 'unreadable', reason: 'bad-label', newer: false })
  })
  it('a record whose label is text or missing reads', () => {
    expect(classifyStoredText(doc('pool', { label: 'Tank' })).kind).toBe('ok')
    expect(classifyStoredText(doc('pool', { label: '' })).kind).toBe('ok')
    expect(classifyStoredText(doc('pool', {})).kind).toBe('ok')
  })
})

describe('#950 the message names the node', () => {
  it('by its id', () => {
    expect(unwrapIsolates(importErrorMessage(refusal(doc('pool', { label: {} })), t))).toBe('The node n1 has a label that Loop Studio cannot read, so this diagram was not opened.')
  })
})

describe('files written before this check still read (#950)', () => {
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
    const text = FILES[file]!
    for (const n of deserialize(text).nodes) expect(typeof (n.data as { label?: unknown }).label, n.id).toBe('string')
    expect(classifyStoredText(text).kind).not.toBe('unreadable')
  })
})
