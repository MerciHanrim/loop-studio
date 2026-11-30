import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { xyflowLockProblems } from './xyflow-lock.mjs'

// issue #625 item 3 — the xyflow lock check on the repository's own package.json and lock file, and on copies
// planted with the shapes reproduced on 2026-11-30 (offline, the npm cache's registry data): an update of
// @xyflow/react alone on a caret range (react 12.12.1, which requires system 0.0.84, nested beside the
// root's 0.0.81: two copies), and an override to the root's system (one copy, 0.0.81, under a react that
// requires 0.0.84).

const root = resolve(import.meta.dirname, '..')
const real = () => ({
  pkg: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
  lock: JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')),
})
const R = 'node_modules/@xyflow/react'
const S = 'node_modules/@xyflow/system'
/** the lock as npm leaves it after `npm update @xyflow/react` on `^12.11.5`: react 12.12.1 with its own 0.0.84 */
function updatedAlone(lock) {
  lock.packages[R] = { ...lock.packages[R], version: '12.12.1', dependencies: { ...lock.packages[R].dependencies, '@xyflow/system': '0.0.84' } }
  lock.packages[`${R}/${S}`] = { ...lock.packages[S], version: '0.0.84' }
  return lock
}

describe('the xyflow lock check (#625 item 3)', () => {
  it('the repository passes: both pinned exactly, one system, the one react requires', () => {
    const { pkg, lock } = real()
    expect(xyflowLockProblems(pkg, lock)).toEqual([])
    expect(pkg.dependencies['@xyflow/react']).toBe(lock.packages[R].version)
    expect(lock.packages[R].dependencies['@xyflow/system']).toBe(lock.packages[S].version)
  })

  it('the update of react alone on the old caret range fails: two systems, and react requires the other one', () => {
    const { pkg, lock } = real()
    pkg.dependencies['@xyflow/react'] = '^12.11.5'
    const problems = xyflowLockProblems(pkg, updatedAlone(lock))
    expect(problems.join('\n')).toMatch(/range "\^12\.11\.5", not an exact version/)
    expect(problems.join('\n')).toMatch(/the lock file has 2 @xyflow\/system: node_modules\/@xyflow\/system 0\.0\.81, node_modules\/@xyflow\/react\/node_modules\/@xyflow\/system 0\.0\.84/)
    expect(problems.join('\n')).toMatch(/@xyflow\/react 12\.12\.1 requires @xyflow\/system 0\.0\.84; the one installed for the canvas is 0\.0\.81/)
  })

  it('two systems fail even with the exact pin left in package.json', () => {
    const { pkg, lock } = real()
    const problems = xyflowLockProblems(pkg, updatedAlone(lock))
    expect(problems.join('\n')).toMatch(/the lock file has 2 @xyflow\/system/)
    expect(problems.join('\n')).toMatch(/package\.json pins @xyflow\/react 12\.11\.5; the lock file has 12\.12\.1/)
  })

  it('an override to the root system fails: one copy, but not the one react requires', () => {
    const { pkg, lock } = real()
    pkg.overrides = { '@xyflow/system': '$@xyflow/system' }
    const l = updatedAlone(lock)
    delete l.packages[`${R}/${S}`]
    const problems = xyflowLockProblems(pkg, l)
    expect(problems.join('\n')).toMatch(/package\.json overrides @xyflow\/system/)
    expect(problems.join('\n')).not.toMatch(/the lock file has 2/)
    expect(problems.join('\n')).toMatch(/requires @xyflow\/system 0\.0\.84; the one installed for the canvas is 0\.0\.81/)
  })

  it('an override of system under react fails too', () => {
    const { pkg, lock } = real()
    pkg.overrides = { '@xyflow/react': { '@xyflow/system': '0.0.81' } }
    expect(xyflowLockProblems(pkg, lock).join('\n')).toMatch(/overrides @xyflow\/system under @xyflow\/react/)
  })

  it('a tilde or caret range fails, on either package', () => {
    for (const [name, range] of [['@xyflow/react', '~12.11.5'], ['@xyflow/react', '^12.11.5'], ['@xyflow/system', '~0.0.81'], ['@xyflow/system', '^0.0.81']]) {
      const { pkg, lock } = real()
      pkg.dependencies[name] = range
      expect(xyflowLockProblems(pkg, lock).join('\n'), `${name} ${range}`).toMatch(/not an exact version/)
    }
  })

  it('a system pin that is not the installed one fails', () => {
    const { pkg, lock } = real()
    pkg.dependencies['@xyflow/system'] = '0.0.82'
    expect(xyflowLockProblems(pkg, lock).join('\n')).toMatch(/package\.json pins @xyflow\/system 0\.0\.82; the lock file has 0\.0\.81/)
  })

  it('both moved together passes: react 12.12.1 and the 0.0.84 it requires, pinned and installed', () => {
    const { pkg, lock } = real()
    pkg.dependencies['@xyflow/react'] = '12.12.1'
    pkg.dependencies['@xyflow/system'] = '0.0.84'
    const l = updatedAlone(lock)
    delete l.packages[`${R}/${S}`]
    l.packages[S] = { ...l.packages[S], version: '0.0.84' }
    expect(xyflowLockProblems(pkg, l)).toEqual([])
  })
})

describe('check-xyflow-lock.mjs, the script `npm run check:xyflow-lock` runs', () => {
  const dirs = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })
  const run = (dir) => {
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'check-xyflow-lock.mjs'), ...(dir ? [dir] : [])], { cwd: root, encoding: 'utf8' })
    return { status: r.status, out: r.stdout + r.stderr }
  }

  it('passes on the repository, exit code 0', () => {
    const r = run()
    expect(r.status, r.out).toBe(0)
    expect(r.out).toMatch(/ok — @xyflow\/react 12\.11\.5 and one @xyflow\/system 0\.0\.81/)
  })

  it('fails on the two-system lock, exit code 1', () => {
    const { pkg, lock } = real()
    const dir = mkdtempSync(join(tmpdir(), 'xyflow-lock-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(updatedAlone(lock)))
    const r = run(dir)
    expect(r.status, r.out).toBe(1)
    expect(r.out).toMatch(/the lock file has 2 @xyflow\/system/)
  })
})
