import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../i18n'
import { useGraphStore } from '../store/graphStore'
import { recommendedRunConfigForExport } from '../store/mcStore'
import { storageSession } from '../storage/storagePort'
import { downloadText } from '../ui/download'

// #898 (Lumi, 2026-12-14: D3, D4) — what the root error boundary shows in place of the emptied page. By then the
// page has stopped saving (`protectAfterRenderError`), so the diagram saved in this browser is the last one
// successfully saved. Two choices:
//   - Save a copy of the document: the document as the stores hold it now, written out as Export writes it. It holds
//     the changes made since the last successful save (one still waiting on the debounce, and every change while
//     saves were held or refused), and may hold the value that caused the error: it is a file the person keeps,
//     never written back to the browser. Where it cannot be written out, the screen says so and stays.
//   - Reload: the page loads again and opens the saved diagram. After an error before the diagram opened (`appOpened`),
//     that start shows the recovery screen instead (`DID_NOT_OPEN_KEY`).
// The error's message and component stack are in a collapsed section with a Copy button. Nothing is sent, and
// nothing of them is kept after the page closes.

export function CrashScreen({ error, componentStack }: { error: Error; componentStack: string }) {
  const t = useT()
  const [copyFailed, setCopyFailed] = useState(false)
  const [detailsCopy, setDetailsCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const leadId = useId()
  const temporary = storageSession.mode() === 'temporary'
  const details = [`${error.name}: ${error.message}`, componentStack.trim()].filter((s) => s !== '').join('\n')

  // focus on the heading, as on the recovery screen: the explanation is read first
  useEffect(() => {
    headingRef.current?.focus({ focusVisible: false })
  }, [])

  const saveCopy = () => {
    try {
      downloadText(useGraphStore.getState().exportJSON(recommendedRunConfigForExport()), 'loop-studio-graph.json')
      setCopyFailed(false)
    } catch {
      setCopyFailed(true)
    }
  }

  const copyDetails = () => {
    const done = (ok: boolean) => setDetailsCopy(ok ? 'copied' : 'failed')
    try {
      void navigator.clipboard.writeText(details).then(
        () => done(true),
        () => done(false),
      )
    } catch {
      done(false)
    }
  }

  return (
    <main className="gate recovery" data-crash="">
      <section className="gate__card" aria-labelledby={titleId} aria-describedby={leadId}>
        <h1 id={titleId} className="gate__title" ref={headingRef} tabIndex={-1}>
          {t('crash.title')}
        </h1>
        <p id={leadId} className="gate__lead">
          {t(temporary ? 'crash.body.temporary' : 'crash.body')}
        </p>
        {copyFailed ? (
          <p className="gate__note" role="alert" data-crash-note="copy-failed">
            {t('crash.copyFailed')}
          </p>
        ) : null}
        <div className="recovery__actions">
          <button type="button" className="btn gate__btn" data-crash-action="save-copy" onClick={saveCopy}>
            {t('crash.saveCopy')}
          </button>
          <button type="button" className="btn gate__btn" data-crash-action="reload" onClick={() => location.reload()}>
            {t('crash.reload')}
          </button>
        </div>
        <details className="crash__details">
          <summary>{t('crash.details')}</summary>
          <pre className="crash__text" data-crash-details="">
            {details}
          </pre>
          <button type="button" className="btn" data-crash-action="copy-details" onClick={copyDetails}>
            {t('crash.copyDetails')}
          </button>
          {detailsCopy !== 'idle' ? (
            <p className="gate__note" role="status" data-crash-note={detailsCopy}>
              {t(detailsCopy === 'copied' ? 'crash.detailsCopied' : 'crash.detailsNotCopied')}
            </p>
          ) : null}
        </details>
      </section>
    </main>
  )
}
