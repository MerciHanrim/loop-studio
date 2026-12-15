import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { formatRegisterValue, registerSeriesRuns, registersOfSnapshot } from '../model/model'
import { resolveTimelineSeries } from '../model/timelineSeries'
import { axisMark, axisPad, axisUnit, chartNumber as fmt, compactText, fullText, shownNumber, viewIsOn, viewUnitChoices, type PoolViews } from '../model/viewUnits'
import { documentExportUnits, documentRunRules, documentTableLines, useGraphStore } from '../store/graphStore'
import { currentRegisterOutcomes } from '../store/registers'
import { useMcStore } from '../store/mcStore'
import { useSimStore } from '../store/simStore'
import { selectOverlay, useUiStore } from '../store/uiStore'
import { usePoolViews, useViewUnitsStore } from '../store/viewUnitsStore'
import { useForcedColors, useIsMobile } from '../ui/media'
import { useT } from '../i18n'
import { isolateAuto } from '../i18n/bidiIsolate'
import { downloadCsv } from '../ui/download'
import { buildRunCsv, buildShownRunCsv } from './timelineCsv'
import { seriesDashes } from '../ui/seriesDash'
import { chartPoolColours, ownPoolSeries, ownRegisterSeries } from '../ui/poolColours'
import { stageStateText } from '../ui/stageTag'
import { SeriesMark } from './SeriesMark'
import { RunStrips } from './RunStrip'
import { RATE_STRIP_H, TimetableRateChart } from './TimetableRateChart'
import { useReadTables } from './useReadTables'
import { useRunStrips } from './useRunStrips'
import { DistributionPanel } from './DistributionPanel'
import { PlayBar } from './PlayBar'
import { PanelBoundary } from './PanelBoundary'
import { CrashProbe } from '../dev/crashProbe'
import { TimelineCsvMenu } from './TimelineCsvMenu'
import { TimelineSeriesPopover, type SeriesItem } from './TimelineSeriesPopover'
import { TimelineStepReading, type StepReadingRow } from './TimelineStepReading'
import { Icon } from '../ui/icons'
import { stripWordPad } from '../ui/stripEndLabels'
import { stripStatusRef } from './stripStatusStore'

// A — chart discipline: the canvas token, carried down onto the time axis.
// Data line = resource-track weight; current value = the same solid Bead;
// only the latest point is marked. No area fill, no gradient.

const PAD = { l: 40, r: 20, t: 14, b: 20 }
/** #538 — how far above the x axis the lowest end label's centre may sit, so its box ends
 *  above the "step N" label's (measured: 4 px of overlap when centred on the axis) */
const END_LABEL_CLEAR = 6
// a series' colour: its flow colour, else the chart palette (`--series-*`) by index, told apart
// where drawn lines share one — one rule with the Distribution chart (ui/poolColours.ts)

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

const NICE = [1, 1.2, 1.4, 1.5, 1.6, 1.8, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10]
function niceCeil(v: number): number {
  if (v <= 0) return 1
  // #869 — the top of an axis is a double: a peak near the largest double tops out there (the
  // round step above it, or the peak times 1.12, would be Infinity and the axis NaN)
  if (!(v < Number.MAX_VALUE)) return Number.MAX_VALUE
  const mag = 10 ** Math.floor(Math.log10(v))
  const n = v / mag
  const step = NICE.find((s) => n <= s + 1e-9) ?? 10
  return Math.min(step * mag, Number.MAX_VALUE)
}

function exportRunCsv(pools: { id: string; label: string }[], series: { step: number; values: Record<string, number> }[]) {
  const units = documentExportUnits()
  downloadCsv(buildRunCsv(pools.map((p) => ({ ...p, unit: units.get(p.id) })), series, documentTableLines(), documentRunRules()), 'loop-studio-run.csv')
}

/** SEMANTICS-M4.md §M4-8 — the file with shown values, its own name so it is
 *  never taken for the plain one */
function exportShownRunCsv(pools: { id: string; label: string }[], series: { step: number; values: Record<string, number> }[], views: PoolViews) {
  const units = documentExportUnits()
  downloadCsv(buildShownRunCsv(pools.map((p) => ({ ...p, unit: units.get(p.id), view: views.get(p.id) })), series, documentTableLines(), documentRunRules()), 'loop-studio-run-shown.csv')
}

