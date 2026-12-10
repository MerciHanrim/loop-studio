// Flow-expression parsing and deterministic evaluation.
//
// Every resource edge carries a flow string ("2", "all", "25%", "1-3", "2D6").
// It is parsed once into a structured `FlowExpr` that the editor, serialisation,
// and both engines share. Engine A can evaluate const / all / percent; ranges
// and dice parse but contribute 0 (SEMANTICS.md §8).
//
// loop-model/2 (SEMANTICS-M2.md): in a **v2 document** a flow string may be a
// single parameter reference — `@id` / `@{id}` (the loop-expr/1 §X3 form). It
// parses to `param` (well-formed) or `paramBad` (any other leading-`@` string);
// `step()` resolves it to a `const` once per step (M2-3). With `modelVersion`
// 1 (the default) a leading `@` is just an unparseable literal ⇒ `const 1`,
// exactly as in loop-model/1 — v1 execution is untouched.

import { tokenize } from '../model/expr/tokenize'
import { hasModelLayer, hasTimetables, type ModelSemanticsVersion } from '../model/modelVersion'
import { MAX_DICE_COUNT } from '../model/limits'
import { die, rangeInt } from './rng'

export type FlowExpr =
  | { kind: 'const'; value: number }
  | { kind: 'all' }
  | { kind: 'percent'; frac: number }
  | { kind: 'range'; lo: number; hi: number }
  | { kind: 'dice'; count: number; sides: number }
  | { kind: 'param'; id: string } // loop-model/2 — a well-formed `@id` reference; not yet a number
  | { kind: 'paramBad'; raw: string } // loop-model/2 — a leading-`@` string that is NOT a well-formed reference
  | { kind: 'table'; id: string } // loop-model/5 — a `~id` timetable; `step()` puts the step's amount in its place

export type ModelVersion = ModelSemanticsVersion

const NUM = /^\d+(?:\.\d+)?$/

/** the only number form a `flow` string runs as: anything else that looks like a
 *  number, such as `1e3`, is unparseable here and runs as `const 1` */
export const isPlainNumber = (text: string): boolean => NUM.test(text)

/** A `flow` string whose trimmed form is a single well-formed `@id` / `@{id}`
 *  reference (loop-expr/1 §X3, same tokeniser) ⇒ the decoded target id;
 *  otherwise `null`. Used only in a v2 document. */
function parseParamRef(trimmed: string): string | null {
  const r = tokenize(trimmed)
  if (!r.ok) return null
  const t = r.tokens
  return t.length === 2 && t[0].type === 'ref' && t[1].type === 'eof' ? t[0].id : null
}

export function parseFlow(raw: string | undefined, modelVersion: ModelVersion = 1): FlowExpr {
  return readFlowExpr(raw, modelVersion) ?? { kind: 'const', value: 1 } // unparseable behaves like empty
}

/** #856 — a non-empty `flow` string the engine cannot read: `parseFlow` would run it as
 *  `const 1` in place of what it says (`1e3`, `-2`, `.5`, `1,000`, `abc`). The empty
 *  string is not one: it is the default 1. A run with such a line is refused
 *  (`src/model/flowValue.ts`). */
export const isUnreadFlow = (raw: string | undefined, modelVersion: ModelVersion = 1): boolean =>
  (raw ?? '').trim() !== '' && readFlowExpr(raw, modelVersion) === null

/** `parseFlow` without its fallback: `null` where it would run the text as `const 1` */
function readFlowExpr(raw: string | undefined, modelVersion: ModelVersion): FlowExpr | null {
  const trimmed = (raw ?? '').trim()
  if (hasModelLayer(modelVersion) && trimmed.startsWith('@')) {
    const id = parseParamRef(trimmed)
    return id != null ? { kind: 'param', id } : { kind: 'paramBad', raw: trimmed }
  }
  if (hasTimetables(modelVersion) && trimmed.startsWith('~')) return { kind: 'table', id: trimmed.slice(1) }
  const s = trimmed.toLowerCase()
  if (s === '') return { kind: 'const', value: 1 }
  if (s === 'all') return { kind: 'all' }

  const pct = s.match(/^(\d+(?:\.\d+)?)\s*%$/)
  if (pct) return { kind: 'percent', frac: Number(pct[1]) / 100 }

  const dice = s.match(/^(\d*)\s*d\s*(\d+)$/)
  if (dice) {
    return { kind: 'dice', count: dice[1] === '' ? 1 : Number(dice[1]), sides: Number(dice[2]) }
  }

  const range = s.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/)
  if (range) {
    const a = Number(range[1])
    const b = Number(range[2])
    return { kind: 'range', lo: Math.min(a, b), hi: Math.max(a, b) }
  }

  if (NUM.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n) && n >= 0) return { kind: 'const', value: n }
  }
  return null
}

