import { Component, type ErrorInfo, type ReactNode } from 'react'
import { protectAfterRenderError } from '../ui/afterRenderError'
import { appOpened } from '../ui/appOpened'
import { CrashScreen } from './CrashScreen'

// #898 (Lumi, 2026-12-14: D1) — the one error boundary, at the root, around the whole app. A render error used to
// unmount everything and leave an empty page. Now the page stops saving and stops what runs
// (`protectAfterRenderError`) and shows the error screen (`CrashScreen`).
//
// It catches what React hands an error boundary: an error thrown while a component renders, in a lifecycle method or
// in an effect. An error thrown in an event handler, a timer, a promise or a worker is not handed to it; such an
// error does not unmount the page either. #898 step 2: some panels have a boundary of their own (`PanelBoundary`), which
// passes an error before the diagram opened on to this one; the dialogs have none yet.

type State = { error: Error | null; componentStack: string }

export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, componentStack: '' }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(_error: unknown, info: ErrorInfo): void {
    // before the canvas has drawn the document's nodes, the saved diagram did not open (`appOpened`)
    protectAfterRenderError(!appOpened())
    this.setState({ componentStack: info.componentStack ?? '' })
  }

  render(): ReactNode {
    if (this.state.error) return <CrashScreen error={this.state.error} componentStack={this.state.componentStack} />
    return this.props.children
  }
}
