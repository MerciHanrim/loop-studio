import { useState } from 'react'
import { useT, type MessageKey } from '../i18n'
import { autosaveRefusedNow, exportableDocument } from '../store/sessionActions'
import { downloadText } from '../ui/download'
import { ConfirmDialog } from './ConfirmDialog'
import { TEMPLATE_KEY } from './templateKeys'

// #834 — the one question before New, a Template or a file replaces the open
// diagram, on the desktop and on the phone. WHEN to ask stays with each action
// (New always asks on the desktop; a Template asks when the canvas has content
// on the desktop and when it is not the first-run sample on the phone; a file
// asks when `sessionHasWork`, ui/importAction.ts). WHAT is asked is this one
// dialog: the action's own title, body and confirm, and, while the autosave is
// refused, a note that the canvas may be the only copy, an Export Graph JSON
// button, and a confirm that says it replaces without exporting until an
// export has been made. The autosave is judged when the question opens and
// again when its confirm is pressed (`autosaveRefusedNow`, which tries a
// refused write once more): a refusal that began while it was open turns it
// into the refused question instead of replacing; one that ended goes ahead.

export type ReplaceAction = { kind: 'new' } | { kind: 'template'; id: string } | { kind: 'file' }

const KEYS = {
  new: { title: 'toolbar.newGraph.title', body: 'toolbar.newGraph.body', confirm: 'toolbar.newGraph.confirm', unsavedConfirm: 'toolbar.newGraph.confirmUnsaved' },
  template: { title: 'templates.replace.title', body: 'templates.replace.body', confirm: 'templates.replace.confirm', unsavedConfirm: 'templates.replace.confirmUnsaved' },
  file: { title: 'import.replace.title', body: 'import.replace.body', confirm: 'import.replace.confirm', unsavedConfirm: 'import.replace.confirmUnsaved' },
} as const satisfies Record<ReplaceAction['kind'], Record<string, MessageKey>>

type Pending = { action: ReplaceAction; run: () => void; unsaved: boolean; exported: boolean }

export function useReplaceQuestion(returnFocusTo?: () => HTMLElement | null | undefined) {
  const t = useT()
  const [pending, setPending] = useState<Pending | null>(null)

  /** ask before `run` replaces the open diagram */
  const ask = (action: ReplaceAction, run: () => void) => setPending({ action, run, unsaved: autosaveRefusedNow(), exported: false })

  const keys = pending ? KEYS[pending.action.kind] : null
  const body =
    pending?.action.kind === 'template'
      ? t('templates.replace.body', { name: t(TEMPLATE_KEY[pending.action.id as keyof typeof TEMPLATE_KEY].name) })
      : keys
        ? t(keys.body)
        : ''

  const dialog = (
    <ConfirmDialog
      // a refused question that replaces a saved one is a new dialog: its confirm is armed again
      key={pending?.unsaved ? 'unsaved' : 'saved'}
      open={pending != null}
      title={keys ? t(keys.title) : ''}
      body={body}
      note={pending?.unsaved ? t('autosave.replaceNote') : undefined}
      confirmLabel={keys ? t(pending?.unsaved && !pending.exported ? keys.unsavedConfirm : keys.confirm) : ''}
      extraAction={
        pending?.unsaved
          ? {
              label: t('autosave.exportButton'),
              onClick: () => {
                setPending((p) => (p ? { ...p, exported: true } : p))
                downloadText(exportableDocument(), 'loop-studio-graph.json')
              },
            }
          : undefined
      }
      onConfirm={() => {
        const p = pending
        if (!p) return
        // judged again in both directions: a refusal that began meanwhile asks the
        // refused question first; one that ended meanwhile (the write is kept now)
        // goes ahead, as the person confirmed the stronger question
        const refused = autosaveRefusedNow()
        if (refused && !p.unsaved) {
          setPending({ ...p, unsaved: true, exported: false })
          return
        }
        setPending(null)
        p.run()
      }}
      onCancel={() => setPending(null)}
      returnFocusTo={returnFocusTo}
    />
  )
  return { ask, dialog }
}
