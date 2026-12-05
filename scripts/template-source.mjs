// #635 — readers of the canonical Template examples (`examples/<id>.json`),
// shared by check-template-labels and gen-known-labels. Each was copied into
// both scripts, where a fix could land in one copy only.
//
// #798 — the reader is FAIL-CLOSED. It used to return an empty Map for an
// example it could not read, and gen-known-labels then wrote a shorter
// known.generated.ts (62 lines for Desalination: its node labels, frame titles
// and table strings) with exit 0 and no word about the file, while
// check-template-labels crashed with a TypeError on five of the broken shapes.
// Now an example that does not read throws `TemplateExampleError`, naming the
// file and the reason, and each script stops on it in its own way.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** An example file that cannot be read; `shown` is the path as a message names it. */
export class TemplateExampleError extends Error {
  constructor(shown, reason) {
    super(`${shown} does not read (${reason})`)
    this.name = 'TemplateExampleError'
    this.shown = shown
    this.reason = reason
  }
}

/** Tests only: LOOP_TEMPLATE_EXAMPLES_DIR stands in for `<root>/examples`. */
function exampleFile(root, tplId) {
  const dir = process.env.LOOP_TEMPLATE_EXAMPLES_DIR
  return dir
    ? { file: resolve(dir, `${tplId}.json`), shown: resolve(dir, `${tplId}.json`) }
    : { file: resolve(root, `examples/${tplId}.json`), shown: `examples/${tplId}.json` }
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

/** the list at `doc[key]` — absent is an empty list (`required` makes it an error) */
function listAt(doc, key, required, fail) {
  if (!(key in doc)) {
    if (required) fail(`it has no \`${key}\` list`)
    return []
  }
  const list = doc[key]
  if (!Array.isArray(list)) fail(`\`${key}\` is not a list`)
  list.forEach((entry, i) => {
    if (!isObject(entry)) fail(`\`${key}[${i}]\` is not an object`)
  })
  return list
}

/**
 * Read the canonical example of a Template: `{ nodes, frames, timetables, phases }`,
 * each a list of objects. `nodes` must be there; `frames`, `timetables` and `phases`
 * may be absent (most Templates have none) and are then empty lists. A key that
 * is there must hold a list: `null` is not read as absent.
 *
 * Throws `TemplateExampleError` when the file is missing or unreadable, is not
 * JSON, is not a JSON object, has no `nodes` list, has a `frames`, `timetables`
 * or `phases` key that is not a list, has an entry in one of those four that is
 * not an object, or has a node without a non-empty string `id`. It does not
 * judge the other fields: that is the checks' work (check-template-labels
 * reports a frame without an id, for example).
 */
export function readTemplateExample(root, tplId) {
  const { file, shown } = exampleFile(root, tplId)
  const fail = (reason) => {
    throw new TemplateExampleError(shown, reason)
  }
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    fail(e && e.code === 'ENOENT' ? 'there is no such file' : `it cannot be read: ${e && e.message}`)
  }
  let doc
  try {
    doc = JSON.parse(text)
  } catch (e) {
    fail(`it is not valid JSON: ${e.message}`)
  }
  if (!isObject(doc)) fail('it is not a JSON object')
  const nodes = listAt(doc, 'nodes', true, fail)
  // a node is keyed by its id everywhere these scripts go (the dictionaries, the
  // known index): one without a non-empty string id was written under `7`, `""`
  // or `undefined` (Lumi's review of #811). The app's own reader (`deserialize`)
  // refuses such a node too.
  nodes.forEach((node, i) => {
    if (typeof node.id !== 'string' || node.id === '') fail(`\`nodes[${i}]\` has no non-empty string \`id\``)
  })
  return {
    nodes,
    frames: listAt(doc, 'frames', false, fail),
    timetables: listAt(doc, 'timetables', false, fail),
    phases: listAt(doc, 'phases', false, fail),
  }
}

/** The canonical `node id -> English label` map of a read example (a node without a label maps to undefined). */
export function canonicalLabels(example) {
  return new Map(example.nodes.map((n) => [n.id, n.data?.label]))
}
