// #625 item 5 (Lumi, 2026-11-29) — the three position hooks of src/components/toolbar/useAnchoredPosition.ts
// mounted in the page by a test (imported through the dev server, as dialogFocusHarness is), to record
// what each hook RETURNS on every commit. On screen a stale position never paints — the layout effect
// measures again before the paint — so only the returned value shows the hooks' own contract: closed,
// `null`; opened again, `null` until the new measurement.
//
// One button opens and closes all three: `useAnchoredPosition` and `useSideFlyoutPosition` on `open`,
// `usePaletteTipPosition` on an active key. Each commit appends one row to `window.__aph`.

import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useAnchoredPosition, usePaletteTipPosition, useSideFlyoutPosition } from '../../src/components/toolbar/useAnchoredPosition'

type Row = { open: boolean; anchored: boolean; flyout: boolean; tip: boolean }

export function mountAnchoredPositionHarness(host: HTMLElement): { unmount: () => void } {
  ;(window as unknown as { __aph: Row[] }).__aph = []
  function Harness() {
    const [open, setOpen] = useState(false)
    const anchorRef = useRef<HTMLButtonElement | null>(null)
    const panelRef = useRef<HTMLDivElement | null>(null)
    const chipsRef = useRef<Partial<Record<'x', HTMLElement>>>({})
    const anchored = useAnchoredPosition(anchorRef, panelRef, open)
    const flyout = useSideFlyoutPosition(anchorRef, panelRef, open)
    const tip = usePaletteTipPosition<'x'>(open ? 'x' : null, chipsRef, panelRef)
    // after the hooks' own layout effects of this commit: the values this commit rendered with
    useLayoutEffect(() => {
      ;(window as unknown as { __aph: Row[] }).__aph.push({ open, anchored: anchored !== null, flyout: flyout !== null, tip: tip !== null })
    })
    return (
      <div data-anchored-position-harness="" style={{ position: 'fixed', top: 200, left: 400 }}>
        <button
          id="aph-toggle"
          type="button"
          ref={(el) => {
            anchorRef.current = el
            chipsRef.current.x = el ?? undefined
          }}
          onClick={() => setOpen((v) => !v)}
        >
          toggle
        </button>
        <div ref={panelRef} id="aph-panel" style={{ position: 'fixed', width: 120, height: 40 }}>
          panel
        </div>
      </div>
    )
  }
  const root = createRoot(host)
  root.render(<Harness />)
  return { unmount: () => root.unmount() }
}
