// Issue #789 (diagnostic) - run in each e2e shard job after the tests: reads the network logs the job's browsers
// wrote (`net-log-<pid>-<time>.json` in <logDir>, see playwright.config.ts) and writes the WebSocket connect attempts
// and the failed TCP connects as JSON lines to <outFile>. Only that file is uploaded; the logs themselves hold every
// URL of the job and stay on the runner. What a line may hold is decided in net-log-connects.mjs (`checkRecord`): a
// record that does not pass is not written, only counted.
//
// The job log gets the sizes (each log, all of them, the disk they are on) and the WebSocket requests that failed.
//   node scripts/e2e-net-log-extract.mjs <logDir> <outFile>
import { createReadStream, existsSync, readdirSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { checkRecord, createExtractor, fileLabel } from './net-log-connects.mjs'

const [logDir, outFile] = process.argv.slice(2)
if (!logDir || !outFile) {
  console.error('usage: node scripts/e2e-net-log-extract.mjs <logDir> <outFile>')
  process.exit(2)
}

const started = Date.now()
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
const out = []
let rejected = 0
const keep = (record) => {
  if (checkRecord(record).length === 0) out.push(JSON.stringify(record))
  else rejected++
}

const names = existsSync(logDir) ? readdirSync(logDir).filter((n) => fileLabel(n) !== 'other').sort() : []
if (names.length === 0) console.log(`no network log in the folder (${existsSync(logDir) ? 'it is empty' : 'it does not exist'})`)
let total = 0
for (const name of names) {
  const path = join(logDir, name)
  const fileStarted = Date.now()
  const bytes = statSync(path).size
  total += bytes
  const extractor = createExtractor(name)
  let failure = null
  try {
    for await (const line of createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })) extractor.line(line)
  } catch (e) {
    // what was read up to here is still written
    failure = e instanceof Error ? e.name : 'error'
  }
  const { records, summary, constantsRead } = extractor.finish()
  const before = rejected
  for (const record of records) keep(record)
  const done = { ...summary, bytes, rejected: rejected - before, extractMs: Date.now() - fileStarted }
  keep(done)
  console.log(
    `${name}: ${mb(bytes)}, ${done.lines} events, ${done.websocketRequests} WebSocket requests (${done.websocketFailed} failed), ` +
      `${done.connects} TCP connects (${done.connectsFailed} failed), ${done.unreadable} unreadable lines, ${done.rejected} records not written, ${done.extractMs} ms` +
      `${constantsRead ? '' : ' - NO constants read'}${failure ? ` - stopped early (${failure})` : ''}`,
  )
  for (const record of records) {
    if (record.kind !== 'ws' || record.result === 'ok' || checkRecord(record).length !== 0) continue
    const attempts = record.attempts.map((a) => `${a.address} +${a.startMs} ms, ${a.ms ?? '?'} ms, os ${a.osError ?? '-'}, ${a.netError ?? 'ok'}`).join(' | ')
    console.log(`  WebSocket request failed: ${new Date(record.t).toISOString()} port ${record.port ?? '-'}, ${record.ms ?? '?'} ms, ${record.result ?? 'no end'}; attempts: ${attempts || 'none recorded'}`)
  }
}

let disk = { free: null, size: null }
try {
  const s = statfsSync(existsSync(logDir) ? logDir : '.')
  disk = { free: Number(s.bavail) * Number(s.bsize), size: Number(s.blocks) * Number(s.bsize) }
} catch {
  disk = { free: null, size: null }
}
keep({ kind: 'run', files: names.length, bytes: total, diskFreeBytes: disk.free, diskSizeBytes: disk.size, extractMs: Date.now() - started })
writeFileSync(outFile, out.length ? out.join('\n') + '\n' : '')
console.log(
  `network logs: ${names.length} file(s), ${mb(total)} in all; disk free after the tests ${disk.free === null ? 'unknown' : mb(disk.free)} of ${disk.size === null ? 'unknown' : mb(disk.size)}; ` +
    `extract: ${out.length} lines, ${rejected} records not written, ${Date.now() - started} ms`,
)
