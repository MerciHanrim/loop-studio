import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

// #867 (review finding TL1) — `check-i18n-surface.mjs` read one line at a time,
// read the three attributes only as `="…"`, and read only src/components. Four
// English strings planted in the shapes it missed passed with "ok", exit 0
// (reproduced on main `2c0f4e52`). It now reads the TSX syntax tree of every
// .tsx under src/. Each case below runs the script on a small planted tree
// (LOOP_CHECK_ROOT): one shape per tree, so each fails on its own, and a tree
// of controls that must stay clean.

const root = resolve(import.meta.dirname, '..')
const script = resolve(root, 'scripts/check-i18n-surface.mjs')

const dirs = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
/** a tree holding `files` ({ rel: text }); the script's exit code and output */
function runOn(files) {
  const d = mkdtempSync(join(tmpdir(), 'loop-i18n-surface-'))
  dirs.push(d)
  mkdirSync(join(d, 'src'), { recursive: true })
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(d, rel)), { recursive: true })
    writeFileSync(join(d, rel), text)
  }
  const env = { ...process.env, LOOP_CHECK_ROOT: d }
  const r = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env })
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` }
}

describe('#867 — check-i18n-surface reads the syntax tree of every .tsx under src/', () => {
  it('the real tree passes', () => {
    const r = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: { ...process.env, LOOP_CHECK_ROOT: root } })
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/^check-i18n-surface: ok \(\d+ \.tsx files scanned, no untranslated UI strings\)/)
  })

  const SHAPES = [
    {
      name: 'JSX text on its own lines',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => (\n  <p className="probe">\n    Save your work before closing\n  </p>\n)\n',
      want: 'src/components/Probe.tsx:3  JSX text  “Save your work before closing”',
    },
    {
      name: 'JSX text spread over two lines (read as one, its whitespace as one space)',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => <p>Save your\n  work before closing</p>\n',
      want: 'src/components/Probe.tsx:1  JSX text  “Save your work before closing”',
    },
    {
      name: "an attribute written as {'…'}",
      rel: 'src/components/Probe.tsx',
      text: "export const Probe = () => <button aria-label={'Close the dialog'}>x</button>\n",
      want: 'src/components/Probe.tsx:1  aria-label  “Close the dialog”',
    },
    {
      name: 'an attribute written as {"…"}',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => <input placeholder={"Type a name"} />\n',
      want: 'src/components/Probe.tsx:1  placeholder  “Type a name”',
    },
    {
      name: 'an attribute written as a template with no substitution',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => <button title={`Open the file`}>x</button>\n',
      want: 'src/components/Probe.tsx:1  title  “Open the file”',
    },
    {
      name: 'a .tsx outside src/components',
      rel: 'src/ui/Probe.tsx',
      text: 'export const Probe = () => <span>Delete every node now</span>\n',
      want: 'src/ui/Probe.tsx:1  JSX text  “Delete every node now”',
    },
    {
      name: "a string literal child, {'…'}",
      rel: 'src/components/Probe.tsx',
      text: "export const Probe = () => <p>{'Nothing to show yet'}</p>\n",
      want: 'src/components/Probe.tsx:1  JSX string child  “Nothing to show yet”',
    },
    {
      name: 'a template child with no substitution, in a fragment',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => <>{`Nothing to show yet`}</>\n',
      want: 'src/components/Probe.tsx:1  JSX string child  “Nothing to show yet”',
    },
    {
      name: 'text inside an aria-hidden element (still on screen)',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => <span aria-hidden="true">Drag to move</span>\n',
      want: 'src/components/Probe.tsx:1  JSX text  “Drag to move”',
    },
    {
      name: 'the plain attribute literal (reported before #867 too)',
      rel: 'src/components/Probe.tsx',
      text: 'export const Probe = () => <button title="Open the file">x</button>\n',
      want: 'src/components/Probe.tsx:1  title  “Open the file”',
    },
  ]
  for (const s of SHAPES) {
    it(`reports ${s.name}`, () => {
      const r = runOn({ [s.rel]: s.text })
      expect(r.status, r.out).toBe(1)
      expect(r.out).toContain(s.want)
    })
  }

  it('a file that does not parse is a failure, not a clean pass', () => {
    const r = runOn({ 'src/components/Broken.tsx': 'export const Broken = () => <p>unclosed\n' })
    expect(r.status, r.out).toBe(1)
    expect(r.out).toContain('src/components/Broken.tsx: did not parse cleanly - refusing to report it as clean')
  })

  it('controls stay clean: t() calls, numbers, single words, existing ALLOW entries, data-* markers, tests', () => {
    const r = runOn({
      'src/components/Controls.tsx': [
        "import { t } from '../i18n'",
        'export const Controls = ({ n }: { n: number }) => (',
        '  <div>',
        "    <p>{t('panel.empty')}</p>",
        "    <button aria-label={t('dialog.close')} title={t('dialog.close')}>✕</button>",
        "    <input placeholder={t('field.name')} />",
        '    <span>42 %</span>',
        '    <span>1,234.5</span>',
        "    <span title={'3'}>{'7'}</span>",
        '    <span>{n} / 10</span>',
        '    <b>OK</b>',
        '    <span>Loop Studio</span>',
        '    <small>Copyright © 2026 Hanrim. All rights reserved.</small>',
        '    <button title="Graph JSON">{`Workspace JSON`}</button>',
        '    <i data-title="Some marker text" data-placeholder="More marker text" />',
        '    {/* a comment with plain English words in it */}',
        '  </div>',
        ')',
        '',
      ].join('\n'),
      'src/components/Controls.test.tsx': 'export const T = () => <p>Plain English in a test file</p>\n',
    })
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('check-i18n-surface: ok (1 .tsx files scanned, no untranslated UI strings)')
  })
})
