// #625 item 5 — the notice rail's store (src/ui/noticeRail.tsx), on a page of its own
// (noticeRailHarness.html, served by the dev server): a `<NoticeRail />` that a button mounts and unmounts,
// another that mounts it again as a NEW element (a new key), and a probe that records what `useNoticeRail()`
// returns on every commit — whether it is an element, whether that element is in the document, and whether
// it is the rail now on the page. Each commit appends one row to `window.__nrh`. The components are made
// inside the mount function, as anchoredPositionHarness's are, so the module exports only that function.

import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { NoticeRail } from '../../src/ui/noticeRail'
import { useNoticeRail } from '../../src/ui/noticeRailStore'

type Row = { mounted: boolean; key: number; got: boolean; connected: boolean; theOnePresent: boolean }

export function mountNoticeRailHarness(host: HTMLElement): void {
  ;(window as unknown as { __nrh: Row[] }).__nrh = []

  function Probe({ mounted, k }: { mounted: boolean; k: number }) {
    const rail = useNoticeRail()
    useLayoutEffect(() => {
      ;(window as unknown as { __nrh: Row[] }).__nrh.push({
        mounted,
        key: k,
        got: rail !== null,
        connected: rail?.isConnected ?? false,
        theOnePresent: rail !== null && rail === document.querySelector('.notice-rail'),
      })
    })
    return null
  }

  function Harness() {
    const [mounted, setMounted] = useState(true)
    const [k, setK] = useState(0)
    return (
      <>
        <button id="nrh-toggle" type="button" onClick={() => setMounted((m) => !m)}>
          toggle
        </button>
        <button id="nrh-remount" type="button" onClick={() => setK((n) => n + 1)}>
          remount
        </button>
        {mounted ? <NoticeRail key={k} /> : null}
        <Probe mounted={mounted} k={k} />
      </>
    )
  }

  createRoot(host).render(<Harness />)
}
