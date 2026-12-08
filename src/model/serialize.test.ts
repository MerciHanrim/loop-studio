import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGraphStore } from '../store/graphStore'
import { readParameterData, SOURCE_ID_MAX_BYTES, SOURCE_KEY_MAX_BYTES } from './model'
import {
  STORAGE_KEY,
  classifyStoredText,
  deserialize,
  hasRawDataImportTableSignal,
  hasRawParameterProvenanceKeys,
  loadFromStorage,
  normalizeGraph,
  readDataImports,
  saveToStorage,
  serialize,
} from './serialize'
import type { GraphDoc, GraphFileError, ImportSourceTable } from './serialize'
import { canonicalContent, digestOfCanonical } from './revision'
import type { LoopEdge, LoopNode } from './types'

// ── helpers ────────────────────────────────────────────────────────────────
const doc = (nodes: Partial<LoopNode>[], edges: Partial<LoopEdge>[]): string =>
  JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    nodes,
    edges,
  } as unknown as GraphDoc)

const n = (id: string, kind: LoopNode['type']): Partial<LoopNode> => ({
  id,
  type: kind,
  position: { x: 0, y: 0 },
  data: { kind, label: id } as LoopNode['data'],
})

// ── handle-id migration ────────────────────────────────────────────────────
describe('resource handle ids', () => {
  it('a connection from the right circle is stored as sourceHandle "out"', () => {
    const g = useGraphStore.getState()
    g.newGraph()
    g.addNodeAt('source', { x: 0, y: 0 })
    g.addNodeAt('pool', { x: 200, y: 0 })
    const [src, pool] = useGraphStore.getState().nodes
    useGraphStore
      .getState()
      .onConnect({ source: src.id, target: pool.id, sourceHandle: 'out', targetHandle: 'in' }, 'flow')
    const edge = useGraphStore.getState().edges.at(-1)!
    expect(edge.sourceHandle).toBe('out')
    expect(edge.data).toMatchObject({ kind: 'resource' })
  })

  it('a connection into the left circle is stored as targetHandle "in"', () => {
    const g = useGraphStore.getState()
    g.newGraph()
    g.addNodeAt('source', { x: 0, y: 0 })
    g.addNodeAt('gate', { x: 200, y: 0 })
    const [src, gate] = useGraphStore.getState().nodes
    // React Flow can report a null handle when the port carries no id; the
    // store must still pin a resource edge to the side ports.
    useGraphStore
      .getState()
      .onConnect({ source: src.id, target: gate.id, sourceHandle: null, targetHandle: null }, 'flow')
    const edge = useGraphStore.getState().edges.at(-1)!
    expect(edge.sourceHandle).toBe('out')
    expect(edge.targetHandle).toBe('in')
  })

  it('null / undefined / "" handles in a loaded file all recover to out/in', () => {
    const { edges } = deserialize(
      doc(
        [n('s', 'source'), n('p', 'pool')],
        [
          { id: 'e-null', source: 's', target: 'p', sourceHandle: null, targetHandle: null, data: { kind: 'resource', flow: '1' } },
          { id: 'e-empty', source: 's', target: 'p', sourceHandle: '', targetHandle: '', data: { kind: 'resource', flow: '2' } },
          { id: 'e-missing', source: 's', target: 'p', data: { kind: 'resource', flow: '3' } },
        ] as unknown as Partial<LoopEdge>[],
      ),
    )
    for (const e of edges) {
      expect(e.sourceHandle).toBe('out')
      expect(e.targetHandle).toBe('in')
    }
    expect(edges.map((e) => (e.data as { flow: string }).flow)).toEqual(['1', '2', '3'])
  })

  it('explicit state handles survive import and are never rewritten to out/in', () => {
    const { edges } = deserialize(
      doc(
        [n('p', 'pool'), n('g', 'gate')],
        [
          {
            id: 's1',
            source: 'p',
            target: 'g',
            sourceHandle: 'state-source',
            targetHandle: 'state-target',
            data: { kind: 'state', mode: 'trigger', expr: '' },
          },
        ] as unknown as Partial<LoopEdge>[],
      ),
    )
    expect(edges[0].sourceHandle).toBe('state-source')
    expect(edges[0].targetHandle).toBe('state-target')
    expect(edges[0].data).toMatchObject({ kind: 'state' })
  })

  it('a state edge with one blank handle fills the state default, not out/in', () => {
    const { edges } = deserialize(
      doc(
        [n('p', 'pool'), n('g', 'gate')],
        [
          {
            id: 's1',
            source: 'p',
            target: 'g',
            sourceHandle: 'state-source',
            targetHandle: null,
            data: { kind: 'state', mode: 'trigger', expr: '' },
          },
        ] as unknown as Partial<LoopEdge>[],
      ),
    )
    expect(edges[0].sourceHandle).toBe('state-source')
    expect(edges[0].targetHandle).toBe('state-target')
  })

  it('import → export → import keeps every handle id', () => {
    const first = deserialize(
      doc(
        [n('s', 'source'), n('p', 'pool'), n('g', 'gate')],
        [
          { id: 'r1', source: 's', target: 'p', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '1' } },
          { id: 'x1', source: 'p', target: 'g', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'trigger', expr: '' } },
        ] as unknown as Partial<LoopEdge>[],
      ),
    )
    const round = deserialize(serialize({ nodes: first.nodes, edges: first.edges }))
    expect(round.edges.map((e) => [e.id, e.sourceHandle, e.targetHandle])).toEqual([
      ['r1', 'out', 'in'],
      ['x1', 'state-source', 'state-target'],
    ])
  })

  it('a trigger `delay` survives import → export → import; a mode with no delay stays clean', () => {
    const first = deserialize(
      doc(
        [n('s', 'source'), n('d', 'drain'), n('p', 'pool'), n('g', 'gate')],
        [
          { id: 'td', source: 's', target: 'd', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'trigger', expr: '', delay: 2 } },
          { id: 'ac', source: 'p', target: 'g', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'activator', expr: '>= 5' } },
        ] as unknown as Partial<LoopEdge>[],
      ),
    )
    const round = deserialize(serialize({ nodes: first.nodes, edges: first.edges }))
    expect(round.edges.find((e) => e.id === 'td')?.data).toEqual({ kind: 'state', mode: 'trigger', expr: '', delay: 2 })
    expect(round.edges.find((e) => e.id === 'ac')?.data).toEqual({ kind: 'state', mode: 'activator', expr: '>= 5' })
  })

  it('CSU / loop-state/3 — a label\'s `timing` + `when` survive import -> export -> import', () => {
    // regression: normalizeEdge's state-edge branch used to REBUILD `data`
    // from an explicit field list (kind/mode/expr/delay) with no catch-all —
    // any field not on that list, including these, was silently dropped on
    // every normalizeGraph pass (app boot, import, template open).
    const first = deserialize(
      doc(
        [n('g', 'gate'), n('p', 'pool')],
        [
          {
            id: 'ap', source: 'g', target: 'p', sourceHandle: 'state-source', targetHandle: 'state-target',
            data: { kind: 'state', mode: 'label', expr: '+1', timing: 'afterPull', when: 'source-fired' },
          },
          { id: 'p0', source: 'p', target: 'p', sourceHandle: 'state-source', targetHandle: 'state-target', data: { kind: 'state', mode: 'label', expr: '+1' } },
        ] as unknown as Partial<LoopEdge>[],
      ),
    )
    const round = deserialize(serialize({ nodes: first.nodes, edges: first.edges }))
    expect(round.edges.find((e) => e.id === 'ap')?.data).toEqual({
      kind: 'state', mode: 'label', expr: '+1', timing: 'afterPull', when: 'source-fired',
    })
    // a plain (phase0) label carries neither field — stays exactly as before
    expect(round.edges.find((e) => e.id === 'p0')?.data).toEqual({ kind: 'state', mode: 'label', expr: '+1' })
  })

  it('normalizeGraph backfills a template-style edge with no handles', () => {
    const { edges } = normalizeGraph({
      nodes: [],
      edges: [
        { id: 't', source: 'a', target: 'b', type: 'loop', data: { kind: 'resource', flow: 'all' } } as LoopEdge,
      ],
    })
    expect(edges[0].sourceHandle).toBe('out')
    expect(edges[0].targetHandle).toBe('in')
  })
})

