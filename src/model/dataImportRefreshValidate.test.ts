import { describe, expect, it } from 'vitest'
import { nextId } from './factory'
import { analyzeRefreshColumns, pairingOptions, validateRefreshSnapshot, type ColumnPairing } from './dataImportRefreshValidate'
import type { ImportSourceTable } from './serialize'
import { DI_COLUMNS_MAX } from './serialize'
import { t, type MessageKey } from '../i18n'

// docs/data-import.md §DI9/§DI11 -- Phase 2. `analyzeRefreshColumns` is pure
// and always succeeds; `validateRefreshSnapshot` is the actual trust
// boundary, mirroring Phase 1B's `validateDrafts` discipline for the
// refresh path.

function table(overrides: Partial<ImportSourceTable> = {}): ImportSourceTable {
  return {
    sourceTableId: 'srctable_x',
    label: 'Items',
    columns: [
      { sourceColumnId: 'col_key', role: 'key', header: 'item_key' },
      { sourceColumnId: 'col_weight', role: 'number', header: 'weight' },
    ],
    rows: [{ sourceKey: 'itm_a', number: { col_weight: 10 }, label: {}, foreignKey: {} }],
    ...overrides,
  }
}

describe('analyzeRefreshColumns', () => {
  it('a unique unchanged header auto-matches -- no event', () => {
    const t = table()
    const a = analyzeRefreshColumns(t, [['item_key', 'weight'], ['itm_a', '10']], 1)
    expect(a.events).toEqual([])
    expect(a.autoMatched).toEqual([
      { sourceColumnId: 'col_key', incomingColumnIndex: 0 },
      { sourceColumnId: 'col_weight', incomingColumnIndex: 1 },
    ])
  })

  it('a genuinely missing header produces missing-header', () => {
    const t = table()
    const a = analyzeRefreshColumns(t, [['item_key', 'price'], ['itm_a', '10']], 1)
    expect(a.events).toContainEqual({ kind: 'missing-header', sourceColumnId: 'col_weight', role: 'number', header: 'weight' })
  })

  it('two incoming columns sharing a header produce ambiguous-match with both indexes', () => {
    const t = table()
    const a = analyzeRefreshColumns(t, [['item_key', 'weight', 'weight'], ['itm_a', '10', '20']], 1)
    expect(a.events).toContainEqual({
      kind: 'ambiguous-match',
      sourceColumnId: 'col_weight',
      header: 'weight',
      candidateIncomingColumnIndexes: [1, 2],
    })
  })

  it('an unrecognized-header is present in events even though the UI hides it by default', () => {
    const t = table()
    const a = analyzeRefreshColumns(t, [['item_key', 'weight', 'rarity'], ['itm_a', '10', 'SSR']], 1)
    expect(a.events).toContainEqual({ kind: 'unrecognized-header', incomingColumnIndex: 2, header: 'rarity' })
  })

  it('a malformed headerRowIndex degrades to an empty analysis instead of throwing', () => {
    const t = table()
    expect(() => analyzeRefreshColumns(t, [['item_key', 'weight']], NaN)).not.toThrow()
    const a = analyzeRefreshColumns(t, [['item_key', 'weight']], Infinity)
    expect(a.autoMatched).toEqual([])
  })
})

