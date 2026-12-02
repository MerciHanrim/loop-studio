// #627 — Export ▸ Workspace JSON's action, one copy for the desktop's Export menu and the phone's More menu.
//
// §W8 / §W4 — the Workspace file is planned at the current view; it must fit `WORKSPACE_MAX_BYTES` (a dev build
// may lower the cap through `window.__workspaceMaxBytes`, for the size tests). Over the cap even without the last
// Monte Carlo distribution, the export is refused with a message; over it only because of the distribution, the
// question offers to save without it; otherwise the question is the plain summary. This plans the step; showing
// the question, writing the file and closing a sheet stay with each surface.

import type { MessageKey } from '../i18n'
import { WORKSPACE_MAX_BYTES } from '../model/workspace'
import { useMcStore } from '../store/mcStore'
import { useSimStore } from '../store/simStore'
import { decideWorkspaceExport, planWorkspaceExport, type Viewport } from '../store/workspaceIO'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** the name the Workspace file is saved under */
export const WORKSPACE_FILE_NAME = 'loop-studio-workspace.json'

/** what Export ▸ Workspace JSON does next: alert `message` and stop, or ask with `body` and `confirmLabel`,
 *  and on Confirm save `text` */
export type WorkspaceExportStep = { kind: 'reject'; message: string } | { kind: 'confirm'; body: string; confirmLabel: string; text: string }

const MiB = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MiB`

/** plan Export ▸ Workspace JSON at this view */
export function planWorkspaceDownload(viewport: Viewport, t: Translate): WorkspaceExportStep {
  const mc = useMcStore.getState()
  const sim = useSimStore.getState()
  const { full, lean } = planWorkspaceExport(viewport)
  const cap = import.meta.env.DEV
    ? ((window as unknown as { __workspaceMaxBytes?: number }).__workspaceMaxBytes ?? WORKSPACE_MAX_BYTES)
    : WORKSPACE_MAX_BYTES
  const decision = decideWorkspaceExport(full, lean, cap)

  if (decision.kind === 'reject') {
    return { kind: 'reject', message: t('export.workspace.reject', { size: MiB(decision.bytes), limit: MiB(WORKSPACE_MAX_BYTES) }) }
  }

  const items = [t('export.workspace.item.runConfig')]
  if (mc.status === 'done' && mc.result) items.push(t('export.workspace.item.distribution', { runs: mc.config.runs }))
  items.push(t('export.workspace.item.timeline'), t('export.workspace.item.canvas'), t('export.workspace.item.liveRun', { step: sim.stepIndex }))
  const summary = `${t('export.workspace.included', { items: items.join(', ') })}\n${t('export.workspace.excluded')}`

  if (decision.kind === 'confirm-omit') {
    return {
      kind: 'confirm',
      body: `${summary}\n\n${t('export.workspace.omit.body', { full: MiB(decision.full.bytes), limit: MiB(WORKSPACE_MAX_BYTES), lean: MiB(decision.lean.bytes) })}`,
      confirmLabel: t('export.workspace.omit.confirm'),
      text: decision.lean.text,
    }
  }
  return { kind: 'confirm', body: summary, confirmLabel: t('export.workspace.confirm'), text: decision.option.text }
}
