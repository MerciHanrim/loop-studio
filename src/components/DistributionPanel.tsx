import { useCallback, useRef, useState } from 'react'
import { documentExportUnits } from '../store/graphStore'
import { useMcStore } from '../store/mcStore'
import { useOutsideDismiss } from './toolbar/useOutsideDismiss'
import { useMenuKeyboard, useMenuTrigger } from '../ui/useMenuKeyboard'
import { useT } from '../i18n'
import { BandChart } from './BandChart'
import { TerminationSparkline } from './TerminationSparkline'
import {
  toFinalCsv,
  toFinalSummaryCsv,
  toMonteCarloJson,
  toSeriesCsv,
  type MonteCarloResult,
} from '../engine'
import { downloadCsv, downloadText } from '../ui/download'
import { Icon } from '../ui/icons'

// P2 distribution view — occupies the timeline area when a Monte-Carlo result
// exists and the LIVE / DISTRIBUTION switch is on DISTRIBUTION.
// Checkpoint 1: header stats + one Export menu. The p10/p50/p90 band chart next.

function endedPct(r: MonteCarloResult): number {
  const last = r.endedRuns.atOrBeforeStep.at(-1) ?? 0
  return r.completedRuns ? Math.round((last / r.completedRuns) * 100) : 0
}

function ExportMenu({ result, disabled, engineRevision }: { result: MonteCarloResult; disabled: boolean; engineRevision: number | null }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  // the menu keyboard contract (issue #307): the shared hook owns Escape, the
  // arrows and Tab; a download chosen from the keyboard returns focus here
  const close = useCallback(() => setOpen(false), [])
  // #422 — an outside click closes it through the shared hook, as every
  // toolbar menu does; its own bubble-phase `window` `mousedown` never saw a
  // click on a canvas node or on the empty pane
  useOutsideDismiss(open, ref, close)
  const { entry, triggerProps } = useMenuTrigger(open, setOpen)
  useMenuKeyboard(open, popRef, btnRef, close, entry)

  const saveCsv = (suffix: string, text: string) => {
    downloadCsv(text, `loop-studio-montecarlo-${suffix}`)
    setOpen(false)
  }
  const saveJson = (suffix: string, text: string) => {
    downloadText(text, `loop-studio-montecarlo-${suffix}`)
    setOpen(false)
  }

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className="timeline__csv"
        aria-haspopup="true"
        aria-expanded={open}
        disabled={disabled}
        title={disabled ? t('dist.export.staleTitle') : t('dist.export.title')}
        ref={btnRef}
        {...triggerProps}
      >
        {t('export.button')}
        <Icon name="chevron-down" className="icon--caret" />
      </button>
      {open ? (
        <div className="menu__pop menu__pop--up" role="menu" ref={popRef}>
          <button type="button" className="menu__item" role="menuitem" onClick={() => saveCsv('series.csv', toSeriesCsv(result, documentExportUnits()))}>
            <span className="menu__name">{t('dist.export.seriesCsv')}</span>
            <span className="menu__blurb">{t('dist.export.seriesCsv.blurb')}</span>
          </button>
          <button type="button" className="menu__item" role="menuitem" onClick={() => saveCsv('runs.csv', toFinalCsv(result, documentExportUnits()))}>
            <span className="menu__name">{t('dist.export.runsCsv')}</span>
            <span className="menu__blurb">{t('dist.export.runsCsv.blurb')}</span>
          </button>
          <button type="button" className="menu__item" role="menuitem" onClick={() => saveCsv('summary.csv', toFinalSummaryCsv(result, documentExportUnits()))}>
            <span className="menu__name">{t('dist.export.summaryCsv')}</span>
            <span className="menu__blurb">{t('dist.export.summaryCsv.blurb')}</span>
          </button>
          <button type="button" className="menu__item" role="menuitem" onClick={() => saveJson('result.json', toMonteCarloJson(result, engineRevision, documentExportUnits()))}>
            <span className="menu__name">JSON</span>
            <span className="menu__blurb">{t('dist.export.json.blurb')}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function DistributionPanel() {
  const t = useT()
  const result = useMcStore((s) => s.result)
  const stale = useMcStore((s) => s.stale)
  const engineRevision = useMcStore((s) => s.resultEngineRevision)
  const config = useMcStore((s) => s.config)
  if (!result) return null
  // #863 (Lumi, 2026-12-11, D3) — the result stays valid for the settings it ran with, so this is no
  // `stale` (that one follows the graph) and Export stays on: the note says only that the next Run will
  // use other runs, steps or seed than the result on screen. Derived, not stored, so a result restored
  // from a Workspace is compared too. Tracked Pools choose what is recorded, not the runs: left out.
  const settingsDiffer =
    result.config.runs !== config.runs || result.config.steps !== config.steps || result.config.baseSeed !== config.baseSeed

  return (
    <div className="dist">
      <div className="dist__stats">
        <span className="dist__stat">
          <b dir="ltr">{result.completedRuns}</b> {t('dist.runs')}
        </span>
        <span className="dist__stat">
          <b dir="ltr">{result.config.steps}</b> {t('dist.steps')}
        </span>
        <span className="dist__stat">
          {t('dist.seed')} <b dir="ltr">{result.config.baseSeed}</b>
        </span>
        <span className="dist__stat">
          {t('dist.ended')} <b dir="ltr">{endedPct(result)}%</b>
        </span>
        {stale ? <span className="dist__stale">{t('dist.stale')}</span> : null}
        {settingsDiffer ? <span className="dist__differs">{t('dist.settingsDiffer')}</span> : null}
        <span className="dist__spacer" />
        <ExportMenu result={result} disabled={stale} engineRevision={engineRevision} />
      </div>

      {/* the part that scrolls where the analysis area is too low for the
          view (index.css `.dist__body`); the stats row with its Export menu
          stays outside it, so the menu, which opens upward, is never cut */}
      <div className="dist__body">
        <TerminationSparkline result={result} />
        <BandChart result={result} />
      </div>
    </div>
  )
}
