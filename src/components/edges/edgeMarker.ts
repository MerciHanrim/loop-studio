// docs/visual-language.md §VL6 — the ids of the shared direction markers EdgeMarkers.tsx draws and every
// LoopEdge references. A module of its own so that EdgeMarkers.tsx exports only components (#712).
export const EDGE_MARKER = {
  resource: 'loop-arrow-resource',
  state: 'loop-arrow-state',
  selected: 'loop-arrow-selected',
} as const
