import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalContent, digestOfCanonical } from '../src/model/revision'
import { useGraphStore } from '../src/store/graphStore'
import { useMcStore } from '../src/store/mcStore'
import { useProjectStore } from '../src/store/projectStore'
import { applyPendingProposal, classifyPendingProposal, routeImport } from '../src/store/revisionIO'
import { useSimStore } from '../src/store/simStore'

// #827 — a project revision and a proposal as v0.34.1 wrote them, through File >
// Export of the running app (the starting document, its first node dragged and
// selected, its first connection selected). The files are that build's own
// output and are never regenerated: they stand for every revision and proposal
// file written from v0.5.0 until the fix, which hold what the canvas wrote onto
// the nodes and connections. Read now, they give the same document and the same
// project, and nothing of the canvas state.

const DIR = resolve(import.meta.dirname, 'fixtures', 'revision-renderer-state-v0.34.1')
const REVISION = readFileSync(resolve(DIR, 'revision.json'), 'utf8')
const PROPOSAL = readFileSync(resolve(DIR, 'proposal.json'), 'utf8')

type FileNode = Record<string, unknown> & { id: string }
type FileEdge = Record<string, unknown> & { id: string }
type File = { nodes: FileNode[]; edges: FileEdge[]; project: { revisionId: string; projectId: string; contentDigest: string; role: string } }

const NODE_KEYS = ['id', 'type', 'position', 'data']
const EDGE_KEYS = ['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'type', 'data']
const CANVAS_KEYS = ['selected', 'dragging', 'measured']
/** an object's own fields of the document, whatever else it carries */
const fields = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]))

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemStorage())
  useMcStore.getState().clear()
  useGraphStore.getState().newGraph()
  useSimStore.getState().reset()
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
})

const live = () => useGraphStore.getState()
const canvasKeysOn = (list: readonly object[]) => list.flatMap((o) => Object.keys(o).filter((k) => CANVAS_KEYS.includes(k)))

describe('the fixtures really are files of before the fix', () => {
  it('carry the canvas state on their nodes and connections, and a digest that covers the document only', () => {
    for (const text of [REVISION, PROPOSAL]) {
      const f = JSON.parse(text) as File
      expect((f.project as unknown as { meta: { tool: string } }).meta.tool).toBe('loop-studio/0.34.1')
      expect(f.nodes.find((n) => n.id === 'sample-source')).toMatchObject({ selected: true, dragging: false, measured: { width: 56, height: 56 } })
      expect(f.nodes.every((n) => 'measured' in n)).toBe(true)
      expect(f.edges.find((e) => e.id === 'sample-e1')).toMatchObject({ selected: true })
      // the connections in the order the objects had in memory, not the document's
      expect(Object.keys(f.edges[1])).not.toEqual(EDGE_KEYS)
      expect(f.project.contentDigest).toBe(digestOfCanonical(canonicalContent({ nodes: f.nodes as never, edges: f.edges as never }, { modelVersion: 1 })))
    }
  })
})

