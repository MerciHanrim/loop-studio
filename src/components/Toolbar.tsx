import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useReactFlow } from '@xyflow/react'
import { useGraphStore } from '../store/graphStore'
import { useUiStore } from '../store/uiStore'
import type { NodeKind } from '../model/types'
import { useProjectStore } from '../store/projectStore'
import { useReviewStore } from '../store/reviewStore'
import { routeImport } from '../store/revisionIO'
import { useIsMobile } from '../ui/media'
import { useI18n } from '../i18n/store'
import { useT, type MessageKey } from '../i18n'
import { importErrorMessage } from '../ui/importError'
import { ConfirmDialog } from './ConfirmDialog'
import { HelpMenu } from './HelpMenu'
import { Logo } from './Logo'
import { DataImportMenu } from './dataImport/DataImportMenu'
import { MobileTopBar } from './mobile/MobileTopBar'
import { RevisionChip } from './RevisionChip'
import { SessionChip } from './SessionChip'
import { ShareButton } from './ShareButton'
import { TemplateMenuItems } from './Templates'
import { loadTemplate } from './templateActions'
import { TEMPLATE_KEY } from './templateKeys'
import { ViewMenu } from './workbench/ViewMenu'
import { EditMenu, InsertMenu, RunMenu } from './workbench/WorkbenchMenus'
import { activeTool, chooseTool, type CanvasTool } from './workbench/canvasTools'
import { useToolRowFit } from './workbench/toolRowFit'
import { useObserve } from './workbench/panelLayout'
import { CONNECT_KINDS, type ConnectKind } from '../model/connectKind'
import { CONNECT_HINT, CONNECT_LABEL } from './connectKindWords'
import { useFrameStore } from '../store/frameStore'
import { DialogHost } from './toolbar/DialogHost'
import type { ToolbarDialog } from './toolbar/dialogTypes'
import { FileMenu, type FileMenuHandle } from './toolbar/FileMenu'
import { anyMenuOpenSelector, useMenuOpenStore } from './toolbar/menuOpenStore'
import { OverflowMenu, type OverflowMenuHandle } from './toolbar/OverflowMenu'
import { ShareSurface } from './toolbar/ShareSurface'
import { isInline, type OverflowItem } from './toolbar/toolbarOverflow'
import { usePaletteTipPosition } from './toolbar/useAnchoredPosition'
import { useShareSurface } from './toolbar/useShareSurface'
import { useToolbarOverflow } from './toolbar/useToolbarOverflow'
import { ArrowIcon, Icon } from '../ui/icons'
import { KindIcon } from './nodes/KindIcon'

const DND_TYPE = 'application/loop-node'

// The palette BUTTON label is chrome (keyed); a click still creates a node with
// the locale-independent `defaultData()` label (docs/localization.md §L3.4). The
// tip has three keyed layers — `.name` (also the button's accessible name),
// `.description` (semantic, matched to SEMANTICS-*), `palette.addAction` — each
// on its OWN DOM line, never concatenated (§L13 / Slice 2a). Grouped into three
// bands for Tier 2 (docs/toolbar-responsive.md): 0-2 / 3-5 / 6-7.
// Crossing the 6px gap between a chip and its tooltip takes a frame or two of
// pointer movement, and the chip's `mouseleave` fires the moment the pointer
// enters that gap. This is the grace the pointer gets to arrive on the tooltip
// before it closes -- the smallest span that survives a real pointer move, not
// a dwell timer. There is no OPEN delay (D1): the tooltip still appears at once.
const TIP_CLOSE_GRACE_MS = 120

// a node kind's MARK is its canvas symbol, small (nodes/KindIcon.tsx, the same
// mark as the left list's; 2026-10-21 — it was `＋ － ＝` text for Source,
// Drain and Register and icons of their own for the rest)
const PALETTE: { kind: NodeKind; nameKey: MessageKey; descKey: MessageKey }[] = [
  { kind: 'pool', nameKey: 'palette.pool.name', descKey: 'palette.pool.description' },
  { kind: 'source', nameKey: 'palette.source.name', descKey: 'palette.source.description' },
  { kind: 'drain', nameKey: 'palette.drain.name', descKey: 'palette.drain.description' },
  { kind: 'gate', nameKey: 'palette.gate.name', descKey: 'palette.gate.description' },
  { kind: 'converter', nameKey: 'palette.converter.name', descKey: 'palette.converter.description' },
  { kind: 'end', nameKey: 'palette.end.name', descKey: 'palette.end.description' },
  { kind: 'parameter', nameKey: 'palette.parameter.name', descKey: 'palette.parameter.description' },
  { kind: 'register', nameKey: 'palette.register.name', descKey: 'palette.register.description' },
]
const PALETTE_GROUPS = [PALETTE.slice(0, 3), PALETTE.slice(3, 6), PALETTE.slice(6, 8)]

