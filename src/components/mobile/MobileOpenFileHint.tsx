import { createPortal } from 'react-dom'
import { useGraphStore } from '../../store/graphStore'
import { useIsMobile } from '../../ui/media'
import { useTopStackSlot } from '../../ui/topStack'
import { useT } from '../../i18n'

// docs/mobile.md §MV6 — Loop Studio has no account / cloud sync, so on a phone
// you view your work by opening a file or a Share link. Until this session has
// loaded something of its own (it is still the built-in first-boot sample),
// show a card that says so and offers the file picker. It clears itself the
// moment a document / template / Share link loads (pristineSample -> false).
// Issue #808 — shown in the page, at the end of the top stack under the top bar
// (App.tsx `.top-stack`), not fixed over the canvas, where it covered the notices.

export function MobileOpenFileHint({ onOpenFile }: { onOpenFile: () => void }) {
  const t = useT()
  const isMobile = useIsMobile()
  const pristine = useGraphStore((s) => s.pristineSample)
  const slot = useTopStackSlot()
  if (!isMobile || !pristine || !slot) return null

  return createPortal(
    <div className="openhint" role="note" data-covered-by-sheets="">
      <p className="openhint__title">{t('openhint.title')}</p>
      <p className="openhint__body">{t('openhint.body')}</p>
      <button type="button" className="btn openhint__btn" onClick={onOpenFile}>
        {t('openhint.button')}
      </button>
      <p className="openhint__sub">{t('openhint.sub')}</p>
    </div>,
    slot,
  )
}
