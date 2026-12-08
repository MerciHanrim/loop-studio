import { beforeEach, describe, expect, it } from 'vitest'
import { overLimitDocText, parameterId, parameterName, tableId, tableName } from '../../test/over-limit.fixture'
import { FSI, PDI } from '../i18n/bidiIsolate'
import { deserialize, overLimitOfText } from '../model/serialize'
import { encodeShareText } from '../model/share'
import { OVER_LIMIT_NAMES_SHOWN, overLimitPrompt } from '../ui/overLimitPrompt'
import { useDataImportStore } from './dataImportStore'
import { useGraphStore } from './graphStore'
import { openConfirmed, replacePrompt } from './shareApply'
import { consumeShareLink } from './shareLink'

// issue #823 — a share link whose document holds more imported tables than a
// document keeps. It used to open with the first 64 and no word about the rest.
// Now it is asked about first, with the count and the names, and Cancel opens
// nothing. Node env, as `shareLink.test.ts`: `hash` / `confirm` are injected.

const iso = (s: string) => FSI + s + PDI
const nodeIds = () => useGraphStore.getState().nodes.map((n) => n.id).sort()

beforeEach(() => {
  // a document of the person's own; `newGraph` also clears `pristineSample`
  useGraphStore.getState().newGraph()
  useGraphStore.getState().addNodeAt('gate', { x: 10, y: 10 })
})

describe('the question about a document past the table limit (#823)', () => {
  it('says the count, each table left out and each Parameter made from one, by name', () => {
    const text = overLimitPrompt(overLimitOfText(overLimitDocText(66, [1, 65, 66]))!, 'link')
    const lines = text.split('\n')
    expect(lines[0]).toContain('66')
    expect(lines[0]).toContain('64')
    expect(lines).toContain('Tables that would be left out: 2')
    expect(lines).toContain(`- ${iso(tableName(65))}`)
    expect(lines).toContain(`- ${iso(tableName(66))}`)
    expect(lines).toContain('Parameters made from those tables: 2')
    expect(lines).toContain(`- ${iso(parameterName(65))}`)
    expect(lines).toContain(`- ${iso(parameterName(66))}`)
    expect(text).not.toContain(parameterName(1)) // its table is read
    expect(lines.at(-1)).toMatch(/keep referring to a table that is not in the diagram/)
  })

  it('a file is called a file and a link a link', () => {
    const over = overLimitOfText(overLimitDocText(65))!
    expect(overLimitPrompt(over, 'file').split('\n')[0]).toMatch(/^This file holds 65 imported tables/)
    expect(overLimitPrompt(over, 'link').split('\n')[0]).toMatch(/^This shared diagram holds 65 imported tables/)
  })

  it('no Parameter made from those tables: the count is 0 and nothing is said about Parameters that stay', () => {
    const text = overLimitPrompt(overLimitOfText(overLimitDocText(65, [1]))!, 'file')
    expect(text.split('\n')).toContain('Parameters made from those tables: 0')
    expect(text).not.toMatch(/keep referring/)
  })

  it('a long list names the first few and counts the rest', () => {
    const count = 64 + OVER_LIMIT_NAMES_SHOWN + 5
    const lines = overLimitPrompt(overLimitOfText(overLimitDocText(count, []))!, 'file').split('\n')
    expect(lines).toContain(`Tables that would be left out: ${OVER_LIMIT_NAMES_SHOWN + 5}`)
    expect(lines.filter((l) => l.startsWith('- '))).toHaveLength(OVER_LIMIT_NAMES_SHOWN)
    expect(lines).toContain('… and 5 more')
  })

  it('a table with no name is named by its id', () => {
    const doc = JSON.parse(overLimitDocText(65)) as { dataImports: { label: string }[] }
    doc.dataImports[64].label = ''
    expect(overLimitPrompt(overLimitOfText(JSON.stringify(doc))!, 'file').split('\n')).toContain(`- ${iso(tableId(65))}`)
  })

  // review of #823 — a table that stays and refers to one left out
  it('a table that stays and refers to one left out: each column is a line with the table, the column and the table left out, then what follows from it', () => {
    const refs = [
      { from: 64, header: 'customer', to: 65, value: 'a' },
      { from: 64, header: 'payer', to: 65 },
      { from: 2, header: 'parent', to: 1, value: 'a' }, // both stay: not said
    ]
    const text = overLimitPrompt(overLimitOfText(overLimitDocText(65, [65], refs))!, 'file')
    const lines = text.split('\n')
    const head = lines.indexOf('References from tables that stay to a table left out: 2')
    expect(head).toBeGreaterThan(lines.indexOf('Parameters made from those tables: 1'))
    expect(lines.slice(head + 1, head + 3)).toEqual([
      `- ${iso(tableName(64))}, column ${iso('customer')}: refers to ${iso(tableName(65))}`,
      `- ${iso(tableName(64))}, column ${iso('payer')}: refers to ${iso(tableName(65))}`,
    ])
    expect(text).not.toContain('parent')
    expect(lines.at(-1)).toBe(
      'These tables stay as they are. While a row still refers to the missing table, a refresh of the table is refused. A refresh that changes those references can change the labels that were made automatically.',
    )
  })

  it('no such column: nothing is said about references', () => {
    const text = overLimitPrompt(overLimitOfText(overLimitDocText(65, [65], [{ from: 2, header: 'parent', to: 1, value: 'a' }]))!, 'file')
    expect(text).not.toMatch(/References from tables/)
    expect(text).not.toMatch(/These tables stay as they are/)
  })

  it('a long list of references names the first few and counts the rest; a table with no name is named by its id', () => {
    const refs = Array.from({ length: OVER_LIMIT_NAMES_SHOWN + 2 }, (_, k) => ({ from: k + 1, header: `ref${k + 1}`, to: 65 }))
    const doc = JSON.parse(overLimitDocText(65, [], refs)) as { dataImports: { label: string }[] }
    doc.dataImports[0].label = ''
    doc.dataImports[64].label = ''
    const lines = overLimitPrompt(overLimitOfText(JSON.stringify(doc))!, 'file').split('\n')
    const head = lines.indexOf(`References from tables that stay to a table left out: ${OVER_LIMIT_NAMES_SHOWN + 2}`)
    expect(lines[head + 1]).toBe(`- ${iso(tableId(1))}, column ${iso('ref1')}: refers to ${iso(tableId(65))}`)
    expect(lines.slice(head + 1).filter((l) => l.startsWith('- '))).toHaveLength(OVER_LIMIT_NAMES_SHOWN)
    expect(lines[head + 1 + OVER_LIMIT_NAMES_SHOWN]).toBe('… and 2 more')
  })
})

