import { describe, expect, it } from 'vitest'
import { arrowMoveBlockedByModifier, blocksCanvasKey, isCanvasFocus, isModalOpen, isTextEntryTarget, isTypingTarget } from './keyboardTarget'

// §LGR6.6 — the two guards every destructive canvas key passes. The dialog one
// is the fix for audit finding F3: React Flow's own delete handler listens on
// `document` and only skips text inputs, so a dialog's Cancel button was enough
// to delete the node behind it. Both helpers are pure DOM reads, so they are
// exercised here against stubs (this suite has no browser environment; the
// real markup is covered by `e2e/frame-a11y.spec.ts`).

const el = (tagName: string, isContentEditable = false) =>
  ({ tagName, isContentEditable }) as unknown as EventTarget

/** a `Document` stand-in whose `querySelector` answers for a fixed selector list */
const doc = (...present: string[]) =>
  ({
    querySelector: (sel: string) => (sel.split(', ').some((s) => present.includes(s)) ? {} : null),
  }) as unknown as Document

describe('isTypingTarget', () => {
  it('is true for the browser-editing controls', () => {
    expect(isTypingTarget(el('INPUT'))).toBe(true)
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true)
    expect(isTypingTarget(el('SELECT'))).toBe(true)
    expect(isTypingTarget(el('DIV', true))).toBe(true)
  })

  it('is false for everything else, including a focused button', () => {
    expect(isTypingTarget(el('BUTTON'))).toBe(false)
    expect(isTypingTarget(el('DIV'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })
})

// #864 — the Undo / Redo keys' own test: only a field that holds typed text keeps the browser's undo
const input = (type: string) => ({ tagName: 'INPUT', type, isContentEditable: false }) as unknown as EventTarget

describe('isTextEntryTarget (#864)', () => {
  it('is true for a field that holds typed text', () => {
    for (const type of ['text', 'number', 'search', 'email', 'url', 'tel', 'password', 'date', '']) {
      expect(isTextEntryTarget(input(type)), type || '(no type)').toBe(true)
    }
    expect(isTextEntryTarget(el('TEXTAREA'))).toBe(true)
    expect(isTextEntryTarget(el('DIV', true))).toBe(true)
  })

  it('is false for a select, the INPUTs that hold no text, a button and no element', () => {
    expect(isTextEntryTarget(el('SELECT'))).toBe(false)
    for (const type of ['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image', 'hidden', 'CHECKBOX']) {
      expect(isTextEntryTarget(input(type)), type).toBe(false)
    }
    expect(isTextEntryTarget(el('BUTTON'))).toBe(false)
    expect(isTextEntryTarget(el('DIV'))).toBe(false)
    expect(isTextEntryTarget(null)).toBe(false)
  })

  it('leaves the canvas keys’ test as it was: a select, a checkbox and a range still block them', () => {
    expect(isTypingTarget(el('SELECT'))).toBe(true)
    expect(isTypingTarget(input('checkbox'))).toBe(true)
    expect(isTypingTarget(input('range'))).toBe(true)
  })
})

describe('isModalOpen', () => {
  it('is false with nothing over the canvas', () => {
    expect(isModalOpen(doc())).toBe(false)
  })

  // `[role="dialog"]` without `aria-modal` counts too — the frame properties
  // popover relies on it to keep Delete off the frame (§FC10); issue #393 B
  // considered narrowing this to `aria-modal` and kept it for that reason
  it.each(['.mcdlg__scrim', '.review-scrim', '[role="dialog"]', '[aria-modal="true"]'])(
    'is true for %s',
    (sel) => {
      expect(isModalOpen(doc(sel))).toBe(true)
    },
  )
})

describe('isCanvasFocus (#422)', () => {
  /** an element whose `closest('.canvas')` answers `inCanvas` (the canvas itself included) */
  const at = (inCanvas: boolean) => ({ closest: (sel: string) => (sel === '.canvas' && inCanvas ? {} : null) }) as unknown as EventTarget

  it('is true on or inside the canvas', () => {
    expect(isCanvasFocus(at(true))).toBe(true)
  })

  it('is false for a control outside the canvas (left panel, timeline, status bar), and for no control at all', () => {
    expect(isCanvasFocus(at(false))).toBe(false) // also <body> / <html>: neither is inside .canvas
    expect(isCanvasFocus(null)).toBe(false)
  })
})

describe('blocksCanvasKey', () => {
  it('blocks while typing even with no dialog', () => {
    expect(blocksCanvasKey(el('INPUT'), doc())).toBe(true)
  })

  it('blocks a plain button while a dialog is open (F3)', () => {
    expect(blocksCanvasKey(el('BUTTON'), doc('.mcdlg__scrim'))).toBe(true)
  })

  it('lets a canvas key through when nothing is in the way', () => {
    expect(blocksCanvasKey(el('DIV'), doc())).toBe(false)
  })
})

// #885 — one rule for the node, the bend point and the frame: Alt, Ctrl or ⌘ keep an arrow from moving
describe('arrowMoveBlockedByModifier', () => {
  const k = (m: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }>) => ({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...m })

  it('blocks Alt, Ctrl and ⌘, alone or together', () => {
    expect(arrowMoveBlockedByModifier(k({ altKey: true }))).toBe(true)
    expect(arrowMoveBlockedByModifier(k({ ctrlKey: true }))).toBe(true)
    expect(arrowMoveBlockedByModifier(k({ metaKey: true }))).toBe(true)
    expect(arrowMoveBlockedByModifier(k({ ctrlKey: true, altKey: true }))).toBe(true)
    expect(arrowMoveBlockedByModifier(k({ shiftKey: true, altKey: true }))).toBe(true)
  })

  it('lets a plain arrow and Shift+arrow move', () => {
    expect(arrowMoveBlockedByModifier(k({}))).toBe(false)
    expect(arrowMoveBlockedByModifier(k({ shiftKey: true }))).toBe(false)
  })
})
