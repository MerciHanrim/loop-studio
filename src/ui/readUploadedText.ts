// #830 — the one way an uploaded CSV/TSV (the import wizard, the refresh wizard, the timetable dialog) becomes text.
//
// `Blob.text()` is not used: it is specified as a UTF-8 read, so a file in another encoding (Excel's plain "CSV" on
// most systems writes the system's legacy code page, e.g. CP949, Shift_JIS, Windows-1252) came through with
// replacement characters and look-alike letters, and was stored that way with no word. (Chromium's `Blob.text()`
// also reads a UTF-16 byte-order mark, which the specification does not ask for; nothing here relies on that.)
//
// So the bytes decide, and nothing is guessed:
// - a byte-order mark says the encoding: UTF-8, UTF-16LE or UTF-16BE (Excel's "Unicode Text" writes UTF-16LE with one);
// - with no mark, the bytes must be valid UTF-8 (a strict read: one invalid sequence refuses the whole file);
// - a text with a NUL character is refused too (UTF-16 without a mark reads as valid UTF-8 with a NUL in every other place).
// A refused file is never partly used: the caller keeps what it had and says why, with how to save the file as
// "CSV UTF-8" or paste it instead. Reading a legacy encoding the person picks is a separate improvement.

export type UploadProblem = 'read' | 'encoding'
export type UploadedText = { ok: true; text: string } | { ok: false; problem: UploadProblem }

function strict(label: string, bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/** The text of an uploaded file's bytes, or `encoding` when they are not UTF-8 / BOM-marked UTF-16. Pure. */
export function decodeUploadedText(bytes: Uint8Array): UploadedText {
  let text: string | null
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) text = strict('utf-8', bytes.subarray(3))
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) text = strict('utf-16le', bytes.subarray(2))
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = strict('utf-16be', bytes.subarray(2))
  else text = strict('utf-8', bytes)
  if (text === null || text.includes('\u0000')) return { ok: false, problem: 'encoding' }
  return { ok: true, text }
}

/** Reads a chosen file; `read` when the browser refuses to read it (#423, #615), `encoding` as above. Never rejects. */
export async function readUploadedText(file: Blob): Promise<UploadedText> {
  let buffer: ArrayBuffer
  try {
    buffer = await file.arrayBuffer()
  } catch {
    return { ok: false, problem: 'read' }
  }
  return decodeUploadedText(new Uint8Array(buffer))
}
