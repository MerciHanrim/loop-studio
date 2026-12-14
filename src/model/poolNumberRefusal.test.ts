import { describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { unwrapIsolates } from '../i18n/bidiIsolate'
import { importErrorMessage } from '../ui/importError'
import { classifyStoredText, deserialize, GraphFileError } from './serialize'

// #829 (reviewer's decision, 2026-12-09) — a Pool whose starting amount is not a finite number, or whose
// capacity is neither `null` nor a finite number, refuses the document when it is read. Such a file used to
// open: the canvas could not draw the Pool, the whole app left the page, and the document had already
// replaced the stored one. Every way in reads through `deserialize`, the stored record too.

/** a document with one Pool; `raw` puts a literal JSON cannot hold as a value (`1e999`) in place of a marker */
const doc = (pool: Record<string, unknown>, opts: { raw?: string; project?: boolean } = {}) => {
  const text = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'src', type: 'source', position: { x: 0, y: 0 }, data: { kind: 'source', label: 'In' } },
      { id: 'tank', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'Tank', ...pool } },
    ],
    edges: [{ id: 'e1', source: 'src', target: 'tank', type: 'loop', data: { kind: 'resource', flow: '1' } }],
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
const pool = (text: string) => deserialize(text).nodes.find((n) => n.id === 'tank')!.data as { initial: unknown; capacity: unknown }

describe('deserialize — a Pool number that is not a finite number refuses the document', () => {
  it.each([
    ['a number written as text', doc({ initial: '3' })],
    ['null', doc({ initial: null })],
    ['1e999', doc({ initial: '__RAW__' }, { raw: '1e999' })],
    ['-1e999', doc({ initial: '__RAW__' }, { raw: '-1e999' })],
    ['true', doc({ initial: true })],
    ['an object', doc({ initial: {} })],
    ['an empty string', doc({ initial: '' })],
  ])('starting amount: %s ⇒ bad-number, naming the Pool and the field', (_, text) => {
    const e = refusal(text)
    expect(e.code).toBe('bad-number')
    expect(e.number).toEqual({ id: 'tank', label: 'Tank', field: 'initial' })
  })

  it.each([
    ['a number written as text', doc({ initial: 1, capacity: '5' })],
    ['1e999', doc({ initial: 1, capacity: '__RAW__' }, { raw: '1e999' })],
    ['false', doc({ initial: 1, capacity: false })],
    ['an array', doc({ initial: 1, capacity: [] })],
  ])('capacity: %s ⇒ bad-number, naming the Pool and the field', (_, text) => {
    const e = refusal(text)
    expect(e.code).toBe('bad-number')
    expect(e.number).toEqual({ id: 'tank', label: 'Tank', field: 'capacity' })
  })

  it('the same values refuse a file with a `project` key the same way (the graph is read first)', () => {
    expect(refusal(doc({ initial: '3' }, { project: true })).code).toBe('bad-number')
    expect(refusal(doc({ initial: 1, capacity: '5' }, { project: true })).code).toBe('bad-number')
  })

  it('a Pool known only by its `type` (no `kind` in its data) is checked as well', () => {
    const d = JSON.parse(doc({ initial: '3' })) as { nodes: { data: Record<string, unknown> }[] }
    delete d.nodes[1]!.data.kind
    expect(refusal(JSON.stringify(d)).number).toMatchObject({ id: 'tank', field: 'initial' })
  })

  // #950 — a label that is not text (this case used `7`) now refuses the document for the label first
  // (nodeLabelRefusal.test.ts), so a Pool with no label to show is one whose label is ''
  it('a Pool with no label is named by its id', () => {
    expect(refusal(doc({ label: '', initial: '3' })).number).toEqual({ id: 'tank', label: '', field: 'initial' })
  })
})