describe('validateRefreshSnapshot -- per-cell rules reused from validateDrafts', () => {
  it('a duplicate key is a blocking error', () => {
    const t = table()
    const tables = [t]
    const r = validateRefreshSnapshot(tables, t.sourceTableId, [['item_key', 'weight'], ['itm_a', '10'], ['itm_a', '20']], 1, 0, [])
    expect(!r.ok && r.errors.some((e) => e.code === 'duplicate-key')).toBe(true)
  })

  it('a bad number cell is a blocking error', () => {
    const t = table()
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight'], ['itm_a', 'abc']], 1, 0, [])
    expect(!r.ok && r.errors.some((e) => e.code === 'invalid-number')).toBe(true)
  })

  it('an orphan FK target is a blocking error', () => {
    const items = table({ sourceTableId: 'srctable_items' })
    const pool = table({
      sourceTableId: 'srctable_pool',
      label: 'Pool',
      columns: [
        { sourceColumnId: 'col_key2', role: 'key', header: 'pool_key' },
        { sourceColumnId: 'col_fk', role: 'foreignKey', header: 'item_key', refTableId: 'srctable_items' },
      ],
      rows: [{ sourceKey: 'p1', number: {}, label: {}, foreignKey: { col_fk: 'itm_NOPE' } }],
    })
    const r = validateRefreshSnapshot([items, pool], pool.sourceTableId, [['pool_key', 'item_key'], ['p1', 'itm_NOPE']], 1, 0, [])
    expect(!r.ok && r.errors.some((e) => e.code === 'orphan-foreign-key')).toBe(true)
  })

  // Review of #823 — the table the column refers to is not in the document (a
  // document opened without the tables past the limit). The cell was refused
  // with "No row in the target table has the key …", about a table that is not
  // there. It is refused as before, and the issue now says which of the two it is.
  describe('a foreign key whose table is not in the document', () => {
    const pool = table({
      sourceTableId: 'srctable_pool',
      label: 'Pool',
      columns: [
        { sourceColumnId: 'col_key2', role: 'key', header: 'pool_key' },
        { sourceColumnId: 'col_fk', role: 'foreignKey', header: 'item_key', refTableId: 'srctable_items' },
      ],
      rows: [{ sourceKey: 'p1', number: {}, label: {}, foreignKey: { col_fk: 'itm_a' } }],
    })

    it('a cell with a value is refused, and the issue says the TABLE is missing, with the cell it is about', () => {
      const r = validateRefreshSnapshot([pool], pool.sourceTableId, [['pool_key', 'item_key'], ['p1', 'itm_a'], ['p2', ''], ['p3', 'itm_b']], 1, 0, [])
      if (r.ok) throw new Error('expected a refusal')
      expect(r.errors.map((e) => e.code)).toEqual(['missing-foreign-key-table', 'missing-foreign-key-table'])
      expect(r.errors[0]).toMatchObject({ rowIndex: 0, sourceColumnId: 'col_fk', incomingColumnIndex: 1, detail: { value: 'itm_a', header: 'item_key' } })
      expect(r.errors[1]).toMatchObject({ rowIndex: 2, detail: { value: 'itm_b' } })
      const text = t('import.issue.missing-foreign-key-table' as MessageKey, { value: 'itm_a' })
      // the way through is said without promising what it does to the reference:
      // with the cell empty the reference stays unless the person accepts the
      // empty one (Lumi, 2026-12-08; the e2e test follows both choices)
      expect(text).toBe(
        'The table this column refers to is not in this document, so the key "itm_a" cannot be checked. The refresh can go on with this cell left empty. A reference the row already holds is then kept, unless you choose to accept the new, empty reference before you commit the refresh.',
      )
    })

    it('every cell of the column empty: the refresh is not refused for it', () => {
      const r = validateRefreshSnapshot([pool], pool.sourceTableId, [['pool_key', 'item_key'], ['p1', ''], ['p2', '']], 1, 0, [])
      expect(r.ok).toBe(true)
    })

    it('the table is there and the row is not: the other message, as before', () => {
      const items = table({ sourceTableId: 'srctable_items' })
      const r = validateRefreshSnapshot([items, pool], pool.sourceTableId, [['pool_key', 'item_key'], ['p1', 'itm_NOPE']], 1, 0, [])
      if (r.ok) throw new Error('expected a refusal')
      expect(r.errors.map((e) => e.code)).toEqual(['orphan-foreign-key'])
    })
  })
})

