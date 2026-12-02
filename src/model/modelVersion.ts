/**
 * The document's model-semantics version and the capability checks code asks
 * of it (SEMANTICS-M2.md §M2-1; #471, the version boundary of the kinds
 * contract).
 *
 * A version is a point on one axis: `loop-studio/graph` is 1, `/graph/2` is 2,
 * and a later meaning is a later number. What a version ENABLES is kept by
 * every version after it, so code never asks `modelVersion === 2` — that reads
 * a newer document as v1 — it asks for the capability, and the capability is a
 * `>=`. The readable set is the versions `MODEL_VERSION_SCHEMAS` gives a schema
 * string; a version the table names with `null` is one no document can declare
 * yet (fail-closed on open, §M2-1).
 */

/** #629 — THE table of model-semantics versions: every version this build can
 *  NAME, with the envelope `schema` string a document declares it by (§M2-1).
 *  `null` marks a version this build names but cannot read yet: no document
 *  may declare it, so a file that does fails closed on open and the writer
 *  refuses it. Everything below is derived from it — the version type, the
 *  read and write lookups, and the highest readable version — so the list is
 *  written once. (The capability checks further down keep their own numbers:
 *  each says the version its feature began at.) */
export const MODEL_VERSION_SCHEMAS = {
  1: 'loop-studio/graph',
  2: 'loop-studio/graph/2',
  /** loop-model/3 (SEMANTICS-M3.md §M3-1) — a document with a kinds table */
  3: 'loop-studio/graph/3',
  /** loop-model/4 (SEMANTICS-M4.md §M4-1) — a document with units or a step length */
  4: 'loop-studio/graph/4',
  /** loop-model/5 (SEMANTICS-M5.md §M5-1) — a document with timetables */
  5: 'loop-studio/graph/5',
  /** loop-model/6 (SEMANTICS-M6.md §M6-1) — a document with run rules */
  6: 'loop-studio/graph/6',
  /** loop-model/7 (SEMANTICS-M7.md §M7-1) — a document with a table of what a line can move */
  7: 'loop-studio/graph/7',
} as const satisfies Record<number, string | null>

/** The model-semantics versions this build can name (the table's keys).
 *  Reading one is a separate question: see `schemaLookups`. */
export type ModelSemanticsVersion = keyof typeof MODEL_VERSION_SCHEMAS

/** the lookups a version table gives: which version a `schema` string declares
 *  (`null` for any string the table does not READ), which `schema` a version
 *  is written with (a throw for a version it cannot write: unnamed, or named
 *  but not readable), and the highest readable version. One builder, so the
 *  module's table and a test's table go through the same code. */
export function schemaLookups<V extends number>(table: Readonly<Record<V, string | null>>): {
  versionForSchema: (schema: unknown) => V | null
  schemaForVersion: (version: V | undefined) => string
  highestReadable: V
} {
  const readable = (Object.entries(table) as [string, string | null][]).flatMap(([v, schema]) => (schema === null ? [] : [[Number(v) as V, schema] as const]))
  const bySchema = new Map<string, V>(readable.map(([v, schema]) => [schema, v]))
  const byVersion = new Map<number, string>(readable)
  return {
    versionForSchema: (schema) => (typeof schema === 'string' ? (bySchema.get(schema) ?? null) : null),
    schemaForVersion: (version) => {
      const schema = byVersion.get((version ?? 1) as number)
      // A version this build names but cannot yet declare: writing it with an
      // older envelope would be the silent downgrade the capability checks
      // exist to prevent, so refuse loudly instead.
      if (schema === undefined) throw new Error(`model-semantics version ${version} has no schema string in this build`)
      return schema
    },
    highestReadable: readable.reduce((max, [v]) => (v > max ? v : max), readable[0][0]),
  }
}

const LOOKUPS = schemaLookups<ModelSemanticsVersion>(MODEL_VERSION_SCHEMAS)
/** The envelope `schema` string a document of this model-semantics version is
 *  written with (§M2-1). The ONE writer-side mapping — `serialize()` and the
 *  `loop-revision/*` file builder both go through it, so a v2 document can
 *  never again be written with a v1 envelope. */
