import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import type { Viewport } from '@xyflow/react'
import { importDocumentText } from './importAction'
import { useGraphStore } from '../store/graphStore'
import { useProjectStore } from '../store/projectStore'
import { useReviewStore } from '../store/reviewStore'
import baseRevision from '../../examples/revision/base.revision.json'
import cleanProposal from '../../examples/revision/proposal.clean.json'
import workspaceFixture from '../../test/fixtures/workspace-v2-engine-revision-1.json'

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