export const isRandom = (e: FlowExpr): boolean => e.kind === 'range' || e.kind === 'dice'

/** Are the bounds of a random expression usable? (integers, lo ≤ hi / n,d ≥ 1,
 *  n ≤ `MAX_DICE_COUNT` — #389: one draw per die, so the count bounds the work) */
export function randomBoundsOk(e: FlowExpr): boolean {
  if (e.kind === 'range') {
    return Number.isInteger(e.lo) && Number.isInteger(e.hi) && e.lo <= e.hi
  }
  if (e.kind === 'dice') {
    return (
      Number.isInteger(e.count) &&
      Number.isInteger(e.sides) &&
      e.count >= 1 &&
      e.count <= MAX_DICE_COUNT &&
      e.sides >= 1
    )
  }
  return true
}

/**
 * Deterministic (Engine A) evaluation of a flow expression.
 * `available` = S[sourcePool] − taken[sourcePool] (used by `all`)
 * `snapshot`  = S[sourcePool] (used by `percent`)
 * On a Source edge there is no source pool, so both are 0.
 */
export function evalDet(e: FlowExpr, available: number, snapshot: number): number {
  switch (e.kind) {
    case 'const':
      return e.value
    case 'all':
      return Math.max(0, available)
    case 'percent':
      return Math.max(0, e.frac * snapshot)
    case 'range':
    case 'dice':
      return 0 // random flow is inactive in Engine A
    case 'param':
    case 'paramBad':
    case 'table':
      return 0 // loop-model/2 and /5: step() resolves these to `const` before evaluation
  }
}

/**
 * A non-negative scalar reading of an edge label for contexts that treat it as a
 * weight or a per-activation rate rather than an amount (gate split weights,
 * converter consume/produce rates). `all` → 1, random → 0: this is the Engine A
 * reading. The engine's own per-step memo, `rateOfCached` in `step.ts`, draws a
 * `range` / `dice` weight once per step through `evalRand` and otherwise reads
 * this function.
 */
export function rateOf(e: FlowExpr): number {
  switch (e.kind) {
    case 'const':
      return e.value
    case 'percent':
      return e.frac
    case 'all':
      return 1
    case 'range':
    case 'dice':
      return 0
    case 'param':
    case 'paramBad':
    case 'table':
      return 0 // loop-model/2 and /5: step() resolves these to `const` before evaluation
  }
}

/** A closure that returns `u ∈ [0, 1)` for a given purpose + draw index. */
export type RandDraw = (purpose: 'flow-range' | 'flow-die', drawIndex: number) => number

/**
 * Engine B evaluation of a flow expression as an **amount**.
 * `const` / `all` / `percent` are exactly `evalDet`. `range` / `dice` draw via
 * `draw`; invalid bounds → `0` and `onBad(reason)` (one diagnostic, no throw).
 */
export function evalRand(
  e: FlowExpr,
  available: number,
  snapshot: number,
  draw: RandDraw,
  onBad?: (reason: string) => void,
): number {
  if (e.kind === 'range') {
    if (!randomBoundsOk(e)) {
      onBad?.(`range "${e.lo}-${e.hi}" needs integer bounds with lo ≤ hi`)
      return 0
    }
    return rangeInt(e.lo, e.hi, draw('flow-range', 0))
  }
  if (e.kind === 'dice') {
    if (!randomBoundsOk(e)) {
      onBad?.(
        e.count > MAX_DICE_COUNT
          ? `dice "${e.count}D${e.sides}" rolls more than the ${MAX_DICE_COUNT}-dice limit`
          : `dice "${e.count}D${e.sides}" needs integer count ≥ 1 and sides ≥ 1`,
      )
      return 0
    }
    let total = 0
    for (let i = 0; i < e.count; i++) total += die(e.sides, draw('flow-die', i))
    return total
  }
  return evalDet(e, available, snapshot)
}
