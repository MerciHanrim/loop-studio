// #635 — the recursive file walk and the check root, shared by the check
// scripts. Eighteen walks were written out in sixteen scripts; each script still
// decides which files it keeps and which folders it enters.

import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(import.meta.dirname, '..')

/**
 * The folder a check reads: the repository root, or `LOOP_CHECK_ROOT` when a
 * test runs the script on a copy of the tree. Every product run leaves the
 * variable unset, so the root is the folder above `scripts/`, as each script
 * worked it out before.
 */
export function checkRoot() {
  return process.env.LOOP_CHECK_ROOT ?? REPO_ROOT
}

/**
 * Every file under `dir` that `keepFile` keeps, depth first: the entries of a
 * folder in `readdirSync` order, a sub-folder walked where it is met. A path is
 * `join(dir, name)`.
 *
 * `links` is required and names one of the two walks the scripts had. They
 * differ ONLY for a symbolic link (or junction):
 * - `'dirent'` (`readdirSync` with `withFileTypes`): a link is never entered.
 *   It is passed to `keepFile` as a non-folder entry, and its Dirent says
 *   `isFile()` false and `isSymbolicLink()` true. A linked folder's files are
 *   therefore not listed.
 * - `'stat'` (`readdirSync` + `statSync`): a link is followed. A link to a
 *   folder is walked as that folder, and through `enterDir` like any other,
 *   so a link loop recurses until the stack runs out; a link to a file is that
 *   file; a broken link throws from `statSync`.
 * The walk itself never changes a script's choice of style.
 *
 * `keepFile(name, path, entry)` decides for each non-folder entry; `entry` is
 * the Dirent (`'dirent'`) or the Stats (`'stat'`); both answer `isFile()`.
 * `enterDir(name, path)` decides for each folder; by default every folder is
 * entered.
 */
export function listFiles(dir, { links, keepFile, enterDir = () => true }) {
  if (links !== 'dirent' && links !== 'stat') throw new Error(`listFiles: links must be 'dirent' or 'stat', not ${JSON.stringify(links)}`)
  if (typeof keepFile !== 'function') throw new Error('listFiles: keepFile is required')
  const out = []
  const walk = (d) => {
    if (links === 'dirent') {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) {
          if (enterDir(e.name, p)) walk(p)
        } else if (keepFile(e.name, p, e)) out.push(p)
      }
    } else {
      for (const name of readdirSync(d)) {
        const p = join(d, name)
        const st = statSync(p)
        if (st.isDirectory()) {
          if (enterDir(name, p)) walk(p)
        } else if (keepFile(name, p, st)) out.push(p)
      }
    }
  }
  walk(dir)
  return out
}
