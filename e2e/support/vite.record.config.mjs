// Issue #789 (diagnostic) — the e2e dev server with a record of its own state.
//
// The e2e dev server config (vite.e2e.config.mjs: the repo's vite.config.ts on both loopback addresses) unchanged,
// plus a plugin that only OBSERVES: it answers nothing, delays nothing and changes no response.
// playwright.config.ts starts the dev server with this file instead of `vite.e2e.config.mjs` only when
// E2E_DEV_SERVER_RECORD names a file (CI sets it); otherwise nothing here runs. Since #789's fix, `listening` is
// Vite's own `127.0.0.1`; a connection the browser made to `[::1]` arrives through the forwarder, so it shows here
// as an accepted connection from `127.0.0.1` like any other.
//
// Each line of that file is one JSON object with the wall-clock time `t` (epoch ms, the same clock as the JSON
// report's attempt start times):
//   process-start, configure-server (a server restart runs it again), listening (address, port), server-close,
//   server-error (code), conn / conn-close (an accepted TCP connection; remote port, open count),
//   upgrade (a WebSocket upgrade request: its target `root` or `other`, its protocol as `vite-hmr`, `vite-ping`,
//   `none` or `other`, and whether it carried a token — never the path, the header or the token),
//   ws-connection / ws-close (Vite's HMR socket), req (a page load: `page` is `vite-client` or `html`; no path),
//   watch (a watcher event; its path only when it is inside the repo), vite (one of Vite's log lines, classified:
//   `event` names a known kind, with no text of the line; a line of any other kind keeps its level only),
//   loop-stall (the event loop late by 100 ms or more).
// The fields are made in scripts/dev-server-record-fields.mjs, which has unit tests.
//
// What it cannot show: a connection the server never accepted. A refused connect does not reach the server, so it
// shows only as a page load (req vite-client) whose HMR upgrade comes late or not at all.
// No URL path, query string, header value, token, environment variable, request body, page text or log text is
// written; a file path only when it is a plain path inside the repo.
import { createWriteStream } from 'node:fs'
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.e2e.config.mjs'
import { hasToken, pageKind, protocolKind, upgradeTarget, viteEvent, watchPath } from '../../scripts/dev-server-record-fields.mjs'

const file = process.env.E2E_DEV_SERVER_RECORD
if (!file) throw new Error('vite.record.config.mjs: E2E_DEV_SERVER_RECORD is not set')
const out = createWriteStream(file, { flags: 'a' })
const rec = (kind, data = {}) => out.write(JSON.stringify({ t: Date.now(), kind, ...data }) + '\n')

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
          target: upgradeTarget(req.url),
          token: hasToken(req.url),
          protocol: protocolKind(req.headers['sec-websocket-protocol']),
          port: req.socket.remotePort,
        }),
      )
      server.ws.on('connection', (ws) => {
        rec('ws-connection', { n })
        ws.on('close', () => rec('ws-close', { n }))
      })
      server.watcher.on('all', (ev, p) => rec('watch', { n, ev, ...watchPath(process.cwd(), p) }))
      server.middlewares.use((req, _res, next) => {
        const page = pageKind(req.url, req.headers.accept)
        if (page) rec('req', { n, page, port: req.socket.remotePort })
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