export const schemaForModelVersion = LOOKUPS.schemaForVersion
/** The model-semantics version a `schema` string denotes, or `null` if the
 *  string is not a Loop Studio graph schema this build reads (⇒ the reader
 *  rejects it). */
export const modelVersionForSchema = LOOKUPS.versionForSchema
/** the highest model-semantics version this build reads: a `loop-studio/graph/<n>`
 *  above it is "newer" (the unreadable-record notice says so) */
export const HIGHEST_READABLE_MODEL_VERSION = LOOKUPS.highestReadable

/** loop-model/2 and later — the model layer (SEMANTICS-M2.md): a `resource`
 *  flow may be an `@id` Parameter reference, an activator may compare against a
 *  Parameter term, a Parameter's `value` is engine input (#409), a Gate's
 *  chance may come from a Parameter, and the projection carries the §M2-8
 *  discriminator. Absent reads as 1 (a plain `loop-studio/graph` file). */
export function hasModelLayer(modelVersion: ModelSemanticsVersion | number | undefined): boolean {
  return (modelVersion ?? 1) >= 2
}

/** loop-model/3 and later — the kinds table (SEMANTICS-M3.md): a document may
 *  declare resource kinds, opt a kind into per-kind conservation and name its
 *  base unit; the engine reads every connection's kind and refuses a run where
 *  a conserved kind is involved and a recipe is broken or cannot be computed.
 *  A `kinds` key on a document of an earlier version is not read (§M3-1). */
export function hasKindsTable(modelVersion: ModelSemanticsVersion | number | undefined): boolean {
  return (modelVersion ?? 1) >= 3
}

/** loop-model/4 and later — units and the step length (SEMANTICS-M4.md): a
 *  kind may declare amount units and rate units, a document its step length,
 *  and a number field of a declared kind keeps its authored unit; the engine
 *  reads the derived value. `units`, `rateUnits`, `time` and a field's `unit`
 *  on a document of an earlier version are not read (§M4-1). */
export function hasUnits(modelVersion: ModelSemanticsVersion | number | undefined): boolean {
  return (modelVersion ?? 1) >= 4
}

/** loop-model/5 and later — timetables (SEMANTICS-M5.md): a document may hold
 *  named lists of times and rates, and a resource flow may read one as
 *  `~id`. A `timetables` key on a document of an earlier version is not read,
 *  and a leading `~` there is the unparseable literal it always was. */
export function hasTimetables(modelVersion: ModelSemanticsVersion | number | undefined): boolean {
  return (modelVersion ?? 1) >= 5
}

/** loop-model/6 and later — run rules (SEMANTICS-M6.md): a Converter may hold a rule
 *  that reads a tank and a timetable and sets the fraction its group may run at. A
 *  `run` key on a document of an earlier version is not read. */
export function hasRunRules(modelVersion: ModelSemanticsVersion | number | undefined): boolean {
  return (modelVersion ?? 1) >= 6
}
/** loop-model/7 and later — a table's meaning (SEMANTICS-M7.md, #519): a table may say
 *  that its rate is what a line can move (`"means": "available"`), not what it should
 *  move. A `means` key on a document of an earlier version is not read. */
export function hasTableMeaning(modelVersion: ModelSemanticsVersion | number | undefined): boolean {
  return (modelVersion ?? 1) >= 7
}

/** The §M2-8 discriminator a model-layer document's canonical projection and
 *  digest carry (`"loop-model/2"` for version 2, `"loop-model/N"` for N), and
 *  `undefined` for a version-1 document, whose bytes stay untouched (M2-INV-9). */
export function modelSemanticsLabel(modelVersion: ModelSemanticsVersion | number | undefined): ModelSemanticsLabel | undefined {
  return hasModelLayer(modelVersion) ? `loop-model/${modelVersion as number}` : undefined
}

export type ModelSemanticsLabel = `loop-model/${number}`

/** `true` for a string shaped like the §M2-8 discriminator of any model-layer version. */
export function isModelSemanticsLabel(v: unknown): v is ModelSemanticsLabel {
  return typeof v === 'string' && /^loop-model\/[1-9]\d*$/.test(v) && v !== 'loop-model/1'
}
