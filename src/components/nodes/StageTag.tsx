import { graphReadEdges } from '../../model/readEdges'
import { useGraphStore } from '../../store/graphStore'
import { useUiStore } from '../../store/uiStore'
import { FOLDED, type StageTagText } from '../../ui/stageTag'
import { useTagForms } from './stageTagHooks'

// SEMANTICS-M6.md §M6-8 — the stage tag: what a ruled stage reads and did, in words, under
// its name. The block keeps the widest form's size whatever shows, so a fold or a new
// step moves no line and no chip. The words fold when they would sit too close to a
// chip, another node or another name, and open again when the stage is chosen or pointed
// at, so a folded tag still names its tank. The tag's words (`useStageTag`), its fold
// (`useStageTagFold`) and the store of each tag's form are in ./stageTagHooks (#712).

export function StageTag({ id, tank, text }: { id: string; tank: string | undefined; text: StageTagText }) {
  const form = useTagForms((s) => Math.min(s.forms[id] ?? 0, text.forms.length))
  const lineId = useGraphStore((s) => graphReadEdges(s.nodes, s.edges).find((e) => e.target === id)?.id)
  const chosen = useGraphStore((s) => s.selectedNodeId === id || (tank !== undefined && s.selectedNodeId === tank))
  const linePointed = useUiStore((s) => lineId !== undefined && s.hoverEdgeId === lineId)
  // past the last form no words show, until the tag opens
  const { state, rest } = text.forms[form] ?? { state: '', rest: '' }
  return (
    <span className={`stage-tag${chosen || linePointed ? ' is-open' : ''}${text.noLine ? ' stage-tag--no-line' : ''}`} data-stage-tag={id} data-form={form} dir="auto">
      <span className="stage-tag__size" aria-hidden="true">
        {text.widest[0]!.map((w, i) => (
          <span key={i}>{w}</span>
        ))}
      </span>
      {text.widest.flatMap((words, form) =>
        words.map((w, i) => (
          <span key={`${form}.${i}`} className="stage-tag__measure" data-measure={form} aria-hidden="true">
            {w}
          </span>
        )),
      )}
      <span className="stage-tag__shown">
        <span className="stage-tag__state">{state}</span>
        {rest === '' ? null : <span className="stage-tag__rest">{rest === FOLDED ? ` ${FOLDED}` : ` · ${rest}`}</span>}
      </span>
      <span className="stage-tag__full">{text.full}</span>
    </span>
  )
}
