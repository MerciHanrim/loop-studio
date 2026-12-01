import { afterEach, describe, expect, it } from 'vitest'
import { encodeShareText } from '../model/share'
import { prepareProtectedShareLink, prepareShareLink } from './shareAction'

// SEMANTICS-U.md §U3.1 — the link the app builds (#643): the cap is inclusive, on the
// function the Share button and the mobile More menu call. A dev / test build may lower
// the cap with `window.__shareMaxBytes` (`shareCap()`); the vitest env has no `window`,
// so each test gives it one.

const w = globalThis as unknown as { window?: { __shareMaxBytes?: number } }
const withCap = (cap: number) => {
  w.window = { __shareMaxBytes: cap }
}
afterEach(() => {
  delete w.window
})

const DOC = JSON.stringify({ schema: 'loop-studio/graph', version: 1, nodes: [], edges: [] })

describe('prepareShareLink — the size cap', () => {
  it('a payload exactly at the cap is a link; one byte over is the hard reject', async () => {
    const { bytes } = await encodeShareText(DOC)
    withCap(bytes)
    const at = await prepareShareLink(DOC)
    expect(at.status).toBe('ok')
    withCap(bytes - 1)
    expect(await prepareShareLink(DOC)).toEqual({ status: 'too-large', bytes, cap: bytes - 1 })
  })
})

describe('prepareProtectedShareLink — the same cap', () => {
  it('a sealed payload exactly at the cap is a link; one byte over is the hard reject', async () => {
    // the salt and nonce are random but fixed in size, so the sealed length is the same each time
    withCap(10)
    const first = await prepareProtectedShareLink(DOC, 'a-long-enough-password')
    expect(first).toMatchObject({ status: 'too-large', cap: 10 })
    const bytes = (first as { bytes: number }).bytes
    withCap(bytes)
    expect((await prepareProtectedShareLink(DOC, 'a-long-enough-password')).status).toBe('ok')
    withCap(bytes - 1)
    expect(await prepareProtectedShareLink(DOC, 'a-long-enough-password')).toEqual({ status: 'too-large', bytes, cap: bytes - 1 })
  })
})
