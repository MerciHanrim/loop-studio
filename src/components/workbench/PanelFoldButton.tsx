import { useT } from '../../i18n'
import { ArrowIcon } from '../../ui/icons'
import { TOGGLE_ID, useWorkbenchPanels, type Side } from './panelLayout'
import './workbench.css'

// A side panel's own fold, inside the open panel (Lumi, 2026-12-16): Lumi looked
// at the app and did not see that the status bar's List / Properties toggles fold
// the panels, so the fold also sits next to what it folds. The status bar's
// toggles stay the way back: folding here puts the focus on that toggle, so the
// keyboard opens the panel again with Enter. The band rules are the status bar's
// (./panelLayout `close`: the choice is kept for the band it was made in), and at
// the narrow band, where the panel is an overlay, this is its visible close,
// next to Escape (`onOverlayKey`), with the same focus return.
export function PanelFoldButton({ side }: { side: Side }) {
  const t = useT()
  const { close } = useWorkbenchPanels()
  const label = t(side === 'left' ? 'workbench.panel.leftHide' : 'workbench.panel.rightHide')
  return (
    <button
      type="button"
      className="wb-fold"
      data-panel-fold={side}
      aria-label={label}
      title={label}
      onClick={() => {
        close(side)
        requestAnimationFrame(() => document.getElementById(TOGGLE_ID[side])?.focus())
      }}
    >
      {side === 'left' ? <ArrowIcon unit="fold-start" /> : <ArrowIcon unit="fold-end" />}
    </button>
  )
}
