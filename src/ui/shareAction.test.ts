import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeShareText } from '../model/share'
import { plainShareRefusal, prepareProtectedShareLink, prepareShareLink, runPlainShareLink, runProtectedShareLink } from './shareAction'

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

// #627 — the share flow the desktop and the phone both run: its three refusals and its one link at a time
const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? ` ${JSON.stringify(params)}` : ''}`

describe('plainShareRefusal (#627)', () => {
  it('says each refusal of a plain link, and nothing for a link', () => {
    expect(plainShareRefusal({ status: 'too-large', bytes: 2048, cap: 1024 }, t)).toBe('share.tooLarge {"size":"2.0 KB","cap":"1.0 KB"}')
    expect(plainShareRefusal({ status: 'no-base' }, t)).toBe('share.noBase') // a build constant: no browser test can make it
    expect(plainShareRefusal({ status: 'no-compression' }, t)).toBe('share.unavailable')
    expect(plainShareRefusal({ status: 'ok', url: 'https://x/#g1=y' }, t)).toBeNull()
  })
})

describe('the share flow: one link at a time (#627)', () => {
  it('a plain link: a second call while one runs makes nothing and alerts nothing; the guard is free after', async () => {
    const alert = vi.fn()
    w.window = { __shareMaxBytes: 1, alert } as never // every link is over the cap, so each run alerts once
    const busy: boolean[] = []
    const guard = { ref: { current: false }, setBusy: (b: boolean) => busy.push(b) }
    const [first, second] = await Promise.all([runPlainShareLink(() => DOC, guard, t), runPlainShareLink(() => DOC, guard, t)])
    expect([first, second]).toEqual([null, null])
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert.mock.calls[0][0]).toMatch(/^share\.tooLarge /)
    expect(busy).toEqual([true, false]) // the second call did not touch the first one's busy flag
    expect(guard.ref.current).toBe(false)
    await runPlainShareLink(() => DOC, guard, t)
    expect(alert).toHaveBeenCalledTimes(2) // free again: the next call runs
  })

  it('a protected link: a second call while one runs gives unavailable; the first gives its own result', async () => {
    w.window = { __shareMaxBytes: 10 } as never
    const guard = { ref: { current: false } }
    const [first, second] = await Promise.all([
      runProtectedShareLink(() => DOC, 'a-long-enough-password', guard),
      runProtectedShareLink(() => DOC, 'a-long-enough-password', guard),
    ])
    expect(first.result).toMatchObject({ status: 'too-large', cap: 10 })
    expect(second).toEqual({ result: { status: 'unavailable' }, copied: false })
    expect(guard.ref.current).toBe(false)
  })
})
