import { create } from 'zustand'
import { useMcStore } from './mcStore'
import { storagePort, type StorageKey } from '../storage/storagePort'
import type { ConnectKind, ConnectVerdict } from '../model/connectKind'
import { readNodeStructureFrom } from '../components/nodes/nodeBox'

// docs/mobile.md §MV5 / §MV-D11 / §MV-D14 — the one open overlay in the mobile
// View/Run layout. Exactly one of these is visible at a time; opening any of
// them closes whichever other one was open AND dismisses the Monte-Carlo dialog
// (which keeps its own `dialogOpen` in mcStore). The reverse — the MC dialog
// opening closes the sheet — is wired by an effect in the mobile chrome.
//
// The PWA update bar is deliberately NOT in this set (§MV8a): a pending update
// is orthogonal to viewing a diagram.

export type Overlay =
  | 'none'
  | 'more'
  | 'timeline'
  | 'share'
  | 'templates'
  | 'export'
  | 'help' // docs/guided-tour.md §GT7 — the mobile Help sub-sheet
  | 'filter' // docs/large-graph-readability.md §LGR9 — the mobile Filters sub-sheet
  | 'speed' // docs/mobile.md §MV4 — the mobile Playback speed sub-sheet (issue #330 PR 3)
  | 'inspector' // Slice 3