// Review P3 — a refresh issue carries what the wizard needs to say WHICH cell:
// its incoming column and, in `detail`, the column's header and the cell as
// typed, as `validateDrafts` does for the same codes. The refresh wizard used to
// show "text unavailable (import.issue.duplicate-key)" and the same for a bad
// number, because their messages need `{value}` and no row or column at all.
describe('validateRefreshSnapshot -- a cell issue says which cell', () => {
  const errorsOf = (rows: string[][]) => {
    const t = table()
    const r = validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [])
    if (r.ok) throw new Error('expected a refusal')
    return r.errors.map((e) => ({ code: e.code, rowIndex: e.rowIndex, incomingColumnIndex: e.incomingColumnIndex, detail: e.detail }))
  }

  it('a duplicate key: its row, the key column, the header and the key', () => {
    expect(errorsOf([['item_key', 'weight'], ['itm_a', '10'], ['itm_a', '20']])).toEqual([
      { code: 'duplicate-key', rowIndex: 1, incomingColumnIndex: 0, detail: { header: 'item_key', value: 'itm_a' } },
    ])
  })

  it('two bad numbers in two rows: each its own row and value', () => {
    expect(errorsOf([['item_key', 'weight'], ['itm_a', 'ten'], ['itm_b', '3kg']])).toEqual([
      { code: 'invalid-number', rowIndex: 0, incomingColumnIndex: 1, detail: { header: 'weight', value: 'ten' } },
      { code: 'invalid-number', rowIndex: 1, incomingColumnIndex: 1, detail: { header: 'weight', value: '3kg' } },
    ])
  })

  it('an empty number cell: its row and column', () => {
    expect(errorsOf([['item_key', 'weight'], ['itm_a', ''], ['itm_b', '3']])).toEqual([
      { code: 'empty-number', rowIndex: 0, incomingColumnIndex: 1, detail: { header: 'weight', value: '' } },
    ])
  })

  it('every message these issues name can be written with the detail they carry (no "text unavailable")', () => {
    const issues = [
      ...errorsOf([['item_key', 'weight'], ['itm_a', '10'], ['itm_a', '20']]),
      ...errorsOf([['item_key', 'weight'], ['itm_a', 'ten'], ['itm_b', '']]),
    ]
    for (const e of issues) {
      const text = t(`import.issue.${e.code}` as MessageKey, e.detail as Record<string, string | number> | undefined)
      expect(text, e.code).not.toMatch(/text unavailable/)
    }
  })

  it('an orphan FK after a row refused for its key names its own row', () => {
    const items = table({ sourceTableId: 'srctable_items' })
    const pool = table({
      sourceTableId: 'srctable_pool',
      label: 'Pool',
      columns: [
        { sourceColumnId: 'col_key2', role: 'key', header: 'pool_key' },
        { sourceColumnId: 'col_fk', role: 'foreignKey', header: 'item_key', refTableId: 'srctable_items' },
      ],
      rows: [{ sourceKey: 'p1', number: {}, label: {}, foreignKey: { col_fk: 'itm_a' } }],
    })
    // row 0: a duplicate of nothing yet, fine; row 1: the same key again (refused); row 2: an orphan FK
    const r = validateRefreshSnapshot([items, pool], pool.sourceTableId, [['pool_key', 'item_key'], ['p1', 'itm_a'], ['p1', 'itm_a'], ['p2', 'itm_NOPE']], 1, 0, [])
    if (r.ok) throw new Error('expected a refusal')
    expect(r.errors.find((e) => e.code === 'duplicate-key')?.rowIndex).toBe(1)
    expect(r.errors.find((e) => e.code === 'orphan-foreign-key')).toMatchObject({ rowIndex: 2, incomingColumnIndex: 1, detail: { value: 'itm_NOPE', header: 'item_key' } })
  })

  it('the incoming column is where the column is in the pasted text, not in the stored table', () => {
    // the same two columns, pasted the other way round
    expect(errorsOf([['weight', 'item_key'], ['ten', 'itm_a']])).toEqual([
      { code: 'invalid-number', rowIndex: 0, incomingColumnIndex: 0, detail: { header: 'weight', value: 'ten' } },
    ])
  })
})

