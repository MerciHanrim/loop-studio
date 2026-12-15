import { ReactFlowProvider } from '@xyflow/react'
import { AutosaveNotice, EarlierUnsavedNotice } from './components/AutosaveNotice'
import { BootNotice } from './components/BootNotice'
import { Canvas } from './components/Canvas'
import { DesktopInspector } from './components/DesktopInspector'
import { GuidedTour } from './components/GuidedTour'
import { LocaleLoadNotice } from './components/LocaleLoadNotice'
import { MobileInspectorSheet } from './components/mobile/MobileInspectorSheet'
import { MobileSelectionPanel } from './components/mobile/MobileSelectionPanel'
import { MobileRunBar } from './components/mobile/MobileRunBar'
import { MonteCarloDialogHost } from './components/MonteCarloDialog'
import { PanelBoundary } from './components/PanelBoundary'
import { PanelErrorNotice } from './components/PanelErrorNotice'
import { PlaybackAnnouncer } from './components/PlaybackAnnouncer'
import { ProtectedLinkDialog } from './components/ProtectedLinkDialog'
import { PwaUpdateBar } from './components/PwaUpdateBar'
import { ReviewOverlay } from './components/ReviewOverlay'
import { ShareLoader } from './components/ShareLoader'
import { Shortcuts } from './components/Shortcuts'
import { StorageWaitOverlay } from './components/StorageWait'
import { AnalysisStopped, TimelineChart } from './components/TimelineChart'
import { Toolbar } from './components/Toolbar'
import { LeftPanel, LeftPanelStopped } from './components/workbench/LeftPanel'
import { CrashProbe } from './dev/crashProbe'
import { NoticeRail, TOP_STACK_ID } from './ui/noticeRail'
import { topStackRef, topStackSlotRef } from './ui/topStack'
import { StatusBar } from './components/workbench/StatusBar'

export default function App() {
  return (
    <ReactFlowProvider>
      <ShareLoader />
      <Shortcuts />
      <div className="app">
        {/* Issue #808 — the top stack: a strip in the page under the toolbar, not a
            layer over it. Fixed at the top, a notice covered the menu bar and the tool
            row and took their clicks, and a long one the canvas under them; on the
            phone the notices, the open-file card and the update bar covered each
            other's buttons. In order: the notices, the update bar (in the strip on the
            phone only; the desktop keeps it at the bottom of the window), the phone's
            open-file card (it portals into the slot). Empty, the strip takes no room;
            showing, the canvas is that much shorter and keeps its picture (Canvas.tsx);
            past half the window it scrolls (index.css `.top-stack`). It comes BEFORE the
            toolbar in the page's order, as the notices and the update bar did when they
            were fixed (the keyboard and a screen reader meet them first; Tab out of a
            phone sheet reaches the run bar, Shift+Tab the update bar); the toolbar is
            drawn above it (index.css `.app > .toolbar`, `order: -1`). */}
        <div className="top-stack" id={TOP_STACK_ID} ref={topStackRef}>
          {/* issue #614 item 5 — the notices stack in one column, in this order, each
              whole and each pressable. Issue #795 added the fourth: the changes this
              tab could not save before its last reload. */}
          <div className="boot-notices">
            <BootNotice />
            <LocaleLoadNotice />
            <AutosaveNotice />
            <EarlierUnsavedNotice />
            <PanelErrorNotice />
          </div>
          <PwaUpdateBar />
          <div className="top-stack__slot" ref={topStackSlotRef} />
        </div>
        <Toolbar />
        {/* the notice rail (src/ui/noticeRail.tsx): the tier-1 canvas hints
            render INTO this strip on desktop, under
            the toolbar and above the canvas, so they never cover the diagram;
            empty, it collapses (CSS `:empty`). The phone keeps its own places. */}
        <NoticeRail />
        {/* the workbench (2026-10, step 5): the model list on the left, the
            canvas with the analysis area under it, the selection's properties
            on the right, the status bar under everything (desktop; the phone
            keeps its own layout — LeftPanel and StatusBar render nothing there) */}
        <div className="app__body">
          {/* #898 step 2 — a panel that stops on an error is replaced by a line in its place
              (PanelBoundary); the canvas has no boundary of its own: its errors go to the root */}
          <PanelBoundary place="left" frame={(line) => <LeftPanelStopped>{line}</LeftPanelStopped>}>
            <LeftPanel />
            {import.meta.env.DEV ? <CrashProbe at="left" /> : null}
          </PanelBoundary>
          <div className="canvas-col">
            <Canvas />
            <PanelBoundary place="chart" frame={(line) => <AnalysisStopped>{line}</AnalysisStopped>}>
              <TimelineChart />
              {import.meta.env.DEV ? <CrashProbe at="chart" /> : null}
            </PanelBoundary>
          </div>
          <DesktopInspector />
        </div>
        <StatusBar />
        {/* the phone's selection panel: before the run bar in the page's order,
            as it is on screen (the row above it) */}
        <MobileSelectionPanel />
        <MobileRunBar />
        <MobileInspectorSheet />
      </div>
      <MonteCarloDialogHost />
      <ReviewOverlay />
      <PlaybackAnnouncer />
      <ProtectedLinkDialog />
      <GuidedTour />
      {/* issue #818 part C — while another tab resets or deletes what the browser
          stores, this tab waits: over everything, the dialogs included */}
      <StorageWaitOverlay />
    </ReactFlowProvider>
  )
}
