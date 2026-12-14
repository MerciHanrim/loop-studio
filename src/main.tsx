import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@xyflow/react/dist/style.css'
import './index.css'
import { StorageGate } from './components/StorageGate'
import { ResetUnfinishedScreen, STORAGE_WAIT_SHOW_MS, StorageWaitOverlay, StorageWaitScreen } from './components/StorageWait'
import { initI18n } from './i18n'
import { classifyFragment } from './model/share'
import type { StoredRecordRead } from './model/serialize'
import { takeDidNotOpenNote } from './storage/didNotOpenNote'
import { ResetUnfinishedError, sessionLock } from './storage/sessionLock'
import { storagePort, storageSession, WORK_KEY, type StorageMode } from './storage/storagePort'
import { applyTheme } from './theme/theme'

// Issue #297 — the boot module: the gate in front of everything stored.
//
// This file imports nothing that reads the browser profile. The stores, and
// the App that uses them, live behind `import('./startApp')`, which runs only once
// the storage session is open. Until then the port is shut (every call
// throws), so the only storage read on this page is the mode key below.
//
// Since #818 part C one more read comes first: the session mark, read when this
// tab comes in among the browser's tabs (`sessionLock.start`). It says which
// reset or deletion the stored data last went through, and nothing else. When
// it says that a reset began and did not finish, this tab finishes it with the
// storage to itself before it goes on; where that fails, the page stops on a
// screen of its own and the mode key below is never read.
//
// Three ways in:
//   remembered `personal`   the person asked to trust this browser: open the
//                           browser door and start, with no gate. The theme was
//                           already applied before the first paint by the boot
//                           script in <head>, which read the same mode key.
//   remembered `temporary`  open the in-memory door and start, with no gate.
//   nothing remembered,     show the gate, in the BROWSER's language (the port
//   or the portable file    is shut, so `initI18n` cannot see a stored one) and
//                           in the system theme. The answer opens a door, is
//                           remembered only when the box was ticked, and then
//                           the app starts.
//
// The gate shows nothing about stored work: it is drawn before anything stored
// is read, so there is nothing it could show.

// Service worker — Production / PWA-test build only. `__PWA_ENABLED__` is a
// compile-time constant, so this whole block (and `./pwa/register-sw`) is
// tree-shaken out of a plain `npm run build`, dev, and portable (docs/pwa.md
// §P7). The origin allow-list inside `registerPwa` is the second gate. The
// PWA's cache holds app files only, never user work, so registering it before
// the storage gate is allowed (issue #297).
if (__PWA_ENABLED__) {
  void import('./pwa/register-sw').then((m) => m.registerPwa())
}

/**
 * #420 item (3) — before any store exists, a personal session reads its saved
 * diagram. Readable or absent: on to the app. Unreadable, or storage that
 * cannot be read: the record is held at the port and the recovery screen is
 * drawn INSTEAD of the app — nothing that could write exists until the person
 * chooses. Resolves when the app may start (in the session that choice left).
 */
async function recoverIfUnreadable(): Promise<void> {
  if (storageSession.mode() !== 'personal') return
  const { acceptOverLimitRecord, readStoredRecord: readRecord } = await import('./model/serialize')
  // #898 (Lumi, 2026-12-14: D3) — this tab's last start stopped on a render error before the app was drawn. A saved
  // diagram that reads is then not drawn again by itself: the recovery screen shows it as one that did not open,
  // for as long as the record is the same text. Another tab's save changes that, like any change on this screen.
  const didNotOpen = takeDidNotOpenNote()
  const textNow = (): string | null => {
    try {
      return storagePort.getItem(WORK_KEY)
    } catch {
      return null
    }
  }
  const errorText = didNotOpen && readRecord().kind === 'ok' ? textNow() : null
  const readStoredRecord = (): StoredRecordRead => {
    const r = readRecord()
    if (errorText === null || r.kind !== 'ok' || textNow() !== errorText) return r
    return { kind: 'unreadable', text: errorText, reason: 'did-not-open', newer: false }
  }
  const first = readStoredRecord()
  if (first.kind === 'ok' || first.kind === 'none') return
  storageSession.holdWork()
  await initI18n()
  const { RecoveryScreen } = await import('./components/RecoveryScreen')
  await new Promise<void>((resolve) => {
    const root = createRoot(document.getElementById('root')!)
    const done = (outcome: 'start' | 'temporary') => {
      root.unmount()
      if (outcome === 'temporary') {
        storageSession.use('temporary') // the held record stays held, untouched
      } else {
        storageSession.releaseWork() // read again and readable, or discarded
      }
      resolve()
    }
    root.render(
      <StrictMode>
        <RecoveryScreen
          initial={first}
          reread={readStoredRecord}
          discardIfUnchanged={(expected) => {
            // #420 review — read again right before removing: another tab may
            // have saved since the screen showed `expected`; then nothing goes
            const now = readStoredRecord()
            if (now.kind !== 'unreadable' || now.text !== expected) return now
            // #818 part C — `false`: another tab reset or deleted meanwhile;
            // nothing was removed here, and this page is about to reload
            return storageSession.discardHeldWork() ? null : now
          }}
          openWithoutExtraIfUnchanged={(expected) => {
            // #823 — the confirmation was for the record as it was shown: read
            // again, and accept that text only. Nothing is written here; the
            // app then starts with it, without the tables past the limit, and
            // writes it once it has started (#891, `saveAcceptedOverLimitRecord`).
            const now = readStoredRecord()
            if (now.kind !== 'unreadable' || now.text !== expected || !now.overLimit) return now
            acceptOverLimitRecord(expected)
            return null
          }}
          onDone={done}
        />
        {/* #818 part C — told to stop by another tab: this screen waits too */}
        <StorageWaitOverlay />
      </StrictMode>,
    )
  })
}

