// #898 — DEV ONLY: what the tests set to make `CrashProbe` (`./crashProbe.tsx`) throw. Its own module, apart from
// the component, so the component file exports a component only. `startApp` puts `crashProbe` on the dev store
// bridge only when `import.meta.env.DEV`, which is statically false in the production and portable builds.
//   __loop.crash.arm('render')  the next render throws
//   __loop.crash.arm('effect')  the next effect throws
//   /?test-crash=render         the first render throws: an error while the app is drawn for the first time
// The address is read, not storage: a test of what this page reads from storage sees nothing of this.

export type CrashWhere = 'render' | 'effect'

let armed: CrashWhere | null = null
const listeners = new Set<() => void>()

export const crashProbe = {
  arm(where: CrashWhere): void {
    armed = where
    for (const l of listeners) l()
  },
}

/** where the probe throws: armed by a test, or asked for by the address at start */
export function crashArmed(): CrashWhere | null {
  if (startArm === undefined) startArm = atStart()
  return armed ?? startArm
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
function atStart(): CrashWhere | null {
  if (typeof location === 'undefined') return null
  const v = new URLSearchParams(location.search).get('test-crash')
  return v === 'render' || v === 'effect' ? v : null
}
let startArm: CrashWhere | null | undefined
