import { useT } from '../i18n'
import { HelpTextDialog } from './HelpTextDialog'

// Help ▸ How a timetable is read (SEMANTICS-M7.md §M7-5, #519). A table is a plan or
// what is available, the meaning belongs to the table, so every line that reads one
// table reads it the same way, and a supply that is off is told by the strip, the
// Inspector and the CSV, not by the run bar.

type Props = {
  open: boolean
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null | undefined
}

export function TimetableHelpDialog({ open, onClose, returnFocusTo }: Props) {
  const t = useT()
  return (
    <HelpTextDialog
      open={open}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      title={t('help.timetable.title')}
      paragraphs={[t('help.timetable.p1'), t('help.timetable.p2'), t('help.timetable.p3')]}
    />
  )
}
