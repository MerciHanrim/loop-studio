import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useT } from '../../i18n'
import { selectTemporary, useSessionStore } from '../../store/sessionStore'
import { topOverlay } from '../../ui/overlayStack'
import type { ProtectedShareLinkResult } from '../../ui/shareAction'
import { ShareCreateDialog } from './ShareCreateDialog'
import { useAnchoredPosition } from './useAnchoredPosition'
import { useOutsideDismiss } from './useOutsideDismiss'
import type { ShareSurface as ShareSurfaceState } from './useShareSurface'

type Props = {
  surface: ShareSurfaceState
  /** whichever trigger is currently real — Share's own button when inline,
   *  the `…` trigger when collapsed — captured by `Toolbar.tsx` at the
   *  moment the flow opened. */
  anchorRef: RefObject<HTMLElement | null>
  returnFocusTo: () => HTMLElement | null | undefined
  /** #881 (SH5) — where focus goes when the result panel is closed by the keyboard or its Close
   *  button: the Share control that is real at that moment (Share's own button when inline, ⋯
   *  when collapsed), resolved then, not when the flow opened */
  panelReturnFocusTo: () => HTMLElement | null | undefined
  onConfirm: () => void
  /** issue #300 — the protected link; anything but `ok` is shown inside the dialog */
  onConfirmProtected: (password: string) => Promise<ProtectedShareLinkResult>
  onCancel: () => void
  onRetryCopy: () => Promise<boolean>
  onClosePanel: () => void
}

// Toolbar-level host for Share's confirm→panel flow (review condition 3):
// `ShareButton` itself only ever calls `onOpenConfirm`, so this is the ONLY
// place `.share-pop` is rendered and the only place its interactions
// (outside-click close, Escape close, auto-select the URL, re-copy) live.
// Positioned with `useAnchoredPosition` since the panel's own `.menu`
// (`position: relative`) ancestor no longer exists once lifted here.
export function ShareSurface({
  surface,
  anchorRef,
  returnFocusTo,
  panelReturnFocusTo,
  onConfirm,
  onConfirmProtected,
  onCancel,
  onRetryCopy,
  onClosePanel,
}: Props) {
  const t = useT()
  const temporary = useSessionStore(selectTemporary)
  const panelRef = useRef<HTMLDivElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const panelOpen = surface?.phase === 'panel'
  const pos = useAnchoredPosition(anchorRef, panelRef, panelOpen)

  // a click elsewhere closes the panel and leaves focus where that click put it (#881, SH5)
  useOutsideDismiss(panelOpen, panelRef, onClosePanel)

  // #881 (SH4) — the latest close, read through a ref: `onClosePanel` is a new function on every
  // render, and an effect that depended on it took its listener off and put it back during an
  // Escape's own dispatch (when leaving the Observation view re-rendered), so the panel missed it
  const closeRef = useRef(onClosePanel)
  const returnRef = useRef(panelReturnFocusTo)
  useEffect(() => {
    closeRef.current = onClosePanel
    returnRef.current = panelReturnFocusTo
  })
  /** #881 (SH5) — closed by the keyboard or its Close button, focus goes back to the Share control
   *  that is real once the panel is gone (Share's own button, or ⋯ when the toolbar is collapsed);
   *  a control that is gone or hidden by then takes nothing */
  const closeAndReturn = () => {
    closeRef.current()
    requestAnimationFrame(() => {
      const back = returnRef.current()
      if (back?.isConnected && back.getClientRects().length > 0) back.focus()
    })
  }
  const closeAndReturnRef = useRef(closeAndReturn)
  useEffect(() => {
    closeAndReturnRef.current = closeAndReturn
  })

  useEffect(() => {
    if (!panelOpen) return
    // issue #413 (Lumi, 2026-10-30) — the panel is not an overlay-stack entry;
    // while a dialog or a sheet is open above it, the Escape is theirs: the
    // panel neither closes nor touches the event, and answers the next one.
    // #881 (SH4) — otherwise the Escape is the panel's: taken in the capture phase and marked
    // (`preventDefault`), so a layer below it (the Observation view) leaves it alone. One Escape,
    // one layer; the next Escape reaches the view.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || topOverlay() != null) return
      e.preventDefault()
      closeAndReturnRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
    }
  }, [panelOpen])

  // #881 (SH5) — focus goes into the URL field, selected, once the panel is shown (it stays hidden
  // until its position is measured, and a hidden field takes no focus; `select()` alone moved none).
  // Once per opening: a later move of the panel does not take focus back.
  const shown = panelOpen && pos != null
  useEffect(() => {
    if (!shown) return
    const url = urlRef.current
    if (!url) return
    url.focus({ preventScroll: true })
    url.select()
  }, [shown])

  const retryCopy = () => {
    void onRetryCopy().then((ok) => {
      if (!ok) urlRef.current?.select()
    })
  }

  return (
    <>
      <ShareCreateDialog
        open={surface?.phase === 'confirm'}
        temporary={temporary}
        onCreatePlain={onConfirm}
        onCreateProtected={onConfirmProtected}
        onCancel={onCancel}
        returnFocusTo={returnFocusTo}
      />

      {panelOpen && surface.phase === 'panel' ? (
        <div
          ref={panelRef}
          className="menu__pop share-pop"
          role="dialog"
          aria-label={t('share.panel.label')}
          style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
        >
          <div className="share-pop__status">
            {surface.copied ? t('share.panel.copied') : t('share.panel.copyThis')}
          </div>
          {surface.protected ? (
            <div className="share-pop__status share-pop__status--protected" data-share-protected="note">
              {t('share.panel.protected')}
            </div>
          ) : null}
          <input dir="ltr"
            ref={urlRef}
            className="share-pop__url"
            type="text"
            readOnly
            value={surface.url}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="share-pop__row">
            <button type="button" className="btn btn--sm" onClick={retryCopy}>
              {surface.copied ? t('share.panel.copyAgain') : t('share.panel.copy')}
            </button>
            <button type="button" className="btn btn--sm" onClick={closeAndReturn}>
              {t('share.panel.close')}
            </button>
          </div>
        </div>
      ) : null}
    </>
  )
}
