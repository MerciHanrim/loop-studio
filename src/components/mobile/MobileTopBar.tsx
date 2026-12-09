import { useRef, type ChangeEvent } from 'react'
import { useReactFlow } from '@xyflow/react'
import { selectOverlay, useUiStore } from '../../store/uiStore'
import { useT } from '../../i18n'
import { openDocumentText } from '../../ui/importAction'
import { Logo } from '../Logo'
import { RevisionChip } from '../RevisionChip'
import { useReplaceQuestion } from '../useReplaceQuestion'
import { MobileMoreMenu } from './MobileMoreMenu'
import { MobileOpenFileHint } from './MobileOpenFileHint'
import { Icon } from '../../ui/icons'

// docs/mobile.md §MV6 — the compact top bar: Logo mark, a "view & run" caption,
// and a single More button. No palette, no undo/redo, no New (editing is
// desktop-only).

export function MobileTopBar() {
  const fileRef = useRef<HTMLInputElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const overlay = useUiStore(selectOverlay)
  const toggleOverlay = useUiStore((s) => s.toggleOverlay)
  const { getViewport, setViewport } = useReactFlow()
  const t = useT()
  // docs/localization.md Slice 2b — the replace-confirm is an in-app dialog; the
  // import runs only after Confirm or on the no-question path, and Cancel drops
  // the file's text. #834 — the question and when it is asked are the desktop's
  // too (`openDocumentText`, `useReplaceQuestion`).
  const replaceQuestion = useReplaceQuestion(() => moreRef.current)

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    // #627 — the same Import action as the desktop's (ui/importAction.ts)
    file.text().then(
      (text) => openDocumentText(text, { setViewport, t, ask: (run) => replaceQuestion.ask({ kind: 'file' }, run) }),
      () => window.alert(t('import.readError')),
    )
  }

  return (
    <header className="toolbar toolbar--mobile" data-tour="mobile-open">
      <span className="toolbar__mark">
        <Logo />
      </span>
      <span className="toolbar__vr">{t('mobile.topbar.caption')}</span>
      <RevisionChip className="rev-chip--mobile" />
      <button
        ref={moreRef}
        type="button"
        className="btn mob-more"
        data-tour="mobile-more"
        data-covered-by-sheets=""
        aria-haspopup="dialog"
        aria-expanded={overlay === 'more'}
        aria-label={t('mobile.more')}
        onClick={() => toggleOverlay('more')}
      >
        <Icon name="more" />
      </button>

      <MobileMoreMenu fileInputRef={fileRef} moreBtnRef={moreRef} getViewport={getViewport} />
      <MobileOpenFileHint onOpenFile={() => fileRef.current?.click()} />
      <input ref={fileRef} type="file" accept=".json" hidden onChange={onFile} />

      {replaceQuestion.dialog}
    </header>
  )
}
