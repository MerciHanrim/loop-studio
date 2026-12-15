import { create } from 'zustand'

// #898 step 2 (Lumi, 2026-12-15) — has a panel of this page stopped on an error (`PanelBoundary`)? Set once, by
// `protectAfterPanelError`, and never cleared in this page: saving stays stopped until a reload, even when the panel
// draws again on Try again. `PanelErrorNotice` reads it and says so once, at the top of the page.

type PanelErrorState = {
  stopped: boolean
  stop: () => void
}

export const usePanelErrorStore = create<PanelErrorState>((set) => ({
  stopped: false,
  stop: () => set({ stopped: true }),
}))
