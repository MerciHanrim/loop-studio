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
//   watch (a watcher event; path relative to the repo), vite-log (Vite's own log lines; a browser message Vite
//   forwards is recorded as its prefix only), loop-stall (the event loop late by 100 ms or more).
//
// What it cannot show: a connection the server never accepted. A refused connect does not reach the server, so it
// shows only as a page load (req /@vite/client) whose HMR upgrade comes late or not at all.
// No query string, token, environment variable, request body or page text is written.
import { createWriteStream } from 'node:fs'
import { relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { defineConfig, mergeConfig } from 'vite'
import base from '../../vite.config.ts'

const file = process.env.E2E_DEV_SERVER_RECORD
if (!file) throw new Error('vite.record.config.mjs: E2E_DEV_SERVER_RECORD is not set')
const out = createWriteStream(file, { flags: 'a' })
const rec = (kind, data = {}) => out.write(JSON.stringify({ t: Date.now(), kind, ...data }) + '\n')
const pathOf = (url) => String(url ?? '').split(/[?#]/)[0]
// a browser message Vite forwards ("[console.warn] …", "[Unhandled error] …") keeps only its bracketed prefix
const viteLine = (msg) => {
  const text = stripVTControlCharacters(String(msg)).trim()
  const forwarded = /^\[(console\.\w+|Unhandled error)\]/.exec(text)
  return forwarded ? `${forwarded[0]} (text not recorded)` : text.slice(0, 300)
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
      server.watcher.on('all', (ev, p) => rec('watch', { n, ev, path: relative(process.cwd(), p).replace(/\\/g, '/') }))
      server.middlewares.use((req, _res, next) => {
        const path = pathOf(req.url)
        if (path === '/@vite/client' || /text\/html/.test(String(req.headers.accept ?? ''))) rec('req', { n, path, port: req.socket.remotePort })
        next()
      })
      const logger = server.config.logger
      for (const level of ['info', 'warn', 'warnOnce', 'error']) {
        const original = logger[level].bind(logger)
        logger[level] = (msg, options) => {
          rec('vite-log', { n, level, msg: viteLine(msg) })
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
