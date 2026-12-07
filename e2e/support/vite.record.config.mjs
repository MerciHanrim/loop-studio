// Issue #789 (diagnostic) — the e2e dev server with a record of its own state.
//
// The repo's vite.config.ts unchanged, plus a plugin that only OBSERVES: it answers nothing, delays nothing and
// changes no response. playwright.config.ts starts the dev server with this file instead of `vite.config.ts` only
// when E2E_DEV_SERVER_RECORD names a file (CI sets it); otherwise nothing here runs.
//
// Each line of that file is one JSON object with the wall-clock time `t` (epoch ms, the same clock as the JSON
// report's attempt start times):
//   process-start, configure-server (a server restart runs it again), listening (address, port), server-close,
//   server-error (code), conn / conn-close (an accepted TCP connection; remote port, open count),
//   upgrade (a WebSocket upgrade request: path, protocol, whether it carried a token — never the token),
//   ws-connection / ws-close (Vite's HMR socket), req (a page load: an HTML document or /@vite/client; path only),
//   watch (a watcher event; its path only when it is inside the repo), vite (one of Vite's log lines, classified:
//   `event` names a known kind, with no text of the line; a line of any other kind keeps its level only),
//   loop-stall (the event loop late by 100 ms or more).
//
// What it cannot show: a connection the server never accepted. A refused connect does not reach the server, so it
// shows only as a page load (req /@vite/client) whose HMR upgrade comes late or not at all.
// No query string, token, environment variable, request body, page text or log text is written; a file path only
// when it is a plain path inside the repo.
import { createWriteStream } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { defineConfig, mergeConfig } from 'vite'
import base from '../../vite.config.ts'

const file = process.env.E2E_DEV_SERVER_RECORD
if (!file) throw new Error('vite.record.config.mjs: E2E_DEV_SERVER_RECORD is not set')
const out = createWriteStream(file, { flags: 'a' })
const rec = (kind, data = {}) => out.write(JSON.stringify({ t: Date.now(), kind, ...data }) + '\n')
const pathOf = (url) => String(url ?? '').split(/[?#]/)[0]
// a path inside the repo, relative and plain (letters, digits, `._@-/`, no `..`), else undefined
const repoPath = (p) => {
  const s = String(p ?? '').replace(/\\/g, '/').trim()
  return /^[\w.@-]+(\/[\w.@-]+)*$/.test(s) && !s.split('/').includes('..') ? s : undefined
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
  [/^\[(console\.\w+|Unhandled error)\]/, (m) => ({ event: 'browser-forwarded', type: m[1] })],
  [/^Pre-transform error/, () => ({ event: 'pre-transform-error' })],
  [/^Internal Server Error/, () => ({ event: 'internal-server-error' })],
  [/^error when starting dev server/, () => ({ event: 'start-error' })],
  [/^(ws error|WebSocket server error)/, () => ({ event: 'ws-error' })],
]
const viteEvent = (msg) => {
  const text = stripVTControlCharacters(String(msg)).trim().replace(/^\(\w+\)\s*/, '')
  for (const [re, make] of VITE_EVENTS) {
    const m = re.exec(text)
    if (m) return make(m)
  }
  return { event: 'unknown' }
}

rec('process-start', { pid: process.pid, node: process.version })
process.on('exit', (code) => out.write(JSON.stringify({ t: Date.now(), kind: 'process-exit', code }) + '\n'))

let lastTick = Date.now()
setInterval(() => {
  const now = Date.now()
  const late = now - lastTick - 20
  if (late >= 100) rec('loop-stall', { ms: late })
  lastTick = now
}, 20).unref()

let serverCount = 0
function recorder() {
  return {
    name: 'e2e-dev-server-record',
    configureServer(server) {
      const n = ++serverCount
      rec('configure-server', { n })
      const http = server.httpServer
      if (!http) return
      http.on('listening', () => {
        const a = http.address()
        rec('listening', { n, address: a?.address, port: a?.port })
      })
      http.on('close', () => rec('server-close', { n }))
      http.on('error', (e) => rec('server-error', { n, code: e.code }))
      let open = 0
      http.on('connection', (socket) => {
        open++
        const port = socket.remotePort
        rec('conn', { n, port, open })
        socket.on('close', () => {
          open--
          rec('conn-close', { n, port, open })
        })
      })
      http.on('upgrade', (req) =>
        rec('upgrade', {
          n,
          path: pathOf(req.url),
          token: /[?&]token=/.test(String(req.url ?? '')),
          protocol: req.headers['sec-websocket-protocol'] ?? null,
          port: req.socket.remotePort,
        }),
      )
      server.ws.on('connection', (ws) => {
        rec('ws-connection', { n })
        ws.on('close', () => rec('ws-close', { n }))
      })
      server.watcher.on('all', (ev, p) => {
        const rel = relative(process.cwd(), String(p))
        const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
        rec('watch', { n, ev, inside, path: inside ? repoPath(rel) : undefined })
      })
      server.middlewares.use((req, _res, next) => {
        const path = pathOf(req.url)
        if (path === '/@vite/client' || /text\/html/.test(String(req.headers.accept ?? ''))) rec('req', { n, path, port: req.socket.remotePort })
        next()
      })
      const logger = server.config.logger
      for (const level of ['info', 'warn', 'warnOnce', 'error']) {
        const original = logger[level].bind(logger)
        logger[level] = (msg, options) => {
          rec('vite', { n, level, ...viteEvent(msg) })
          return original(msg, options)
        }
      }
    },
  }
}

export default defineConfig(async (env) => {
  const resolved = typeof base === 'function' ? await base(env) : base
  return mergeConfig(resolved, { plugins: [recorder()] })
})
