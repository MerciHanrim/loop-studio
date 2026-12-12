import { describe, expect, it } from 'vitest'
import type { ResourceKindDecl } from './kinds'
import { displayRational, roundTo15Digits } from './rational'
import type { LoopNode } from './types'
import { currentAmountText, previewUnitChange, reexpress, type FieldUnit } from './units'
import { axisMark, compactText, poolViews, shownNumber } from './viewUnits'

// #869 (review finding M2-4) — a large amount shown in a smaller unit (1e306 m³ is 1e309 L)
// is past the largest double in that unit. Every panel that printed it threw "rational: not
// finite", and the Timeline's axis threw from `axisMark`, which blanked the whole page. The
// text is now rounded to 15 digits without a double; it is the true amount, never the largest
// double put in its place (a chart that cannot draw it says so: TimelineChart / BandChart).

const L: FieldUnit = { kind: 'amount', unit: { name: 'L', factor: '0.001' } }
const cup: FieldUnit = { kind: 'amount', unit: { name: 'cup', factor: '0.003' } }
const kinds: ResourceKindDecl[] = [{ name: 'water', conserved: false, baseUnit: 'm³', units: [{ name: 'L', factor: '0.001' }] }]
const water = (initial: number) =>
  ({ id: 'w', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'w', activation: 'passive', initial, capacity: null, mode: 'pullAny', resourceType: 'water' } }) as unknown as LoopNode
/** the plain digits of a whole number: a 1 and then `zeros` zeros */
const oneThen = (zeros: number) => `1${'0'.repeat(zeros)}`

describe('rounding a rational past the largest double to 15 digits', () => {
  it('a whole power of ten is printed in full', () => {
    expect(roundTo15Digits({ num: 10n ** 309n, den: 1n })).toBe(oneThen(309))
    expect(roundTo15Digits({ num: -(10n ** 309n), den: 1n })).toBe(`-${oneThen(309)}`)
  })

  it('the 15th digit is rounded as toPrecision rounds: a tie goes up', () => {
    const digits = (s: string) => ({ num: BigInt(s) * 10n ** 300n, den: 1n })
    expect(roundTo15Digits(digits('1234567890123454'))).toBe(`123456789012345${'0'.repeat(301)}`)
    expect(roundTo15Digits(digits('1234567890123455'))).toBe(`123456789012346${'0'.repeat(301)}`)
    expect(roundTo15Digits({ num: 10n ** 320n + 1n, den: 3n })).toBe(`333333333333333${'0'.repeat(305)}`)
  })

  it('an amount that fits in a double is rounded as before', () => {
    expect(roundTo15Digits({ num: 1n, den: 3n })).toBe('0.333333333333333')
    expect(displayRational({ num: 2n, den: 3n }).text).toBe('≈ 0.666666666666667')
  })
})

describe('1e306 m³ shown in litres prints the amount, not an error (M2-4)', () => {
  it('the panel texts, the chip and the unit-change preview', () => {
    expect(currentAmountText(undefined, 1e306, undefined, { kind: 'base' }, undefined, L)).toMatch(/^1000000000000000\d+ L$|^1000000000000000\d+$/)
    for (const text of [
      currentAmountText(1e306, 1e306, undefined, { kind: 'base' }, undefined, L),
      reexpress(1e306, L, undefined).text,
      compactText(1e306, poolViews([water(1e306)], kinds, { water: 'L' }).get('w')),
    ]) {
      expect(text).toMatch(/^≈ 1000000000000000\d{294}( L)?$/) // 1e309, to 15 digits: about 1e306 m³ as a double, in L
      expect(text).not.toMatch(/Infinity|NaN|e\+/)
    }
    const preview = previewUnitChange(1e306, { kind: 'base' }, cup, undefined)
    expect(preview).toMatchObject({ exact: false, rounded: `333333333333333${'0'.repeat(294)}` })
  })

  it('the Timeline reads the amount as past the largest double, so it can say so', () => {
    const view = poolViews([water(1e306)], kinds, { water: 'L' }).get('w')
    expect(shownNumber(1e306, view)).toBe(Infinity)
    expect(Number.isFinite(shownNumber(1e305, view))).toBe(true)
  })

  it('an axis mark at the largest double prints a number', () => {
    const text = axisMark(Number.MAX_VALUE)
    expect(text).not.toMatch(/Infinity|NaN/)
    expect(text.length).toBeGreaterThan(0)
  })
})
