import { useGraphStore } from '../store/graphStore'
import { recommendedRunConfigForExport } from '../store/mcStore'
import { downloadText } from './download'

/**
 * #898 — "Save a copy of the document", on the root error screen (`CrashScreen`) and in the notice after a panel
 * error (`PanelErrorNotice`): the document as the stores hold it now, written out as Export writes it. It holds the
 * changes made since the last successful save, and may hold the value that caused the error: it is a file the person
 * keeps, never written back to the browser. `false` when it could not be written out.
 */
export function saveDocumentCopy(): boolean {
  try {
    downloadText(useGraphStore.getState().exportJSON(recommendedRunConfigForExport()), 'loop-studio-graph.json')
    return true
  } catch {
    return false
  }
}
