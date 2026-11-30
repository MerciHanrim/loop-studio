import { useEffect, useMemo } from 'react'
import { useReactFlow } from '@xyflow/react'
import { create } from 'zustand'
import { useI18n, useT } from '../../i18n'
import { graphReadBlocked } from '../../model/readEdges'
import { anyRunRule, ruleOf } from '../../model/runRule'
import type { LoopNode } from '../../model/types'
import { useGraphStore } from '../../store/graphStore'
import { chipBoxesOf, currentRouteGeneration, nameFootprintsOf, useRouteInputs } from '../../store/routeMap'
import { useSimStore } from '../../store/simStore'
import { stageTagText, type StageTagText } from '../../ui/stageTag'

// SEMANTICS-M6.md §M6-8 — the stage tag's words and its fold. The tag itself is in StageTag.tsx; these
// hooks and the store of each tag's form are a module of their own so that file exports only components
// (#712).

/** the least gap from a tag's words to anything near it, flow px */
export const TAG_GAP = 6

/** each tag's chosen form, by stage id: written by the fold, read by the tag */
export const useTagForms = create<{ forms: Record<string, number> }>(() => ({ forms: {} }))

export function useStageTag(id: string, data: unknown): StageTagText | null {
  const t = useT()
  const rule = ruleOf({ data } as LoopNode)
  const tank = useGraphStore((s) => (rule?.tank === undefined ? null : (((s.nodes.find((n) => n.id === rule.tank)?.data as { label?: string } | undefined)?.label) ?? null)))
  const table = useGraphStore((s) => (rule?.table === undefined ? null : (s.timetables.find((x) => x.id === rule.table)?.label ?? null)))
  const noLine = useGraphStore((s) => rule?.tank !== undefined && graphReadBlocked(s.nodes, s.edges).some((b) => b.stage === id))
  const report = useSimStore((s) => (rule ? (s.series[s.series.length - 1]?.runs?.find((r) => r.members.includes(id)) ?? null) : null))
  // the memo keys on whether there is a rule, not on the rule object, which
  // `ruleOf` builds afresh each render (#625 item 5, react/use-memo)
  const hasRule = rule !== null
  return useMemo(() => (hasRule ? stageTagText(t, { report, tank, table, noLine }) : null), [t, hasRule, report, tank, table, noLine])
}

const gapBetween = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number =>
  Math.hypot(Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), 0), Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h), 0))

/** picks each tag's form once the routes are in. It reads rectangles from the current
 *  generation and the hidden measuring words, so it runs per layout, never per step. */
export function useStageTagFold(): void {
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const rev = useRouteInputs((s) => s.rev)
  const locale = useI18n((s) => s.activeLocale)
  const { getViewport } = useReactFlow()
  useEffect(() => {
    if (!anyRunRule(nodes)) return
    const frame = requestAnimationFrame(() => {
      const zoom = getViewport().zoom
      const chips = chipBoxesOf(currentRouteGeneration(nodes, edges))
      const marks = nameFootprintsOf(nodes)
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const next: Record<string, number> = {}
      for (const el of document.querySelectorAll<HTMLElement>('[data-stage-tag]')) {
        const id = el.dataset.stageTag!
        const node = byId.get(id)
        const home = el.closest('.react-flow__node')?.getBoundingClientRect()
        if (!node || !home) continue
        const others = [...chips, ...marks.filter((m) => m.id !== id).flatMap((m) => [m.body, m.name])]
        const measures = [...el.querySelectorAll<HTMLElement>('[data-measure]')]
        const last = Math.max(0, ...measures.map((m) => Number(m.dataset.measure)))
        // a form clears when every state's words do
        const clears = (form: number): boolean =>
          measures
            .filter((m) => Number(m.dataset.measure) === form)
            .every((m) => {
              const range = document.createRange()
              range.selectNodeContents(m)
              const words = [...range.getClientRects()].map((r) => ({ x: node.position.x + (r.left - home.left) / zoom, y: node.position.y + (r.top - home.top) / zoom, w: r.width / zoom, h: r.height / zoom }))
              return words.length > 0 && words.every((w) => others.every((o) => gapBetween(w, o) >= TAG_GAP))
            })
        let chosen = 0
        while (chosen <= last && !clears(chosen)) chosen++
        // words that must show stay, however close: no line says what nothing else does
        next[id] = el.classList.contains('stage-tag--no-line') ? Math.min(chosen, last) : chosen
      }
      const was = useTagForms.getState().forms
      const same = Object.keys(next).length === Object.keys(was).length && Object.keys(next).every((k) => was[k] === next[k])
      if (!same) useTagForms.setState({ forms: next })
    })
    return () => cancelAnimationFrame(frame)
  }, [nodes, edges, rev, locale, getViewport])
}
