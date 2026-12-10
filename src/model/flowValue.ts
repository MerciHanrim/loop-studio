// #856 — one reading of a resource line's flow, shared by the engine's refusal, the run bars, the kinds check, the
// run warnings and the Inspector. A flow is judged on the text the engine RECEIVES: after the unit conversion of
// `applyUnits` (`engineFlowText`), by the engine's own grammar (`isUnreadFlow`). So `1e3 L` (1 m³ once converted)
// runs, and `1e3` in the base unit, which the engine would run as 1, refuses the run before it starts. The
// forms with their own meaning (`all`, a percent, a range, dice, a `@` reference, a `~` table) keep their rules,
// and the empty text keeps its default 1.
//
// #895 — a flow that is a single reference to a Parameter whose value is negative refuses the run the same way: the
// engine ran it as 1 (SEMANTICS-M2.md §M2-3.1), as it ran the literal `-2` before #856. The Parameter itself may
// hold a negative value; only its use as a flow is refused.

import { isUnreadFlow, parseFlow } from '../engine/flow'
import { engineFlowText, lineFlowUnit } from './engineValues'
import { resolveKinds, type ResourceKindDecl } from './kinds'
import type { ModelSemanticsVersion } from './modelVersion'
import { parseDecimal, terminatingDecimal } from './rational'
import type { LoopEdge, LoopNode } from './types'
import type { DocTime, FieldUnit } from './units'

/** why a line's flow does not run as written */
export type FlowRefusal = 'plain' | 'unread' | 'negative' | 'negativeParam'

export type FlowReading =
  /** the engine runs it: `text` is what it reads, after the unit */
  | { runs: true; text: string }
  /** a number whose unit makes it too large or too small for a double: the kinds check's `outOfRange` refuses it */
  | { runs: false; reason: 'outOfRange' }
  /** the engine would run it as 1. `plain` is the plain decimal that says the same in the base unit, when one does */
  | { runs: false; reason: Exclude<FlowRefusal, 'negativeParam'>; plain: string | null }

/** a line's flow, read as the engine reads it under the line's resolved unit */
export function readFlow(raw: string, fu: FieldUnit, time: DocTime | undefined, modelVersion: ModelSemanticsVersion): FlowReading {
  const trimmed = raw.trim()
  const text = engineFlowText(trimmed, fu, time)
  if (!isUnreadFlow(text, modelVersion)) return { runs: true, text }
  const d = parseDecimal(trimmed)
  if (d !== null && fu.kind !== 'base' && !Number.isFinite(Number(text))) return { runs: false, reason: 'outOfRange' }
  if (d !== null && d.num < 0n) return { runs: false, reason: 'negative', plain: null }
  const exact = d !== null && fu.kind === 'base' ? terminatingDecimal(d) : null
  const plain = exact !== null && !isUnreadFlow(exact, modelVersion) ? exact : null
  return { runs: false, reason: plain === null ? 'unread' : 'plain', plain }
}

/** a line whose flow refuses the run; `param` and `value` name the Parameter a `negativeParam` line reads */
export type FlowFinding = { edgeId: string; flow: string; reason: FlowRefusal; plain: string | null; param?: string; value?: number }

/** #895 — the Parameter a flow that is a single `@id` reads, when its value is a finite negative number (the
 *  engine's `resolveFlowExprs` would run it as 1); null for any other flow */
function negativeParamOf(raw: string, byId: ReadonlyMap<string, LoopNode>, modelVersion: ModelSemanticsVersion): { param: string; value: number } | null {
  const fx = parseFlow(raw, modelVersion)
  if (fx.kind !== 'param') return null
  const node = byId.get(fx.id)
  if (node?.data.kind !== 'parameter') return null
  const v = (node.data as { value?: unknown }).value
  return typeof v === 'number' && Number.isFinite(v) && v < 0 ? { param: fx.id, value: v } : null
}

const MODEL_KINDS = new Set(['parameter', 'register'])

/** the text the engine parses for a resource line (`resolveFlowExprs`) */
const flowText = (e: LoopEdge): string => (e.data?.kind === 'resource' ? String((e.data as { flow?: unknown }).flow ?? '') : '1')

/** #856 — every resource line the engine runs whose flow it would run as 1 in place of what it says, in
 *  document order: conserved or not, with or without a kinds table. Each refuses the run (`step` and the
 *  run bars). A line on a Parameter or a Register is not run, so it is not read. */
export function flowFindings(
  nodes: readonly LoopNode[],
  edges: readonly LoopEdge[],
  kinds: readonly ResourceKindDecl[] | undefined,
  time: DocTime | undefined,
  modelVersion: ModelSemanticsVersion,
): FlowFinding[] {
  const kindOf = new Map(nodes.map((n) => [n.id, n.data?.kind as string]))
  const lines = edges.filter((e) => (e.data?.kind ?? 'resource') === 'resource' && !MODEL_KINDS.has(kindOf.get(e.source) ?? '') && !MODEL_KINDS.has(kindOf.get(e.target) ?? ''))
  if (lines.length === 0) return []
  const decls = kinds ?? []
  const edgeKind = decls.length > 0 ? resolveKinds(nodes as LoopNode[], edges as LoopEdge[]).edgeKind : null
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out: FlowFinding[] = []
  for (const e of lines) {
    const raw = flowText(e)
    const decl = edgeKind ? decls.find((k) => k.name === edgeKind.get(e.id)) : undefined
    const r = readFlow(raw, lineFlowUnit((e.data as { unit?: unknown } | undefined)?.unit, decl, time), time, modelVersion)
    if (!r.runs) {
      if (r.reason !== 'outOfRange') out.push({ edgeId: e.id, flow: raw.trim(), reason: r.reason, plain: r.plain })
      continue
    }
    const neg = negativeParamOf(raw, byId, modelVersion)
    if (neg) out.push({ edgeId: e.id, flow: raw.trim(), reason: 'negativeParam', plain: null, param: neg.param, value: neg.value })
  }
  return out
}

/** the ids of the lines `flowFindings` names, for a reader that leaves them to that finding */
export const unreadFlowLines = (...args: Parameters<typeof flowFindings>): ReadonlySet<string> => new Set(flowFindings(...args).map((f) => f.edgeId))

/** the engine's own diagnostic for a refused line, in English as its other refusals are; the run bars word
 *  the same finding in the user's language (`flowRefusalText`) */
export function flowFindingText(f: FlowFinding, nodes: readonly LoopNode[], edges: readonly LoopEdge[]): string {
  const e = edges.find((x) => x.id === f.edgeId)
  const label = (id: string | undefined) => nodes.find((n) => n.id === id)?.data.label ?? id ?? '?'
  const line = `the flow "${f.flow}" from "${label(e?.source)}" to "${label(e?.target)}"`
  if (f.reason === 'negative') return `Can't run: ${line} is negative. A flow is 0 or more, so nothing moved.`
  if (f.reason === 'negativeParam') return `Can't run: ${line} reads the Parameter "${label(f.param)}", which is ${f.value}. A flow is 0 or more, so nothing moved.`
  if (f.reason === 'plain') return `Can't run: ${line} is not a number the engine reads, so it would run as 1. Write ${f.plain}; nothing moved.`
  return `Can't run: ${line} is not a number, a share, a range or a reference, so it would run as 1. Nothing moved.`
}
