// Issue #789 — the e2e dev server: the repo's vite.config.ts unchanged, listening on
// both loopback addresses (scripts/e2e-loopback-forwarder.mjs says why).
//
// Vite listens on `127.0.0.1:5173`. Before it binds, the forwarder starts on `[::1]:5173`
// and passes each connection to it, so the server is reachable on either address by the
// time it reports itself listening (playwright.config.ts waits for that).
// - If the forwarder cannot listen, the start fails with an error that names `[::1]`.
// - If Vite then cannot bind, the forwarder is closed again and the start fails.
// - When the server closes, the forwarder and every connection through it close too.
// Nothing listens beyond the two loopback addresses. playwright.config.ts uses this
// file (vite.record.config.mjs builds on it in CI); the app and its deploys do not.
import { defineConfig, mergeConfig } from 'vite'
import base from '../../vite.config.ts'
import { startLoopbackForwarder } from '../../scripts/e2e-loopback-forwarder.mjs'

// the e2e dev server's port: PORT in playwright.config.ts
const E2E_PORT = 5173

function bothLoopbacks() {
  return {
    name: 'e2e-both-loopbacks',
    configureServer(server) {
      const http = server.httpServer
      if (!http) return
      let forwarder = null
      const listen = http.listen.bind(http)
      // Vite binds through `httpServer.listen(port, host)` and waits for `listening` or
      // `error`; the forwarder goes first, and its failure is reported as that error
      http.listen = (port, ...rest) => {
        startLoopbackForwarder({ port, listenHost: '::1', targetHost: '127.0.0.1' }).then(
          (f) => {
            forwarder = f
            const onBindError = () => {
              forwarder?.close()
              forwarder = null
            }
            http.once('error', onBindError)
            http.once('listening', () => http.off('error', onBindError))
            listen(port, ...rest)
          },
          (e) => {
            const err = new Error(`e2e dev server: the loopback forwarder could not listen on [::1]:${port} (${e.code ?? e.message})`)
            err.code = 'E2E_LOOPBACK_FORWARDER'
            http.emit('error', err)
          },
        )
        return http
      }
      const close = http.close.bind(http)
      http.close = (...args) => {
        forwarder?.close()
        forwarder = null
        return close(...args)
      }
    },
  }
}

export default defineConfig(async (env) => {
  const resolved = typeof base === 'function' ? await base(env) : base
  return mergeConfig(resolved, {
    server: { host: '127.0.0.1', port: E2E_PORT, strictPort: true },
    plugins: [bothLoopbacks()],
  })
})
