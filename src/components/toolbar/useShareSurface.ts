import { useRef, useState } from 'react'
import { useGraphStore } from '../../store/graphStore'
import { recommendedRunConfigForExport } from '../../store/mcStore'
import { type ProtectedShareLinkResult, copyShareLink, runPlainShareLink, runProtectedShareLink } from '../../ui/shareAction'
import { useT } from '../../i18n'

export type ShareSurface =
  | { phase: 'confirm' }
  /** `protected` - the link is a `p1` link: the panel reminds to send the password separately */
  | { phase: 'panel'; url: string; copied: boolean; protected?: boolean }
  | null

/** Share's entire confirm→panel flow, lifted to Toolbar-level (review
 *  condition 3) so it survives File/Data/Share/`…` closing around it — the
 *  same reason `ShareButton` itself no longer owns any of this. `busy`
 *  moving here too is what stops a rapid double-click on the (now
 *  Toolbar-owned) Confirm button from double-running `prepareShareLink` +
 *  the clipboard write. SEMANTICS-U.md §U7 / §U3.1 still hold: nothing
 *  (link generation, clipboard write) happens before Confirm, and it
 *  happens only from inside `confirm()`, called from the Confirm button's
 *  own click event so the clipboard write keeps user activation. */
export function useShareSurface() {
  const t = useT()
  const [surface, setSurface] = useState<ShareSurface>(null)
  const [busy, setBusy] = useState(false)
  // a plain ref, not the `busy` state above: two clicks handled in the same
  // synchronous tick (a genuine rapid double-click) both close over the SAME
  // render's `busy` value, since `setBusy(true)` from the first click doesn't
  // update that closure's `busy` before the second click's own guard check
  // runs — only a ref mutates synchronously in time for the second call to
  // see it. `busy` state stays for UI (disabling the Share trigger).
  const busyRef = useRef(false)
  const exportJSON = useGraphStore((s) => s.exportJSON)

  const openConfirm = () => setSurface({ phase: 'confirm' })
  const cancel = () => setSurface(null)

  // #627 — the share flow, its refusals and its one-at-a-time ref are the phone's too (ui/shareAction.ts)
  const guard = { ref: busyRef, setBusy }
  const doc = () => exportJSON(recommendedRunConfigForExport())

  const confirm = async () => {
    setSurface(null)
    // Clipboard API missing or denied ⇒ `copied` false: the field in the panel is the fallback
    const made = await runPlainShareLink(doc, guard, t)
    if (made) setSurface({ phase: 'panel', url: made.url, copied: made.copied })
  }

  /** Issue #300 — the protected link. The dialog stays open while the key is
   *  derived and shows anything but `ok` itself (over the cap, no public
   *  address, no Web Crypto), so nothing is alerted from here. On `ok` the
   *  LINK is copied - never the password - and the panel opens. */
  const confirmProtected = async (password: string): Promise<ProtectedShareLinkResult> => {
    const { result, copied } = await runProtectedShareLink(doc, password, guard)
    if (result.status === 'ok') setSurface({ phase: 'panel', url: result.url, copied, protected: true })
    return result
  }

  const retryCopy = async (): Promise<boolean> => {
    if (surface?.phase !== 'panel') return false
    const ok = await copyShareLink(surface.url)
    if (ok) setSurface({ ...surface, copied: true })
    return ok
  }

  const closePanel = () => setSurface(null)

  return { surface, busy, openConfirm, cancel, confirm, confirmProtected, retryCopy, closePanel }
}