type UiState = {
  overlay: Overlay
  openOverlay: (o: Exclude<Overlay, 'none'>) => void
  closeOverlay: (only?: Overlay) => void
  toggleOverlay: (o: Exclude<Overlay, 'none'>) => void

  /**
   * Canvas EDIT lock (docs/mobile.md §MV3a shape, on desktop). Locked ⇒ no
   * user edit of the document at all (docs/canvas-edit-lock.md §1) — but
   * selection, the read-only Inspector, pan / zoom, the Timeline,
   * export and the simulation all still work. UI-only: never the GraphDoc, the
   * `loop-revision/*` digest, undo, or `simulationRev`. Every document
   * boundary (New, a Template, a file, a share link — issue #334,
   * docs/canvas-edit-lock.md) sets it to the new document's
   * `recommendedRunConfig.canvasLocked === true`, once, as part of the swap; the
   * Controls lock toggle flips it. While on, `editPolicy.ts` refuses every user
   * edit at the stores as well as in the UI. Also persisted to `localStorage`
   * (`CANVAS_LOCKED_KEY`, the same pattern as `focusMode`) so a plain refresh
   * or a PWA update-and-reload preserves whatever lock state was in effect —
   * it is a safety guard against accidental edits, so a reload the user did
   * not ask to make must never silently drop it. Still never part of the
   * GraphDoc/export/digest; a fresh Template open always re-seeds it from that
   * Template's own `recommendedRunConfig.canvasLocked` regardless of what was
   * persisted.
   */
  canvasLocked: boolean
  setCanvasLocked: (v: boolean) => void
  toggleCanvasLocked: () => void

  /**
   * docs/large-graph-readability.md §LGR2 — the selection-driven focus view.
   * A **global UI preference** (persisted like theme / locale, one
   * `localStorage` key — never per graph), default **off**. When on, selecting
   * a node dims everything outside its 1-hop drawn-edge focus set (§LGR2.2).
   * UI-only: never the GraphDoc, the `loop-revision/*` digest, undo, the
   * viewport, `SimState`, or node z-order (§LGR8).
   */
  focusMode: boolean
  /** TEST HOOK (#643) — the app's control is `toggleFocusMode`. A test sets
   *  the mode to a known value (through the dev bridge in e2e); the same
   *  storage write as the toggle, and no change when it already holds it. */
  setFocusMode: (v: boolean) => void
  toggleFocusMode: () => void

  /**
   * docs/large-graph-readability.md §LGR3.2 / §LGR3.4 — the transient-filter
   * panel's open/closed state. A **global UI preference** (its own
   * `localStorage` key, like `focusMode`), default **closed**. The filter
   * *selections* are separate ephemeral state (`filterStore`), never persisted.
   */
  filterPanelOpen: boolean
  setFilterPanelOpen: (v: boolean) => void
  toggleFilterPanel: () => void

  /**
   * docs/large-graph-readability.md §LGR6-cues / LGR-D7 — the opt-in Activity
   * overlay's ON/OFF. A **global UI preference** (its own `localStorage` key,
   * like `focusMode`), **default off**. The accumulated tint itself lives in
   * `simStore.activitySteps` and is never persisted (§LGR3.4).
   */
  activityOverlay: boolean
  /** TEST HOOK (#643) — the app's control is `toggleActivityOverlay`. A test
   *  sets the overlay to a known value (through the dev bridge in e2e); the
   *  same storage write as the toggle, and no change when it already holds it. */
  setActivityOverlay: (v: boolean) => void
  toggleActivityOverlay: () => void

  /**
   * docs/module-system.md §MS5 — the Inputs / Summary panels' collapsed state
   * (desktop right column, above the Inspector). Two **global UI preferences**
   * (own `localStorage` keys, like `filterPanelOpen`), default **open**. The
   * panels themselves are pure reads of the live `parameter` / `register`
   * nodes — no persistence, no file, no digest (§MS5.3).
   */
  inputsPanelOpen: boolean
  toggleInputsPanel: () => void
  summaryPanelOpen: boolean
  toggleSummaryPanel: () => void
  /** loop-model/3 — the Kinds panel (SEMANTICS-M3.md), same persistence */
  kindsPanelOpen: boolean
  toggleKindsPanel: () => void

  /**
   * docs/dense-graph-pan.md — the desktop Pan mode. While on, a left-drag
   * anywhere on the canvas (over nodes / edges / frames) pans and node
   * dragging / edge authoring are suppressed; a short click still selects.
   * **Sticky within a session but NOT persisted** — no `localStorage`, nothing
   * in the GraphDoc; every fresh load starts in edit mode. Independent of
   * Focus / Filter / frames / Activity overlay / selection / undo / every
   * digest. On mobile the equivalent behaviour is always on (view / run only),
   * so this flag is desktop-only.
   */
  panMode: boolean
  setPanMode: (v: boolean) => void
  togglePanMode: () => void

  /**
   * docs/data-import.md §DI17 — the batch the LAST spreadsheet import created
   * this session, for the one-shot `import-first-commit` canvas hint. Set by
   * the wizard right after a successful commit, cleared when the wizard opens
   * again (so the hint's own trigger goes false and it retires). Session-only:
   * never serialized, digested, undone, or seen by the engine.
   */
  lastImportBatch: { count: number; firstId: string; tables: string[] } | null
  setLastImportBatch: (v: { count: number; firstId: string; tables: string[] } | null) => void

  /**
   * docs/large-graph-readability.md §LGR12 — the one-shot **region select**
   * tool. Armed ⇒ a pane drag rubber-bands a selection box instead of panning;
   * releasing it confirms the selection and disarms. Session-only, never
   * persisted, never in the GraphDoc / undo, and **desktop only** (the mobile
   * pan surface owns the drag gesture, exactly as for the Frame tool).
   * Mutually exclusive with the Frame tool and Pan mode — see `Canvas.tsx`.
   */
  regionSelectArmed: boolean
  setRegionSelectArmed: (v: boolean) => void

  /**
   * docs/large-graph-readability-frame-colour.md §FC10 — the id of the frame
   * whose PROPERTIES popover (name + accent) is open, or `null`. Session-only,
   * never persisted, never in the GraphDoc / undo — what the popover *commits*
   * is (a rename / a recolour, each its own §SF11.1 entry), not that it was
   * open.
   *
   * It lives here rather than inside `FrameLayer` for one reason: `Canvas.tsx`
   * has to freeze pan / zoom while it is open. The popover is placed in SCREEN
   * space from the title's measured rect, so a pan or a zoom underneath it
   * would slide it off its own anchor — and the §FC10 contract is that opening
   * it and recolouring from it move nothing at all.
   */
  frameProps: string | null
  openFrameProps: (id: string) => void
  closeFrameProps: () => void

  /**
   * docs/register-expression-authoring.md §RXA3.4 — the ids of the nodes a
   * Register expression currently references, hovered / focused in the
   * Inspector read-back. Canvas node rendering adds `.is-ref-peek` for these.
   * A TRANSIENT PREVIEW only: sets no selection, no Focus, no undo entry, no
   * `simulationRev` / digest / serialization effect (RXA-INV-3). Session-only,
   * never persisted. Cleared on blur / mouse-leave / Inspector close.
   */
  peekRefNodeIds: readonly string[]
  setPeekRefNodeIds: (ids: readonly string[]) => void

  /**
   * docs/register-expression-authoring.md §RXA8 — arm-and-click reference
   * insertion. Pressing "＋ reference" beside a Register's expression input
   * captures the input caret and arms a ONE-SHOT mode: the next click on a
   * Pool / Parameter / Register node on the canvas inserts that node's `@id`
   * at the captured caret (or replaces the captured selection) and disarms.
   * `editingId` is the Register being edited (its Inspector selection is NOT
   * changed by a canvas pick). `hint` carries the reason a just-clicked node is
   * not insertable (self / wrong kind / would cycle) — the arm stays active.
   * Session-only, never persisted; sets no selection / Focus / undo / digest
   * effect until the insertion itself, which is one normal edit (RXA-INV-3/5).
   * Disarms on Esc, an empty-canvas click, the edit lock, a different Inspector
   * target, and any graph load / reset (the field unmounts). NOT on the input
   * blurring — the very next click lands on the canvas, which blurs it.
   */
  refInsert:
    | {
        editingId: string
        caretStart: number
        caretEnd: number
        hint: null | { reason: 'self' | 'kind' | 'cycle'; name?: string }
      }
    | null
  armRefInsert: (a: { editingId: string; caretStart: number; caretEnd: number }) => void
  setRefInsertHint: (hint: { reason: 'self' | 'kind' | 'cycle'; name?: string }) => void
  disarmRefInsert: () => void
  /** the result of a successful canvas pick — the field consumes it (inserts
   *  `@nodeId` at `caretStart..caretEnd`) then clears it. Each call is a fresh
   *  object; the consumer de-dupes on identity. */
  refInsertPick: { nodeId: string; editingId: string; caretStart: number; caretEnd: number } | null
  pickRefInsert: (nodeId: string) => void
  clearRefInsertPick: () => void

  /**
   * Node structure (scratch/share/connection-editing-2/
   * 17-implementation-rules.md) — which node structure the canvas draws:
   * `outside` = the DEFAULT, the symbol node (components/nodes/symbol.ts: the
   * kind's symbol with its value inside, the name outside from level 1, the
   * symbol + name + gap one hit region, four-side ports); `inside` = the
   * previous node (title inside the body), opened by `?nodes=inside` for one
   * page load (comparison and the specs that pin it). A VIEW switch: never
   * written to a document, a Share or a Workspace, never persisted
   * (`readNodeStructureOverride` below).
   */
  nodeStructure: 'inside' | 'outside'
  /** TEST HOOK (#643) — the app reads `?nodes=` once per page load and never
   *  switches. A test switches the structure mid-session with this (through the
   *  dev bridge in e2e) instead of reloading. */
  setNodeStructure: (v: 'inside' | 'outside') => void
  /** node structure — the connection the pointer is over (pointing to read: the
   *  whole route and its own label are identified together); UI-only */
  hoverEdgeId: string | null
  setHoverEdgeId: (id: string | null) => void
  /** #444 (Lumi, 2026-11-01) — the node whose one-hop relation the canvas
   *  shows for a moment: the node the mouse has rested on (~80 ms), and the
   *  node holding keyboard focus. UI-only and transient — never persisted,
   *  never in the document, its history or the selection. */
  relationHoverId: string | null
  relationFocusId: string | null
  setRelationHover: (id: string | null) => void
  setRelationFocus: (id: string | null) => void
  /** the workbench (2026-10, direction B) — the KIND every drawn connection
   *  takes (src/model/connectKind.ts), chosen in the tool row; a face point
   *  only decides where it attaches. Session only, `flow` at start. */
  connectKind: ConnectKind
  setConnectKind: (k: ConnectKind) => void
  /** the last drawing refused for its kind, with its reason and its two ends
   *  (the status bar says it); cleared by the next drawing or kind choice */
  connectRefusal: { verdict: Extract<ConnectVerdict, { ok: false }>; source: string; target: string } | null
  setConnectRefusal: (v: { verdict: Extract<ConnectVerdict, { ok: false }>; source: string; target: string } | null) => void
  /** the right panel's "More settings" open (the workbench); session only,
   *  folded at start */
  panelDetailsOpen: boolean
  setPanelDetailsOpen: (v: boolean) => void
}