describe('deserialize — the numbers a Pool may carry still read, as written', () => {
  it.each([
    ['0', 0],
    ['a whole number', 7],
    ['a decimal', 2.5],
    ['a large finite number', 1e300],
    ['a negative finite number (the run refuses it, the reader never did)', -4],
  ])('starting amount: %s', (_, initial) => {
    expect(pool(doc({ initial })).initial).toBe(initial)
  })

  it('capacity: null (no limit) and a finite number', () => {
    expect(pool(doc({ initial: 1, capacity: null })).capacity).toBeNull()
    expect(pool(doc({ initial: 1, capacity: 50 })).capacity).toBe(50)
    expect(pool(doc({ initial: 1, capacity: 0 })).capacity).toBe(0)
  })

  it('a file that leaves the fields out reads with the defaults, as before: 0 and no limit', () => {
    expect(pool(doc({}))).toMatchObject({ initial: 0, capacity: null })
    expect(pool(doc({ capacity: 9 }))).toMatchObject({ initial: 0, capacity: 9 })
    expect(pool(doc({ initial: 4 }))).toMatchObject({ initial: 4, capacity: null })
  })

  it('a field of the same name on another kind of node is not this check', () => {
    const d = JSON.parse(doc({ initial: 1 })) as { nodes: { data: Record<string, unknown> }[] }
    d.nodes[0]!.data.initial = 'text'
    d.nodes[0]!.data.capacity = 'text'
    expect(() => deserialize(JSON.stringify(d))).not.toThrow()
  })
})

describe('files written before this check still read', () => {
  const FILES = {
    ...(import.meta.glob('../../test/fixtures/templates-before-step4/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
    ...(import.meta.glob('../../test/fixtures/revision-before-624/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
    ...(import.meta.glob('../../test/fixtures/revision-renderer-state-v0.34.1/revision.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
    ...(import.meta.glob('../../test/fixtures/workspace-v2-engine-revision-1.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
  }
  const files = Object.keys(FILES).sort()
  it('the list holds the old templates, a proposal, a revision and a Workspace', () => {
    expect(files.length).toBeGreaterThan(7)
    for (const part of ['templates-before-step4/', 'revision-before-624/', 'revision-renderer-state-v0.34.1/', 'workspace-v2-engine-revision-1.json']) expect(files.some((f) => f.includes(part))).toBe(true)
  })
  it.each(files)('%s', (file) => {
    const text = FILES[file]!
    const read = deserialize(text)
    for (const n of read.nodes) {
      if (n.data?.kind !== 'pool') continue
      const d = n.data as { initial: unknown; capacity: unknown }
      expect(Number.isFinite(d.initial)).toBe(true)
      expect(d.capacity === null || Number.isFinite(d.capacity)).toBe(true)
    }
    expect(classifyStoredText(text).kind).not.toBe('unreadable')
  })
})

describe('the stored record', () => {
  it('a record that already holds such a value is unreadable for that reason (it goes to recovery and is held)', () => {
    expect(classifyStoredText(doc({ initial: '3' }))).toMatchObject({ kind: 'unreadable', reason: 'bad-number', newer: false })
    expect(classifyStoredText(doc({ initial: null }))).toMatchObject({ kind: 'unreadable', reason: 'bad-number' })
    expect(classifyStoredText(doc({ initial: 1, capacity: '5' }))).toMatchObject({ kind: 'unreadable', reason: 'bad-number' })
  })
  it('a record with good numbers reads', () => {
    expect(classifyStoredText(doc({ initial: 3, capacity: null })).kind).toBe('ok')
  })
})

describe('the message names the Pool and the field', () => {
  it('starting amount, by the label the file gives the Pool', () => {
    expect(unwrapIsolates(importErrorMessage(refusal(doc({ initial: '3' })), t))).toBe('The node Tank has a starting amount that is not a finite number.')
  })
  it('capacity', () => {
    expect(unwrapIsolates(importErrorMessage(refusal(doc({ initial: 1, capacity: '5' })), t))).toBe('The node Tank has a capacity that is not a finite number.')
  })
  it('a Pool with no label, or an empty one, is named by its id', () => {
    expect(unwrapIsolates(importErrorMessage(refusal(doc({ label: '  ', initial: '3' })), t))).toBe('The node tank has a starting amount that is not a finite number.')
  })
})
