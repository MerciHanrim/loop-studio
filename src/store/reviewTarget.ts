import { canonicalContent, type CanonicalContent } from '../model/revision'
import type { DocPhase, DocTime, ImportSourceTable, ModelSemanticsVersion, ResourceKindDecl, SavedFrame, Timetable } from '../model/serialize'
import type { LoopEdge, LoopNode } from '../model/types'
import type { OpenProject } from './projectStore'

/**
 * #625 item 5 — what a proposal is judged against: the open header and the open
 * document as revision content, in one value. The Review dialog builds it from
 * what it subscribes to and passes it to the functions that classify the
 * proposal and plan its hunks, so they recompute when — and only when — what
 * they read changes; Apply still reads the stores itself at the click.
 *
 * `content` is `null` when the document cannot be projected (an unknown kind, a
 * non-finite number: `InvalidRevisionContentError`, #420); `error` is what the
 * projection threw, for the classification to report as `invalid-target`.
 */
export type ReviewTarget = {
  open: OpenProject | null
  modelVersion: ModelSemanticsVersion
  content: CanonicalContent | null
  error: unknown
  /** #872 — the open document's own saved frames and data-import records: a
   *  whole-proposal Apply keeps them when the proposal carries none, so the
   *  "already holds this content" check needs them as they are */
  frames: readonly SavedFrame[]
  dataImports: readonly ImportSourceTable[]
}

/** the open document's revision content, as `revisionIO` / `projectStore` read it from the stores */
export type TargetDoc = {
  nodes: LoopNode[]
  edges: LoopEdge[]
  frames: readonly SavedFrame[]
  dataImports: readonly ImportSourceTable[]
  kinds: readonly ResourceKindDecl[]
  time?: DocTime
  timetables: readonly Timetable[]
  phases: readonly DocPhase[]
  modelVersion: ModelSemanticsVersion
}

export function reviewTargetOf(open: OpenProject | null, doc: TargetDoc): ReviewTarget {
  const { modelVersion, ...rest } = doc
  const own = { frames: doc.frames, dataImports: doc.dataImports }
  try {
    return { open, modelVersion, content: canonicalContent(rest, { modelVersion }), error: null, ...own }
  } catch (e) {
    return { open, modelVersion, content: null, error: e, ...own }
  }
}
