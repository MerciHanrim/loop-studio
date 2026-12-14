// Issue #789 — the e2e dev server: the repo's vite.config.ts unchanged, listening on
// both loopback addresses (scripts/e2e-loopback-forwarder.mjs says why).
//
// Vite listens on `127.0.0.1:5173`. Before it binds, the forwarder starts on `[::1]:5173`
// and passes each connection to it, so the server is reachable on either address by the
// time it reports itself listening (playwright.config.ts waits for that).
// - If the forwarder cannot listen, the start fails with an error that names `[::1]`.
// - If Vite then cannot bind, the forwarder is closed again and the start fails.
// - `server.close()` resolves only once the forwarder has stopped listening and every
//   connection through it is closed, as well as Vite's own server and connections.
// - A close requested while the server is still starting waits for that start: a
//   forwarder that comes up afterwards is closed again and the start fails, and a bind
//   still in progress is let finish so that Vite closes it.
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
      // settles once a start has finished: the forwarder kept and Vite's bind done or
      // failed, or the forwarder failed or was closed again
      let starting = Promise.resolve()
      let closing = false
      const closes = []
      const stopForwarder = () => {
        if (forwarder) closes.push(forwarder.close())
        forwarder = null
        return Promise.all(closes)
      }
      const startError = (code, message) => Object.assign(new Error(`e2e dev server: ${message}`), { code })
      const listen = http.listen.bind(http)
      // Vite binds through `httpServer.listen(port, host)` and waits for `listening` or
      // `error`; the forwarder goes first, and its failure is reported as that error
      http.listen = (port, ...rest) => {
        starting = startLoopbackForwarder({ port, listenHost: '::1', targetHost: '127.0.0.1' }).then(
          (f) => {
            if (closing) {
              closes.push(f.close())
              http.emit('error', startError('E2E_CLOSED_DURING_START', `closed while starting; the loopback forwarder on [::1]:${port} was closed again`))
              return
            }
            forwarder = f
            return new Promise((settled) => {
              const onError = () => {
                http.off('listening', onListening)
                stopForwarder()
                settled()
              }
              const onListening = () => {
                http.off('error', onError)
                settled()
              }
              http.once('error', onError)
              http.once('listening', onListening)
              listen(port, ...rest)
            })
          },
          (e) => {
            http.emit('error', startError('E2E_LOOPBACK_FORWARDER', `the loopback forwarder could not listen on [::1]:${port} (${e.code ?? e.message})`))
          },
        )
        return http
      }
      // every close of the dev server (close, the exit on SIGTERM, a restart) is
      // `server.close()`; Vite closes its HTTP server only if it has listened, so a start
      // in progress is waited for first
      const close = server.close.bind(server)
      server.close = async () => {
        closing = true
        await starting
        await Promise.all([stopForwarder(), close()])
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
