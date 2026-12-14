import { describe, expect, it } from 'vitest'
import { type RegisterOutcome, evaluateRegisters } from './model'
import {
  buildRefNames,
  readBackExpr,
  refInsertVerdict,
  refValueText,
  referenceCandidates,
  scoreCandidate,
} from './exprRefs'
import type { LoopNode } from './types'

const KL = (k: string) => ({ pool: 'Pool', parameter: 'Parameter', register: 'Register' })[k]!

const N = (id: string, kind: string, label: string, extra: Record<string, unknown> = {}): LoopNode =>
  ({ id, type: kind, position: { x: 0, y: 0 }, data: { kind, label, ...extra } }) as unknown as LoopNode

const GRAPH: LoopNode[] = [
  N('wallet', 'pool', 'Wallet'),
  N('savings', 'pool', 'Savings'),
  N('src', 'source', 'Activity'),
  N('target', 'parameter', 'Savings target', { value: 100 }),
  N('negp', 'parameter', 'Negative', { value: -5 }),
  N('net', 'register', 'Net worth', { expr: '@wallet + @savings', format: 'integer' }),
  N('prog', 'register', 'Progress', { expr: '@net / @target', format: 'percent' }),
  N('dupe', 'register', 'Savings', { expr: '1', format: 'integer' }), // shares "Savings" with the pool
]
const poolValue = (id: string) => ({ wallet: 3, savings: 34 })[id] ?? 0
const OUTCOMES = new Map<string, RegisterOutcome>([
  ['net', { invalid: false, value: 37 }],
  ['prog', { invalid: false, value: 0.37 }],
  ['dupe', { invalid: false, value: 1 }],
])

describe('buildRefNames — disambiguation', () => {
  it('a unique label is used bare; a shared label gets · Kind', () => {
    const m = buildRefNames(GRAPH, KL)
    expect(m.get('wallet')).toBe('Wallet')
    expect(m.get('target')).toBe('Savings target')
    // "Savings" is on both a Pool and a Register
    expect(m.get('savings')).toBe('Savings · Pool')
    expect(m.get('dupe')).toBe('Savings · Register')
  })

  it('id tail is appended when the kind also collides', () => {
    const g = [N('p_aaaa', 'pool', 'X'), N('p_bbbb', 'pool', 'X')]
    const m = buildRefNames(g, KL)
    expect(m.get('p_aaaa')).toBe('X · Pool …aaaa')
    expect(m.get('p_bbbb')).toBe('X · Pool …bbbb')
  })
})

describe('referenceCandidates', () => {
  it('lists only Pool / Parameter / Register, sorted by (kind, then name)', () => {
    const c = referenceCandidates(GRAPH, poolValue, OUTCOMES, null, KL)
    expect(c.find((x) => x.id === 'src')).toBeUndefined() // a Source is never listed
    // kind groups in order, each sorted by display name
    expect(c.map((x) => x.kind)).toEqual(['pool', 'pool', 'parameter', 'parameter', 'register', 'register', 'register'])
    expect(c.filter((x) => x.kind === 'pool').map((x) => x.name)).toEqual(['Savings · Pool', 'Wallet'])
    expect(c.filter((x) => x.kind === 'register').map((x) => x.name)).toEqual(
      ['Net worth', 'Progress', 'Savings · Register'],
    )
  })

  it('current values: pool count, param value, register outcome; non-finite ⇒ null', () => {
    const c = referenceCandidates(GRAPH, poolValue, OUTCOMES, null, KL)
    expect(c.find((x) => x.id === 'wallet')!.value).toBe(3)
    expect(c.find((x) => x.id === 'target')!.value).toBe(100)
    expect(c.find((x) => x.id === 'net')!.value).toBe(37)
    expect(c.find((x) => x.id === 'negp')!.value).toBe(-5) // negative is still a finite value
  })

  it('the edited Register is blocked "self"; a Register that depends on it is blocked "cycle"', () => {
    // editing `net` — `prog` references `net`, so choosing `prog` from net's
    // list would create a cycle
    const c = referenceCandidates(GRAPH, poolValue, OUTCOMES, 'net', KL)
    expect(c.find((x) => x.id === 'net')!.block).toEqual({ reason: 'self' })
    expect(c.find((x) => x.id === 'prog')!.block).toEqual({ reason: 'cycle', withName: 'Net worth' })
    // `dupe` does NOT depend on `net` ⇒ not blocked
    expect(c.find((x) => x.id === 'dupe')!.block).toBeNull()
    // a Pool is never blocked
    expect(c.find((x) => x.id === 'wallet')!.block).toBeNull()
  })

  it('insert spelling is canonical (@id for a SAFE_ID)', () => {
    const c = referenceCandidates(GRAPH, poolValue, OUTCOMES, null, KL)
    expect(c.find((x) => x.id === 'wallet')!.insert).toBe('@wallet')
    const g = [N('has space', 'pool', 'S')]
    expect(referenceCandidates(g, () => 0, new Map(), null, KL)[0].insert).toBe('@{has space}')
  })
})

