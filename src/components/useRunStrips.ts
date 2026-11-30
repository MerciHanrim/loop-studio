import { useMemo } from 'react'
import { hasRunRules } from '../model/modelVersion'
import { anyRunRule, ruleOf, runGroupOf } from '../model/runRule'
import { useFrameStore } from '../store/frameStore'
import { useGraphStore } from '../store/graphStore'
import { compareStripPlace, stripPlace } from '../ui/runStrip'

// SEMANTICS-M6.md §M6-9 — which run strips there are. The strips themselves are in RunStrip.tsx; this hook
// is a module of its own so that file exports only components (#712).

export type RunStripGroup = {
  /** the group's first member, as the report and the CSV name it */
  id: string
  /** the stages that hold its rules */
  label: string
}

/** the document's ruled groups, by first member, in the order a reader follows the
 *  document: by frame, then by position. A group stands where its earliest rule does. */
export function useRunStrips(): RunStripGroup[] {
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const modelVersion = useGraphStore((s) => s.modelVersion)
  const frames = useFrameStore((s) => s.frames)
  return useMemo(() => {
    if (!hasRunRules(modelVersion) || !anyRunRule(nodes)) return []
    const groups = new Map<string, { labels: string[]; place: ReturnType<typeof stripPlace> }>()
    for (const n of nodes) {
      if (ruleOf(n) === null) continue
      const first = runGroupOf(nodes, edges, n.id).members[0]!
      const place = stripPlace(n, frames)
      const was = groups.get(first)
      groups.set(first, { labels: [...(was?.labels ?? []), n.data.label || n.id], place: was && compareStripPlace(was.place, place) < 0 ? was.place : place })
    }
    return [...groups.entries()].sort(([, a], [, b]) => compareStripPlace(a.place, b.place)).map(([id, g]) => ({ id, label: g.labels.join(', ') }))
  }, [nodes, edges, modelVersion, frames])
}