describe('recommendedRunConfig round-trip', () => {
  const g = () => ({ nodes: [n('p', 'pool') as LoopNode], edges: [] as LoopEdge[] })

  it('serialize omits the key when no config is passed', () => {
    expect(JSON.parse(serialize({ nodes: g().nodes, edges: g().edges }))).not.toHaveProperty('recommendedRunConfig')
  })

  it('serialize writes it, deserialize reads it back unchanged', () => {
    const rrc = { baseSeed: 7, runs: 500, steps: 40, tracked: ['p'] }
    const back = deserialize(serialize({ nodes: g().nodes, edges: g().edges }, { recommendedRunConfig: rrc }))
    expect(back.recommendedRunConfig).toEqual(rrc)
  })

  it('a file without the field deserializes with recommendedRunConfig undefined', () => {
    expect(deserialize(doc([n('p', 'pool')], [])).recommendedRunConfig).toBeUndefined()
  })

  it('a non-object recommendedRunConfig value is ignored', () => {
    const bad = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [n('p', 'pool')], edges: [], recommendedRunConfig: [1, 2, 3] })
    expect(deserialize(bad).recommendedRunConfig).toBeUndefined()
  })

  it('Import → Export → Import preserves the metadata', () => {
    const rrc = { baseSeed: 1, runs: 500, steps: 40, tracked: ['p'] }
    const once = deserialize(serialize({ nodes: g().nodes, edges: g().edges }, { recommendedRunConfig: rrc }))
    const twice = deserialize(serialize({ nodes: once.nodes, edges: once.edges }, { recommendedRunConfig: once.recommendedRunConfig }))
    expect(twice.recommendedRunConfig).toEqual(rrc)
  })

  it('timelineSeries (Pool + Register ids) round-trips like any other field', () => {
    const rrc = {
      baseSeed: 1,
      runs: 10,
      steps: 5,
      tracked: ['p'],
      timelineSeries: ['p', 'reg_net', 'reg_share'],
    }
    const once = deserialize(serialize({ nodes: g().nodes, edges: g().edges }, { recommendedRunConfig: rrc }))
    expect(once.recommendedRunConfig).toEqual(rrc)
    const twice = deserialize(serialize({ nodes: once.nodes, edges: once.edges }, { recommendedRunConfig: once.recommendedRunConfig }))
    expect(twice.recommendedRunConfig).toEqual(rrc)
  })

  it('a file with no timelineSeries deserializes without it (older-file behaviour)', () => {
    const back = deserialize(serialize({ nodes: g().nodes, edges: g().edges }, { recommendedRunConfig: { baseSeed: 2, runs: 3, steps: 3 } }))
    expect(back.recommendedRunConfig).not.toHaveProperty('timelineSeries')
  })

  it('canvasLocked round-trips; a file without it deserialises without it', () => {
    const rrc = { baseSeed: 1, runs: 5, steps: 5, canvasLocked: true }
    const once = deserialize(serialize({ nodes: g().nodes, edges: g().edges }, { recommendedRunConfig: rrc }))
    expect(once.recommendedRunConfig).toEqual(rrc)
    const twice = deserialize(serialize({ nodes: once.nodes, edges: once.edges }, { recommendedRunConfig: once.recommendedRunConfig }))
    expect(twice.recommendedRunConfig).toEqual(rrc)
    const plain = deserialize(serialize({ nodes: g().nodes, edges: g().edges }, { recommendedRunConfig: { baseSeed: 1, runs: 1, steps: 1 } }))
    expect(plain.recommendedRunConfig).not.toHaveProperty('canvasLocked')
  })
})

// ── autosave record: only the `timelineSeries` slice of recommendedRunConfig
//    rides `localStorage`; the MC fields + canvasLocked never do ────────────────
describe('saveToStorage / loadFromStorage — the Timeline display default', () => {
  class MemStorage {
    m = new Map<string, string>()
    getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
    setItem(k: string, v: string) { this.m.set(k, String(v)) }
    removeItem(k: string) { this.m.delete(k) }
    clear() { this.m.clear() }
    key(i: number) { return [...this.m.keys()][i] ?? null }
    get length() { return this.m.size }
  }
  const nodes = [n('p', 'pool') as LoopNode]
  const edges: LoopEdge[] = []

  beforeEach(() => {
    vi.stubGlobal('localStorage', new MemStorage())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('an explicit timelineSeries list is written and comes back on restore', () => {
    saveToStorage({ nodes, edges }, { project: null, timelineSeries: ['p', 'reg_a'] })
    const rec = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    expect(rec.recommendedRunConfig).toEqual({ timelineSeries: ['p', 'reg_a'] })
    expect(loadFromStorage()?.recommendedRunConfig?.timelineSeries).toEqual(['p', 'reg_a'])
  })

  it("'auto' (the automatic default) writes no recommendedRunConfig at all", () => {
    saveToStorage({ nodes, edges }, { project: null, timelineSeries: 'auto' })
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).not.toHaveProperty('recommendedRunConfig')
    saveToStorage({ nodes, edges }, { project: null, timelineSeries: [] }) // empty list ⇒ same as 'auto'
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).not.toHaveProperty('recommendedRunConfig')
    saveToStorage({ nodes, edges }) // omitted ⇒ same
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).not.toHaveProperty('recommendedRunConfig')
  })

  it("'all' is a deliberate choice: it IS written, and comes back as 'all' on restore", () => {
    saveToStorage({ nodes, edges }, { project: null, timelineSeries: 'all' })
    const rec = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    expect(rec.recommendedRunConfig).toEqual({ timelineSeries: 'all' })
    expect(loadFromStorage()?.recommendedRunConfig?.timelineSeries).toBe('all')
  })

  it('the project header and the timelineSeries slice land in ONE record', () => {
    saveToStorage({ nodes, edges }, { project: { schema: 'loop-revision/1', revisionId: 'rev_x' }, timelineSeries: ['p'] })
    const rec = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    expect(rec.project.revisionId).toBe('rev_x')
    expect(rec.recommendedRunConfig.timelineSeries).toEqual(['p'])
  })

  it('the written recommendedRunConfig carries ONLY timelineSeries — no MC fields, no canvasLocked', () => {
    saveToStorage({ nodes, edges }, { project: null, timelineSeries: ['p', 'reg_a'] })
    const rec = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    expect(Object.keys(rec.recommendedRunConfig)).toEqual(['timelineSeries'])
    for (const k of ['baseSeed', 'runs', 'steps', 'tracked', 'canvasLocked']) {
      expect(rec.recommendedRunConfig).not.toHaveProperty(k)
    }
  })

  it('the graph bytes in the record are exactly a plain serialize (autosave adds nothing to nodes/edges)', () => {
    saveToStorage({ nodes, edges }, { project: null, timelineSeries: ['p'] })
    const rec = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    const plain = JSON.parse(serialize({ nodes, edges }))
    expect(rec.nodes).toEqual(plain.nodes)
    expect(rec.edges).toEqual(plain.edges)
    expect({ schema: rec.schema, version: rec.version }).toEqual({ schema: plain.schema, version: plain.version })
  })
})

