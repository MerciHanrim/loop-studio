import { describe, expect, it } from 'vitest'
import { type RegisterOutcome, type RegisterSnapshotView, evaluateRegisters } from './registers'

// #875 (review MO2) — which Registers are ON a dependency cycle (`M_REG_CYCLE`)
// and which are only downstream of one (`M_REG_DEPENDS_ON_INVALID`), SEMANTICS-M
// §M3.4. The classification is exact and does not depend on the order the
// Registers are declared in. The expected codes come from an independent
// reachability rule, not from the algorithm under test.

type G = Record<string, string[]> // Register id → the Registers its expr references

const view = (g: G, order: string[] = Object.keys(g)): RegisterSnapshotView => ({
  registers: order.map((id) => ({ id, expr: g[id].length ? g[id].map((d) => `@${d}`).join(' + ') : '1' })),
  refKind: (id) => (id in g ? 'register' : 'missing'),
  poolCount: () => 0,
  paramValue: () => 0,
})

const codeOf = (o: RegisterOutcome | undefined) => (o === undefined ? 'missing' : o.invalid ? o.code : 'valid')
const codes = (g: G, order?: string[]): Record<string, string> => {
  const out = evaluateRegisters(view(g, order))
  return Object.fromEntries(Object.keys(g).map((id) => [id, codeOf(out.get(id))]))
}

/** the reference rule: on a cycle iff a Register reaches itself through one
 *  or more references; otherwise depends-on-invalid iff it reaches a cycle
 *  member; otherwise valid (every expr here is a sum of references or `1`) */
function expected(g: G): Record<string, string> {
  const reach = (from: string): Set<string> => {
    const seen = new Set<string>()
    const stack = [...g[from]]
    while (stack.length) {
      const v = stack.pop()!
      if (seen.has(v)) continue
      seen.add(v)
      stack.push(...g[v])
    }
    return seen
  }
  const reaches = Object.fromEntries(Object.keys(g).map((id) => [id, reach(id)]))
  const onCycle = new Set(Object.keys(g).filter((id) => reaches[id].has(id)))
  return Object.fromEntries(
    Object.keys(g).map((id) => [
      id,
      onCycle.has(id) ? 'M_REG_CYCLE' : [...reaches[id]].some((r) => onCycle.has(r)) ? 'M_REG_DEPENDS_ON_INVALID' : 'valid',
    ]),
  )
}

const perms = <T,>(a: T[]): T[][] =>
  a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]))

