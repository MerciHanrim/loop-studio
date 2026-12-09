import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import type { Viewport } from '@xyflow/react'
import { importDocumentText, openDocumentText } from './importAction'
import { useDataImportStore } from '../store/dataImportStore'
import { useGraphStore } from '../store/graphStore'
import { useProjectStore } from '../store/projectStore'
import { useReviewStore } from '../store/reviewStore'
import baseRevision from '../../examples/revision/base.revision.json'
import cleanProposal from '../../examples/revision/proposal.clean.json'
import workspaceFixture from '../../test/fixtures/workspace-v2-engine-revision-1.json'
import { overLimitDoc, overLimitDocText, parameterId, parameterName, tableId, tableName } from '../../test/over-limit.fixture'

// #627 — the file Import's one action, shared by the desktop's Toolbar and the phone's top bar: what each kind
// of file does, and that a file that cannot be opened is said and changes nothing.

const t = (key: string) => key
const graph = () => JSON.stringify({ nodes: useGraphStore.getState().nodes.map((n) => n.id), edges: useGraphStore.getState().edges.map((e) => e.id) })
let alert: Mock<(message: string) => void>
let setViewport: Mock<(viewport: Viewport, options: { duration: number }) => unknown>

beforeEach(() => {
  alert = vi.fn<(message: string) => void>()
  setViewport = vi.fn<(viewport: Viewport, options: { duration: number }) => unknown>()
  vi.stubGlobal('window', { alert })
  useReviewStore.getState().close()
  useProjectStore.getState().clear()
  useGraphStore.getState().newGraph()
  useGraphStore.getState().loadJSON(JSON.stringify({ schema: 'loop-studio/graph', version: 1, layoutVersion: 1, nodes: [{ id: 'x', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'X' } }], edges: [] }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('importDocumentText (#627)', () => {
  it('a proposal opens Review and changes nothing', async () => {
    const before = graph()
    await importDocumentText(JSON.stringify(cleanProposal), { setViewport, t })
    expect(useReviewStore.getState().pending).not.toBeNull()
    expect(graph()).toBe(before)
    expect(alert).not.toHaveBeenCalled()
    expect(setViewport).not.toHaveBeenCalled()
  })

  it('a revision loads and opens its project, with no alert', async () => {
    await importDocumentText(JSON.stringify(baseRevision), { setViewport, t })
    expect(useProjectStore.getState().open).toBeTruthy()
    expect(useReviewStore.getState().pending).toBeNull()
    expect(alert).not.toHaveBeenCalled()
  })

  it("a Workspace restores its view and alerts the Workspace's warnings in one alert", async () => {
    await importDocumentText(JSON.stringify(workspaceFixture), { setViewport, t })
    expect(setViewport).toHaveBeenCalledTimes(1)
    expect(setViewport.mock.calls[0][1]).toEqual({ duration: 0 })
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('a file that cannot be opened is said, and the open document is kept', async () => {
    const before = graph()
    await importDocumentText('{not json', { setViewport, t })
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert.mock.calls[0][0]).toBe('import.error.invalidJson')
    expect(graph()).toBe(before)
  })
})

// #823 — a file with more imported tables than a document keeps. It used to open with the first 64 and no word
// about the rest (a Graph, a Workspace, a revision and a proposal alike: one reader). Now it is asked about first.
describe('importDocumentText over the table limit (#823)', () => {
  const tables = () => useDataImportStore.getState().tables.length
  let confirm: Mock<(message: string) => boolean>
  const stub = (answer: boolean) => {
    confirm = vi.fn<(message: string) => boolean>(() => answer)
    vi.stubGlobal('window', { alert, confirm })
  }

  it('asked first, with the count and the names; No opens nothing', async () => {
    stub(false)
    const before = graph()
    await importDocumentText(overLimitDocText(65), { setViewport, t })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0]).toContain('65')
    expect(confirm.mock.calls[0][0]).toContain(tableName(65))
    expect(confirm.mock.calls[0][0]).toContain(parameterName(65))
    expect(graph()).toBe(before)
    expect(tables()).toBe(0)
    expect(alert).not.toHaveBeenCalled()
  })

  it('Yes opens it with the first 64 tables; the Parameter of the 65th keeps its value and its fields', async () => {
    stub(true)
    await importDocumentText(overLimitDocText(65), { setViewport, t })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(tables()).toBe(64)
    const p = useGraphStore.getState().nodes.find((n) => n.id === parameterId(65))!
    expect(p.data).toMatchObject({ value: 65, sourceTableId: tableId(65), sourceKey: 'a', sourceColumnId: 'srccol_n' })
  })

  it('a file inside the limit is not asked about', async () => {
    stub(false)
    await importDocumentText(overLimitDocText(64), { setViewport, t })
    expect(confirm).not.toHaveBeenCalled()
    expect(tables()).toBe(64)
  })

  it('a revision file and a proposal file are asked about the same way: No opens no project and no Review', async () => {
    stub(false)
    const before = graph()
    const tablesOf = overLimitDoc(65).dataImports
    await importDocumentText(JSON.stringify({ ...baseRevision, dataImports: tablesOf }), { setViewport, t })
    await importDocumentText(JSON.stringify({ ...cleanProposal, dataImports: tablesOf }), { setViewport, t })
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(useProjectStore.getState().open).toBeFalsy()
    expect(useReviewStore.getState().pending).toBeNull()
    expect(graph()).toBe(before)
    expect(alert).not.toHaveBeenCalled()
  })

  it('a file that cannot be opened is not asked about either: its reason is said, as before', async () => {
    stub(false)
    await importDocumentText('{not json', { setViewport, t })
    expect(confirm).not.toHaveBeenCalled()
    expect(alert).toHaveBeenCalledTimes(1)
  })
})

// #834 — opening a file on the desktop and the phone alike: a file that would replace a diagram holding the
// person's work is asked about first, and the file is read before anything is asked or changed, so a file
// that cannot be opened says why with no question, and a proposal opens Review with none.
describe('openDocumentText (#834)', () => {
  const twoPools = JSON.stringify({
    schema: 'loop-studio/graph',
    version: 1,
    layoutVersion: 1,
    nodes: ['a', 'b'].map((id, i) => ({ id, type: 'pool', position: { x: i * 160, y: 0 }, data: { kind: 'pool', label: id } })),
    edges: [],
  })
  const open = (text: string) => {
    const ask = vi.fn<(run: () => void) => void>()
    openDocumentText(text, { setViewport, t, ask })
    return ask
  }

  it('a file that would replace the work is asked about, and nothing changes until the answer runs it', async () => {
    const before = graph()
    const ask = open(twoPools)
    expect(ask).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(graph()).toBe(before)
    ask.mock.calls[0][0]()
    await vi.waitFor(() => expect(useGraphStore.getState().nodes.map((n) => n.id)).toEqual(['a', 'b']))
    expect(alert).not.toHaveBeenCalled()
  })

  it('a file that cannot be opened says why, with no question, and changes nothing', async () => {
    useProjectStore.setState({ activePlanId: 7 })
    const before = graph()
    for (const text of ['{not json', JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: 'none' })]) {
      alert.mockClear()
      const ask = open(text)
      expect(ask).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
      expect(graph()).toBe(before)
      expect(useProjectStore.getState().activePlanId).toBe(7)
    }
  })

  it('a proposal opens Review with no question and changes nothing', async () => {
    const before = graph()
    const ask = open(JSON.stringify(cleanProposal))
    expect(ask).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(useReviewStore.getState().pending).not.toBeNull())
    expect(graph()).toBe(before)
  })

  it('a file that names itself a proposal but would load as a document is asked about, as it replaces', () => {
    const broken = { ...cleanProposal, project: { ...cleanProposal.project, contentDigest: '0'.repeat(64) } }
    expect(open(JSON.stringify(broken))).toHaveBeenCalledTimes(1)
  })

  it('no question over an empty canvas or the untouched first-run sample', async () => {
    useGraphStore.getState().newGraph()
    expect(open(twoPools)).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(useGraphStore.getState().nodes.map((n) => n.id)).toEqual(['a', 'b']))
    useGraphStore.setState({ pristineSample: true })
    expect(open(twoPools)).not.toHaveBeenCalled()
  })
})
