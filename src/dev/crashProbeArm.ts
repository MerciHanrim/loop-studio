// #898 — DEV ONLY: what the tests set to make `CrashProbe` (`./crashProbe.tsx`) throw. Its own module, apart from
// the component, so the component file exports a component only. `startApp` puts `crashProbe` on the dev store
// bridge only when `import.meta.env.DEV`, which is statically false in the production and portable builds.
//   __loop.crash.arm('render')            the next render of the probe at the root throws
//   __loop.crash.arm('effect')            the next effect of the probe at the root throws
//   __loop.crash.arm('render', 'left')    the probe in a panel throws (#898 step 2: `CrashPlace`)
//   __loop.crash.arm('render', 'dialog')  the probe drawn inside the open dialog throws (#898 step 3)
//   __loop.crash.arm('render', 'dialog-self')  the open dialog's OWN render throws, at its next render (`crashInRender`)
//   __loop.crash.disarm()                 no probe throws any more (a panel's Try again draws it again)
//   /?test-crash=render                   the first render throws: an error while the app is drawn for the first time
//   /?test-crash=render&test-crash-at=left  the same, from the probe in that panel
// The address is read, not storage: a test of what this page reads from storage sees nothing of this.

export type CrashWhere = 'render' | 'effect'
/** where a probe is drawn: under the root boundary alone, or inside a panel's boundary (`PanelBoundary`) */
export type CrashPlace = 'root' | 'left' | 'inspector' | 'chart' | 'playbar' | 'dialog' | 'dialog-self'

const PLACES: readonly CrashPlace[] = ['root', 'left', 'inspector', 'chart', 'playbar', 'dialog', 'dialog-self']

let armed: { where: CrashWhere; at: CrashPlace } | null = null
const listeners = new Set<() => void>()

export const crashProbe = {
  arm(where: CrashWhere, at: CrashPlace = 'root'): void {
    armed = { where, at }
    for (const l of listeners) l()
  },
  disarm(): void {
    armed = null
    startArm = null
  },
}

/** #898 step 3 — called in a dialog component's OWN render (not a child): throws there when the place is armed for a
 *  render. It does not redraw the dialog by itself; the dialog's next render throws. Called only when DEV */
export function crashInRender(at: CrashPlace): void {
  if (crashArmed(at) === 'render') throw new Error(`test-crash: a dialog's own render threw`)
}

/** where the probe at `at` throws: armed by a test, or asked for by the address at start */
export function crashArmed(at: CrashPlace): CrashWhere | null {
  if (startArm === undefined) startArm = atStart()
  const a = armed ?? startArm
  return a !== null && a.at === at ? a.where : null
}

/** the probe component's redraw, while it is drawn */
export function onArm(redraw: () => void): () => void {
  listeners.add(redraw)
  return () => {
    listeners.delete(redraw)
  }
}

// read on the probe's first draw, not when the module loads: a module with nothing run at load is left out of a
// build that never draws the probe
function atStart(): { where: CrashWhere; at: CrashPlace } | null {
  if (typeof location === 'undefined') return null
  const q = new URLSearchParams(location.search)
  const v = q.get('test-crash')
  const at = q.get('test-crash-at') ?? 'root'
  if (v !== 'render' && v !== 'effect') return null
  return PLACES.includes(at as CrashPlace) ? { where: v, at: at as CrashPlace } : null
}
let startArm: { where: CrashWhere; at: CrashPlace } | null | undefined
