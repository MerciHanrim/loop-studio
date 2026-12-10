import { describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { unwrapIsolates } from '../i18n/bidiIsolate'
import { importErrorMessage } from '../ui/importError'
import { classifyStoredText, deserialize, GraphFileError } from './serialize'

// #849 (reviewer's decision, 2026-12-11) — a resource connection's `flow` that is there, is not `null`, and is
// not text refuses the document when it is read. A number (`2`, `1e999`) used to be taken as it was: the canvas
// failed to draw the connection, the whole app left the page, and the stored record kept the number, so every
// start after that was empty. A missing, `null` or `''` flow reads as `"1"`, as it has since 2026-08.

/** a document with one resource connection; `raw` puts a literal JSON cannot hold (`1e999`) in place of a marker */
const doc = (data: Record<string, unknown>, opts: { raw?: string; project?: boolean } = {}) => {
  const text = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
      { id: 'tank', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 0 } },
    ],
    edges: [{ id: 'feed', source: 'src', target: 'tank', type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', ...data } }],
    ...(opts.project ? { project: { anything: true } } : {}),
  })
  return opts.raw ? text.replace('"__RAW__"', opts.raw) : text
}

const refusal = (text: string): GraphFileError => {
  try {
    deserialize(text)
  } catch (e) {
    if (e instanceof GraphFileError) return e
    throw e
  }
  throw new Error('read, not refused')
}
const flow = (text: string) => (deserialize(text).edges.find((e) => e.id === 'feed')!.data as { flow: unknown }).flow

describe('#849 deserialize — a flow that is not text refuses the document', () => {
  it.each([
    ['a number', doc({ flow: 2 })],
    ['0', doc({ flow: 0 })],
    ['1e999', doc({ flow: '__RAW__' }, { raw: '1e999' })],
    ['true', doc({ flow: true })],
    ['false', doc({ flow: false })],
    ['an object', doc({ flow: {} })],
    ['an array', doc({ flow: ['2'] })],
  ])('%s ⇒ bad-edge-value, naming the connection and the field', (_, text) => {
    const e = refusal(text)
    expect(e.code).toBe('bad-edge-value')
    expect(e.edgeValue).toEqual({ id: 'feed', field: 'flow' })
  })

  it('the same value refuses a file with a `project` key the same way (the graph is read first)', () => {
    expect(refusal(doc({ flow: 2 }, { project: true })).code).toBe('bad-edge-value')
  })
})

describe('#849 deserialize — the flows a connection may carry still read', () => {
  it('missing, null and an empty string read as "1", as before', () => {
    expect(flow(doc({}))).toBe('1')
    expect(flow(doc({ flow: null }))).toBe('1')
    expect(flow(doc({ flow: '' }))).toBe('1')
  })
  it.each(['2', '0.25', '50%', 'all', '@rate', 'not an amount'])('text %j is kept as written (the run reads it)', (text) => {
    expect(flow(doc({ flow: text }))).toBe(text)
  })
  it('a `flow` on a state connection is not this check (the reader does not read it there)', () => {
    const d = JSON.parse(doc({})) as { edges: { sourceHandle?: string; targetHandle?: string; data: Record<string, unknown> }[] }
    d.edges[0] = { ...d.edges[0]!, sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'trigger', expr: '>0', flow: 2 } }
    expect(() => deserialize(JSON.stringify(d))).not.toThrow()
  })
  it('a resource kind drawn between state handles is read as a state connection, and its flow is not read', () => {
    const d = JSON.parse(doc({ flow: 2 })) as { edges: { sourceHandle?: string; targetHandle?: string }[] }
    d.edges[0] = { ...d.edges[0]!, sourceHandle: 'state-source', targetHandle: 'state-target' }
    expect(() => deserialize(JSON.stringify(d))).not.toThrow()
  })
})

describe('#849 the stored record', () => {
  it('a record that already holds such a flow is unreadable for that reason (it goes to recovery and is held)', () => {
    expect(classifyStoredText(doc({ flow: 2 }))).toMatchObject({ kind: 'unreadable', reason: 'bad-edge-value', newer: false })
  })
  it('a record whose flow is text, null or missing reads', () => {
    expect(classifyStoredText(doc({ flow: '2' })).kind).toBe('ok')
    expect(classifyStoredText(doc({ flow: null })).kind).toBe('ok')
    expect(classifyStoredText(doc({})).kind).toBe('ok')
  })
})

describe('#849 the message names the connection', () => {
  it('flow', () => {
    expect(unwrapIsolates(importErrorMessage(refusal(doc({ flow: 2 })), t))).toBe('The connection feed has a flow that Loop Studio cannot read, so this diagram was not opened.')
  })
})

describe('files written before this check still read (#839 and #849)', () => {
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
    for (const e of deserialize(text).edges) {
      const d = e.data as { kind?: string; flow?: unknown; delay?: unknown }
      if (d?.kind === 'resource') expect(typeof d.flow).toBe('string')
      if (d?.kind === 'state' && d.delay !== undefined) expect(Number.isFinite(d.delay)).toBe(true)
    }
    expect(classifyStoredText(text).kind).not.toBe('unreadable')
  })
})
