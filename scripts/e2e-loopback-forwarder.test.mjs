// Issue #789 — the e2e loopback forwarder: it passes bytes both ways, binds only the
// address it is given, fails its start on a listen error, and closes every open
// connection when it closes.
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { startLoopbackForwarder } from './e2e-loopback-forwarder.mjs'

const cleanups = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()()
})

/** a free port on both loopback addresses at the time of the call */
async function freePort() {
  const probe = net.createServer()
  await new Promise((r) => probe.listen({ host: '127.0.0.1', port: 0 }, r))
  const { port } = probe.address()
  await new Promise((r) => probe.close(r))
  return port
}

/** an echo server on 127.0.0.1:port */
async function echoServer(port) {
  const sockets = new Set()
  const server = net.createServer((s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
    s.pipe(s)
  })
  await new Promise((r) => server.listen({ host: '127.0.0.1', port }, r))
  cleanups.push(() => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()) }))
  return server
}

const connect = (host, port) =>
  new Promise((resolve, reject) => {
    const s = net.connect({ host, port })
    s.once('connect', () => resolve(s))
    s.once('error', reject)
  })

const roundTrip = (socket, text) =>
  new Promise((resolve) => {
    let got = ''
    socket.on('data', (d) => {
      got += d.toString('utf8')
      if (got.length >= text.length) resolve(got)
    })
    socket.write(text)
  })

describe('startLoopbackForwarder (#789)', () => {
  it('passes bytes both ways between [::1] and 127.0.0.1 on the same port', async () => {
    const port = await freePort()
    await echoServer(port)
    const f = await startLoopbackForwarder({ port })
    cleanups.push(() => f.close())
    expect(f.address).toMatchObject({ address: '::1', family: 'IPv6', port })
    const client = await connect('::1', port)
    cleanups.push(async () => client.destroy())
    expect(await roundTrip(client, 'hello across the loopbacks')).toBe('hello across the loopbacks')
    expect(f.openCount()).toBe(2)
  })

  it('listens on [::1] only: 127.0.0.1 on the same port stays free for the dev server', async () => {
    const port = await freePort()
    const f = await startLoopbackForwarder({ port })
    cleanups.push(() => f.close())
    const other = net.createServer()
    await new Promise((resolve, reject) => {
      other.once('error', reject)
      other.listen({ host: '127.0.0.1', port }, resolve)
    })
    await new Promise((r) => other.close(r))
  })

  it('rejects when [::1]:port is taken, so the caller can fail the start', async () => {
    const port = await freePort()
    const holder = net.createServer()
    await new Promise((r) => holder.listen({ host: '::1', port, ipv6Only: true }, r))
    cleanups.push(() => new Promise((r) => holder.close(r)))
    await expect(startLoopbackForwarder({ port })).rejects.toMatchObject({ code: 'EADDRINUSE' })
  })

  it('close() ends the connections still open and frees the port', async () => {
    const port = await freePort()
    await echoServer(port)
    const f = await startLoopbackForwarder({ port })
    const client = await connect('::1', port)
    await roundTrip(client, 'x')
    const closed = new Promise((r) => client.once('close', r))
    await f.close()
    await closed
    expect(f.openCount()).toBe(0)
    // the port is free again on [::1]
    const again = await startLoopbackForwarder({ port })
    await again.close()
  })

  it('closes the client side when nothing listens behind it, and keeps serving', async () => {
    const port = await freePort()
    const f = await startLoopbackForwarder({ port })
    cleanups.push(() => f.close())
    const client = await connect('::1', port)
    await new Promise((r) => client.once('close', r))
    await expect.poll(() => f.openCount()).toBe(0)
    await echoServer(port)
    const second = await connect('::1', port)
    cleanups.push(async () => second.destroy())
    expect(await roundTrip(second, 'still here')).toBe('still here')
  })
})