describe('the questions before a shared document opens, in order (#823)', () => {
  it('past the limit: asked about first; No there opens nothing and the replace question is not asked', () => {
    const asked: string[] = []
    const ok = openConfirmed(deserialize(overLimitDocText(65)), (m) => {
      asked.push(m)
      return false
    })
    expect(ok).toBe(false)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain(tableName(65))
  })

  it('past the limit, Yes: then the replace question, as for any shared document', () => {
    const asked: string[] = []
    const ok = openConfirmed(deserialize(overLimitDocText(65)), (m) => {
      asked.push(m)
      return true
    })
    expect(ok).toBe(true)
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain(tableName(65))
    expect(asked[1]).toBe(replacePrompt())
  })

  it('past the limit over the untouched sample: still asked about, once', () => {
    useGraphStore.setState({ pristineSample: true })
    const asked: string[] = []
    expect(openConfirmed(deserialize(overLimitDocText(65)), (m) => (asked.push(m), true))).toBe(true)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain(tableName(65))
  })

  it('inside the limit: the replace question alone, as before', () => {
    const asked: string[] = []
    expect(openConfirmed(deserialize(overLimitDocText(64)), (m) => (asked.push(m), true))).toBe(true)
    expect(asked).toEqual([replacePrompt()])
  })
})

describe('a share link past the table limit (#823)', () => {
  const hashOf = async (text: string) => `#g1=${(await encodeShareText(text)).payload}`

  it('No to the question: nothing is opened, the document and its tables stay', async () => {
    const before = nodeIds()
    const asked: string[] = []
    const out = await consumeShareLink({ hash: await hashOf(overLimitDocText(65)), stripFragment: () => {}, confirm: (m) => (asked.push(m), false) })
    expect(out).toEqual({ kind: 'cancelled' })
    expect(asked).toHaveLength(1)
    expect(nodeIds()).toEqual(before)
    expect(useDataImportStore.getState().tables).toEqual([])
  })

  it('Yes to both: it opens with the first 64 tables, and the Parameter of the 65th keeps its fields', async () => {
    const out = await consumeShareLink({ hash: await hashOf(overLimitDocText(65)), stripFragment: () => {}, confirm: () => true })
    expect(out).toEqual({ kind: 'loaded' })
    expect(useDataImportStore.getState().tables).toHaveLength(64)
    const p = useGraphStore.getState().nodes.find((n) => n.id === parameterId(65))!
    expect(p.data).toMatchObject({ value: 65, sourceTableId: tableId(65), sourceKey: 'a', sourceColumnId: 'srccol_n' })
  })
})
