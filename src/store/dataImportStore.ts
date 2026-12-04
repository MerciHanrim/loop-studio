import { create } from 'zustand'
import { setDataImportHistorySidecar } from './graphStore'
import { type ImportSourceTable } from '../model/serialize'
import { bootRecord } from './bootRecord'

// docs/data-import.md (`loop-revision/8`, `SEMANTICS-R8.md`) — the CURRENT
// saved data-import source records. It mirrors `frameStore`'s undo-sidecar
// pattern exactly (`SEMANTICS-R5.md` §SF11 precedent) so a graph undo / redo,
// and every document load, restores them together with the graph — no
// separate history entry.
//
// Deliberately minimal: `loadTables` / `snapshot` (load + serialize) are the
// whole surface, and it has no mutation of its own. The import wizard and the
// refresh wizard (src/components/dataImport/) change the records only through
// the graph store's atomic actions — `commitDataImport`, `commitRefresh` and
// `renameDataImportTable` — which take one history entry each and write the
// new set through the sidecar below, so a batch and its records always move
// together (#423: this header used to say no UI wrote them yet).

// #634 — the tables are SHARED, never copied: `loadTables` keeps the array it is
// given and `snapshot` returns the store's own, so the store, every undo-history
// entry, the autosave and an Export read the same objects. That holds because
// nothing writes a table in place: every writer (an import, a refresh, a rename)
// builds new tables and a new array, and a reader only reads. Copying them was a
// guard against an in-place edit path that never came, and it cost a full copy of
// every row per history entry (100 entries held about 1.2 GB at 2 × 20,000 rows).
// `dataImportShared.test.ts` runs every writer, Undo and Redo over deep-frozen
// tables, so a write into one fails there.

type DataImportStore = {
  tables: readonly ImportSourceTable[]

  /** document load / undo sidecar (NO history of their own) — replace the
   *  whole set with a document's saved records (or `[]`), kept as given (not
   *  copied; never written in place). Mirrors `frameStore.loadFrames`. */
  loadTables: (saved: readonly ImportSourceTable[] | null) => void
  /** the records for `serialize` / autosave / the undo sidecar: the store's own
   *  array, not a copy (read only). */
  snapshot: () => readonly ImportSourceTable[]
}

export const useDataImportStore = create<DataImportStore>((set, get) => ({
  tables: [],

  loadTables: (saved) => {
    set({ tables: Array.isArray(saved) ? saved : [] })
  },

  snapshot: () => get().tables,
}))

// Register the saved-records undo sidecar: `graphStore` captures `snapshot()`
// into every history entry and calls `loadTables()` on an undo / redo (and on
// `loadDoc` / `loadGraph` / `newGraph`), mirroring `frameStore`'s own
// registration exactly.
setDataImportHistorySidecar({
  get: () => useDataImportStore.getState().snapshot(),
  set: (snap) => useDataImportStore.getState().loadTables(snap as ImportSourceTable[] | null),
})

// Cold boot — `graphStore` seeds nodes/edges from the autosave record before
// this module registers the sidecar; seed the saved data-import records from
// the same record here so a plain reload restores them, mirroring
// `frameStore`'s own boot seeding.
try {
  const booted = bootRecord() // #637 — the record graphStore already read
  if (booted?.dataImports?.length) useDataImportStore.getState().loadTables(booted.dataImports)
} catch {
  /* no storage / bad record — start with no data-import records */
}
