// docs/large-graph-readability.md §LGR6.6 — the two guards every destructive
// canvas key has to pass. Kept here (pure, DOM-only) so the global shortcut
// layer and the canvas delete handler share ONE definition and one unit test.

/** a text-entry control: the browser's own editing must win over any shortcut */
export function isTypingTarget(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null
  if (!t) return false
  const tag = t.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable
}

/** INPUT types that hold no typed text: no field undo of their own */
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image', 'hidden'])

/** #864 (Lumi, 2026-12-11) — a field the browser's own text undo belongs to: a TEXTAREA, a content-editable
 *  element, or an INPUT that holds typed text (text, number, search… — an INPUT's `type` reads 'text' when it
 *  names none). Only the Undo / Redo keys use this narrower test. On anything else (a select, a checkbox, a
 *  radio, a range) the app's Undo runs: before, every INPUT and SELECT counted as typing, the key reached the
 *  browser, and its page-wide undo put back the last typed field still on the page (the Inspector's Label),
 *  moved the focus into it and was stored as a new edit. `isTypingTarget` stays the canvas keys' test, so the
 *  arrows keep their meaning on a radio, a select or a range, and Delete never removes a node from there. */
export function isTextEntryTarget(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null
  if (!t) return false
  if (t.tagName === 'INPUT') return !NON_TEXT_INPUT_TYPES.has(((t as HTMLInputElement).type || 'text').toLowerCase())
  return t.tagName === 'TEXTAREA' || t.isContentEditable
}

/** Every modal surface this app can put over the canvas. React Flow's own
 *  delete-key handler listens on `document` and only skips text inputs, so a
 *  dialog's Cancel button used to be enough to delete the node behind it
 *  (audit 2026-09-20, F3). Covers the scrims by class AND the generic ARIA
 *  markers, so a future dialog is guarded by either. `[role="dialog"]` stays
 *  on purpose (issue #393 B considered narrowing it to `aria-modal`): the
 *  frame properties popover is a non-modal `role="dialog"`, and §FC10
 *  (`e2e/frame-props-popover.spec.ts`) relies on this guard to keep Delete
 *  from removing the frame while its popover has the keyboard. */
const MODAL_SELECTOR = '.mcdlg__scrim, .review-scrim, [role="dialog"], [aria-modal="true"]'

export function isModalOpen(doc: Document = document): boolean {
  return doc.querySelector(MODAL_SELECTOR) !== null
}

/** #422 (Lumi, 2026-11-01) — the canvas has the keyboard: focus is ON the
 *  canvas (`.canvas`, which a click on the empty pane focuses) or inside it
 *  (React Flow's nodes, the canvas's own controls). Focus on no control at all
 *  (`<body>` / `<html>`, as right after the app opens) is not the canvas, nor
 *  is the left panel, the timeline, the status bar or any other control. */
export function isCanvasFocus(target: EventTarget | null): boolean {
  const t = target as Element | null
  return !!t && typeof t.closest === 'function' && t.closest('.canvas') !== null
}

/** #882 (Lumi, 2026-12-13) — the neighbour walk's key: `]` steps forward, `[` back, 0 for anything else.
 *  The typed character decides, not the modifiers that typed it: many layouts type `[` / `]` with AltGr
 *  (Windows reports it as Ctrl + Alt, Linux as the AltGraph state) or with Option on macOS (Alt). Cmd, or
 *  Ctrl without Alt, is a combination, not a character (Cmd+[ is the browser's Back on macOS), and a key
 *  while an IME composes is the IME's. Until now any Ctrl, Alt or Cmd kept the key out, so AltGr and
 *  Option layouts never reached the walk. */
export function neighbourStep(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; isComposing?: boolean; keyCode?: number }): 1 | -1 | 0 {
  if (e.key !== ']' && e.key !== '[') return 0
  if (e.isComposing || e.keyCode === 229) return 0
  if (e.metaKey || (e.ctrlKey && !e.altKey)) return 0
  return e.key === ']' ? 1 : -1
}

/** #612 item 5 / #885 (Lumi, 2026-12-13) — an arrow with Alt, Ctrl or ⌘ held is not a canvas move or resize:
 *  Alt+Left is the browser's Back, and the others belong to the system or the browser. The node, the bend
 *  point and the frame (container and resize handle) all ask this before they open a key gesture, so a
 *  modified arrow opens nothing, records no undo entry and keeps its default. Shift is not a system key
 *  here: it picks the four-step move. Until #885 only the node asked, and a bend or a frame moved. */
export function arrowMoveBlockedByModifier(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.altKey || e.ctrlKey || e.metaKey
}

/** true when a destructive canvas key must be ignored for this event */
export function blocksCanvasKey(target: EventTarget | null, doc: Document = document): boolean {
  return isTypingTarget(target) || isModalOpen(doc)
}