describe('React Flow renderer state never reaches the document', () => {
  // React Flow writes `measured` (its ResizeObserver result) and `selected` /
  // `dragging` back onto the live node/edge objects the store then hands to
  // `serialize()`. Those depend on viewport size, fonts and render timing — they
  // are not document data and must not appear in any exported / persisted form.
  const dirtyNode = (): LoopNode =>
    ({
      ...(n('p', 'pool') as LoopNode),
      measured: { width: 118, height: 64 },
      selected: true,
      dragging: false,
      width: 118,
      height: 64,
      positionAbsolute: { x: 0, y: 0 },
    }) as unknown as LoopNode
  const dirtyEdge = (): LoopEdge =>
    ({
      id: 'e',
      source: 'p',
      target: 'p',
      sourceHandle: 'out',
      targetHandle: 'in',
      type: 'loop',
      // real document content lives in `data` — routing intent + the model tag
      data: {
        kind: 'resource',
        flow: '1',
        resourceType: 'gold',
        route: 'orthogonal',
        waypoints: [{ x: 10, y: 20 }],
      },
      selected: true,
    }) as unknown as LoopEdge

  it('serialize drops measured / selected / dragging and other RF-owned keys', () => {
    const text = serialize({ nodes: [dirtyNode()], edges: [dirtyEdge()] })
    for (const key of ['measured', 'selected', 'dragging', 'positionAbsolute', '"width"', '"height"']) {
      expect(text).not.toContain(key)
    }
    const parsed = JSON.parse(text) as GraphDoc
    expect(Object.keys(parsed.nodes[0])).toEqual(['id', 'type', 'position', 'data'])
    expect(Object.keys(parsed.edges[0])).toEqual([
      'id',
      'source',
      'target',
      'sourceHandle',
      'targetHandle',
      'type',
      'data',
    ])
  })

  it('keeps the authored `data` payload whole — route / waypoints / resourceType survive', () => {
    const parsed = JSON.parse(serialize({ nodes: [dirtyNode()], edges: [dirtyEdge()] })) as GraphDoc
    expect(parsed.edges[0].data).toEqual({
      kind: 'resource',
      flow: '1',
      resourceType: 'gold',
      route: 'orthogonal',
      waypoints: [{ x: 10, y: 20 }],
    })
  })

  it('an export before RF has measured is byte-identical to one after', () => {
    // the flake `e2e/i18n.spec.ts` caught: `en1` was captured pre-measurement,
    // `en2` after RF wrote `measured` onto the same store objects.
    const clean = serialize({ nodes: [n('p', 'pool') as LoopNode], edges: [] })
    const afterMeasure = serialize({ nodes: [dirtyNode()], edges: [] })
    expect(afterMeasure).toBe(clean)
  })

  it('the document fields (id / type / position / data) are untouched', () => {
    const parsed = JSON.parse(serialize({ nodes: [dirtyNode()], edges: [] })) as GraphDoc
    expect(parsed.nodes[0]).toEqual({
      id: 'p',
      type: 'pool',
      position: { x: 0, y: 0 },
      data: { kind: 'pool', label: 'p' },
    })
  })

  // #827 — the read side of the same boundary. A file can hold these keys: every
  // revision and proposal file from v0.5.0 until the fix does, a Graph JSON of
  // before v0.8.0 can, and so can one written by hand. `deserialize()` took each
  // object whole, so the file's `selected` became the selection of whoever
  // opened it, and their Delete key removed it.
  const fileWith = (nodes: unknown[], edges: unknown[]) => JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes, edges })
  const cleanEdge = () => {
    const { selected: _selected, ...edge } = dirtyEdge() as unknown as Record<string, unknown>
    return edge
  }

  it('deserialize reads the document fields of a node and a connection, and nothing else of them', () => {
    const read = deserialize(fileWith([dirtyNode()], [{ ...dirtyEdge(), markerEnd: { type: 'arrowclosed' }, zIndex: 3 }]))
    expect(Object.keys(read.nodes[0])).toEqual(['id', 'type', 'position', 'data'])
    expect(Object.keys(read.edges[0])).toEqual(['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'type', 'data'])
    expect(read.nodes.some((node) => node.selected)).toBe(false)
    expect(read.edges.some((edge) => edge.selected)).toBe(false)
  })

  it('a file with the canvas state reads as the same file without it', () => {
    const withState = deserialize(fileWith([dirtyNode()], [dirtyEdge()]))
    const without = deserialize(fileWith([n('p', 'pool')], [cleanEdge()]))
    expect(withState.nodes).toEqual(without.nodes)
    expect(withState.edges).toEqual(without.edges)
    // the authored payload is whole: the routing intent and the model tag
    expect(withState.edges[0].data).toEqual({ kind: 'resource', flow: '1', resourceType: 'gold', route: 'orthogonal', waypoints: [{ x: 10, y: 20 }] })
    expect(withState.nodes[0].position).toEqual({ x: 0, y: 0 })
  })

  it('a connection written in another key order reads in the document’s order, with the same fields', () => {
    const e = cleanEdge()
    const reordered = { data: e.data, targetHandle: e.targetHandle, type: e.type, target: e.target, sourceHandle: e.sourceHandle, source: e.source, id: e.id }
    const read = deserialize(fileWith([n('p', 'pool')], [reordered]))
    expect(Object.keys(read.edges[0])).toEqual(['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'type', 'data'])
    expect(read.edges).toEqual(deserialize(fileWith([n('p', 'pool')], [e])).edges)
  })

  it('a node with no `type` and a connection with no handles are still filled in as before', () => {
    const { type: _type, ...untyped } = n('p', 'pool') as unknown as Record<string, unknown>
    const read = deserialize(fileWith([untyped], [{ id: 'e', source: 'p', target: 'p', data: { kind: 'resource', flow: '2' } }]))
    expect(read.nodes[0].type).toBe('pool')
    expect(read.edges[0]).toMatchObject({ type: 'loop', sourceHandle: 'out', targetHandle: 'in', data: { kind: 'resource', flow: '2' } })
  })
})

beforeEach(() => {
  useGraphStore.getState().newGraph()
})

// ── loop-model/2 — the schema-based model-semantics discriminator ──────────
describe('loop-model/2 — schema discriminator (SEMANTICS-M2.md §M2-1)', () => {
  const g1 = [n('p', 'pool') as LoopNode]

  it('serialize(..., 1) writes schema "loop-studio/graph" (unchanged bytes)', () => {
    const s = serialize({ nodes: g1, edges: [] })
    expect(JSON.parse(s).schema).toBe('loop-studio/graph')
    expect(JSON.parse(s).version).toBe(1)
    expect(serialize({ nodes: g1, edges: [], modelVersion: 1 })).toBe(s) // explicit 1 == default
  })

  it('serialize(..., 2) writes schema "loop-studio/graph/2"; version stays 1', () => {
    const parsed = JSON.parse(serialize({ nodes: g1, edges: [], modelVersion: 2 }))
    expect(parsed.schema).toBe('loop-studio/graph/2')
    expect(parsed.version).toBe(1)
  })

  it('deserialize returns the model version from schema; v2 survives a round-trip', () => {
    expect(deserialize(serialize({ nodes: g1, edges: [] })).modelVersion).toBe(1)
    const back1 = deserialize(serialize({ nodes: g1, edges: [], modelVersion: 2 }))
    expect(back1.modelVersion).toBe(2)
    // re-serialise with the version the reader returned ⇒ still the v2 schema, and a fixpoint
    const reser = serialize({ nodes: back1.nodes, edges: back1.edges, modelVersion: back1.modelVersion })
    expect(JSON.parse(reser).schema).toBe('loop-studio/graph/2')
    const back2 = deserialize(reser)
    expect(back2.modelVersion).toBe(2)
    expect(serialize({ nodes: back2.nodes, edges: back2.edges, modelVersion: back2.modelVersion })).toBe(reser)
  })

  it('an unknown schema (incl. a newer loop-studio/graph/N) is rejected — fail-closed (§M2-INV-6)', () => {
    const v99 = JSON.stringify({ schema: 'loop-studio/graph/99', version: 1, nodes: [], edges: [] })
    expect(() => deserialize(v99)).toThrow(/does not look like a Loop Studio graph file/)
    expect(() => deserialize(JSON.stringify({ schema: 'something-else', version: 1, nodes: [], edges: [] }))).toThrow()
  })

  // issue #392 B — a node the canvas cannot draw is refused at the reader, the
  // one gate the file import, the share link, the Workspace import and the
  // autosave boot all pass through; before, such a file reached React Flow,
  // which threw on the missing position, and the autosave kept the document
  it('a node without an id or a finite position is rejected with its own code (bad-node)', () => {
    const file = (nodes: unknown[]) => JSON.stringify({ schema: 'loop-studio/graph', version: 1, layoutVersion: 1, nodes, edges: [] })
    const code = (text: string) => { try { deserialize(text); return null } catch (e) { return (e as GraphFileError).code } }
    expect(code(file([{ id: 'a', type: 'pool', data: { kind: 'pool' } }])), 'no position').toBe('bad-node')
    expect(code(file([{ id: 'a', type: 'pool', position: { x: 0, y: Number.NaN }, data: { kind: 'pool' } }])), 'NaN').toBe('bad-node')
    expect(code(file([{ id: 'a', type: 'pool', position: { x: '0', y: 0 }, data: { kind: 'pool' } }])), 'a string').toBe('bad-node')
    expect(code(file([{ type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool' } }])), 'no id').toBe('bad-node')
    expect(code(file([null])), 'null entry').toBe('bad-node')
    expect(code(file([{ id: 'a', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool' } }])), 'a drawable node').toBeNull()
    expect(code(file([])), 'no nodes').toBeNull()
  })

  // #645 (reviewer's decision, 2026-12-02) — a node left with no `data` once normalized is refused before the
  // document is applied. Such a node stopped the store part-way (`data.kind` of undefined): a file Import threw,
  // a share link applied part of the document. The narrowest condition: `data` missing or null AND no `type`
  // that fills it (a flow kind's `type` fills its defaults). Every other shape below opened and drew before this change and still does (the canvas
  // draws it; the Inspector says its data cannot be read), so none of them is newly refused.
  it('a node with no data and no known type is refused (bad-node); every other data shape still reads', () => {
    const P = { x: 0, y: 80 }
    const POOL = { id: 'p', type: 'pool', position: { x: 200, y: 0 }, data: { kind: 'pool', label: 'P', initial: 3 } }
    const file = (node: unknown) => JSON.stringify({ schema: 'loop-studio/graph', version: 1, layoutVersion: 1, nodes: [POOL, node], edges: [] })
    const code = (text: string) => { try { deserialize(text); return null } catch (e) { return (e as GraphFileError).code } }
    expect(code(file({ id: 'n', position: P })), 'no data, no type').toBe('bad-node')
    expect(code(file({ id: 'n', position: P, data: null })), 'data null, no type').toBe('bad-node')
    expect(code(file({ id: 'n', type: 'foo', position: P })), 'no data, an unknown type').toBe('bad-node')
    expect(code(file({ id: 'n', type: 'foo', position: P, data: null })), 'data null, an unknown type').toBe('bad-node')
    // a parameter or a register is not filled from nothing: its reader refuses missing data, the node stays as
    // authored with no `data`, and the store stopped on it the same way
    expect(code(file({ id: 'n', type: 'parameter', position: P })), 'no data, type parameter').toBe('bad-node')
    expect(code(file({ id: 'n', type: 'register', position: P, data: null })), 'data null, type register').toBe('bad-node')
    expect(() => deserialize(file({ id: 'n', position: P }))).toThrow('A node in this file has no id, no position or no data.')
    // an autosave record with such a node goes to the unreadable-record recovery and is held as it is
    expect(classifyStoredText(file({ id: 'n', position: P }))).toEqual({ kind: 'unreadable', text: file({ id: 'n', position: P }), reason: 'bad-node', newer: false })

    const reads = {
      'no data, type pool': { id: 'n', type: 'pool', position: P },
      'data null, type pool': { id: 'n', type: 'pool', position: P, data: null },
      'data {}, no type': { id: 'n', position: P, data: {} },
      'data [], no type': { id: 'n', position: P, data: [] },
      'data a string, no type': { id: 'n', position: P, data: 'pool' },
      'data a number, no type': { id: 'n', position: P, data: 7 },
      'data false, no type': { id: 'n', position: P, data: false },
      'an unknown kind': { id: 'n', position: P, data: { kind: 'foo', label: 'F' } },
      'an unknown type, data {}': { id: 'n', type: 'foo', position: P, data: {} },
      'a normal gate': { id: 'n', type: 'gate', position: P, data: { kind: 'gate', label: 'G', activation: 'automatic', distribution: 'deterministic' } },
    }
    for (const [name, node] of Object.entries(reads)) expect(code(file(node)), name).toBeNull()
  })

  it('a v1 document with a stray "@foo" flow round-trips byte-identically and stays v1 (§M2-INV-1)', () => {
    const src = doc([n('a', 'source'), n('b', 'pool')], [
      { id: 'e', source: 'a', target: 'b', type: 'loop', data: { kind: 'resource', flow: '@foo' } } as unknown as LoopEdge,
    ])
    const back = deserialize(src)
    expect(back.modelVersion).toBe(1)
    const reser = serialize({ nodes: back.nodes, edges: back.edges, modelVersion: back.modelVersion })
    expect(JSON.parse(reser).schema).toBe('loop-studio/graph')
    // the flow string is kept verbatim
    expect((JSON.parse(reser).edges[0].data as { flow: string }).flow).toBe('@foo')
  })
})

// ── LGR Slice 5 — saved frames (SEMANTICS-R5.md §R5-1.1 / §R5-2) ────────────
describe('serialize / deserialize — saved frames (loop-revision/5)', () => {
  const G = () => {
    const s = useGraphStore.getState()
    s.newGraph()
    s.addNodeAt('pool', { x: 0, y: 0 })
    return useGraphStore.getState()
  }
  const F = (over: Partial<import('./serialize').SavedFrame> = {}): import('./serialize').SavedFrame => ({
    id: 'f1',
    label: 'Zone',
    rect: { x: 10, y: 20, w: 300, h: 200 },
    ...over,
  })

  it('no frames ⇒ NO `frames` key; byte-identical to a pre-Slice-5 write', () => {
    const g = G()
    const withoutArg = serialize({ nodes: g.nodes, edges: g.edges })
    const withEmpty = serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, frames: [] })
    expect(JSON.parse(withoutArg)).not.toHaveProperty('frames')
    expect(withEmpty).toBe(withoutArg)
  })

  it('serialize writes `frames` (canonical key order id/label/rect/color); color omitted when neutral', () => {
    const g = G()
    const out = JSON.parse(
      serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, frames: [
        F(),
        F({ id: 'f2', label: 'Rewards', color: 'rose' }),
      ] }),
    )
    expect(out.frames).toEqual([
      { id: 'f1', label: 'Zone', rect: { x: 10, y: 20, w: 300, h: 200 } },
      { id: 'f2', label: 'Rewards', rect: { x: 10, y: 20, w: 300, h: 200 }, color: 'rose' },
    ])
    // key order on the coloured frame
    expect(Object.keys(out.frames[1])).toEqual(['id', 'label', 'rect', 'color'])
    expect(Object.keys(out.frames[1].rect)).toEqual(['x', 'y', 'w', 'h'])
  })

  it('round-trips label / rect / color; file order preserved; `n` never on the wire', () => {
    const g = G()
    const frames = [F({ id: 'a', label: 'One' }), F({ id: 'b', label: 'Two', color: 'gold' })]
    const back = deserialize(serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, frames }))
    expect(back.frames).toEqual(frames)
    expect(back.frames[0]).not.toHaveProperty('n')
  })

  it('deserialize of a file with no `frames` ⇒ frames: []', () => {
    expect(deserialize(doc([n('p', 'pool')], [])).frames).toEqual([])
  })

  it('§R5-1.1 defensive read — a bad entry is DROPPED, the graph is KEPT', () => {
    const raw = JSON.stringify({
      schema: 'loop-studio/graph',
      version: 1,
      nodes: [n('p', 'pool')],
      edges: [],
      frames: [
        { id: 'ok', label: 'good', rect: { x: 1, y: 2, w: 100, h: 50 }, color: 'sage' },
        { id: 'nan', label: 'x', rect: { x: NaN, y: 0, w: 10, h: 10 } }, // non-finite → drop
        { id: 'zero', label: 'x', rect: { x: 0, y: 0, w: 0, h: 10 } }, // w<=0 → drop
        { id: 'norect', label: 'x' }, // no rect → drop
        'nope', // not an object → drop
        { id: 'badcolor', label: 'x', rect: { x: 0, y: 0, w: 5, h: 5 }, color: 'chartreuse' }, // kept, color dropped
        { id: 'ok', label: 'dup', rect: { x: 9, y: 9, w: 9, h: 9 } }, // dup id → derived id, kept
        { label: 'noid', rect: { x: 3, y: 3, w: 3, h: 3 } }, // missing id → derived id, kept
        { id: 'long', label: 'y'.repeat(200), rect: { x: 0, y: 0, w: 4, h: 4 } }, // label capped
      ],
    })
    const back = deserialize(raw)
    expect(back.nodes).toHaveLength(1) // graph kept
    const labels = back.frames.map((f) => f.label)
    expect(labels).toEqual(['good', 'x', 'dup', 'noid', 'y'.repeat(120)])
    expect(back.frames.find((f) => f.label === 'x')?.color).toBeUndefined() // unknown color dropped
    // ids are all present + unique
    const ids = back.frames.map((f) => f.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((i) => typeof i === 'string' && i.length > 0)).toBe(true)
  })

  // #619 item 4 — a repeated or missing id is replaced by an id derived from the
  // file itself, so every read of one file gives the same ids (and digest). It
  // was `frame_<time>_<counter>`, new on every read.
  describe('§R5-1.1 — a repeated or missing id is derived from the file (#619 item 4)', () => {
    const file = (frames: unknown[]) => JSON.stringify({ schema: 'loop-studio/graph/2', version: 1, nodes: [n('p', 'pool')], edges: [], frames })
    const at = (id: string | undefined, x: number) => (id === undefined ? { label: `@${x}`, rect: { x, y: 0, w: 10, h: 10 } } : { id, label: `@${x}`, rect: { x, y: 0, w: 10, h: 10 } })
    const idsOf = (text: string) => deserialize(text).frames.map((f) => f.id)
    const tick = () => {
      const until = Date.now() + 3
      while (Date.now() < until) {
        /* the old id was time-based: let the clock move between reads */
      }
    }
    const twice = (text: string) => {
      const a = idsOf(text)
      tick()
      return [a, idsOf(text)]
    }

    it('a repeated id: the first keeps it, the others take _2, _3; two reads agree', () => {
      const text = file([at('frame_dup', 0), at('frame_dup', 20), at('frame_dup', 40)])
      const [a, b] = twice(text)
      expect.soft(a).toEqual(['frame_dup', 'frame_dup_2', 'frame_dup_3'])
      expect(b).toEqual(a)
    })

    it('a missing id takes its position in the file; two reads agree', () => {
      const text = file([at('frame_one', 0), at(undefined, 20)])
      const [a, b] = twice(text)
      expect.soft(a).toEqual(['frame_one', 'frame_2'])
      expect(b).toEqual(a)
    })

    it('a derived id never takes an id a LATER frame of the file carries', () => {
      // `a_2` and `frame_2` belong to later frames, so the replacements skip them
      const text = file([at('a', 0), at('a', 20), at(undefined, 40), at('a_2', 60), at('frame_3', 80)])
      const [ids, again] = twice(text)
      expect.soft(ids).toEqual(['a', 'a_3', 'frame_3_2', 'a_2', 'frame_3'])
      expect(again).toEqual(ids)
      expect(new Set(ids).size).toBe(ids.length)
    })

    it('the projection digest of the file content is the same on every read', () => {
      const raw = JSON.parse(file([at('frame_dup', 0), at('frame_dup', 20), at(undefined, 40)]))
      const d1 = digestOfCanonical(canonicalContent(raw, { modelLayer: true }))
      tick()
      const d2 = digestOfCanonical(canonicalContent(raw, { modelLayer: true }))
      expect(d2).toBe(d1)
    })

    it('control: a file with unique ids reads as it is', () => {
      expect(idsOf(file([at('x', 0), at('y', 20)]))).toEqual(['x', 'y'])
    })
  })

  it('§R5-1.1 — at most SF_FRAMES_MAX (200) entries survive', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      id: `f${i}`,
      label: `${i}`,
      rect: { x: i, y: 0, w: 10, h: 10 },
    }))
    const raw = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [n('p', 'pool')], edges: [], frames: many })
    expect(deserialize(raw).frames).toHaveLength(200)
  })

  it('`frames: []` / not-an-array in the file ⇒ frames: []', () => {
    for (const v of [[], 'x', 42, {}, null]) {
      const raw = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [n('p', 'pool')], edges: [], frames: v })
      expect(deserialize(raw).frames).toEqual([])
    }
  })

  it('a coloured frame with rect keys out of order still projects x/y/w/h in order', () => {
    const g = G()
    const out = JSON.parse(
      serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, frames: [
        { id: 'f', label: '', rect: { h: 1, w: 2, y: 3, x: 4 } as never },
      ] }),
    )
    expect(Object.keys(out.frames[0].rect)).toEqual(['x', 'y', 'w', 'h'])
    expect(out.frames[0].rect).toEqual({ x: 4, y: 3, w: 2, h: 1 })
  })

  describe('saveToStorage / loadFromStorage carry frames', () => {
    class Mem {
      m = new Map<string, string>()
      getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
      setItem(k: string, v: string) { this.m.set(k, String(v)) }
      removeItem(k: string) { this.m.delete(k) }
      clear() { this.m.clear() }
      key(i: number) { return [...this.m.keys()][i] ?? null }
      get length() { return this.m.size }
    }
    beforeEach(() => vi.stubGlobal('localStorage', new Mem()))
    afterEach(() => vi.unstubAllGlobals())

    it('the current frames ride the autosave write atomically; an empty set writes no key', () => {
      const g = G()
      saveToStorage({ nodes: g.nodes, edges: g.edges, modelVersion: 1, frames: [F({ color: 'violet' })] })
      expect(loadFromStorage()!.frames).toEqual([F({ color: 'violet' })])
      saveToStorage({ nodes: g.nodes, edges: g.edges, modelVersion: 1, frames: [] })
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).not.toHaveProperty('frames')
      expect(loadFromStorage()!.frames).toEqual([])
    })
  })
})

