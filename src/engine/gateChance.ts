// A probabilistic Gate's branch chances, read from the document the way the
// engine reads it (Lumi, 2026-10-20: the panel shows result · weight · chance
// on the Gate's outgoing rows and the same figure on each of its lines; note
// 94's chance table, generalised). Pure: no random draw is made or consumed,
// no state is read or written — the panel may call it on every render.
//
// The engine's rules it shares (`step.ts` uses the same two functions below):
// - the graph it reads: the derived one, every flow with a unit at its engine
//   value (`applyUnits`, SEMANTICS-M4.md §M4-2.1; #861: the panel read `24 CMD`
//   as 24 where the engine weighs 1 on a 1 h step);
// - which lines count: resource lines not touching a Parameter / Register;
// - a percent or `all` on a connection touching a Converter weighs 0
//   (`isConverterRefusedRate`, #396, #471 item 5; #861);
// - each line's flow as a weight: `parseFlow`, then — in a v2 document — an
//   `@id` resolved to its Parameter's value (unknown / not a Parameter / not a
//   finite number ⇒ 0; a negative value ⇒ 1, the literal rule), and `rateOf`
//   (`all` ⇒ 1, `n%` ⇒ n / 100);
// - a line on a router-only cycle is dead; `pickBranch` skips dead lines,
//   draws one branch by `categorical` (any weight not finite or < 0, or a sum
//   ≤ 0 ⇒ no branch: the gate is inert that step).
//
// What a static reading cannot fix, it says so instead of guessing:
// - a random weight (`1-3`, `2D6`) is drawn anew each step ⇒ every chance of
//   that Gate is decided at run time;
// - a router-only cycle is judged among the routers that FIRE in a step, which
//   only a run knows ⇒ a Gate with a line on such a cycle among all its
//   routers is decided at run time too.
import { isRandom, parseFlow, rateOf, type FlowExpr, type ModelVersion } from './flow'
import { ROUTER_KINDS } from './stateExpr'
import type { LoopEdge, LoopNode } from '../model/types'
import { hasModelLayer } from '../model/modelVersion'
import { applyUnits } from '../model/engineValues'
import type { ResourceKindDecl } from '../model/kinds'
import type { DocTime } from '../model/units'

const MODEL_KINDS = new Set(['parameter', 'register'])

/** issue #396, #471 item 5 — a percent or `all` on a connection that touches a Converter is
 *  refused as a rate: the engine reads that line as 0 and says so. One rule for `step()` and
 *  for the panel's Gate chances (#861: the panel read such a branch as 1 or N / 100) */
export const isConverterRefusedRate = (fx: FlowExpr, sourceKind: string | undefined, targetKind: string | undefined): boolean =>
  (fx.kind === 'percent' || fx.kind === 'all') && (sourceKind === 'converter' || targetKind === 'converter')

/** the resource lines the engine reads: none incident to a Parameter or a
 *  Register (they have no ports; a hand-made file can still carry such lines) */
export function engineResourceEdges(nodes: LoopNode[], edges: LoopEdge[]): LoopEdge[] {
  const kind = new Map(nodes.map((n) => [n.id, n.data.kind as string]))
  return edges.filter(
    (e) => !MODEL_KINDS.has(kind.get(e.source) ?? '') && !MODEL_KINDS.has(kind.get(e.target) ?? '') && (e.data?.kind ?? 'resource') === 'resource',
  )
}

/** every resource line's flow as the engine evaluates it (SEMANTICS-M2.md
 *  §M2-3): parsed, and in a v2 document each `@id` resolved once to a
 *  `const`; the diagnostics an unresolved reference raises */
export function resolveFlowExprs(
  byId: Map<string, LoopNode>,
  resEdges: LoopEdge[],
  modelVersion: ModelVersion,
): { flowOf: Map<string, FlowExpr>; paramDiagnostics: string[] } {
  const flowOf = new Map<string, FlowExpr>(
    resEdges.map((e) => [e.id, parseFlow(e.data?.kind === 'resource' ? e.data.flow : '1', modelVersion)]),
  )
  const paramDiagnostics: string[] = []
  if (hasModelLayer(modelVersion)) {
    for (const e of resEdges) {
      const fx = flowOf.get(e.id)!
      if (fx.kind !== 'param' && fx.kind !== 'paramBad') continue
      if (fx.kind === 'paramBad') {
        flowOf.set(e.id, { kind: 'const', value: 0 })
        paramDiagnostics.push(`Edge "${e.id}" flow "${fx.raw}" is not a valid parameter reference; contributes 0.`)
        continue
      }
      const target = byId.get(fx.id)
      if (!target) {
        flowOf.set(e.id, { kind: 'const', value: 0 })
        paramDiagnostics.push(`Edge "${e.id}" flow "@${fx.id}" references an unknown parameter; contributes 0.`)
        continue
      }
      if (target.data.kind !== 'parameter') {
        flowOf.set(e.id, { kind: 'const', value: 0 })
        paramDiagnostics.push(
          `Edge "${e.id}" flow "@${fx.id}" must reference a parameter node (got ${target.data.kind}); contributes 0.`,
        )
        continue
      }
      const v = (target.data as { value?: unknown }).value
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        flowOf.set(e.id, { kind: 'const', value: 0 })
        paramDiagnostics.push(`Edge "${e.id}" flow "@${fx.id}": parameter value is not a finite number; contributes 0.`)
        continue
      }
      // §M2-3.1 — the identical-literal rule: `parseFlow`'s literal gate is
      // `n >= 0`, so a negative resolves exactly as the literal "-2" does (⇒ 1).
      flowOf.set(e.id, { kind: 'const', value: v >= 0 ? v : 1 })
    }
  }
  return { flowOf, paramDiagnostics }
}

