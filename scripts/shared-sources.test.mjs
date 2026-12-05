import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { canonicalLabels, readTemplateExample, TemplateExampleError } from './template-source.mjs'
import { BY_NAME, enclosingOf, parseErrors, parseSource } from './ts-source.mjs'

// #635 part 2 — `enclosingOf` (check-icu-arguments, check-isolate-arguments)
// and `canonicalLabels` (check-template-labels, gen-known-labels) were copied
// into two scripts each. They now live in one module each; these tests pin the
// behaviour the copies had, which the move keeps. #798 then made the example
// reader fail closed: an example that does not read throws, naming the file.

describe('#635 — enclosingOf: the enclosing function chain', () => {
  const SRC = [
    "const atModule = t('a')",
    'function Outer() {',
    "  const inner = () => t('b')",
    "  const viaExpression = function () { return t('c') }",
    "  items.map(() => t('d'))",
    "  return t('e')",
    '}',
    'class Box {',
    "  render() { return t('f') }",
    '}',
    "export default () => t('g')",
    "const Named = () => { function deep() { return t('h') } }",
  ].join('\n')
  const sf = ts.createSourceFile('fixture.tsx', SRC, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  /** the chain of each `t('x')` call, by its argument */
  const chains = new Map()
  const visit = (n) => {
    if (ts.isCallExpression(n) && n.expression.getText(sf) === 't') chains.set(n.arguments[0].text, enclosingOf(n, sf))
    ts.forEachChild(n, visit)
  }
  visit(sf)

  it('names a call at module level `<module>`', () => {
    expect(chains.get('a')).toBe('<module>')
  })
  it('names a function declaration, and an arrow or function expression after its variable, outer first', () => {
    expect(chains.get('e')).toBe('Outer')
    expect(chains.get('b')).toBe('Outer>inner')
    expect(chains.get('c')).toBe('Outer>viaExpression')
  })
  it('adds no name for an anonymous callback or a class, and names a method', () => {
    expect(chains.get('d')).toBe('Outer')
    expect(chains.get('f')).toBe('render')
    expect(chains.get('g')).toBe('<module>')
  })
  it('joins a nested declaration inside a named arrow', () => {
    expect(chains.get('h')).toBe('Named>deep')
  })
})

// #635 part 3b — the 17 parse sites go through `parseSource`; the 16 places
// that read the parse errors go through `parseErrors`. What each caller does
// with the errors stays in the caller.
describe('#635 — parseSource and parseErrors', () => {
  const JSX = 'export const A = () => <p>x</p>\n'
  const hasJsx = (sf) => {
    let found = false
    const visit = (n) => {
      if (ts.isJsxElement(n)) found = true
      ts.forEachChild(n, visit)
    }
    visit(sf)
    return found
  }

  it('requires a kind: a ts.ScriptKind or BY_NAME, never a missing or made-up one', () => {
    expect(() => parseSource('a.tsx', JSX)).toThrow('kind must be a ts.ScriptKind or BY_NAME, not undefined')
    expect(() => parseSource('a.tsx', JSX, 'TSX')).toThrow('not TSX')
    expect(() => parseSource('a.tsx', JSX, 99)).toThrow('not 99')
  })
  it('parses with the kind it is given, whatever the file name', () => {
    expect(hasJsx(parseSource('a.ts', JSX, ts.ScriptKind.TSX))).toBe(true)
    expect(parseErrors(parseSource('a.ts', JSX, ts.ScriptKind.TSX))).toEqual([])
    expect(parseErrors(parseSource('a.tsx', JSX, ts.ScriptKind.TS)).length).toBeGreaterThan(0)
  })
  it('BY_NAME: TypeScript chooses the kind from the file name, as with no kind before', () => {
    expect(hasJsx(parseSource('a.tsx', JSX, BY_NAME))).toBe(true)
    expect(parseErrors(parseSource('a.tsx', JSX, BY_NAME))).toEqual([])
    expect(parseErrors(parseSource('a.ts', JSX, BY_NAME)).length).toBeGreaterThan(0)
    const before = ts.createSourceFile('a.ts', JSX, ts.ScriptTarget.Latest, true)
    expect(parseErrors(parseSource('a.ts', JSX, BY_NAME)).map((d) => d.messageText)).toEqual(before.parseDiagnostics.map((d) => d.messageText))
  })
  it('sets parent pointers; the target is Latest unless the caller hands its own through', () => {
    const sf = parseSource('a.ts', 'export const x = 1\n', ts.ScriptKind.TS)
    expect(sf.statements[0].parent).toBe(sf)
    expect(sf.languageVersion).toBe(ts.ScriptTarget.Latest)
    expect(parseSource('a.ts', 'export const x = 1\n', ts.ScriptKind.TS, ts.ScriptTarget.ES2015).languageVersion).toBe(ts.ScriptTarget.ES2015)
  })
  it('parseErrors: empty for clean text; the recorded errors for text that does not parse', () => {
    expect(parseErrors(parseSource('a.ts', 'export const x = 1\n', ts.ScriptKind.TS))).toEqual([])
    const errors = parseErrors(parseSource('a.ts', 'export const broken = (\n', ts.ScriptKind.TS))
    expect(errors.length).toBeGreaterThan(0)
    expect(ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')).toBe('Expression expected.')
    expect(parseErrors({})).toEqual([])
  })
})

describe('#635 / #798 — readTemplateExample and canonicalLabels: a Template example', () => {
  const dirs = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })
  /** a root with `examples/<name>.json` holding `text` (no file when text is undefined) */
  function rootWith(name, text) {
    const d = mkdtempSync(join(tmpdir(), 'loop-template-source-'))
    dirs.push(d)
    mkdirSync(join(d, 'examples'))
    if (text !== undefined) writeFileSync(join(d, 'examples', `${name}.json`), text)
    return d
  }
  const read = (doc) => readTemplateExample(rootWith('t', typeof doc === 'string' ? doc : JSON.stringify(doc)), 't')
  /** the error a broken example throws: a TemplateExampleError naming the file */
  function refusal(text) {
    try {
      readTemplateExample(rootWith('t', text), 't')
    } catch (e) {
      expect(e).toBeInstanceOf(TemplateExampleError)
      expect(e.shown).toBe('examples/t.json')
      return e.message
    }
    throw new Error(`read without an error: ${text}`)
  }

  it('maps every node id to its label, in file order, a node without one to undefined', () => {
    const doc = { nodes: [{ id: 'pool', data: { label: 'Pool' } }, { id: 'gate', data: {} }, { id: 'bare' }] }
    expect([...canonicalLabels(read(doc))]).toEqual([
      ['pool', 'Pool'],
      ['gate', undefined],
      ['bare', undefined],
    ])
  })
  it('keeps the last label when two nodes share an id', () => {
    const doc = { nodes: [{ id: 'x', data: { label: 'First' } }, { id: 'x', data: { label: 'Second' } }] }
    expect([...canonicalLabels(read(doc))]).toEqual([['x', 'Second']])
  })
  it('reads an absent `frames`, `timetables` or `phases` as an empty list, and keeps present ones', () => {
    expect(read({ nodes: [] })).toEqual({ nodes: [], frames: [], timetables: [], phases: [] })
    const doc = { nodes: [{ id: 'n' }], frames: [{ id: 'f' }], timetables: [{ id: 't' }], phases: [{ id: 'p' }] }
    expect(read(doc)).toEqual(doc)
  })
  it('refuses, by file and reason, every example it cannot read', () => {
    const cases = [
      [undefined, 'there is no such file'],
      ['', 'it is not valid JSON: '],
      ['{', 'it is not valid JSON: '],
      ['[]', 'it is not a JSON object'],
      ['null', 'it is not a JSON object'],
      ['{}', 'it has no `nodes` list'],
      ['{"nodes": {}}', '`nodes` is not a list'],
      ['{"nodes": null}', '`nodes` is not a list'],
      ['{"nodes": [null]}', '`nodes[0]` is not an object'],
      ['{"nodes": [{"id": "a"}, []]}', '`nodes[1]` is not an object'],
      ['{"nodes": [{"data": {"label": "No id"}}]}', '`nodes[0]` has no non-empty string `id`'],
      ['{"nodes": [{"id": "a"}, {"id": 7}]}', '`nodes[1]` has no non-empty string `id`'],
      ['{"nodes": [{"id": ""}]}', '`nodes[0]` has no non-empty string `id`'],
      ['{"nodes": [{"id": null}]}', '`nodes[0]` has no non-empty string `id`'],
      ['{"nodes": [], "frames": {}}', '`frames` is not a list'],
      ['{"nodes": [], "frames": null}', '`frames` is not a list'],
      ['{"nodes": [], "frames": [null]}', '`frames[0]` is not an object'],
      ['{"nodes": [], "timetables": {}}', '`timetables` is not a list'],
      ['{"nodes": [], "timetables": ["t"]}', '`timetables[0]` is not an object'],
      ['{"nodes": [], "phases": {}}', '`phases` is not a list'],
      ['{"nodes": [], "phases": [1]}', '`phases[0]` is not an object'],
    ]
    for (const [text, reason] of cases) {
      expect(refusal(text), String(text)).toContain(`examples/t.json does not read (${reason}`)
    }
  })
  it('reads the real desalination example as the two scripts did', () => {
    const root = resolve(import.meta.dirname, '..')
    const doc = JSON.parse(readFileSync(resolve(root, 'examples/desalination.json'), 'utf8'))
    const labels = canonicalLabels(readTemplateExample(root, 'desalination'))
    expect(labels.size).toBe(doc.nodes.length)
    expect(labels.get(doc.nodes[0].id)).toBe(doc.nodes[0].data.label)
  })
})
