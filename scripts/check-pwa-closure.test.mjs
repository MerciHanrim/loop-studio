import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MUTATIONS, runCheck, runMutations } from './check-pwa-closure-mutations.mjs'

// issue #836 — `check-pwa-closure.mjs` read references inside JS only in the dir-root form ("assets/…"), which no
// build writes (the base is './', so a chunk names another as "./startApp-….js"). It reached 3 of 45 JS / CSS
// files of a real build and passed one whose service worker did not precache the main app chunk.
// This fixture is a small build written the way Vite writes one: the entry imports the vendor chunk and, lazily,
// the app chunk; the locale chunks are named in a deps list and in a template-literal import; the app chunk names
// a lazy chunk, the worker and its stylesheet. The same mutations run on the real PWA and `dist` builds in CI
// (`check-pwa-closure-mutations.mjs`).

const FILES = {
  'index.html':
    '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-Ab12.js"></script>' +
    '<link rel="modulepreload" crossorigin href="./assets/react-Cd34.js"><link rel="stylesheet" crossorigin href="./assets/index-Ef56.css">' +
    '<link rel="manifest" href="./manifest.webmanifest"></head><body></body></html>',
  'manifest.webmanifest': JSON.stringify({ name: 'x', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] }),
  'icons/icon-192.png': 'png',
  'assets/index-Ab12.js':
    'import{r}from"./react-Cd34.js";const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./locale-ko-Gh78.js","./react-Cd34.js"])))=>i.map(i=>d[i]);' +
    'const t={ko:()=>import(`./tmpl-labels-ko-Ij90.js`)};import("./startApp-Kl12.js");',
  'assets/react-Cd34.js': 'export const r=1;',
  'assets/index-Ef56.css': '@font-face{font-family:x;src:url(./inter-Mn34.woff2) format("woff2")}',
  'assets/inter-Mn34.woff2': 'font',
  'assets/startApp-Kl12.js': 'import"./serialize-Op56.js";const w=()=>new Worker(new URL(`./mc.worker-Qr78.js`,import.meta.url));const c=["./startApp-St90.css"];',
  'assets/startApp-St90.css': '.app{}',
  'assets/serialize-Op56.js': 'export const s=1;',
  'assets/mc.worker-Qr78.js': 'self.onmessage=()=>{};',
  'assets/locale-ko-Gh78.js': 'export default {};',
  'assets/tmpl-labels-ko-Ij90.js': 'export const t={};',
}
const PRECACHED = Object.keys(FILES).filter((f) => !/assets\/(?:locale|tmpl-labels)-/.test(f))
const SW = `define(["./workbox-1"],(function(e){e.precacheAndRoute([${PRECACHED.map((u) => `{url:"${u}",revision:"1"}`).join(',')}],{})}));`

const dirs = []
afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'loop-pwa-fixture-'))
  dirs.push(dir)
  for (const [rel, text] of Object.entries({ ...FILES, 'sw.js': SW })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  return dir
}

describe('check-pwa-closure on a fixture build (#836)', () => {
  it('passes the fixture as it is, with every JS / CSS file reached', () => {
    expect(runCheck(fixture())).toEqual({ code: 0, tags: [] })
  })

  const results = runMutations(fixture())
  it('runs the build and every mutation', () => {
    expect(results.map((r) => r.name)).toEqual(['the build as it is', ...MUTATIONS.map((m) => m.name)])
  })
  for (const r of results) {
    it(`${r.name}: ${r.expect.length ? `fails with [${r.expect.join(', ')}]` : 'passes'}`, () => {
      expect({ code: r.code, tags: r.tags }).toEqual({ code: r.expect.length ? 1 : 0, tags: r.expect })
    })
  }

  it('a locale chunk put in the precache list fails as before', () => {
    const dir = fixture()
    const sw = SW.replace('],{})', ',{url:"assets/locale-ko-Gh78.js",revision:"1"}],{})')
    expect(sw).not.toBe(SW)
    writeFileSync(join(dir, 'sw.js'), sw)
    expect(runCheck(dir)).toEqual({ code: 1, tags: ['locale-precached'] })
  })
})