/** Kahn topological order of router→router lines, ascending-id tiebreak; the
 *  routers left over form a zero-storage cycle */
export function routerOrder(routerIds: string[], resEdges: LoopEdge[]): { order: string[]; cyclic: string[] } {
  const rIds = new Set(routerIds)
  const indeg = new Map(routerIds.map((id) => [id, 0]))
  const radj = new Map<string, string[]>(routerIds.map((id) => [id, []]))
  for (const e of resEdges) {
    if (rIds.has(e.source) && rIds.has(e.target)) {
      radj.get(e.source)!.push(e.target)
      indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
    }
  }
  const order: string[] = []
  let frontier = routerIds.filter((id) => (indeg.get(id) ?? 0) === 0).sort()
  while (frontier.length) {
    const id = frontier.shift()!
    order.push(id)
    for (const t of radj.get(id) ?? []) {
      indeg.set(t, (indeg.get(t) ?? 0) - 1)
      if (indeg.get(t) === 0) {
        frontier.push(t)
        frontier = frontier.sort()
      }
    }
  }
  if (order.length === routerIds.length) return { order, cyclic: [] }
  // What the walk could not reach: the routers ON a cycle, and every router
  // downstream of one. Only the first are the fault (SEMANTICS.md §6, "every
  // edge on such a cycle is treated as flow 0"): a router is on a cycle when
  // its strongly connected component among the left-over routers has another
  // member, or it has a connection to itself. The ones below a cycle are
  // ordered with the rest, over the connections between routers that are on
  // no cycle (a connection from a router on a cycle is dead and orders
  // nothing). Until 2026-11-15 every left-over router was taken as cyclic:
  // Gates A ⇄ B, B → C, Pool P → C had C reported on the cycle and P → C moved
  // nothing.
  const done = new Set(order)
  const left = routerIds.filter((id) => !done.has(id))
  const cyclicSet = onCycle(left, radj, done)
  const cyclic = routerIds.filter((id) => cyclicSet.has(id))
  if (cyclic.length === left.length) return { order, cyclic }
  const free = routerIds.filter((id) => !cyclicSet.has(id))
  const deg = new Map(free.map((id) => [id, 0]))
  for (const id of free) for (const t of radj.get(id) ?? []) if (deg.has(t)) deg.set(t, deg.get(t)! + 1)
  const all: string[] = []
  let front = free.filter((id) => deg.get(id) === 0).sort()
  while (front.length) {
    const id = front.shift()!
    all.push(id)
    for (const t of radj.get(id) ?? []) {
      if (!deg.has(t)) continue
      deg.set(t, deg.get(t)! - 1)
      if (deg.get(t) === 0) {
        front.push(t)
        front = front.sort()
      }
    }
  }
  return { order: all, cyclic }
}

/** the routers of `left` that are on a cycle: Tarjan's strongly connected
 *  components over the connections among `left` (`skip` = the routers already
 *  ordered), without recursion */
function onCycle(left: string[], radj: Map<string, string[]>, skip: Set<string>): Set<string> {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const out = new Set<string>()
  let next = 0
  const succ = (v: string) => (radj.get(v) ?? []).filter((t) => !skip.has(t))
  for (const start of left) {
    if (index.has(start)) continue
    const work: { v: string; ts: string[]; i: number }[] = []
    const open = (v: string) => {
      index.set(v, next)
      low.set(v, next)
      next++
      stack.push(v)
      onStack.add(v)
      work.push({ v, ts: succ(v), i: 0 })
    }
    open(start)
    while (work.length) {
      const top = work[work.length - 1]
      if (top.i < top.ts.length) {
        const t = top.ts[top.i++]
        if (!index.has(t)) open(t)
        else if (onStack.has(t)) low.set(top.v, Math.min(low.get(top.v)!, index.get(t)!))
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.v, Math.min(low.get(parent.v)!, low.get(top.v)!))
      if (low.get(top.v) !== index.get(top.v)) continue
      const comp: string[] = []
      for (;;) {
        const w = stack.pop()!
        onStack.delete(w)
        comp.push(w)
        if (w === top.v) break
      }
      if (comp.length > 1 || succ(top.v).includes(top.v)) for (const w of comp) out.add(w)
    }
  }
  return out
}

