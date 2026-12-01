import { describe, expect, it } from 'vitest'
import { firstWaitEnd, linesKnownFor, nextHolds, SETTLE_WAIT_MS, SHOW_SLACK_MS, waitedOut, waitEnd } from './holdTimers'

// docs/canvas-text-layer.md §CTL3 / §CTL4 — each name held back waits at most SETTLE_WAIT_MS from when IT
// was first held back (#679: the layer kept one start for every name).

const END = SETTLE_WAIT_MS - SHOW_SLACK_MS // 1450

describe('the hold of each name (§CTL3: its own 1.5 s)', () => {
  it('a name held in a draw starts its wait then, and keeps that start while it stays held', () => {
    let h = nextHolds(new Map(), ['zone|a|A'], 100)
    expect(h.get('zone|a|A')).toBe(100)
    h = nextHolds(h, ['zone|a|A'], 700)
    expect(h.get('zone|a|A')).toBe(100)
  })

  it('a second name held later has its OWN start, not the first one’s', () => {
    let h = nextHolds(new Map(), ['zone|a|A'], 0)
    h = nextHolds(h, ['zone|a|A', 'node|n'], 900)
    expect(h.get('node|n')).toBe(900)
    // at the zone's end its wait is over, the node's is not
    expect(waitedOut(h, 'zone|a|A', END)).toBe(true)
    expect(waitedOut(h, 'node|n', END)).toBe(false)
    // the node's wait is over 1.45 s after ITS start
    expect(waitedOut(h, 'node|n', 900 + END - 1)).toBe(false)
    expect(waitedOut(h, 'node|n', 900 + END)).toBe(true)
  })

  it('a name not held in a draw (shown, gone) is dropped, and starts again if it is held later', () => {
    let h = nextHolds(new Map(), ['node|n'], 0)
    h = nextHolds(h, [], 300)
    expect(h.has('node|n')).toBe(false)
    expect(waitedOut(h, 'node|n', 10_000)).toBe(false)
    h = nextHolds(h, ['node|n'], 2000)
    expect(h.get('node|n')).toBe(2000)
  })

  it('a renamed zone is a new name: its key carries the text, so its wait starts again', () => {
    let h = nextHolds(new Map(), ['zone|a|Old'], 0)
    h = nextHolds(h, ['zone|a|New'], 1000)
    expect(h.get('zone|a|New')).toBe(1000)
    expect(h.has('zone|a|Old')).toBe(false)
  })

  it('the first wait end is the earliest start plus 1.45 s; none when nothing is held', () => {
    expect(firstWaitEnd(new Map())).toBeNull()
    const h = nextHolds(nextHolds(new Map(), ['b'], 400), ['b', 'a'], 900)
    expect(firstWaitEnd(h)).toBe(waitEnd(400))
    expect(waitEnd(400)).toBe(400 + END)
  })

  it('nextHolds does not change the map it is given', () => {
    const prev = new Map([['a', 5]])
    nextHolds(prev, ['b'], 10)
    expect([...prev]).toEqual([['a', 5]])
  })
})

describe('whether a name may take a new place (linesKnownFor)', () => {
  const base = { waitedOut: false, settled: false, drag: false, readWhole: false, noLines: false }
  it('its own wait over: yes, with the lines read so far', () => {
    expect(linesKnownFor({ ...base, waitedOut: true })).toBe(true)
  })
  it('the routes settled and the read whole (or no lines): yes', () => {
    expect(linesKnownFor({ ...base, settled: true, readWhole: true })).toBe(true)
    expect(linesKnownFor({ ...base, settled: true, noLines: true })).toBe(true)
  })
  it('the routes settled but the read still going: no', () => {
    expect(linesKnownFor({ ...base, settled: true })).toBe(false)
  })
  it('the read whole but the routes not settled: no; during a drag the routes are not waited for', () => {
    expect(linesKnownFor({ ...base, readWhole: true })).toBe(false)
    expect(linesKnownFor({ ...base, drag: true, readWhole: true })).toBe(true)
    expect(linesKnownFor({ ...base, drag: true })).toBe(false)
  })
})
