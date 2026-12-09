import { describe, expect, it } from 'vitest'
import { decodeUploadedText, readUploadedText } from './readUploadedText'

// #830 — the bytes decide; nothing is guessed. The legacy bytes are written out by hand (as Excel's plain "CSV"
// writes them on a Korean, Japanese or Western system), so no encoder is involved.
const bytes = (...b: number[]) => new Uint8Array(b)
const utf8 = (s: string) => new TextEncoder().encode(s)
const utf16le = (s: string) => {
  const out = new Uint8Array(s.length * 2)
  for (let i = 0; i < s.length; i++) {
    out[2 * i] = s.charCodeAt(i) & 0xff
    out[2 * i + 1] = s.charCodeAt(i) >> 8
  }
  return out
}
const utf16be = (s: string) => {
  const le = utf16le(s)
  for (let i = 0; i < le.length; i += 2) [le[i], le[i + 1]] = [le[i + 1], le[i]]
  return le
}
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]))
const TEXT = 'item_key,display_name,weight\nitm_a,불꽃검,10\n'

describe('decodeUploadedText (#830)', () => {
  it('reads UTF-8 with no mark, as before', () => {
    expect(decodeUploadedText(utf8(TEXT))).toEqual({ ok: true, text: TEXT })
  })
  it('reads UTF-8 with a mark (Excel "CSV UTF-8"), and the mark is not in the text', () => {
    expect(decodeUploadedText(join(bytes(0xef, 0xbb, 0xbf), utf8(TEXT)))).toEqual({ ok: true, text: TEXT })
  })
  it('reads UTF-16LE and UTF-16BE with a mark (Excel "Unicode Text" writes LE), without the mark', () => {
    const tsv = TEXT.replace(/,/g, '\t')
    expect(decodeUploadedText(join(bytes(0xff, 0xfe), utf16le(tsv)))).toEqual({ ok: true, text: tsv })
    expect(decodeUploadedText(join(bytes(0xfe, 0xff), utf16be(tsv)))).toEqual({ ok: true, text: tsv })
  })
  it('reads an ASCII-only file and an empty file', () => {
    expect(decodeUploadedText(utf8('a,b\n1,2'))).toEqual({ ok: true, text: 'a,b\n1,2' })
    expect(decodeUploadedText(bytes())).toEqual({ ok: true, text: '' })
  })
  it('refuses CP949 (Korean Excel "CSV"): "불꽃검" is ba d2 b2 c9 b0 cb', () => {
    expect(decodeUploadedText(join(utf8('itm_a,'), bytes(0xba, 0xd2, 0xb2, 0xc9, 0xb0, 0xcb), utf8(',10')))).toEqual({ ok: false, problem: 'encoding' })
  })
  it('refuses Shift_JIS (Japanese Excel "CSV"): "剣" is 8c 95', () => {
    expect(decodeUploadedText(join(utf8('itm_a,'), bytes(0x8c, 0x95), utf8(',10')))).toEqual({ ok: false, problem: 'encoding' })
  })
  it('refuses Windows-1252 (Western Excel "CSV"): "Café" ends in e9', () => {
    expect(decodeUploadedText(join(utf8('itm_a,Caf'), bytes(0xe9), utf8(',10')))).toEqual({ ok: false, problem: 'encoding' })
  })
  it('refuses one bad byte anywhere, even after many good ones: nothing is partly used', () => {
    expect(decodeUploadedText(join(utf8('a,b\n'.repeat(5000)), bytes(0xff)))).toEqual({ ok: false, problem: 'encoding' })
  })
  it('refuses UTF-16 with no mark (valid UTF-8, but a NUL in every other place)', () => {
    expect(decodeUploadedText(utf16le('a,b\n1,2'))).toEqual({ ok: false, problem: 'encoding' })
  })
  it('refuses a broken UTF-16 after a mark (a lone surrogate)', () => {
    expect(decodeUploadedText(join(bytes(0xff, 0xfe), bytes(0x00, 0xd8, 0x41, 0x00)))).toEqual({ ok: false, problem: 'encoding' })
  })
})

describe('readUploadedText (#830)', () => {
  it('reads a Blob through the same rule', async () => {
    expect(await readUploadedText(new Blob([utf8(TEXT)]))).toEqual({ ok: true, text: TEXT })
    expect(await readUploadedText(new Blob([bytes(0xba, 0xd2)]))).toEqual({ ok: false, problem: 'encoding' })
  })
  it('a read the browser refuses is `read`, never a rejection (#423)', async () => {
    const refusing = { arrayBuffer: () => Promise.reject(new DOMException('no', 'NotReadableError')) } as unknown as Blob
    expect(await readUploadedText(refusing)).toEqual({ ok: false, problem: 'read' })
  })
})
