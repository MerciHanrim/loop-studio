import { GraphFileError, type BadEdgeValue, type BadPoolNumber, type GraphFileErrorCode } from '../model/serialize'
import type { MessageKey } from '../i18n'
import { isolateAuto } from '../i18n/bidiIsolate'

// The graph-file reader (`deserialize`, dependency-free model layer) throws a
// `GraphFileError` with a CODE; the UI turns that into the active language
// here, in one place, so the desktop toolbar and the mobile top bar show the
// same localized message. Any other error keeps its own text (an engine /
// worker diagnostic), and a non-Error falls back to the generic read error.

const KEY: Record<GraphFileErrorCode, MessageKey> = {
  'invalid-json': 'import.error.invalidJson',
  unexpected: 'import.error.unexpected',
  'not-loop-studio': 'import.error.notLoopStudio',
  'missing-nodes-edges': 'import.error.missingNodesEdges',
  'bad-node': 'import.error.badNode',
  'bad-edge': 'import.error.badEdge',
  'bad-timetable': 'import.error.badTimetable',
  'bad-run-rule': 'import.error.badRunRule',
  'bad-state-mode': 'import.error.badStateMode',
  // always thrown with its Pool and field (`badPoolNumberMessage` below); this is the table's entry only
  'bad-number': 'content.problem.nonFiniteNodeInitial',
  // always thrown with its connection and field (`badEdgeValueMessage` below); this is the table's entry only
  'bad-edge-value': 'import.error.badEdgeFlow',
  // always thrown with its node (`importErrorMessage` below); this is the table's entry only
  'bad-label': 'import.error.badNodeLabel',
}

/** #839 / #849 — a connection's delay that is not a finite number (the sentence
 *  a revision export already uses for the same value), or a flow that is not
 *  text. The connection's id is free text from the file, isolated. */
export function badEdgeValueMessage(v: BadEdgeValue, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  if (v.field === 'delay') return t('content.problem.nonFiniteEdgeDelay', { edge: isolateAuto(v.id) })
  return t('import.error.badEdgeFlow', { edge: isolateAuto(v.id) })
}

/** #829 — a Pool's starting amount or capacity that is not a finite number: the
 *  sentence a revision export already uses for the same value, with the label
 *  the file gives the Pool (its id when it has none), isolated as free text. */
export function badPoolNumberMessage(n: BadPoolNumber, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  return t(n.field === 'initial' ? 'content.problem.nonFiniteNodeInitial' : 'content.problem.nonFiniteNodeCapacity', { node: isolateAuto(n.label.trim() !== '' ? n.label : n.id) })
}

/** #645 — a state connection in a mode this version does not read: the
 *  connection's id and the mode, both isolated (free text from the file). The
 *  file Import and the share-link notices say the same sentence. */
export function badStateModeMessage(edge: { id: string; mode: string }, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  return t('import.error.badStateMode', { edge: isolateAuto(edge.id), mode: isolateAuto(edge.mode) })
}

export function importErrorMessage(err: unknown, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  if (err instanceof GraphFileError && err.table) {
    const { id, row } = err.table
    return row === null ? t('import.error.badTimetableWhole', { table: isolateAuto(id ?? '?') }) : t('import.error.badTimetable', { table: isolateAuto(id ?? '?'), row })
  }
  if (err instanceof GraphFileError && err.stage !== undefined) return t('import.error.badRunRule', { node: isolateAuto(err.stage) })
  if (err instanceof GraphFileError && err.edge) return badStateModeMessage(err.edge, t)
  if (err instanceof GraphFileError && err.number) return badPoolNumberMessage(err.number, t)
  if (err instanceof GraphFileError && err.edgeValue) return badEdgeValueMessage(err.edgeValue, t)
  // #950 — the node's id (its label is what could not be read), isolated: free text from the file
  if (err instanceof GraphFileError && err.labelNode !== undefined) return t('import.error.badNodeLabel', { node: isolateAuto(err.labelNode) })
  if (err instanceof GraphFileError) return t(KEY[err.code])
  if (err instanceof Error && err.message) return err.message
  return t('import.readError')
}