export function TimelineChart() {
  const t = useT()
  // docs/timeline-series-contract.md §7 — screen state only, never persisted.
  // The workbench (2026-10, step 5): the analysis area is OPEN from the start
  // (`ANALYSIS_DEFAULT`, the mock-up's 152 px, raised before the first paint to
  // the measured least height below, #534); the user can fold it to the run
  // row and open it again, and resize it with the splitter above it. Only the
  // user folds or opens it: a run, a step or a Monte-Carlo result never does
  // (Lumi, 2026-10-20). Its own height changes are rises to a floor: the
  // least height, the comfortable height with strips and the Distribution
  // view's minimum, below.
  const [collapsed, setCollapsed] = useState(false)
  const [height, setHeight] = useState(ANALYSIS_DEFAULT)
  const plotRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 760, h: 116 })
  const isMobile = useIsMobile()
  const forced = useForcedColors()
  const overlay = useUiStore(selectOverlay)
  const closeOverlay = useUiStore((s) => s.closeOverlay)

  const series = useSimStore((s) => s.series)
  const status = useSimStore((s) => s.status)
  const stepIndex = useSimStore((s) => s.stepIndex)
  const arrivedPoolIds = useSimStore((s) => s.arrivedPoolIds)
  const timelineSeries = useSimStore((s) => s.timelineSeries)
  const toggleTimelineSeries = useSimStore((s) => s.toggleTimelineSeries)
  const setTimelineSeries = useSimStore((s) => s.setTimelineSeries)
  const nodes = useGraphStore((s) => s.nodes)
  const kinds = useGraphStore((s) => s.kinds)
  // SEMANTICS-M4.md §M4-8 — how each Pool reads: screen state, never the run
  const views = usePoolViews()
  const chosenUnits = useViewUnitsStore((s) => s.views)
  const setViewUnit = useViewUnitsStore((s) => s.setViewUnit)

  const mcResult = useMcStore((s) => s.result)
  const mcView = useMcStore((s) => s.view)
  const setMcView = useMcStore((s) => s.setView)
  const showDistribution = mcResult != null && mcView === 'distribution'

  // The Distribution view needs more room than the live chart (Lumi,
  // 2026-10-20: at the 152 px default its band chart was 0 px tall and its
  // Pool select sat past the area's edge). Entering it raises an area lower
  // than `DISTRIBUTION_MIN` to that height — never past what leaves the canvas
  // its minimum, where the view scrolls inside instead — and leaves a taller
  // one as it is; leaving it brings back the height from before. The fold, the
  // run and the canvas's zoom are untouched.
  const areaRef = useRef<HTMLDivElement>(null)
  // the column's height, kept from a ResizeObserver, so render reads state and not the DOM
  // (#625 item 5, refs); before the first report it is the old fallback, 600
  const [colHeight, setColHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const col = areaRef.current?.closest('.canvas-col') as HTMLElement | null
    if (!col || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setColHeight(col.clientHeight))
    ro.observe(col)
    return () => ro.disconnect()
  }, [])
  // SEMANTICS-M5.md §M5-11 — a table's rate strip needs room under the chart too,
  // by the same rule: raised to it, a taller area left as it is, and the height
  // from before coming back when no line reads a table any more
  const readTables = useReadTables()
  const runStrips = useRunStrips()
  // #538 — the Timeline tabs (Lumi, 2026-11-10): with two or more strips the pools' chart and
  // the strips are two tabs in ONE area of a fixed height (216 px with nothing above the chart),
  // one strip at a time, picked from a list in its tab. A tab never changes the area's height;
  // only the run guide line and the notices raise it. One strip stays under the chart as before.
  // The phone's sheet keeps its stacked strips.
  const stripCount = readTables.length + runStrips.length
  // #532 — the strips' end words stand in a gutter right of the plot; the chart keeps the same
  // right padding, so a step sits at one x in the chart and in its strips. The chart's own end
  // values stay inside its plot (Lumi, 2026-11-11).
  const padR = stripCount > 0 ? stripWordPad([t('timeline.run.endTarget'), t('timeline.run.endRan'), t('timeline.rate.endAvailable'), t('timeline.rate.endMoved')], PAD.r) : PAD.r
  const tabbed =!isMobile && !showDistribution && stripCount >= 2
  const [tab, setTab] = useState<'stock' | 'strips'>('stock')
  const onStrips = tabbed && tab === 'strips'
  const tabsId = useId()
  const stripChoices = useMemo(
    () => [
      ...readTables.map((tb) => ({ key: `table:${tb.id}`, label: `${tb.label} (${tb.unit})` })),
      ...runStrips.map((g) => ({ key: `run:${g.id}`, label: t('timeline.run.name', { label: isolateAuto(g.label) }) })),
    ],
    [readTables, runStrips, t],
  )
  // the picked strip by its id, so it stays picked across tab switches and edits; a strip
  // that is gone falls back to the first
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const picked = stripChoices.find((s) => s.key === pickedKey) ?? stripChoices[0]
  const rateStrips = showDistribution || tabbed ? 0 : Math.min(stripCount, 2)
  const floorWanted = showDistribution ? DISTRIBUTION_MIN : rateStrips > 0 ? ANALYSIS_DEFAULT + STRIP_PLOT_EXTRA + rateStrips * RATE_STRIP_H : null
  // #534 (decided 2026-11-08) — the least the area can be is what is on screen: the
  // splitter, the run row, one notice row when there are run notices, the panel's head,
  // the chart's floor (`PLOT_MIN`) and one strip when there are strips. Short of room, the
  // notices and the strips give way first and scroll inside (workbench.css); the chart keeps
  // its floor. Measured from the page after every render, because the run row wraps in a
  // narrow window or a long language; state changes only when a number does. #537 — the run
  // guide's lines under the run row (a pause's reason, the checked-range note) count whole:
  // they stay in view, so they must not take the strip's or the chart's room.
  const [measured, setMeasured] = useState<{ floor: number; panel: number; notice: number } | null>(null)
  // What the page holds changes with the run row's wrapping, its guide lines, the notices and
  // the language, not with one input, and most of it is the run row's (PlayBar), which also
  // re-renders on its own. So it is measured when the view's layout switches (the fold, the
  // phone, the Distribution view, the tabs), then whenever a measured part changes size (a
  // ResizeObserver) or the area's content changes (a MutationObserver: a part mounting or
  // going, a notice's text), applied at once (flushSync). State is set only when a number
  // changes, and the observers watch sizes and content, not the style and attributes the new
  // numbers set, so a measurement does not set off another (#625 item 5).
  const measureFloor = useEffectEvent(() => {
    const area = areaRef.current
    const next = (() => {
      if (!area || collapsed || isMobile || showDistribution) return null
      const h = (sel: string) => (area.querySelector(sel) as HTMLElement | null)?.offsetHeight ?? 0
      const diag = area.querySelector('.pstrip-diag') as HTMLElement | null
      const notice = diag ? noticeRowEnd(diag) : 0
      // #538 — in tabs a strip is a tab of its own, never under the chart: no strip term
      const strips = !tabbed && area.querySelector('.timeline__rates') ? RATE_STRIP_H : 0
      const panel = Math.ceil(PANEL_BORDER + h('.timeline__head') + PLOT_MIN + strips)
      return { floor: Math.ceil(h('.wb-splitter') + h('.pstrip') + h('.pstrip-guide') + notice) + panel, panel, notice }
    })()
    if (next?.floor !== measured?.floor || next?.panel !== measured?.panel || next?.notice !== measured?.notice) setMeasured(next)
  })
  useLayoutEffect(() => {
    measureFloor()
    const area = areaRef.current
    // folded, on the phone or in the Distribution view there is no floor to keep: no observers
    if (!area || collapsed || isMobile || showDistribution || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return
    const apply = () => flushSync(() => measureFloor())
    const sizes = new ResizeObserver(apply)
    const observeParts = () => {
      sizes.disconnect()
      for (const el of area.querySelectorAll(FLOOR_PARTS)) sizes.observe(el)
    }
    observeParts()
    const content = new MutationObserver(() => {
      observeParts()
      apply()
    })
    content.observe(area, { childList: true, subtree: true, characterData: true })
    return () => {
      sizes.disconnect()
      content.disconnect()
    }
  }, [collapsed, isMobile, showDistribution, tabbed])
  const measuredFloor = measured?.floor ?? null
  const maxHeight = Math.max(ANALYSIS_MIN, (colHeight ?? 600) - ANALYSIS_CANVAS_MIN)
  const areaMin = Math.min(showDistribution ? DISTRIBUTION_MIN : Math.max(ANALYSIS_MIN, measuredFloor ?? ANALYSIS_MIN), maxHeight)
  // an area under its floor (notices or a strip just appeared) rises to it; a hard
  // floor, unlike the comfortable height below, so the height is one of its inputs. An
  // area over its most (the window made shorter, or opened short before the column's
  // first report) comes down to it, so the canvas keeps its least (#625 item 5)
  // #625 item 5: this and the view's floor below are adjusted during render (they were
  // two layout effects in one commit), and only together: both read this render's
  // height, so entering a view saves the height from before this clamp raised it (moved
  // alone, the clamp raised it first and leaving gave the raised height back)
  if (!isMobile && !collapsed) {
    if (height < areaMin) setHeight(areaMin)
    else if (height > maxHeight) setHeight(maxHeight)
  }
  // the switch alone decides; a resize inside the view is the splitter's. The height is
  // read when the view's floor (or the phone) changes, not watched; the height from
  // before it is kept until the view is left. The most is the column's, from state
  const [viewFloorFor, setViewFloorFor] = useState<{ floorWanted: number | null; isMobile: boolean } | null>(null)
  const [heightBeforeView, setHeightBeforeView] = useState<number | null>(null)
  if (viewFloorFor === null || viewFloorFor.floorWanted !== floorWanted || viewFloorFor.isMobile !== isMobile) {
    setViewFloorFor({ floorWanted, isMobile })
    if (!isMobile) {
      if (floorWanted != null) {
        if (heightBeforeView == null) setHeightBeforeView(height)
        const floor = Math.min(floorWanted, maxHeight)
        if (height < floor) setHeight(floor)
      } else if (heightBeforeView != null) {
        setHeight(heightBeforeView)
        setHeightBeforeView(null)
      }
    }
  }

  // #538 — on the strips tab the chart is hidden, so its box gives no width: the strip's
  // own panel gives it (the height stays the chart's, unchanged)
  const ratesRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ratesRef.current
    if (!el || !onStrips || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.getBoundingClientRect().width)
      if (w > 0) setSize((prev) => (prev.w === w ? prev : { w, h: prev.h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [onStrips])
  useEffect(() => {
    const el = plotRef.current
    if (!el) return
    const apply = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        setSize((prev) => {
          const w = Math.round(r.width)
          const h = Math.round(r.height)
          return prev.w === w && prev.h === h ? prev : { w, h }
        })
      }
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
    // `tabbed`: the plot moves into (or out of) its tab panel, a new element to observe
  }, [collapsed, isMobile, overlay, tabbed])

  // each Pool's own colour (its flow colour, else the palette by index); `pools` below is what
  // the chart draws, once a shared colour is told apart
  const poolsOwn = useMemo(() => ownPoolSeries(nodes, forced), [nodes, forced])
  // loop-model/1 §M3.5 — R(t) per committed snapshot for each Register.
  // Nothing stored: recomputed from `series[i].values` + the live graph.
  const registers = useMemo(() => ownRegisterSeries(nodes, poolsOwn.length, forced), [nodes, poolsOwn.length, forced])

  // `timelineSeries` (simStore, UI-only) is the stored choice — `auto`, `'all'`
  // or an explicit id list (Pool AND Register ids). What is DRAWN is its
  // resolution over the current series in document order
  // (`resolveTimelineSeries`, docs/timeline-series-contract.md §3 / §4): `auto`
  // caps at DEFAULT_SERIES_CAP, `'all'` is every series, a list is exactly
  // itself minus ids that no longer exist. The cap applies to what is
  // rendered — line, segment and bead — not only to the legend.
  const allSeriesIds = useMemo(
    () => [...poolsOwn.map((p) => p.id), ...registers.map((r) => r.id)],
    [poolsOwn, registers],
  )
  const drawnIds = useMemo(
    () => resolveTimelineSeries(timelineSeries, allSeriesIds),
    [timelineSeries, allSeriesIds],
  )
  const drawnSet = useMemo(() => new Set(drawnIds), [drawnIds])
  // the pattern follows the OWN colour; where it applies, a later line also takes a palette
  // colour of its own (Hanrim / Lumi, 2026-11-11), the same in the line, the legend, the series
  // list and the step reading. Not under forced colours: the palette there is by index already.
  const dashes = useMemo(() => seriesDashes(poolsOwn, drawnSet), [poolsOwn, drawnSet])
  const pools = useMemo(() => {
    const colours = chartPoolColours(poolsOwn, drawnSet, forced)
    return poolsOwn.map((p) => ({ ...p, color: colours.get(p.id) ?? p.color }))
  }, [poolsOwn, drawnSet, forced])
  const shownPools = useMemo(() => pools.filter((p) => drawnSet.has(p.id)).map((p) => ({ ...p, dash: dashes.get(p.id) })), [pools, drawnSet, dashes])
  const shownRegisters = useMemo(() => registers.filter((r) => drawnSet.has(r.id)), [registers, drawnSet])
  // one `registersOfSnapshot` per UNIQUE historical snapshot (§M3.5). The live
  // "current step" read reuses the shared `currentRegisterOutcomes` cache so
  // the Canvas / Inspector / this legend never re-evaluate it.
  const regByStep = useMemo(() => {
    if (registers.length === 0) return []
    return series.map((pt) => ({ step: pt.step, outcomes: registersOfSnapshot(nodes, pt.values) }))
  }, [series, nodes, registers.length])
  const currentOutcomes = currentRegisterOutcomes(nodes, useSimStore((s) => s.values))

  // ── the legend: ALWAYS ONE ROW (contract §5), holding a chip for EVERY drawn
  // series (Lumi, 2026-10-20: a drawn line's name is never reachable only
  // through the selector or a step reading). The chips scroll sideways in their
  // own strip beside the selector trigger and the CSV control, which keep
  // their place; a side with chips past the edge is faded and shows how many
  // ("+N", a click scrolls that way). The wheel scrolls the strip; a touch
  // pans it; Tab moves through the chips and each focused chip scrolls into
  // view.
  const chipText = (id: string, isReg: boolean): string => {
    if (isReg) {
      const cur = currentOutcomes.get(id)
      return cur && !cur.invalid ? formatRegisterValue(cur.value) : cur ? '—' : '·'
    }
    const last = series.length ? series[series.length - 1].values[id] ?? 0 : 0
    return compactText(last, views.get(id))
  }
  const chips = useMemo(
    () => [
      ...shownPools.map((p) => ({ ...p, isReg: false })),
      ...shownRegisters.map((r) => ({ ...r, dash: undefined, isReg: true })),
    ],
    [shownPools, shownRegisters],
  )
  const hasRun = series.length >= 2
  const keysRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const csvRef = useRef<HTMLButtonElement>(null)
  // how many chips lie past each edge of the strip, in reading order
  const [past, setPast] = useState({ start: 0, end: 0 })
  // bumped by the strip's ResizeObserver and by the web font landing — the
  // two width changes no rendered value announces
  const [measureTick, setMeasureTick] = useState(0)
  const seriesTotal = allSeriesIds.length
  const seriesShown = drawnIds.length
  const unitChoices = useMemo(() => viewUnitChoices(nodes, kinds, chosenUnits), [nodes, kinds, chosenUnits])
  const anyViewOn = useMemo(() => viewIsOn(pools.map((p) => p.id), views), [pools, views])
  const measurePast = useCallback(() => {
    const keys = keysRef.current
    if (!keys) return
    // judged as if the marks were not there: they take room only while the
    // strip overflows, so a strip that would fit WITHOUT them fits (else a
    // window widened just enough would keep them, and the overflow, forever)
    let marks = 0
    for (const m of keys.parentElement?.querySelectorAll<HTMLElement>('.timeline__past') ?? []) marks += m.getBoundingClientRect().width + 6
    if (keys.scrollWidth <= keys.clientWidth + marks + 1) {
      setPast((prev) => (prev.start === 0 && prev.end === 0 ? prev : { start: 0, end: 0 }))
      return
    }
    const r = keys.getBoundingClientRect()
    let left = 0
    let right = 0
    for (const el of keys.children) {
      const b = el.getBoundingClientRect()
      if (b.left < r.left - 1) left++
      else if (b.right > r.right + 1) right++
    }
    const rtl = getComputedStyle(keys).direction === 'rtl'
    const next = rtl ? { start: right, end: left } : { start: left, end: right }
    setPast((prev) => (prev.start === next.start && prev.end === next.end ? prev : next))
  }, [])
  useLayoutEffect(measurePast, [measurePast, chips, series, currentOutcomes, seriesShown, seriesTotal, hasRun, showDistribution, size.w, measureTick, t, views])
  useEffect(() => {
    const keys = keysRef.current
    if (!keys) return
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => setMeasureTick((x) => x + 1))
    ro?.observe(keys)
    document.fonts?.ready.then(() => setMeasureTick((x) => x + 1)).catch(() => {})
    // a vertical wheel scrolls the strip sideways while it has room to go
    const onWheel = (e: WheelEvent) => {
      if (keys.scrollWidth <= keys.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
      const before = keys.scrollLeft
      keys.scrollLeft += getComputedStyle(keys).direction === 'rtl' ? -e.deltaY : e.deltaY
      if (keys.scrollLeft !== before) e.preventDefault()
    }
    keys.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      ro?.disconnect()
      keys.removeEventListener('wheel', onWheel)
    }
  }, [collapsed, isMobile, overlay])
  /** one strip's width toward the reading START (-1) or END (+1) */
  const scrollKeys = (toward: -1 | 1) => {
    const keys = keysRef.current
    if (!keys) return
    const rtl = getComputedStyle(keys).direction === 'rtl'
    keys.scrollBy({ left: toward * (rtl ? -1 : 1) * Math.max(40, keys.clientWidth * 0.8), behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  // a "+N" mark is pressed by pointer events, not `click`: a tap on it (a
  // plain span) produced no click on a touch screen (measured 2026-10-20,
  // 1024 × 768 touch); a press that moves more than 8 px is a drag, ignored
  const pressAt = useRef<{ x: number; y: number } | null>(null)
  const pressToScroll = (toward: -1 | 1) => ({
    onPointerDown: (e: React.PointerEvent) => {
      pressAt.current = { x: e.clientX, y: e.clientY }
    },
    onPointerUp: (e: React.PointerEvent) => {
      const at = pressAt.current
      pressAt.current = null
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) <= 8) scrollKeys(toward)
    },
  })

  // ── the series selector (contract §6)
  const popoverId = useId()
  const [selectorOpen, setSelectorOpen] = useState(false)
  const selectorItems = useMemo<SeriesItem[]>(
    () => [
      ...pools.map((p) => ({ id: p.id, label: p.label, color: p.color, dash: dashes.get(p.id), isRegister: false })),
      ...registers.map((r) => ({ id: r.id, label: r.label, color: r.color, isRegister: true })),
    ],
    [pools, registers, dashes],
  )
  const closeSelector = (opts: { focusAnchor: boolean }) => {
    setSelectorOpen(false)
    if (opts.focusAnchor) triggerRef.current?.focus()
  }

  // ── the step reading (./TimelineStepReading): a picked RECORDED step, held
  // by its entry in `series` rather than by its number. A step appends to
  // `series` and keeps every entry, so the reading stays while the run goes
  // on; a reset, a restored snapshot or another document builds a new
  // `series`, and the record's own trimming drops its oldest entries — in each
  // case the entry is gone, and so is the reading. It never changes the run.
  const [pinned, setPinned] = useState<(typeof series)[number] | null>(null)
  const pinIdx = pinned ? series.indexOf(pinned) : -1
  // a pick whose entry has left `series` is let go during render (#625 item 5: it was an effect),
  // so the Escape key, the only thing that reads `pinned` itself, is not taken by a gone pick
  if (pinned && pinIdx < 0) setPinned(null)
  // #525 — a mouse or a pen over the plot PREVIEWS the recorded step nearest to it, as
  // the strips below read the step under the pointer. Held by its entry like the pick,
  // so a step recorded during Play does not move it; the pointer leaving ends it. With
  // a step picked, the reading shows the previewed values and returns to the picked
  // ones; the picked line stays. Never on touch, never on the distribution. An entry a
  // reset or another document dropped is simply not found, so it previews nothing.
  const [peek, setPeek] = useState<(typeof series)[number] | null>(null)
  const peekIdx = peek && !showDistribution ? series.indexOf(peek) : -1

  const view = useMemo(() => {
    const { w, h } = size
    // SEMANTICS-M4.md §M4-8 — one number line: a point's height is the number
    // shown for it, so a tick is true of every series in its own unit
    const heightOf = (id: string, value: number) => shownNumber(value, views.get(id))
    // #869 — a Pool whose number in its view unit passes the largest double has no height on
    // this line: it is not drawn, and the chart says so (`overRange`), never drawn at the top
    const overRange = new Set<string>()
    for (const pt of series) for (const p of shownPools) if (!Number.isFinite(heightOf(p.id, pt.values[p.id] ?? 0))) overRange.add(p.id)
    const drawnPools = overRange.size ? shownPools.filter((p) => !overRange.has(p.id)) : shownPools
    let peak = 0
    let maxStep = 1
    for (const pt of series) {
      maxStep = Math.max(maxStep, pt.step)
      for (const p of drawnPools) peak = Math.max(peak, heightOf(p.id, pt.values[p.id] ?? 0))
    }
    // Rolling X domain: the series holds only the last MAX_SERIES steps, so the
    // axis runs from the EARLIEST retained step, not from 0 — otherwise a
    // trimmed run draws starting a fraction of the way in and appears to shrink
    // toward the right as more of the head is dropped. Internal `pt.step`
    // numbers are untouched; only the mapping to pixels changes.
    const minStep = series.length ? series[0].step : 0
    const domainSpan = Math.max(1, maxStep - minStep)
    const top = niceCeil(peak * 1.12) // (#869: at most the largest double)
    const poolIds = shownPools.map((p) => p.id)
    const on = viewIsOn(poolIds, views)
    const mark = on ? axisMark : fmt
    const padL = on ? axisPad([mark(top), mark(top / 2)], PAD.l) : PAD.l
    const iw = w - padL - padR
    const ih = h - PAD.t - PAD.b
    const x = (stp: number) => padL + ((stp - minStep) / domainSpan) * iw
    const y = (v: number) => PAD.t + ih - (v / top) * ih

    // Register lines use an independent min/max range (values may be negative)
    // and BREAK into separate subpaths at any step where R(t) is invalid — a
    // gap, never bridged (§M6.2). Run-splitting is `registerSeriesRuns`.
    const runsById = new Map(shownRegisters.map((r) => [r.id, registerSeriesRuns(regByStep, r.id)]))
    let rlo = Infinity
    let rhi = -Infinity
    for (const runs of runsById.values()) {
      for (const run of runs) {
        for (const p of run) {
          rlo = Math.min(rlo, p.value)
          rhi = Math.max(rhi, p.value)
        }
      }
    }
    const haveReg = Number.isFinite(rlo) && Number.isFinite(rhi)
    const span = haveReg ? rhi - rlo || 1 : 1
    const ry = (v: number) => PAD.t + ih - ((v - rlo) / span) * ih
    const regLines = shownRegisters.map((r) => {
      const runs = runsById.get(r.id) ?? []
      const d = runs
        .map((run) =>
          run.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(p.step).toFixed(1)} ${ry(p.value).toFixed(1)}`).join(' '),
        )
        .join(' ')
      const lastRun = runs.length ? runs[runs.length - 1] : null
      const lastValid = lastRun ? lastRun[lastRun.length - 1] : null
      return {
        id: r.id,
        color: r.color,
        d,
        runCount: runs.length,
        lastValid,
        endX: lastValid ? x(lastValid.step) : 0,
        endY: lastValid ? ry(lastValid.value) : 0,
      }
    })

    const lines = drawnPools.map((p) => {
      const last = series.length ? series[series.length - 1].values[p.id] ?? 0 : 0
      let seg: { d: string; len: number } | null = null
      if (series.length >= 2) {
        const a = series[series.length - 2]
        const b = series[series.length - 1]
        const ax = x(a.step)
        const ay = y(heightOf(p.id, a.values[p.id] ?? 0))
        const bx = x(b.step)
        const by = y(heightOf(p.id, b.values[p.id] ?? 0))
        seg = {
          d: `M ${ax.toFixed(1)} ${ay.toFixed(1)} L ${bx.toFixed(1)} ${by.toFixed(1)}`,
          len: Math.max(1, Math.round(Math.hypot(bx - ax, by - ay))),
        }
      }
      return {
        id: p.id,
        color: p.color,
        dash: p.dash,
        last,
        d: series
          .map(
            (pt, i) =>
              `${i === 0 ? 'M' : 'L'} ${x(pt.step).toFixed(1)} ${y(heightOf(p.id, pt.values[p.id] ?? 0)).toFixed(1)}`,
          )
          .join(' '),
        endX: x(maxStep),
        endY: y(heightOf(p.id, last)),
        seg,
      }
    })

    // ── endpoint value labels — every dot stays at its real (endX, endY); only
    // the LABELS are laid out to avoid collision. Deterministic: candidates
    // sorted by (y, id); a relaxation pulls each back toward its own dot so an
    // uncrowded label (a lone high value) keeps its exact spot with no leader,
    // and only the crowded ones move. When the band cannot hold every label at
    // the min gap the extras collapse into a "+N" chip (legend order wins — the
    // legend already lists every series and its value). ──────────────────────
    const LABEL_GAP = 16 // ≈ .timeline__endlabel rendered box (~14px) + breathing
    const labelLo = PAD.t + 2
    // #538 (Lumi, 2026-11-10) — the lowest label (and "+N") stays clear of the x axis's
    // "step N" label under the chart's right end: centred on the axis line it overlapped
    // that label by 4 px (the MMO Template's Deaths at step 30, at the 140 px floor)
    const labelHi = h - PAD.b - END_LABEL_CLEAR
    const bandFit = Math.max(1, Math.floor((labelHi - labelLo) / LABEL_GAP) + 1)

    let endLabels = lines
      .map((l, rank) => ({ id: l.id, color: l.color, dash: l.dash, x: l.endX, dotY: l.endY, text: compactText(l.last, views.get(l.id)), labelY: l.endY, rank }))
      .sort((a, b) => a.dotY - b.dotY || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

    let endMore: { count: number; x: number; y: number } | null = null
    const total = endLabels.length
    if (total > bandFit) {
      const keep = Math.max(1, bandFit - 1) // reserve one slot for the chip
      const kept = new Set([...endLabels].sort((a, b) => a.rank - b.rank).slice(0, keep).map((e) => e.id))
      endMore = { count: total - kept.size, x: endLabels[0].x, y: labelHi }
      endLabels = endLabels.filter((e) => kept.has(e.id))
    }

    const n = endLabels.length
    const allDotY = endLabels.map((e) => e.dotY)
    if (n > 0) {
      // A: top-down min-gap. B: bottom-up min-gap + bottom bound (a label with
      // slack drifts back toward its dot). C: top-down again for the top bound.
      const bottom = endMore ? labelHi - LABEL_GAP : labelHi
      for (let i = 1; i < n; i++) {
        endLabels[i].labelY = Math.max(endLabels[i].labelY, endLabels[i - 1].labelY + LABEL_GAP)
      }
      endLabels[n - 1].labelY = Math.min(endLabels[n - 1].labelY, bottom)
      for (let i = n - 2; i >= 0; i--) {
        endLabels[i].labelY = Math.min(endLabels[i].labelY, endLabels[i + 1].labelY - LABEL_GAP)
      }
      endLabels[0].labelY = Math.max(endLabels[0].labelY, labelLo)
      for (let i = 1; i < n; i++) {
        endLabels[i].labelY = Math.max(endLabels[i].labelY, endLabels[i - 1].labelY + LABEL_GAP)
      }
    }
    // a label carries a leader when it was moved OR when its dot shares space
    // with another series' dot (so the label alone can't say which dot it names)
    const endLabelsOut = endLabels.map((e, i) => {
      const nearestOther = Math.min(
        Infinity,
        ...allDotY.filter((_, j) => j !== i).map((dy) => Math.abs(dy - e.dotY)),
      )
      return { ...e, leader: Math.abs(e.labelY - e.dotY) > 3 || nearestOther < LABEL_GAP }
    })

    const guideX = status === 'paused' && maxStep > 0 ? x(stepIndex) : null
    return { w, h, top, padL, mark, axis: axisUnit(poolIds, views), minStep, maxStep, x, y, lines, regLines, guideX, endLabels: endLabelsOut, endMore, overRange: shownPools.filter((p) => overRange.has(p.id)) }
  }, [series, shownPools, shownRegisters, regByStep, status, stepIndex, size, views, padR])

  const rm = reducedMotion()
  const { w, h } = view

  /** the recorded step nearest to a point of the plot, by its x */
  const nearestIdx = (px: number): number => {
    let best = -1
    let bestD = Infinity
    series.forEach((pt, i) => {
      const d = Math.abs(view.x(pt.step) - px)
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    return best
  }
  const pinAt = (i: number) => {
    const pt = series[i]
    if (pt) setPinned(pt)
  }
  const readingRows = (idx: number): StepReadingRow[] => {
    if (idx < 0) return []
    const pt = series[idx]
    const outcomes = regByStep[idx]?.outcomes
    return [
      ...shownPools.map((p) => ({ id: p.id, label: p.label, color: p.color, dash: p.dash, value: fullText(pt.values[p.id] ?? 0, views.get(p.id)), isRegister: false })),
      ...shownRegisters.map((r) => {
        const o = outcomes?.get(r.id)
        return { id: r.id, label: r.label, color: r.color, value: o && !o.invalid ? formatRegisterValue(o.value) : '—', isRegister: true }
      }),
      // the strips' numbers, for a keyboard that has no pointer to hover them with
      ...runStrips.map((g) => {
        const report = pt.runs?.find((r) => r.members[0] === g.id)
        return { id: `run:${g.id}`, label: g.label, color: 'var(--ink-2)', value: report ? stageStateText(t, report) : '—', isRegister: false }
      }),
    ]
  }
  const pinX = pinIdx >= 0 ? view.x(series[pinIdx].step) : null
  /** a preview of a step other than the picked one */
  const previewing = peekIdx >= 0 && peekIdx !== pinIdx
  const peekX = previewing ? view.x(series[peekIdx].step) : null
  const readIdx = previewing ? peekIdx : pinIdx
  /** the step reading's keyboard, on the chart and (#538) on the strips tab's strip: the
   *  arrow keys walk the recorded steps, Home / End go to the ends, Escape lets go */
  const onReadingKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!hasRun || e.target !== e.currentTarget) return
    const last = series.length - 1
    const from = pinIdx >= 0 ? pinIdx : null
    let next: number | null = null
    if (e.key === 'ArrowLeft') next = from == null ? last : Math.max(0, from - 1)
    else if (e.key === 'ArrowRight') next = from == null ? last : Math.min(last, from + 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = last
    else if (e.key === 'Escape' && pinned) {
      e.preventDefault()
      e.stopPropagation()
      setPinned(null)
      return
    }
    if (next == null) return
    e.preventDefault()
    // the keys read the picked step, even with the mouse resting on the plot
    setPeek(null)
    pinAt(next)
  }
  /** #538 — the pinned step, read on the strips tab's strip too */
  const pinStep = tabbed && pinIdx >= 0 ? series[pinIdx].step : null
  const panel = (
        <div className="timeline__panel">
          <div className="timeline__head">
            {mcResult != null ? (
              <span className="timeline__viewswitch" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={!showDistribution}
                  className={`timeline__viewtab${!showDistribution ? ' is-on' : ''}`}
                  onClick={() => setMcView('live')}
                >
                  {t('timeline.view.live')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={showDistribution}
                  className={`timeline__viewtab${showDistribution ? ' is-on' : ''}`}
                  onClick={() => setMcView('distribution')}
                >
                  {t('timeline.view.distribution')}
                </button>
              </span>
            ) : (
              <span className="timeline__title">{t('timeline.title')}</span>
            )}
            {tabbed ? (
              // #538 — a tablist: one Tab stop on the chosen tab, Left / Right / Home / End
              // move and choose (selection follows focus), each tab controls its panel
              <span
                className="timeline__viewswitch timeline__tabs"
                role="tablist"
                aria-label={t('timeline.title')}
                onKeyDown={(e) => {
                  const order: ('stock' | 'strips')[] = ['stock', 'strips']
                  const at = order.indexOf(tab)
                  const next = e.key === 'ArrowRight' ? order[(at + 1) % 2] : e.key === 'ArrowLeft' ? order[(at + 1) % 2] : e.key === 'Home' ? 'stock' : e.key === 'End' ? 'strips' : null
                  if (!next) return
                  e.preventDefault()
                  setTab(next)
                  e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus()
                }}
              >
                {(['stock', 'strips'] as const).map((k) => (
                  <button
                    key={k}
                    id={`${tabsId}-tab-${k}`}
                    type="button"
                    role="tab"
                    data-tab={k}
                    aria-selected={tab === k}
                    aria-controls={`${tabsId}-panel-${k}`}
                    tabIndex={tab === k ? 0 : -1}
                    className={`timeline__viewtab${tab === k ? ' is-on' : ''}`}
                    onClick={() => setTab(k)}
                  >
                    {t(k === 'stock' ? 'timeline.tab.stock' : 'timeline.tab.strips')}
                  </button>
                ))}
              </span>
            ) : null}
            <span className="timeline__legend" hidden={showDistribution}>
              {/* every drawn series' chip, in a strip that scrolls sideways;
                  "+N" on a side says how many lie past that edge (pointer
                  only: Tab reaches every chip, and a screen reader reads them
                  all) */}
              {/* while the strip overflows at all, BOTH edge marks keep their
                  room (an empty one is invisible), so the strip's width does
                  not change as it scrolls — a mark appearing had narrowed it
                  and left the last chip short of the edge (2026-10-20) */}
              {/* #538 — the chips name the pools' lines, so on the strips tab they give way;
                  their room stays (visibility), so Series and CSV do not move with the tab */}
              <span className={`timeline__keyrow${past.start ? ' has-past-start' : ''}${past.end ? ' has-past-end' : ''}${onStrips ? ' is-off' : ''}`}>
                {past.start || past.end ? (
                  <span className={`timeline__past timeline__past--start${past.start ? '' : ' is-empty'}`} dir="ltr" aria-hidden="true" {...pressToScroll(-1)}>
                    +{past.start || past.end}
                  </span>
                ) : null}
                <span className="timeline__keys" ref={keysRef} onScroll={measurePast}>
                  {chips.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`timeline__key${c.isReg ? ' timeline__key--register' : ''}`}
                      dir="auto"
                      onClick={() => toggleTimelineSeries(c.id, drawnIds)}
                      // a chip reached by Tab is brought wholly into the strip
                      // (the browser's own focus scroll left one cut by the edge)
                      onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
                      title={t('timeline.legend.hide', { label: c.label })}
                    >
                      <SeriesMark color={c.color} dash={c.dash} />
                      {c.label} {chipText(c.id, c.isReg)}
                    </button>
                  ))}
                </span>
                {past.start || past.end ? (
                  <span className={`timeline__past timeline__past--end${past.end ? '' : ' is-empty'}`} dir="ltr" aria-hidden="true" {...pressToScroll(1)}>
                    +{past.end || past.start}
                  </span>
                ) : null}
              </span>

              {/* contract §6 — the trigger is ALWAYS present, at every width and
                  in every state; with zero eligible series it reads 0/0 and is
                  disabled (§6.2), because there is nothing to choose from */}
              <button
                ref={triggerRef}
                type="button"
                className="timeline__series"
                aria-haspopup="dialog"
                aria-expanded={selectorOpen}
                aria-controls={selectorOpen ? popoverId : undefined}
                aria-label={t('timeline.series.triggerName', { n: seriesShown, total: seriesTotal })}
                disabled={seriesTotal === 0}
                onClick={() => setSelectorOpen((v) => !v)}
              >
                {t('timeline.series.trigger', { n: seriesShown, total: seriesTotal })}
              </button>

              {anyViewOn ? (
                <TimelineCsvMenu disabled={!hasRun} onPlain={() => exportRunCsv(pools, series)} onShown={() => exportShownRunCsv(pools, series, views)} />
              ) : (
                <button
                  ref={csvRef}
                  type="button"
                  className="timeline__csv"
                  disabled={!hasRun}
                  onClick={() => exportRunCsv(pools, series)}
                  title={t('timeline.csvTitle')}
                >
                  {t('timeline.csv')}
                </button>
              )}
            </span>
          </div>

          {selectorOpen && seriesTotal > 0 ? (
            <TimelineSeriesPopover
              id={popoverId}
              anchorRef={triggerRef}
              items={selectorItems}
              drawnIds={drawnIds}
              onToggle={(id) => toggleTimelineSeries(id, drawnIds)}
              onShowAll={() => setTimelineSeries('all')}
              onResetAuto={() => setTimelineSeries(undefined)}
              onClose={closeSelector}
              unitChoices={unitChoices}
              onViewUnit={setViewUnit}
            />
          ) : null}

          {showDistribution ? <DistributionPanel /> : null}

          <TabPanelWrap on={tabbed} id={`${tabsId}-panel-stock`} labelledBy={`${tabsId}-tab-stock`} hidden={onStrips}>
          {/* #869 — a Pool too large to draw in its view unit is named, not drawn at the top */}
          {!showDistribution && view.overRange.length > 0 ? (
            <div className="timeline__over" role="note" data-testid="timeline-over-range">
              {view.overRange.map((p) => (
                <p key={p.id}>{t('timeline.outOfRange', { label: isolateAuto(p.label), unit: isolateAuto(views.get(p.id)?.unit ?? '') })}</p>
              ))}
            </div>
          ) : null}
          <div
            className="timeline__plot"
            ref={plotRef}
            hidden={showDistribution}
            // the reading's keyboard: focus the chart, then the arrow keys walk
            // the recorded steps; Escape closes the reading
            tabIndex={hasRun ? 0 : -1}
            role="group"
            aria-label={t('timeline.reading.label')}
            onKeyDown={onReadingKey}
          >
            <svg
              className="timeline__svg"
              viewBox={`0 0 ${w} ${h}`}
              width={w}
              height={h}
              onClick={(e) => {
                if (!hasRun) return
                const r = e.currentTarget.getBoundingClientRect()
                pinAt(nearestIdx(e.clientX - r.left))
              }}
              onPointerMove={(e) => {
                if (!hasRun || e.pointerType === 'touch') return
                const r = e.currentTarget.getBoundingClientRect()
                const pt = series[nearestIdx(e.clientX - r.left)]
                if (pt && pt !== peek) setPeek(pt)
              }}
              onPointerLeave={() => setPeek(null)}
            >
              <line
                className="timeline__axis"
                x1={view.padL}
                y1={h - PAD.b}
                x2={w - padR}
                y2={h - PAD.b}
              />
              <line className="timeline__axis" x1={view.padL} y1={PAD.t} x2={view.padL} y2={h - PAD.b} />

              {[0, view.top / 2, view.top].map((v) => (
                <g key={v}>
                  <line
                    className="timeline__grid"
                    x1={view.padL}
                    x2={w - padR}
                    y1={view.y(v)}
                    y2={view.y(v)}
                  />
                  <text
                    className="timeline__tick"
                    direction="ltr"
                    x={view.padL - 6}
                    y={view.y(v) + 3.5}
                    textAnchor="end"
                  >
                    {view.mark(v)}
                  </text>
                </g>
              ))}
              {/* §M4-8 — the axis says what its numbers are in, or that they are
                  in different units and are not one scale */}
              {view.axis.kind !== 'none' ? (
                <text className="timeline__tick timeline__tick--unit" direction="ltr" x={view.padL + 4} y={10} textAnchor="start">
                  {view.axis.kind === 'one' ? view.axis.unit : t('timeline.axis.mixedUnits')}
                </text>
              ) : null}
              {hasRun ? (
                <>
                  {view.minStep > 0 ? (
                    <text className="timeline__tick" x={view.padL} y={h - 6} textAnchor="start">
                      {t('timeline.axis.step', { n: view.minStep })}
                    </text>
                  ) : null}
                  <text className="timeline__tick" x={w - padR} y={h - 6} textAnchor="end">
                    {t('timeline.axis.step', { n: view.maxStep })}
                  </text>
                </>
              ) : null}

              {view.guideX != null ? (
                <line
                  className="timeline__guide"
                  x1={view.guideX}
                  y1={PAD.t}
                  x2={view.guideX}
                  y2={h - PAD.b}
                />
              ) : null}

              {/* the step reading's line, at the picked recorded step */}
              {pinX != null ? <line className="timeline__pin" x1={pinX} y1={PAD.t} x2={pinX} y2={h - PAD.b} /> : null}
              {/* #525 — the previewed step's line, dashed, so it is told from the pick by its pattern */}
              {peekX != null ? <line className="timeline__peek" x1={peekX} y1={PAD.t} x2={peekX} y2={h - PAD.b} /> : null}

              {hasRun
                ? view.lines.map((l) => (
                    <path
                      key={l.id}
                      className="timeline__line"
                      data-series={l.id}
                      d={l.d}
                      fill="none"
                      style={{ stroke: l.color, strokeDasharray: l.dash }}
                    />
                  ))
                : null}

              {/* loop-model/1 §M3.5 — Register series, dashed, with gaps where
                  R(t) is invalid (never bridged, §M6.2). */}
              {hasRun
                ? view.regLines.map((l) =>
                    l.d ? (
                      <path
                        key={`reg-${l.id}`}
                        className="timeline__line timeline__line--register"
                        data-series={l.id}
                        d={l.d}
                        fill="none"
                        style={{ stroke: l.color, strokeDasharray: '4 3', opacity: 0.85 }}
                      />
                    ) : null,
                  )
                : null}

              {hasRun && !rm
                ? view.lines.map((l) =>
                    l.seg ? (
                      <path
                        key={`${l.id}-${view.maxStep}`}
                        className="timeline__seg"
                        d={l.seg.d}
                        style={{
                          stroke: l.color,
                          strokeDasharray: l.seg.len,
                          strokeDashoffset: l.seg.len,
                        }}
                      />
                    ) : null,
                  )
                : null}

              {hasRun
                ? view.lines.map((l) => (
                    <g key={`b-${l.id}`}>
                      {arrivedPoolIds.includes(l.id) ? (
                        <circle
                          key={`ar-${stepIndex}`}
                          className="timeline__arrival"
                          cx={l.endX}
                          cy={l.endY}
                          r="7"
                        />
                      ) : null}
                      <circle
                        className="timeline__bead"
                        cx={l.endX}
                        cy={l.endY}
                        r="2.5"
                        style={{ fill: l.color }}
                      />
                    </g>
                  ))
                : null}

              {/* endpoint value labels — collision-avoided. Every label is
                  vertically centred on its own `labelY` (consistent box, so a
                  fixed LABEL_GAP guarantees no overlap); a displaced one gets a
                  leader back to its real dot and shifts left to clear it. */}
              {hasRun
                ? view.endLabels.map((e) => (
                    <g key={`el-${e.id}`}>
                      {e.leader ? (
                        <polyline
                          className="timeline__lead"
                          points={`${e.x},${e.dotY} ${e.x - 4},${e.dotY} ${e.x - 8},${e.labelY} ${e.x - 12},${e.labelY}`}
                          style={{ stroke: e.color, strokeDasharray: e.dash }}
                        />
                      ) : null}
                      <text
                        className="timeline__endlabel"
                        direction="ltr"
                        data-series={e.id}
                        x={e.x - (e.leader ? 14 : 6)}
                        y={e.labelY}
                        dy="0.32em"
                        textAnchor="end"
                      >
                        {e.text}
                      </text>
                    </g>
                  ))
                : null}
              {hasRun && view.endMore ? (
                <text
                  className="timeline__endlabel timeline__endlabel--more"
                  direction="ltr"
                  data-series="__more__"
                  x={view.endMore.x - 6}
                  y={view.endMore.y}
                  dy="0.32em"
                  textAnchor="end"
                >
                  +{view.endMore.count}
                </text>
              ) : null}
            </svg>
          </div>
          </TabPanelWrap>
          {/* #538 — with tabs both panels stay in the document, the one not chosen hidden
              (no height, out of the Tab order and the accessibility tree), so each tab's
              aria-controls always names an element */}
          {!showDistribution && stripCount > 0 ? (
            <div
              className={`timeline__rates${tabbed ? ' timeline__rates--tab' : ''}`}
              ref={ratesRef}
              hidden={tabbed && !onStrips}
              {...(tabbed ? { id: `${tabsId}-panel-strips`, role: 'tabpanel', 'aria-labelledby': `${tabsId}-tab-strips` } : {})}
            >
              {tabbed && picked ? (
                <label className="timeline__strip-pick">
                  <span>{t('timeline.tab.pick')}</span>
                  <select value={picked.key} onChange={(e) => setPickedKey(e.target.value)}>
                    {stripChoices.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {tabbed ? (
                // #538 — the picked strip reads the pinned step (its guide, its values and a
                // status line) and takes the chart's step keys, so the strips tab can read
                // and move the step the Pools tab pinned
                <div className="timeline__strip-read" tabIndex={hasRun ? 0 : -1} role="group" aria-label={t('timeline.reading.label')} onKeyDown={onReadingKey}>
                  {/* #625 item 5 — the strips area's one status line, in the page with the area and empty */}
                  {/* until a step is pinned; the shown strip writes its pinned reading into it */}
                  {/* (./stripStatusStore), so a pin, a strip switch or a new language changes its words only */}
                  <span className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-strip-reading={picked ? picked.key.slice(picked.key.indexOf(':') + 1) : undefined} ref={stripStatusRef} />
                  <TimetableRateChart tables={readTables.filter((tb) => `table:${tb.id}` === picked?.key)} series={series} width={w} padL={view.padL} padR={padR} minStep={view.minStep} maxStep={view.maxStep} pinStep={pinStep} />
                  <RunStrips groups={runStrips.filter((g) => `run:${g.id}` === picked?.key)} series={series} width={w} padL={view.padL} padR={padR} minStep={view.minStep} maxStep={view.maxStep} pinStep={pinStep} />
                </div>
              ) : (
                <>
                  <TimetableRateChart tables={readTables} series={series} width={w} padL={view.padL} padR={padR} minStep={view.minStep} maxStep={view.maxStep} />
                  <RunStrips groups={runStrips} series={series} width={w} padL={view.padL} padR={padR} minStep={view.minStep} maxStep={view.maxStep} />
                </>
              )}
            </div>
          ) : null}
          {/* outside the plot, which clips: the reading stands on the plot's
              bottom beside its line and opens UPWARD over the canvas as far
              as it needs (./TimelineStepReading) */}
          {/* #525 — with a step picked the box stays beside its line and only its values
              follow a preview; a box that followed the pointer would run from it on the way
              to its close button */}
          {readIdx >= 0 && !showDistribution && !onStrips ? (
            <TimelineStepReading
              step={series[readIdx].step}
              rows={readingRows(readIdx)}
              lineX={pinX ?? peekX ?? 0}
              plotRef={plotRef}
              preview={previewing}
              closable={pinX != null}
              onClose={() => {
                setPinned(null)
                plotRef.current?.focus()
              }}
            />
          ) : null}
        </div>
  )

  // docs/mobile.md §MV5 / §MV-D8 — on mobile the Timeline is a collapsible
  // bottom sheet, above the fixed run bar, shown only while it is the open
  // overlay. The run controls live in <MobileRunBar>, not here.
  if (isMobile) {
    if (overlay !== 'timeline') return null
    return (
      <div className="timeline timeline--sheet" role="dialog" aria-label={t('timeline.sheetTitle')}>
        <div className="sheet__head">
          <span className="sheet__title">{t('timeline.sheetTitle')}</span>
          <button
            type="button"
            className="sheet__x"
            aria-label={t('dialog.close')}
            onClick={() => closeOverlay('timeline')}
          >
            <Icon name="close" />
          </button>
        </div>
        {panel}
      </div>
    )
  }

  return (
    <div
      ref={areaRef}
      className={`timeline wb-analysis${collapsed ? ' is-collapsed' : ''}${showDistribution ? ' is-distribution' : ''}`}
      data-tour="timeline"
      style={
        collapsed
          ? undefined
          : ({
              height,
              '--plot-min': `${PLOT_MIN}px`,
              '--strip-min': `${RATE_STRIP_H}px`,
              ...(measured ? { '--panel-min': `${measured.panel}px` } : {}),
              ...(measured?.notice ? { '--notice-min': `${measured.notice}px` } : {}),
            } as React.CSSProperties)
      }
    >
      {!collapsed ? <AnalysisSplitter height={height} min={areaMin} max={maxHeight} onHeight={setHeight} label={t('workbench.analysis.resize')} /> : null}
      <RunRow collapsed={collapsed} onToggleCollapse={() => setCollapsed((c) => !c)} />
      {!collapsed ? panel : null}
    </div>
  )
}

/** #898 step 2 — the run row (PlayBar) in a boundary of its own, so an error in it leaves the chart, and an error in
 *  the chart (`AnalysisStopped`) leaves the run row */
function RunRow({ collapsed, onToggleCollapse }: { collapsed: boolean; onToggleCollapse: () => void }) {
  return (
    <PanelBoundary place="playbar">
      <PlayBar collapsed={collapsed} onToggleCollapse={onToggleCollapse} />
      {import.meta.env.DEV ? <CrashProbe at="playbar" /> : null}
    </PanelBoundary>
  )
}

/** #898 step 2 — the analysis area while its chart is stopped on an error (`PanelBoundary` around `TimelineChart`):
 *  the run row stays, and the error's line takes the chart's place. Folding it to the run row still works; its
 *  height is the line's (the chart's height and splitter went with the chart). */
export function AnalysisStopped({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    <div className={`timeline wb-analysis${collapsed ? ' is-collapsed' : ''}`} data-tour="timeline" data-analysis-stopped="">
      <RunRow collapsed={collapsed} onToggleCollapse={() => setCollapsed((c) => !c)} />
      {!collapsed ? children : null}
    </div>
  )
}

/** #538 — with tabs, the pools' chart sits in its tab's panel (`role="tabpanel"`, named by its
 *  tab); without tabs it stands alone, as before */
function TabPanelWrap({ on, id, labelledBy, hidden, children }: { on: boolean; id: string; labelledBy: string; hidden: boolean; children: React.ReactNode }) {
  if (!on) return <>{children}</>
  return (
    <div className="timeline__tabpanel" role="tabpanel" id={id} aria-labelledby={labelledBy} hidden={hidden}>
      {children}
    </div>
  )
}

/** the analysis area's starting height (the workbench mock-up's 152 px), raised
 *  at once to its least height (#534), and the base of the comfortable height
 *  with strips; its range: at least the run row and a short chart; at most
 *  what leaves the canvas `ANALYSIS_CANVAS_MIN` px */
export const ANALYSIS_DEFAULT = 152
/** a document with strips is read for how its lines change, and the chart above them
 *  must still show that: what the area adds for the plot on top of the strips' own room */
const STRIP_PLOT_EXTRA = 72
const ANALYSIS_MIN = 96
const ANALYSIS_CANVAS_MIN = 160
/** #534 — the chart's own floor: its three axis labels stay 39 px apart and its end labels
 *  have room (measured 2026-11-08 at 140, 120 and 100 px; Lumi chose 140) */
export const PLOT_MIN = 140
/** #534 — one run notice in view: the list's border and top padding, its title and one
 *  line, when the line cannot be measured (the CSS fallback is the same) */
const NOTICE_ROW_MIN = 37
/** the parts the floor is measured from (the first notice's lines set the notice row) */
const FLOOR_PARTS = '.wb-splitter, .pstrip, .pstrip-guide, .pstrip-diag, .pstrip-diag li:first-child, .timeline__head'
/** the panel's top border */
const PANEL_BORDER = 1

/** #534 — the run notices' least height: from the list's top edge to the end of the first
 *  notice's first line, so at the floor the list ends where that line ends and shows no
 *  part of the next line (a wrapped notice's second line included; Lumi, 2026-11-08). The
 *  list has no bottom padding there (workbench.css); measured, because a fallback font
 *  for Korean or another script can make a line taller than the line-height */
function noticeRowEnd(diag: HTMLElement): number {
  const li = diag.querySelector('li')
  if (!li) return NOTICE_ROW_MIN
  const range = document.createRange()
  range.selectNodeContents(li)
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
  if (rects.length === 0) return NOTICE_ROW_MIN
  const top = Math.min(...rects.map((r) => r.top))
  const firstLineBottom = Math.max(...rects.filter((r) => r.top < top + 1).map((r) => r.bottom))
  const later = rects.filter((r) => r.top >= firstLineBottom - 1)
  const origin = diag.getBoundingClientRect().top - diag.scrollTop
  // one line: the notice's whole line box; wrapped: up to where its second line's text
  // begins, so none of that line shows
  return later.length === 0
    ? Math.ceil(li.getBoundingClientRect().bottom - origin)
    : Math.floor(Math.min(...later.map((r) => r.top)) - origin)
}
const ANALYSIS_STEP = 16
/** the least the area is while the Distribution view shows: its band chart
 *  and controls on screen (measured 2026-10-20 at 1280 × 800: 280 px gives the
 *  chart 98 px) */
export const DISTRIBUTION_MIN = 280

/** the splitter above the analysis area: drag it, or focus it and press ↑ / ↓
 *  (one grid step), Home / End (the least / the most) — a window splitter
 *  (`role="separator"`, focusable, with its value). `min` is the view's own
 *  least height (the Distribution view's is higher); `max` its most, from the canvas
 *  column's height as last observed. */
function AnalysisSplitter({ height, min, max, onHeight, label }: { height: number; min: number; max: number; onHeight: (h: number) => void; label: string }) {
  const clamp = (h: number) => Math.round(Math.min(max, Math.max(min, h)))
  return (
    <div
      className="wb-splitter"
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={height}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        const y0 = e.clientY
        const h0 = height
        const move = (ev: PointerEvent) => onHeight(clamp(h0 + (y0 - ev.clientY)))
        const up = () => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          el.removeEventListener('pointercancel', up)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
        el.addEventListener('pointercancel', up)
      }}
      onKeyDown={(e) => {
        const next =
          e.key === 'ArrowUp' ? height + ANALYSIS_STEP : e.key === 'ArrowDown' ? height - ANALYSIS_STEP : e.key === 'Home' ? min : e.key === 'End' ? max : null
        if (next == null) return
        e.preventDefault()
        onHeight(clamp(next))
      }}
    >
      <i aria-hidden="true" />
    </div>
  )
}
