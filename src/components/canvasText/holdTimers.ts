// docs/canvas-text-layer.md §CTL3 / §CTL4 — "never hidden for good": a name whose new place is held back
// (provisional) waits at most SETTLE_WAIT_MS, counted from when IT was first held back. Each name keeps its
// own start (#679: the layer kept one start for all of them, so a name held back while another had been
// waiting since a document opened was shown after what was left of the other's wait — measured under
// CPU-heavy work, 291–579 ms). No clock and no DOM here: the layer passes `now` in.

/** the longest a name is held back waiting for the routes to settle, ms: after it the lines read so far are taken as known */
export const SETTLE_WAIT_MS = 1500
/** the wait ends this much early, so the draw that shows the name (a timer, then an animation frame) lands
 *  within SETTLE_WAIT_MS of the moment it was first held back */
export const SHOW_SLACK_MS = 50

/** each held name's key, with the moment it was first held back */
export type Holds = ReadonlyMap<string, number>

/** the moment a wait that began at `since` ends */
export const waitEnd = (since: number): number => since + SETTLE_WAIT_MS - SHOW_SLACK_MS

/** whether `key`'s wait is over at `now` (a name not held has no wait) */
export function waitedOut(holds: Holds, key: string, now: number): boolean {
  const since = holds.get(key)
  return since !== undefined && now >= waitEnd(since)
}

/** the holds after a draw at `now`: a name held in it keeps its start, or starts now; a name not held
 *  in it (shown, gone, or no longer drawn) is dropped, and starts again if it is held later */
export function nextHolds(prev: Holds, heldNow: Iterable<string>, now: number): Map<string, number> {
  const out = new Map<string, number>()
  for (const key of heldNow) out.set(key, prev.get(key) ?? now)
  return out
}

/** the first moment one of the waits ends (null: no name is held) */
export function firstWaitEnd(holds: Holds): number | null {
  let first: number | null = null
  for (const since of holds.values()) {
    const end = waitEnd(since)
    if (first === null || end < first) first = end
  }
  return first
}

/** whether a name may take a NEW place now: its wait is over (placed against the lines read so far), or
 *  the routes are settled — or a drag is under way, which waits for the read but not for the routes —
 *  and the lines are read whole (or there are none) */
export function linesKnownFor(p: { waitedOut: boolean; settled: boolean; drag: boolean; readWhole: boolean; noLines: boolean }): boolean {
  if (p.waitedOut) return true
  return (p.settled || p.drag) && (p.readWhole || p.noLines)
}
