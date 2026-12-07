import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasToken, pageKind, protocolKind, repoPath, upgradeTarget, viteEvent, watchPath } from './dev-server-record-fields.mjs'

// Issue #789 (diagnostic) - the dev server record keeps kinds, counts, booleans and plain in-repo paths only. Each
// input below carries text that must never reach the record: a user folder, a token, a key, a query string.

const SECRETS = ['someone', 'SECRET', 'abc123', 'eyJhbGci', 'hunter2', 'TOKEN', 'token=', '?', 'C:', 'Users', '..']
const leaks = (value) => SECRETS.filter((s) => JSON.stringify(value ?? null).includes(s))

describe('pageKind', () => {
  it('keeps the kind of a page load, not its path', () => {
    expect(pageKind('/@vite/client', '*/*')).toBe('vite-client')
    expect(pageKind('/@vite/client?t=abc123', '*/*')).toBe('vite-client')
    expect(pageKind('/', 'text/html,application/xhtml+xml')).toBe('html')
    const secretPage = pageKind('/Users/someone/SECRET/abc123.html?key=hunter2', 'text/html')
    expect(secretPage).toBe('html')
    expect(leaks(secretPage)).toEqual([])
  })
  it('gives no kind to any other request', () => {
    expect(pageKind('/src/main.tsx', '*/*')).toBeUndefined()
    expect(pageKind('/api/SECRET?token=abc123', 'application/json')).toBeUndefined()
    expect(pageKind(undefined, undefined)).toBeUndefined()
  })
})

describe('upgradeTarget and hasToken', () => {
  it('keeps `root` or `other`, and whether a token was sent', () => {
    expect(upgradeTarget('/?token=abc123SECRET')).toBe('root')
    expect(hasToken('/?token=abc123SECRET')).toBe(true)
    expect(upgradeTarget('/C:/Users/someone/SECRET?token=hunter2')).toBe('other')
    expect(upgradeTarget('/a/b?x=1')).toBe('other')
    expect(hasToken('/a/b?x=1')).toBe(false)
    expect(upgradeTarget(undefined)).toBe('other')
    expect(hasToken(undefined)).toBe(false)
    for (const url of ['/?token=abc123SECRET', '/C:/Users/someone/SECRET?token=hunter2']) {
      expect(leaks({ target: upgradeTarget(url), token: hasToken(url) })).toEqual([])
    }
  })
})

describe('protocolKind', () => {
  it("keeps Vite's own values", () => {
    expect(protocolKind('vite-hmr')).toBe('vite-hmr')
    expect(protocolKind('vite-ping')).toBe('vite-ping')
    expect(protocolKind(' vite-hmr ')).toBe('vite-hmr')
  })
  it('keeps no other value', () => {
    expect(protocolKind(undefined)).toBe('none')
    expect(protocolKind(null)).toBe('none')
    expect(protocolKind('')).toBe('none')
    for (const header of ['Bearer eyJhbGciOiJIUzI1NiJ9.SECRET', 'vite-hmr, hunter2', 'TOKEN=abc123', 'C:\\Users\\someone']) {
      expect(protocolKind(header)).toBe('other')
      expect(leaks(protocolKind(header))).toEqual([])
    }
  })
})

describe('watchPath', () => {
  const root = resolve('repo-root')
  it('keeps a plain path inside the repo', () => {
    expect(watchPath(root, resolve(root, 'src/app.ts'))).toEqual({ inside: true, path: 'src/app.ts' })
    expect(watchPath(root, resolve(root, 'dist-portable', 'index.html'))).toEqual({ inside: true, path: 'dist-portable/index.html' })
  })
  it('keeps no path outside the repo, and no path that is not plain', () => {
    for (const p of [resolve(root, '..', 'someone', 'SECRET.env'), resolve('/', 'Users', 'someone', 'abc123.json'), resolve(root, 'weird name', 'hunter2 key.ts')]) {
      const w = watchPath(root, p)
      expect(w.path).toBeUndefined()
      expect(leaks(w)).toEqual([])
    }
    expect(watchPath(root, resolve(root, '..', 'x')).inside).toBe(false)
    expect(watchPath(root, root)).toEqual({ inside: false, path: undefined })
  })
})

describe('repoPath', () => {
  it('passes only a plain relative path', () => {
    expect(repoPath('src\\a.ts')).toBe('src/a.ts')
    expect(repoPath('../outside/SECRET.ts')).toBeUndefined()
    expect(repoPath('C:/Users/someone/abc123.ts')).toBeUndefined()
    expect(repoPath('/abs/path')).toBeUndefined()
    expect(repoPath('a/b?token=abc123')).toBeUndefined()
    expect(repoPath(undefined)).toBeUndefined()
  })
})

describe('viteEvent', () => {
  const ESC = String.fromCharCode(27)
  it('classifies known lines with no text of them', () => {
    expect(viteEvent('\n  VITE v8.2.2  ready in 1112 ms\n')).toEqual({ event: 'ready', ms: 1112 })
    expect(viteEvent(`${ESC}[32mpage reload ${ESC}[39m${ESC}[2mdist-portable/index.html${ESC}[22m`)).toEqual({ event: 'page-reload', path: 'dist-portable/index.html' })
    expect(viteEvent('(client) hmr update /src/a.tsx, /src/b.css')).toEqual({ event: 'hmr-update', count: 2 })
    expect(viteEvent('✨ new dependencies optimized: react, react-dom')).toEqual({ event: 'deps-optimized', count: 2 })
    expect(viteEvent('vite.config.ts changed, restarting server...')).toEqual({ event: 'restarting', path: 'vite.config.ts' })
    expect(viteEvent('server restarted.')).toEqual({ event: 'restarted' })
    expect(viteEvent('Re-optimizing dependencies because vite config has changed')).toEqual({ event: 'reoptimize', reason: 'vite config' })
  })
  it('keeps no path, value or message from a line that carries one', () => {
    const lines = [
      'page reload C:/Users/someone/SECRET/file.html',
      'page reload ../outside/abc123.html',
      'D:/a/Users/someone/x.env changed, restarting server...',
      '[console.error] the user typed SECRET hunter2 here',
      '[Unhandled error] Error: at C:\\Users\\someone\\file.ts',
      '[console.SECRET] abc123',
      'Pre-transform error (/src/x.ts): Failed to resolve C:\\Users\\someone\\y',
      'Internal Server Error\nENOENT C:\\Users\\someone\\z',
      'Re-optimizing dependencies because SECRET has changed',
      'some future message with C:\\Users\\someone\\path and TOKEN=abc123',
    ]
    for (const line of lines) expect(leaks(viteEvent(line)), line).toEqual([])
    expect(viteEvent('[console.error] the user typed SECRET hunter2 here')).toEqual({ event: 'browser-forwarded', type: 'console.error' })
    expect(viteEvent('[console.SECRET] abc123')).toEqual({ event: 'unknown' })
    expect(viteEvent('some future message with C:\\Users\\someone\\path and TOKEN=abc123')).toEqual({ event: 'unknown' })
  })
})
