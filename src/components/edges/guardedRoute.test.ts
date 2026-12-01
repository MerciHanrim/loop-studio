import { describe, expect, it } from 'vitest'
import { Position } from '@xyflow/react'
import {
  ARROW_ROOM,
  BLOCKED_EXPANSIONS,
  type Box,
  CORNER_R,
  computeGuardedRoute,
  type GuardedInput,
  type GuardedResult,
  type Occupied,
  PATH_DECIMALS,
  type Pt,
  ROUTE_STUB,
} from './orthogonalRoute'

// docs/edge-routing.md §ER14 (issue #344 step 2) — the guarded router's
// guarantees: own end nodes are obstacles, no node fill is ever crossed (only a
// connection's own port stub runs inside its own node), the clearance ladder and
// the outer corridor, the shared-trunk cost, determinism.

const box = (id: string, x: number, y: number, w = 120, h = 56): Box => ({ id, x, y, w, h })
const right = (b: Box): Pt => ({ x: b.x + b.w, y: b.y + 28 })
const left = (b: Box): Pt => ({ x: b.x, y: b.y + 28 })

/** a resource connection out of `s`'s right port into `t`'s left port */
const input = (s: Box, t: Box, others: Box[], extra: Partial<GuardedInput> = {}): GuardedInput => ({
  edgeId: 'e',
  source: right(s),
  target: left(t),
  sourcePosition: Position.Right,
  targetPosition: Position.Left,
  sourceBox: s,
  targetBox: t,
  obstacles: others,
  waypoints: [],
  parallelIndex: 0,
  parallelCount: 1,
  ...extra,
})

/** does the axis-aligned segment a→b cross the interior of box r? */
const crosses = (a: Pt, b: Pt, r: Box): boolean =>
  Math.max(a.x, b.x) > r.x + 1e-6 && Math.min(a.x, b.x) < r.x + r.w - 1e-6 && Math.max(a.y, b.y) > r.y + 1e-6 && Math.min(a.y, b.y) < r.y + r.h - 1e-6

/** the guarantee: between the two stubs no segment enters any fill (own end
 *  nodes included); the stubs enter no OTHER node */
function fillViolations(r: GuardedResult, inp: GuardedInput): string[] {
  const pts = r.points
  const own = [inp.sourceBox, inp.targetBox].filter((b): b is Box => b != null)
  const out: string[] = []
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const isStub = i === 1 || i === pts.length - 1
    for (const o of inp.obstacles) if (crosses(a, b, o)) out.push(`segment ${i} enters ${o.id}`)
    if (!isStub) for (const o of own) if (crosses(a, b, o)) out.push(`segment ${i} enters its own node ${o.id}`)
  }
  return out
}

/** a tiny seeded PRNG (mulberry32), so a failure is reproducible */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('guarded router — own end nodes are obstacles', () => {
  it('a backward connection (target left of source) goes around both of its own nodes', () => {
    const s = box('s', 400, 0)
    const t = box('t', 0, 0)
    const inp = input(s, t, [])
    const r = computeGuardedRoute(inp)
    expect(r.routeClass).toBe('orthogonal')
    expect(fillViolations(r, inp)).toEqual([])
    // it leaves along the port normal and turns only outside its own box
    expect(r.points[1].y).toBe(28)
    expect(r.points[1].x).toBeGreaterThan(s.x + s.w)
    expect(r.points[1].x).toBeLessThanOrEqual(s.x + s.w + ROUTE_STUB)
  })

  it('a self-loop goes around its node, never through it', () => {
    const n = box('n', 0, 0)
    const inp = input(n, n, [])
    const r = computeGuardedRoute(inp)
    expect(fillViolations(r, inp)).toEqual([])
    expect(r.points.length).toBeGreaterThan(4)
  })

  it('both ports on the same side route around, not through, the nodes', () => {
    const s = box('s', 0, 0)
    const t = box('t', 0, 200)
    const inp = input(s, t, [], { target: right(t), targetPosition: Position.Right })
    const r = computeGuardedRoute(inp)
    expect(fillViolations(r, inp)).toEqual([])
  })
})

