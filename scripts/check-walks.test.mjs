import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { checkRoot, listFiles } from './file-walk.mjs'
import { shippedCodes } from './registry-source.mjs'

// #635 part 3a — the 18 recursive walks of the check scripts go through one
// `listFiles`, each in the style it had (`dirent` or `stat`) and with its own
// file and folder filters. The first half pins `listFiles` itself, links
// included; the second runs each script that had no planted case on a copy of
// the tree (LOOP_CHECK_ROOT) with one file planted in a NEW nested folder, so
// the case fails only if the walk reaches it, and, where the script skips a
// folder, the same file in that folder, which must stay unreported.

const root = resolve(import.meta.dirname, '..')
const TIMEOUT = 180_000

const dirs = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'loop-walks-'))
  dirs.push(d)
  return d
}
/** write `text` at `rel` under `base`, making the folders */
function plant(base, rel, text) {
  mkdirSync(dirname(join(base, rel)), { recursive: true })
  writeFileSync(join(base, rel), text)
}
const keepAll = () => true

describe('#635 — listFiles', () => {
  /** a/1.ts, a/b/2.ts, a/skip/3.ts, c.ts, d.css */
  function fixture() {
    const d = tempDir()
    for (const rel of ['a/1.ts', 'a/b/2.ts', 'a/skip/3.ts', 'c.ts', 'd.css']) plant(d, rel, '')
    return d
  }
  const rels = (d, list) => list.map((p) => p.slice(d.length + 1).replace(/\\/g, '/'))

  for (const links of ['dirent', 'stat']) {
    it(`${links}: depth first, sub-folders where met, the filters applied`, () => {
      const d = fixture()
      expect(rels(d, listFiles(d, { links, keepFile: keepAll }))).toEqual(['a/1.ts', 'a/b/2.ts', 'a/skip/3.ts', 'c.ts', 'd.css'])
      const ts = listFiles(d, { links, keepFile: (name) => name.endsWith('.ts'), enterDir: (name) => name !== 'skip' })
      expect(rels(d, ts)).toEqual(['a/1.ts', 'a/b/2.ts', 'c.ts'])
    })
  }
  it('passes the Dirent or the Stats to keepFile; both answer isFile()', () => {
    const d = fixture()
    const kinds = new Set()
    listFiles(d, { links: 'dirent', keepFile: (_n, _p, e) => (kinds.add(e.constructor.name), e.isFile()) })
    listFiles(d, { links: 'stat', keepFile: (_n, _p, e) => (kinds.add(e.constructor.name), e.isFile()) })
    expect([...kinds].sort()).toEqual(['Dirent', 'Stats'])
  })
  it('requires links and keepFile', () => {
    const d = fixture()
    expect(() => listFiles(d, { keepFile: keepAll })).toThrow("links must be 'dirent' or 'stat'")
    expect(() => listFiles(d, { links: 'follow', keepFile: keepAll })).toThrow("links must be 'dirent' or 'stat'")
    expect(() => listFiles(d, { links: 'dirent' })).toThrow('keepFile is required')
  })

  // A junction (a folder link) needs no rights on Windows; a file link may
  // (Developer Mode or the symlink privilege). A case that cannot make its link
  // is SKIPPED, and says why, rather than passing on a fixture without one.
  /** `d/linked` -> `d/target` (holding t.ts), or the reason it could not be made */
  function folderLink(d) {
    plant(d, 'target/t.ts', '')
    try {
      symlinkSync(join(d, 'target'), join(d, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
      return null
    } catch (e) {
      return `${e.code ?? e.message}`
    }
  }
  it('dirent: a folder link is not entered; it reaches keepFile as a link that is not a file', (ctx) => {
    const d = tempDir()
    const why = folderLink(d)
    if (why) ctx.skip(`no folder link could be made here (${why})`)
    const seen = []
    const out = listFiles(d, { links: 'dirent', keepFile: (name, _p, e) => (seen.push({ name, link: e.isSymbolicLink(), file: e.isFile() }), true) })
    expect(rels(d, out)).toEqual(['linked', 'target/t.ts'])
    expect(seen).toContainEqual({ name: 'linked', link: true, file: false })
    // an `isFile()` filter (check-no-pseudo-locales) keeps it out
    expect(rels(d, listFiles(d, { links: 'dirent', keepFile: (_n, _p, e) => e.isFile() }))).toEqual(['target/t.ts'])
  })
  it('stat: a folder link is walked as the folder it points to', (ctx) => {
    const d = tempDir()
    const why = folderLink(d)
    if (why) ctx.skip(`no folder link could be made here (${why})`)
    expect(rels(d, listFiles(d, { links: 'stat', keepFile: keepAll }))).toEqual(['linked/t.ts', 'target/t.ts'])
    // and through enterDir like any folder
    expect(rels(d, listFiles(d, { links: 'stat', keepFile: keepAll, enterDir: (name) => name !== 'linked' }))).toEqual(['target/t.ts'])
  })
  it('stat: a broken link throws; dirent: it is listed as an entry', (ctx) => {
    const d = tempDir()
    const why = folderLink(d)
    if (why) ctx.skip(`no folder link could be made here (${why})`)
    rmSync(join(d, 'target'), { recursive: true, force: true })
    expect(() => listFiles(d, { links: 'stat', keepFile: keepAll })).toThrow(/ENOENT/)
    expect(rels(d, listFiles(d, { links: 'dirent', keepFile: keepAll }))).toEqual(['linked'])
  })
  it('a file link: dirent keeps it as a non-file entry, stat as the file it points to', (ctx) => {
    const d = tempDir()
    plant(d, 'real.ts', '')
    try {
      symlinkSync(join(d, 'real.ts'), join(d, 'link.ts'), 'file')
    } catch (e) {
      ctx.skip(`no file link could be made here (${e.code ?? e.message}); the file-link side of the two styles is not checked on this machine`)
    }
    const fileFlag = (links) => {
      const flags = {}
      listFiles(d, { links, keepFile: (name, _p, e) => ((flags[name] = e.isFile()), true) })
      return flags
    }
    expect(fileFlag('dirent')).toEqual({ 'link.ts': false, 'real.ts': true })
    expect(fileFlag('stat')).toEqual({ 'link.ts': true, 'real.ts': true })
  })
})

describe('#635 — checkRoot', () => {
  it('is the folder above scripts/, or LOOP_CHECK_ROOT when a test sets it', () => {
    const saved = process.env.LOOP_CHECK_ROOT
    try {
      delete process.env.LOOP_CHECK_ROOT
      expect(checkRoot()).toBe(root)
      process.env.LOOP_CHECK_ROOT = join(tmpdir(), 'elsewhere')
      expect(checkRoot()).toBe(join(tmpdir(), 'elsewhere'))
    } finally {
      if (saved === undefined) delete process.env.LOOP_CHECK_ROOT
      else process.env.LOOP_CHECK_ROOT = saved
    }
  })
})

/** a copy of `paths` (relative to the repository) in a new folder */
function copyOf(paths) {
  const d = tempDir()
  for (const p of paths) cpSync(resolve(root, p), join(d, p), { recursive: true })
  return d
}
/** run scripts/<script> on the tree at `tree`; exit code and stdout + stderr */
function run(script, tree) {
  const env = { ...process.env, LOOP_CHECK_ROOT: tree }
  delete env.LOOP_REGISTRY_FILE
  const r = spawnSync(process.execPath, [resolve(root, 'scripts', script)], { cwd: root, encoding: 'utf8', env })
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` }
}
describe('#635 — each walk reaches a file in a new nested folder', () => {
  it('check-csv-boundary: an object URL made outside the boundary', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['src'])
    expect(run('check-csv-boundary.mjs', tree).status).toBe(0)
    plant(tree, 'src/planted635/deep/save.ts', "export const u = URL.createObjectURL(new Blob(['x']))\n")
    const r = run('check-csv-boundary.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('planted635/deep/save.ts')
  })

  it('check-direction-props: a caller that does not pass the direction prop', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['src'])
    expect(run('check-direction-props.mjs', tree).status).toBe(0)
    plant(
      tree,
      'src/planted635/deep/Hint.tsx',
      "import { CanvasHintNote } from '../../components/HintNote'\nexport const Hint = () => <CanvasHintNote>x</CanvasHintNote>\n",
    )
    const r = run('check-direction-props.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('src/planted635/deep/Hint.tsx:2 <CanvasHintNote> does not pass `dir`')
  })

  it('check-i18n-surface: English JSX text in a component; an alert outside engine/model/i18n, not inside', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['src'])
    expect(run('check-i18n-surface.mjs', tree).status).toBe(0)
    // the skipped folders: the same alert inside src/model and src/engine stays unreported
    plant(tree, 'src/model/planted635/warn.ts', "export const w = () => alert('Planted English alert text')\n")
    plant(tree, 'src/engine/planted635/deep/warn.ts', "export const w = () => alert('Planted English alert text')\n")
    const skipped = run('check-i18n-surface.mjs', tree)
    expect(skipped.status, skipped.out).toBe(0)
    plant(tree, 'src/planted635/deep/warn.ts', "export const w = () => alert('Planted English alert text')\n")
    plant(tree, 'src/components/planted635/deep/Note.tsx', 'export const Note = () => <p>Planted English sentence here</p>\n')
    const r = run('check-i18n-surface.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('src/planted635/deep/warn.ts:1')
    expect(r.out).toContain('src/components/planted635/deep/Note.tsx:1  JSX text')
    expect(r.out).not.toContain('src/model/planted635')
    expect(r.out).not.toContain('src/engine/planted635')
  })

  it('check-locale-lists: a list missing one locale; not inside node_modules or a dot folder', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['src', 'e2e', 'scripts'])
    expect(run('check-locale-lists.mjs', tree).status).toBe(0)
    const codes = shippedCodes()
    const missing = codes[codes.length - 1]
    const list = `export const LOCALES = [${codes.slice(0, -1).map((c) => `'${c}'`).join(', ')}]\n`
    plant(tree, 'e2e/.planted635/locales.ts', list)
    plant(tree, 'scripts/node_modules/planted635/locales.mjs', list)
    const skipped = run('check-locale-lists.mjs', tree)
    expect(skipped.status, skipped.out).toBe(0)
    plant(tree, 'e2e/planted635/deep/locales.ts', list)
    const r = run('check-locale-lists.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain(`e2e/planted635/deep/locales.ts:1: enumerates ${codes.length - 1} of ${codes.length} shipped locales, missing ${missing}`)
    expect(r.out).not.toContain('.planted635')
    expect(r.out).not.toContain('node_modules')
  })

  it('check-no-pwa: a service worker in a nested folder of the build output', { timeout: TIMEOUT }, () => {
    const tree = tempDir()
    for (const out of ['dist', 'dist-portable']) {
      plant(tree, `${out}/index.html`, '<!doctype html><title>x</title>\n')
      plant(tree, `${out}/assets/app.js`, 'console.log(1)\n')
    }
    expect(run('check-no-pwa.mjs', tree).status).toBe(0)
    plant(tree, 'dist/assets/planted635/deep/sw.js', 'self.addEventListener("fetch", () => {})\n')
    const r = run('check-no-pwa.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toMatch(/plain build \(dist\/\): service-worker file\(s\): assets[\\/]planted635[\\/]deep[\\/]sw\.js/)
  })

  it('check-share-crypto: a node:crypto import in product code', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['src', 'e2e', 'scripts', 'package.json', 'package-lock.json'])
    expect(run('check-share-crypto.mjs', tree).status).toBe(0)
    plant(tree, 'src/planted635/deep/hash.ts', "import { createHash } from 'node:crypto'\nexport const h = createHash\n")
    const r = run('check-share-crypto.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain("src/planted635/deep/hash.ts:1  import of 'node:crypto'")
  })

  it('check-snapshot-policy: a screenshot taken past snap(); not inside a *-snapshots folder', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['e2e', 'playwright.config.ts'])
    expect(run('check-snapshot-policy.mjs', tree).status).toBe(0)
    const spec = "import { expect, test } from '@playwright/test'\ntest('x', async ({ page }) => {\n  await expect(page).toHaveScreenshot('planted.png')\n})\n"
    plant(tree, 'e2e/planted635-snapshots/deep/shot.spec.ts', spec)
    const skipped = run('check-snapshot-policy.mjs', tree)
    expect(skipped.status, skipped.out).toBe(0)
    plant(tree, 'e2e/planted635/deep/shot.spec.ts', spec)
    const r = run('check-snapshot-policy.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('e2e/planted635/deep/shot.spec.ts:3: toHaveScreenshot must be called as')
    expect(r.out).not.toContain('planted635-snapshots')
  })

  it('check-storage-port: localStorage used outside the port', { timeout: TIMEOUT }, () => {
    const tree = copyOf(['src', 'index.html'])
    expect(run('check-storage-port.mjs', tree).status).toBe(0)
    plant(tree, 'src/planted635/deep/keep.ts', "export const k = () => localStorage.getItem('a')\n")
    const r = run('check-storage-port.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('src/planted635/deep/keep.ts:1  localStorage')
  })
})

// #635 part 3b — check-content-direction has no walk: it reads the files its
// manifest names. Its two planted cases come with 3b, which moves its parsing
// and gives it checkRoot().
describe('#635 — check-content-direction on a copy of the tree', () => {
  const ABOUT = 'src/components/AboutDialog.tsx'
  const VERSION_P = '<p className="about__version" dir="ltr">'
  /** a copy of the tree with `ABOUT` changed by `edit` */
  function treeWith(edit) {
    const tree = copyOf(['src', 'scripts/content-direction.json'])
    expect(run('check-content-direction.mjs', tree).status).toBe(0)
    const text = readFileSync(join(tree, ABOUT), 'utf8')
    expect(text.split(VERSION_P).length, 'the listed element is in the file once').toBe(2)
    writeFileSync(join(tree, ABOUT), edit(text))
    return tree
  }

  it('a listed element that lost its dir fails', { timeout: TIMEOUT }, () => {
    const tree = treeWith((text) => text.replace(VERSION_P, '<p className="about__version">'))
    const r = run('check-content-direction.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('src/components/AboutDialog.tsx <p> ["about__version"]: declares no `dir`')
  })

  it('a listed file that does not parse fails, never reads as clean', { timeout: TIMEOUT }, () => {
    const tree = treeWith((text) => `${text}\nexport const broken635 = (\n`)
    const r = run('check-content-direction.mjs', tree)
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain('src/components/AboutDialog.tsx: did not parse cleanly - refusing to report it as clean')
  })
})