describe('scoreCandidate — ranking', () => {
  const c = referenceCandidates(GRAPH, poolValue, OUTCOMES, null, KL)
  const byId = (id: string) => c.find((x) => x.id === id)!
  it('name prefix > name substring > id substring > no match', () => {
    expect(scoreCandidate(byId('wallet'), 'wal')).toBe(3) // "Wallet" prefix
    expect(scoreCandidate(byId('net'), 'worth')).toBe(2) // "Net worth" substring
    expect(scoreCandidate(byId('wallet'), 'wallet')).toBe(3) // name matches before id
    expect(scoreCandidate(byId('target'), 'zzz')).toBe(-1)
  })
})

describe('readBackExpr', () => {
  it('valid: meaning tokens are names, result tokens are values, total from the outcome', () => {
    const rb = readBackExpr('@wallet+@savings', GRAPH, poolValue, OUTCOMES, OUTCOMES.get('net'), 'net', KL)
    expect(rb.ok).toBe(true)
    if (!rb.ok) return
    expect(rb.canonical).toBe('@wallet + @savings')
    expect(rb.meaning.map((t) => (t.t === 'ref' ? t.name : t.s)).join('')).toBe('Wallet + Savings · Pool')
    expect(rb.result.kind).toBe('value')
    if (rb.result.kind === 'value') {
      // §RXA3.3 line 2 — `<name> <value>` per reference
      expect(rb.result.parts.map((t: any) => (t.t === 'val' ? `${t.name} ${t.s}` : t.s)).join('')).toBe(
        'Wallet 3 + Savings · Pool 34',
      )
      expect(rb.result.parts.map((t: any) => (t.t === 'val' ? t.s : t.s)).join('')).toBe('3 + 34')
      expect(rb.result.total).toBe('= 37')
    }
  })

  it('the draft not parsing ⇒ ok:false with the parse code + column', () => {
    const rb = readBackExpr('@wallet *', GRAPH, poolValue, OUTCOMES, undefined, 'net', KL)
    expect(rb.ok).toBe(false)
    if (!rb.ok) expect(rb.parse.code).toMatch(/EXPR_/)
  })

  it('empty expression ⇒ result.kind = empty', () => {
    const rb = readBackExpr('', GRAPH, poolValue, OUTCOMES, undefined, 'net', KL)
    expect(rb.ok).toBe(true)
    if (rb.ok) expect(rb.result.kind).toBe('empty')
  })

  it('div-by-zero: keeps the value line, total is the → verdict (no re-eval)', () => {
    const rb = readBackExpr('@wallet / 0', GRAPH, poolValue, OUTCOMES, { invalid: true, code: 'M_REG_EVAL', detail: 'EVAL_DIV_ZERO' }, 'net', KL)
    expect(rb.ok).toBe(true)
    if (rb.ok && rb.result.kind === 'value') {
      expect(rb.result.parts.map((t: any) => t.s).join('')).toBe('3 / 0')
      expect(rb.result.total).toBe('→ EVAL_DIV_ZERO')
    } else {
      throw new Error('expected a value line with a → verdict')
    }
  })

  it('a wrong-kind / missing reference ⇒ result.kind = error, with the code + bad-ref name', () => {
    const rb = readBackExpr('@src + 1', GRAPH, poolValue, OUTCOMES, { invalid: true, code: 'M_REG_WRONG_KIND', detail: 'src' }, 'net', KL)
    expect(rb.ok).toBe(true)
    if (rb.ok && rb.result.kind === 'error') {
      expect(rb.result.code).toBe('M_REG_WRONG_KIND')
      expect(rb.result.badRefId).toBe('src')
      expect(rb.result.badRefName).toBe('Activity')
    } else {
      throw new Error('expected an error result')
    }
  })

  it('the verdict mirrors the outcome exactly — never a second evaluation (RXA-INV-8)', () => {
    // hand the helper an outcome that DISAGREES with a naive re-eval: it must
    // report the OUTCOME's verdict, not recompute
    const rb = readBackExpr('@wallet + @savings', GRAPH, poolValue, OUTCOMES, { invalid: false, value: 999 }, 'net', KL)
    expect(rb.ok && rb.result.kind === 'value' && rb.result.total).toBe('= 999')
  })
})

