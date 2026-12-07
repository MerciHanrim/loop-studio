// Issue #789 (diagnostic) - what the e2e dev server record (e2e/support/vite.record.config.mjs) keeps of a request,
// a WebSocket upgrade, a watcher event and a Vite log line. Each function returns a fixed kind, a count, a boolean or
// a plain path inside the repo; no text it was given is passed on otherwise. Unit tests:
// dev-server-record-fields.test.mjs.
import { isAbsolute, relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const pathOf = (url) => String(url ?? '').split(/[?#]/)[0]

/** a path inside the repo, relative and plain (letters, digits, `._@-/`, no `..`), else undefined */
export const repoPath = (p) => {
  const s = String(p ?? '').replace(/\\/g, '/').trim()
  return /^[\w.@-]+(\/[\w.@-]+)*$/.test(s) && !s.split('/').includes('..') ? s : undefined
}

/** a page load's kind: Vite's client module or an HTML document; undefined for any other request (not recorded) */
export const pageKind = (url, accept) => {
  if (pathOf(url) === '/@vite/client') return 'vite-client'
  if (/text\/html/.test(String(accept ?? ''))) return 'html'
  return undefined
}

/** a WebSocket upgrade's target: `root` for the path `/` (Vite's HMR socket), `other` for any other path */
export const upgradeTarget = (url) => (pathOf(url) === '/' ? 'root' : 'other')

/** whether an upgrade's query carried a token; never the token */
export const hasToken = (url) => /[?&]token=/.test(String(url ?? ''))

const PROTOCOLS = ['vite-hmr', 'vite-ping']
/** the Sec-WebSocket-Protocol header, classified: one of Vite's own values, `none`, or `other` */
export const protocolKind = (header) => {
  if (header == null || header === '') return 'none'
  const s = String(header).trim()
  return PROTOCOLS.includes(s) ? s : 'other'
}

/** a watcher event's path: `inside` the repo or not, and the path only when it is inside and plain */
export const watchPath = (root, p) => {
  const rel = relative(root, String(p ?? ''))
  const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  return { inside, path: inside ? repoPath(rel) : undefined }
}

// Vite's log lines (vite 8.2), classified; the text itself is never kept
const VITE_EVENTS = [
  [/^VITE v[\d.]+\s+ready in (\d+) ms/, (m) => ({ event: 'ready', ms: Number(m[1]) })],
  [/^➜\s+(Local|Network):/, (m) => ({ event: 'url-line', which: m[1] })],
  [/^Re-optimizing dependencies because (lockfile|vite config) has changed/, (m) => ({ event: 'reoptimize', reason: m[1] })],
  [/^Forced re-optimization of dependencies/, () => ({ event: 'reoptimize', reason: 'forced' })],
  [/^\[optimizer\] scanning dependencies/, () => ({ event: 'optimizer-scan' })],
  [/^\[optimizer\] bundling dependencies/, () => ({ event: 'optimizer-bundle' })],
  [/^\S*\s*(new )?dependenc(y|ies) optimized:(.*)/, (m) => ({ event: 'deps-optimized', count: m[3].split(',').filter((s) => s.trim()).length })],
  [/^\S*\s*optimized dependencies changed\. reloading/, () => ({ event: 'optimizer-reload' })],
  [/^bundling for page reload/, () => ({ event: 'bundling-for-reload' })],
  [/^page reload\s*(\S*)/, (m) => ({ event: 'page-reload', path: repoPath(m[1]) })],
  [/^hmr update\s*(.*)/, (m) => ({ event: 'hmr-update', count: m[1].split(',').filter((s) => s.trim()).length })],
  [/^(\S+) changed, restarting server/, (m) => ({ event: 'restarting', path: repoPath(m[1]) })],
  [/^server restarted\./, () => ({ event: 'restarted' })],
  [/^\[(console\.(?:log|info|warn|error|debug)|Unhandled error)\]/, (m) => ({ event: 'browser-forwarded', type: m[1] })],
  [/^Pre-transform error/, () => ({ event: 'pre-transform-error' })],
  [/^Internal Server Error/, () => ({ event: 'internal-server-error' })],
  [/^error when starting dev server/, () => ({ event: 'start-error' })],
  [/^(ws error|WebSocket server error)/, () => ({ event: 'ws-error' })],
]
/** one Vite log line as a classified event; `{ event: 'unknown' }` for a line of any other kind */
export const viteEvent = (msg) => {
  const text = stripVTControlCharacters(String(msg)).trim().replace(/^\(\w+\)\s*/, '')
  for (const [re, make] of VITE_EVENTS) {
    const m = re.exec(text)
    if (m) return make(m)
  }
  return { event: 'unknown' }
}
