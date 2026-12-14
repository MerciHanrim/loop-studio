import { useEffect, useReducer } from 'react'
import { crashArmed, onArm } from './crashProbeArm'

// #898 — DEV ONLY: a component under the root error boundary that throws when a test asks it to
// (`./crashProbeArm.ts` says how). `startApp` draws it only when `import.meta.env.DEV`, which is statically false
// in the production and portable builds, so neither this component nor its message is in them.

export function CrashProbe() {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onArm(redraw), [])
  useEffect(() => {
    if (crashArmed() === 'effect') throw new Error('test-crash: an effect threw')
  })
  if (crashArmed() === 'render') throw new Error('test-crash: a render threw')
  return null
}