// #919 — §RXA3.5 "cycle: Net worth → … → Net worth": the cycle row names the
// edited Register itself. The outcomes come from the engine, unchanged: a cycle
// verdict has no `detail`, and the read-back still shows exactly its code.
describe('readBackExpr — the cycle row names the edited Register (#919)', () => {
  const engineOutcomes = (nodes: LoopNode[]) =>
    evaluateRegisters({
      registers: nodes
        .filter((n) => (n.data as { kind: string }).kind === 'register')
        .map((n) => ({ id: n.id, expr: (n.data as { expr: string }).expr })),
      refKind: (id) => {
        const k = (nodes.find((n) => n.id === id)?.data as { kind?: string } | undefined)?.kind
        return k === 'register' || k === 'pool' || k === 'parameter' ? k : k ? 'other' : 'missing'
      },
      poolCount: () => 0,
      paramValue: () => 0,
    })
  const errorOf = (nodes: LoopNode[], id: string) => {
    const outcomes = engineOutcomes(nodes)
    const outcome = outcomes.get(id)
    const expr = (nodes.find((n) => n.id === id)!.data as { expr: string }).expr
    const rb = readBackExpr(expr, nodes, () => 0, outcomes, outcome, id, KL)
    if (!rb.ok || rb.result.kind !== 'error') throw new Error(`expected an error row for ${id}`)
    return { outcome, result: rb.result }
  }

  // Delta → Beta → Alpha → Delta (and Beta ↔ Alpha); Selfie refers to itself;
  // Down is only downstream of the cycle
  const CYCLE: LoopNode[] = [
    N('r_d', 'register', 'Delta', { expr: '@r_b' }),
    N('r_b', 'register', 'Beta', { expr: '@r_a' }),
    N('r_a', 'register', 'Alpha', { expr: '@r_b + @r_d' }),
    N('r_s', 'register', 'Selfie', { expr: '@r_s + 1' }),
    N('r_x', 'register', 'Down', { expr: '@r_a * 2' }),
  ]

  it('a Register on a longer cycle: its own name, the engine verdict unchanged', () => {
    for (const [id, name] of [['r_d', 'Delta'], ['r_b', 'Beta'], ['r_a', 'Alpha']] as const) {
      const { outcome, result } = errorOf(CYCLE, id)
      expect(outcome).toEqual({ invalid: true, code: 'M_REG_CYCLE' }) // no detail from the engine
      expect(result).toEqual({ kind: 'error', code: 'M_REG_CYCLE', badRefName: name })
    }
  })

  it('a self-reference: the same row, its own name', () => {
    const { outcome, result } = errorOf(CYCLE, 'r_s')
    expect(outcome).toEqual({ invalid: true, code: 'M_REG_CYCLE' })
    expect(result).toEqual({ kind: 'error', code: 'M_REG_CYCLE', badRefName: 'Selfie' })
  })

  it('downstream of a cycle is still the depends-on-invalid row, unchanged (no name in it)', () => {
    const { outcome, result } = errorOf(CYCLE, 'r_x')
    expect(outcome).toEqual({ invalid: true, code: 'M_REG_DEPENDS_ON_INVALID' })
    expect(result).toEqual({ kind: 'error', code: 'M_REG_DEPENDS_ON_INVALID', badRefId: undefined, badRefName: undefined })
  })

  it('a shared label is disambiguated as on the meaning line (§RXA4)', () => {
    const g = [...CYCLE, N('p_delta', 'pool', 'Delta')]
    expect(errorOf(g, 'r_d').result.badRefName).toBe('Delta · Register')
  })

  it('an empty label falls back to the kind and an id tail (§RXA4)', () => {
    const g = CYCLE.map((n) => (n.id === 'r_s' ? N('r_self', 'register', '', { expr: '@r_self + 1' }) : n))
    expect(errorOf(g, 'r_self').result.badRefName).toBe('Register …self')
  })
})

