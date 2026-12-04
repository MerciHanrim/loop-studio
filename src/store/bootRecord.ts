import { loadFromStorage } from '../model/serialize'

// #637 — the autosave record, read ONCE for the stores that start from it.
//
// A boot reads the record twice: `src/main.tsx` reads it on its own, before any
// store exists, to decide whether the recovery screen comes first; then, after
// that choice, the stores start and read it here, once. Before, each of the four
// readers (graphStore's creation, dataImportStore and frameStore at module load,
// projectStore through `bootProjectHeader`) parsed the whole record again.
//
// The first call reads the record as it is at that moment (after the recovery
// screen, and with whatever another tab saved in the meantime) through
// `loadFromStorage`, which holds a record this build cannot read; every later
// call returns that same result. It is kept for the session.
//
// BOOT ONLY. The result is the record as it was when the app started, not the
// record now: opening a document, saving, a reload of state from storage or any
// other read after the boot must never use it. The readers are listed in
// `bootRecord.test.ts`; a new caller fails there. The document is shared, so a
// reader takes its part and never changes it.

type BootRead = ReturnType<typeof loadFromStorage>

let read: { doc: BootRead } | undefined

/** the autosave record as the stores start from it: read on the first call, the same result after */
export function bootRecord(): BootRead {
  if (read === undefined) read = { doc: loadFromStorage() }
  return read.doc
}
