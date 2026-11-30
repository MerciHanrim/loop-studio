import { useEffect, useRef, useState } from 'react'
import type { MonteCarloResult } from '../engine'
import { useT } from '../i18n'
import { buildTermChart, PAD, type Size } from './termChart'

// P2 — cumulative termination rate for the whole run set (not per Pool).
// X = step, Y = runs ended at-or-before that step / completedRuns. Same Track
// grammar as the band chart's p50: one solid 1.5px line + a Bead at the last
// point. No area fill, no gradient. If nothing ended, an empty axis + a note.
// The geometry (`buildTermChart`, its padding and size types) is in ./termChart (#712).

export function TerminationSparkline({ result }: { result: MonteCarloResult }) {
  const t = useT()
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>({ w: 720, h: 34 })

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const apply = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setSize((prev) => {
          const w = Math.round(rect.width)
          const h = Math.round(rect.height)
          return prev.w === w && prev.h === h ? prev : { w, h }
        })
      }
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const steps = result.config.steps
  const chart = buildTermChart(result, size)
  const { w, h } = size
  const pct = Math.round(chart.finalRate * 100)

  return (
    <div className="term">
      <div className="term__cap">
        <span>{t('term.title')}</span>
        <span className="term__pct">
          <b dir="ltr">{pct}%</b> {t('term.ended')}
        </span>
      </div>
      <div className="term__plot" ref={wrapRef}>
        <svg className="term__svg" viewBox={`0 0 ${w} ${h}`} width={w} height={h}>
          {/* Y: 0 at the axis, 100% hairline at the top */}
          <line className="term__axis" x1={PAD.l} y1={h - PAD.b} x2={w - PAD.r} y2={h - PAD.b} />
          <line className="term__axis" x1={PAD.l} y1={PAD.t} x2={PAD.l} y2={h - PAD.b} />
          <line className="term__grid" x1={PAD.l} x2={w - PAD.r} y1={PAD.t} y2={PAD.t} />
          <text className="term__tick" x={PAD.l - 5} y={h - PAD.b + 3} textAnchor="end">
            0
          </text>
          <text className="term__tick" x={PAD.l - 5} y={PAD.t + 6} textAnchor="end">
            100%
          </text>
          <text className="term__tick" x={w - PAD.r} y={h - 3} textAnchor="end">
            {t('timeline.axis.step', { n: steps })}
          </text>

          {chart.anyEnded ? (
            <>
              <path className="term__line" d={chart.linePath} fill="none" />
              <circle className="term__bead" cx={chart.beadX} cy={chart.beadY} r="2.6" />
            </>
          ) : (
            <text className="term__empty" x={(PAD.l + w - PAD.r) / 2} y={(PAD.t + h - PAD.b) / 2 + 3} textAnchor="middle">
              {t('term.noRuns')}
            </text>
          )}
        </svg>
      </div>
    </div>
  )
}