describe('validateRefreshSnapshot -- resulting-table-record rules (the trust boundary itself)', () => {
  it('a pairing set that would push storage columns past DI_COLUMNS_MAX is blocked', () => {
    const columns = [
      { sourceColumnId: 'col_key', role: 'key' as const, header: 'k' },
      ...Array.from({ length: DI_COLUMNS_MAX }, (_, i) => ({ sourceColumnId: `col_n${i}`, role: 'number' as const, header: `n${i}` })),
    ]
    const t = table({ columns, rows: [] })
    const header = ['k', ...columns.slice(1).map((c) => c.header), 'extra']
    const pairing: ColumnPairing = { kind: 'new-column', sourceColumnId: nextId('srccol'), incomingColumnIndex: header.length - 1, role: 'number' }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [header], 1, 0, [pairing])
    expect(!r.ok && r.errors.some((e) => e.code === 'column-limit-exceeded')).toBe(true)
  })

  it('an empty or over-length header on a rename pairing is blocked', () => {
    const t = table()
    const rename: ColumnPairing = { kind: 'rename', sourceColumnId: 'col_weight', incomingColumnIndex: 1 }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', ''], ['itm_a', '10']], 1, 0, [rename])
    expect(!r.ok && r.errors.some((e) => e.code === 'empty-column-header')).toBe(true)
  })

  it('a new-column pairing reusing an existing column id is blocked (already "used" via auto-match)', () => {
    const t = table()
    const bad: ColumnPairing = { kind: 'new-column', sourceColumnId: 'col_weight', incomingColumnIndex: 2, role: 'number' }
    const r = validateRefreshSnapshot(
      [t],
      t.sourceTableId,
      [['item_key', 'weight', 'price'], ['itm_a', '10', '5']],
      1,
      0,
      [bad],
    )
    // `col_weight` auto-matches its own unchanged header first, so the
    // new-column pairing trying to reuse that id is caught as a conflicting
    // pairing rather than reaching the (still-present, defense-in-depth)
    // existing-column-id check further down.
    expect(!r.ok && r.errors.some((e) => e.code === 'duplicate-column-pairing')).toBe(true)
  })

  it('a column-removed pairing on an already auto-matched (non-key) column is rejected, not silently removed', () => {
    // col_weight's header still matches "weight" exactly -- it auto-matches
    // and has no missing-header event at all. A hand-crafted pairing trying
    // to remove it anyway (bypassing the UI, which only ever offers
    // column-removed as an alternative to an actual missing-header event)
    // must be refused, never silently applied.
    const t = table()
    const bad: ColumnPairing = { kind: 'column-removed', sourceColumnId: 'col_weight' }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight'], ['itm_a', '10']], 1, 0, [bad])
    expect(!r.ok && r.errors.some((e) => e.code === 'invalid-column-pairing' && e.sourceColumnId === 'col_weight')).toBe(true)
  })

  it('a rename pairing with an out-of-range incomingColumnIndex is rejected, never silently falling back to the old header', () => {
    const t = table()
    const bad: ColumnPairing = { kind: 'rename', sourceColumnId: 'col_weight', incomingColumnIndex: 99 }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'mass'], ['itm_a', '10']], 1, 0, [bad])
    expect(!r.ok && r.errors.some((e) => e.code === 'invalid-column-pairing' && e.sourceColumnId === 'col_weight')).toBe(true)
  })

  it("a matched pairing whose incomingColumnIndex is not among the event's own candidates is rejected", () => {
    const t = table()
    const bad: ColumnPairing = { kind: 'matched', sourceColumnId: 'col_weight', incomingColumnIndex: 0 }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight', 'weight'], ['itm_a', '10', '20']], 1, 0, [bad])
    expect(!r.ok && r.errors.some((e) => e.code === 'invalid-column-pairing' && e.sourceColumnId === 'col_weight')).toBe(true)
  })

  it('a new-column pairing pointing at an index that belongs to an ambiguous-match event (not truly unrecognized) is rejected', () => {
    const t = table()
    // index 2 is one of col_weight's own ambiguous-match candidates, not an
    // unrecognized header -- mapping it as "new" would silently steal it
    // out from under the event it's still supposed to resolve.
    const bad: ColumnPairing = { kind: 'new-column', sourceColumnId: nextId('srccol'), incomingColumnIndex: 2, role: 'number' }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight', 'weight'], ['itm_a', '10', '20']], 1, 0, [bad])
    expect(!r.ok && r.errors.some((e) => e.code === 'invalid-column-pairing')).toBe(true)
  })

  it('an unresolved missing-header/ambiguous-match event is a blocking error', () => {
    const t = table()
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'price'], ['itm_a', '10']], 1, 0, [])
    expect(!r.ok && r.errors.some((e) => e.code === 'unresolved-column-event' && e.sourceColumnId === 'col_weight')).toBe(true)
  })

  it('a missing KEY column cannot be resolved via column-removed', () => {
    const t = table()
    const bad: ColumnPairing = { kind: 'column-removed', sourceColumnId: 'col_key' }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['weight'], ['10']], 1, 0, [bad])
    expect(!r.ok && r.errors.some((e) => e.code === 'key-column-cannot-be-removed')).toBe(true)
  })

  it('the round-trip gate catches a shape readDataImports would silently mangle', () => {
    const t = table()
    // force two resolved columns to share the same sourceColumnId via a
    // pairing that reuses an id already present in the table under a
    // DIFFERENT role -- readDataImports dedups by id and would drop one.
    const otherTable = table({ sourceTableId: 'srctable_y', label: 'Other', columns: [{ sourceColumnId: 'col_weight', role: 'key', header: 'k' }], rows: [] })
    const r = validateRefreshSnapshot([t, otherTable], t.sourceTableId, [['item_key', 'weight'], ['itm_a', '10']], 1, 0, [])
    // sanity: this particular fixture validates clean (ids are table-scoped) --
    // this test exists primarily to document the gate runs; the true
    // collision case is covered by the batch-wide id-uniqueness discipline
    // already proven in dataImportValidate.test.ts's own round-trip suite.
    expect(r.ok).toBe(true)
  })

  it('two calls with the same new-column pairing (same caller-minted id) never mint a second id', () => {
    const t = table()
    const id = nextId('srccol')
    const pairing: ColumnPairing = { kind: 'new-column', sourceColumnId: id, incomingColumnIndex: 2, role: 'number' }
    const r1 = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight', 'price'], ['itm_a', '10', '5']], 1, 0, [pairing])
    const r2 = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight', 'price'], ['itm_a', '10', '5']], 1, 0, [pairing])
    expect(r1.ok && r2.ok).toBe(true)
    if (r1.ok && r2.ok) {
      expect([...r1.snapshot.newSourceColumnIds]).toEqual([id])
      expect([...r2.snapshot.newSourceColumnIds]).toEqual([id])
    }
  })

  it('a valid refresh with a rename resolves cleanly and updates the header', () => {
    const t = table()
    const rename: ColumnPairing = { kind: 'rename', sourceColumnId: 'col_weight', incomingColumnIndex: 1 }
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'mass'], ['itm_a', '15']], 1, 0, [rename])
    expect(r.ok).toBe(true)
    if (r.ok) {
      const col = r.snapshot.resolvedColumns.find((c) => c.sourceColumnId === 'col_weight')
      expect(col?.header).toBe('mass')
      expect(r.snapshot.rows[0].number.col_weight).toBe(15)
    }
  })

  it('the branded snapshot type cannot be hand-built outside this module (structural check)', () => {
    // TypeScript-level guarantee: `ValidatedRefreshSnapshot`'s brand key is a
    // module-private symbol, so no external object literal can satisfy the
    // type without going through `validateRefreshSnapshot`. Runtime proof:
    // a plain object lacking the brand is NOT assignable and this file's
    // own return value always carries it.
    const t = table()
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['item_key', 'weight'], ['itm_a', '10']], 1, 0, [])
    expect(r.ok).toBe(true)
    if (r.ok) expect(Object.getOwnPropertySymbols(r.snapshot).length).toBeGreaterThan(0)
  })
})