// docs/toolbar-responsive.md — the canonical Tier-1 render order, ALWAYS this
// sequence whether inline or inside the ⋯ menu (review condition 2). Which
// subset has collapsed is a separate, narrower question decided by
// `OVERFLOW_ORDER`/`isInline` in `toolbarOverflow.ts` — never this array.
// (2026-10: the "Insert module ▾" group is gone; its two kept actions are in File)
// The workbench (2026-10, step 5): Tier 1 is the menu bar, in the mock-up's
// order, Share at its end.
const GROUP_ORDER: OverflowItem[] = ['file', 'edit', 'view', 'insert', 'data', 'run', 'help', 'share']

/** the connection kinds of the tool row's Connect choice, each with the line
 *  sample of its meaning (the workbench's flow / condition / change marks) */
const TOOL_KEY: Record<CanvasTool, MessageKey> = {
  select: 'workbench.tool.select',
  pan: 'workbench.tool.pan',
  region: 'workbench.tool.region',
  frame: 'workbench.tool.frame',
}
const CONNECT_SAMPLE: Record<ConnectKind, { dash?: string; width: number }> = {
  flow: { width: 1.6 },
  condition: { dash: '5 2.5', width: 1.6 },
  change: { dash: '0.1 3.5', width: 2 },
  trigger: { dash: '1.5 2.5', width: 1.6 },
}

