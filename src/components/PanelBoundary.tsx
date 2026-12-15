import { Component, type ReactNode } from 'react'
import { useT } from '../i18n'
import { protectAfterPanelError } from '../ui/afterRenderError'
import { appOpened } from '../ui/appOpened'

// #898 step 2 (Lumi, 2026-12-15: S1, P, R) — the error boundary around one panel: the left panel, the Inspector
// (the desktop column and the phone's sheet), the analysis area's chart and its run row (the PlayBar), each on its
// own so an error in the chart leaves the run row's buttons.
//
// It catches what React hands an error boundary (render, lifecycle methods, effects) from the panel's components.
//   - After the diagram opened (`appOpened`): the panel is replaced in place by one line with Try again, and the page
//     stops saving and stops what runs, as after a root error (`protectAfterPanelError`); the page says so once, at
//     the top (`PanelErrorNotice`). Try again draws the panel again; saving stays stopped until a reload.
//   - Before the diagram opened: the error is passed on to the root boundary (`AppErrorBoundary`), so the tab's note
//     and the recovery screen for the saved diagram apply as before.
// The canvas, the toolbar and the app's frame have no boundary of their own: an error there goes to the root.

export type PanelPlace = 'left' | 'inspector' | 'chart' | 'playbar'

type Props = {
  place: PanelPlace
  children: ReactNode
  /** what the line is drawn in, so the panel keeps its place on the page; the line alone when not given */
  frame?: (line: ReactNode) => ReactNode
}
type State = { error: Error | null; passOn: boolean }

export class PanelBoundary extends Component<Props, State> {
  state: State = { error: null, passOn: false }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)), passOn: !appOpened() }
  }

  componentDidCatch(): void {
    if (!this.state.passOn) protectAfterPanelError()
  }

  private retry = () => this.setState({ error: null, passOn: false })

  render(): ReactNode {
    const { error, passOn } = this.state
    if (error === null) return this.props.children
    // thrown again from here, the error goes to the next boundary up: the root's
    if (passOn) throw error
    const line = <PanelErrorLine place={this.props.place} onRetry={this.retry} />
    return this.props.frame ? this.props.frame(line) : line
  }
}

function PanelErrorLine({ place, onRetry }: { place: PanelPlace; onRetry: () => void }) {
  const t = useT()
  return (
    <div className="panel-error" data-panel-error={place}>
      <p className="panel-error__text">{t('panelError.line')}</p>
      <button type="button" className="btn btn--sm" data-panel-error-action="retry" onClick={onRetry}>
        {t('recovery.retry')}
      </button>
    </div>
  )
}
