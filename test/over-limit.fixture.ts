// issue #823 — a document that holds `count` imported tables, for the tests of
// what happens past the 64-table limit. No version of the app makes one any
// more (the import refuses the 65th table); a version before that fix did, and
// a file, a link or a saved diagram from it can still arrive.
//
// Tables are T01, T02, ... in file order, one row each. A Parameter that came
// from table `i` is named `T<i> · a · n` and carries that table's id, the row
// key and the column id, as an import writes them. `Plain` is a Parameter that
// came from no table.

const pad = (i: number): string => String(i).padStart(2, '0')

export const tableName = (i: number): string => `T${pad(i)}`
export const tableId = (i: number): string => `srctable_${pad(i)}`
export const parameterName = (i: number): string => `${tableName(i)} · a · n`
export const parameterId = (i: number): string => `par_${pad(i)}`

export type OverLimitFixtureDoc = {
  schema: string
  version: number
  nodes: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }[]
  edges: unknown[]
  dataImports: { sourceTableId: string; label: string; columns: unknown[]; rows: unknown[] }[]
}

/** the document; `parametersOf` lists the tables that made a Parameter */
export function overLimitDoc(count: number, parametersOf: readonly number[] = [1, 64, 65]): OverLimitFixtureDoc {
  return {
    schema: 'loop-studio/graph',
    version: 1,
    nodes: [
      { id: 'pool', type: 'pool', position: { x: 0, y: 0 }, data: { kind: 'pool', label: 'Stock', initial: 3 } },
      { id: 'plain', type: 'parameter', position: { x: 0, y: 160 }, data: { kind: 'parameter', label: 'Plain', value: 5 } },
      ...parametersOf
        .filter((i) => i <= count)
        .map((i, k) => ({
          id: parameterId(i),
          type: 'parameter',
          position: { x: 240 * (k + 1), y: 160 },
          data: { kind: 'parameter', label: parameterName(i), value: i, sourceTableId: tableId(i), sourceKey: 'a', sourceColumnId: 'srccol_n', labelAutoComposed: true },
        })),
    ],
    edges: [],
    dataImports: Array.from({ length: count }, (_, k) => ({
      sourceTableId: tableId(k + 1),
      label: tableName(k + 1),
      columns: [
        { sourceColumnId: 'srccol_k', role: 'key', header: 'k' },
        { sourceColumnId: 'srccol_n', role: 'number', header: 'n' },
      ],
      rows: [{ sourceKey: 'a', number: { srccol_n: k + 1 }, label: {}, foreignKey: {} }],
    })),
  }
}

export const overLimitDocText = (count: number, parametersOf?: readonly number[]): string => JSON.stringify(overLimitDoc(count, parametersOf))
