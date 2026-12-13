import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefCallback } from 'react'
import { ViewportPortal, useReactFlow, useStore } from '@xyflow/react'
import { useFrameStore, type FrameRect, type FrameColor } from '../../store/frameStore'
import { useAutoFrameStore } from '../../store/autoFrameStore'
import { selectOnly, useGraphStore, type GestureSnapshot } from '../../store/graphStore'
import { useUiStore } from '../../store/uiStore'
import { useLocaleDirection, useT } from '../../i18n'
import { useIsMobile } from '../../ui/media'
import { FRAME_MIN_SCREEN_PX, frameIsCreatable, normaliseRect } from './frameGeom'
import { applyMoveDelta, captureMoveOrigin, moveTargets, type MoveOrigin, type Pt } from './frameMoveGesture'
import { createKeyGesture, type KeyGesture as KeyGestureLifetime } from '../../ui/keyGestureLifetime'
import { arrowMoveBlockedByModifier } from '../../ui/keyboardTarget'
import { FramePropsPopover } from './FramePropsPopover'
import { CanvasTextLayer } from '../canvasText/CanvasTextLayer'
import { isolateAuto } from '../../i18n/bidiIsolate'
import { Icon } from '../../ui/icons'
import { GRID, snapPoint } from '../../model/layout/grid'
import { beginLiveLayout, endLiveLayout, nameFootprintsOf, useRouteInputs } from '../../store/routeMap'
import { freeSpans, placeChip, placeHandle, type Box } from './frameChrome'

// docs/large-graph-readability.md §LGR6 (transient) + …-auto-frames.md §AF (auto).
// One render layer for BOTH frame kinds:
//
//   • BEHIND layer  — a full-pane <svg> at z-index 0 (below the RF pane), so
//     frames always paint behind every node and edge. `pointer-events: none`:
//     a click on a frame's interior falls straight through. AUTO frames paint
//     first, MANUAL over them (§AF5 R2 — the user's own rectangle wins the tie).
//   • CHROME layer  — a <ViewportPortal> (on top), interactive parts only: four
//     thin edge hit-strips (select / move), the label chip (inline rename), and
//     — when selected — a resize corner and a ✕ (delete for manual, DISMISS for
//     auto). Same order: auto chrome first, manual over it.
//   • DRAW           — the 4a Frame tool, unchanged.
//   • PROMOTE        — committing a rename OR a move / resize of an AUTO frame
//     converts it to a manual frame (§AF5 R5); a cancelled edit leaves it auto
//     (§AF5 R6).
//   • MOVE / RESIZE  — §LGR6.5 / LGR-D9 (2026-09-20): an edge drag CARRIES the
//     frame's contents (derived at pointer-down — `frameMoveGesture.ts`), and
//     both gestures run as ONE explicit history transaction:
//       pointer-down  captures the origin + `captureGestureSnapshot()`
//       every move    origin + absolute Δ, applied at most once per animation
//                     frame through SILENT store writes
//       pointer-up    the exact final Δ, then `pushGestureEntry()` ONCE — only
//                     if the final rect differs from the origin (an out-and-
//                     back gesture is a no-op; an auto frame promotes inside
//                     the same entry)
//       Esc / pointercancel  the origin is written back, nothing is pushed.
//     Alt held at pointer-down (frozen for the gesture) moves the frame alone.
//   • EDIT-LOCK / MOBILE — every action that changes SAVED state (the tool,
//     move, resize, rename, colour, delete, promote) is off; a frame can still
//     be selected and looked at (D6).
//   • KEYBOARD — §LGR6.6 (2026-09-20). The CONTAINER is the focus unit:
//     `role="group"`, a localized `aria-roledescription`, the name
//     "<label>, N nodes", ONE tab stop per frame. The label / ✕ / swatches /
//     resize handle are POST-SELECTION tab stops (so the rename path survives:
//     select, Tab to the label, Enter); the four edge strips stay unfocusable
//     and `aria-hidden`. Enter / Space select, Escape deselects when no gesture
//     is running. Arrow = 5 px, Shift+Arrow = 20 px — a move carries exactly
//     what a pointer drag carries, and the resize handle's arrows change width
//     / height by the same steps. Both run through the SAME gesture
//     transaction as the pointer: captured on the first keydown, silent origin
//     + accumulated absolute Δ while keys repeat, ONE entry when the last
//     arrow comes up and the rect really changed, nothing for an out-and-back,
//     nothing for Escape (the origin is written back), and a focus loss /
//     visibility change commits so a lost keyup can never leave one open.
//
// Nothing here touches the engine, the digest of what a run computes, or
// `simulationRev` — a carried node moves exactly like a hand-dragged one.