export function Toolbar() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [confirmNew, setConfirmNew] = useState(false)
  // the workbench: File's Templates section confirms a replacement here, so
  // the dialog outlives the menu (Templates.tsx `loadTemplate`)
  const [pendingTemplate, setPendingTemplate] = useState<string | null>(null)
  const hasContent = useGraphStore((s) => s.nodes.length > 0 || s.edges.length > 0)
  // the tool row: the canvas tool set, the connection kind, the edit lock
  const panMode = useUiStore((s) => s.panMode)
  const regionSelectArmed = useUiStore((s) => s.regionSelectArmed)
  const frameToolArmed = useFrameStore((s) => s.toolArmed)
  const tool = activeTool({ panMode, regionSelectArmed }, frameToolArmed)
  const connectKind = useUiStore((s) => s.connectKind)
  const setConnectKind = useUiStore((s) => s.setConnectKind)
  const toggleCanvasLocked = useUiStore((s) => s.toggleCanvasLocked)
  const [draggingKind, setDraggingKind] = useState<NodeKind | null>(null)
  // Hanrim's UX report (2026-09-15): clicking a palette chip to create a node
  // left its hover tooltip stuck open (DOM focus remains on the button after
  // a mouse click, and the old CSS keyed the tooltip off `:focus-within`,
  // which does not distinguish mouse-click focus from keyboard focus). A
  // click or a drag-start suppresses that ONE chip's tooltip immediately,
  // even if the pointer never left it; only leaving and re-entering the same
  // chip (or a fresh drag) clears the suppression. Keyboard Tab access is
  // handled separately, by CSS `:focus-visible` (below) — browsers do not
  // treat a mouse-activated button click as `:focus-visible`.
  const [suppressedTip, setSuppressedTip] = useState<NodeKind | null>(null)
  // Hanrim's UX report (2026-09-15): a palette hover tooltip could show at
  // the same time as an open Tier-1 menu (Templates/File/Data/
  // Settings/Help/⋯) or Share's result panel — two competing overlay
  // layers. `anyMenuOpen` suppresses ALL palette tooltips (hover AND
  // keyboard `:focus-visible`, via CSS `!important`) for as long as
  // anything is open; `hoveredKind` tracks which chip (if any) the pointer
  // is currently over, so that when a menu closes, that ONE chip's tooltip
  // can be kept suppressed (not immediately popping back just because the
  // pointer never left it) until the pointer actually leaves and re-enters.
  const [hoveredKind, setHoveredKind] = useState<NodeKind | null>(null)
  // Keyboard counterpart to `hoveredKind` — set only for a genuine
  // `:focus-visible` focus (Tab), never a mouse-click focus, matching the
  // CSS distinction the old implementation relied on (`.matches(':focus-
  // visible')` is queryable in JS, so this replicates that heuristic exactly
  // rather than reinventing it). Needed now that the tip is portaled and its
  // visibility is driven by render logic instead of a CSS sibling selector.
  const [focusedKind, setFocusedKind] = useState<NodeKind | null>(null)
  const chipRefs = useRef<Partial<Record<NodeKind, HTMLButtonElement>>>({})
  const paletteTipRef = useRef<HTMLDivElement>(null)
  const menuOpenFromStore = useMenuOpenStore(anyMenuOpenSelector)
  const addNodeAt = useGraphStore((s) => s.addNodeAt)
  const newGraph = useGraphStore((s) => s.newGraph)
  const undo = useGraphStore((s) => s.undo)
  const redo = useGraphStore((s) => s.redo)
  const canUndo = useGraphStore((s) => s.canUndo)
  const canRedo = useGraphStore((s) => s.canRedo)
  // #334 — the edit lock: the palette and Undo / Redo change the document
  const editLocked = useUiStore((s) => s.canvasLocked)
  const { screenToFlowPosition, getViewport, setViewport } = useReactFlow()
  const isMobile = useIsMobile()
  const t = useT()
  // #538 — the observation view hides the tool row (desktop only; the phone has none)
  const observing = useObserve((s) => s.on) && !isMobile
  // §L9.3 — a direction-aware CHARACTER from the shared table, never a transform
  // undo and redo come out of ONE table, so they swap into each other rather than
  // being two literals that have to stay opposite by hand
  const activeLocale = useI18n((s) => s.activeLocale)
  const projectChip = useProjectStore((s) =>
    s.open ? `${s.open.role}:${s.open.revisionId}:${s.dirty ? 1 : 0}` : '',
  )
  const { layout, measuring, setToolbar, setBrand, setCore, setMore, setItem } = useToolbarOverflow(
    activeLocale,
    projectChip,
  )
  // the tool row gives up its words, not its buttons, when it runs out of
  // width (./workbench/toolRowFit)
  const toolRowRef = useRef<HTMLDivElement>(null)
  useToolRowFit(toolRowRef, `${activeLocale}:${isMobile ? 'm' : 'd'}`)
  const share = useShareSurface()
  const anyMenuOpen = menuOpenFromStore || share.surface?.phase === 'panel'

  // the moment a menu/panel closes, keep whatever chip is still under the
  // pointer suppressed — otherwise its tooltip would pop back immediately
  // just because the pointer never left it (Hanrim's UX report, 2026-09-15)
  // `useLayoutEffect`, not `useEffect` — `activeTipKind` below (which decides
  // what's actually rendered) is derived from `anyMenuOpen` fresh on every
  // render, so as soon as a menu closes the very next render would show a
  // still-hovered chip's tip unless `suppressedTip` is already set by then; a
  // plain `useEffect` (which fires AFTER paint) sets it too late, leaving a
  // real one-frame window where the tip flashes visible before this catches
  // up. Caught by e2e under load (palette-tooltip-menu-suppression.spec.ts),
  // not just in theory.
  const wasMenuOpenRef = useRef(false)
  useLayoutEffect(() => {
    if (wasMenuOpenRef.current && !anyMenuOpen) setSuppressedTip(hoveredKind)
    wasMenuOpenRef.current = anyMenuOpen
  }, [anyMenuOpen, hoveredKind])

  // Single source of truth for which chip's tooltip (if any) is showing —
  // hover wins over keyboard focus (the common case: a user rarely hovers
  // one chip while Tab-focus sits on another), suppressed while a menu/panel
  // is open or via the click/drag suppression above. Portaled to
  // `document.body` (render below) rather than left as a CSS-hover-toggled
  // descendant of `.toolbar__palette`, because that container's own
  // `overflow-x: auto` (its 721-819px horizontal-scroll contract) computes
  // `overflow-y` to `auto` too (CSS spec: an axis left as `visible` computes
  // to `auto` once the other axis isn't), silently clipping the tip's
  // below-the-chip popout — confirmed via bounding-rect comparison (the tip's
  // own `display:flex`/`opacity:1`/`visibility:visible` all held; it was
  // still invisible on screen) and reproduced back to PR #207's two-tier
  // toolbar redesign, which introduced the unconditional `overflow-x`.
  const candidateTipKind = hoveredKind ?? focusedKind
  const activeTipKind =
    !anyMenuOpen && candidateTipKind && candidateTipKind !== suppressedTip ? candidateTipKind : null
  const tipPos = usePaletteTipPosition(activeTipKind, chipRefs, paletteTipRef)

  // D9 -- moving the pointer from the chip ONTO the tooltip must not dismiss
  // it, and leaving both must. The chip's `mouseleave` schedules the close;
  // arriving on the tooltip cancels it; leaving the tooltip schedules it
  // again. The tooltip takes pointer events only while it is the active one
  // (inline below), so no hidden tip ever leaves a hit area over the canvas.
  const tipCloseTimer = useRef<number | null>(null)
  const cancelTipClose = useCallback(() => {
    if (tipCloseTimer.current != null) {
      clearTimeout(tipCloseTimer.current)
      tipCloseTimer.current = null
    }
  }, [])
  const scheduleTipClose = useCallback(
    (kind: NodeKind) => {
      cancelTipClose()
      tipCloseTimer.current = window.setTimeout(() => {
        tipCloseTimer.current = null
        setHoveredKind((k) => (k === kind ? null : k))
        setSuppressedTip((k) => (k === kind ? null : k))
      }, TIP_CLOSE_GRACE_MS)
    },
    [cancelTipClose],
  )
  useEffect(() => cancelTipClose, [cancelTipClose])

  // D2 -- while a tooltip is up, Escape closes THAT and nothing else. Bound on
  // `window` in the capture phase, upstream of the canvas's own Escape
  // handlers (`document`, capture) and of every menu's (`window`, bubble), so
  // one key press cannot also cancel a region select or disarm a pick. Focus
  // is left where it is: on the trigger. Once the tooltip is gone this
  // listener is gone with it and Escape follows the usual global contract.
  useEffect(() => {
    if (!activeTipKind) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancelTipClose()
      // keep it shut while the pointer is still on the chip -- the same
      // re-arm rule a click uses: leaving and re-entering brings it back
      setSuppressedTip(activeTipKind)
      setHoveredKind(null)
      setFocusedKind(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [activeTipKind, cancelTipClose])

  // review condition 3 — the group's own trigger (real only while inline)
  // and the ⋯ trigger (always real), so a lifted dialog's `returnFocusTo`
  // (or Share's anchor) can resolve to whichever was the actual starting
  // point, captured BEFORE that point closes.
  const fileTriggerRef = useRef<HTMLButtonElement | null>(null)
  const dataTriggerRef = useRef<HTMLButtonElement | null>(null)
  const shareTriggerRef = useRef<HTMLButtonElement | null>(null)
  const helpTriggerRef = useRef<HTMLButtonElement | null>(null)
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null)
  const fileMenuRef = useRef<FileMenuHandle>(null)
  const overflowMenuRef = useRef<OverflowMenuHandle>(null)
  const returnFocusElRef = useRef<HTMLElement | null>(null)
  const shareAnchorElRef = useRef<HTMLElement | null>(null)

  const [activeDialog, setActiveDialog] = useState<ToolbarDialog>(null)

  // issue #344 §DL3 — the canvas centre, on the grid, at the nearest spot no
  // node covers (it used to add ±40 px of random jitter instead)
  const addCentered = (kind: NodeKind) => {
    const rect = document.querySelector('.canvas')?.getBoundingClientRect()
    const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
    const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
    addNodeAt(kind, screenToFlowPosition({ x: cx, y: cy }), { findFree: true })
  }

  const onDragStart = (e: DragEvent, kind: NodeKind) => {
    e.dataTransfer.setData(DND_TYPE, kind)
    e.dataTransfer.effectAllowed = 'move'
    setDraggingKind(kind)
    setSuppressedTip(kind)
  }
  const onDragEnd = () => {
    setDraggingKind(null)
    // do NOT clear suppressedTip here — if the drag is cancelled or the
    // pointer ends up back over the same chip, `:hover` would immediately
    // re-apply and the tooltip would reappear before the pointer ever left
    // the button. Only `onMouseLeave` re-arms it (review, Hanrim 2026-09-15).
  }

  // SEMANTICS-R.md §R10 — one routed import. A proposal opens the non-destructive
  // Review overlay and changes nothing; everything else loads as before, and a
  // revision file also adopts its project header.
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    file.text().then(
      async (text) => {
        try {
          const r = await routeImport(text)
          if (r.kind === 'proposal') {
            useReviewStore.getState().open(r)
            return
          }
          if (r.outcome.canvas) setViewport(r.outcome.canvas, { duration: 0 })
          const warnings = [
            ...(r.kind === 'project-dropped' ? [r.warning] : []),
            ...('structuralWarning' in r && r.structuralWarning ? [r.structuralWarning] : []),
            ...r.outcome.warnings,
          ]
          if (warnings.length) window.alert(warnings.join('\n'))
        } catch (err) {
          window.alert(importErrorMessage(err, t))
        }
      },
      () => window.alert(t('import.readError')),
    )
  }

  // docs/mobile.md §MV6 — the mobile layout replaces the whole editing toolbar
  // with a compact bar (Logo + a More menu). Desktop is untouched below.
  if (isMobile) return <MobileTopBar />

  // ── the toolbar's fixed two-tier contract ───────────────────────────────
  // Tier 1 (project/app commands) is always one row; Tier 2 (the palette) is
  // always its own row. The overflow controller decides only how many
  // trailing GROUPS sit in the ⋯ menu — never a row/wrap branch, never the
  // locale. `measuring` is one pre-paint pass with everything expanded so
  // widths can be read; it never paints.
  const collapsed = measuring ? 0 : layout.collapsed
  const inline = (id: OverflowItem) => isInline(id, collapsed)

  const buildTitle = t('toolbar.buildTitle', { version: __APP_VERSION__, sha: __BUILD_SHA__ })

  // review condition 3 — every lifted flow's ancestor-close + focus-return
  // contract, in one place. `closeAncestors` closes File's own popover
  // (only relevant for File itself and whatever it wraps, i.e. Export) and
  // the ⋯ overflow menu (whenever the acting group is currently collapsed
  // into it) — called BEFORE any dialog/surface state is set, so a group
  // never has a stale nested-menu selector to worry about. Settings
  // (Theme/Language) is the one deliberate exception: nothing here is ever
  // wired to it.
  const closeAncestors = (origin: 'file' | 'data' | 'share' | 'help', collapsedNow: boolean) => {
    if (origin === 'file') fileMenuRef.current?.close()
    if (collapsedNow) overflowMenuRef.current?.close()
  }
  const groupTriggerRef: Partial<Record<OverflowItem, RefObject<HTMLButtonElement | null>>> = {
    file: fileTriggerRef,
    data: dataTriggerRef,
    share: shareTriggerRef,
    help: helpTriggerRef,
  }
  const captureReturnFocus = (id: OverflowItem): boolean => {
    const collapsedNow = !inline(id)
    returnFocusElRef.current = collapsedNow
      ? moreTriggerRef.current
      : (groupTriggerRef[id]?.current ?? null)
    return collapsedNow
  }
  const onOpenDialogFor =
    (origin: 'file' | 'data' | 'help', id: OverflowItem) => (desc: ToolbarDialog) => {
      const collapsedNow = captureReturnFocus(id)
      closeAncestors(origin, collapsedNow)
      setActiveDialog(desc)
    }
  const onLeaveFor = (origin: 'file' | 'help', id: OverflowItem) => () => {
    const collapsedNow = captureReturnFocus(id)
    closeAncestors(origin, collapsedNow)
  }
  const onOpenConfirmShare = () => {
    const collapsedNow = captureReturnFocus('share')
    shareAnchorElRef.current = collapsedNow ? moreTriggerRef.current : shareTriggerRef.current
    closeAncestors('share', collapsedNow)
    share.openConfirm()
  }

  const importButton = (
    <button
      type="button"
      className="menu__item"
      role="menuitem"
      onClick={() => {
        const collapsedNow = captureReturnFocus('file')
        closeAncestors('file', collapsedNow)
        fileRef.current?.click()
      }}
    >
      <span className="menu__name">{t('toolbar.import')}</span>
    </button>
  )
  const newButton = (
    <button
      type="button"
      className="menu__item"
      role="menuitem"
      onClick={() => {
        const collapsedNow = captureReturnFocus('file')
        closeAncestors('file', collapsedNow)
        setConfirmNew(true)
      }}
    >
      <span className="menu__name">{t('toolbar.new')}</span>
    </button>
  )

  const groupSlot = (id: OverflowItem) => {
    switch (id) {
      case 'file':
        return (
          <FileMenu
            ref={fileMenuRef}
            buttonRef={(el) => (fileTriggerRef.current = el)}
            newButton={newButton}
            importButton={importButton}
            templateItems={
              <TemplateMenuItems
                onPick={(tplId) => {
                  const collapsedNow = captureReturnFocus('file')
                  closeAncestors('file', collapsedNow)
                  if (hasContent) setPendingTemplate(tplId)
                  else loadTemplate(tplId)
                }}
              />
            }
            storageButton={
              <button
                type="button"
                className="menu__item"
                role="menuitem"
                data-settings-row="storage-privacy"
                onClick={() => {
                  const collapsedNow = captureReturnFocus('file')
                  closeAncestors('file', collapsedNow)
                  setActiveDialog({ kind: 'storage-privacy' })
                }}
              >
                <span className="menu__name">{t('storage.menuLabel')}</span>
              </button>
            }
            getViewport={getViewport}
            onOpenDialog={onOpenDialogFor('file', 'file')}
            onLeave={onLeaveFor('file', 'file')}
          />
        )
      case 'edit':
        return <EditMenu />
      case 'view':
        return <ViewMenu />
      case 'insert':
        return <InsertMenu addCentered={addCentered} />
      case 'run':
        return <RunMenu />
      case 'data':
        return (
          <DataImportMenu
            buttonRef={(el) => (dataTriggerRef.current = el)}
            onOpenDialog={onOpenDialogFor('data', 'data')}
          />
        )
      case 'share':
        return (
          <ShareButton
            buttonRef={(el) => (shareTriggerRef.current = el)}
            onOpenConfirm={onOpenConfirmShare}
            busy={share.busy}
            active={share.surface != null}
          />
        )
      case 'help':
        return (
          <HelpMenu
            buttonRef={(el) => (helpTriggerRef.current = el)}
            onOpenDialog={onOpenDialogFor('help', 'help')}
            onLeave={onLeaveFor('help', 'help')}
          />
        )
    }
  }

  return (
    <header className="toolbar wb-bars" data-measuring={measuring ? '' : undefined} ref={setToolbar}>
      {/* the workbench (2026-10, step 5): the MENU BAR — the brand, the menus
          (File · Edit · View · Insert · Data · Run · Help), Share, the session
          and revision chips; the ⋯ overflow takes trailing menus on a narrow
          window (the measured fit, ./toolbar/toolbarOverflow) */}
      <div className="wb-menubar">
      <div className="toolbar__brand" title={buildTitle} aria-label={buildTitle} ref={setBrand}>
        <span className="toolbar__mark">
          <Logo />
        </span>
        <span className="toolbar__word">Loop Studio</span>
        <span className="toolbar__tag">{t('toolbar.preview')}</span>
      </div>

      <div className="toolbar__actions" data-tour="files">
        {GROUP_ORDER.filter((id) => inline(id)).map((id) => (
          <span className="toolbar__slot" key={id} data-group={id} ref={setItem(id)}>
            {groupSlot(id)}
          </span>
        ))}

        <OverflowMenu
          ref={overflowMenuRef}
          ghost={collapsed === 0}
          buttonRef={(el) => {
            moreTriggerRef.current = el
            setMore(el)
          }}
        >
          {GROUP_ORDER.filter((id) => !inline(id)).map((id) => (
            <span key={id}>{groupSlot(id)}</span>
          ))}
        </OverflowMenu>

        <div className="toolbar__actions-core" ref={setCore}>
          <RevisionChip />
          <SessionChip
            onOpenDialog={(desc, opener) => {
              returnFocusElRef.current = opener
              setActiveDialog(desc)
            }}
          />
        </div>

        <input ref={fileRef} type="file" accept=".json" hidden onChange={onFile} />
      </div>
      </div>

      {/* the TOOL ROW — the canvas tools (one exclusive set: Select, Pan,
          Select a region, Group frame — ./workbench/canvasTools), Undo /
          Redo, Add (the eight node kinds: click to add at the centre, drag
          to place), the connection kind every drawn connection takes
          (direction B, ../model/connectKind), and the edit lock */}
      <div ref={toolRowRef} className="wb-toolrow" role="toolbar" aria-label={t('workbench.tool.label')} hidden={observing}>
        <span className="wb-toolgroup">
          {(['select', 'pan', 'region', 'frame'] as CanvasTool[]).map((k) => (
            <button
              key={k}
              type="button"
              className={`wb-tb${tool === k ? ' is-on' : ''}`}
              aria-pressed={tool === k}
              data-tool={k}
              disabled={k === 'frame' && editLocked}
              title={k === 'region' ? t('canvas.regionSelect.off') : k === 'frame' ? t('canvas.frame.draw') : undefined}
              aria-label={t(TOOL_KEY[k])}
              onClick={() => chooseTool(k)}
            >
              <Icon name={k === 'select' ? 'pointer' : k} />
            </button>
          ))}
        </span>
        <span className="wb-sep" aria-hidden="true" />
        <button type="button" className="wb-tb" onClick={undo} disabled={!canUndo || editLocked} title={t('toolbar.undo.title')} aria-label={t('workbench.edit.undo')}>
          <ArrowIcon unit="undo" />
        </button>
        <button type="button" className="wb-tb" onClick={redo} disabled={!canRedo || editLocked} title={t('toolbar.redo.title')} aria-label={t('workbench.edit.redo')}>
          <ArrowIcon unit="redo" />
        </button>
        <span className="wb-sep" aria-hidden="true" />

      <div className="toolbar__palette" data-tour="palette" data-menu-open={anyMenuOpen ? '' : undefined}>
        <span className="wb-tcap" aria-hidden="true">{t('workbench.tool.add')}</span>
        {PALETTE_GROUPS.map((group, i) => (
          <span className="palette-group" key={i}>
            {i > 0 ? <span className="palette-divider" aria-hidden="true" /> : null}
            {group.map((p) => (
              <span
                key={p.kind}
                className="palette-item"
                onMouseEnter={() => {
                  cancelTipClose()
                  setHoveredKind(p.kind)
                }}
                onMouseLeave={() => {
                  // leaving always re-arms the chip (the click/drag
                  // suppression is spent), and the grace only exists to let
                  // the pointer reach a tooltip that is actually on screen —
                  // a suppressed chip has nothing to travel to, so it closes
                  // at once rather than flashing back during the grace
                  const wasShowing = activeTipKind === p.kind
                  setSuppressedTip((k) => (k === p.kind ? null : k))
                  if (wasShowing) {
                    scheduleTipClose(p.kind)
                  } else {
                    cancelTipClose()
                    setHoveredKind((k) => (k === p.kind ? null : k))
                  }
                }}
              >
                <button
                  ref={(el) => {
                    chipRefs.current[p.kind] = el ?? undefined
                  }}
                  type="button"
                  className={`chip chip--${p.kind}`}
                  draggable={!editLocked}
                  disabled={editLocked}
                  data-dragging={draggingKind === p.kind ? '' : undefined}
                  onDragStart={(e) => onDragStart(e, p.kind)}
                  onDragEnd={onDragEnd}
                  onClick={() => {
                    addCentered(p.kind)
                    setSuppressedTip(p.kind)
                  }}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(':focus-visible')) setFocusedKind(p.kind)
                  }}
                  onBlur={() => setFocusedKind((k) => (k === p.kind ? null : k))}
                  aria-describedby={`palette-tip-${p.kind}`}
                >
                  <span className="chip__glyph" aria-hidden="true">
                    <KindIcon kind={p.kind} />
                  </span>
                  <span className="chip__name">{t(p.nameKey)}</span>
                </button>
              </span>
            ))}
          </span>
        ))}
      </div>

      {createPortal(
        <>
          {PALETTE.map((p) => {
            const isActive = activeTipKind === p.kind
            return (
              <div
                key={p.kind}
                ref={isActive ? paletteTipRef : undefined}
                className="palette-tip"
                role="tooltip"
                id={`palette-tip-${p.kind}`}
                onMouseEnter={isActive ? cancelTipClose : undefined}
                onMouseLeave={isActive ? () => scheduleTipClose(p.kind) : undefined}
                style={{
                  position: 'fixed',
                  top: (isActive ? tipPos?.top : undefined) ?? 0,
                  left: (isActive ? tipPos?.left : undefined) ?? 0,
                  // `display` alone gates the inactive 7 (kept `none`, matching
                  // the old "at most one shown at a time" contract e2e checks
                  // for via computed `display`). The active one is ALWAYS
                  // `flex` the instant it's picked — not gated on `tipPos` —
                  // so `usePaletteTipPosition`'s very first measurement of it
                  // sees its REAL width/height, not a collapsed zero-size box;
                  // measuring a still-`display:none` element was exactly the
                  // bug (its width read as 0, so the horizontal clamp's ceiling
                  // was wrong for one commit, landing the rightmost chip's tip
                  // off-screen at narrow widths). `visibility` gates the
                  // user-visible reveal until a position exists, so there's no
                  // flash at (0,0) in between — this resolves synchronously
                  // inside the same pre-paint layout-effect pass, same pattern
                  // as `useAnchoredPosition`'s panels.
                  display: isActive ? 'flex' : 'none',
                  visibility: isActive && tipPos ? 'visible' : 'hidden',
                  // only the one on screen; the other seven stay `none` and
                  // therefore hold no hit area at all (D9)
                  pointerEvents: isActive ? 'auto' : 'none',
                }}
              >
                <span className="palette-tip__name">{t(p.nameKey)}</span>
                <span className="palette-tip__desc">{t(p.descKey)}</span>
                <span className="palette-tip__how">{t('palette.addAction')}</span>
              </div>
            )
          })}
        </>,
        document.body,
      )}

        <span className="wb-sep" aria-hidden="true" />
        {/* the connection kind: chosen here, used by every drawing (a drag
            from a port, a click from port to port); a port decides only where
            the connection attaches. Refused drawings say why (the status bar). */}
        <span className="wb-connect" role="radiogroup" aria-label={t('connect.label')}>
          <span className="wb-tcap" aria-hidden="true">{t('connect.label')}</span>
          {CONNECT_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={connectKind === k}
              tabIndex={connectKind === k ? 0 : -1}
              className={`wb-tb wb-connect__kind${connectKind === k ? ' is-on' : ''}`}
              data-connect-kind={k}
              title={t(CONNECT_HINT[k])}
              onClick={() => setConnectKind(k)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
                e.preventDefault()
                const i = CONNECT_KINDS.indexOf(k)
                const next = CONNECT_KINDS[(i + (e.key === 'ArrowRight' ? 1 : CONNECT_KINDS.length - 1)) % CONNECT_KINDS.length]!
                setConnectKind(next)
                ;(e.currentTarget.parentElement?.querySelector(`[data-connect-kind="${next}"]`) as HTMLElement | null)?.focus()
              }}
            >
              <svg className="wb-connect__sample" width="18" height="10" viewBox="0 0 18 10" aria-hidden="true">
                <path d="M1 5h16" fill="none" stroke="currentColor" strokeWidth={CONNECT_SAMPLE[k].width} strokeDasharray={CONNECT_SAMPLE[k].dash} strokeLinecap={k === 'change' ? 'round' : undefined} />
              </svg>
              <span className="wb-connect__name">{t(CONNECT_LABEL[k])}</span>
            </button>
          ))}
        </span>
        <span className="wb-toolrow__end">
          <button
            type="button"
            className={`wb-tb${editLocked ? ' is-on' : ''}`}
            data-tool="lock"
            onClick={toggleCanvasLocked}
            // #335 — a toggle: the NAME is fixed ("Edit lock"), `aria-pressed`
            // carries the state, and the tooltip names the next action
            title={editLocked ? t('canvas.lock.unlock') : t('canvas.lock.lock')}
            aria-label={t('canvas.lock.name')}
            aria-pressed={editLocked}
          >
            <Icon name={editLocked ? 'lock' : 'unlock'} />
            <span className="wb-toolrow__word">{t('canvas.lock.name')}</span>
          </button>
        </span>
      </div>

      <ConfirmDialog
        open={pendingTemplate != null}
        title={t('templates.replace.title')}
        body={t('templates.replace.body', { name: pendingTemplate ? t(TEMPLATE_KEY[pendingTemplate as keyof typeof TEMPLATE_KEY].name) : '' })}
        confirmLabel={t('templates.replace.confirm')}
        onConfirm={() => {
          const id = pendingTemplate
          setPendingTemplate(null)
          if (id != null) loadTemplate(id)
        }}
        onCancel={() => setPendingTemplate(null)}
        returnFocusTo={() => returnFocusElRef.current}
      />

      <ConfirmDialog
        open={confirmNew}
        title={t('toolbar.newGraph.title')}
        body={t('toolbar.newGraph.body')}
        confirmLabel={t('toolbar.newGraph.confirm')}
        onConfirm={() => {
          setConfirmNew(false)
          newGraph()
        }}
        onCancel={() => setConfirmNew(false)}
        returnFocusTo={() => returnFocusElRef.current}
      />

      <DialogHost
        activeDialog={activeDialog}
        onClose={() => setActiveDialog(null)}
        returnFocusTo={() => returnFocusElRef.current}
      />
      <ShareSurface
        surface={share.surface}
        anchorRef={shareAnchorElRef}
        returnFocusTo={() => returnFocusElRef.current}
        onConfirm={share.confirm}
        onConfirmProtected={share.confirmProtected}
        onCancel={share.cancel}
        onRetryCopy={share.retryCopy}
        onClosePanel={share.closePanel}
      />
    </header>
  )
}
