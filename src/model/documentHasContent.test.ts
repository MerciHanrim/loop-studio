import { describe, expect, it } from 'vitest'
import type { LoopEdge, LoopNode } from './types'
import { documentHasContent, serialize, type ImportSourceTable, type SavedFrame } from './serialize'
import type { ResourceKindDecl } from './kinds'
import type { DocPhase } from './phases'
import type { Timetable } from './timetable'
import type { DocTime } from './units'

// #833 — the questions before work is lost ask on `documentHasContent`: whatever a saved file would carry beyond
// an empty document. Each field is pinned twice: what a new document holds (its default) is not content, and what
// the person saved is. The judgment is also pinned to `serialize` itself, so the two cannot drift apart: a field
// counts exactly when the file carries its key.

type Content = Parameters<typeof documentHasContent>[0]
/** what `newGraph` leaves: no nodes, no connections, and every other field at its empty default */
const NEW: Content = { nodes: [], edges: [], frames: [], dataImports: [], kinds: [], time: undefined, timetables: [], phases: [] }

const node = { id: 'n1', type: 'pool', position: { x: 0, y: 0 }, data: { label: 'Gold', value: 0 } } as unknown as LoopNode
const edge = { id: 'e1', source: 'n1', target: 'n1', data: {} } as unknown as LoopEdge
const frame: SavedFrame = { id: 'frame_1', label: '', rect: { x: 0, y: 0, w: 200, h: 120 } }
const table: ImportSourceTable = {
  sourceTableId: 'tbl_1',
  label: 'Items',
  columns: [
    { sourceColumnId: 'col_k', role: 'key', header: 'item_key' },
    { sourceColumnId: 'col_l', role: 'label', header: 'display_name' },
  ],
  rows: [{ sourceKey: 'itm_a', number: {}, label: { col_l: 'Ember Blade' }, foreignKey: {} }],
} as ImportSourceTable
const kind: ResourceKindDecl = { name: 'water', conserved: false }
const time: DocTime = { step: { value: 1, unit: 'h' } }
const timetable: Timetable = { id: 'tt_1', label: 'Inflow', source: '', unit: 'CMD', timeUnit: 'h', read: 'hold', end: '24', after: 'stop', points: [['0', '10']] }
const phase: DocPhase = { id: 'ph_1', label: 'Warm-up', from: 1, to: 3 }

const FIELDS: [string, Partial<Content>][] = [
  ['a node', { nodes: [node] }],
  ['a connection', { nodes: [node], edges: [edge] }],
  ['a saved frame', { frames: [frame] }],
  ['an imported table', { dataImports: [table] }],
  ['a kind', { kinds: [kind] }],
  ['a step length', { time }],
  ['a timetable', { timetables: [timetable] }],
  ['a phase', { phases: [phase] }],
]
/** the top-level keys of the file `serialize` writes, beyond the ones every file has */
const fileKeys = (c: Content): string[] => {
  const doc = JSON.parse(serialize({ ...c, modelVersion: 7 })) as Record<string, unknown>
  const out = Object.keys(doc).filter((k) => !['schema', 'version', 'layoutVersion', 'nodes', 'edges'].includes(k))
  if ((doc.nodes as unknown[]).length > 0) out.push('nodes')
  if ((doc.edges as unknown[]).length > 0) out.push('edges')
  return out
}

describe('documentHasContent (#833)', () => {
  it('a new document holds nothing: every field at its default', () => {
    expect(documentHasContent(NEW)).toBe(false)
    expect(fileKeys(NEW)).toEqual([])
  })

  it('a field left out (absent, as an older reader passes it) is the same as its default', () => {
    expect(documentHasContent({ nodes: [], edges: [] })).toBe(false)
  })

  for (const [name, part] of FIELDS) {
    it(`${name} alone is content, and the saved file carries it`, () => {
      const c = { ...NEW, ...part }
      expect(documentHasContent(c)).toBe(true)
      expect(fileKeys(c).length).toBeGreaterThan(0)
    })
  }

  it('a kinds table the read drops (no usable name) is not content, as the file does not carry it', () => {
    const c = { ...NEW, kinds: [{ name: '   ', conserved: false }] }
    expect(fileKeys(c)).toEqual([])
    expect(documentHasContent(c)).toBe(false)
  })

  it('a step length the read drops (not a number) is not content, as the file does not carry it', () => {
    const c = { ...NEW, time: { step: { value: Number.NaN, unit: 'h' } } as DocTime }
    expect(fileKeys(c)).toEqual([])
    expect(documentHasContent(c)).toBe(false)
  })
})
