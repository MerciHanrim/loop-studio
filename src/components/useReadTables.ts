import { useMemo } from 'react'
import { ruleTables } from '../model/runRule'
import { timetableLines, type Timetable } from '../model/timetable'
import { useGraphStore } from '../store/graphStore'

// SEMANTICS-M5.md §M5-11 — which tables get a rate strip. The strips themselves are in
// TimetableRateChart.tsx; this hook is a module of its own so that file exports only components (#712).

/** the tables the document's lines and rules read */
export function useReadTables(): Timetable[] {
  const nodes = useGraphStore((s) => s.nodes)
  const edges = useGraphStore((s) => s.edges)
  const timetables = useGraphStore((s) => s.timetables)
  return useMemo(() => {
    const read = new Set([...timetableLines(edges).map((l) => l.tableId), ...ruleTables(nodes)])
    return timetables.filter((t) => read.has(t.id))
  }, [nodes, edges, timetables])
}
