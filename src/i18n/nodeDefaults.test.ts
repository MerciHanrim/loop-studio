import { describe, expect, it } from 'vitest'
import type { NodeKind } from '../model/types'
import en from './locales/en'
import ko from './locales/ko'
import { NODE_DEFAULT_KEY, defaultNodeLabel } from './nodeDefaults'

// docs/localization.md §L3.4a — the default NAME a new node gets, per UI
// language. #938 (Lumi, 2026-12-15): in Korean it is the tool row's word for
// the kind (풀, 소스 …), the same as the Inspector's kind chip.
const KINDS: NodeKind[] = [
  'pool',
  'source',
  'drain',
  'gate',
  'converter',
  'end',
  'parameter',
  'register',
]

describe('defaultNodeLabel', () => {
  it('every node kind has a key and a non-empty value in EN and KO', () => {
    for (const k of KINDS) {
      expect(NODE_DEFAULT_KEY[k], `${k}: key`).toBe(`node.default.${k}`)
      expect(defaultNodeLabel(k, en), `${k}: en`).toBeTruthy()
      expect(defaultNodeLabel(k, ko), `${k}: ko`).toBeTruthy()
    }
  })

  it('EN keeps the English names; KO uses the tool row words', () => {
    expect(defaultNodeLabel('pool', en)).toBe('Pool')
    expect(defaultNodeLabel('source', en)).toBe('Source')
    expect(KINDS.map((k) => defaultNodeLabel(k, ko))).toEqual(['풀', '소스', '드레인', '게이트', '컨버터', '엔드', '파라미터', '레지스터'])
  })

  it('#938 — in KO the default name, the tool row button and the kind chip are one word per kind', () => {
    for (const k of KINDS) {
      expect(defaultNodeLabel(k, ko), `${k}: button`).toBe(ko[`palette.${k}.name`])
      expect(defaultNodeLabel(k, ko), `${k}: kind chip`).toBe(ko[`canvas.nodeKind.${k}`])
    }
  })
})
