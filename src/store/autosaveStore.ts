import { create } from 'zustand'
import type { SaveToStorageResult } from '../model/serialize'

// Audit ①-4 — the autosave write used to swallow every failure: with a
// document over this browser's localStorage quota (reproduced with two
// 20k-row data-import tables on Chromium, whose per-origin quota is ~5M
// characters), nothing was persisted from that moment on, and there was no
// page error, no console line, no UI — the user found out on the next reload.
//
// This store is the ONE reactive signal for that: `graphStore` reports the
// result of every autosave write here; `AutosaveNotice` renders a persistent
// banner while `failed` is set and hides it the moment a write succeeds
// again (e.g. after the document shrinks). Session-only, never serialized.
// It must not import `graphStore` (that module imports this one).

export type AutosaveFailureReason = Exclude<SaveToStorageResult, { ok: true }>['reason']
/** #795 — the change of imported data whose write was refused first */
export type AfterDataChange = 'import' | 'refresh'

type AutosaveState = {
  /** true while the latest autosave write failed */
  failed: boolean
  reason: AutosaveFailureReason | null
  /** #795 — the refusal began with the write made right after an Import or a
   *  refresh of imported data: the browser had no room for that data. Kept
   *  while later writes are refused for the same reason; ends with the next
   *  write that lands, or a refusal of another kind. */
  after: AfterDataChange | null
  /** the latest write's outcome — called by `graphStore` after every write;
   *  `after` for the write made right after an Import or a refresh */
  report: (r: SaveToStorageResult, opts?: { after?: AfterDataChange }) => void
  /** #795 — this tab was last left (reloaded, closed, navigated away) while the
   *  autosave was being refused: the changes made then are not in the record
   *  this page opened. Set once at start-up from the tab's note
   *  (`takeUnsavedNote`), cleared when the person dismisses the notice. */
  earlierUnsaved: boolean
  dismissEarlierUnsaved: () => void
  /** #818 — the person confirmed "replace the saved diagram", and the record
   *  had changed once more in the meantime: nothing was replaced. Said beside
   *  the refusal until the next write lands or the person chooses again. */
  changedAgain: boolean
  setChangedAgain: (v: boolean) => void
  /** #818 — the confirmation open on the `changed` refusal, if any. `seen` is
   *  the saved record as it was when "replace" was pressed: what its download
   *  gives, and what the confirmation is checked against. It belongs to the
   *  refusal it was opened on: a write that lands, or a refusal of another
   *  kind, closes it, so a later refusal never finds an old question open. */
  asking: AutosaveQuestion | null
  setAsking: (q: AutosaveQuestion | null) => void
}

export type AutosaveQuestion = { kind: 'keep'; seen: string } | { kind: 'open' }

export const useAutosaveStore = create<AutosaveState>((set, get) => ({
  failed: false,
  reason: null,
  after: null,
  earlierUnsaved: false,
  dismissEarlierUnsaved: () => set({ earlierUnsaved: false }),
  changedAgain: false,
  setChangedAgain: (v) => {
    if (get().changedAgain !== v) set({ changedAgain: v })
  },
  asking: null,
  setAsking: (q) => {
    // a question is only ever open on the refusal it is about
    const cur = get()
    set({ asking: q !== null && cur.failed && cur.reason === 'changed' ? q : null })
  },
  report: (r, opts = {}) => {
    const cur = get()
    if (r.ok) {
      if (cur.failed || cur.after || cur.changedAgain || cur.asking) set({ failed: false, reason: null, after: null, changedAgain: false, asking: null })
      return
    }
    // only a lack of room is said in the Import's or the refresh's own words;
    // a refusal that goes on for the same reason keeps them
    const after = r.reason !== 'quota' ? null : (opts.after ?? (cur.reason === 'quota' ? cur.after : null))
    if (!cur.failed || cur.reason !== r.reason || cur.after !== after) {
      // a refusal of another kind: what was said and asked about `changed` ends with it
      const same = cur.failed && cur.reason === r.reason
      set({ failed: true, reason: r.reason, after, ...(same ? {} : { changedAgain: false, asking: null }) })
    }
  },
}))
