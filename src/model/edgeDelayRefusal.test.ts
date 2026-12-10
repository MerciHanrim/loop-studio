import { describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { unwrapIsolates } from '../i18n/bidiIsolate'
import { importErrorMessage } from '../ui/importError'
import { classifyStoredText, deserialize, GraphFileError } from './serialize'

// #839 (reviewer's decision, 2026-12-11) — a state connection's `delay` that is there, is not `null`, and is not
// a finite number refuses the document when it is read. Text (`"2"`) used to be dropped with no word, and
// `1e999` was stored as `null` and gone at the next start. A missing or `null` delay is no delay, as before; a
// finite number that is not a valid delay (`1.5`, `-1`) still opens, for the Inspector and the run to name.

/** a document with one trigger connection; `raw` puts a literal JSON cannot hold (`1e999`) in place of a marker */
const doc = (data: Record<string, unknown>, opts: { raw?: string; project?: boolean; handles?: boolean } = {}) => {
  const text = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'tank', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Tank', initial: 1 } },
      { id: 'drain', type: 'drain', position: { x: 200, y: 0 }, data: { kind: 'drain', label: 'Out' } },
    ],
    edges: [{ id: 'pulse', source: 'tank', target: 'drain', type: 'loop', ...(opts.handles === false ? {} : { sourceHandle: 'state-source', targetHandle: 'state-target' }), data: { kind: 'state', mode: 'trigger', expr: '>0', ...data } }],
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
const edge = (text: string) => deserialize(text).edges.find((e) => e.id === 'pulse')!.data as Record<string, unknown>

describe('#839 deserialize — a delay that is not a finite number refuses the document', () => {
  it.each([
    ['a number written as text', doc({ delay: '2' })],
    ['an empty string', doc({ delay: '' })],
    ['1e999', doc({ delay: '__RAW__' }, { raw: '1e999' })],
    ['-1e999', doc({ delay: '__RAW__' }, { raw: '-1e999' })],
    ['true', doc({ delay: true })],
    ['an object', doc({ delay: {} })],
    ['an array', doc({ delay: [2] })],
  ])('%s ⇒ bad-edge-value, naming the connection and the field', (_, text) => {
    const e = refusal(text)
    expect(e.code).toBe('bad-edge-value')
    expect(e.edgeValue).toEqual({ id: 'pulse', field: 'delay' })
  })

  it('the same value refuses a file with a `project` key the same way (the graph is read first)', () => {
    expect(refusal(doc({ delay: '2' }, { project: true })).code).toBe('bad-edge-value')
  })

  it('a state connection known only by its `kind` (no state handles) is checked as well', () => {
    expect(refusal(doc({ delay: '2' }, { handles: false })).edgeValue).toEqual({ id: 'pulse', field: 'delay' })
  })
})

describe('#839 deserialize — the delays a connection may carry still read', () => {
  it('missing and null read as no delay, as before (a Workspace writes `null` for none)', () => {
    expect('delay' in edge(doc({}))).toBe(false)
    expect('delay' in edge(doc({ delay: null }))).toBe(false)
  })
  it.each([
    ['0', 0],
    ['a whole number', 2],
    ['a large finite number', 1e300],
    ['a decimal (the Inspector marks it, a step names it)', 1.5],
    ['a negative number (the same)', -1],
  ])('%s is kept as written', (_, delay) => {
    expect(edge(doc({ delay })).delay).toBe(delay)
  })
  it('a `delay` on a resource connection is not this check (the reader does not read it there)', () => {
    const d = JSON.parse(doc({})) as { edges: { sourceHandle?: string; targetHandle?: string; data: Record<string, unknown> }[] }
    d.edges[0] = { ...d.edges[0]!, sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1', delay: 'text' } }
    expect(() => deserialize(JSON.stringify(d))).not.toThrow()
  })
})

describe('#839 the stored record', () => {
  it('a record that already holds such a delay is unreadable for that reason (it goes to recovery and is held)', () => {
    expect(classifyStoredText(doc({ delay: '2' }))).toMatchObject({ kind: 'unreadable', reason: 'bad-edge-value', newer: false })
  })
  it('a record whose delay is null or a number reads', () => {
    expect(classifyStoredText(doc({ delay: null })).kind).toBe('ok')
    expect(classifyStoredText(doc({ delay: 3 })).kind).toBe('ok')
  })
})

describe('#839 the message names the connection', () => {
  it('the sentence a revision export already uses for the same value', () => {
    expect(unwrapIsolates(importErrorMessage(refusal(doc({ delay: '2' })), t))).toBe('The connection pulse has a delay that is not a finite number.')
  })
})