describe('guarded router — no node fill is ever crossed', () => {
  it('random layouts: every route, on every rung, keeps out of every fill', () => {
    const classes: Record<string, number> = {}
    for (const seed of [1, 7, 42, 20261009]) {
      const r = rng(seed)
      for (let k = 0; k < 60; k++) {
        const boxes: Box[] = []
        const n = 6 + Math.floor(r() * 10)
        for (let i = 0; i < n; i++) {
          // a crowded board: gaps from 0 to ~60 px, so every rung is exercised
          const b = box(`n${i}`, Math.round(r() * 700), Math.round(r() * 400), 60 + Math.round(r() * 80), 40 + Math.round(r() * 40))
          if (!boxes.some((o) => o.x < b.x + b.w && b.x < o.x + o.w && o.y < b.y + b.h && b.y < o.y + o.h)) boxes.push(b)
        }
        if (boxes.length < 2) continue
        const s = boxes[0]
        const t = boxes[1]
        const inp = input(s, t, boxes.slice(2), { edgeId: `e${seed}-${k}` })
        const res = computeGuardedRoute(inp)
        classes[res.routeClass] = (classes[res.routeClass] ?? 0) + 1
        if (res.routeClass === 'blocked') continue // another node covers a port: reported, see below
        expect(fillViolations(res, inp), `seed ${seed} case ${k}: ${res.routeClass}`).toEqual([])
      }
    }
    // the corpus really reaches past the first rung
    expect(classes.orthogonal).toBeGreaterThan(0)
  })

  it('a gap narrower than the clearance is taken at a lower rung ("tight"), not crossed', () => {
    const s = box('s', 0, 100)
    const t = box('t', 400, 100)
    // the target sealed in a ring whose only opening is a 12 px slot in its
    // left wall, at the port row (y 122..134)
    const ring = [
      box('top', 300, 0, 260, 20),
      box('bottom', 300, 220, 260, 20),
      box('right', 540, 20, 20, 200),
      box('leftTop', 300, 20, 20, 102),
      box('leftBottom', 300, 134, 20, 86),
    ]
    const inp = input(s, t, ring)
    const r = computeGuardedRoute(inp)
    expect(fillViolations(r, inp)).toEqual([])
    expect(r.routeClass).toBe('tight')
    expect(r.clearance).toBeLessThan(12)
  })

  it('a target walled in on three sides is reached through the open side or the outer corridor', () => {
    const s = box('s', 0, 0)
    const t = box('t', 300, 200)
    const walls = [box('w1', 240, 140, 240, 20), box('w2', 240, 160, 20, 140), box('w3', 240, 300, 240, 20)]
    const inp = input(s, t, walls)
    const r = computeGuardedRoute(inp)
    expect(r.routeClass).not.toBe('blocked')
    expect(fillViolations(r, inp)).toEqual([])
  })

  it('another node over the port is the one case it cannot avoid: "blocked", and only the covering node is entered', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 0)
    const cover = box('cover', 100, 0, 60, 56) // overlaps the source's right port region
    const far = box('far', 250, -100, 40, 300)
    const inp = input(s, t, [{ ...cover, x: 110 }, far])
    const r = computeGuardedRoute(inp)
    expect(r.routeClass).toBe('blocked')
    const entered = fillViolations(r, inp).filter((v) => !v.includes('cover'))
    expect(entered).toEqual([])
    // #421 — this search stays well inside the `blocked` budget: no fallback
    expect(r.blockedFallback).toBeUndefined()
  })

  // #421 item 1 (Lumi, 2026-11-01) — the `blocked` search has a finite budget
  // (BLOCKED_EXPANSIONS); a search that reaches it gives up and the route is
  // the direct L from end to end, still `blocked`, marked `blockedFallback`. It
  // never stops short: it starts at the source port and ends at the target port.
  it('a blocked search that reaches its expansion budget falls back to the direct line from end to end', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 0)
    const cover = box('cover', 110, 0, 60, 56)
    const far = box('far', 250, -100, 40, 300)
    const inp = input(s, t, [cover, far], { blockedExpansions: 1 })
    const r = computeGuardedRoute(inp)
    expect(r.routeClass).toBe('blocked')
    expect(r.blockedFallback).toBe(true)
    expect(r.points[0]).toEqual(inp.source)
    expect(r.points.at(-1)).toEqual(inp.target)
    // the L: no more than one corner, every segment axis-aligned
    expect(r.points.length).toBeLessThanOrEqual(3)
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1]
      const b = r.points[i]
      expect(a.x === b.x || a.y === b.y).toBe(true)
    }
    // with the default budget the same connection is routed around `far`
    const full = computeGuardedRoute({ ...inp, blockedExpansions: undefined })
    expect(full.routeClass).toBe('blocked')
    expect(full.blockedFallback).toBeUndefined()
    expect(fillViolations(full, inp).filter((v) => !v.includes('cover'))).toEqual([])
  })

  it('the blocked budget is finite: 20,000 expansions for the whole route', () => {
    expect(BLOCKED_EXPANSIONS).toBe(20_000)
  })

  // #421 (Lumi's review of #468) — a route with waypoints is several searches
  // (stub → waypoint → … → stub); they share ONE budget. Proof: with the
  // budget set to exactly what the route spent it is found, with one less it
  // falls back. Were the budget per segment, one less would still do — every
  // segment spends at least one expansion, so with three segments none spends
  // more than the total less two.
  it('a blocked route with waypoints spends one budget across all its segments', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 0)
    const cover = box('cover', 110, 0, 60, 56)
    const far = box('far', 250, -100, 40, 300)
    const waypoints = [{ x: 200, y: -150 }, { x: 330, y: -150 }]
    const inp = input(s, t, [cover, far], { waypoints })
    const free = computeGuardedRoute(inp)
    expect(free.routeClass).toBe('blocked')
    expect(free.blockedFallback).toBeUndefined()
    const used = free.blockedExpansionsUsed!
    expect(used).toBeGreaterThan(2)
    // it runs through each waypoint (a segment ends there)
    const onRoute = (w: Pt) => free.points.some((p, i) => i > 0 && Math.min(p.x, free.points[i - 1].x) - 1 <= w.x && w.x <= Math.max(p.x, free.points[i - 1].x) + 1 && Math.min(p.y, free.points[i - 1].y) - 1 <= w.y && w.y <= Math.max(p.y, free.points[i - 1].y) + 1)
    for (const w of waypoints) expect(onRoute(w), `passes ${w.x},${w.y}`).toBe(true)

    const exact = computeGuardedRoute({ ...inp, blockedExpansions: used })
    expect(exact.blockedFallback).toBeUndefined()
    expect(exact.points).toEqual(free.points)

    const short = computeGuardedRoute({ ...inp, blockedExpansions: used - 1 })
    expect(short.routeClass).toBe('blocked')
    expect(short.blockedFallback).toBe(true)
    expect(short.points[0]).toEqual(inp.source)
    expect(short.points.at(-1)).toEqual(inp.target)
  })

  it('a waypoint inside a fill keeps its §ER4 cue but is not routed through', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 0)
    const mid = box('mid', 200, -40, 60, 140)
    const inp = input(s, t, [mid], { waypoints: [{ x: 230, y: 30 }] })
    const r = computeGuardedRoute(inp)
    expect(r.invalidWaypoint).toBe(true)
    expect(fillViolations(r, inp)).toEqual([])
  })
})

