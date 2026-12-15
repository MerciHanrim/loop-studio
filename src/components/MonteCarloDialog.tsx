import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { estimateMonteCarloCost, type CostEstimate } from '../engine'
import { useGraphStore } from '../store/graphStore'
import { flowRefusalText, runRefusalText, timetableRefusalText } from '../ui/runMessages'
import { useMcStore } from '../store/mcStore'
import { useSimStore } from '../store/simStore'
import { useT } from '../i18n'
import { useDialogFocus } from './useDialogFocus'
import { InlineHintNote } from './HintNote'
import { DraftNumberInput } from './DraftNumberInput'
import { DialogScrim } from './DialogScrim'
import { Icon } from '../ui/icons'
import { DialogBoundary } from './DialogBoundary'
import { CrashProbe } from '../dev/crashProbe'
import { crashInRender } from '../dev/crashProbeArm'

// P2 — Monte-Carlo setup. Opens from the simulation strip (an execution mode,
// not an authoring command). Shows an exact memory projection and a time RANGE
// — labelled as a local benchmark or as measured from the last real run, never
// as a parallel prediction. Closing it does not stop a run in progress.

const fmtMs = (ms: number) => (ms < 950 ? `${Math.round(ms / 10) * 10}ms` : `${(ms / 1000).toFixed(1)}s`)
const fmtBytes = (b: number) =>
  b < 1e6 ? `${Math.round(b / 1e3)} KB` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`

// Escape closes (does NOT cancel a run); Tab trapped; focus returns to the
// strip's Monte Carlo button — or, where the row folds it (docs/workbench.md
// §WB7), to the Run menu it is reached from, or ⋯ holding that menu: a
// folded button cannot take focus, which then fell to <body> (2026-10-20)
function mcReturnFocus(): HTMLElement | null {
  const shown = (el: HTMLElement | null) => (el && el.getClientRects().length > 0 ? el : null)
  return (
    shown(document.querySelector<HTMLButtonElement>('.pstrip__mc button')) ??
    shown(document.querySelector<HTMLButtonElement>('[data-menu="run"] > .wb-mb')) ??
    shown(document.querySelector<HTMLButtonElement>('.toolbar__overflow-btn'))
  )
}

/** #898 step 3 — the dialog inside its error boundary (`DialogBoundary`), which App mounts */
export function MonteCarloDialogHost() {
  const t = useT()
  const open = useMcStore((s) => s.dialogOpen)
  const closeDialog = useMcStore((s) => s.closeDialog)
  return (
    <DialogBoundary open={open} title={t('mc.title')} onClose={closeDialog} returnFocusTo={mcReturnFocus}>
      <MonteCarloDialog />
    </DialogBoundary>
  )
}

function MonteCarloDialog() {
  const t = useT()
  const open = useMcStore((s) => s.dialogOpen)
  const closeDialog = useMcStore((s) => s.closeDialog)
  // #471 (Deploy 2, F1) — a refused Converter group: Run does not start, and
  // the dialog shows the run bar's line (mcStore.run guards it as well)
  const groupRefusedCount = useSimStore((s) => s.refusals.length)
  // loop-model/3 (SEMANTICS-M3.md §M3-4) — a kind finding that refuses the run, same posture
  const kindRefusedCount = useSimStore((s) => s.kindRefusals.length)
  const timetableRefusals = useSimStore((s) => s.timetableRefusals)
  const runRefusals = useSimStore((s) => s.runRefusals)
  // #856 — a line whose flow the engine would run as 1 in place of what it says
  const flowRefusals = useSimStore((s) => s.flowRefusals)
  const timetables = useGraphStore((s) => s.timetables)
  // review `initError` (Lumi, 2026-11-21) — a graph the engine cannot initialise:
  // Run does not start and the dialog names the reason, in the run bar's words
  const initError = useSimStore((s) => s.initError)
  const refusedCount = (initError != null ? 1 : 0) + groupRefusedCount + flowRefusals.length + kindRefusedCount + timetableRefusals.length + runRefusals.length
  // iOS Safari keeps its focus-zoom until the field is blurred — drop focus (and
  // dismiss the soft keyboard) before the dialog unmounts so the page returns to
  // 100% (docs/mobile.md §MV4b). No-op on desktop.
  const close = useCallback(() => {
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    closeDialog()
  }, [closeDialog])
  const config = useMcStore((s) => s.config)
  const setConfig = useMcStore((s) => s.setConfig)
  const run = useMcStore((s) => s.run)
  const cancel = useMcStore((s) => s.cancel)
  const status = useMcStore((s) => s.status)
  const progress = useMcStore((s) => s.progress)
  const completedRuns = useMcStore((s) => s.completedRuns)
  // #887 — why the last run failed (the engine's own text, as the run bar lists a step's diagnostics)
  const failedDetail = useMcStore((s) => (s.status === 'error' ? s.errorDetail : null))
  const lastThroughput = useMcStore((s) => s.lastThroughput)

  const nodes = useGraphStore((s) => s.nodes)
  const graphPools = useMemo(
    () =>
      nodes
        .filter((n) => n.data.kind === 'pool')
        .map((n) => ({ id: n.id, label: n.data.label })),
    [nodes],
  )

  // #625 item 5: a probe's answer is kept with the config and the throughput it
  // answers, and "estimating" is derived from them (it was a flag the probe effect
  // set): an estimate is awaited until the answer is for the current ones. A failed
  // probe answers with no estimate; an aborted one does not answer
  const [answer, setAnswer] = useState<{ config: typeof config; lastThroughput: typeof lastThroughput; estimate: CostEstimate | null } | null>(null)
  const probed = answer?.estimate ?? null
  // a graph the engine cannot initialise has nothing to time: no estimate is shown
  // and none is awaited (the probe below does not run for it)
  const estimate = initError != null ? null : probed
  const estimating = initError == null && open && !(answer && answer.config === config && answer.lastThroughput === lastThroughput)
  const probeRef = useRef<AbortController | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)

  // debounced cost probe — on open and on any config change
  useEffect(() => {
    if (!open) return
    // a graph the engine cannot initialise has nothing to time: the probe's first
    // run would throw (review `initError`: an unhandled rejection per opening)
    probeRef.current?.abort()
    if (initError != null) return
    const ac = new AbortController()
    probeRef.current = ac
    const t = window.setTimeout(async () => {
      const g = useGraphStore.getState()
      const prior =
        lastThroughput && lastThroughput.rev === g.simulationRev
          ? { msPerRunStep: lastThroughput.msPerRunStep }
          : undefined
      try {
        const e = await estimateMonteCarloCost(g.nodes, g.edges, config, { signal: ac.signal, prior })
        if (!ac.signal.aborted) setAnswer({ config, lastThroughput, estimate: e })
      } catch {
        // the estimate is advice: a probe that fails shows none (Run's own guards
        // decide whether a run may start), and never escapes as an unhandled rejection
        if (!ac.signal.aborted) setAnswer({ config, lastThroughput, estimate: null })
      }
    }, 300)
    return () => {
      window.clearTimeout(t)
      ac.abort()
    }
  }, [open, config, lastThroughput, initError])

  // Escape closes (does NOT cancel a run); Tab trapped; focus returns as `mcReturnFocus` says
  useDialogFocus(open, dialogRef, close, mcReturnFocus)

  if (!open) return null
  if (import.meta.env.DEV) crashInRender('dialog-self')

  const running = status === 'running'
  const overLimit = estimate?.overLimit ?? false
  // the fields' range rule, unchanged by #422: a whole number, at least `lo`.
  // The fields set it on Enter or blur only; a blank or non-finite text never
  // gets here (`DraftNumberInput`, `commitOnConfirm`)
  const num = (n: number, lo: number) => Math.max(lo, Math.floor(n))

  // tracked-Pool selection. `tracked: []` is the canonical "all" (auto-tracks
  // Pools added later); a strict subset is stored as an explicit graph-order id
  // list. The last remaining Pool cannot be unchecked.
  const allIds = graphPools.map((p) => p.id)
  const trackAll = config.tracked.length === 0
  const isTracked = (id: string) => trackAll || config.tracked.includes(id)
  const onCount = graphPools.filter((p) => isTracked(p.id)).length
  const noPools = graphPools.length === 0

  const toggleTracked = (id: string) => {
    const on = new Set(graphPools.filter((p) => isTracked(p.id)).map((p) => p.id))
    if (on.has(id)) {
      if (on.size <= 1) return // keep at least one
      on.delete(id)
    } else {
      on.add(id)
    }
    setConfig({ tracked: on.size === allIds.length ? [] : allIds.filter((x) => on.has(x)) })
  }

  return (
    <DialogScrim onMouseDown={close}>
      <div
        ref={dialogRef}
        className="mcdlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcdlg-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mcdlg__head">
          <span id="mcdlg-title">{t('mc.title')}</span>
          <button type="button" className="mcdlg__x" onClick={close} aria-label={t('mc.close')}>
            <Icon name="close" />
          </button>
        </div>
        {import.meta.env.DEV ? <CrashProbe at="dialog" /> : null}

        {/* docs/contextual-inline-help.md §CIH3 #2 — first-open orientation
            for a dialog the guided tour deliberately skips (§GT10). */}
        <InlineHintNote id="mc-first-open" trigger={open}>
          {t('hint.mc.body')}
        </InlineHintNote>

        <div className="mcdlg__body">
          <label className="mcdlg__field">
            <span>{t('mc.field.runs')}</span>
            <DraftNumberInput
              min={1}
              step={50}
              value={config.runs}
              disabled={running}
              allowEmpty={false}
              commitOnConfirm
              onCommit={(n) => {
                if (n != null) setConfig({ runs: num(n, 1) })
              }}
            />
          </label>
          <label className="mcdlg__field">
            <span>{t('mc.field.steps')}</span>
            <DraftNumberInput
              min={1}
              step={5}
              value={config.steps}
              disabled={running}
              allowEmpty={false}
              commitOnConfirm
              onCommit={(n) => {
                if (n != null) setConfig({ steps: num(n, 1) })
              }}
            />
          </label>
          <label className="mcdlg__field">
            <span>{t('mc.field.baseSeed')}</span>
            <DraftNumberInput
              min={0}
              step={1}
              value={config.baseSeed}
              disabled={running}
              allowEmpty={false}
              commitOnConfirm
              onCommit={(n) => {
                // #863 — the PlayBar Seed's rule, kept by `setConfig`: an integer wraps into uint32 (shown at
                // once), a fraction is refused and the field goes back to the seed. Only the committed value
                // (Enter / leaving the field) reaches the store; the draft stays in the field.
                if (n != null) setConfig({ baseSeed: n })
              }}
            />
          </label>
          <div className="mcdlg__pools">
            <div className="mcdlg__poolshead">
              <span>
                {noPools
                  ? t('mc.pools.head')
                  : trackAll
                    ? t('mc.pools.headAll')
                    : t('mc.pools.headSome', { n: onCount, total: graphPools.length })}
              </span>
              <button
                type="button"
                className="mcdlg__selectall"
                disabled={running || trackAll || noPools}
                onClick={() => setConfig({ tracked: [] })}
              >
                {t('mc.pools.selectAll')}
              </button>
            </div>
            {noPools ? (
              <p className="mcdlg__note">{t('mc.pools.none')}</p>
            ) : (
              <>
                <div className="mcdlg__poollist" role="group" aria-label={t('mc.pools.group')}>
                  {graphPools.map((p) => {
                    const on = isTracked(p.id)
                    const last = on && onCount === 1
                    return (
                      <label
                        key={p.id}
                        className="mcdlg__pool"
                        dir="auto"
                        title={last ? t('mc.pools.keepOne') : undefined}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={running || last}
                          onChange={() => toggleTracked(p.id)}
                        />
                        {p.label}
                      </label>
                    )
                  })}
                </div>
                <p className="mcdlg__note">{t('mc.pools.keepOne')}</p>
              </>
            )}
          </div>

          <div className={`mcdlg__cost${overLimit ? ' is-over' : ''}`}>
            {estimating && !estimate ? (
              <span>{t('mc.cost.estimating')}</span>
            ) : estimate ? (
              <>
                {estimate.source !== 'none' ? (
                  // #419 item 3 — over the memory limit nothing was probed, so
                  // there is no time band: the memory line and its warning only
                  <span className="mcdlg__costline">
                    <span className="mcdlg__costlabel">
                      {estimate.source === 'measured' ? t('mc.cost.measured') : t('mc.cost.benchmark')}
                    </span>
                    <b dir="ltr">~{fmtMs(estimate.lowMs)}–{fmtMs(estimate.highMs)}</b>
                  </span>
                ) : null}
                <span className="mcdlg__costline">
                  <span className="mcdlg__costlabel">{t('mc.cost.execution')}</span>
                  <span className="mcdlg__path">
                    {estimate.path === 'parallel'
                      ? t('mc.cost.parallel', { workers: estimate.workers })
                      : estimate.fileProtocol
                        ? t('mc.cost.localPause')
                        : t('mc.cost.local')}
                  </span>
                </span>
                <span className="mcdlg__costline">
                  <span className="mcdlg__costlabel">{t('mc.cost.memory')}</span>
                  <span dir="ltr">
                    ~{fmtBytes(estimate.memoryBytes)}
                    {overLimit ? <span className="mcdlg__over">{t('mc.cost.overLimit')}</span> : null}
                  </span>
                </span>
              </>
            ) : (
              <span>—</span>
            )}
          </div>

          {running ? (
            <div
              className="mcdlg__progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
              aria-live="polite"
            >
              <span className="mcdlg__bar" style={{ width: `${progress * 100}%` }} />
              <span className="mcdlg__pct" dir="ltr">
                {completedRuns} / {config.runs}
              </span>
            </div>
          ) : null}
        </div>

        {refusedCount > 0 ? (
          <p className="mcdlg__note mcdlg__refused" role="status">
            {initError != null
              ? t('playbar.initError', { detail: initError })
              : groupRefusedCount > 0
              ? t('playbar.refused', { n: groupRefusedCount })
              : flowRefusals.length > 0
              ? flowRefusalText(flowRefusals[0], useGraphStore.getState().nodes, useGraphStore.getState().edges, t)
              : kindRefusedCount > 0
                ? t('playbar.refused.kinds', { n: kindRefusedCount })
                : timetableRefusals.length > 0
                  ? timetableRefusalText(timetableRefusals[0], timetables, t)
                  : runRefusalText(runRefusals[0], useGraphStore.getState().nodes, t)}
          </p>
        ) : null}

        {/* #887 — a failed run says why once, here, under the run bar's own "Run failed" word: a run the
            engine refused part-way is not kept as a result, and the previous result (if any) stays */}
        {failedDetail != null && !running ? (
          <p className="mcdlg__note mcdlg__failed" role="status" data-testid="mc-failed">
            <span className="mcdlg__failed-title">{t('playbar.mc.failed')}</span>
            {failedDetail ? <span className="mcdlg__failed-detail" dir="auto">{failedDetail}</span> : null}
          </p>
        ) : null}

        <div className="mcdlg__foot">
          {running ? (
            <button type="button" className="btn" onClick={cancel}>
              {t('mc.cancel')}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--run"
              disabled={overLimit || noPools || refusedCount > 0 || (estimating && !estimate)}
              onClick={() => void run()}
            >
              {t('mc.run', { runs: config.runs })}
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            {running ? t('mc.closeKeepRunning') : t('mc.close')}
          </button>
        </div>
      </div>
    </DialogScrim>
  )
}
