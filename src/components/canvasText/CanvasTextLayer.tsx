// docs/canvas-text-layer.md — the canvas text layer: at low zoom, where the
// canvas's own text is under 8 px on screen, each zone's name and the ONE
// selected node's name are drawn at 12 px on a layer above the canvas that
// takes no clicks (`pointer-events: none`), clipped to the pane. The places
// come from `textPlacement.ts`; they are kept between draws.
//
// Geometry is read from the rendered canvas only when it changes (a node or a
// line moved, a route settled, a node appeared — `geometryNeed.ts`), converted
// to WORLD coordinates and kept; a pan or a zoom only transforms it. A line's
// colour or activity tint is not a change. During a node drag the lines are
// not read again: every line keeps the points it had, and they are read after
// the drop. A read that was not whole when the drag began goes on through it.
//
// The lines are read over SEVERAL FRAMES (§CTL5): in one frame the layer
// samples for at most READ_BUDGET_MS, a long line is itself cut where the
// budget ends, and the rest goes on in the frames after. Until every line has
// been read the lines are not known, so a name's NEW place waits for that as
// it waits for the routes; a kept place is shown throughout.

import { useEffect, useRef } from 'react'
import { useStoreApi } from '@xyflow/react'
import { useGraphStore } from '../../store/graphStore'
import { routeDiagnostics, useRouteInputs } from '../../store/routeMap'
import type { FrameRect } from '../../store/frameStore'
import { DRAW, LINES, NODES, needOf, nodesMoved, type Need } from './geometryNeed'
import { firstWaitEnd, linesKnownFor, nextHolds, waitedOut, type Holds } from './holdTimers'
import { nodeDirs, nodeOnLayer, placeNode, placeZone, TEXT_SHOW_PX, ZONE_TEXT_PX, zoneOnLayer, type Box, type NodeSlot, type Obstacles, type ZoneSlot } from './textPlacement'

export type LayerZone = { id: string; text: string; rect: FrameRect }

type NodeGeom = { sym: Box; body: Box; name: string }
type Geometry = { nodes: Map<string, NodeGeom>; pts: Float32Array; edgeCount: number; linesRead: boolean }
/** one line's sampled points in world coordinates, and what they were sampled from (`d` + the path's own transform) */
type LineSample = { key: string; pts: Float32Array }

/** world px between two sampled points of a line */
const LINE_STEP = 3
/** the longest the layer samples lines in one frame, ms. One read of every line
 *  of the MMO was a 0.9 s frame (#554); with this it is about ninety frames of
 *  at most this long (measured 2026-11-15) */
export const READ_BUDGET_MS = 16
/** the same while a name is held back waiting for the lines: the read ends
 *  sooner, so the name shows no later than it did with one long read (with
 *  16 ms it was up to 70 ms later, with 8 ms 0.4 s later; measured 2026-11-15) */
export const READ_BUDGET_HELD_MS = 40
/** how many points are sampled between two looks at the clock */
const CLOCK_EVERY = 16
// the 1.5 s wait (SETTLE_WAIT_MS) and its per-name starts: ./holdTimers.ts

/** the class FrameLayer's chip takes while its name is on the layer: its text
 *  is hidden, its click target stays (index.css) */
export const LAYER_NAMED_CLASS = 'is-layer-named'

/** every re-choice of a kept place, with when it happened, for the browser tests (dev builds only) */
type Rechoice = { t: number; kind: 'zone' | 'node'; text: string; reason: string }
const log = (r: Omit<Rechoice, 't'>) => {
  if (!import.meta.env.DEV) return
  const w = window as unknown as { __canvasTextRechoices?: Rechoice[] }
  ;(w.__canvasTextRechoices ??= []).push({ t: Math.round(performance.now()), ...r })
}
/** every read of the geometry, for the browser tests (dev builds only): how long it took, whether
 *  it read lines, how many it sampled (a line read part of the way counts when it is whole),
 *  how many it left for the next frame, and the budget it had */