describe('a revision file of before the fix', () => {
  it('opens as its project, with its digest verified and the document whole', async () => {
    const file = JSON.parse(REVISION) as File
    const r = await routeImport(REVISION)
    expect(r.kind).toBe('revision')
    if (r.kind !== 'revision') return
    expect(r.project.revisionId).toBe(file.project.revisionId)
    const open = useProjectStore.getState().open
    expect(open?.revisionId).toBe(file.project.revisionId)
    expect(open?.projectId).toBe(file.project.projectId)
    useProjectStore.getState().refreshDirty()
    expect(useProjectStore.getState().dirty).toBe(false)
    // every field of the document, as the file has it
    expect(live().nodes.map((n) => fields(n as never, NODE_KEYS))).toEqual(file.nodes.map((n) => fields(n, NODE_KEYS)))
    expect(live().edges.map((e) => fields(e as never, EDGE_KEYS))).toEqual(file.edges.map((e) => fields(e, EDGE_KEYS)))
  })

  it('brings no selection, drag flag or measured size into the open document', async () => {
    await routeImport(REVISION)
    expect(live().nodes).toHaveLength(3)
    expect(live().edges).toHaveLength(2)
    expect(canvasKeysOn(live().nodes)).toEqual([])
    expect(canvasKeysOn(live().edges)).toEqual([])
    expect(live().nodes.some((n) => n.selected)).toBe(false)
    expect(live().edges.some((e) => e.selected)).toBe(false)
  })

  it('is exported again under the same revision id and digest, with the document fields only', async () => {
    const file = JSON.parse(REVISION) as File
    await routeImport(REVISION)
    const plan = useProjectStore.getState().planRevision({ now: 'n' })
    if (!plan.ok) throw new Error('plan')
    const out = JSON.parse(plan.text) as File
    expect(out.project.revisionId).toBe(file.project.revisionId)
    expect(out.project.contentDigest).toBe(file.project.contentDigest)
    // written again by this build: `meta.tool` names it, every other project field is the file's
    type WithMeta = File['project'] & { meta: { tool: string } }
    const { meta: outMeta, ...outRest } = out.project as WithMeta
    const { meta: fileMeta, ...fileRest } = file.project as WithMeta
    expect(outRest).toEqual(fileRest)
    expect(outMeta).toEqual({ ...fileMeta, tool: `loop-studio/${__APP_VERSION__}` })
    for (const n of out.nodes) expect(Object.keys(n)).toEqual(NODE_KEYS)
    for (const e of out.edges) expect(Object.keys(e)).toEqual(EDGE_KEYS)
    expect(out.nodes).toEqual(file.nodes.map((n) => fields(n, NODE_KEYS)))
    expect(out.edges).toEqual(file.edges.map((e) => fields(e, EDGE_KEYS)))
    // and what is written now reads back as the same revision
    useGraphStore.getState().newGraph()
    useProjectStore.getState().clear()
    const again = await routeImport(plan.text)
    expect(again.kind).toBe('revision')
    expect(useProjectStore.getState().open?.revisionId).toBe(file.project.revisionId)
  })
})

describe('a proposal file of before the fix, onto the revision it was made from', () => {
  it('is reviewed as exactly its base, changes nothing until it is applied, and applies', async () => {
    const file = JSON.parse(PROPOSAL) as File
    await routeImport(REVISION)
    const before = { nodes: live().nodes, edges: live().edges, revisionId: useProjectStore.getState().open?.revisionId }
    const r = await routeImport(PROPOSAL)
    expect(r.kind).toBe('proposal')
    if (r.kind !== 'proposal') return
    expect(r.sameProject).toBe(true)
    expect(classifyPendingProposal(r)).toEqual({ ok: true, classification: 'exact' })
    // Review is not Apply
    expect(live().nodes).toBe(before.nodes)
    expect(live().edges).toBe(before.edges)
    expect(useProjectStore.getState().open?.revisionId).toBe(before.revisionId)

    // #872: the proposal is its base, so on that base a whole Apply changes nothing and is refused
    expect(applyPendingProposal(r)).toEqual({ ok: false, reason: 'no-effective-change' })
    expect(live().nodes).toBe(before.nodes)
    expect(useProjectStore.getState().open?.revisionId).toBe(before.revisionId)

    // once the open document differs, the Apply lands the proposed document, whole
    useGraphStore.getState().updateNodeData(live().nodes[0].id, { label: 'Mine' })
    const applied = applyPendingProposal(r, { confirmed: true })
    expect(applied.ok).toBe(true)
    const open = useProjectStore.getState().open
    expect(open?.revisionId).not.toBe(before.revisionId)
    expect(open?.parentId).toBe(before.revisionId)
    expect(open?.appliedProposal?.proposalId).toBe(file.project.revisionId)
    // the proposed document, whole, and none of the proposer's canvas state
    expect(live().nodes.map((n) => fields(n as never, NODE_KEYS))).toEqual(file.nodes.map((n) => fields(n, NODE_KEYS)))
    expect(live().edges.map((e) => fields(e as never, EDGE_KEYS))).toEqual(file.edges.map((e) => fields(e, EDGE_KEYS)))
    expect(canvasKeysOn(live().nodes)).toEqual([])
    expect(canvasKeysOn(live().edges)).toEqual([])
    expect(useGraphStore.getState().selectedNodeId).toBeNull()
    expect(useGraphStore.getState().selectedEdgeId).toBeNull()
  })
})
