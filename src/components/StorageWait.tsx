import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n'
import { sessionLock } from '../storage/sessionLock'

// Issue #818, part C — a tab that waits for another tab's reset or deletion
// says so, instead of a blank page (a tab that is starting) or a diagram that
// takes edits it may have to drop (a tab that was told to stop).
//
// Such a wait is usually over within a few milliseconds: the other tab holds
// the storage for one synchronous step. So nothing is SHOWN before
// `STORAGE_WAIT_SHOW_MS`; what is immediate is that the tab takes no input.

/** how long a wait lasts before the tab says that it is waiting */
export const STORAGE_WAIT_SHOW_MS = 300

function StorageWaitCard() {
  const t = useT()
  return (
    <section className="gate__card" role="status" data-storage-wait="other-tab">
      <h1 className="gate__title">{t('storage.wait.title')}</h1>
      <p className="gate__lead">{t('storage.wait.body')}</p>
    </section>
  )
}

/** the whole page, for the boot module: the app is not there yet */
export function StorageWaitScreen() {
  return (
    <main className="gate">
      <StorageWaitCard />
    </main>
  )
}

/**
 * The whole page, for the boot module, INSTEAD of the gate and the app: a
 * reset that began is stored and could not be finished (the browser refused a
 * removal again, or nothing here can hold another tab back). Nothing stored is
 * read while this is shown. "Try again" loads the page again, which tries to
 * finish the reset again; the other way out is the browser's own deletion of
 * the site's data, which the text names.
 */
export function ResetUnfinishedScreen({ onRetry }: { onRetry: () => void }) {
  const t = useT()
  return (
    <main className="gate">
      <section className="gate__card" role="alert" data-storage-wait="reset-unfinished">
        <h1 className="gate__title">{t('storage.unfinished.title')}</h1>
        <p className="gate__lead">{t('storage.unfinished.body')}</p>
        <div className="gate__choices">
          <button type="button" className="btn gate__btn" data-storage-retry="" onClick={onRetry}>
            {t('recovery.retry')}
          </button>
        </div>
      </section>
    </main>
  )
}

/**
 * Over the running app. From the moment the tab is told to stop, a layer over
 * everything takes the pointer and the keyboard is not passed on (the page's
 * own shortcuts and typing; the browser's own keys, a reload for one, still
 * work); the card appears on it after `STORAGE_WAIT_SHOW_MS` (index.css
 * `.storage-wait`, a delayed appearance and no state). Writes are held back at
 * the storage port whatever is pressed: the layer is what the person sees, not
 * what keeps the storage as it is.
 */
export function StorageWaitOverlay() {
  const waiting = useSyncExternalStore(sessionLock.subscribe, sessionLock.waiting)
  useEffect(() => {
    if (!waiting) return
    const block = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\d+$/.test(e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', block, true)
    return () => window.removeEventListener('keydown', block, true)
  }, [waiting])
  if (!waiting) return null
  return createPortal(
    <div className="storage-wait">
      <StorageWaitCard />
    </div>,
    document.body,
  )
}
