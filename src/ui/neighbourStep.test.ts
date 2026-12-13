import { describe, expect, it } from 'vitest'
import { neighbourStep } from './keyboardTarget'

// #882 — the neighbour walk goes by the typed character: `[` / `]` typed with AltGr (Windows: Ctrl + Alt;
// Linux: the AltGraph state, no Ctrl / Alt flags) or with Option on macOS (Alt) step the walk; Cmd, or Ctrl
// without Alt, is a combination and does not; a key while an IME composes is the IME's.

type Ev = Parameters<typeof neighbourStep>[0]
const ev = (key: string, mods: Partial<Ev> = {}): Ev => ({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods })

describe('neighbourStep (#882)', () => {
  it('bare ] and [ step forward and back (as before)', () => {
    expect(neighbourStep(ev(']'))).toBe(1)
    expect(neighbourStep(ev('['))).toBe(-1)
  })

  it('Ctrl + Alt (Windows AltGr) steps', () => {
    expect(neighbourStep(ev(']', { ctrlKey: true, altKey: true }))).toBe(1)
    expect(neighbourStep(ev('[', { ctrlKey: true, altKey: true }))).toBe(-1)
  })

  it('Alt alone (macOS Option) steps', () => {
    expect(neighbourStep(ev(']', { altKey: true }))).toBe(1)
    expect(neighbourStep(ev('[', { altKey: true }))).toBe(-1)
  })

  it('Shift with the character steps (a layout that types it shifted)', () => {
    expect(neighbourStep(ev(']', { shiftKey: true } as Partial<Ev>))).toBe(1)
  })

  it('Ctrl without Alt does not step', () => {
    expect(neighbourStep(ev(']', { ctrlKey: true }))).toBe(0)
    expect(neighbourStep(ev('[', { ctrlKey: true }))).toBe(0)
  })

  it('Cmd does not step, alone or with Alt or Ctrl (Cmd+[ is the browser Back on macOS)', () => {
    expect(neighbourStep(ev('[', { metaKey: true }))).toBe(0)
    expect(neighbourStep(ev(']', { metaKey: true, altKey: true }))).toBe(0)
    expect(neighbourStep(ev(']', { metaKey: true, ctrlKey: true, altKey: true }))).toBe(0)
  })

  it('a key while an IME composes does not step', () => {
    expect(neighbourStep(ev(']', { isComposing: true }))).toBe(0)
    expect(neighbourStep(ev(']', { keyCode: 229 }))).toBe(0)
    expect(neighbourStep(ev('[', { ctrlKey: true, altKey: true, isComposing: true }))).toBe(0)
  })

  it('any other key is not the walk, whatever the modifiers', () => {
    for (const key of ['f', '9', '8', '{', '}', 'Process', 'AltGraph', 'Dead']) {
      expect(neighbourStep(ev(key)), key).toBe(0)
      expect(neighbourStep(ev(key, { ctrlKey: true, altKey: true })), key).toBe(0)
    }
  })
})
