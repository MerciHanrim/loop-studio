import { useT } from '../i18n'
import { HelpTextDialog } from './HelpTextDialog'

// Help ▸ How a run rule reads a tank (SEMANTICS-M6.md §M6-9). A rule is read once a step,
// so the one-step delay and the step-length warnings are what a person needs in words.
// The numbers in the text are pinned against the engine in `src/engine/runRuleHelp.test.ts`.

type Props = {
  open: boolean
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null | undefined
}

export function RunRuleHelpDialog({ open, onClose, returnFocusTo }: Props) {
  const t = useT()
  return (
    <HelpTextDialog
      open={open}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      title={t('help.runRule.title')}
      paragraphs={[
        t('help.runRule.p1'),
        t('help.runRule.p2'),
        t('help.runRule.p3'),
        t('help.runRule.p4'),
        // #520 — the start warning, which holds with or without a rule
        t('help.runRule.p6'),
        t('help.runRule.p5'),
      ]}
    />
  )
}
