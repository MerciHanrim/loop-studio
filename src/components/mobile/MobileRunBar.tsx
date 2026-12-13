import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useGraphStore } from '../../store/graphStore'
import { useMcStore } from '../../store/mcStore'
import { useSimStore } from '../../store/simStore'
import { selectOverlay, useUiStore } from '../../store/uiStore'
import { useIsMobile } from '../../ui/media'
import { useT } from '../../i18n'
import { useRunDiagnostics, useRunRefusal } from '../../ui/runRefusal'
import { Icon } from '../../ui/icons'
import { phaseTexts, shownPhase } from '../../ui/runPhase'
import { useRunGuideTexts } from '../../ui/runGuideText'
import { useStepFocusOnEnd } from '../useStepFocusOnEnd'

// docs/mobile.md §MV4 — the fixed bottom run bar. Reset / Step / Play·Pause /
// Monte Carlo + the step counter + a Timeline-sheet toggle. No speed slider or
// seed field on mobile (view/run uses the defaults).

/** the CSS variable that carries the bar's measured height (issue #303) */
export const RUN_BAR_HEIGHT_VAR = '--mob-runbar-real'

/**
 * The bar's real height, written to `--mob-runbar-real` on the root element.
 *
 * The layout used to reserve a constant 52 px for the bar (`--mob-runbar-h`)
 * while the bar's own height was `auto`. MEASURED on main 3ce52f4: the bar
 * wraps to two rows and is 101 px tall at 320 and 340 px in every language, at
 * 360 px in eleven languages including Arabic, and still at 390 px in six
 * (es-419, pt-BR, es-ES, pt-PT, ru, tr); one row is 53 px against the 52
 * reserved. 49 px of canvas and the whole attribution line sat under the bar,
 * and the Timeline sheet and the More sheet were anchored 49 px too low. The
 * run-refusal row (`initError`) adds a row too. One height, measured where it
 * is, read by everything that keeps clear of it; the constant stays as the
 * minimum and as the fallback before the first measurement.
 *
 * Setting a variable is not `setState`, and the bar is fixed at the bottom, so
 * the padding it drives never changes the bar's own size: no observer loop.
 */
function useRunBarHeight(ref: RefObject<HTMLDivElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current
    const root = document.documentElement
    if (!active || !el) {
      root.style.removeProperty(RUN_BAR_HEIGHT_VAR)
      return
    }
    const write = () => root.style.setProperty(RUN_BAR_HEIGHT_VAR, `${Math.ceil(el.getBoundingClientRect().height)}px`)
    write()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(write) : null
    ro?.observe(el)
    window.addEventListener('resize', write)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', write)
      root.style.removeProperty(RUN_BAR_HEIGHT_VAR)
    }
  }, [ref, active])
}