describe('refValueText — never leaks a raw float / NaN / Infinity (§RXA3.2, cond. 1/3)', () => {
  it('a Register value uses formatRegisterValue for its format — FP residue trimmed', () => {
    // the Coffee `roasted_supply_margin` case: -7.6 arrives as -7.600000000000001
    expect(refValueText({ kind: 'register', value: -7.600000000000001, format: 'float' })).toBe('-7.6')
    expect(refValueText({ kind: 'register', value: 3.14159265, format: 'int' })).toBe('3')
    expect(refValueText({ kind: 'register', value: 0.125, format: 'percent' })).toBe('12.5%')
  })
  it('a Pool / Parameter value: integers verbatim, otherwise a short decimal', () => {
    expect(refValueText({ kind: 'pool', value: 34 })).toBe('34')
    expect(refValueText({ kind: 'parameter', value: 0.1 + 0.2 })).toBe('0.3') // not 0.30000000000000004
  })
  it('non-finite or unresolved ⇒ "—" for every kind', () => {
    expect(refValueText({ kind: 'register', value: Number.NaN, format: 'float' })).toBe('—')
    expect(refValueText({ kind: 'pool', value: Infinity })).toBe('—')
    expect(refValueText({ kind: 'parameter', value: -Infinity })).toBe('—')
    expect(refValueText({ kind: null, value: null })).toBe('—')
  })
  it('a candidate row carries the formatted value, not the raw number', () => {
    const g: LoopNode[] = [
      N('p', 'pool', 'P'),
      N('r', 'register', 'R', { expr: '@p' }),
    ]
    const outs = new Map<string, RegisterOutcome>([['r', { invalid: false, value: -7.600000000000001 }]])
    const cands = referenceCandidates(g, () => 3, outs, null, KL)
    const r = cands.find((c) => c.id === 'r')!
    expect(r.valueText).toBe('-7.6')
    expect(r.valueText).not.toContain('-7.600000000000001')
  })
})

describe('refInsertVerdict — §RXA8 arm-and-click gate', () => {
  it('a Pool / Parameter / other Register is insertable', () => {
    expect(refInsertVerdict(GRAPH, 'net', 'wallet', KL)).toEqual({ ok: true })
    expect(refInsertVerdict(GRAPH, 'net', 'target', KL)).toEqual({ ok: true })
    expect(refInsertVerdict(GRAPH, 'prog', 'net', KL)).toEqual({ ok: true })
  })

  it('the Register being edited cannot reference itself', () => {
    expect(refInsertVerdict(GRAPH, 'net', 'net', KL)).toEqual({ ok: false, reason: 'self' })
  })

  it('Source / Drain / Gate / Converter / End are never insertable', () => {
    expect(refInsertVerdict(GRAPH, 'net', 'src', KL)).toEqual({ ok: false, reason: 'kind' })
    const g = [...GRAPH, N('g1', 'gate', 'G'), N('c1', 'converter', 'C'), N('e1', 'end', 'E')]
    expect(refInsertVerdict(g, 'net', 'g1', KL)).toEqual({ ok: false, reason: 'kind' })
    expect(refInsertVerdict(g, 'net', 'c1', KL)).toEqual({ ok: false, reason: 'kind' })
    expect(refInsertVerdict(g, 'net', 'e1', KL)).toEqual({ ok: false, reason: 'kind' })
  })

  it('an unknown target id is treated as wrong-kind', () => {
    expect(refInsertVerdict(GRAPH, 'net', 'ghost', KL)).toEqual({ ok: false, reason: 'kind' })
  })

  it('a Register that (transitively) depends on the edited one is a cycle, with its name', () => {
    // `prog` = `@net / @target`, so inserting `prog` into `net` would loop
    expect(refInsertVerdict(GRAPH, 'net', 'prog', KL)).toEqual({
      ok: false,
      reason: 'cycle',
      withName: 'Net worth',
    })
    // transitive: a → b → c, editing `a`, picking `c`
    const g = [
      N('a', 'register', 'A', { expr: '1' }),
      N('b', 'register', 'B', { expr: '@a' }),
      N('c', 'register', 'C', { expr: '@b' }),
    ]
    expect(refInsertVerdict(g, 'a', 'c', KL)).toEqual({ ok: false, reason: 'cycle', withName: 'A' })
    // the reverse direction (`a` picking a register that does NOT reach it) is fine
    expect(refInsertVerdict(g, 'c', 'a', KL)).toEqual({ ok: true })
  })
})