const rectEq = (a: FrameRect, b: FrameRect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** issue #344 §DL3.2 — a snapped move / resize can end with the pointer off the
 *  strip or handle it pressed (the frame jumps to the grid under it), so the
 *  browser's click lands on whatever the release is over — the pane would
 *  deselect the frame. The one click that ends a real gesture is swallowed;
 *  a press that changed nothing keeps its click (it selects). */
function swallowNextClick(): void {
  const stop = (ev: MouseEvent) => {
    ev.stopPropagation()
    ev.preventDefault()
    done()
  }
  const done = () => window.removeEventListener('click', stop, true)
  window.addEventListener('click', stop, true)
  setTimeout(done, 0) // the click, if any, is dispatched before this runs
}

// §LGR6.6 — the same steps React Flow gives a node's arrow keys, so one canvas
// never teaches two rules.
const KEY_STEP = GRID // issue #344 §DL3 — one grid step
const KEY_STEP_FAST = GRID * 4 // Shift: four steps
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
/** how long after the last key the settled position / size is announced */
const ANNOUNCE_MS = 300

// three SHARED descriptions (one per state) rather than one per frame — the
// text is identical for every frame in that state, so `aria-describedby` just
// points at the right one.
/** the title chip's home: outside, above the top-left corner */
const CHIP_HOME = { x: 0, inside: false, placed: true } as const
/** the resize handle's home: centred on the bottom-right corner */
const HANDLE_HOME = { dx: 0, dy: 0, placed: true } as const
const DESC_ID = 'lgr-frame-desc'
const DESC_SELECTED_ID = 'lgr-frame-desc-selected'
const DESC_READONLY_ID = 'lgr-frame-desc-readonly'

/** a keyboard move / resize in flight — the transaction the pointer path uses,
 *  driven by keydown / keyup instead of pointerdown / pointerup. */
type KeyGesture = {
  kind: 'move' | 'resize'
  id: string
  isAuto: boolean
  /** the RAW label — what a promotion stores (empty ⇒ the locale default) */
  label: string
  /** the DISPLAY name — what an announcement reads out */
  name: string
  snapshot: GestureSnapshot
  dx: number
  dy: number
  /** move only — the pre-gesture geometry of everything the gesture carries */
  origin: MoveOrigin | null
  /** the dragged frame's own pre-gesture rect */
  orig: FrameRect
  current: FrameRect
}

type Drag =
  | { kind: 'draw'; start: Pt }
  | {
      kind: 'move'
      id: string
      isAuto: boolean
      label: string
      origin: MoveOrigin
      snapshot: GestureSnapshot
      last: Pt | null
      /** issue #344 §DL3 — Alt held at the last pointer event: a free move */
      free?: boolean
      raf: number | null
      /** the dragged frame's rect at the last applied Δ (an auto frame's draft / the promote rect) */
      current: FrameRect
      /** issue #410 — the strip that captured the pointer, released at the end */
      capture?: { el: Element; pointerId: number }
    }
  | {
      kind: 'resize'
      id: string
      isAuto: boolean
      label: string
      anchor: Pt
      orig: FrameRect
      snapshot: GestureSnapshot
      last: Pt | null
      /** issue #344 §DL3 — Alt held at the last pointer event: a free move */
      free?: boolean
      raf: number | null
      current: FrameRect
      /** issue #410 — the handle that captured the pointer, released at the end */
      capture?: { el: Element; pointerId: number }
    }

export function FrameLayer() {
  const frames = useFrameStore((s) => s.frames)
  const selectedId = useFrameStore((s) => s.selectedId)
  const toolArmed = useFrameStore((s) => s.toolArmed)
  const addFrame = useFrameStore((s) => s.addFrame)
  const adoptFrame = useFrameStore((s) => s.adoptFrame)
  const adoptFrameSilently = useFrameStore((s) => s.adoptFrameSilently)
  const disarmTool = useFrameStore((s) => s.disarmTool)
  const selectFrame = useFrameStore((s) => s.selectFrame)
  // #612 item 1 — a frame selected by a plain press (or Enter / Space on it) is the selection
  // alone: the nodes and connections selected before it are let go, as a click on the empty
  // canvas lets them go, so the delete keys act on the frame (they take a selected node or
  // connection first). MEASURED before: click node A, click frame F's strip, Delete, and A was
  // deleted. A press on the STRIP with Shift, Ctrl or ⌘ held keeps the selection, as before this
  // change (Ctrl / ⌘ + drag is the frame-only move); only the strip passes its modifiers here
  // (Lumi's review of #677: the resize handle, Enter / Space and the name select alone).
  const selectFrameAlone = (id: string, mods?: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (!mods || !(mods.shiftKey || mods.ctrlKey || mods.metaKey)) selectOnly({})
    selectFrame(id)
  }
  const renameFrame = useFrameStore((s) => s.renameFrame)
  const setRectsSilently = useFrameStore((s) => s.setRectsSilently)
  const setFrameColor = useFrameStore((s) => s.setFrameColor)
  const removeFrame = useFrameStore((s) => s.removeFrame)

  const autoFrames = useAutoFrameStore((s) => s.autoFrames)
  const dismissAuto = useAutoFrameStore((s) => s.dismissAuto)
  const removeAuto = useAutoFrameStore((s) => s.removeAuto)
  const t = useT()
  // §AF-INV-7 — on mobile a suggested (auto) frame is DISPLAY-ONLY: no select,
  // no rename, no resize (promote / dismiss are desktop-only, like 4a frame
  // drawing); the session-only "Clear suggested" stays in the More sheet.
  const isMobile = useIsMobile()
  // D6 (2026-09-20) — on mobile, or while the desktop Canvas is edit-locked,
  // nothing that changes SAVED frame state is offered: no move / resize /
  // rename / colour / delete / promote. Select + view only.
  const canvasLocked = useUiStore((s) => s.canvasLocked)
  const editable = !isMobile && !canvasLocked
  // §FC10 — which frame's properties popover (name + accent) is open. In the
  // store, not local state, because `Canvas.tsx` freezes pan / zoom on it.
  const propsId = useUiStore((s) => s.frameProps)
  const openFrameProps = useUiStore((s) => s.openFrameProps)
  const closeFrameProps = useUiStore((s) => s.closeFrameProps)
  /** the open popover's anchor: that frame's own title chip */
  const propsAnchorRef = useRef<HTMLButtonElement>(null)
  // the open frame's chip hands its element back through this, so the ref is set
  // where it is owned, not by the chip (#625 item 5, react/immutability)
  const setPropsAnchor = useCallback((el: HTMLButtonElement | null) => {
    propsAnchorRef.current = el
  }, [])

  const [tx, ty, zoom] = useStore((s) => s.transform)
  const { screenToFlowPosition } = useReactFlow()
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)

  // ── node structure: the chrome yields to the outside names ──────────────
  // frameChrome.ts — under the new node structure a node's name and its bridge
  // (the gap to the body) take the pointer BEFORE the frame's edge strips
  // (select / move), and the title chip and the resize handle move off a name
  // they would cover. Two blocker lists (Lumi, 2026-10-12): the strips are cut
  // by names and bridges only; a chip or handle is placed clear of names,
  // bridges AND bodies. Today's structure publishes no name boxes, so both
  // lists are empty there and nothing below changes a thing: one whole strip
  // per side, chip and handle at home.
  const outsideNames = useUiStore((s) => s.nodeStructure === 'outside')
  const routeRev = useRouteInputs((s) => s.rev)
  const { stripBlockers, placeBlockers } = useMemo(() => {
    if (!outsideNames) return { stripBlockers: [], placeBlockers: [] }
    void routeRev // a name box change bumps the route inputs' revision
    const fp = nameFootprintsOf(nodes)
    return { stripBlockers: fp.flatMap((f) => [f.name, f.bridge]), placeBlockers: fp.flatMap((f) => [f.name, f.bridge, f.body]) }
  }, [outsideNames, routeRev, nodes])
  /** each chip's rendered size (flow px — the portal lives inside the viewport
   *  transform), reported by the chip itself; needed to place it */
  const [chipSizes, setChipSizes] = useState<Record<string, { w: number; h: number }>>({})
  const onChipSize = useCallback((id: string, w: number, h: number) => {
    setChipSizes((s) => (s[id] && s[id].w === w && s[id].h === h ? s : { ...s, [id]: { w, h } }))
  }, [])

  // ── draw / drag / resize interaction ────────────────────────────────────
  const [draft, setDraft] = useState<FrameRect | null>(null)
  // an AUTO frame being moved / resized shows its provisional rect here until
  // the drag commits (→ promote) or is cancelled (→ stays auto).
  const [autoDraft, setAutoDraft] = useState<{ id: string; rect: FrameRect } | null>(null)
  const dragRef = useRef<Drag | null>(null)
  // §LGR6.6 — the keyboard transaction + its polite announcement
  const keyRef = useRef<KeyGesture | null>(null)
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const flowPt = useCallback(
    (e: PointerEvent | React.PointerEvent): Pt => screenToFlowPosition({ x: e.clientX, y: e.clientY }),
    [screenToFlowPosition],
  )

  /** apply a move / resize gesture at pointer position `p`: origin + absolute Δ */
  const applyGesture = useCallback(
    (d: Extract<Drag, { kind: 'move' | 'resize' }>, p: Pt) => {
      const G = useGraphStore.getState()
      if (d.kind === 'move') {
        let dx = p.x - d.origin.anchor.x
        let dy = p.y - d.origin.anchor.y
        // issue #344 §DL3 — the frame's top-left lands on the grid (everything
        // it carries moves by the same Δ); Alt = a free move. A pointer that
        // has not moved stays a no-op: a click never snaps an off-grid frame.
        if (!d.free && (dx !== 0 || dy !== 0)) {
          const s = snapPoint({ x: d.origin.rect.x + dx, y: d.origin.rect.y + dy })
          dx = s.x - d.origin.rect.x
          dy = s.y - d.origin.rect.y
        }
        const r = applyMoveDelta(d.origin, dx, dy)
        d.current = r.rect
        setRectsSilently(r.frameRects)
        G.applyGesturePositions(r.nodePositions, r.edgeWaypoints)
        if (d.isAuto) setAutoDraft({ id: d.id, rect: r.rect })
      } else {
        // issue #344 §DL3 — the dragged corner lands on the grid; Alt = free
        // (and, as for a move, an unmoved pointer changes nothing)
        const moved = p.x !== d.anchor.x || p.y !== d.anchor.y
        const corner = { x: d.orig.x + d.orig.w + (p.x - d.anchor.x), y: d.orig.y + d.orig.h + (p.y - d.anchor.y) }
        const c = d.free || !moved ? corner : snapPoint(corner)
        const next: FrameRect = {
          x: d.orig.x,
          y: d.orig.y,
          w: Math.max(1, c.x - d.orig.x),
          h: Math.max(1, c.y - d.orig.y),
        }
        d.current = next
        if (d.isAuto) setAutoDraft({ id: d.id, rect: next })
        else setRectsSilently({ [d.id]: next })
      }
    },
    [setRectsSilently],
  )

  /** write the origin back (a cancelled gesture) — nothing is pushed */
  const restoreGesture = useCallback(
    (d: Extract<Drag, { kind: 'move' | 'resize' }>) => {
      const G = useGraphStore.getState()
      if (d.kind === 'move') {
        setRectsSilently(d.origin.frameRects)
        G.applyGesturePositions(d.origin.nodePositions, d.origin.edgeWaypoints)
      } else if (!d.isAuto) {
        setRectsSilently({ [d.id]: d.orig })
      }
      if (d.isAuto) setAutoDraft(null)
      G.releaseGestureSnapshot(d.snapshot) // #862 — the gesture is closed, nothing recorded
    },
    [setRectsSilently],
  )

  /** the settled position / size, announced once the burst stops (D11). It takes
   *  the finished sentence: each caller writes its `t()` call with a literal key and
   *  the frame name isolated, as the keyup path does (review I2 — this path used to
   *  build the sentence here, from a key and a params object, with the name raw) */
  const announceLater = useCallback((text: string) => {
    if (announceTimer.current) clearTimeout(announceTimer.current)
    announceTimer.current = setTimeout(() => {
      announceTimer.current = null
      setAnnouncement(text)
    }, ANNOUNCE_MS)
  }, [])

  /** open the transaction: the pre-gesture snapshot + the pre-gesture geometry */
  const beginKeyGesture = useCallback(
    (kind: 'move' | 'resize', id: string, rect: FrameRect, isAuto: boolean, label: string, name: string) => {
      const G = useGraphStore.getState()
      const snapshot = G.captureGestureSnapshot()
      const origin =
        kind === 'move'
          ? captureMoveOrigin({
              frameId: id,
              rect,
              isAuto,
              frameOnly: false, // §LGR6.6 — no keyboard frame-only escape hatch; Alt stays a pointer contract
              anchor: { x: 0, y: 0 }, // unused: the keyboard supplies an absolute Δ directly
              frames: useFrameStore.getState().frames,
              nodes: G.nodes,
              edges: G.edges,
            })
          : null
      keyRef.current = { kind, id, isAuto, label, name, snapshot, dx: 0, dy: 0, origin, orig: { ...rect }, current: { ...rect } }
      if (isAuto) setAutoDraft({ id, rect: { ...rect } })
    },
    [],
  )

  /** origin + the accumulated absolute Δ, through the same silent writes */
  const applyKeyGesture = useCallback(
    (g: KeyGesture) => {
      if (g.kind === 'move' && g.origin) {
        // issue #344 §DL3 — the top-left lands on the grid after each step; a
        // net Δ of 0 (out and back) leaves the frame where it started
        const to = { x: g.origin.rect.x + g.dx, y: g.origin.rect.y + g.dy }
        const s = g.dx !== 0 || g.dy !== 0 ? snapPoint(to) : to
        const r = applyMoveDelta(g.origin, s.x - g.origin.rect.x, s.y - g.origin.rect.y)
        g.current = r.rect
        setRectsSilently(r.frameRects)
        useGraphStore.getState().applyGesturePositions(r.nodePositions, r.edgeWaypoints)
        if (g.isAuto) setAutoDraft({ id: g.id, rect: r.rect })
        announceLater(
          t('canvas.frame.a11y.moved', { label: isolateAuto(g.name), x: Math.round(r.rect.x), y: Math.round(r.rect.y) }),
        )
      } else {
        // the pointer contract exactly: the top-left is the anchor, w / h grow,
        // and a resize never moves the contents
        // issue #344 §DL3 — the bottom-right corner lands on the grid (a net Δ
        // of 0 leaves it where it started)
        const corner = { x: g.orig.x + g.orig.w + g.dx, y: g.orig.y + g.orig.h + g.dy }
        const c = g.dx !== 0 || g.dy !== 0 ? snapPoint(corner) : corner
        const next: FrameRect = {
          x: g.orig.x,
          y: g.orig.y,
          w: Math.max(1, c.x - g.orig.x),
          h: Math.max(1, c.y - g.orig.y),
        }
        g.current = next
        if (g.isAuto) setAutoDraft({ id: g.id, rect: next })
        else setRectsSilently({ [g.id]: next })
        announceLater(
          t('canvas.frame.a11y.resized', { label: isolateAuto(g.name), w: Math.round(next.w), h: Math.round(next.h) }),
        )
      }
    },
    [setRectsSilently, announceLater, t],
  )

  /** close the transaction. `commit: false` (Escape) always restores the origin;
   *  a committed gesture that ended where it started restores too and pushes
   *  nothing — an out-and-back is a no-op and never promotes (D6 / D7). */
  const endKeyGesture = useCallback(
    (commit: boolean) => {
      const g = keyRef.current
      if (!g) return
      keyRef.current = null
      if (announceTimer.current) {
        clearTimeout(announceTimer.current)
        announceTimer.current = null
      }
      const changed = !rectEq(g.current, g.orig)
      if (!commit || !changed) {
        if (g.kind === 'move' && g.origin) {
          setRectsSilently(g.origin.frameRects)
          useGraphStore.getState().applyGesturePositions(g.origin.nodePositions, g.origin.edgeWaypoints)
        } else if (g.kind === 'resize' && !g.isAuto) {
          setRectsSilently({ [g.id]: g.orig })
        }
        if (g.isAuto) setAutoDraft(null)
        useGraphStore.getState().releaseGestureSnapshot(g.snapshot) // #862 — closed, nothing recorded
        return
      }
      useGraphStore.getState().pushGestureEntry(g.snapshot)
      if (g.isAuto) {
        // §AF5 R5 — a real final change promotes, inside this one entry
        adoptFrameSilently(g.current, g.label)
        removeAuto(g.id)
        setAutoDraft(null)
      }
      setAnnouncement(
        g.kind === 'move'
          ? t('canvas.frame.a11y.moved', {
              label: isolateAuto(g.name),
              x: Math.round(g.current.x),
              y: Math.round(g.current.y),
            })
          : t('canvas.frame.a11y.resized', {
              label: isolateAuto(g.name),
              w: Math.round(g.current.w),
              h: Math.round(g.current.h),
            }),
      )
    },
    [setRectsSilently, adoptFrameSilently, removeAuto, t],
  )

  // §LGR6.6 / §LGR6.7 — the lifetime (held keys, end on the last keyup, safe
  // end on blur / tab switch / pointer press, late events ignored) is the
  // shared module; only capture / apply / restore stay here. The latest committed
  // `endKeyGesture` is set after each commit (#625 item 5, refs) and read only when a
  // gesture ends; the gesture is made on its first use, in a handler or an effect.
  const endRef = useRef(endKeyGesture)
  useLayoutEffect(() => {
    endRef.current = endKeyGesture
  })
  const gestureRef = useRef<KeyGestureLifetime | null>(null)
  const gesture = useCallback(() => (gestureRef.current ??= createKeyGesture((reason) => endRef.current(reason !== 'cancel'))), [])

  /** one arrow press (or repeat) on a frame or on its resize handle */
  const pressArrow = useCallback(
    (kind: 'move' | 'resize', rf: { id: string; rect: FrameRect; auto: boolean; label: string }, name: string, e: React.KeyboardEvent) => {
      const dir = ARROWS[e.key]
      if (!dir) return false
      // #885 — an arrow with Alt, Ctrl or ⌘ is not a move or a resize: checked before any gesture opens or
      // a held one is superseded, and left unhandled (no default prevented, not stopped), as on a node
      if (arrowMoveBlockedByModifier(e)) return false
      e.preventDefault()
      e.stopPropagation()
      let g = keyRef.current
      if (!g || g.id !== rf.id || g.kind !== kind) {
        gesture().end('superseded') // a different target / mode closes the previous one cleanly
        beginKeyGesture(kind, rf.id, rf.rect, rf.auto, rf.label, name)
        g = keyRef.current!
      }
      const step = e.shiftKey ? KEY_STEP_FAST : KEY_STEP
      gesture().press(e.key)
      g.dx += dir[0] * step
      g.dy += dir[1] * step
      applyKeyGesture(g)
      return true
    },
    [beginKeyGesture, applyKeyGesture, gesture],
  )

  // the gesture ends when the last arrow comes up — and defensively when focus
  // or the page goes away, so a lost keyup can never leave a transaction open.
  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (ARROWS[e.key]) gesture().release(e.key)
    }
    const onBlur = () => gesture().end('blur')
    const onVisibility = () => gesture().end('visibility')
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      gesture().end('blur') // #862 — never unmount with a keyboard transaction open (as the canvas's node move)
      if (announceTimer.current) clearTimeout(announceTimer.current)
    }
  }, [gesture])

  // #862 — a pointer move / resize still open when the layer unmounts ends as a cancel (#410's rule: the app
  // never learned where the pointer was let go): origin back, nothing recorded, the gesture closed. The
  // listeners' effect below re-runs during a drag, so this one, run only at unmount, does it.
  const restoreRef = useRef(restoreGesture)
  useLayoutEffect(() => {
    restoreRef.current = restoreGesture
  })
  useEffect(
    () => () => {
      const d = dragRef.current
      if (!d || d.kind === 'draw') return
      dragRef.current = null
      if (d.raf !== null) cancelAnimationFrame(d.raf)
      restoreRef.current(d)
    },
    [],
  )

  useEffect(() => {
    const cancelRaf = (d: Extract<Drag, { kind: 'move' | 'resize' }>) => {
      if (d.raf !== null) cancelAnimationFrame(d.raf)
      d.raf = null
    }
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const p = flowPt(e)
      if (d.kind === 'draw') {
        setDraft(normaliseRect(d.start, p))
        return
      }
      // at most one store write per animation frame; the LAST pointer position wins
      d.last = p
      d.free = e.altKey
      if (d.raf === null) {
        d.raf = requestAnimationFrame(() => {
          d.raf = null
          if (dragRef.current === d && d.last) applyGesture(d, d.last)
        })
      }
    }
    /** issue #410 — give the strip / handle's capture back; `lostpointercapture`
     *  then finds no open gesture and does nothing */
    const releaseCapture = (d: Extract<Drag, { kind: 'move' | 'resize' }>) => {
      const c = d.capture
      if (!c) return
      try {
        if ((c.el as Element & { hasPointerCapture?: (id: number) => boolean }).hasPointerCapture?.(c.pointerId)) (c.el as Element & { releasePointerCapture: (id: number) => void }).releasePointerCapture(c.pointerId)
      } catch {
        /* already released */
      }
    }
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current
      dragRef.current = null
      if (!d) return
      if (d.kind === 'draw') {
        const rect = normaliseRect(d.start, flowPt(e))
        setDraft(null)
        if (frameIsCreatable(rect, zoom, nodes)) addFrame(rect)
        else disarmTool()
        return
      }
      cancelRaf(d)
      releaseCapture(d)
      d.free = e.altKey
      applyGesture(d, flowPt(e)) // the exact final Δ, whatever the last frame showed
      endLiveLayout()
      // commit iff the FINAL rect differs from the origin — a click, an unmoved
      // press, or an out-and-back gesture is a no-op: origin written back, no
      // entry, no promotion (never a sticky "moved" flag)
      const originRect = d.kind === 'move' ? d.origin.rect : d.orig
      if (rectEq(d.current, originRect)) {
        restoreGesture(d)
        return
      }
      swallowNextClick()
      // ONE entry for the whole gesture — the pre-gesture snapshot
      useGraphStore.getState().pushGestureEntry(d.snapshot)
      if (d.isAuto) {
        // §AF5 R5/R6 — a moved / resized auto frame PROMOTES, inside the same entry
        adoptFrameSilently(d.current, d.label)
        removeAuto(d.id)
        setAutoDraft(null)
      }
    }
    // Esc / pointercancel while a move / resize is in flight: put the origin
    // back, push nothing (D12). The draw tool has its own cancel below.
    // issue #410 (Lumi, 2026-10-30) — a focus loss (`blur`, the page hidden)
    // and a capture lost for any other reason take the SAME path: the app
    // never learns where the pointer was let go, so the origin comes back and
    // nothing is recorded. Each of these acts only on an OPEN gesture; after a
    // normal pointerup the `lostpointercapture` that follows finds none.
    const cancelOpen = (d: Extract<Drag, { kind: 'move' | 'resize' }>) => {
      dragRef.current = null
      cancelRaf(d)
      releaseCapture(d)
      restoreGesture(d)
      endLiveLayout()
    }
    const onCancel = (e: Event) => {
      const d = dragRef.current
      if (!d || d.kind === 'draw') return
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'visibilitychange' && document.visibilityState !== 'hidden') return
      // a lost capture cancels only when it is OURS: a capture was taken, and
      // the event's pointer and element are that capture's (Lumi's review of
      // #433: a capture lost by another element, or a drag whose capture
      // failed, must not end the frame drag)
      if (e.type === 'lostpointercapture' && (!d.capture || (e as PointerEvent).pointerId !== d.capture.pointerId || e.target !== d.capture.el)) return
      if (e.cancelable) e.preventDefault()
      cancelOpen(d)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('lostpointercapture', onCancel)
    window.addEventListener('keydown', onCancel)
    window.addEventListener('blur', onCancel)
    document.addEventListener('visibilitychange', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('lostpointercapture', onCancel)
      window.removeEventListener('keydown', onCancel)
      window.removeEventListener('blur', onCancel)
      document.removeEventListener('visibilitychange', onCancel)
    }
  }, [flowPt, zoom, nodes, addFrame, disarmTool, adoptFrameSilently, removeAuto, applyGesture, restoreGesture])

  // 4a Frame tool — draw on empty canvas
  useEffect(() => {
    if (!toolArmed) return
    const pane = document.querySelector('.react-flow__pane')
    if (!pane) return
    const onDown = (ev: Event) => {
      const start = flowPt(ev as PointerEvent)
      dragRef.current = { kind: 'draw', start }
      setDraft({ x: start.x, y: start.y, w: 0, h: 0 })
    }
    const onCancel = (e: Event) => {
      if ((e as KeyboardEvent).key && (e as KeyboardEvent).key !== 'Escape') return
      e.preventDefault()
      dragRef.current = null
      setDraft(null)
      disarmTool()
    }
    // #612 item 3 — a draw in flight whose pointer is lost with the window's focus or the
    // page hidden ends with no frame, as the move and resize gesture does (#410): the app never
    // learned where the pointer was let go. The tool stays armed for the next draw. MEASURED
    // before: the draft stayed and grew with moves made with no button held. The draw takes
    // no pointer capture, so a lost capture does not apply.
    const onLoss = (e: Event) => {
      if (e.type === 'visibilitychange' && document.visibilityState !== 'hidden') return
      if (dragRef.current?.kind !== 'draw') return
      dragRef.current = null
      setDraft(null)
    }
    pane.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onCancel)
    window.addEventListener('contextmenu', onCancel)
    window.addEventListener('blur', onLoss)
    document.addEventListener('visibilitychange', onLoss)
    return () => {
      pane.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onCancel)
      window.removeEventListener('contextmenu', onCancel)
      window.removeEventListener('blur', onLoss)
      document.removeEventListener('visibilitychange', onLoss)
    }
  }, [toolArmed, flowPt, disarmTool])

  // clear a stale selection (a selected frame that was dismissed / promoted /
  // re-suggested / cleared)
  useEffect(() => {
    if (selectedId === null) return
    const live = frames.some((f) => f.id === selectedId) || autoFrames.some((f) => f.id === selectedId)
    if (!live) selectFrame(null)
  }, [selectedId, frames, autoFrames, selectFrame])

  // §FC10 — the same for the properties popover, plus the edit gate: a frame
  // that was deleted / dismissed / cleared under it, or a canvas that just
  // became read-only (the lock, or a resize into the mobile layout), closes it.
  // D6 has no editing surface at all, so leaving it open would be one.
  useEffect(() => {
    if (propsId === null) return
    const live = frames.some((f) => f.id === propsId) || autoFrames.some((f) => f.id === propsId)
    if (!live || !editable) closeFrameProps()
  }, [propsId, frames, autoFrames, editable, closeFrameProps])

  const startChromeDrag =
    (kind: 'move' | 'resize', id: string, orig: FrameRect, isAuto: boolean, label = '') =>
    (e: React.PointerEvent) => {
      e.stopPropagation()
      e.preventDefault()
      // the modifier keep is the strip's alone (the move); the resize handle selects alone
      selectFrameAlone(id, kind === 'move' ? e : undefined)
      if (!editable) return // D6 — select only
      // #862 — one pointer gesture at a time: a second press (another finger or a pen) while a move or resize
      // is open would drop the first one's transaction unclosed, and Undo / Redo would stay held
      if (dragRef.current && dragRef.current.kind !== 'draw') return
      const G = useGraphStore.getState()
      const anchor = flowPt(e)
      const snapshot = G.captureGestureSnapshot()
      // issue #410 — the strip / handle captures the pointer (as RouteBends
      // does): the moves and the release keep coming to it outside the window,
      // and a capture lost for any other reason ends the gesture below
      let capture: { el: Element; pointerId: number } | undefined
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
        capture = { el: e.currentTarget, pointerId: e.pointerId }
      } catch {
        /* a pointer that cannot be captured: the window listeners still end the gesture */
      }
      if (kind === 'move') {
        const origin = captureMoveOrigin({
          frameId: id,
          rect: orig,
          isAuto,
          // frozen for the whole gesture (D5); issue #344 §DL3 — Ctrl / Command
          // (Alt now means a free move, as on nodes)
          frameOnly: e.ctrlKey || e.metaKey,
          anchor,
          frames: useFrameStore.getState().frames,
          nodes: G.nodes,
          edges: G.edges,
        })
        dragRef.current = { kind, id, isAuto, label, origin, snapshot, last: null, raf: null, current: orig, capture }
        // issue #344 §ER14.5 — a carried move re-routes only what it touches
        // until the pointer comes up
        beginLiveLayout()
      } else {
        dragRef.current = { kind, id, isAuto, label, anchor, orig, snapshot, last: null, raf: null, current: orig, capture }
      }
      if (isAuto) setAutoDraft({ id, rect: orig })
    }

  type RenderFrame = {
    id: string
    rect: FrameRect
    label: string
    ord: number
    auto: boolean
    color?: FrameColor
  }
  const manualRF: RenderFrame[] = frames.map((f) => ({
    id: f.id,
    rect: f.rect,
    label: f.label,
    ord: f.n,
    auto: false,
    color: f.color,
  }))
  // an auto frame is drawn, selected, moved, resized and promoted from its
  // SHOWN rect (autoFrameShown.ts) — what the user sees; its algorithm rect
  // (`rect`) stays in the store for the order and the label only
  const autoRF: RenderFrame[] = autoFrames.map((f) => ({
    id: f.id,
    rect: autoDraft && autoDraft.id === f.id ? autoDraft.rect : f.shown,
    label: f.label,
    ord: f.area,
    auto: true,
  }))
  // paint order: auto BEHIND manual (§AF5 R2)
  const ordered = [...autoRF, ...manualRF]

  // where each title chip stands, and its box (flow px). A chip answers the
  // pointer where it is SEEN: a frame drawn later — whose edge strip is above
  // the chip — has that strip cut where it would lie over it, as by a name
  // (2026-10-22: a suggested frame's shown rect put its chip on a saved
  // frame's left strip, and a click on the title selected the other frame)
  const chipPlaceOf = (rf: RenderFrame) =>
    placeBlockers.length && chipSizes[rf.id] ? placeChip(rf.rect, chipSizes[rf.id], placeBlockers) : CHIP_HOME
  const chipBoxes: { id: string; box: Box }[] = outsideNames
    ? ordered.flatMap((rf) => {
        const s = chipSizes[rf.id]
        if (!s) return []
        const p = chipPlaceOf(rf)
        // + 1 px all round: the reported size is the chip's whole-px offset
        // size, up to 1 px short of what it draws
        return [{ id: rf.id, box: { x: rf.rect.x + p.x - 1, y: (p.inside ? rf.rect.y : rf.rect.y - s.h) - 1, w: s.w + 2, h: s.h + 2 } }]
      })
    : []
  // only the chips of frames painted BEFORE this one: a later frame's chip is
  // above this frame's strip already
  const stripBlockersOf = (rf: RenderFrame): readonly Box[] => {
    const at = ordered.indexOf(rf)
    const below = chipBoxes.filter((c) => ordered.findIndex((o) => o.id === c.id) < at).map((c) => c.box)
    return below.length ? [...stripBlockers, ...below] : stripBlockers
  }

  /** what the title READS when the frame carries no label of its own */
  const defaultNameFor = (rf: RenderFrame) =>
    t(rf.auto ? 'canvas.frame.areaName' : 'canvas.frame.defaultName', { n: rf.ord })
  /** §FC10 — the frame whose properties popover is open, if it is still here */
  const propsRF = propsId === null ? null : (ordered.find((f) => f.id === propsId) ?? null)

  const commitLabel = (rf: RenderFrame, v: string) => {
    if (rf.auto) {
      // any rename commit promotes (§AF5 R5); default fallback = empty label
      const def = t('canvas.frame.areaName', { n: rf.ord })
      adoptFrame(rf.rect, v === def ? '' : v)
      removeAuto(rf.id)
    } else {
      const def = t('canvas.frame.defaultName', { n: rf.ord })
      renameFrame(rf.id, v === def ? '' : v)
    }
  }

  // §FC5 — pick an accent (or `null` for neutral). On a MANUAL frame it just
  // sets the colour. On an AUTO frame, picking an accent PROMOTES it (§AF5 R5);
  // picking neutral is a no-op — the frame stays auto (§AF5 R6).
  const pickColor = (rf: RenderFrame, color: FrameColor | null) => {
    if (rf.auto) {
      if (color === null) return
      const promoted = adoptFrame(rf.rect, rf.label, color)
      removeAuto(rf.id)
      // §FC10 — a promotion swaps the frame's identity underneath an OPEN
      // popover. Re-point it at the new id rather than letting the stale-id
      // effect above close it: from the user's side nothing happened except
      // that the colour took.
      if (propsId === rf.id) openFrameProps(promoted)
    } else {
      setFrameColor(rf.id, color)
    }
  }

  return (
    <>
      {/* §LGR6.6 — one polite region for every frame gesture, and the three
          shared descriptions the containers point at. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-frame-announce>
        {announcement}
      </div>
      <div className="sr-only" aria-hidden="true">
        <span id={DESC_ID}>{t('canvas.frame.a11y.desc')}</span>
        <span id={DESC_SELECTED_ID}>{t('canvas.frame.a11y.descSelected')}</span>
        <span id={DESC_READONLY_ID}>{t('canvas.frame.a11y.descReadonly')}</span>
      </div>

      {/* BEHIND — visual only, below the pane, never hit-testable */}
      <svg className="lgr-frame-back" aria-hidden="true">
        <g transform={`translate(${tx} ${ty}) scale(${zoom})`}>
          {ordered.map((rf) => (
            <rect
              key={rf.id}
              className={`lgr-frame__fill${rf.auto ? ' lgr-frame__fill--auto' : ''}${rf.id === selectedId ? ' is-selected' : ''}`}
              data-color={rf.color ?? undefined}
              x={rf.rect.x}
              y={rf.rect.y}
              width={rf.rect.w}
              height={rf.rect.h}
              rx={6}
            />
          ))}
          {draft ? (
            <rect
              className="lgr-frame__fill lgr-frame__fill--draft"
              x={draft.x}
              y={draft.y}
              width={draft.w}
              height={draft.h}
              rx={6}
            />
          ) : null}
        </g>
      </svg>

      {/* CHROME — interactive parts only, on top of the nodes */}
      <ViewportPortal>
        {ordered.map((rf) => {
          const sel = rf.id === selectedId
          // §AF-INV-7 — a mobile auto frame has no hit-test surface at all
          const selectable = !(rf.auto && isMobile)
          // D6 — anything that changes saved state needs an editable canvas
          const canEdit = editable
          const def = rf.auto
            ? t('canvas.frame.areaName', { n: rf.ord })
            : t('canvas.frame.defaultName', { n: rf.ord })
          // §LGR6.6 — the accessible name carries what the frame holds right
          // now. Derived, never stored (R5-D3), exactly like the drag's own
          // membership rule.
          const held = moveTargets(rf.rect, rf.id, frames, nodes, edges).nodeIds.length
          return (
            <div
              key={rf.id}
              className={`lgr-frame${rf.auto ? ' lgr-frame--auto' : ''}${sel ? ' is-selected' : ''}`}
              data-color={rf.color ?? undefined}
              // the canvas text layer marks the frame whose name it draws (CanvasTextLayer)
              data-frame-id={rf.id}
              style={{ transform: `translate(${rf.rect.x}px, ${rf.rect.y}px)`, width: rf.rect.w, height: rf.rect.h }}
              // the focus unit. Present on a locked / mobile canvas too — role,
              // name, focus and selection are the read-only minimum; only the
              // editing paths below are gated (D6 / §LGR6.6).
              {...(selectable ? { tabIndex: 0 } : {})}
              role="group"
              aria-roledescription={t(rf.auto ? 'canvas.frame.a11y.roledescriptionAuto' : 'canvas.frame.a11y.roledescription')}
              aria-label={t('canvas.frame.a11y.name', { label: rf.label || def, n: held })}
              aria-describedby={!canEdit ? DESC_READONLY_ID : sel ? DESC_SELECTED_ID : DESC_ID}
              onKeyDown={(e) => {
                // only the container's own keys — an Enter on the label button
                // or a swatch must reach that control, not be swallowed here
                if (e.target !== e.currentTarget) return
                if (e.key === 'Escape') {
                  if (keyRef.current) {
                    e.preventDefault()
                    e.stopPropagation()
                    gesture().end('cancel') // origin back, no entry, no promotion
                    return
                  }
                  if (sel) {
                    e.preventDefault()
                    selectFrame(null)
                  }
                  return
                }
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  selectFrameAlone(rf.id) // the keyboard click: alone, whatever is held
                  return
                }
                if (!ARROWS[e.key]) return
                if (!canEdit || !sel) return
                pressArrow('move', rf, rf.label || def, e)
              }}
              onBlur={(e) => {
                // focus left the frame entirely (not just moved to its own
                // chrome): settle any open transaction
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                if (keyRef.current && keyRef.current.id === rf.id) gesture().end('blur')
              }}
            >
              {selectable
                ? (['top', 'right', 'bottom', 'left'] as const).flatMap((side) =>
                    // the strip in pieces: the parts of the border no outside
                    // name, bridge or other frame's title covers (one whole
                    // piece without any)
                    freeSpans(rf.rect, side, stripBlockersOf(rf)).map((span, i) => (
                      <div
                        key={`${side}:${i}`}
                        className={`lgr-frame__edge-hit lgr-frame__edge-hit--${side}`}
                        aria-hidden="true"
                        style={
                          side === 'top' || side === 'bottom'
                            ? { left: span.start, width: span.len, right: 'auto' }
                            : { top: span.start, height: span.len, bottom: 'auto' }
                        }
                        onPointerDown={startChromeDrag('move', rf.id, rf.rect, rf.auto, rf.label)}
                        onClick={(e) => {
                          e.stopPropagation()
                          selectFrameAlone(rf.id, e)
                        }}
                      />
                    )),
                  )
                : null}

              <FrameLabel
                def={def}
                label={rf.label}
                editable={canEdit}
                selected={sel}
                open={propsId === rf.id}
                buttonRef={propsId === rf.id ? setPropsAnchor : undefined}
                place={chipPlaceOf(rf)}
                maxW={rf.rect.w}
                frameId={rf.id}
                onSize={onChipSize}
                onOpen={() => {
                  selectFrameAlone(rf.id)
                  if (propsId === rf.id) closeFrameProps()
                  else openFrameProps(rf.id)
                }}
              />

              {sel && canEdit ? (
                <>
                  <button
                    type="button"
                    className="lgr-frame__del"
                    aria-label={rf.auto ? t('canvas.frame.dismiss') : t('canvas.frame.delete')}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (rf.auto) dismissAuto(rf.id)
                      else removeFrame(rf.id)
                    }}
                  >
                    <Icon name="close" />
                  </button>
                  <button
                    type="button"
                    className="lgr-frame__resize"
                    // frameChrome.ts — the handle moves off an outside name /
                    // bridge / body across the corner (left along the bottom
                    // border, else up the right one); the resize gesture is
                    // delta-based, so it still resizes the same corner. A
                    // placement that found no room is recorded on the element.
                    {...(() => {
                      const hp = placeBlockers.length ? placeHandle(rf.rect, placeBlockers) : HANDLE_HOME
                      return {
                        style: hp.dx || hp.dy ? { right: -6 - hp.dx, bottom: -6 - hp.dy } : undefined,
                        'data-placement': hp.placed ? undefined : 'collides',
                      }
                    })()}
                    aria-label={t('canvas.frame.a11y.resize', {
                      label: rf.label || def,
                      w: Math.round(rf.rect.w),
                      h: Math.round(rf.rect.h),
                    })}
                    onPointerDown={startChromeDrag('resize', rf.id, rf.rect, rf.auto, rf.label)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && keyRef.current) {
                        e.preventDefault()
                        e.stopPropagation()
                        gesture().end('cancel')
                        return
                      }
                      if (!ARROWS[e.key]) return
                      pressArrow('resize', rf, rf.label || def, e)
                    }}
                    onBlur={() => {
                      if (keyRef.current && keyRef.current.id === rf.id && keyRef.current.kind === 'resize') gesture().end('blur')
                    }}
                  />
                </>
              ) : null}
            </div>
          )
        })}
      </ViewportPortal>

      {/* §FC10 — the properties popover. OUTSIDE <ViewportPortal> on purpose:
          it portals to `document.body` and is placed in SCREEN space from the
          title's measured rect, so neither the canvas transform nor the frame's
          own size can push it out of reach. */}
      {propsRF && editable ? (
        <FramePropsPopover
          key={propsRF.id}
          anchorRef={propsAnchorRef}
          name={propsRF.label}
          label={propsRF.label || defaultNameFor(propsRF)}
          color={propsRF.color ?? null}
          onCommitName={(v) => commitLabel(propsRF, v)}
          onPickColor={(c) => pickColor(propsRF, c)}
          onClose={({ focusAnchor }) => {
            const anchor = propsAnchorRef.current
            closeFrameProps()
            if (focusAnchor) anchor?.focus()
          }}
        />
      ) : null}

      {/* docs/canvas-text-layer.md — at low zoom, each zone's name (the title
          its chip shows) and the selected node's name, on a layer that takes
          no clicks */}
      <CanvasTextLayer
        zones={ordered.map((rf) => ({
          id: rf.id,
          text: rf.label || t(rf.auto ? 'canvas.frame.areaName' : 'canvas.frame.defaultName', { n: rf.ord }),
          rect: rf.rect,
        }))}
      />
    </>
  )
}