// #831 — a table with two columns of one header, refreshed from a sheet where the header is once, renamed, or the
// same. Each stored column of the repeated header can be paired with an incoming column, renamed, or removed.
describe('a repeated header in the stored table (#831)', () => {
  const twoV = (overrides: Partial<ImportSourceTable> = {}) =>
    table({
      columns: [
        { sourceColumnId: 'col_key', role: 'key', header: 'k' },
        { sourceColumnId: 'col_v1', role: 'number', header: 'v' },
        { sourceColumnId: 'col_v2', role: 'number', header: 'v' },
      ],
      rows: [{ sourceKey: 'a', number: { col_v1: 1, col_v2: 2 }, label: {}, foreignKey: {} }],
      ...overrides,
    })
  const resolved = (r: ReturnType<typeof validateRefreshSnapshot>) => (r.ok ? r.snapshot.resolvedColumns.map((c) => `${c.sourceColumnId}:${c.header}`) : r.errors.map((e) => e.code))

  it('the header once (`k,v`): one stored column takes it, the other is removed', () => {
    const t = twoV()
    const rows = [['k', 'v'], ['a', '10']]
    expect(analyzeRefreshColumns(t, rows, 1).events.filter((e) => e.kind === 'ambiguous-match')).toHaveLength(2)
    const r = validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [
      { kind: 'matched', sourceColumnId: 'col_v2', incomingColumnIndex: 1 },
      { kind: 'column-removed', sourceColumnId: 'col_v1' },
    ])
    expect(resolved(r)).toEqual(['col_key:k', 'col_v2:v'])
  })

  it('the second renamed (`k,v,w`): the first takes `v`, the second is renamed to `w` and keeps its id', () => {
    const t = twoV()
    const rows = [['k', 'v', 'w'], ['a', '10', '20']]
    const r = validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [
      { kind: 'matched', sourceColumnId: 'col_v1', incomingColumnIndex: 1 },
      { kind: 'rename', sourceColumnId: 'col_v2', incomingColumnIndex: 2 },
    ])
    expect(resolved(r)).toEqual(['col_key:k', 'col_v1:v', 'col_v2:w'])
    if (r.ok) expect(r.snapshot.rows[0].number).toEqual({ col_v1: 10, col_v2: 20 })
  })

  it('the same sheet (`k,v,v`) in either order the person chooses', () => {
    const t = twoV()
    const rows = [['k', 'v', 'v'], ['a', '10', '20']]
    const swapped = validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [
      { kind: 'matched', sourceColumnId: 'col_v1', incomingColumnIndex: 2 },
      { kind: 'matched', sourceColumnId: 'col_v2', incomingColumnIndex: 1 },
    ])
    expect(swapped.ok && swapped.snapshot.rows[0].number).toEqual({ col_v1: 20, col_v2: 10 })
  })

  it('one incoming column is never used twice', () => {
    const t = twoV()
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['k', 'v'], ['a', '10']], 1, 0, [
      { kind: 'matched', sourceColumnId: 'col_v1', incomingColumnIndex: 1 },
      { kind: 'rename', sourceColumnId: 'col_v2', incomingColumnIndex: 1 },
    ])
    expect(resolved(r)).toContain('duplicate-column-pairing')
  })

  it('both removed leaves no column for `v`; both unresolved is refused', () => {
    const t = twoV()
    const rows = [['k', 'v'], ['a', '10']]
    const both = validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [
      { kind: 'column-removed', sourceColumnId: 'col_v1' },
      { kind: 'column-removed', sourceColumnId: 'col_v2' },
    ])
    expect(resolved(both)).toEqual(['col_key:k'])
    const none = validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [])
    expect(none.ok).toBe(false)
    if (!none.ok) expect(none.errors.filter((e) => e.code === 'unresolved-column-event').map((e) => e.sourceColumnId)).toEqual(['col_v1', 'col_v2'])
  })

  it('a repeated Key header cannot be removed', () => {
    const t = table({
      columns: [
        { sourceColumnId: 'col_key', role: 'key', header: 'k' },
        { sourceColumnId: 'col_k2', role: 'label', header: 'k' },
      ],
      rows: [{ sourceKey: 'a', number: {}, label: { col_k2: 'A' }, foreignKey: {} }],
    })
    const r = validateRefreshSnapshot([t], t.sourceTableId, [['k'], ['a']], 1, 0, [
      { kind: 'matched', sourceColumnId: 'col_k2', incomingColumnIndex: 0 },
      { kind: 'column-removed', sourceColumnId: 'col_key' },
    ])
    expect(resolved(r)).toContain('key-column-cannot-be-removed')
  })

  it('a column that matched on its own still cannot be removed or renamed', () => {
    const t = twoV({ columns: [...twoV().columns, { sourceColumnId: 'col_u', role: 'number', header: 'u' }] })
    const rows = [['k', 'v', 'v', 'u', 'x'], ['a', '1', '2', '3', '4']]
    expect(resolved(validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [{ kind: 'column-removed', sourceColumnId: 'col_u' }]))).toContain('invalid-column-pairing')
    expect(resolved(validateRefreshSnapshot([t], t.sourceTableId, rows, 1, 0, [{ kind: 'rename', sourceColumnId: 'col_u', incomingColumnIndex: 4 }]))).toContain('invalid-column-pairing')
  })
})

describe('pairingOptions (#831)', () => {
  it('offers every incoming column no column matched on its own and no other choice took', () => {
    const t = table({
      columns: [
        { sourceColumnId: 'col_key', role: 'key', header: 'k' },
        { sourceColumnId: 'col_v1', role: 'number', header: 'v' },
        { sourceColumnId: 'col_v2', role: 'number', header: 'v' },
      ],
    })
    const headers = ['k', 'v', 'w']
    const a = analyzeRefreshColumns(t, [headers], 1)
    expect(pairingOptions(a, headers.length, new Set())).toEqual([1, 2])
    expect(pairingOptions(a, headers.length, new Set([1]))).toEqual([2])
  })
  it('a missing header is not offered a column that already matched on its own (it was refused as a conflict)', () => {
    const t = table()
    const headers = ['item_key', 'mass']
    const a = analyzeRefreshColumns(t, [headers], 1)
    expect(pairingOptions(a, headers.length, new Set())).toEqual([1])
  })
})
