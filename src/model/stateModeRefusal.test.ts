import { describe, expect, it } from 'vitest'
import { t } from '../i18n'
import { unwrapIsolates } from '../i18n/bidiIsolate'
import { importErrorMessage } from '../ui/importError'
import { classifyStoredText, deserialize, GraphFileError, STATE_MODES } from './serialize'

// #645 (owner's decision, 2026-12-02) — a document whose state connection carries a mode this version
// does not read (the retired `node`, or anything else) is refused when it is read. It used to open inert,
// with a Convert control in the Inspector; without that control it would have fallen to the label editor.
// The error names the connection and the mode, for the file Import and the share-link notices alike.

const doc = (data: Record<string, unknown>) =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: [
      { id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'A', initial: 1 } },
      { id: 'b', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'B', initial: 0 } },
    ],
    edges: [{ id: 'conn7', source: 'a', target: 'b', type: 'loop', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', expr: '+1', ...data } }],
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

describe('deserialize — a state mode outside the three refuses the document', () => {
  it.each([
    ['node', 'node'],
    ['an unknown word', 'bogus'],
    ['a number', 3],
    ['an empty string', ''],
  ])('%s ⇒ bad-state-mode, naming the connection and the mode', (_, mode) => {
    const e = refusal(doc({ mode }))
    expect(e.code).toBe('bad-state-mode')
    expect(e.edge).toEqual({ id: 'conn7', mode: String(mode) })
  })

  it('each of the three modes reads, and a missing mode reads as trigger, as before', () => {
    for (const mode of STATE_MODES) expect(deserialize(doc({ mode })).edges[0]!.data).toMatchObject({ kind: 'state', mode })
    expect(deserialize(doc({})).edges[0]!.data).toMatchObject({ kind: 'state', mode: 'trigger' })
  })

  it('an autosave record with one is unreadable for that reason (it goes to recovery and is held)', () => {
    expect(classifyStoredText(doc({ mode: 'node' }))).toMatchObject({ kind: 'unreadable', reason: 'bad-state-mode' })
  })
})

describe('the message names the connection and the mode', () => {
  it('the file Import says which connection and which mode, and that the diagram was not opened', () => {
    const text = unwrapIsolates(importErrorMessage(refusal(doc({ mode: 'node' })), t))
    expect(text).toBe('The connection conn7 has the mode node, which Loop Studio does not support, so this diagram was not opened.')
  })
})
