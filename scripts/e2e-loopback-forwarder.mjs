// Issue #789 — the e2e dev server answers on both loopback addresses.
//
// The browser opens `localhost:5173` and tries `[::1]` first, then `127.0.0.1`. The dev
// server used to listen on `[::1]` only, so when the `[::1]` connect failed (CI saw OS
// error 10055 there), the second try had nothing to reach, and a refused HMR socket
// became a console error that failed the test. The e2e dev server now listens on
// `127.0.0.1`, and this forwarder listens on `[::1]` at the same port and passes each
// connection through to it, so either address reaches the same server.
//
// Only the two loopback addresses are used: the forwarder binds `::1` (IPv6 only) and
// connects to `127.0.0.1`. It reads nothing and changes nothing in the bytes it passes.
// e2e only: e2e/support/vite.e2e.config.mjs starts it; the app's own config does not.
import net from 'node:net'

/**
 * Listen on `listenHost:port` and pass every connection to `targetHost:port`.
 * Resolves once listening; rejects with the listen error (the caller fails the start).
 * `close()` stops listening and destroys every connection still open.
 * @param {{ port: number, listenHost?: string, targetHost?: string }} opts
 * @returns {Promise<{ address: net.AddressInfo, openCount: () => number, close: () => Promise<void> }>}
 */
export function startLoopbackForwarder({ port, listenHost = '::1', targetHost = '127.0.0.1' }) {
  const open = new Set()
  const server = net.createServer((client) => {
    const upstream = net.connect({ host: targetHost, port })
    open.add(client)
    open.add(upstream)
    const end = () => {
      client.destroy()
      upstream.destroy()
    }
    client.on('error', end)
    upstream.on('error', end)
    client.on('close', () => {
      open.delete(client)
      upstream.destroy()
    })
    upstream.on('close', () => {
      open.delete(upstream)
      client.destroy()
    })
    client.pipe(upstream)
    upstream.pipe(client)
  })
  return new Promise((resolve, reject) => {
    const onError = (e) => {
      server.off('listening', onListening)
      reject(e)
    }
    const onListening = () => {
      server.off('error', onError)
      resolve({
        address: /** @type {net.AddressInfo} */ (server.address()),
        openCount: () => open.size,
        close: () =>
          new Promise((done) => {
            for (const s of open) s.destroy()
            open.clear()
            if (!server.listening) return done()
            server.close(() => done())
          }),
      })
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen({ host: listenHost, port, ipv6Only: listenHost.includes(':') })
  })
}
