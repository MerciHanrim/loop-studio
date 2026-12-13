import { create } from 'zustand'
import { isEditBlocked, setFrameHistorySidecar, useGraphStore } from './graphStore'
import { type SavedFrame } from '../model/serialize'
import { bootRecord } from './bootRecord'

// docs/large-graph-readability.md §LGR6 — group frames.
// A frame is a labelled rectangle drawn BEHIND the nodes:
//   - it STORES no membership (LGR-D9 / §LGR6.5, SEMANTICS-R5.md R5-D3):
//     `{ id, n, label, rect, color? }` only. Moving a node never changes a
//     frame. A frame DRAG carries what is fully inside it at that moment — a
//     rule DERIVED from geometry by `frameMoveGesture.ts`, never a field here;
//   - it survives sim Reset and "Reset view".
//
// LGR Slice 5 (`SEMANTICS-R5.md` / `docs/large-graph-readability-saved-frames.md`)
// — a MANUAL frame's `id` / `label` / `rect` / `color` is now DOCUMENT CONTENT:
//   - it round-trips reload / Import·Export / Share / Workspace / a Project
//     revision as `loop-revision/5` **cosmetic** content;
//   - every create / rename / resize / recolour / delete / `Clear all` is ONE
//     graph undo entry at the §SF11.1 granularity (Option A). `Suggest` /
//     `Dismiss` / `Clear suggested` on a *pure* auto frame stay session-only
//     and are NOT undo entries (that is `autoFrameStore`).
// The `rect` is in FLOW coordinates so the frame stays put under pan / zoom.
//
// docs/large-graph-readability-frame-colour.md (§FC) — a MANUAL frame may carry
// an optional accent `color` from a fixed 5-entry preset palette (absent =
// neutral). A pure auto frame never holds a `color`; an accent picked on an
// auto frame is chosen only at the moment it is promoted (§AF5 R5).

export type FrameRect = { x: number; y: number; w: number; h: number }

/** §FC1 — the preset accent palette (kept in sync with `SF_FRAME_COLORS`). */
export type FrameColor = 'slate' | 'sage' | 'gold' | 'violet' | 'rose'
export const FRAME_COLORS: readonly FrameColor[] = ['slate', 'sage', 'gold', 'violet', 'rose']

export type Frame = {
  id: string
  /** the frame's 1-based place among the manual frames — drives the default label
   *  `Group N` / `그룹 N`. NOT serialized. #877 (reviewer's decision, 2026-12-13): it is the
   *  position, always — kept equal to the array index + 1 by every change, so a delete renumbers
   *  the frames after it at once and an undo, a redo or a reload shows the same names. */
  n: number
  label: string
  rect: FrameRect
  /** §FC — optional preset accent. Absent ⇒ neutral. */
  color?: FrameColor
}

type FrameStore = {
  frames: Frame[]
  toolArmed: boolean
  selectedId: string | null
  nextN: number

  armTool: () => void
  disarmTool: () => void
  selectFrame: (id: string | null) => void
  /** create a frame from a validated flow rect. One undo entry (`frame:add`);
   *  disarms the tool. Returns the new id. */
  addFrame: (rect: FrameRect) => string
  /** §AF5 R5 — promote a suggested (auto) frame to a MANUAL frame, keeping its
   *  label + rect (+ an accent if the promotion was a colour pick). ONE undo
   *  entry that bundles the promotion and its first edit
   *  (§SF11.1); the caller drops the auto frame from `autoFrameStore` — that is
   *  NOT on the undo stack, so undoing a promote removes only the manual frame
   *  and never revives the suggestion (§SF11.2). Returns the new id. */
  adoptFrame: (rect: FrameRect, label: string, color?: FrameColor) => string
  /** commit a rename. ONE undo entry; no-op if unchanged. */
  renameFrame: (id: string, label: string) => void
  /** §FC — set / change / clear (`null`) a frame's accent. ONE undo entry; no-op if it already holds that colour. */
  setFrameColor: (id: string, color: FrameColor | null) => void
  /** delete one frame. ONE undo entry. */
  removeFrame: (id: string) => void

  /** §SF11.1 "Move" — the move / resize gesture TRANSACTION writes rects here
   *  WITHOUT an undo entry; the transaction owner (`FrameLayer`) pushes ONE
   *  entry via `graphStore.pushGestureEntry` when the gesture ends moved, or
   *  writes the origin rects back on a cancel. Unknown ids ignored; an
   *  unchanged rect is a no-op; autosave scheduled when anything changed. */
  setRectsSilently: (rects: Readonly<Record<string, FrameRect>>) => void
  /** §AF5 R5 inside a gesture transaction — promote WITHOUT an undo entry (the
   *  transaction's single entry covers the new frame AND the carried nodes).
   *  `adoptFrame` is this plus its own entry. Returns the new id. */
  adoptFrameSilently: (rect: FrameRect, label: string, color?: FrameColor) => string
  /** remove EVERY manual frame in ONE atomic undo entry — one `Ctrl+Z` brings them all back together (§SF11.1). */
  clearFrames: () => void

  /** LGR Slice 5 — replace the whole set from a document's saved frames (or
   *  `[]`). Re-derives `n` from array order (§SF6). NOT an undo entry — the
   *  caller (`graphStore.loadDoc` / undo·redo) owns the history boundary. */
  loadFrames: (saved: readonly SavedFrame[] | null) => void
  /** #877 — an undo / redo restoring the frames of a history entry. Not a document load: the
   *  frames and their numbers are set as `loadFrames` sets them, but the selected frame stays
   *  selected when a frame with its id is in the restored set (and is let go when it is not).
   *  The armed Frame tool is turned off, as before. NOT an undo entry. */
  restoreFrames: (saved: readonly SavedFrame[] | null) => void
  /** docs/template-label-overlay.md §TLO12 — rewrite ONLY the `label` of the
   *  frames whose id is a key in `titles`, in place. NOT an undo entry, NO
   *  autosave schedule (the locale-switch subscription in `graphStore` owns the
   *  persist decision), and `selectedId` / `toolArmed` / `nextN` / `n` / `rect`
   *  / `color` are untouched. No-op (same `frames` ref) when nothing matches or
   *  every match already holds its target title. */
  relabelTitles: (titles: Readonly<Record<string, string>>) => void
  /** LGR Slice 5 — the wire-shaped snapshot for `serialize` / autosave / the
   *  undo sidecar. `SavedFrame[]` — `id / label / rect / color?`, no `n`. */
  snapshot: () => SavedFrame[]
}

