import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { NodeData, NodeKind } from '../../model/types'
import { useReactFlow, useStore } from '@xyflow/react'
import { useFrameStore, type Frame } from '../../store/frameStore'
import { useGraphStore } from '../../store/graphStore'
import { useSimStore } from '../../store/simStore'
import { viewportForFrame } from '../canvasFit'
import { useT, type MessageKey } from '../../i18n'
import { useIsMobile } from '../../ui/media'
import { Icon } from '../../ui/icons'
import { ModelPanels } from '../ModelPanels'
import { hasModelPanels, useReveal } from '../modelPanelHelpers'
import { KindIcon } from '../nodes/KindIcon'
import { NodeIcon } from '../nodes/NodeIcon'
import { readIcon, type NodeIconId } from '../../model/model'
import { onOverlayKey, PANEL_ID, useWorkbenchPanels } from './panelLayout'
import { PanelFoldButton } from './PanelFoldButton'
import './workbench.css'

// The workbench redesign (2026-10), step 5 — the LEFT panel: what the model
// holds and where (share notes 75 / 94, `workbench-free3`). Two tabs:
//   • Model  — every node, grouped by kind with a count, found by name; a row
//              selects its node and, only if it is not in view, brings it in
//              by the least move at the current zoom (`useReveal` minimal),
//              and follows the canvas selection.
//   • Inputs — the Inputs and Summary panels (ModelPanels), moved here from
//              the right column, so the right panel is the selection's alone.
// Desktop only; the phone keeps its own layout.

/** the list's kind order (the mock-up's, with Drain, which it omitted) */
const KIND_ORDER: readonly NodeKind[] = ['parameter', 'source', 'pool', 'gate', 'converter', 'drain', 'end', 'register']

const labelOf = (n: { id: string; data?: unknown }): string =>
  ((n.data as { label?: unknown } | undefined)?.label as string | undefined) || n.id

/** the search's comparison: case and runs of white space ignored */
const norm = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim()

/** a node kind's symbol, small: the same mark as the tool row's Add button */
function KindMark({ kind, icon }: { kind: NodeKind; icon?: NodeIconId }) {
  // SEMANTICS-R12.md — a node with an icon shows it here, at 16 px, in the kind
  // mark's place (the list is not on the canvas, so no zoom hides it); the kind
  // stays in the row's group heading
  if (icon) return <NodeIcon id={icon} big={false} className="wb-kindmark" />
  return <KindIcon kind={kind} className="wb-kindmark" />
}

/** the row's value, Parameters and Pools only (2026-10-25, Lumi's v6 study):
 *  the Parameter's value, the Pool's run value or its start — the number its
 *  node shows, in the node's format. One subscription per row, so a run step
 *  re-renders the values, not the list. */
const fmtValue = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))
function RowValue({ id, data }: { id: string; data: NodeData }) {
  const live = useSimStore((s) => (data.kind === 'pool' && s.values ? s.values[id] : undefined))
  const v = data.kind === 'parameter' ? data.value : data.kind === 'pool' ? (live ?? data.initial) : undefined
  if (v === undefined || !Number.isFinite(v)) return null
  const text = fmtValue(v)
  // the comma is heard, not seen: the row's name reads "name, value", the
  // whole value even where the row shows it cut short
  return (
    <>
      <span className="sr-only">, </span>
      <span className="wb-row__val" dir="ltr" title={text}>
        {text}
      </span>
    </>
  )
}

/** #898 step 2 — the left panel's place while it is stopped on an error (`PanelBoundary`): the same column, open or
 *  folded as the panel was, with the error's line in it */
export function LeftPanelStopped({ children }: { children: ReactNode }) {
  const t = useT()
  const isMobile = useIsMobile()
  const { leftOpen, overlay, close } = useWorkbenchPanels()
  if (isMobile) return null
  return (
    <aside
      id={PANEL_ID.left}
      className={`wb-left${overlay ? ' is-overlay' : ''}`}
      aria-label={t('workbench.left.label')}
      hidden={!leftOpen}
      onKeyDown={overlay ? (e) => onOverlayKey(e, 'left', close) : undefined}
    >
      {children}
    </aside>
  )
}

