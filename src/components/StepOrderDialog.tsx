import { useT } from '../i18n'
import { HelpTextDialog } from './HelpTextDialog'

// Help ▸ How a step fills and empties a Pool (SEMANTICS-M5.md §M5-12). A varying
// input makes the order inside a step visible, and it does not read as one would
// guess: a Pool fills first, a line then takes what the Pool held when the step
// began, and the Timeline draws the end of the step. The numbers in the text are
// pinned against the engine in `src/engine/stepOrderHelp.test.ts`.

type Props = {
  open: boolean
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null | undefined
}

export function StepOrderDialog({ open, onClose, returnFocusTo }: Props) {
  const t = useT()
  return (
    <HelpTextDialog
      open={open}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      title={t('help.stepOrder.title')}
      paragraphs={[t('help.stepOrder.p1'), t('help.stepOrder.p2'), t('help.stepOrder.p3')]}
    />
  )
}
