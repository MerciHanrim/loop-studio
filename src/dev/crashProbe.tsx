import { useEffect, useReducer } from 'react'
import { crashArmed, onArm, type CrashPlace } from './crashProbeArm'

// #898 — DEV ONLY: a component that throws when a test asks it to (`./crashProbeArm.ts` says how). One is drawn
// under the root error boundary (`startApp`), and one inside each panel's boundary (#898 step 2, `at`), each only
// when `import.meta.env.DEV`, which is statically false in the production and portable builds, so neither this
// component nor its message is in them.

export function CrashProbe({ at = 'root' }: { at?: CrashPlace }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onArm(redraw), [])
  useEffect(() => {
    if (crashArmed(at) === 'effect') throw new Error(`test-crash: an effect threw${at === 'root' ? '' : ` in ${at}`}`)
  })
  if (crashArmed(at) === 'render') throw new Error(`test-crash: a render threw${at === 'root' ? '' : ` in ${at}`}`)
  return null
}