describe('guarded router — the shared-trunk cost', () => {
  it('a second, unrelated connection takes its own lane when one exists', () => {
    const s = box('s', 0, 0)
    const t = box('t', 600, 300)
    const free = computeGuardedRoute(input(s, t, []))
    // the same corridor, already taken by an unrelated route
    const v = new Map<number, [number, number][]>()
    const h = new Map<number, [number, number][]>()
    for (let i = 1; i < free.points.length; i++) {
      const a = free.points[i - 1]
      const b = free.points[i]
      if (a.x === b.x) (v.get(a.x) ?? v.set(a.x, []).get(a.x)!).push([Math.min(a.y, b.y), Math.max(a.y, b.y)])
      else (h.get(a.y) ?? h.set(a.y, []).get(a.y)!).push([Math.min(a.x, b.x), Math.max(a.x, b.x)])
    }
    const occupied: Occupied = { v, h }
    const second = computeGuardedRoute(input(s, t, [], { occupied }))
    expect(second.d).not.toBe(free.d)
  })
})

// 2026-10-20 — two end nodes closer than two stubs: a full stub ended inside
// the other node, no search could leave it, and the last fallback drew the
// source's stub alone, so the line stopped short of (or ran past) its target.
// Measured under the previous body widths too: it predates the symbol nodes.
describe('guarded router — end nodes closer than two stubs', () => {
  const ends = (r: GuardedResult) => [r.points[0], r.points[r.points.length - 1]]
  // (at a 0 px gap these box-edge ports are one point: the degenerate case)
  for (const gap of [24, 16, 8, 4, 1]) {
    it(`facing at a ${gap} px gap: one straight line from port to port`, () => {
      const s = box('s', 0, 0, 56, 56)
      const t = box('t', 56 + gap, 0, 56, 56)
      const inp = input(s, t, [])
      const r = computeGuardedRoute(inp)
      expect(ends(r)).toEqual([inp.source, inp.target])
      expect(r.points).toHaveLength(2)
      expect(r.routeClass).not.toBe('blocked')
    })
  }
  for (const [what, t] of [
    ['offset by half a node, 8 px apart', box('t', 64, 28, 56, 56)],
    ['overlapping by 20 px', box('t', 36, 0, 56, 56)],
    ['overlapping and offset', box('t', 30, 40, 56, 56)],
  ] as const) {
    it(`${what}: the route still runs from the source's port to the target's`, () => {
      const s = box('s', 0, 0, 56, 56)
      const inp = input(s, t, [])
      const r = computeGuardedRoute(inp)
      expect(ends(r)).toEqual([inp.source, inp.target])
      // axis-aligned throughout
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1]
        const b = r.points[i]
        expect(a.x === b.x || a.y === b.y, `segment ${i}`).toBe(true)
      }
    })
  }
  it('touching boxes, ports inset on the outline (as a symbol\'s are): one straight line', () => {
    const s = box('s', 0, 0, 56, 56)
    const t = box('t', 56, 0, 56, 56)
    const inp = input(s, t, [], { source: { x: 43.17, y: 28 }, target: { x: 68.83, y: 28 } })
    const r = computeGuardedRoute(inp)
    expect(ends(r)).toEqual([inp.source, inp.target])
    expect(r.points).toHaveLength(2)
  })
  it('a stub still keeps its full length when the other end is far', () => {
    const s = box('s', 0, 0, 56, 56)
    const t = box('t', 56 + 4 * ROUTE_STUB, 200, 56, 56)
    const r = computeGuardedRoute(input(s, t, []))
    expect(r.stubs[1]).toEqual({ x: 56 + ROUTE_STUB, y: 28 })
    expect(r.stubs[2]).toEqual({ x: t.x - ROUTE_STUB, y: 228 })
  })
})

