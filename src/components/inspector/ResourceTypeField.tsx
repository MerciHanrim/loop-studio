// The Inspector's resource-type field, on a Pool and on a resource connection, and the id of its input,
// which the mismatch note focuses (#632: moved from Inspector.tsx unchanged).
import { BUILTIN_RESOURCE_TYPES, isBuiltinResourceType, normalizeResourceType, RESOURCE_TYPE_MAX_BYTES } from '../../model/model'
import { hasKindsTable } from '../../model/modelVersion'
import { useGraphStore } from '../../store/graphStore'
import { useT } from '../../i18n'
import { isolateAuto } from '../../i18n/bidiIsolate'
import { Field } from './fields'

// ── loop-model/1 §M4 — advisory resource-type tag ────────────────────────

/** the one resource-type input on the panel at a time — the mismatch note's
 *  way to it (ResourceMismatchNote) */
export const RESOURCE_TYPE_INPUT_ID = 'inspector-resource-type'

export function ResourceTypeField({ value, onChange }: { value: string | undefined; onChange: (v: string | undefined) => void }) {
  const t = useT()
  const norm = normalizeResourceType(value)
  const raw = value ?? ''
  // review M2 — from loop-model/3 the engine reads a Pool's and a resource
  // connection's kind (SEMANTICS-M3.md §M3-2): the label stops calling it advisory
  const read = hasKindsTable(useGraphStore((s) => s.modelVersion))
  return (
    <>
      <Field label={read ? t('inspector.field.resourceTypeRead') : t('inspector.field.resourceType')}>
        <input
          id={RESOURCE_TYPE_INPUT_ID}
          value={raw}
          list="resource-type-builtins"
          placeholder={t('inspector.resourceType.placeholder')}
          // §L9.3 — a resource NAME the user writes, so it follows the text
          // they type. It renders fine untouched today only because the
          // placeholder starts with `Gold`; an Arabic resource name would not.
          dir="auto"
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      </Field>
      <datalist id="resource-type-builtins">
        {BUILTIN_RESOURCE_TYPES.map((rt) => (
          <option key={rt} value={rt} />
        ))}
      </datalist>
      {norm.value === null && raw.trim() !== '' && (
        <p className="inspector__note inspector__note--warn">
          {t('inspector.resourceType.tooLong', { max: RESOURCE_TYPE_MAX_BYTES })}
        </p>
      )}
      {norm.value !== null && norm.value !== raw && (
        <p className="inspector__note">
          {t('inspector.resourceType.normalised', { value: isolateAuto(norm.value) })}
        </p>
      )}
      {norm.value !== null && !isBuiltinResourceType(norm.value) && (
        <p className="inspector__note">{t('inspector.resourceType.custom')}</p>
      )}
    </>
  )
}
