import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import './simStore'
import './editPolicy'
import enCatalog from '../i18n/locales/en'
import koCatalog from '../i18n/locales/ko'
import type { MessageCatalog } from '../i18n/locales/en'
import { useI18n } from '../i18n/store'
import { ensureTemplateLabelDict } from '../i18n/templateLabels/dicts'
import { loadTemplate } from '../components/templateActions'
import { useGraphStore } from './graphStore'
import { useFrameStore } from './frameStore'
import { useProjectStore } from './projectStore'
import { classifyPendingProposal, openPendingProposalAsDocument, routeImport } from './revisionIO'
import { useUiStore } from './uiStore'

// #858 (docs/template-label-overlay.md §TLO11 / §TLO12) — while a Project revision or proposal header is open,
// a UI-language switch keeps the document's official Template strings as they are: the live node labels, frame
// titles, table names and phase names, and every undo / redo entry. The revision content does not move, so the
// header stays clean, Make a proposal is allowed and an unchanged proposal stays `exact`. Dirty or clean alike;
// closing the header relabels nothing; the next switch after it follows §TLO11 again.

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  get length() { return this.m.size }
}

const activate = (code: string, catalog: MessageCatalog) => useI18n.setState({ activeLocale: code, activeCatalog: catalog, requestedLocale: code })

/** everything a switch could move: the live content, both history stacks, and the header's flag */
const doc = () => {
  const g = useGraphStore.getState()
  return JSON.stringify({
    nodes: g.nodes.map((n) => [n.id, n.data.label]),
    frames: useFrameStore.getState().frames.map((f) => [f.id, f.label]),
    timetables: g.timetables.map((t) => [t.id, t.label]),
    phases: g.phases.map((p) => [p.id, p.label]),
    past: g.past.map((h) => h.nodes.map((n) => n.data.label)),
    future: g.future.map((h) => h.nodes.map((n) => n.data.label)),
  })
}
const settle = () => vi.advanceTimersByTime(1000) // the dirty refresh is debounced 250 ms

function exportedTemplate(id: string): string {
  loadTemplate(id)
  useUiStore.getState().setCanvasLocked(false)
  const plan = useProjectStore.getState().planRevision({})
  if (!plan.ok) throw new Error('plan')
  useProjectStore.getState().commitRevisionExport(plan.plan)
  const p0 = useProjectStore.getState().planProposal({})
  if (!('text' in p0) || !p0.ok) throw new Error('p0')
  settle()
  return p0.text
}

beforeAll(async () => {
  await ensureTemplateLabelDict('ko')
})
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemStorage())
  vi.useFakeTimers()
  activate('en', enCatalog)
  useUiStore.getState().setCanvasLocked(false)
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
})
afterEach(() => {
  useProjectStore.setState({ open: null, dirty: false, activePlanId: null })
  activate('en', enCatalog)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('#858 — a language switch with a Project header open', () => {
  it.each(['gacha-general', 'coffee-roasting-batch'])('%s, exported in English: the switch keeps the document, the header stays clean, the proposal stays exact', async (id) => {
    const p0 = exportedTemplate(id)
    const before = doc()
    expect(useProjectStore.getState().dirty).toBe(false)
    activate('ko', koCatalog)
    settle()
    expect(doc()).toBe(before)
    expect(useProjectStore.getState().dirty).toBe(false)
    expect(useProjectStore.getState().planProposal({}).ok).toBe(true)
    const r = await routeImport(p0)
    if (r.kind !== 'proposal') throw new Error('route ' + r.kind)
    expect(classifyPendingProposal(r)).toEqual({ ok: true, classification: 'exact' })
  })

  it('a dirty document: content, history and the flag are the same before and after the switch', () => {
    exportedTemplate('gacha-general')
    const first = useGraphStore.getState().nodes[0]
    useGraphStore.getState().updateNodeData(first.id, { label: 'edited' })
    const official = useGraphStore.getState().nodes[1].data.label
    settle()
    expect(useProjectStore.getState().dirty).toBe(true)
    expect(useGraphStore.getState().past.length).toBeGreaterThan(0)
    const before = doc()
    activate('ko', koCatalog)
    settle()
    expect(doc()).toBe(before)
    expect(useGraphStore.getState().nodes[1].data.label).toBe(official) // an official string, held
    expect(useProjectStore.getState().dirty).toBe(true)
  })

  it('a proposal opened as a document (role "proposal") is held the same way', async () => {
    const p0 = exportedTemplate('gacha-general')
    const r = await routeImport(p0)
    if (r.kind !== 'proposal') throw new Error('route ' + r.kind)
    openPendingProposalAsDocument(r)
    settle()
    expect(useProjectStore.getState().open?.role).toBe('proposal')
    const before = doc()
    const dirty = useProjectStore.getState().dirty
    activate('ko', koCatalog)
    settle()
    expect(doc()).toBe(before)
    expect(useProjectStore.getState().dirty).toBe(dirty)
  })

  it('closing the header relabels nothing; the next switch follows §TLO11 again', () => {
    exportedTemplate('gacha-general')
    const english = useGraphStore.getState().nodes[0].data.label
    activate('ko', koCatalog)
    useProjectStore.getState().clear()
    settle()
    expect(useGraphStore.getState().nodes[0].data.label).toBe(english) // closing: no relabel
    activate('en', enCatalog)
    activate('ko', koCatalog)
    expect(useGraphStore.getState().nodes[0].data.label).not.toBe(english) // no header: the switch relabels
  })

  it('control: with no header open, the switch relabels as before', () => {
    loadTemplate('gacha-general')
    const english = useGraphStore.getState().nodes[0].data.label
    activate('ko', koCatalog)
    expect(useGraphStore.getState().nodes[0].data.label).not.toBe(english)
  })
})
