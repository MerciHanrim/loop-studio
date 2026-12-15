import { useGraphStore } from '../store/graphStore'
import { useUiStore } from '../store/uiStore'
import { isCanvasFocus, isModalOpen, isTextEntryTarget } from '../ui/keyboardTarget'
import { currentHidden, drawnEdges } from './filterSet'

// #937 (Lumi, 2026-12-15, D1–D4) — select all. Edit ▸ Select all and Ctrl/Cmd+A on the canvas run the same
// selection: every node and every connection the canvas draws, as a box over the whole model gives (React Flow
// selects each connection that touches a selected node, so with every node selected that is every drawn connection).
// What the Filter hides is left as it is, as for the Delete key (#854), and so is the frame selection, which a box
// does not touch either. A selection is not an edit: no history entry, and the edit lock lets it through (the store
// passes `select` changes, §LGR12.3). The marks go through the store's `select` changes, as `selectOnly` does, so
// the canvas reports the new selection to the Inspector the way a box does.

/** the drawn nodes and connections, by id */
function drawn(): { nodes: Set<string>; edges: Set<string> } {
  const g = useGraphStore.getState()
  const hidden = currentHidden()
  return {
    nodes: new Set(g.nodes.filter((n) => !hidden?.nodes.has(n.id)).map((n) => n.id)),
    edges: new Set(drawnEdges(g.edges, hidden).map((e) => e.id)),
  }
}

/** Select every drawn node and connection. Nothing happens with no drawn node, or while a Register's reference
 *  pick (§RXA8) holds the selection still. Returns whether anything was selected. */
export function selectAllDrawn(): boolean {
  if (useUiStore.getState().refInsert) return false
  const want = drawn()
  if (want.nodes.size === 0) return false
  const g = useGraphStore.getState()
  const nodeChanges = g.nodes
    .filter((n) => want.nodes.has(n.id) && !n.selected)
    .map((n) => ({ id: n.id, type: 'select' as const, selected: true }))
  if (nodeChanges.length) g.onNodesChange(nodeChanges)
  const edgeChanges = useGraphStore
    .getState()
    .edges.filter((x) => want.edges.has(x.id) && !x.selected)
    .map((x) => ({ id: x.id, type: 'select' as const, selected: true }))
  if (edgeChanges.length) g.onEdgesChange(edgeChanges)
  return true
}

/** an open menu (the menu bar's, a canvas context menu, a panel's): Ctrl/Cmd+A selects nothing behind it */
const OPEN_MENU = '[role="menu"]'

/** What Ctrl/Cmd+A does, by where the key lands (D1). `'field'`: a text field, left to the browser (the field's
 *  own text). `'model'`: the canvas has the keyboard, select every drawn node and connection. `'none'`: anywhere
 *  else (a dialog, an open menu, the tool row, a panel, no control at all) the page's select-all is prevented
 *  and nothing is selected. `null`: not the key (no Ctrl / Cmd, AltGr or Alt, Shift, an IME composing, another
 *  letter), left alone. */
export function selectAllKeyAction(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'target'>,
  opts: { phone: boolean; doc?: Document },
): 'field' | 'model' | 'none' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return null
  if (e.isComposing || e.keyCode === 229) return null
  if (e.key.toLowerCase() !== 'a') return null
  if (isTextEntryTarget(e.target)) return 'field'
  const doc = opts.doc ?? document
  if (opts.phone || isModalOpen(doc) || doc.querySelector(OPEN_MENU) !== null || !isCanvasFocus(e.target)) return 'none'
  return 'model'
}