async function start(): Promise<void> {
  await recoverIfUnreadable()
  // #645 (owner's decision, 2026-12-02) — an autosave record opens as written: the boot no longer re-places a
  // pre-grid record (the removed `layoutBoot.ts`, whose rewrite also dropped the record's kinds, time, timetables
  // and recommended run settings)
  const { startApp } = await import('./startApp')
  await startApp()
}

/**
 * #818 part C — `work` is a wait for another tab (one that is resetting or
 * deleting stored data: `src/storage/sessionLock.ts`). It is nearly always over
 * at once; when it lasts, the page says that it is waiting instead of staying
 * blank, in the browser's language like the gate (the port is still shut).
 */
async function sayingWhenItWaits<T>(work: Promise<T>): Promise<T> {
  let over = false
  let root: Root | null = null
  const timer = setTimeout(() => {
    void initI18n().then(() => {
      if (over) return
      root = createRoot(document.getElementById('root')!)
      root.render(
        <StrictMode>
          <StorageWaitScreen />
        </StrictMode>,
      )
    })
  }, STORAGE_WAIT_SHOW_MS)
  try {
    return await work
  } finally {
    over = true
    clearTimeout(timer)
    ;(root as Root | null)?.unmount()
  }
}

/**
 * Open the storage session the gate was answered with (or the remembered one).
 * A personal session takes or makes the browser's session id first, under the
 * lock (#818 part C). `false`: a reset that had been cut short was finished
 * just now, the start-up choice went with it, and the page starts over.
 *
 * `remember` is the box on the gate. When another tab reset or deleted between
 * the answer and the opening (this tab waited for it), the session opens but
 * the choice is not stored: it was made before that reset, and "every key" of a
 * reset includes it.
 */
async function openSession(mode: StorageMode, remember: boolean): Promise<boolean> {
  const seen = sessionLock.changes()
  const stillAsked = () => remember && sessionLock.changes() === seen
  if (mode === 'temporary') {
    await sayingWhenItWaits(sessionLock.whenIn())
    storageSession.use(mode)
    if (stillAsked()) storageSession.remember(mode)
    return true
  }
  let finishedReset: boolean
  try {
    finishedReset = await sayingWhenItWaits(
      sessionLock.personal((finished) => {
        if (finished) return true
        storageSession.use(mode)
        if (stillAsked()) storageSession.remember(mode)
        return false
      }),
    )
  } catch (e) {
    // a reset that began is stored (found only now: its mark was in the work
    // record's key) and could not be finished: no personal session opens
    if (!(e instanceof ResetUnfinishedError)) throw e
    await showResetUnfinished()
    return false
  }
  if (finishedReset) window.location.reload()
  return !finishedReset
}

/**
 * #818 part C — a reset that began is stored and could not be finished. The
 * page stops here: no gate, no app, and nothing stored is read (the mode key,
 * the document and the rest are what that reset was to remove). The screen
 * offers to try again, which loads the page again, and names the browser's own
 * deletion of the site's data. In the browser's language and the system theme,
 * like the gate.
 */
async function showResetUnfinished(): Promise<void> {
  applyTheme('system')
  await initI18n()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ResetUnfinishedScreen onRetry={() => window.location.reload()} />
    </StrictMode>,
  )
}

async function boot(): Promise<void> {
  // #818 part C — before anything else: this tab comes in among the tabs of the
  // browser (the shared lock). A reset that was cut short is finished first,
  // with the storage to this tab alone (the exclusive lock); where it cannot
  // be finished the page stops, before the mode key is read.
  const { finishedReset, resetUnfinished } = await sayingWhenItWaits(sessionLock.start())
  if (resetUnfinished) {
    await showResetUnfinished()
    return
  }
  // the boot script in <head> applied a stored theme before that reset was
  // finished: the theme went with the rest
  if (finishedReset) applyTheme('system')

  const remembered = storageSession.readRemembered()
  if (remembered !== null) {
    if (await openSession(remembered, false)) void start()
    return
  }
  // a share link in the address - plain (`g1`) or protected (`p1`) - is told to
  // the gate: a temporary session keeps the shared document out of this
  // browser's storage. The fragment itself is only classified here; it is read
  // and tidied by the app, after the gate (issue #300).
  const waiting = typeof location !== 'undefined' ? classifyFragment(location.hash).kind : 'foreign'
  const shareLinkWaiting = waiting === 'share' || waiting === 'protected'
  await initI18n()
  const host = document.getElementById('root')!
  const root = createRoot(host)
  const answer = (mode: StorageMode, remember: boolean) => {
    root.unmount()
    void openSession(mode, remember).then((opened) => {
      if (opened) void start()
    })
  }
  root.render(
    <StrictMode>
      <StorageGate shareLinkWaiting={shareLinkWaiting} onAnswer={answer} />
      {/* #818 part C — told to stop by another tab: the gate waits too */}
      <StorageWaitOverlay />
    </StrictMode>,
  )
}

void boot()