describe('guarded router — determinism', () => {
  it('the same input twice, and the obstacles in reverse order, give byte-identical routes', () => {
    const s = box('s', 0, 0)
    const t = box('t', 500, 200)
    const obs = [box('a', 200, -50), box('b', 220, 150), box('c', 380, 60, 60, 60)]
    const a = computeGuardedRoute(input(s, t, obs))
    const b = computeGuardedRoute(input(s, t, obs))
    const c = computeGuardedRoute(input(s, t, [...obs].reverse()))
    expect(b).toEqual(a)
    expect(c.d).toBe(a.d)
    expect(c.hitD).toBe(a.hitD)
  })
})

describe('guarded router — Manual orthogonal bend points (issue #344 step 3)', () => {
  /** is `p` on the polyline (a vertex or inside a segment)? */
  const onRoute = (pts: Pt[], p: Pt) =>
    pts.some((a, i) => {
      const b = pts[i + 1]
      if (!b) return a.x === p.x && a.y === p.y
      return (a.x === b.x && a.x === p.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) || (a.y === b.y && a.y === p.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x))
    })
  /** a vertex where the route goes straight back the way it came */
  const folds = (pts: Pt[]) =>
    pts.slice(1, -1).filter((b, i) => {
      const a = pts[i]
      const c = pts[i + 2]
      return (a.x === b.x && b.x === c.x && Math.sign(b.y - a.y) === -Math.sign(c.y - b.y)) || (a.y === b.y && b.y === c.y && Math.sign(b.x - a.x) === -Math.sign(c.x - b.x))
    })

  it('the route turns AT each bend point: it passes through every one and never folds back over itself', () => {
    // the case found on the canvas: a bend above the source row, then one below it
    const s = box('s', 0, 336, 145, 56)
    const t = box('t', 480, 448, 139, 56)
    const waypoints = [{ x: 304, y: 304 }, { x: 352, y: 448 }]
    const r = computeGuardedRoute(input(s, t, [], { waypoints }))
    for (const w of waypoints) expect(onRoute(r.points, w), `through (${w.x}, ${w.y})`).toBe(true)
    expect(folds(r.points)).toEqual([])
    expect(r.routeClass).toBe('orthogonal')
  })

  it('an automatic route (no bend points) is unchanged by the rule', () => {
    const s = box('s', 0, 0)
    const t = box('t', 480, 192)
    const auto = computeGuardedRoute(input(s, t, []))
    expect(auto.points.length).toBeGreaterThan(2)
    expect(folds(auto.points)).toEqual([])
  })

  // A bend point placed on a port's own stub (the standard gacha's `e_ssr_pity`:
  // 3 px short of the stub's end): the line leaves the port straight to it and
  // turns there — it does not run on to the stub's end, step aside and come back
  it('a bend point on the port’s own stub ends the stub there — source: out of the right port to the point, then down, no overshoot, no fold', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const port = right(s)
    const onStubPt = { x: port.x + ROUTE_STUB - 3, y: port.y }
    const waypoints = [onStubPt, { x: onStubPt.x, y: 200 }]
    const r = computeGuardedRoute(input(s, t, [], { waypoints }))
    expect(r.points[0]).toEqual(port)
    expect(r.points[1], JSON.stringify(r.points)).toEqual(onStubPt)
    expect(r.points.every((p) => p.x <= onStubPt.x || p.y >= 200 - 1e-6), 'nothing past the point before the turn').toBe(true)
    expect(folds(r.points)).toEqual([])
    expect(r.stubs[1]).toEqual(onStubPt)
  })

  // At the TARGET the last run carries the arrowhead (`EdgeMarkers.tsx` draws
  // it `ARROW_ROOM` wide), so what counts is the run the line is DRAWN with,
  // not the internal stub (`stubs[2]`): a fold back along the stub is dropped
  // by `simplify`, and only what is left of the stub is drawn.
  // (This guard used to pin "the point is where the line turns in" whatever its
  // distance from the port, which accepted a 4 px last run.)
  it('the arrowhead fits in a stub (the rule that passes a near bend point on the stub needs it)', () => {
    expect(ARROW_ROOM).toBeLessThan(ROUTE_STUB)
  })

  it('a bend point on the target port’s own stub, the arrowhead’s room from the port: the line turns in at it', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const port = left(t)
    const onStubPt = { x: port.x - (ARROW_ROOM + ROUTE_STUB) / 2, y: port.y }
    const waypoints = [{ x: onStubPt.x, y: 28 }, onStubPt]
    const r = computeGuardedRoute(input(s, t, [], { waypoints }))
    const n = r.points.length
    expect(r.points[n - 1]).toEqual(port)
    expect(r.points[n - 2], JSON.stringify(r.points)).toEqual(onStubPt)
    expect(port.x - r.points[n - 2].x, 'the drawn last run').toBeGreaterThanOrEqual(ARROW_ROOM)
  })

  // the General gacha's `e_sr_pull` geometry: the bend point half the
  // arrowhead's room (4 px today) from the port, reached across the port's line.
  // The route passes the point on the stub; the price is a step before the
  // stub (two corners more), recorded in docs/edge-routing.md §ER14.3
  it('a bend point on the target port’s own stub, nearer the port than the arrowhead’s room: the drawn last run still enters along the normal with that room, and passes the point', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const port = left(t)
    const nearPt = { x: port.x - ARROW_ROOM / 2, y: port.y }
    const waypoints = [{ x: nearPt.x, y: port.y - 80 }, nearPt]
    const r = computeGuardedRoute(input(s, t, [], { waypoints }))
    const n = r.points.length
    const detail = JSON.stringify({ points: r.points, stubs: r.stubs })
    expect.soft(r.points[n - 1]).toEqual(port)
    expect.soft(r.points[n - 2].y === port.y && r.points[n - 2].x < port.x, `enters along the normal: ${detail}`).toBe(true)
    expect.soft(port.x - r.points[n - 2].x, `the drawn last run: ${detail}`).toBeGreaterThanOrEqual(ARROW_ROOM)
    for (const w of waypoints) expect.soft(onRoute(r.points, w), `through (${w.x}, ${w.y}): ${detail}`).toBe(true)
  })

  /** the straight run the DRAWN path (`d`, corners rounded) ends with: from
   *  the end of the last curve or corner to the end point */
  const lastStraightOfD = (d: string): number => {
    const t = d.trim().split(/\s+/)
    let prev: Pt | null = null
    let cur: Pt | null = null
    for (let i = 0; i < t.length; ) {
      const c = t[i++]
      if (c === 'M' || c === 'L') {
        prev = cur
        cur = { x: +t[i++], y: +t[i++] }
      } else if (c === 'Q') {
        i += 2
        prev = cur
        cur = { x: +t[i++], y: +t[i++] }
      }
    }
    return Math.hypot(cur!.x - prev!.x, cur!.y - prev!.y)
  }
  /** the General gacha's `e_sr_pull` as the browser lays it out: a top port,
   *  the last bend point 4 px above it, and an outside name above the stub
   *  that halves the free gap, so the stub is 13.5 px */
  const nameAboveStub = (stubLen: number) => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 300)
    const port = { x: 460, y: 300 }
    const name = box('name', 430, port.y - 2 * stubLen - 20, 60, 20)
    const waypoints = [{ x: 360, y: 28 }, { x: 360, y: port.y - 4 }, { x: port.x, y: port.y - 4 }]
    return { inp: input(s, t, [name], { target: port, targetPosition: Position.Top, waypoints }), port, waypoints }
  }

  it('the drawn arrival: a 13.5 px last run (an outside name shortens the stub) keeps the arrowhead’s room after its corner is rounded', () => {
    const { inp, port, waypoints } = nameAboveStub(13.5)
    const r = computeGuardedRoute(inp)
    const n = r.points.length
    const detail = JSON.stringify({ points: r.points, stubs: r.stubs, d: r.d })
    expect(r.stubs[2], detail).toEqual({ x: port.x, y: port.y - 13.5 })
    expect(port.y - r.points[n - 2].y, `the last run: ${detail}`).toBeCloseTo(13.5, 6)
    // with the full radius (6) only 7.5 px of it would be straight
    expect(lastStraightOfD(r.d), `the drawn straight end: ${detail}`).toBeGreaterThanOrEqual(ARROW_ROOM - 1e-6)
    for (const w of waypoints) expect(onRoute(r.points, w), `through (${w.x}, ${w.y}): ${detail}`).toBe(true)
  })

  it('the drawn arrival: a last run long enough for the full radius, and every corner before it, keep the full radius', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const r = computeGuardedRoute(input(s, t, []))
    const n = r.points.length
    const last = Math.hypot(r.points[n - 1].x - r.points[n - 2].x, r.points[n - 1].y - r.points[n - 2].y)
    expect(last).toBeGreaterThanOrEqual(ARROW_ROOM + CORNER_R)
    expect(lastStraightOfD(r.d)).toBeCloseTo(last - CORNER_R, 6)
    // every corner is a full-radius curve
    const qs = r.d.match(/Q/g) ?? []
    expect(qs.length, r.d).toBe(n - 2)
  })

  it('the drawn arrival: a last run SHORTER than the arrowhead’s room (the stub cut to 5 px) is drawn as before — rounding cannot give it the room', () => {
    const { inp, port } = nameAboveStub(5)
    const r = computeGuardedRoute(inp)
    const detail = JSON.stringify({ points: r.points, stubs: r.stubs, d: r.d })
    expect(r.stubs[2], detail).toEqual({ x: port.x, y: port.y - 5 })
    expect(lastStraightOfD(r.d), detail).toBeCloseTo(5, 6)
  })

  it('a bend point on the stub: the line still leaves along the port’s normal, on every face', () => {
    const s = box('s', 200, 200)
    const t = box('t', 600, 600)
    const faces: [Position, Pt, Pt][] = [
      [Position.Right, right(s), { x: 1, y: 0 }],
      [Position.Left, left(s), { x: -1, y: 0 }],
      [Position.Top, { x: s.x + 60, y: s.y }, { x: 0, y: -1 }],
      [Position.Bottom, { x: s.x + 60, y: s.y + s.h }, { x: 0, y: 1 }],
    ]
    for (const [pos, port, n] of faces) {
      const onStubPt = { x: port.x + n.x * (ROUTE_STUB - 4), y: port.y + n.y * (ROUTE_STUB - 4) }
      const next = n.x !== 0 ? { x: onStubPt.x, y: onStubPt.y + 120 } : { x: onStubPt.x + 120, y: onStubPt.y }
      const r = computeGuardedRoute(input(s, t, [], { source: port, sourcePosition: pos, waypoints: [onStubPt, next] }))
      const [a, b] = r.points
      expect(a, pos).toEqual(port)
      expect(Math.sign(b.x - a.x) === n.x && Math.sign(b.y - a.y) === n.y, `${pos}: first segment along the normal, ${JSON.stringify(r.points)}`).toBe(true)
      expect(folds(r.points), pos).toEqual([])
    }
  })

  it('a bend point on the source stub leaves the target end alone: its stub (the arrow’s room) is the full one', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const port = right(s)
    const r = computeGuardedRoute(input(s, t, [], { waypoints: [{ x: port.x + 6, y: port.y }, { x: port.x + 6, y: 200 }] }))
    const tgt = left(t)
    expect(r.stubs[2]).toEqual({ x: tgt.x - ROUTE_STUB, y: tgt.y })
    const n = r.points.length
    expect(r.points[n - 1]).toEqual(tgt)
    expect(tgt.x - r.points[n - 2].x, 'the last segment is at least a stub long').toBeGreaterThanOrEqual(ROUTE_STUB - 1e-6)
  })

  it('a bend point on the source stub: the route after it still keeps off every node', () => {
    const s = box('s', 0, 0)
    const t = box('t', 480, 0)
    const wall = box('wall', 200, -80, 60, 220)
    const port = right(s)
    const w = { x: port.x + 8, y: port.y }
    const inp = input(s, t, [wall], { waypoints: [w] })
    const r = computeGuardedRoute(inp)
    // the point is passed (on a straight run on, it is not a vertex of its own)
    expect(onRoute(r.points, w)).toBe(true)
    expect(r.stubs[1]).toEqual(w)
    expect(fillViolations(r, inp)).toEqual([])
    expect(folds(r.points)).toEqual([])
  })

  it('not at a fan’s port: with siblings on the port its branch points stay, the bend point is routed to', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const port = right(s)
    const w = { x: port.x + 6, y: port.y }
    const r = computeGuardedRoute(input(s, t, [], { waypoints: [w, { x: w.x, y: 200 }], sourceFan: { len: ROUTE_STUB, side: 1 } }))
    expect(r.stubs[1]).toEqual({ x: port.x + ROUTE_STUB, y: port.y })
    expect(onRoute(r.points, w)).toBe(true)
  })

  it('a bend point beyond the stub, or off the port’s line, is routed to as before', () => {
    const s = box('s', 0, 0)
    const t = box('t', 400, 172)
    const port = right(s)
    for (const w of [{ x: port.x + ROUTE_STUB + 8, y: port.y }, { x: port.x + 8, y: port.y + 40 }]) {
      const r = computeGuardedRoute(input(s, t, [], { waypoints: [w] }))
      expect(r.stubs[1]).toEqual({ x: port.x + ROUTE_STUB, y: port.y })
      expect(onRoute(r.points, w), `through (${w.x}, ${w.y})`).toBe(true)
    }
  })
})