let seq = 0
const newId = (): string => `frame_${Date.now().toString(36)}_${(seq++).toString(36)}`
const rectEq = (a: FrameRect, b: FrameRect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** push ONE graph undo entry for the DISCRETE frame op about to happen (§SF11.1)
 *  — an empty tag never coalesces, so two frame ops in a row are two entries.
 *  The entry's node/edge snapshot is the current graph; its sidecar carries the
 *  PRE-mutation frames (read back by an undo). */
const beginUndo = () => useGraphStore.getState().commitHistory('')
/** #877 — the shown number is the position: `n` = index + 1 */
const numbered = (frames: readonly Frame[]): Frame[] => frames.map((f, i) => (f.n === i + 1 ? f : { ...f, n: i + 1 }))
/** the saved form back into store frames, numbered by position (§SF6) */
const fromSaved = (saved: readonly SavedFrame[] | null): Frame[] =>
  (Array.isArray(saved) ? saved : []).map((f, i) => {
    const base: Frame = { id: f.id, n: i + 1, label: f.label, rect: { ...f.rect } }
    if (f.color) base.color = f.color as FrameColor
    return base
  })
/** schedule the autosave write so a frame-only change is not lost (§SF5). */
const afterChange = () => useGraphStore.getState().notifyFrameChange()

export const useFrameStore = create<FrameStore>((set, get) => ({
  frames: [],
  toolArmed: false,
  selectedId: null,
  nextN: 1,

  armTool: () => set({ toolArmed: true }),
  disarmTool: () => set((s) => (s.toolArmed ? { toolArmed: false } : s)),
  selectFrame: (id) => set((s) => (s.selectedId === id ? s : { selectedId: id })),

  addFrame: (rect) => {
    if (isEditBlocked()) return '' // #334 — a saved frame is document content
    beginUndo()
    const id = newId()
    const n = get().frames.length + 1 // #877 — the position
    set((s) => ({
      frames: [...s.frames, { id, n, label: '', rect }],
      nextN: n + 1,
      toolArmed: false,
      selectedId: id,
    }))
    afterChange()
    return id
  },

  adoptFrame: (rect, label, color) => {
    if (isEditBlocked()) return '' // #334 — a saved frame is document content
    beginUndo()
    return get().adoptFrameSilently(rect, label, color)
  },

  adoptFrameSilently: (rect, label, color) => {
    if (isEditBlocked()) return '' // #334 — a saved frame is document content
    const id = newId()
    const n = get().frames.length + 1 // #877 — the position
    const r = { ...rect }
    set((s) => ({
      frames: [...s.frames, color ? { id, n, label, rect: r, color } : { id, n, label, rect: r }],
      nextN: n + 1,
      selectedId: id,
    }))
    afterChange()
    return id
  },

  setRectsSilently: (rects) => {
    if (isEditBlocked()) return // #334 — a saved frame is document content
    let changed = false
    const next = get().frames.map((f) => {
      const r = rects[f.id]
      if (!r || rectEq(f.rect, r)) return f
      changed = true
      return { ...f, rect: { x: r.x, y: r.y, w: r.w, h: r.h } }
    })
    if (!changed) return
    set({ frames: next })
    afterChange()
  },

  renameFrame: (id, label) => {
    if (isEditBlocked()) return // #334 — a saved frame is document content
    const f = get().frames.find((x) => x.id === id)
    if (!f || f.label === label) return
    beginUndo()
    set((s) => ({ frames: s.frames.map((x) => (x.id === id ? { ...x, label } : x)) }))
    afterChange()
  },

  setFrameColor: (id, color) => {
    if (isEditBlocked()) return // #334 — a saved frame is document content
    const f = get().frames.find((x) => x.id === id)
    if (!f) return
    if (color === null ? f.color === undefined : f.color === color) return // no-op ⇒ no entry
    beginUndo()
    set((s) => ({
      frames: s.frames.map((x) => {
        if (x.id !== id) return x
        if (color === null) {
          const { color: _drop, ...rest } = x
          return rest
        }
        return { ...x, color }
      }),
    }))
    afterChange()
  },

  removeFrame: (id) => {
    if (isEditBlocked()) return // #334 — a saved frame is document content
    if (!get().frames.some((f) => f.id === id)) return
    beginUndo()
    set((s) => {
      // #877 — the frames after the removed one move up one place, and so does their number
      const frames = numbered(s.frames.filter((f) => f.id !== id))
      return { frames, nextN: frames.length + 1, selectedId: s.selectedId === id ? null : s.selectedId }
    })
    afterChange()
  },

  clearFrames: () => {
    if (isEditBlocked()) return // #334 — a saved frame is document content
    if (get().frames.length === 0 && get().nextN === 1 && get().selectedId === null) return
    beginUndo() // ONE atomic entry for the whole clear (§SF11.1)
    set({ frames: [], nextN: 1, selectedId: null })
    afterChange()
  },

  // docs/template-label-overlay.md §TLO12 — locale-switch title remap. Label
  // only; leaves selection / tool / ordinal / geometry / colour alone; no undo
  // entry, no autosave (the graphStore subscription persists once if needed).
  relabelTitles: (titles) => {
    let changed = false
    const next = get().frames.map((f) => {
      const want = titles[f.id]
      if (want === undefined || want === f.label) return f
      changed = true
      return { ...f, label: want }
    })
    if (changed) set({ frames: next })
  },

  // ── LGR Slice 5 — document load / undo sidecar (NO history of their own) ──
  loadFrames: (saved) => {
    const frames = fromSaved(saved)
    set({ frames, nextN: frames.length + 1, selectedId: null, toolArmed: false })
  },

  // #877 (reviewer's decision, 2026-12-13) — an undo / redo is not a document load: the
  // selected frame stays selected when its id is in the restored set
  restoreFrames: (saved) => {
    const frames = fromSaved(saved)
    const sel = get().selectedId
    set({ frames, nextN: frames.length + 1, selectedId: sel !== null && frames.some((f) => f.id === sel) ? sel : null, toolArmed: false })
  },

  snapshot: () => snapshotFrames(get().frames),
}))

/** the saved form of a frames array — what `snapshot()` returns for the store's
 *  own; Review passes the frames it subscribed to (#625 item 5) */
export function snapshotFrames(frames: readonly Frame[]): SavedFrame[] {
  return frames.map((f) =>
    f.color ? { id: f.id, label: f.label, rect: { ...f.rect }, color: f.color } : { id: f.id, label: f.label, rect: { ...f.rect } },
  )
}

/** True when at least one frame exists (drives "Clear frames" enabled state). */
export const hasFrames = (s: FrameStore): boolean => s.frames.length > 0

// LGR Slice 5 (§SF11) — register the saved-frames undo sidecar: `graphStore`
// captures `snapshot()` into every history entry and calls `loadFrames()` on an
// undo / redo (and on `loadDoc` / `loadGraph` / `newGraph`), so one graph
// undo / redo — and every document load — restores the graph AND its saved
// frames together, with no separate frame history entry.
setFrameHistorySidecar({
  get: () => useFrameStore.getState().snapshot(),
  set: (snap) => useFrameStore.getState().loadFrames(snap as SavedFrame[] | null),
  // #877 — the undo / redo restore keeps a surviving frame's selection
  restore: (snap) => useFrameStore.getState().restoreFrames(snap as SavedFrame[] | null),
  // §TLO12 — label-only retitle for a locale switch (no undo entry / autosave).
  relabel: (titles) => useFrameStore.getState().relabelTitles(titles),
})

// Cold boot — `graphStore` seeds nodes/edges from the autosave record before
// this module registers the sidecar; seed the saved frames from the same
// record here so a plain reload restores them (§SF5 / §SF6).
try {
  const booted = bootRecord() // #637 — the record graphStore already read
  if (booted?.frames?.length) useFrameStore.getState().loadFrames(booted.frames)
} catch {
  /* no storage / bad record — start with no frames */
}
