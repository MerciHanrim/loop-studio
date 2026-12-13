import { useEffect, type RefObject } from 'react'
import { useSimStore } from '../store/simStore'

/**
 * #883 (Lumi, 2026-12-13) — Step is disabled once the run has ended (nothing follows the end; Replay
 * starts over). A run usually ends on a Step press, with focus on Step, and a button that turns
 * `disabled` drops its focus to `<body>`. So the moment the run ends, focus that is on this Step
 * button moves to the primary button beside it (Replay by then), before React disables Step: the
 * store's subscribers run inside the `set` that ends the run, ahead of the re-render (the guided
 * tour's rule for Back, docs/guided-tour.md). Focus anywhere else is left where it is; the Run menu's
 * Step row closes its menu by its own rule.
 */
export function useStepFocusOnEnd(step: RefObject<HTMLButtonElement | null>, primary: RefObject<HTMLButtonElement | null>): void {
  useEffect(
    () =>
      useSimStore.subscribe((s, prev) => {
        if (s.status !== 'ended' || prev.status === 'ended') return
        const btn = step.current
        if (btn && document.activeElement === btn) primary.current?.focus()
      }),
    [step, primary],
  )
}
