import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { canonicalLabels } from './template-source.mjs'
import { enclosingOf } from './ts-source.mjs'

// #635 part 2 — `enclosingOf` (check-icu-arguments, check-isolate-arguments)
// and `canonicalLabels` (check-template-labels, gen-known-labels) were copied
// into two scripts each. They now live in one module each; these tests pin the
// behaviour the copies had, which the move keeps.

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

describe('#635 — canonicalLabels: a Template example’s labels', () => {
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

  it('maps every node id to its label, in file order, a node without one to undefined', () => {
    const doc = { nodes: [{ id: 'pool', data: { label: 'Pool' } }, { id: 'gate', data: {} }, { id: 'bare' }] }
    expect([...canonicalLabels(rootWith('t', JSON.stringify(doc)), 't')]).toEqual([
      ['pool', 'Pool'],
      ['gate', undefined],
      ['bare', undefined],
    ])
  })
  it('keeps the last label when two nodes share an id', () => {
    const doc = { nodes: [{ id: 'x', data: { label: 'First' } }, { id: 'x', data: { label: 'Second' } }] }
    expect([...canonicalLabels(rootWith('t', JSON.stringify(doc)), 't')]).toEqual([['x', 'Second']])
  })
  it('gives an EMPTY Map, without throwing, for no file, a file that is not JSON and a file without nodes', () => {
    expect(canonicalLabels(rootWith('t', undefined), 't').size).toBe(0)
    expect(canonicalLabels(rootWith('t', '{'), 't').size).toBe(0)
    expect(canonicalLabels(rootWith('t', '{"edges": []}'), 't').size).toBe(0)
  })
  it('reads the real desalination example as the two scripts did', () => {
    const root = resolve(import.meta.dirname, '..')
    const doc = JSON.parse(readFileSync(resolve(root, 'examples/desalination.json'), 'utf8'))
    const labels = canonicalLabels(root, 'desalination')
    expect(labels.size).toBe(doc.nodes.length)
    expect(labels.get(doc.nodes[0].id)).toBe(doc.nodes[0].data.label)
  })
})