const CANVAS_LOCKED_KEY = 'loop-studio:canvas-locked'
const FOCUS_MODE_KEY = 'loop-studio:focus-mode'
const FILTER_PANEL_KEY = 'loop-studio:filter-panel'
const ACTIVITY_OVERLAY_KEY = 'loop-studio:activity-overlay'
const INPUTS_PANEL_KEY = 'loop-studio:inputs-panel'
const SUMMARY_PANEL_KEY = 'loop-studio:summary-panel'
const KINDS_PANEL_KEY = 'loop-studio:kinds-panel'

function readBoolKey(key: StorageKey, dflt = false): boolean {
  try {
    const v = storagePort.getItem(key)
    return v == null ? dflt : v === '1'
  } catch {
    return dflt
  }
}

function writeBoolKey(key: StorageKey, v: boolean): void {
  try {
    storagePort.setItem(key, v ? '1' : '0')
  } catch {
    /* storage unavailable — the toggle still works for the session */
  }
}

const readFocusMode = (): boolean => readBoolKey(FOCUS_MODE_KEY)
const writeFocusMode = (v: boolean): void => writeBoolKey(FOCUS_MODE_KEY, v)

function dismissMcDialog(): void {
  if (useMcStore.getState().dialogOpen) useMcStore.getState().closeDialog()
}