describe('#875 Register cycle classification (§M3.4)', () => {
  it('a cycle member reached through a cross edge is on the cycle, in every declaration order', () => {
    // Alpha → Beta → Alpha, and Alpha → Delta → Beta: Delta is on the cycle Alpha → Delta → Beta → Alpha
    const g: G = { a: ['b', 'd'], b: ['a'], d: ['b'] }
    for (const order of perms(Object.keys(g))) {
      expect(codes(g, order), order.join('')).toEqual({ a: 'M_REG_CYCLE', b: 'M_REG_CYCLE', d: 'M_REG_CYCLE' })
    }
    // a Register only downstream of that cycle stays depends-on-invalid
    const g2: G = { ...g, e: ['a'] }
    for (const order of perms(Object.keys(g2))) expect(codes(g2, order).e, order.join('')).toBe('M_REG_DEPENDS_ON_INVALID')
  })

  it('a self-reference is a cycle; a Register reading it depends on an invalid one', () => {
    expect(codes({ s: ['s'] })).toEqual({ s: 'M_REG_CYCLE' })
    expect(codes({ s: ['s'], t: ['s'] })).toEqual({ s: 'M_REG_CYCLE', t: 'M_REG_DEPENDS_ON_INVALID' })
    // a self-reference that is also on a longer cycle
    const g: G = { a: ['a', 'b'], b: ['a'], c: ['b'] }
    for (const order of perms(Object.keys(g))) {
      expect(codes(g, order), order.join('')).toEqual({ a: 'M_REG_CYCLE', b: 'M_REG_CYCLE', c: 'M_REG_DEPENDS_ON_INVALID' })
    }
  })

  it('separate cycles are each found; a Register outside them stays valid', () => {
    const g: G = { a: ['b'], b: ['a'], c: ['d'], d: ['e'], e: ['c'], s: ['s'], ok: [], ok2: ['ok'] }
    const want = { a: 'M_REG_CYCLE', b: 'M_REG_CYCLE', c: 'M_REG_CYCLE', d: 'M_REG_CYCLE', e: 'M_REG_CYCLE', s: 'M_REG_CYCLE', ok: 'valid', ok2: 'valid' }
    expect(codes(g)).toEqual(want)
    expect(codes(g, Object.keys(g).reverse())).toEqual(want)
  })

  it('a path between two cycles is downstream, not on a cycle — unless it closes a bigger one', () => {
    // cycle X ↔ Y reads P, P reads cycle A ↔ B; Q reads X
    const g: G = { a: ['b'], b: ['a'], p: ['a'], x: ['y', 'p'], y: ['x'], q: ['x'] }
    const want = { a: 'M_REG_CYCLE', b: 'M_REG_CYCLE', p: 'M_REG_DEPENDS_ON_INVALID', x: 'M_REG_CYCLE', y: 'M_REG_CYCLE', q: 'M_REG_DEPENDS_ON_INVALID' }
    for (const order of perms(Object.keys(g))) expect(codes(g, order), order.join('')).toEqual(want)
    // A also reads X: A → X → P → A joins both cycles and the path into one; Q stays downstream
    const g2: G = { ...g, a: ['b', 'x'] }
    const want2 = { ...want, p: 'M_REG_CYCLE' }
    for (const order of perms(Object.keys(g2))) expect(codes(g2, order), order.join('')).toEqual(want2)
  })

  it('long chains: no recursion, exact at any length', () => {
    const N = 20000
    // an acyclic chain r1 = 1, r_i = r_(i-1) + 1, declared backwards: every one valid
    const chain: { id: string; expr: string }[] = []
    for (let i = N; i >= 1; i--) chain.push({ id: `r${i}`, expr: i === 1 ? '1' : `@r${i - 1} + 1` })
    const ids = new Set(chain.map((r) => r.id))
    const base = { refKind: (id: string) => (ids.has(id) ? ('register' as const) : ('missing' as const)), poolCount: () => 0, paramValue: () => 0 }
    const acyclic = evaluateRegisters({ registers: chain, ...base })
    expect(acyclic.get(`r${N}`)).toEqual({ invalid: false, value: N })

    // the same chain downstream of a cycle (r1 and c read each other): r1 and c
    // on the cycle, every other link depends on an invalid Register
    const downstream = [...chain.slice(0, -1), { id: 'r1', expr: '@c' }, { id: 'c', expr: '@r1' }]
    ids.add('c')
    const d = evaluateRegisters({ registers: downstream, ...base })
    expect(codeOf(d.get('r1'))).toBe('M_REG_CYCLE')
    expect(codeOf(d.get('c'))).toBe('M_REG_CYCLE')
    let dependsOnInvalid = 0
    for (let i = 2; i <= N; i++) if (codeOf(d.get(`r${i}`)) === 'M_REG_DEPENDS_ON_INVALID') dependsOnInvalid++
    expect(dependsOnInvalid).toBe(N - 1)

    // one ring of N Registers (r1 reads rN): every one on the cycle, either declaration order
    const ring = chain.map((r) => (r.id === 'r1' ? { id: 'r1', expr: `@r${N}` } : r))
    for (const registers of [ring, [...ring].reverse()]) {
      const out = evaluateRegisters({ registers, ...base })
      let onCycle = 0
      for (let i = 1; i <= N; i++) if (codeOf(out.get(`r${i}`)) === 'M_REG_CYCLE') onCycle++
      expect(onCycle).toBe(N)
    }
  })

  it('every graph of up to 3 Registers (self-references included) and of 4 Registers without self-references, in every declaration order, matches the reachability rule', () => {
    let runs = 0
    for (const n of [1, 2, 3, 4]) {
      const ids = ['a', 'b', 'c', 'd'].slice(0, n)
      const pairs: [string, string][] = []
      // self-references included up to 3 Registers; the 4-Register set leaves
      // them out to keep the run short (self-references are also covered by
      // the separate cases above)
      for (const x of ids) for (const y of ids) if (n < 4 || x !== y) pairs.push([x, y])
      for (let mask = 0; mask < 1 << pairs.length; mask++) {
        const g: G = Object.fromEntries(ids.map((id) => [id, [] as string[]]))
        pairs.forEach(([x, y], i) => {
          if (mask & (1 << i)) g[x].push(y)
        })
        const want = expected(g)
        for (const order of perms(ids)) {
          runs++
          const got = codes(g, order)
          if (JSON.stringify(got) !== JSON.stringify(want)) {
            expect({ graph: g, order, got }).toEqual({ graph: g, order, got: want })
          }
        }
      }
    }
    // graphs × orders: 1 Register 2×1, 2: 16×2, 3: 512×6, 4 (no self-reference): 4096×24
    expect(runs).toBe(2 + 32 + 3072 + 98304)
  })
})