// docs/data-import.md (`loop-revision/8`, SEMANTICS-R8.md §R8-1.1).
describe('serialize / deserialize — data-import source records (loop-revision/8)', () => {
  const G = () => {
    const s = useGraphStore.getState()
    s.newGraph()
    s.addNodeAt('pool', { x: 0, y: 0 })
    return useGraphStore.getState()
  }
  const T = (over: Partial<ImportSourceTable> = {}): ImportSourceTable => ({
    sourceTableId: 'srctable_items',
    label: 'Items',
    columns: [
      { sourceColumnId: 'srccol_key', role: 'key', header: 'item_key' },
      { sourceColumnId: 'srccol_weight', role: 'number', header: 'weight' },
    ],
    rows: [{ sourceKey: 'itm_a', number: { srccol_weight: 10 }, label: {}, foreignKey: {} }],
    ...over,
  })

  it('no data-import records ⇒ NO `dataImports` key; byte-identical to a pre-R8 write', () => {
    const g = G()
    const withoutArg = serialize({ nodes: g.nodes, edges: g.edges })
    const withEmpty = serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [] })
    expect(JSON.parse(withoutArg)).not.toHaveProperty('dataImports')
    expect(withEmpty).toBe(withoutArg)
  })

  it('serialize writes `dataImports` (canonical key order); round-trips through deserialize exactly', () => {
    const g = G()
    const table = T()
    const out = JSON.parse(serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [table] }))
    expect(out.dataImports).toEqual([table])
    expect(Object.keys(out.dataImports[0])).toEqual(['sourceTableId', 'label', 'columns', 'rows'])
    const back = deserialize(serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [table] }))
    expect(back.dataImports).toEqual([table])
  })

  it('deserialize of a file with no `dataImports` ⇒ dataImports: []', () => {
    expect(deserialize(doc([n('p', 'pool')], [])).dataImports).toEqual([])
  })

  it('§R8-1.1 defensive read — a bad table / column / row is DROPPED, the graph is KEPT', () => {
    const raw = JSON.stringify({
      schema: 'loop-studio/graph',
      version: 1,
      nodes: [n('p', 'pool')],
      edges: [],
      dataImports: [
        {
          sourceTableId: 'ok',
          label: 'Good',
          columns: [
            { sourceColumnId: 'k', role: 'key', header: 'key' },
            { sourceColumnId: 'w', role: 'number', header: 'weight' },
            { sourceColumnId: 'bad-role', role: 'nonsense', header: 'x' }, // unknown role → column dropped
            { sourceColumnId: 'ig', role: 'ignored', header: 'y' }, // never a storable role → column dropped
            { sourceColumnId: '', role: 'label', header: 'z' }, // missing id → column dropped (never regenerated)
            { sourceColumnId: 'w', role: 'label', header: 'dup' }, // dup id → column dropped (never regenerated)
          ],
          rows: [
            { sourceKey: 'r1', number: { w: 5 }, label: {}, foreignKey: {} },
            { sourceKey: 'r1', number: { w: 999 }, label: {}, foreignKey: {} }, // dup key → dropped
            { sourceKey: 'r2', number: { w: 'nope' }, label: {}, foreignKey: {} }, // bad type → value dropped
            { sourceKey: 'r3', number: { unknownCol: 7 }, label: {}, foreignKey: {} }, // unknown column → value dropped
            'nope', // not an object → dropped
          ],
        },
        'not-a-table', // not an object → dropped
        { sourceTableId: '', label: 'no-id', columns: [], rows: [] }, // missing table id → table dropped (never regenerated)
        { sourceTableId: 'ok', label: 'dup', columns: [], rows: [] }, // dup table id → table dropped (never regenerated)
      ],
    })
    const back = deserialize(raw)
    expect(back.nodes).toHaveLength(1) // graph kept
    expect(back.dataImports).toHaveLength(1) // only 'Good' survives — both the no-id and dup-id tables are DROPPED
    const good = back.dataImports[0]
    expect(good.label).toBe('Good')
    expect(good.columns).toHaveLength(2) // unknown-role, ignored, missing-id, dup-id columns all dropped
    expect(good.columns.map((c) => c.sourceColumnId)).toEqual(['k', 'w'])
    expect(good.rows).toHaveLength(3) // the dup key + non-object row dropped
    expect(good.rows.find((r) => r.sourceKey === 'r1')?.number.w).toBe(5) // first occurrence kept
    expect(good.rows.find((r) => r.sourceKey === 'r2')?.number).toEqual({}) // bad-typed value dropped
    expect(good.rows.find((r) => r.sourceKey === 'r3')?.number).toEqual({}) // unrecognised column dropped
  })

  it('reading the SAME raw file twice is a pure function — identical dataImports, no minted ids (regression: readDataImports used to mint fresh ids from Date.now())', () => {
    const raw = JSON.stringify({
      schema: 'loop-studio/graph',
      version: 1,
      nodes: [n('p', 'pool')],
      edges: [],
      dataImports: [{ sourceTableId: 'srctable_1', label: 'T', columns: [], rows: [] }],
    })
    const a = deserialize(raw)
    const b = deserialize(raw)
    expect(a.dataImports).toEqual(b.dataImports)
    expect(a.dataImports[0].sourceTableId).toBe('srctable_1') // never regenerated when present and unique
  })

  it('§R8-1.1 — a number-role value is only kept under a sourceColumnId that resolves to a `number`-role column IN THIS TABLE', () => {
    const raw = JSON.stringify({
      schema: 'loop-studio/graph',
      version: 1,
      nodes: [n('p', 'pool')],
      edges: [],
      dataImports: [
        {
          sourceTableId: 't1',
          label: 'T1',
          columns: [{ sourceColumnId: 'k', role: 'key', header: 'k' }],
          // 'k' is a KEY-role column, not number — a number value under it is dropped
          rows: [{ sourceKey: 'r1', number: { k: 5 }, label: {}, foreignKey: {} }],
        },
      ],
    })
    expect(deserialize(raw).dataImports[0].rows[0].number).toEqual({})
  })

  it('`dataImports: []` / not-an-array in the file ⇒ dataImports: []', () => {
    for (const v of [[], 'x', 42, {}, null]) {
      const raw = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [n('p', 'pool')], edges: [], dataImports: v })
      expect(deserialize(raw).dataImports).toEqual([])
    }
  })

  it('readDataImports(undefined) ⇒ []', () => {
    expect(readDataImports(undefined)).toEqual([])
  })

  it('§R8-2.1 — a row\'s number/label/foreignKey maps project with keys sorted by sourceColumnId, not insertion order', () => {
    const g = G()
    const tableA: ImportSourceTable = {
      sourceTableId: 't1',
      label: 'T',
      columns: [
        { sourceColumnId: 'zzz', role: 'number', header: 'z' },
        { sourceColumnId: 'aaa', role: 'number', header: 'a' },
      ],
      rows: [{ sourceKey: 'r1', number: { zzz: 1, aaa: 2 }, label: {}, foreignKey: {} }],
    }
    const tableB: ImportSourceTable = {
      ...tableA,
      rows: [{ sourceKey: 'r1', number: { aaa: 2, zzz: 1 }, label: {}, foreignKey: {} }], // same values, built in the OTHER order
    }
    const outA = serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [tableA] })
    const outB = serialize({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [tableB] })
    expect(outA).toBe(outB) // byte-identical regardless of the live object's insertion order
    expect(Object.keys(JSON.parse(outA).dataImports[0].rows[0].number)).toEqual(['aaa', 'zzz'])
  })

  it('§R8-1 — hasRawParameterProvenanceKeys / hasRawDataImportTableSignal detect PRESENCE regardless of validity', () => {
    expect(hasRawParameterProvenanceKeys([{ data: { kind: 'parameter', sourceTableId: 42 } }])).toBe(true) // wrong type, still present
    expect(hasRawParameterProvenanceKeys([{ data: { kind: 'parameter', value: 1 } }])).toBe(false)
    expect(hasRawParameterProvenanceKeys([{ type: 'parameter', data: { sourceKey: 'x' } }])).toBe(true) // kind via `type`
    expect(hasRawParameterProvenanceKeys([{ data: { kind: 'pool', sourceTableId: 'x' } }])).toBe(false) // wrong kind, never read
    expect(hasRawParameterProvenanceKeys(undefined)).toBe(false)
    expect(hasRawParameterProvenanceKeys([])).toBe(false)

    expect(hasRawDataImportTableSignal([{ garbage: true }])).toBe(true) // attempts a record, however malformed
    expect(hasRawDataImportTableSignal(['not-an-object'])).toBe(false)
    expect(hasRawDataImportTableSignal([])).toBe(false)
    expect(hasRawDataImportTableSignal(undefined)).toBe(false)
  })

  it('deserialize().hasRawDataImportSignal survives even when readDataImports / readParameterData drop everything', () => {
    // a wrong-typed provenance value on a Parameter — dropped by readParameterData, but the RAW key was present
    const withBadParam = JSON.stringify({
      schema: 'loop-studio/graph', version: 1,
      nodes: [{ id: 'p', type: 'parameter', position: { x: 0, y: 0 }, data: { kind: 'parameter', label: 'p', value: 1, sourceTableId: 42 } }],
      edges: [],
    })
    const a = deserialize(withBadParam)
    expect((a.nodes[0].data as { sourceTableId?: unknown }).sourceTableId).toBeUndefined() // dropped from the projection
    expect(a.hasRawDataImportSignal).toBe(true) // but still signalled

    // a dataImports array whose only entry is missing its sourceTableId — dropped by readDataImports entirely
    const withBadTable = JSON.stringify({
      schema: 'loop-studio/graph', version: 1,
      nodes: [n('p', 'pool')], edges: [],
      dataImports: [{ label: 'no id', columns: [], rows: [] }],
    })
    const b = deserialize(withBadTable)
    expect(b.dataImports).toEqual([]) // nothing survives readDataImports
    expect(b.hasRawDataImportSignal).toBe(true) // but the raw array still attempted a record

    // a plain document — no signal either way
    const plain = deserialize(doc([n('p', 'pool')], []))
    expect(plain.hasRawDataImportSignal).toBe(false)
  })

  // §DI-D8 review round 2 — `readDataImports` must enforce the SAME
  // SOURCE_ID_MAX_BYTES / SOURCE_KEY_MAX_BYTES ceilings `readParameterData`
  // already enforces on a Parameter's generating triple. Without this, an
  // over-limit id could survive in a `dataImports` table record while a
  // Parameter pointing at the SAME string gets it dropped — severing the
  // link. Boundary values must be kept on BOTH sides; one byte over must be
  // rejected on BOTH sides.
  describe('§DI-D8 — sourceTableId / sourceColumnId / sourceKey share Parameter\'s own length ceilings', () => {
    const tableWith = (over: Partial<ImportSourceTable> = {}): unknown => ({
      sourceTableId: 't1',
      label: 'T',
      columns: [
        { sourceColumnId: 'c1', role: 'foreignKey', header: 'ref' },
      ],
      rows: [{ sourceKey: 'r1', number: {}, label: {}, foreignKey: {} }],
      ...over,
    })

    it('sourceTableId — exactly SOURCE_ID_MAX_BYTES survives on BOTH sides; +1 byte is dropped on BOTH sides', () => {
      const ok = 'x'.repeat(SOURCE_ID_MAX_BYTES)
      const tooLong = 'x'.repeat(SOURCE_ID_MAX_BYTES + 1)

      expect(readDataImports([tableWith({ sourceTableId: ok })])).toHaveLength(1)
      expect(readDataImports([tableWith({ sourceTableId: tooLong })])).toHaveLength(0)

      const okParam = readParameterData({ label: 'x', value: 0, sourceTableId: ok })
      const tooLongParam = readParameterData({ label: 'x', value: 0, sourceTableId: tooLong })
      expect(okParam.ok && okParam.data.sourceTableId).toBe(ok)
      expect(tooLongParam.ok && tooLongParam.data.sourceTableId).toBeUndefined()
    })

    it('sourceColumnId — exactly SOURCE_ID_MAX_BYTES survives on BOTH sides; +1 byte is dropped on BOTH sides', () => {
      const ok = 'y'.repeat(SOURCE_ID_MAX_BYTES)
      const tooLong = 'y'.repeat(SOURCE_ID_MAX_BYTES + 1)

      const withOk = readDataImports([tableWith({ columns: [{ sourceColumnId: ok, role: 'key', header: 'k' }] })])
      const withTooLong = readDataImports([tableWith({ columns: [{ sourceColumnId: tooLong, role: 'key', header: 'k' }] })])
      expect(withOk[0]?.columns).toHaveLength(1)
      expect(withTooLong[0]?.columns ?? []).toHaveLength(0)

      const okParam = readParameterData({ label: 'x', value: 0, sourceColumnId: ok })
      const tooLongParam = readParameterData({ label: 'x', value: 0, sourceColumnId: tooLong })
      expect(okParam.ok && okParam.data.sourceColumnId).toBe(ok)
      expect(tooLongParam.ok && tooLongParam.data.sourceColumnId).toBeUndefined()
    })

    it('a row\'s sourceKey — exactly SOURCE_KEY_MAX_BYTES survives on BOTH sides; +1 byte is dropped on BOTH sides', () => {
      const ok = 'k'.repeat(SOURCE_KEY_MAX_BYTES)
      const tooLong = 'k'.repeat(SOURCE_KEY_MAX_BYTES + 1)

      const withOk = readDataImports([tableWith({ rows: [{ sourceKey: ok, number: {}, label: {}, foreignKey: {} }] })])
      const withTooLong = readDataImports([tableWith({ rows: [{ sourceKey: tooLong, number: {}, label: {}, foreignKey: {} }] })])
      expect(withOk[0]?.rows).toHaveLength(1)
      expect(withTooLong[0]?.rows).toHaveLength(0)

      const okParam = readParameterData({ label: 'x', value: 0, sourceKey: ok })
      const tooLongParam = readParameterData({ label: 'x', value: 0, sourceKey: tooLong })
      expect(okParam.ok && okParam.data.sourceKey).toBe(ok)
      expect(tooLongParam.ok && tooLongParam.data.sourceKey).toBeUndefined()
    })

    it('an FK-referenced sourceKey (the target row\'s key) shares the same SOURCE_KEY_MAX_BYTES ceiling', () => {
      const ok = 'k'.repeat(SOURCE_KEY_MAX_BYTES)
      const tooLong = 'k'.repeat(SOURCE_KEY_MAX_BYTES + 1)
      const withFk = (fkValue: string) =>
        tableWith({ rows: [{ sourceKey: 'r1', number: {}, label: {}, foreignKey: { c1: fkValue } }] })

      expect(readDataImports([withFk(ok)])[0]?.rows[0]?.foreignKey.c1).toBe(ok)
      expect(readDataImports([withFk(tooLong)])[0]?.rows[0]?.foreignKey).toEqual({})
    })

    it('ids/keys are EXCLUDED, never truncated — an over-limit value never appears in any shortened form', () => {
      const tooLong = 'z'.repeat(SOURCE_ID_MAX_BYTES + 1)
      const out = readDataImports([tableWith({ sourceTableId: tooLong })])
      expect(out).toHaveLength(0) // the whole table is gone, not present with a truncated id
    })
  })

  describe('saveToStorage / loadFromStorage carry dataImports', () => {
    class Mem {
      m = new Map<string, string>()
      getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
      setItem(k: string, v: string) { this.m.set(k, String(v)) }
      removeItem(k: string) { this.m.delete(k) }
      clear() { this.m.clear() }
      key(i: number) { return [...this.m.keys()][i] ?? null }
      get length() { return this.m.size }
    }
    beforeEach(() => vi.stubGlobal('localStorage', new Mem()))
    afterEach(() => vi.unstubAllGlobals())

    it('the current data-import records ride the autosave write atomically; an empty set writes no key', () => {
      const g = G()
      const table = T()
      saveToStorage({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [table] })
      expect(loadFromStorage()!.dataImports).toEqual([table])
      saveToStorage({ nodes: g.nodes, edges: g.edges, modelVersion: 1, dataImports: [] })
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).not.toHaveProperty('dataImports')
      expect(loadFromStorage()!.dataImports).toEqual([])
    })
  })
})
