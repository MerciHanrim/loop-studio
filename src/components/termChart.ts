import type { MonteCarloResult } from '../engine'

// P2 — the termination chart's geometry. The chart is in TerminationSparkline.tsx; the pure part is a
// module of its own so that file exports only components (#712).

export const PAD = { l: 26, r: 16, t: 6, b: 14 }

export type Size = { w: number; h: number }

export type TermChart = {
  anyEnded: boolean
  finalRate: number
  /** cumulative ended / completedRuns at each step (monotone non-decreasing) */
  rates: number[]
  /** polyline through every step, or '' when nothing ended */
  linePath: string
  beadX: number
  beadY: number
}

/** Pure geometry — cumulative ended / completedRuns mapped into the plot box. */
export function buildTermChart(
  r: Pick<MonteCarloResult, 'endedRuns' | 'completedRuns'>,
  size: Size,
): TermChart {
  const cum = r.endedRuns.atOrBeforeStep
  const denom = r.completedRuns || 1
  const lastStep = Math.max(1, cum.length - 1)
  const rates = cum.map((c) => c / denom)
  const finalRate = rates.length ? rates[rates.length - 1] : 0
  const anyEnded = finalRate > 0

  const iw = size.w - PAD.l - PAD.r
  const ih = size.h - PAD.t - PAD.b
  const x = (s: number) => PAD.l + (s / lastStep) * iw
  const y = (rate: number) => PAD.t + ih - rate * ih // rate 0..1, 1 at top

  const linePath = anyEnded
    ? rates.map((rate, s) => `${s === 0 ? 'M' : 'L'} ${x(s).toFixed(1)} ${y(rate).toFixed(1)}`).join(' ')
    : ''

  // At 0% there is no line and no Bead — only the "No runs ended" note. NaN
  // coordinates keep that true even if a caller renders the circle unguarded.
  return {
    anyEnded,
    finalRate,
    rates,
    linePath,
    beadX: anyEnded ? x(lastStep) : NaN,
    beadY: anyEnded ? y(finalRate) : NaN,
  }
}
