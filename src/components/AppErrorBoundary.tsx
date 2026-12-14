import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { protectAfterRenderError } from '../ui/afterRenderError'
import { CrashScreen } from './CrashScreen'

// #898 (Lumi, 2026-12-14: D1) — the one error boundary, at the root, around the whole app. A render error used to
// unmount everything and leave an empty page. Now the page stops saving and stops what runs
// (`protectAfterRenderError`) and shows the error screen (`CrashScreen`).
//
// It catches what React hands an error boundary: an error thrown while a component renders, in a lifecycle method or
// in an effect. An error thrown in an event handler, a timer, a promise or a worker is not handed to it; such an
// error does not unmount the page either. Boundaries around single dialogs or panels are not part of this.

type State = { error: Error | null; componentStack: string }

/** a child after the app: its effect runs once the whole app has been drawn for the first time */
function DrawnOnce({ onDrawn }: { onDrawn: () => void }) {
  useEffect(onDrawn, [onDrawn])
  return null
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, componentStack: '' }
  private drawn = false
  private readonly markDrawn = () => {
    this.drawn = true
  }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(_error: unknown, info: ErrorInfo): void {
    protectAfterRenderError(!this.drawn)
    this.setState({ componentStack: info.componentStack ?? '' })
  }

  render(): ReactNode {
    if (this.state.error) return <CrashScreen error={this.state.error} componentStack={this.state.componentStack} />
    return (
      <>
        {this.props.children}
        <DrawnOnce onDrawn={this.markDrawn} />
      </>
    )
  }
}