// #639 — what the v1 entry point's unit tests held that the tests above did not,
// moved here when the v1 entry point was removed: the path strings' precision and
// their symmetry about zero (§ER3.5), the degenerate route (§ER3.6), and a bend
// point list with a duplicate and collinear points.
describe('guarded router — path numbers and degenerate input', () => {
  /** the most decimal places of any number in a path string */
  const decimals = (d: string): number => Math.max(0, ...[...d.matchAll(/\d+\.(\d+)/g)].map((m) => m[1].length))
  /** a connection between two bare points (no end nodes) */
  const bare = (source: Pt, target: Pt, extra: Partial<GuardedInput> = {}): GuardedInput =>
    input(box('s', 0, 0), box('t', 0, 0), [], { source, target, sourceBox: null, targetBox: null, ...extra })

  it('d and hitD carry at most PATH_DECIMALS places', () => {
    const s = box('s', -120, -28)
    const t = box('t', 199.99997, 55.333333)
    const r = computeGuardedRoute(input(s, t, [box('o', 80, 20, 33, 41)]))
    expect(r.d).toMatch(/\d\.\d/)
    expect(decimals(r.d)).toBeLessThanOrEqual(PATH_DECIMALS)
    expect(decimals(r.hitD)).toBeLessThanOrEqual(PATH_DECIMALS)
  })

  it('mirrored inputs draw mirrored numbers: a half rounds away from zero on both sides', () => {
    // 0.125 and 120.375 sit exactly half way between two PATH_DECIMALS steps
    const pos = computeGuardedRoute(bare({ x: 0.125, y: 0 }, { x: 120.375, y: 40 }))
    const neg = computeGuardedRoute(bare({ x: -0.125, y: 0 }, { x: -120.375, y: 40 }, { sourcePosition: Position.Left, targetPosition: Position.Right }))
    const numbers = (d: string) => [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => m[0])
    expect(numbers(pos.d)).toContain('0.13')
    expect(numbers(neg.d).map((n) => n.replace(/^-/, ''))).toEqual(numbers(pos.d))
    expect(numbers(neg.hitD).map((n) => n.replace(/^-/, ''))).toEqual(numbers(pos.hitD))
  })

  it('coincident ends: a `degenerate` route, one px along the source port normal, still a valid path', () => {
    const r = computeGuardedRoute(bare({ x: 0, y: 0 }, { x: 0, y: 0 }))
    expect(r.routeClass).toBe('degenerate')
    expect(r.points).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ])
    expect(r.d).toBe('M 0 0 L 1 0')
    expect(r.hitD).toBe('M 0 0 L 1 0')
  })

  it('a duplicate and collinear bend point list: no NaN, at most PATH_DECIMALS, a finite midpoint and end angle', () => {
    const r = computeGuardedRoute(
      bare({ x: 0, y: 0 }, { x: 240, y: 160 }, {
        waypoints: [
          { x: 80, y: 0 },
          { x: 80, y: 0 },
          { x: 80, y: 80 },
          { x: 80, y: 160 },
        ],
      }),
    )
    expect(r.d).not.toMatch(/NaN/)
    expect(r.hitD).not.toMatch(/NaN/)
    expect(decimals(r.d)).toBeLessThanOrEqual(PATH_DECIMALS)
    expect(Number.isFinite(r.mid.x) && Number.isFinite(r.mid.y)).toBe(true)
    expect(Number.isFinite(r.endAngle)).toBe(true)
    // the duplicate is one vertex, and the collinear point is none
    expect(r.points.filter((p) => p.x === 80 && p.y === 0)).toHaveLength(1)
    expect(r.points).not.toContainEqual({ x: 80, y: 80 })
  })
})
