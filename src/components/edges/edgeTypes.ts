import type { EdgeTypes } from '@xyflow/react'
import { LoopEdge, ReadOrStoredEdge } from './LoopEdge'

// React Flow's edge type map: an edge's `type` → the component that draws it. A module of its own so that
// LoopEdge.tsx exports only components (#712: a component file that also exports something else makes the dev
// server reload the whole page on an edit). One module-level object for the app's life: React Flow compares
// the map's components key by key and warns when one changes.
export const edgeTypes: EdgeTypes = {
  loop: LoopEdge,
  read: ReadOrStoredEdge,
}