export const useUiStore = create<UiState>((set, get) => ({
  overlay: 'none',
  openOverlay: (o) => {
    dismissMcDialog()
    set({ overlay: o })
  },
  // closeOverlay() clears whatever is open; closeOverlay('share') only clears if
  // 'share' is the one showing (so a stale close can't stomp a newer overlay).
  closeOverlay: (only) =>
    set((s) => (only == null || s.overlay === only ? { overlay: 'none' } : s)),
  toggleOverlay: (o) => {
    if (get().overlay === o) {
      set({ overlay: 'none' })
      return
    }
    dismissMcDialog()
    set({ overlay: o })
  },

  canvasLocked: readBoolKey(CANVAS_LOCKED_KEY),
  setCanvasLocked: (v) =>
    set((s) => {
      if (s.canvasLocked === v) return s
      writeBoolKey(CANVAS_LOCKED_KEY, v)
      return { canvasLocked: v }
    }),
  toggleCanvasLocked: () =>
    set((s) => {
      const v = !s.canvasLocked
      writeBoolKey(CANVAS_LOCKED_KEY, v)
      return { canvasLocked: v }
    }),

  focusMode: readFocusMode(),
  setFocusMode: (v) =>
    set((s) => {
      if (s.focusMode === v) return s
      writeFocusMode(v)
      return { focusMode: v }
    }),
  toggleFocusMode: () =>
    set((s) => {
      const v = !s.focusMode
      writeFocusMode(v)
      return { focusMode: v }
    }),

  filterPanelOpen: readBoolKey(FILTER_PANEL_KEY),
  setFilterPanelOpen: (v) =>
    set((s) => {
      if (s.filterPanelOpen === v) return s
      writeBoolKey(FILTER_PANEL_KEY, v)
      return { filterPanelOpen: v }
    }),
  toggleFilterPanel: () =>
    set((s) => {
      const v = !s.filterPanelOpen
      writeBoolKey(FILTER_PANEL_KEY, v)
      return { filterPanelOpen: v }
    }),

  activityOverlay: readBoolKey(ACTIVITY_OVERLAY_KEY),
  setActivityOverlay: (v) =>
    set((s) => {
      if (s.activityOverlay === v) return s
      writeBoolKey(ACTIVITY_OVERLAY_KEY, v)
      return { activityOverlay: v }
    }),
  toggleActivityOverlay: () =>
    set((s) => {
      const v = !s.activityOverlay
      writeBoolKey(ACTIVITY_OVERLAY_KEY, v)
      return { activityOverlay: v }
    }),

  inputsPanelOpen: readBoolKey(INPUTS_PANEL_KEY, true),
  toggleInputsPanel: () =>
    set((s) => {
      const v = !s.inputsPanelOpen
      writeBoolKey(INPUTS_PANEL_KEY, v)
      return { inputsPanelOpen: v }
    }),
  summaryPanelOpen: readBoolKey(SUMMARY_PANEL_KEY, true),
  toggleSummaryPanel: () =>
    set((s) => {
      const v = !s.summaryPanelOpen
      writeBoolKey(SUMMARY_PANEL_KEY, v)
      return { summaryPanelOpen: v }
    }),
  kindsPanelOpen: readBoolKey(KINDS_PANEL_KEY, true),
  toggleKindsPanel: () =>
    set((s) => {
      const v = !s.kindsPanelOpen
      writeBoolKey(KINDS_PANEL_KEY, v)
      return { kindsPanelOpen: v }
    }),

  // docs/dense-graph-pan.md — session-only, no persistence.
  lastImportBatch: null,
  setLastImportBatch: (v) => set({ lastImportBatch: v }),

  panMode: false,
  setPanMode: (v) => set((s) => (s.panMode === v ? s : { panMode: v })),
  togglePanMode: () => set((s) => ({ panMode: !s.panMode })),

  // §LGR12 — session-only, like the Frame tool's own armed flag.
  regionSelectArmed: false,
  setRegionSelectArmed: (v) => set((s) => (s.regionSelectArmed === v ? s : { regionSelectArmed: v })),

  frameProps: null,
  openFrameProps: (id) => set((s) => (s.frameProps === id ? s : { frameProps: id })),
  closeFrameProps: () => set((s) => (s.frameProps === null ? s : { frameProps: null })),

  peekRefNodeIds: [],
  setPeekRefNodeIds: (ids) =>
    set((s) => {
      const a = s.peekRefNodeIds
      if (a.length === ids.length && a.every((x, i) => x === ids[i])) return s
      return { peekRefNodeIds: [...ids] }
    }),

  refInsert: null,
  armRefInsert: ({ editingId, caretStart, caretEnd }) =>
    set({ refInsert: { editingId, caretStart, caretEnd, hint: null }, refInsertPick: null }),
  setRefInsertHint: (hint) =>
    set((s) => (s.refInsert ? { refInsert: { ...s.refInsert, hint } } : s)),
  disarmRefInsert: () => set((s) => (s.refInsert ? { refInsert: null } : s)),

  refInsertPick: null,
  pickRefInsert: (nodeId) =>
    set((s) => {
      if (!s.refInsert) return s
      return {
        refInsert: null,
        refInsertPick: {
          nodeId,
          editingId: s.refInsert.editingId,
          caretStart: s.refInsert.caretStart,
          caretEnd: s.refInsert.caretEnd,
        },
      }
    }),
  clearRefInsertPick: () => set((s) => (s.refInsertPick ? { refInsertPick: null } : s)),

  nodeStructure: readNodeStructureOverride(),
  setNodeStructure: (v) => set((s) => (s.nodeStructure === v ? s : { nodeStructure: v })),
  hoverEdgeId: null,
  setHoverEdgeId: (id) => set((s) => (s.hoverEdgeId === id ? s : { hoverEdgeId: id })),
  relationHoverId: null,
  relationFocusId: null,
  setRelationHover: (id) => set((s) => (s.relationHoverId === id ? s : { relationHoverId: id })),
  setRelationFocus: (id) => set((s) => (s.relationFocusId === id ? s : { relationFocusId: id })),
  connectKind: 'flow',
  setConnectKind: (k) => set((s) => (s.connectKind === k && s.connectRefusal == null ? s : { connectKind: k, connectRefusal: null })),
  connectRefusal: null,
  setConnectRefusal: (v) => set((s) => (s.connectRefusal === v ? s : { connectRefusal: v })),
  panelDetailsOpen: false,
  setPanelDetailsOpen: (v) => set((s) => (s.panelDetailsOpen === v ? s : { panelDetailsOpen: v })),
}))

// #633 — the node box sizes a node not measured yet by the structure it will be drawn in, read
// live from here (nodeBox.ts cannot import this store)
readNodeStructureFrom(() => useUiStore.getState().nodeStructure)

/** The node structure the canvas opens with. The NEW node — a compact body
 *  with the name outside — is the DEFAULT (Lumi / Hanrim, 2026-10-12: the
 *  product change the small graph and Coffee are verified under, with the
 *  Coffee re-placement that presumes it). `?nodes=inside` opens the previous
 *  structure for this page load only (comparison and the specs that pin it);
 *  `?nodes=outside` still names the default. Never persisted. */
function readNodeStructureOverride(): 'inside' | 'outside' {
  try {
    return new URLSearchParams(window.location.search).get('nodes') === 'inside' ? 'inside' : 'outside'
  } catch {
    return 'outside'
  }
}

export const selectOverlay = (s: UiState): Overlay => s.overlay
