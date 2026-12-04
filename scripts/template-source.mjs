// #635 — readers of the canonical Template examples (`examples/<id>.json`),
// shared by check-template-labels and gen-known-labels. Each was copied into
// both scripts, where a fix could land in one copy only.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The canonical `node id -> English label` map of a Template, read from
 * `<root>/examples/<tplId>.json`.
 *
 * It returns an EMPTY Map when the file is missing or is not JSON, and when it
 * has no `nodes`; both callers then skip the Template. That is today's
 * behaviour, moved here unchanged. It does not report the broken file itself:
 * in check-template-labels, `canonicalIds` reports an example it cannot read
 * for every Template that has a dictionary. gen-known-labels, in write mode,
 * then writes a shorter file without a warning; whether these readers should
 * fail closed is issue #798.
 */
export function canonicalLabels(root, tplId) {
  try {
    const doc = JSON.parse(readFileSync(resolve(root, `examples/${tplId}.json`), 'utf8'))
    return new Map((doc.nodes ?? []).map((n) => [n.id, n?.data?.label]))
  } catch {
    return new Map()
  }
}