/** the top-left caption chip. Empty ⇒ the locale default (`Group N` manual /
 *  `Area N` auto — passed in as `def`). */
function FrameLabel({
  def,
  label,
  editable,
  selected,
  open,
  buttonRef,
  place,
  maxW,
  frameId,
  onSize,
  onOpen,
}: {
  def: string
  label: string
  editable: boolean
  /** node structure (frameChrome.ts `placeChip`) — where the chip stands:
   *  `x` from the frame's left edge, `inside` = hanging just inside the top
   *  border instead of standing on it; `placed` false = no clear place was
   *  found and the chip stands at home over something (recorded on the
   *  element as `data-placement="collides"`). */
  place: { x: number; inside: boolean; placed: boolean }
  /** the frame's width: the chip never grows past the frame's right edge */
  maxW: number
  /** the frame the chip belongs to */
  frameId: string
  /** reports the chip's rendered size (flow px) for `frameId` so it can be placed; a
   *  stable function, so the callback ref below is not made again on every render */
  onSize: (id: string, w: number, h: number) => void
  /** §LGR6.6 — the container is the frame's single tab stop; the label joins
   *  the tab order only once the frame is selected, next to ✕ and the resize
   *  handle, so the keyboard rename path is kept without a duplicate stop on
   *  every frame. */
  selected: boolean
  /** §FC10 — this frame's properties popover is the one currently open */
  open: boolean
  /** set only on the OPEN frame: the popover anchors to (and returns focus to)
   *  this element, which the chip hands to it (null when it goes) */
  buttonRef?: RefCallback<HTMLButtonElement>
  onOpen: () => void
}) {
  // docs/localization.md §L9.3 — the chip shows EITHER the name the user typed
  // or a localized default, and those read differently: a user's own text takes
  // its own direction, a localized default takes the reader's. The canvas is
  // pinned ltr, so neither can be reached by inheriting.
  //
  // `showsUserLabel` is the SAME boolean the render branches on. Writing the
  // condition twice is how the two drift: the text would come from one branch
  // and the direction from another, and nothing would catch it.
  const uiDir = useLocaleDirection()
  const showsUserLabel = Boolean(label)
  const chipText = showsUserLabel ? label : def
  const chipDir = showsUserLabel ? 'auto' : uiDir

  // the chip measures itself (offset size = flow px inside the viewport
  // transform) and reports every change. The callback ref runs in the commit, before
  // this component's effects, so it calls the reporter it was made with, never one kept
  // in a ref (#625 item 5, refs); the reporter and the frame id do not change, so the
  // observer is still attached once per element
  const roRef = useRef<ResizeObserver | null>(null)
  const measure = useCallback(
    (el: HTMLElement | null) => {
      buttonRef?.(el as HTMLButtonElement | null)
      roRef.current?.disconnect()
      roRef.current = null
      if (!el) return
      const report = () => onSize(frameId, el.offsetWidth, el.offsetHeight)
      report()
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(report)
        ro.observe(el)
        roRef.current = ro
      }
    },
    [buttonRef, frameId, onSize],
  )
  const placeStyle = { left: place.x, maxWidth: Math.max(0, maxW - place.x) }
  const placeClass = `${place.inside ? ' is-inside' : ''}${place.placed ? '' : ' is-colliding'}`
  const placeData = place.placed ? undefined : 'collides'

  // §AF-INV-7 / D6 — a non-editable label (a mobile auto frame, or any frame
  // on a locked / mobile canvas) is a plain span: no popover, no rename, no
  // colour. Unchanged by §FC10.
  if (!editable) {
    return (
      <span ref={measure} className={`lgr-frame__label lgr-frame__label--static${placeClass}`} style={placeStyle} data-placement={placeData} dir={chipDir}>
        {chipText}
      </span>
    )
  }

  // §FC10 — the chip is now a disclosure for the properties popover rather than
  // an inline text box. It STAYS in place while the popover is open (it is the
  // anchor), so the frame's chrome never reflows on open.
  return (
    <button
      ref={measure}
      type="button"
      className={`lgr-frame__label${open ? ' is-open' : ''}${placeClass}`}
      style={placeStyle}
      data-placement={placeData}
      tabIndex={selected ? 0 : -1}
      aria-haspopup="dialog"
      aria-expanded={open}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      dir={chipDir}
    >
      {chipText}
    </button>
  )
}

export { FRAME_MIN_SCREEN_PX }