export type ReadRecord = { t: number; ms: number; lines: boolean; sampled: number; left: number; budget: number; points: number }
const logRead = (r: ReadRecord) => {
  if (!import.meta.env.DEV) return
  const w = window as unknown as { __canvasTextReads?: ReadRecord[] }
  ;(w.__canvasTextReads ??= []).push(r)
}
/** marks a chip re-chosen in this draw, with its reason (read by the browser tests) */
const markRechosen = (c: HTMLElement, reason: string) => {
  if (reason) { c.dataset.rechosen = '1'; c.dataset.reason = reason } else { delete c.dataset.rechosen; delete c.dataset.reason }
}
/** #961 — the same side of the same node's name: its direction `k` and distance `g`. `placeNode` builds a
 *  new object for a side it chooses again (with no free side, the fallback, at every draw), and that is
 *  not a new side: compared as objects it was held back, with a new wait each time, for as long as the
 *  routes were not settled */
const sameNodeSide = (a: NodeSlot | null, b: NodeSlot | null) => a === b || (!!a && !!b && a.id === b.id && a.k === b.k && a.g === b.g)

export function CanvasTextLayer({ zones }: { zones: LayerZone[] }) {
  const store = useStoreApi()
  const layerRef = useRef<HTMLDivElement>(null)
  const zonesRef = useRef(zones)
  const scheduleRef = useRef<(need: Need) => void>(() => {})

  useEffect(() => {
    zonesRef.current = zones
    scheduleRef.current(DRAW)
  }, [zones])

  useEffect(() => {
    const layer = layerRef.current
    const root = layer?.parentElement // the `.react-flow` element
    if (!layer || !root) return
    const zoneSlots = new Map<string, ZoneSlot>()
    let nodeSlot: NodeSlot | null = null
    let geom: Geometry = { nodes: new Map(), pts: new Float32Array(0), edgeCount: 0, linesRead: false }
    // each line's sampled world points, with the path and transform they were sampled from
    let lineCache = new Map<SVGGeometryElement, LineSample>()
    const sizes = new Map<string, { w: number; h: number }>()
    const chips = new Map<string, HTMLDivElement>()
    let raf = 0
    // what the next frame reads before it draws (the highest asked for since the last read)
    let want: Need = LINES
    let wasDragging = false
    // each name held back as provisional, with when IT was first held back (§CTL3: its own 1.5 s; #679:
    // this was one start for the whole layer), and the timer that ends the first wait
    let holds: Holds = new Map()
    let settleTimer = 0
    // a read of the lines that did not fit one frame: how many lines it left for
    // the next (0: the lines read are whole), and the line it stopped inside
    let linesLeft = 0
    let partial: { el: SVGGeometryElement; key: string; out: number[]; s: number } | null = null

    // #946 — a place taken when a name's wait ended before the lines were known (the routes not
    // settled, or the lines still being read) is TENTATIVE: shown there, and chosen again, once, when
    // the routes have settled and the lines are read whole. The zone names' keys (zone id | text),
    // and whether the selected name's side is
    const tentativeZones = new Set<string>()
    let tentative = false

    const dragging = () => useGraphStore.getState().nodes.some((n) => n.dragging)
    /** the ids of the lines a drag is moving: the ones with an end on a dragged node */
    const movingLines = (): Set<string> => {
      const g = useGraphStore.getState()
      const moved = new Set<string>()
      for (const n of g.nodes) if (n.dragging) moved.add(n.id)
      const ids = new Set<string>()
      for (const e of g.edges) if (moved.has(e.source) || moved.has(e.target)) ids.add(e.id)
      return ids
    }

    /** the lines' points as one array, from the lines read so far */
    const joinLines = (): Float32Array => {
      let total = 0
      for (const line of lineCache.values()) total += line.pts.length
      const pts = new Float32Array(total)
      let at = 0
      for (const line of lineCache.values()) { pts.set(line.pts, at); at += line.pts.length }
      return pts
    }

    /** `drag`: a node drag is under way. A read of the lines that was not whole
     *  goes on through it for the lines the drag does not move. A line it does
     *  move is not sampled: it keeps the points it had (as every line does
     *  through a drag), or none if it had not been read yet, and is read after
     *  the drop. Its path changes with every frame of the drag, so a read of it
     *  could be neither cut at the budget nor kept. */
    const readGeometry = (withLines: boolean, drag = false) => {
      const readStart = performance.now()
      const budget = holds.size > 0 ? READ_BUDGET_HELD_MS : READ_BUDGET_MS
      // while a name waits, sampling also stops where the first wait ends: the
      // frame that shows that name comes next, and must not be late for this read
      const waitEnds = firstWaitEnd(holds) ?? 0
      const until = waitEnds > readStart ? Math.min(readStart + budget, waitEnds) : readStart + budget
      let sampled = 0
      const [tx, ty, z] = store.getState().transform
      const o = root.getBoundingClientRect()
      const toWorld = (r: DOMRect): Box => ({ x: (r.left - o.left - tx) / z, y: (r.top - o.top - ty) / z, w: r.width / z, h: r.height / z })
      const nodes = new Map<string, NodeGeom>()
      for (const el of root.querySelectorAll<HTMLElement>('.react-flow__node')) {
        const id = el.dataset.id
        if (!id) continue
        const sym = (el.querySelector('.nodef__stroke') ?? el).getBoundingClientRect()
        const body = (el.querySelector('.nodef') ?? el).getBoundingClientRect()
        nodes.set(id, { sym: toWorld(sym), body: toWorld(body), name: (el.querySelector('.nodef__name')?.textContent ?? '').trim() })
      }
      const paths = root.querySelectorAll<SVGGeometryElement>('.react-flow__edge-path')
      let pts = geom.pts
      if (withLines) {
        // a line whose path (`d`) and own transform are what they were keeps its
        // world points; only a changed or a new line is sampled again (#554).
        // Sampling stops where this frame's budget ends: the lines not reached
        // are counted (`left`) and read in the frames after, and a line cut
        // part of the way (`partial`) goes on from where it stopped, as long
        // as its path is what it was. The points are world points, so a pan or
        // a zoom between two frames changes nothing in them.
        const next = new Map<SVGGeometryElement, LineSample>()
        const moving = drag ? movingLines() : null
        let left = 0
        // every read samples something: where the boxes above have already taken
        // the budget (a large document, a slow machine), one stretch of a line
        // is still read, or the read would never end
        let begun = false
        for (const p of paths) {
          let line = lineCache.get(p)
          // a line the drag is moving keeps the points it had, or none
          if (moving !== null && moving.has(p.closest('.react-flow__edge')?.getAttribute('data-id') ?? '')) {
            if (line) next.set(p, line)
            continue
          }
          const local = p.getCTM()
          const key = `${p.getAttribute('d') ?? ''}|${local ? `${local.a},${local.b},${local.c},${local.d},${local.e},${local.f}` : ''}`
          if (!line || line.key !== key) {
            if (begun && performance.now() > until) { left++; continue }
            begun = true
            let n = 0
            try { n = p.getTotalLength() } catch { continue }
            const m = p.getScreenCTM()
            if (!m || !n) continue
            const resume = partial && partial.el === p && partial.key === key ? partial : null
            const out: number[] = resume ? resume.out : []
            let s = resume ? resume.s : 0
            let cut = false
            for (let k = 0; s <= n; s += LINE_STEP, k++) {
              if (k % CLOCK_EVERY === CLOCK_EVERY - 1 && performance.now() > until) { cut = true; break }
              const q = p.getPointAtLength(s)
              out.push((m.a * q.x + m.c * q.y + m.e - o.left - tx) / z, (m.b * q.x + m.d * q.y + m.f - o.top - ty) / z)
            }
            if (cut) { partial = { el: p, key, out, s }; left++; continue }
            if (resume) partial = null
            line = { key, pts: Float32Array.from(out) }
            sampled++
          }
          next.set(p, line)
        }
        lineCache = next
        linesLeft = left
        // the points are put together once the read is whole; until then the
        // ones of the last whole read stand (none, the first time)
        if (left === 0) { partial = null; pts = joinLines() }
      }
      // a read that left lines for the next frame leaves the lines unknown until it is whole
      geom = { nodes, pts, edgeCount: paths.length, linesRead: withLines ? linesLeft === 0 : geom.linesRead && linesLeft === 0 }
      logRead({ t: Math.round(readStart), ms: Math.round((performance.now() - readStart) * 10) / 10, lines: withLines, sampled, left: withLines ? linesLeft : 0, budget, points: geom.pts.length / 2 })
    }

    // a chip element per label, reused between draws
    const chip = (key: string, kind: 'zone' | 'node', text: string): HTMLDivElement => {
      let c = chips.get(key)
      if (!c) {
        c = document.createElement('div')
        c.className = 'canvas-text__chip'
        c.dataset.kind = kind
        c.setAttribute('dir', 'auto')
        layer.append(c)
        chips.set(key, c)
      }
      if (c.textContent !== text) c.textContent = text
      return c
    }
    // its natural size, measured once per text, kind and language (the font differs by language)
    const sizeOf = (c: HTMLDivElement, kind: string, text: string) => {
      const k = `${kind}|${document.documentElement.lang}|${text}`
      let s = sizes.get(k)
      if (!s) {
        // measured at the layer's top-left, unconstrained by its position (an
        // absolutely placed box near the right edge shrinks to the room left),
        // and rounded UP: a fractional text width cut to whole px is what puts
        // an ellipsis on a name that fits
        Object.assign(c.style, { left: '0px', top: '0px', width: '', height: '', maxWidth: kind === 'zone' ? 'none' : '', visibility: 'hidden' })
        const r = c.getBoundingClientRect()
        s = { w: Math.ceil(r.width) + 1, h: Math.ceil(r.height) }
        sizes.set(k, s)
      }
      return s
    }

    const draw = () => {
      const st = store.getState()
      const [tx, ty, z] = st.transform
      const pane: Box = { x: 0, y: 0, w: st.width, h: st.height }
      const toScreen = (b: Box): Box => ({ x: b.x * z + tx, y: b.y * z + ty, w: b.w * z, h: b.h * z })
      const drag = dragging()
      const nodes = [...geom.nodes.values()].map((g) => toScreen(g.sym))
      let screenPts: Float32Array | null = null
      const o: Obstacles = {
        pane,
        nodes,
        get pts() {
          if (!screenPts) {
            screenPts = new Float32Array(geom.pts.length)
            for (let i = 0; i + 1 < geom.pts.length; i += 2) { screenPts[i] = geom.pts[i] * z + tx; screenPts[i + 1] = geom.pts[i + 1] * z + ty }
          }
          return screenPts
        },
        placed: [],
      }
      // The lines are KNOWN once read after the routes settled: no routed line
      // still waiting for its first route (`busy`) and no full generation
      // running (`pending`). A document opens with its routes drawn over several
      // slices; a NEW place chosen before that is provisional — not kept, and
      // not shown, so a name appears once, at its final place, instead of
      // standing somewhere first and jumping. A kept place that still holds is
      // shown throughout. A name held back for SETTLE_WAIT_MS (the routes slow,
      // or failing) is shown with the lines read so far, so a name is never
      // hidden for good. During a drag the routes are not waited for (they are
      // being moved), but the READ is: a drag begun while the lines were still
      // being read chose a new side against none of them (measured 2026-11-15:
      // 3 of 24 such drags had the name on another side than with one whole
      // read), so a new side waits for the read here too, up to the same 1.5 s.
      const now = performance.now()
      const settledNow = !useRouteInputs.getState().busy && !routeDiagnostics().pending
      // #679 — whether a name may take a NEW place now, decided per name: its OWN wait over (§CTL3), or
      // the routes settled and the lines read whole. A name whose wait is over is placed against the
      // lines read so far (`frame` joins them first); the others still wait for theirs
      const linesKnownOf = (key: string) =>
        linesKnownFor({ waitedOut: waitedOut(holds, key, now), settled: settledNow, drag, readWhole: geom.linesRead, noLines: geom.edgeCount === 0 })
      // #946 — the lines known without any wait having ended: a place taken while this is false (its
      // wait over) is tentative. During a drag the routes are not waited for, only the read (§CTL4)
      const wholeKnown = linesKnownFor({ waitedOut: false, settled: settledNow, drag, readWhole: geom.linesRead && linesLeft === 0, noLines: geom.edgeCount === 0 })
      const heldNow: string[] = []
      const seen = new Set<string>()
      // KEYBOARD focus on a zone: on its own chip (a solid ring on the name) or
      // on the zone itself (a dashed ring on the name) — the name the reader
      // sees shows which; the layer itself never takes focus
      const ae = document.activeElement as HTMLElement | null
      const focusedChip = ae?.matches('.lgr-frame__label:focus-visible') ? (ae.closest<HTMLElement>('.lgr-frame')?.dataset.frameId ?? null) : null
      const focusedZone = ae?.matches('.lgr-frame:focus-visible') ? (ae.dataset.frameId ?? null) : null

      // zone names first
      for (const zn of zonesRef.current) {
        const rect = toScreen(zn.rect)
        const frameEl = root.querySelector(`.lgr-frame[data-frame-id="${CSS.escape(zn.id)}"]`)
        const show = !!zn.text && zoneOnLayer(z, rect, pane)
        if (!show) { frameEl?.classList.remove(LAYER_NAMED_CLASS); continue }
        const key = `zone|${zn.id}`
        const c = chip(key, 'zone', zn.text)
        const nat = sizeOf(c, 'zone', zn.text)
        const w = Math.min(nat.w, Math.max(40, rect.w)), h = nat.h
        const slotKey = zn.id + '|' + zn.text
        let kept = zoneSlots.get(slotKey) ?? null
        // #946 — a tentative place is chosen again, once, against every line: not during a drag (no
        // zone name moves for a drag, §CTL3), and the same place again keeps the name where it is
        let rechosenLines = false
        let p: ReturnType<typeof placeZone>
        if (kept && tentativeZones.has(slotKey) && wholeKnown && !drag) {
          tentativeZones.delete(slotKey)
          const again = placeZone(rect, w, h, null, o, drag)
          if (again.slot.row === kept.row && again.slot.frac === kept.frac) p = placeZone(rect, w, h, kept, o, drag)
          else { p = again; kept = again.slot; zoneSlots.set(slotKey, again.slot); rechosenLines = true; log({ kind: 'zone', text: zn.text, reason: 'lines' }) }
        } else p = placeZone(rect, w, h, kept, o, drag)
        // the name is the zone with its text: a renamed zone is a new name, with a wait of its own
        const holdKey = `zone|${zn.id}|${zn.text}`
        const linesKnown = linesKnownOf(holdKey)
        const provisional = p.slot !== kept && !linesKnown
        if (provisional) heldNow.push(holdKey)
        if (p.slot !== kept && linesKnown) {
          zoneSlots.set(slotKey, p.slot)
          if (p.rechosen) log({ kind: 'zone', text: zn.text, reason: p.rechosen })
          // a new place taken because the wait ended, the lines not yet known (#946)
          if (wholeKnown) tentativeZones.delete(slotKey)
          else tentativeZones.add(slotKey)
        }
        c.toggleAttribute('data-tentative', !provisional && tentativeZones.has(slotKey))
        // the zone's own chip shows nothing only while the layer's name is shown
        frameEl?.classList.toggle(LAYER_NAMED_CLASS, !provisional)
        Object.assign(c.style, { left: `${p.at.x}px`, top: `${p.at.y}px`, width: `${w}px`, maxWidth: `${w}px`, height: `${h}px`, visibility: provisional ? 'hidden' : '' })
        if (provisional) c.dataset.hidden = 'provisional'
        else delete c.dataset.hidden
        const focus = provisional ? '' : zn.id === focusedChip ? 'chip' : zn.id === focusedZone ? 'zone' : ''
        if (focus) c.dataset.focus = focus
        else delete c.dataset.focus
        c.dataset.row = String(p.slot.row)
        c.dataset.frac = p.slot.frac.toFixed(3)
        c.toggleAttribute('data-fallback', p.fallback)
        markRechosen(c, provisional ? '' : rechosenLines ? 'lines' : p.rechosen)
        if (!provisional) o.placed.push(p.at)
        seen.add(key)
      }

      // the ONE selected node's name
      const selected = useGraphStore.getState().nodes.filter((n) => n.selected)
      const g = selected.length === 1 ? geom.nodes.get(selected[0].id) : undefined
      if (g && g.name && nodeOnLayer(z)) {
        const id = selected[0].id
        const key = 'node'
        const c = chip(key, 'node', g.name)
        const s = sizeOf(c, 'node', g.name)
        const own = toScreen(g.sym)
        // the selection ring's outer edge on screen (index.css `.nodef__sel`: band max(2z, 1.5), gap max(2.5z, 0.75))
        const ringOut = Math.max(2.5 * z, 0.75) + Math.max(2 * z, 1.5)
        const ring: Box = { x: own.x - ringOut, y: own.y - ringOut, w: own.w + 2 * ringOut, h: own.h + 2 * ringOut }
        const holdKey = `node|${id}`
        const linesKnown = linesKnownOf(holdKey)
        // a side taken when the wait ended before the lines were known (#946: the routes not settled,
        // or the lines still being read) was chosen against the lines read so far: now that they are
        // known (and a new side can be shown at once), it is chosen again, once, against them all. During
        // a drag the routes are not waited for, only the read (§CTL4). The same side keeps the name where it is
        let rechosenLines = false
        if (tentative && nodeSlot?.id === id && wholeKnown) {
          tentative = false
          const was = nodeSlot
          const again = placeNode(id, toScreen(g.body), own, ring, s.w, s.h, null, o, drag)
          if (!again.hidden && (again.slot.k !== was.k || again.slot.g !== was.g)) { nodeSlot = again.slot; rechosenLines = true; log({ kind: 'node', text: g.name, reason: 'lines' }) }
        }
        const before = nodeSlot
        const p = placeNode(id, toScreen(g.body), own, ring, s.w, s.h, nodeSlot, o, drag)
        // a new side chosen before the lines are known: not kept, not shown (as for a zone name)
        const provisional = !p.hidden && !sameNodeSide(p.slot, nodeSlot) && !linesKnown
        if (provisional) heldNow.push(holdKey)
        if ((linesKnown || p.hidden) && !provisional) {
          if (p.rechosen) log({ kind: 'node', text: g.name, reason: p.rechosen })
          nodeSlot = p.slot
          // a NEW side kept before the lines are known (the 1.5 s wait ended first, #946)
          if (!sameNodeSide(p.slot, before)) tentative = !p.hidden && !wholeKnown
        }
        const hidden = p.hidden || (provisional ? 'provisional' : '')
        // the measured size is locked, so a chip near the pane's edge never shrinks and wraps
        Object.assign(c.style, { left: `${p.at.x}px`, top: `${p.at.y}px`, width: `${s.w}px`, height: `${s.h}px`, maxWidth: 'none', visibility: hidden ? 'hidden' : '' })
        if (hidden) c.dataset.hidden = hidden
        else delete c.dataset.hidden
        c.dataset.side = `${p.slot.k}@${p.slot.g}`
        // a slide inward at the pane's edge, as the offset from the kept side (px)
        if (p.shifted) {
          const side = nodeDirs(toScreen(g.body), s.w, s.h, p.slot.g)[p.slot.k]
          c.dataset.shifted = `${Math.round(p.at.x - side.x)},${Math.round(p.at.y - side.y)}`
        } else delete c.dataset.shifted
        c.toggleAttribute('data-fallback', p.fallback)
        markRechosen(c, hidden ? '' : rechosenLines ? 'lines' : p.rechosen)
        c.toggleAttribute('data-tentative', !hidden && tentative)
        if (!hidden) o.placed.push(p.at)
        seen.add(key)
      } else if (selected.length !== 1) { nodeSlot = null; tentative = false }

      for (const [k, c] of chips) if (!seen.has(k)) { c.remove(); chips.delete(k) }

      // each name held in this draw keeps its start (or starts now); a timer draws again when the first
      // wait is over (a draw only: re-reading the lines first would delay the name past its wait)
      holds = nextHolds(holds, heldNow, now)
      const first = firstWaitEnd(holds)
      if (first !== null && !settleTimer) settleTimer = window.setTimeout(() => { settleTimer = 0; schedule(DRAW) }, Math.max(0, first - now))
    }

    const frame = () => {
      raf = 0
      const drag = dragging()
      // nothing goes on the layer at this zoom: the geometry is read when something does
      const z = store.getState().transform[2]
      const active = nodeOnLayer(z) || (zonesRef.current.length > 0 && ZONE_TEXT_PX * z < TEXT_SHOW_PX)
      // a held-back name whose wait is over is shown first, on the geometry
      // already read, before any slower re-read. If the lines are still being
      // read then, the ones read so far are the lines it is placed against
      // (§CTL3 "never hidden for good"); the read goes on after it
      const first = firstWaitEnd(holds)
      if (first !== null && performance.now() >= first) {
        const reading = linesLeft > 0
        // the name whose wait is over is placed against the lines read so far (#679: only that name —
        // the read is not marked whole, so a name still inside its own wait keeps waiting)
        if (reading) geom = { ...geom, pts: joinLines() }
        draw()
        // this frame is the name's: a read still going takes the next one, so
        // that the name is on screen inside the wait and not a read later
        if (reading) { if (!raf) raf = requestAnimationFrame(frame); return }
      }
      const dragEnded = wasDragging && !drag
      // a read that was not whole when a drag began (or had not begun) goes on through the drag
      const readOn = drag && (linesLeft > 0 || !geom.linesRead)
      // this frame read lines and left some for the next
      let goesOn = false
      if (active && (want !== DRAW || dragEnded || readOn)) {
        // outside a drag the lines are read when asked for, and once more when a
        // drag ends. During a drag they are not read AGAIN (they move, and are
        // read after the drop); only a read that was not whole goes on, for the
        // lines the drag does not move (`readGeometry`)
        const lines = drag ? readOn : want === LINES || dragEnded
        readGeometry(lines, drag)
        goesOn = lines && linesLeft > 0
        want = goesOn && !drag ? LINES : DRAW
      }
      wasDragging = drag
      draw()
      // the read goes on in the next frame. Not while nothing goes on the layer
      // (`want` keeps the ask for when something does)
      if (goesOn && !raf) raf = requestAnimationFrame(frame)
    }
    const schedule = (need: Need) => {
      if (need > want) want = need
      if (!raf) raf = requestAnimationFrame(frame)
    }
    scheduleRef.current = schedule

    // the viewport, the pane's size: transform only
    const unStore = store.subscribe((s, prev) => {
      if (s.transform !== prev.transform || s.width !== prev.width || s.height !== prev.height) schedule(DRAW)
    })
    // a node moved, resized, added or removed: the nodes again (their lines
    // follow as `d` changes, below); a selection or a drag's start and end: a draw
    const unGraph = useGraphStore.subscribe((s, prev) => { if (s.nodes !== prev.nodes) schedule(nodesMoved(s.nodes, prev.nodes) ? NODES : DRAW) })
    // the routes settling (a provisional place becomes a kept one)
    const unRoutes = useRouteInputs.subscribe(() => schedule(LINES))
    // a zone chip taking or losing keyboard focus (its name on the layer shows it)
    const onFocus = () => schedule(DRAW)
    root.addEventListener('focusin', onFocus)
    root.addEventListener('focusout', onFocus)
    // a node or a line drawn somewhere else (a route settling, a node resized,
    // a language switch): watched inside the viewport only — never this layer's
    // own writes — and not the viewport's own transform (a pan or a zoom).
    // Only what can move the read geometry counts (`needOf`): a line's colour or
    // activity tint asks for a draw only, a node's content rewritten for the
    // nodes only, a line's new path for the lines.
    const viewport = root.querySelector('.react-flow__viewport')
    const mo = new MutationObserver((records) => {
      let need: Need = DRAW
      for (const r of records) {
        if (r.target === viewport) continue
        need = Math.max(need, needOf(r)) as Need
        if (need === LINES) break
      }
      if (need !== DRAW) schedule(need)
    })
    if (viewport) mo.observe(viewport, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['d', 'style'], attributeOldValue: true })
    // the fonts arrive late: measure again
    const onFonts = () => { sizes.clear(); schedule(DRAW) }
    document.fonts?.addEventListener?.('loadingdone', onFonts)
    schedule(LINES)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (settleTimer) clearTimeout(settleTimer)
      root.removeEventListener('focusin', onFocus)
      root.removeEventListener('focusout', onFocus)
      unStore()
      unGraph()
      unRoutes()
      mo.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', onFonts)
      for (const c of chips.values()) c.remove()
      for (const el of root.querySelectorAll(`.lgr-frame.${LAYER_NAMED_CLASS}`)) el.classList.remove(LAYER_NAMED_CLASS)
    }
  }, [store])

  return <div ref={layerRef} className="canvas-text" aria-hidden="true" />
}