export function LeftPanel() {
  const t = useT()
  const isMobile = useIsMobile()
  const nodes = useGraphStore((s) => s.nodes)
  // loop-model/3 and /4 — a graph with kinds shows the Kinds panel on Inputs
  const edges = useGraphStore((s) => s.edges)
  const kinds = useGraphStore((s) => s.kinds)
  // #880 — a step length or a timetable gives the Inputs tab its panels too
  const time = useGraphStore((s) => s.time)
  const timetables = useGraphStore((s) => s.timetables)
  const selectedId = useGraphStore((s) => s.selectedNodeId)
  // a row brings its node into view only if it is not there already, by the
  // least move at the current zoom (Lumi, 2026-10-19)
  const reveal = useReveal()
  const [tab, setTab] = useState<'model' | 'inputs'>('model')
  const [query, setQuery] = useState('')
  const ids = useId()
  // folded, it stays mounted (its search and tab are kept) and hidden
  // (./panelLayout: the width band's default, or the user's choice)
  const { leftOpen, overlay, close } = useWorkbenchPanels()

  // the list follows a SINGLE node chosen elsewhere (the canvas): its row,
  // when out of the list's view, is brought in by the least scroll, the list
  // alone moving (2026-10-27, Lumi: before, the row stayed out of sight). Not
  // for a row picked here (it is in view), nor a multiple selection (no one
  // row to follow); a row the search hides is left alone.
  // every selected node, as one string so the list re-renders only when the
  // selection changes: a multiple selection marks every row it holds (the
  // selection's tint), the representative — the node the right panel shows,
  // `selectedNodeId` — keeping its bar (2026-10-27, Lumi; before, only the
  // representative was marked)
  const selectedKey = useGraphStore((s) => s.nodes.filter((n) => n.selected).map((n) => n.id).join('\n'))
  const selectedSet = useMemo(() => new Set(selectedKey ? selectedKey.split('\n') : []), [selectedKey])
  const single = selectedSet.size === 1
  const listRef = useRef<HTMLDivElement>(null)
  const pickedHere = useRef<string | null>(null)
  useLayoutEffect(() => {
    const picked = pickedHere.current
    pickedHere.current = null
    const list = listRef.current
    if (!list || !leftOpen || tab !== 'model' || selectedId == null || !single || picked === selectedId) return
    const row = list.querySelector<HTMLElement>(`.wb-row[data-node="${CSS.escape(selectedId)}"]`)
    if (!row) return
    const l = list.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    // the top's inset is the stuck kind heading's (the list's
    // scroll-padding-top, workbench.css): a row under it is out of view too
    const top = l.top + (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0)
    if (r.top < top) list.scrollTop -= top - r.top
    else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom
  }, [selectedId, single, leftOpen, tab])

  const groups = useMemo(() => {
    const q = norm(query)
    const shown = nodes.filter((n) => !q || norm(labelOf(n)).includes(q))
    return {
      shown: shown.length,
      byKind: KIND_ORDER.map((k) => ({ kind: k, rows: shown.filter((n) => n.type === k) })).filter((g) => g.rows.length > 0),
    }
  }, [nodes, query])

  // §WB5 — a frame's row goes to the frame: it moves the view and nothing else,
  // so it selects nothing and works under the edit lock. In stored order, which is
  // the order the author made them, and never a sort of their titles.
  const frames = useFrameStore((s) => s.frames)
  const frameName = (f: Frame) => f.label || t('canvas.frame.defaultName', { n: f.n })
  const frameRows = frames.filter((f) => !query || norm(frameName(f)).includes(norm(query)))
  const { setViewport } = useReactFlow()
  const zoomFloor = useStore((s) => s.minZoom)
  const goToFrame = (f: Frame) => {
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect()
    const v = pane ? viewportForFrame(f.rect, { width: pane.width, height: pane.height }, zoomFloor) : null
    // a plain `setViewport`: see `useReveal`
    if (v) void setViewport(v)
  }

  if (isMobile) return null
  const tabId = (k: 'model' | 'inputs') => `${ids}-tab-${k}`
  const panelId = (k: 'model' | 'inputs') => `${ids}-panel-${k}`
  return (
    <aside
      id={PANEL_ID.left}
      className={`wb-left${overlay ? ' is-overlay' : ''}`}
      aria-label={t('workbench.left.label')}
      data-tour="model-list"
      hidden={!leftOpen}
      onKeyDown={overlay ? (e) => onOverlayKey(e, 'left', close) : undefined}
    >
      {/* the tab row and, at its end, the panel's own fold (PanelFoldButton): beside the
          tablist, never in it, since a tablist holds only tabs */}
      <div className="wb-left__head">
        <div className="wb-tabs" role="tablist" aria-label={t('workbench.left.label')}>
          {(['model', 'inputs'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={tabId(k)}
              aria-selected={tab === k}
              aria-controls={panelId(k)}
              tabIndex={tab === k ? 0 : -1}
              className={`wb-tab${tab === k ? ' is-on' : ''}`}
              onClick={() => setTab(k)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                const next = k === 'model' ? 'inputs' : 'model'
                setTab(next)
                document.getElementById(tabId(next))?.focus()
              }}
            >
              {t(k === 'model' ? 'workbench.tab.model' : 'workbench.tab.inputs')}
            </button>
          ))}
        </div>
        <PanelFoldButton side="left" />
      </div>
      {tab === 'model' ? (
        <div className="wb-left__body" role="tabpanel" id={panelId('model')} aria-labelledby={tabId('model')}>
          <label className="wb-search">
            <Icon name="search" />
            <input
              type="search"
              // a node's name in whatever script it is written
              dir="auto"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('workbench.find.placeholder')}
              aria-label={t('workbench.find.label')}
              autoComplete="off"
            />
          </label>
          <div className="wb-list" ref={listRef}>
            <span id={`${ids}-shown`} hidden>
              {t('workbench.list.shownInProps')}
            </span>
            <div className="wb-list__head">
              <span>{t('workbench.tab.model')}</span>
              <span className="wb-list__count" dir="ltr">
                {query ? `${groups.shown} / ${nodes.length}` : nodes.length}
              </span>
            </div>
            {frameRows.length > 0 && (
              <div className="wb-list__group" role="group" aria-label={t('review.hunk.framesTitle')}>
                <div className="wb-list__sub" aria-hidden="true">
                  {t('review.hunk.framesTitle')}{' '}
                  <span className="wb-list__subcount" dir="ltr">
                    {frameRows.length}
                  </span>
                </div>
                {frameRows.map((f) => (
                  <button key={f.id} type="button" className="wb-row" data-frame={f.id} title={frameName(f)} onClick={() => goToFrame(f)}>
                    <Icon name="frame" className="wb-kindmark" />
                    <span className="wb-row__name" dir="auto">
                      {frameName(f)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {groups.byKind.length === 0 && frameRows.length > 0 ? null : groups.byKind.length === 0 ? (
              <p className="wb-list__none">{nodes.length === 0 ? t('workbench.list.empty') : t('workbench.find.none')}</p>
            ) : (
              groups.byKind.map((g) => (
                <div key={g.kind} className="wb-list__group" role="group" aria-label={t(`canvas.nodeKind.${g.kind}` as MessageKey)}>
                  <div className="wb-list__sub" aria-hidden="true">
                    {t(`canvas.nodeKind.${g.kind}` as MessageKey)}{' '}
                    <span className="wb-list__subcount" dir="ltr">
                      {g.rows.length}
                    </span>
                  </div>
                  {g.rows.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      className={`wb-row${n.id === selectedId ? ' is-sel' : selectedSet.has(n.id) ? ' is-in-sel' : ''}`}
                      data-node={n.id}
                      // heard as seen (2026-10-27): every selected row is
                      // pressed; in a multiple selection the representative
                      // is described as shown in Properties, its name kept
                      aria-pressed={selectedSet.has(n.id)}
                      aria-describedby={!single && n.id === selectedId ? `${ids}-shown` : undefined}
                      title={labelOf(n)}
                      onClick={() => {
                        pickedHere.current = n.id
                        reveal(n.id, null)
                      }}
                    >
                      <KindMark kind={n.type as NodeKind} icon={readIcon((n.data as { icon?: unknown } | undefined)?.icon)} />
                      <span className="wb-row__name" dir="auto">
                        {labelOf(n)}
                      </span>
                      <RowValue id={n.id} data={n.data as NodeData} />
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="wb-left__body wb-left__body--inputs" role="tabpanel" id={panelId('inputs')} aria-labelledby={tabId('inputs')}>
          {hasModelPanels(nodes, edges, { kinds, time, timetables }) ? (
            <ModelPanels />
          ) : (
            <p className="wb-list__none">{t('panels.empty.inputs')}</p>
          )}
        </div>
      )}
    </aside>
  )
}
