import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LoopEdge, LoopNode, NodeKind } from '../model/types'
import { useFilterStore } from '../store/filterStore'
import { useFrameStore } from '../store/frameStore'
import { setEditGuard, useGraphStore } from '../store/graphStore'
import { useUiStore } from '../store/uiStore'
import { selectAllDrawn, selectAllKeyAction } from './selectAll'

// #937 (Lumi, 2026-12-15) — Edit ▸ Select all and Ctrl/Cmd+A on the canvas: every drawn node and connection,
// what the Filter hides left as it is, the frame selection kept, no history entry, the edit lock no bar; and the
// key's verdict by where it lands. This suite has no browser, so the key's targets and the document are stubs
// (the real page is covered by `e2e/select-all.spec.ts`).

const node = (id: string, kind: NodeKind, selected = false): LoopNode =>
  ({ id, type: kind, position: { x: 0, y: 0 }, selected, data: { kind, label: id } }) as LoopNode

const edge = (id: string, source: string, target: string, selected = false): LoopEdge =>
  ({ id, source, target, sourceHandle: 'out', targetHandle: 'in', type: 'loop', selected, data: { kind: 'resource', flow: '1' } }) as LoopEdge

const marked = () => {
  const g = useGraphStore.getState()
  return { nodes: g.nodes.filter((n) => n.selected).map((n) => n.id), edges: g.edges.filter((e) => e.selected).map((e) => e.id) }
}

beforeEach(() => {
  useFilterStore.getState().clear()
  useUiStore.setState({ refInsert: null })
  useFrameStore.setState({ selectedId: 'frame-1' })
  useGraphStore.setState({
    nodes: [node('s', 'source'), node('p', 'pool', true), node('d', 'drain')],
    edges: [edge('e1', 's', 'p'), edge('e2', 'p', 'd')],
    selectedNodeId: 'p',
    selectedEdgeId: null,
    past: [],
    future: [],
  })
})

afterEach(() => {
  setEditGuard(null)
  useFilterStore.getState().clear()
  useFrameStore.setState({ selectedId: null })
})

describe('#937 — selectAllDrawn', () => {
  it('selects every node and every connection, keeps the frame selection and makes no history entry', () => {
    expect(selectAllDrawn()).toBe(true)
    expect(marked()).toEqual({ nodes: ['s', 'p', 'd'], edges: ['e1', 'e2'] })
    expect(useFrameStore.getState().selectedId).toBe('frame-1')
    expect(useGraphStore.getState().past).toHaveLength(0)
  })

  it('leaves what the Filter hides as it is: a hidden node and its connections are not selected', () => {
    useFilterStore.getState().toggleNodeKind('drain')
    selectAllDrawn()
    expect(marked()).toEqual({ nodes: ['s', 'p'], edges: ['e1'] })
  })

  it('selects under the edit lock (a selection, not an edit)', () => {
    setEditGuard(() => true)
    expect(selectAllDrawn()).toBe(true)
    expect(marked()).toEqual({ nodes: ['s', 'p', 'd'], edges: ['e1', 'e2'] })
  })

  it('changes nothing with no drawn node', () => {
    useGraphStore.setState({ nodes: [], edges: [] })
    expect(selectAllDrawn()).toBe(false)
    useGraphStore.setState({ nodes: [node('d', 'drain')], edges: [] })
    useFilterStore.getState().toggleNodeKind('drain')
    expect(selectAllDrawn()).toBe(false)
    expect(marked()).toEqual({ nodes: [], edges: [] })
  })

  it('changes nothing while a Register reference pick holds the selection', () => {
    useUiStore.setState({ refInsert: { editingId: 'p', caretStart: 0, caretEnd: 0 } as never })
    expect(selectAllDrawn()).toBe(false)
    expect(marked()).toEqual({ nodes: ['p'], edges: [] })
  })
})

/** a target: its tag, and whether it sits in the canvas */
const target = (tagName: string, inCanvas: boolean, extra: Record<string, unknown> = {}) =>
  ({ tagName, isContentEditable: false, closest: (s: string) => (s === '.canvas' && inCanvas ? {} : null), ...extra }) as unknown as EventTarget

/** a document whose `querySelector` finds the listed selectors (a dialog, an open menu) */
const doc = (...present: string[]) =>
  ({ querySelector: (sel: string) => (sel.split(', ').some((s) => present.includes(s)) ? {} : null) }) as unknown as Document

const key = (over: Partial<KeyboardEvent> & { target: EventTarget }) =>
  ({ key: 'a', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 65, ...over }) as KeyboardEvent

describe('#937 — selectAllKeyAction', () => {
  const pane = target('DIV', true)
  const desk = { phone: false, doc: doc() }

  it('selects the model when the canvas has the keyboard, by Ctrl or Cmd, A or a', () => {
    expect(selectAllKeyAction(key({ target: pane }), desk)).toBe('model')
    expect(selectAllKeyAction(key({ target: pane, ctrlKey: false, metaKey: true }), desk)).toBe('model')
    expect(selectAllKeyAction(key({ target: pane, key: 'A' }), desk)).toBe('model')
  })

  it('leaves a text field to the browser, also inside a dialog', () => {
    expect(selectAllKeyAction(key({ target: target('INPUT', false, { type: 'text' }) }), desk)).toBe('field')
    expect(selectAllKeyAction(key({ target: target('TEXTAREA', false) }), { phone: false, doc: doc('[role="dialog"]') })).toBe('field')
    expect(selectAllKeyAction(key({ target: target('INPUT', false, { type: 'search' }) }), { phone: true })).toBe('field')
  })

  it('prevents the page select-all and selects nothing outside the canvas, with a dialog or a menu open, and on the phone', () => {
    expect(selectAllKeyAction(key({ target: target('BUTTON', false) }), desk)).toBe('none')
    expect(selectAllKeyAction(key({ target: target('BODY', false) }), desk)).toBe('none')
    expect(selectAllKeyAction(key({ target: target('INPUT', false, { type: 'checkbox' }) }), desk)).toBe('none')
    expect(selectAllKeyAction(key({ target: pane }), { phone: false, doc: doc('[role="dialog"]') })).toBe('none')
    expect(selectAllKeyAction(key({ target: pane }), { phone: false, doc: doc('[role="menu"]') })).toBe('none')
    expect(selectAllKeyAction(key({ target: pane }), { phone: true, doc: doc() })).toBe('none')
  })

  it('leaves AltGr / Alt, Shift, an IME composing, no modifier and other letters alone', () => {
    expect(selectAllKeyAction(key({ target: pane, altKey: true }), desk)).toBeNull()
    expect(selectAllKeyAction(key({ target: pane, shiftKey: true }), desk)).toBeNull()
    expect(selectAllKeyAction(key({ target: pane, isComposing: true }), desk)).toBeNull()
    expect(selectAllKeyAction(key({ target: pane, keyCode: 229 }), desk)).toBeNull()
    expect(selectAllKeyAction(key({ target: pane, ctrlKey: false }), desk)).toBeNull()
    expect(selectAllKeyAction(key({ target: pane, key: 'z' }), desk)).toBeNull()
  })
})