export function MobileRunBar() {
  const status = useSimStore((s) => s.status)
  const stepIndex = useSimStore((s) => s.stepIndex)
  const initError = useSimStore((s) => s.initError)
  // #627 — what refuses the run, the one line naming it, and Show; and the step's notices list: the same as the
  // desktop strip's (ui/runRefusal.ts)
  const { refused, cannotRun, refusedText, showRefused } = useRunRefusal()
  const diagnostics = useRunDiagnostics()
  const play = useSimStore((s) => s.play)
  const pause = useSimStore((s) => s.pause)
  const stepOnce = useSimStore((s) => s.stepOnce)
  const reset = useSimStore((s) => s.reset)

  const mcStatus = useMcStore((s) => s.status)
  const mcProgress = useMcStore((s) => s.progress)
  const mcDialogOpen = useMcStore((s) => s.dialogOpen)
  const openMcDialog = useMcStore((s) => s.openDialog)
  const cancelMc = useMcStore((s) => s.cancel)

  const overlay = useUiStore(selectOverlay)
  const toggleOverlay = useUiStore((s) => s.toggleOverlay)
  const closeOverlay = useUiStore((s) => s.closeOverlay)
  const isMobile = useIsMobile()
  const t = useT()
  // #537 / issue #614 item 1 — the run guide's two lines, the desktop strip's own words
  // (ui/runGuideText.ts): why Play paused, and past which step the example is checked
  const { pauseText, checkedText } = useRunGuideTexts()
  const barRef = useRef<HTMLDivElement>(null)
  useRunBarHeight(barRef, isMobile)
  // #883 — Step is disabled once the run has ended; focus on it moves to Replay first
  const stepBtnRef = useRef<HTMLButtonElement>(null)
  const primaryBtnRef = useRef<HTMLButtonElement>(null)
  useStepFocusOnEnd(stepBtnRef, primaryBtnRef)
  // docs/run-phases.md — the phase the author named for the current step: a line of its
  // own above the controls, with its steps. Not at the end (the end notice stands alone),
  // not before the first step and not in a document without phases: no line, no height
  const phases = useGraphStore((s) => s.phases)
  const phase = shownPhase(phases, stepIndex, status === 'ended', cannotRun)
  // SEMANTICS-R15.md §R15-4 — the sentence of the mark, opened and closed by its button
  const [checkOpen, setCheckOpen] = useState(false)
  const checkNoteId = useId()

  // the MC dialog is part of the exclusive set (§MV5): opening it closes any
  // open sheet. The forward direction (a sheet closing the dialog) is in
  // uiStore.openOverlay.
  useEffect(() => {
    if (mcDialogOpen) closeOverlay()
  }, [mcDialogOpen, closeOverlay])

  if (!isMobile) return null

  const running = status === 'running'
  const ended = status === 'ended'
  const mcRunning = mcStatus === 'running'

  const onPrimary = () => {
    if (ended) {
      reset()
      play()
    } else if (running) {
      pause()
    } else {
      play()
    }
  }

  return (
    <>
    <div
      ref={barRef}
      className={`pstrip pstrip--mobile${cannotRun ? ' has-initerr' : ''}`}
      role="toolbar"
      aria-label={t('runbar.ariaLabel')}
      data-tour="mobile-run"
    >
      {phase && (
        <div className="pstrip__phase-line" data-testid="run-phase" data-phase={phase.id}>
          {phaseTexts(phase, t).full}
          {/* SEMANTICS-R15.md §R15-4 — the mark beside the name. Its press opens the sentence
              under the line. The phone views and runs, so "I checked" is recorded on a desktop. */}
          {phase.unchecked === true && (
            <button
              type="button"
              className="pb-btn pstrip__phase-check-m"
              data-testid="run-phase-check"
              aria-expanded={checkOpen}
              aria-controls={checkOpen ? checkNoteId : undefined}
              onClick={() => setCheckOpen((v) => !v)}
            >
              {t('playbar.phase.check')}
            </button>
          )}
        </div>
      )}
      {phase?.unchecked === true && checkOpen && (
        <div id={checkNoteId} className="pstrip__phase-checknote" role="note" data-testid="run-phase-check-body">
          {t('playbar.phase.check.body')} {t('playbar.phase.check.desktop')}
        </div>
      )}
      <div className="pstrip__group">
        <button type="button" className="pb-btn pstrip__reset" onClick={reset} aria-label={t('playbar.reset.title')}>
          <Icon name="reset" />
        </button>
        <button
          ref={stepBtnRef}
          type="button"
          className="pb-btn pstrip__step-btn"
          onClick={stepOnce}
          disabled={running || cannotRun || ended}
          aria-label={t('playbar.step.title')}
        >
          <Icon name="step" />
        </button>
        <button
          ref={primaryBtnRef}
          type="button"
          className={`pb-btn pb-btn--primary${running ? ' is-running' : ''}`}
          onClick={onPrimary}
          disabled={cannotRun}
          title={initError != null ? t('playbar.initError', { detail: initError }) : refused ? refusedText : undefined}
        >
          <Icon name={ended ? 'replay' : running ? 'pause' : 'play'} className="icon--lead" />
          {ended ? t('playbar.replay') : running ? t('playbar.pause') : t('playbar.play')}
        </button>
      </div>

      {/* the run bar is tight at 390px; a CJK "step N" / "Monte Carlo" label
          crowds the row. Show a compact glyph, keep the full phrase as the
          accessible name (docs/mobile.md §MV4). */}
      <span
        className="pstrip__step"
        dir="ltr"
        aria-label={
          ended ? t('playbar.stepEnded', { n: stepIndex }) : t('playbar.step', { n: stepIndex })
        }
        title={t('playbar.step', { n: stepIndex })}
      >
        {ended ? `${stepIndex} ·` : stepIndex}
      </span>

      {mcRunning ? (
        <button type="button" className="pb-btn" onClick={cancelMc}>
          {t('runbar.mc.cancel', { pct: Math.round(mcProgress * 100) })}
        </button>
      ) : (
        <button
          type="button"
          className="pb-btn"
          onClick={openMcDialog}
          title={t('playbar.mc.title')}
          aria-label={t('playbar.mc')}
        >
          MC
        </button>
      )}

      <button
        type="button"
        className="pb-btn pstrip__tl"
        data-tour="mobile-timeline"
        aria-haspopup="dialog"
        aria-expanded={overlay === 'timeline'}
        onClick={() => toggleOverlay('timeline')}
      >
        {t('runbar.timeline')} <Icon name={overlay === 'timeline' ? 'chevron-down' : 'chevron-up'} />
      </button>

      {/* the graph cannot be initialised for a run (simStore.initError). A
          touch user cannot hover a disabled button's `title`, so the reason
          is a VISIBLE second row of the bar, not a tooltip. */}
      {initError != null ? (
        <div className="pstrip__initerr pstrip__initerr--mobile" role="alert">
          {t('playbar.initError', { detail: initError })}
        </div>
      ) : refused ? (
        // #471 (Deploy 2, F1) — a refused Converter group: the same visible
        // row; Show selects the first group's split (the Inspector says why)
        <div className="pstrip__initerr pstrip__initerr--mobile pstrip__refused" role="alert">
          {refusedText}
          <button type="button" className="btn btn--ghost pstrip__refused-show" onClick={showRefused}>
            {t('playbar.refused.show')}
          </button>
        </div>
      ) : null}

      {/* #537 / issue #614 item 1 — the run guide: a visible row of the bar, as on the
          desktop strip (a touch user has no other way to learn why Play stopped). The bar
          wraps and its measured height follows, so the controls stay above it */}
      {(pauseText || checkedText) && (
        <div className="pstrip-guide pstrip-guide--mobile" data-testid="run-guide">
          {pauseText && (
            <p className="pstrip-guide__line pstrip-guide__line--pause" data-guide="pause">
              {pauseText}
            </p>
          )}
          {checkedText && (
            <p className="pstrip-guide__line pstrip-guide__line--checked" data-guide="checked">
              {checkedText}
            </p>
          )}
        </div>
      )}

      {/* issue #396 — the step's engine diagnostics, a visible row of the bar
          like the run refusal above (the bar already wraps; its measured
          height follows). The status region reads the set once per change. */}
      {diagnostics.length > 0 && (
        // bounded and scrollable (Lumi's review of #437): the fixed bar must
        // keep its controls on screen however many connections are refused
        <div className="pstrip__diag" data-testid="run-diagnostics" role="region" tabIndex={0} aria-label={t('playbar.diag.title', { n: diagnostics.length })}>
          <span className="pstrip__diag-title">{t('playbar.diag.title', { n: diagnostics.length })}</span>
          <ul className="pstrip__diag-list">
            {diagnostics.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
    {/* the diagnostics' status region — always mounted, outside the bar (a
        region that appears with its text is not read; the bar keeps no other
        status region); it changes only when the set changes */}
    <div className="sr-only pstrip-diag__status" role="status" aria-live="polite" aria-atomic="true">
      {diagnostics.length > 0 ? `${t('playbar.diag.title', { n: diagnostics.length })}: ${diagnostics.join(' ')}` : ''}
    </div>
    {/* the run guide's status regions, as on the desktop strip: always mounted, outside
        the bar, one per line, so each line is read once when it appears */}
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-guide-status="pause">
      {pauseText}
    </div>
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-guide-status="checked">
      {checkedText}
    </div>
    </>
  )
}