export type GateBranch = {
  edgeId: string
  target: string
  /** the weight the engine would read; null when it is drawn at run time */
  weight: number | null
  /** weight ÷ the sum; null unless the whole Gate is `fixed` */
  chance: number | null
}

export type GateChances = {
  /** `fixed`: every chance is known; `runtime`: decided while running (a random
   *  weight, or a line on a possible router-only cycle); `inert`: the weights
   *  sum to 0, so no branch is ever taken; `none`: no outgoing line; `refused`: a line out of the Gate refuses
   *  the run (#856 / #895 `flowFindings`), so there are no chances to show and that line has no weight */
  status: 'fixed' | 'runtime' | 'inert' | 'none' | 'refused'
  /** why `runtime` */
  reason?: 'random' | 'cycle'
  /** the sum of the weights, when every weight is known */
  sum: number | null
  /** in the engine's canonical order (line id ascending, `pickBranch`) */
  branches: GateBranch[]
}

const cmpId = (a: LoopEdge, b: LoopEdge) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** the document's units, for the weights the engine reads (#861) */
export type GateChanceUnits = { kinds?: readonly ResourceKindDecl[]; time?: DocTime }

/** the chances of a probabilistic Gate's outgoing lines, or null when `gateId`
 *  is not a probabilistic Gate. `refused` holds the lines whose flow or table refuses the run (the store's
 *  `flowRefusals` and `timetableRefusals`): with one of them out of the Gate the status is `refused`, and that
 *  line's weight is null rather than the 1 `resolveFlowExprs` would give it (#895, #861). Each other weight is
 *  the one the engine reads: the line's flow after its unit (`applyUnits`, as `step()` derives the graph), and 0
 *  for a rate the engine refuses on a Converter's connection (`isConverterRefusedRate`) (#861) */
export function gateChances(
  nodes: LoopNode[],
  edges: LoopEdge[],
  gateId: string,
  modelVersion: ModelVersion,
  refused: ReadonlySet<string> = new Set(),
  units: GateChanceUnits = {},
): GateChances | null {
  const authored = new Map(nodes.map((n) => [n.id, n]))
  const g = authored.get(gateId)
  if (!g || g.data.kind !== 'gate' || g.data.distribution !== 'probabilistic') return null
  const derived = applyUnits(nodes, edges, units.kinds, units.time)
  nodes = derived.nodes
  edges = derived.edges
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const kindOf = (id: string) => byId.get(id)?.data.kind as string | undefined
  const resEdges = engineResourceEdges(nodes, edges)
  const outs = resEdges.filter((e) => e.source === gateId).sort(cmpId)
  if (outs.length === 0) return { status: 'none', sum: null, branches: [] }
  const { flowOf } = resolveFlowExprs(byId, outs, modelVersion)
  const routers = nodes.filter((n) => ROUTER_KINDS.has(n.data.kind)).map((n) => n.id)
  const { cyclic } = routerOrder(routers, resEdges)
  const onCycle = outs.some((e) => cyclic.includes(e.source) || cyclic.includes(e.target))
  const random = outs.some((e) => isRandom(flowOf.get(e.id)!))
  const branches: GateBranch[] = outs.map((e) => {
    const fx = flowOf.get(e.id)!
    const weight = isRandom(fx) || refused.has(e.id) ? null : isConverterRefusedRate(fx, kindOf(e.source), kindOf(e.target)) ? 0 : rateOf(fx)
    return { edgeId: e.id, target: e.target, weight, chance: null }
  })
  if (outs.some((e) => refused.has(e.id))) return { status: 'refused', sum: null, branches }
  if (random || onCycle) {
    return { status: 'runtime', reason: random ? 'random' : 'cycle', sum: random ? null : branches.reduce((s, b) => s + (b.weight ?? 0), 0), branches }
  }
  const sum = branches.reduce((s, b) => s + (b.weight ?? 0), 0)
  // `categorical`: a sum ≤ 0 takes no branch. (A fixed weight here is never
  // negative or non-finite: `parseFlow` and the reference rule above make every
  // fixed weight a finite number ≥ 0.)
  if (!(sum > 0)) return { status: 'inert', sum, branches }
  return { status: 'fixed', sum, branches: branches.map((b) => ({ ...b, chance: (b.weight ?? 0) / sum })) }
}
