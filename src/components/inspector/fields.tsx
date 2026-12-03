// The Inspector's field frames: a label above its control (`Field`), or the same frame as a `<div>`
// for a control that holds its own labels (`FieldDiv`); and `Patch`, how a node's fields write their
// changes. Shared by every Inspector field file (#632).
import type { ReactNode } from 'react'

export type Patch = (patch: Record<string, unknown>) => void

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
    </label>
  )
}

/** Same shape/classes as `Field`, but a `<div>` — for a field whose content
 *  already contains its own `<label>` elements (e.g. a radiogroup): a
 *  `<label>` cannot validly contain another `<label>`. */
export function FieldDiv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      {children}
    </div>
  )
}
