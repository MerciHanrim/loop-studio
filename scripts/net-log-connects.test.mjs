import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkRecord, createExtractor, fileLabel, loopbackAddress } from './net-log-connects.mjs'

// Issue #789 (third diagnostic) - what is kept of Chromium's network log: kinds, numbers, booleans, error names and
// literal loopback addresses. Every log below carries text that must never reach the output: a token, a path, a
// host name, an address that is not loopback. The last block reads the CI workflow: the folder of the raw logs is
// not among the uploads.

// ── a log as Chromium writes it: a constants object, then one event per line with its keys in alphabetical order ──
const T = {
  REQUEST_ALIVE: 2,
  URL_REQUEST_START_JOB: 100,
  HTTP_STREAM_JOB_CONTROLLER_BOUND: 150,
  HTTP_STREAM_REQUEST_STARTED_JOB: 151,
  SOCKET_POOL_BOUND_TO_CONNECT_JOB: 60,
  TRANSPORT_CONNECT_JOB_CONNECT_ATTEMPT: 61,
  TRANSPORT_CONNECT_JOB_IPV6_FALLBACK: 62,
  HOST_RESOLVER_MANAGER_IPV6_REACHABILITY_CHECK: 63,
  TCP_CONNECT: 30,
  TCP_CONNECT_ATTEMPT: 31,
  SOCKET_BYTES_RECEIVED: 40,
  HTTP_TRANSACTION_READ_BODY: 41,
}
const S = { URL_REQUEST: 1, TRANSPORT_CONNECT_JOB: 6, SOCKET: 10, HTTP_STREAM_JOB: 17, HTTP_STREAM_JOB_CONTROLLER: 32 }
const BEGIN = 1
const END = 2
const NONE = 0
const OFFSET = 1_796_692_655_000
const HEAD = [
  `{"constants":{"logEventTypes":${JSON.stringify(T)},"logSourceType":${JSON.stringify(S)},"netError":{"ERR_CONNECTION_REFUSED":-102,"ERR_ADDRESS_UNREACHABLE":-109,"odd name?token=abc123":-7},"timeTickOffset":"${OFFSET}"},`,
  '"events": [',
]
const event = (source, type, phase, time, params) =>
  `{${params ? `"params":${JSON.stringify(params)},` : ''}"phase":${phase},"source":{"id":${source[0]},"start_time":"0","type":${source[1]}},"time":"${time}","type":${type}},`
const dep = (id, type) => ({ source_dependency: { id, type } })

/** one WebSocket request and the connect made for it; ids `base` … `base + 5` */
function websocket(base, time, url, attempts, { fallbackAt, verdict, ipv6 = false } = {}) {
  const request = [base, S.URL_REQUEST]
  const controller = [base + 1, S.HTTP_STREAM_JOB_CONTROLLER]
  const job = [base + 2, S.HTTP_STREAM_JOB]
  const connect = [base + 3, S.TRANSPORT_CONNECT_JOB]
  const lines = [
    event(request, T.REQUEST_ALIVE, BEGIN, time, { priority: 'LOWEST', url }),
    event(request, T.URL_REQUEST_START_JOB, BEGIN, time, { initiator: 'http://localhost:5173', method: 'GET', url }),
    event(request, T.HTTP_STREAM_JOB_CONTROLLER_BOUND, NONE, time, dep(controller[0], controller[1])),
    event(controller, T.HTTP_STREAM_REQUEST_STARTED_JOB, NONE, time, dep(job[0], job[1])),
    event(connect, T.HOST_RESOLVER_MANAGER_IPV6_REACHABILITY_CHECK, NONE, time, { cached: true, ipv6_available: ipv6 }),
  ]
  attempts.forEach((a, i) => {
    const socket = [base + 4 + i, S.SOCKET]
    if (i === 1 && fallbackAt !== undefined) lines.push(event(connect, T.TRANSPORT_CONNECT_JOB_IPV6_FALLBACK, NONE, time + fallbackAt))
    lines.push(event(connect, T.TRANSPORT_CONNECT_JOB_CONNECT_ATTEMPT, NONE, time + a.at, { address: a.address, ...dep(socket[0], socket[1]) }))
    lines.push(event(socket, T.TCP_CONNECT, BEGIN, time + a.at, { address_list: [a.address], aliases: ['dev.example.com'] }))
    lines.push(event(socket, T.TCP_CONNECT_ATTEMPT, BEGIN, time + a.at, { address: a.address }))
    if (i === 0) lines.push(event(job, T.SOCKET_POOL_BOUND_TO_CONNECT_JOB, NONE, time + a.at, dep(connect[0], connect[1])))
  })
  for (const [i, a] of attempts.entries()) {
    if (a.ms === undefined) continue
    const socket = [base + 4 + i, S.SOCKET]
    lines.push(event(socket, T.TCP_CONNECT_ATTEMPT, END, time + a.at + a.ms, a.os === undefined ? undefined : { os_error: a.os }))
    lines.push(event(socket, T.TCP_CONNECT, END, time + a.at + a.ms, a.net === undefined ? { local_address: '[::1]:51234', remote_address: a.address } : { net_error: a.net }))
    lines.push(event(socket, T.SOCKET_BYTES_RECEIVED, NONE, time + a.at + a.ms, { byte_count: 129, bytes: 'U0VDUkVU' }))
  }
  if (verdict !== undefined) lines.push(event(request, T.URL_REQUEST_START_JOB, END, time + verdict.at, verdict.net === undefined ? undefined : { net_error: verdict.net }))
  return lines
}

const HMR = 'ws://localhost:5173/?token=abc123SECRET'
const REFUSED = websocket(100, 1000, HMR, [
  { address: '[::1]:5173', at: 0, ms: 2013, os: 10061, net: -102 },
  { address: '127.0.0.1:5173', at: 302, ms: 2018, os: 10061, net: -102 },
], { fallbackAt: 302, verdict: { at: 2320, net: -102 } })
const ACCEPTED = websocket(200, 4000, HMR, [{ address: '[::1]:5173', at: 1, ms: 1 }], { verdict: { at: 9 } })
// a module request: a URL_REQUEST that is not a WebSocket, its body, and a connect of its own to another machine
const MODULE = [
  event([300, S.URL_REQUEST], T.REQUEST_ALIVE, BEGIN, 5000, { url: 'http://localhost:5173/src/SECRET/main.tsx?v=abc123' }),
  event([300, S.URL_REQUEST], T.HTTP_TRANSACTION_READ_BODY, NONE, 5001, { byte_count: 10 }),
  event([301, S.TRANSPORT_CONNECT_JOB], T.TRANSPORT_CONNECT_JOB_CONNECT_ATTEMPT, NONE, 5002, { address: '203.0.113.7:443', ...dep(302, S.SOCKET) }),
  event([302, S.SOCKET], T.TCP_CONNECT_ATTEMPT, BEGIN, 5002, { address: '203.0.113.7:443' }),
  event([302, S.SOCKET], T.TCP_CONNECT_ATTEMPT, END, 5500, { os_error: 10065 }),
  event([302, S.SOCKET], T.TCP_CONNECT, END, 5500, { net_error: -109 }),
]
const NAME = 'net-log-9420-1796692655728.json'

function extract(lines, name = NAME) {
  const extractor = createExtractor(name)
  for (const line of lines) extractor.line(line)
  return extractor.finish()
}
const SECRETS = ['SECRET', 'abc123', 'token=', 'ws:', 'http', 'localhost', 'example', '203.0.113', '/src', 'main.tsx', 'U0VDUkVU', '?']
const leaks = (value) => SECRETS.filter((s) => JSON.stringify(value).includes(s))

describe('loopbackAddress and fileLabel', () => {
  it('keeps a literal loopback address with its port', () => {
    expect(loopbackAddress('[::1]:5173')).toBe('[::1]:5173')
    expect(loopbackAddress('127.0.0.1:5173')).toBe('127.0.0.1:5173')
  })
  it('writes every other address, and anything that is not an address, as `other`', () => {
    for (const a of ['203.0.113.7:443', '10.0.0.5:5173', '192.168.1.20:5173', '[2001:db8::1]:443', '[fe80::1%eth0]:5173', 'localhost:5173', 'dev.example.com:443', '127.0.0.1', '127.0.0.1:5173/?token=abc123', ' [::1]:5173', '', undefined, null, 5173, {}]) {
      expect(loopbackAddress(a)).toBe('other')
    }
  })
  it('keeps the name of a log this run made, and no other file name', () => {
    expect(fileLabel(NAME)).toBe(NAME)
    for (const n of ['C:/Users/someone/net-log-1-2.json', 'net-log-1-2.json.bak', 'net-log-SECRET.json', '../net-log-1-2.json', undefined]) expect(fileLabel(n)).toBe('other')
  })
})

describe('createExtractor', () => {
  it('a refused WebSocket request: each attempt with its address, time and errors, and when the second family started', () => {
    const { records, summary } = extract([...HEAD, ...REFUSED])
    expect(records.filter((r) => r.kind === 'ws')).toEqual([
      {
        kind: 'ws',
        file: NAME,
        t: OFFSET + 1000,
        ms: 2320,
        result: 'ERR_CONNECTION_REFUSED',
        token: true,
        port: 5173,
        ipv6Available: false,
        fallbackMs: 302,
        attempts: [
          { address: '[::1]:5173', startMs: 0, ms: 2013, osError: 10061, netError: 'ERR_CONNECTION_REFUSED' },
          { address: '127.0.0.1:5173', startMs: 302, ms: 2018, osError: 10061, netError: 'ERR_CONNECTION_REFUSED' },
        ],
      },
    ])
    expect(records.filter((r) => r.kind === 'connect-failed').map((r) => [r.address, r.t - OFFSET, r.ms, r.osError, r.netError])).toEqual([
      ['[::1]:5173', 1000, 2013, 10061, 'ERR_CONNECTION_REFUSED'],
      ['127.0.0.1:5173', 1302, 2018, 10061, 'ERR_CONNECTION_REFUSED'],
    ])
    expect(summary).toEqual({ kind: 'summary', file: NAME, lines: REFUSED.length, unreadable: 0, websocketRequests: 1, websocketFailed: 1, connects: 2, connectsFailed: 2 })
  })

  it('an accepted WebSocket request: one attempt, no error, and no failed connect', () => {
    const { records, summary } = extract([...HEAD, ...ACCEPTED])
    expect(records).toEqual([
      { kind: 'ws', file: NAME, t: OFFSET + 4000, ms: 9, result: 'ok', token: true, port: 5173, ipv6Available: false, fallbackMs: null, attempts: [{ address: '[::1]:5173', startMs: 1, ms: 1, osError: null, netError: null }] },
    ])
    expect(summary.websocketFailed).toBe(0)
    expect(summary.connectsFailed).toBe(0)
  })

  it('a request that is not a WebSocket leaves no record; its failed connect to another machine is kept as `other`', () => {
    const { records, summary } = extract([...HEAD, ...MODULE])
    expect(records).toEqual([{ kind: 'connect-failed', file: NAME, t: OFFSET + 5002, address: 'other', ms: 498, osError: 10065, netError: 'ERR_ADDRESS_UNREACHABLE' }])
    expect(summary.websocketRequests).toBe(0)
  })

  it('a WebSocket request to another machine: counted, with its attempt as `other` and nothing of its URL', () => {
    const lines = websocket(400, 7000, 'wss://dev.example.com:8443/SECRET/socket?token=abc123', [{ address: '203.0.113.7:8443', at: 0, ms: 40, os: 10060, net: -7 }], { verdict: { at: 41, net: -7 } })
    const { records } = extract([...HEAD, ...lines])
    const ws = records.find((r) => r.kind === 'ws')
    // -7's name in this log's table is not an error name: the number is kept, not the text
    expect(ws).toMatchObject({ result: -7, token: true, port: 8443, attempts: [{ address: 'other', startMs: 0, ms: 40, osError: 10060, netError: -7 }] })
    expect(leaks(records)).toEqual([])
  })

  it('a request that never ended (the page closed first): no verdict, the attempt still named', () => {
    const lines = websocket(500, 9000, HMR, [{ address: '[::1]:5173', at: 0 }])
    const { records, summary } = extract([...HEAD, ...lines])
    expect(records).toEqual([
      { kind: 'ws', file: NAME, t: OFFSET + 9000, ms: null, result: null, token: true, port: 5173, ipv6Available: false, fallbackMs: null, attempts: [{ address: '[::1]:5173', startMs: 0, ms: null, osError: null, netError: null }] },
    ])
    // "failed" counts every request that did not end `ok`
    expect(summary.websocketFailed).toBe(1)
    expect(summary.connectsFailed).toBe(0)
  })

  it('nothing of the URLs, tokens, paths, host names or bytes of a log reaches the output', () => {
    const { records, summary } = extract([...HEAD, ...REFUSED, ...ACCEPTED, ...MODULE])
    // two WebSocket requests, the refused one's two connects, the module's one
    expect(records.map((r) => r.kind)).toEqual(['ws', 'ws', 'connect-failed', 'connect-failed', 'connect-failed'])
    expect(leaks(records)).toEqual([])
    expect(leaks(summary)).toEqual([])
  })

  it('a log the browser did not finish, a broken line and an event in another key order still read', () => {
    const cut = REFUSED.at(-1).slice(0, 25)
    const reordered = `{"type":${T.TCP_CONNECT_ATTEMPT},"time":"8000","source":{"type":${S.SOCKET},"id":900,"start_time":"0"},"phase":${BEGIN},"params":{"address":"127.0.0.1:5173"}},`
    const closed = `{"type":${T.TCP_CONNECT},"time":"8300","source":{"type":${S.SOCKET},"id":900,"start_time":"0"},"phase":${END},"params":{"net_error":-102}},`
    const { records, summary, constantsRead } = extract([...HEAD, ...REFUSED.slice(0, -1), cut, '{"not":"an event"},', reordered, closed])
    expect(constantsRead).toBe(true)
    expect(summary.unreadable).toBe(2)
    expect(records.find((r) => r.kind === 'ws')).toMatchObject({ ms: null, result: null, fallbackMs: 302 })
    expect(records.filter((r) => r.kind === 'connect-failed').map((r) => r.address)).toEqual(['[::1]:5173', '127.0.0.1:5173', '127.0.0.1:5173'])
  })

  it('a file that is not a network log gives no record and says that no constants were read', () => {
    const { records, summary, constantsRead } = extract(['<html>', 'ws://localhost:5173/?token=abc123'], 'C:/Users/someone/notes.json')
    expect(constantsRead).toBe(false)
    expect(records).toEqual([])
    expect(summary).toEqual({ kind: 'summary', file: 'other', lines: 0, unreadable: 0, websocketRequests: 0, websocketFailed: 0, connects: 0, connectsFailed: 0 })
  })
})

describe('checkRecord: the rule every written line has to pass', () => {
  const { records, summary } = extract([...HEAD, ...REFUSED, ...ACCEPTED, ...MODULE])
  const fileSummary = { ...summary, bytes: 17_015_330, rejected: 0, extractMs: 120 }
  const run = { kind: 'run', files: 2, bytes: 2_000_000_000, diskFreeBytes: 12_000_000_000, diskSizeBytes: 15_000_000_000, extractMs: 9000 }

  it('passes what the extractor makes, a file summary and the run line', () => {
    for (const record of [...records, fileSummary, run, { ...run, diskFreeBytes: null, diskSizeBytes: null }]) expect(checkRecord(record)).toEqual([])
  })

  it('refuses a key that is not on the list, a missing key and an unknown kind', () => {
    const ws = records.find((r) => r.kind === 'ws')
    expect(checkRecord({ ...ws, url: HMR })).toEqual(['key not allowed: url'])
    expect(checkRecord({ ...ws, attempts: [{ ...ws.attempts[0], host: 'dev.example.com' }] })).toEqual(['value not allowed: attempts'])
    const noToken = Object.fromEntries(Object.entries(ws).filter(([key]) => key !== 'token'))
    expect(checkRecord(noToken)).toEqual(['key missing: token'])
    expect(checkRecord({ kind: 'request', url: HMR })).toEqual(['kind not allowed'])
    expect(checkRecord(summary)).toEqual(['key missing: bytes', 'key missing: rejected', 'key missing: extractMs'])
    for (const notARecord of [null, undefined, 'ws', 7, []]) expect(checkRecord(notARecord)).toEqual(['kind not allowed'])
  })

  it('refuses a value of the wrong kind in every place a text could sit', () => {
    const ws = records.find((r) => r.kind === 'ws')
    const failed = records.find((r) => r.kind === 'connect-failed')
    const bad = [
      [{ ...ws, result: HMR }, 'value not allowed: result'],
      [{ ...ws, result: 'err_lowercase' }, 'value not allowed: result'],
      [{ ...ws, file: 'C:/Users/someone/net-log-1-2.json' }, 'value not allowed: file'],
      [{ ...ws, port: '5173' }, 'value not allowed: port'],
      [{ ...ws, token: 'abc123' }, 'value not allowed: token'],
      [{ ...ws, t: '2026-12-08' }, 'value not allowed: t'],
      [{ ...ws, attempts: [{ ...ws.attempts[0], address: 'dev.example.com:443' }] }, 'value not allowed: attempts'],
      [{ ...ws, attempts: [{ ...ws.attempts[0], address: '10.0.0.5:5173' }] }, 'value not allowed: attempts'],
      [{ ...ws, attempts: 'none' }, 'value not allowed: attempts'],
      [{ ...failed, address: '203.0.113.7:443' }, 'value not allowed: address'],
      [{ ...failed, netError: 'refused by SECRET' }, 'value not allowed: netError'],
      [{ ...failed, osError: 'WSAECONNREFUSED' }, 'value not allowed: osError'],
      [{ ...fileSummary, lines: '118428' }, 'value not allowed: lines'],
      [{ ...run, diskFreeBytes: '12 GB' }, 'value not allowed: diskFreeBytes'],
    ]
    for (const [record, problem] of bad) {
      const problems = checkRecord(record)
      expect(problems).toEqual([problem])
      // the problem names the key, never the value
      expect(leaks(problems)).toEqual([])
    }
  })
})

describe('the CI workflow: the raw network logs are not uploaded', () => {
  const workflow = readFileSync(resolve(import.meta.dirname, '..', '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n')
  const RAW = '${{ runner.temp }}/e2e-net-log'
  const EXTRACT = '${{ runner.temp }}/e2e-net-connects.jsonl'
  /** the steps of every job: a step starts at a line `      - ` */
  const stepsOf = (text) => text.split(/\n(?= {6}- )/).filter((s) => /^ {6}- /.test(s))
  const uploadsOf = (text) => stepsOf(text).filter((s) => /uses:\s*actions\/upload-artifact@/.test(s))
  const steps = stepsOf(workflow)
  const uploads = uploadsOf(workflow)
  /** what is wrong with a workflow's upload steps; an empty list when none of them can take a raw log */
  const uploadProblems = (text) => {
    const problems = []
    for (const step of uploadsOf(text)) {
      const title = step.split('\n')[0].trim()
      const paths = pathsOf(step)
      if (paths.length === 0) problems.push(`${title}: no path this check can read`)
      for (const p of paths) {
        if (p.includes('e2e-net-log')) problems.push(`${title}: names the raw folder`)
        else if (/runner\.temp\s*\}\}[\\/]?$/.test(p) || /^([A-Za-z]:)?[\\/]?$/.test(p)) problems.push(`${title}: names a folder above the raw folder`)
        else if (p.includes('runner.temp') && /[*?]/.test(p)) problems.push(`${title}: a pattern over the temp folder`)
      }
    }
    return problems
  }
  /** the paths an upload step names: the value of `path:`, or the lines of its block */
  const pathsOf = (step) => {
    const lines = step.split('\n')
    const at = lines.findIndex((l) => /^\s*path:/.test(l))
    if (at < 0) return []
    const value = lines[at].replace(/^\s*path:\s*/, '').trim()
    if (value !== '|' && value !== '>') return [value]
    const indent = lines[at].search(/\S/)
    const block = []
    for (const l of lines.slice(at + 1)) {
      if (l.trim() !== '' && l.search(/\S/) <= indent) break
      if (l.trim() !== '') block.push(l.trim())
    }
    return block
  }

  it('the shard job sets the folder once, and the extract step reads that folder and writes beside it', () => {
    expect(workflow.split(`E2E_NET_LOG_DIR: ${RAW}\n`).length - 1).toBe(1)
    const extractSteps = steps.filter((s) => s.includes('scripts/e2e-net-log-extract.mjs'))
    expect(extractSteps).toHaveLength(1)
    expect(extractSteps[0]).toContain(`run: node scripts/e2e-net-log-extract.mjs "${RAW}" "${EXTRACT}"`)
    expect(extractSteps[0]).toContain('continue-on-error: true')
    expect(extractSteps[0]).not.toMatch(/upload-artifact/)
  })

  it('no upload step names the raw folder, a folder above it, or a pattern over the runner’s temp folder', () => {
    expect(uploads.length).toBeGreaterThan(3)
    expect(uploadProblems(workflow)).toEqual([])
  })

  it('the same check refuses a workflow that would upload a raw log', () => {
    const line = `          path: ${EXTRACT}\n`
    expect(workflow.split(line).length - 1).toBe(1)
    const title = '- name: Upload the network connect extract'
    const planted = [
      [RAW, 'names the raw folder'],
      [`${RAW}/`, 'names the raw folder'],
      [`${RAW}/net-log-*.json`, 'names the raw folder'],
      ['${{ runner.temp }}', 'names a folder above the raw folder'],
      ['${{ runner.temp }}/', 'names a folder above the raw folder'],
      ['${{ runner.temp }}/*.json', 'a pattern over the temp folder'],
      ['${{ runner.temp }}/**', 'a pattern over the temp folder'],
      [`|\n            ${EXTRACT}\n            ${RAW}`, 'names the raw folder'],
    ]
    for (const [path, problem] of planted) expect(uploadProblems(workflow.replace(line, `          path: ${path}\n`)), path).toEqual([`${title}: ${problem}`])
    expect(uploadProblems(workflow.replace(line, ''))).toEqual([`${title}: no path this check can read`])
  })

  it('the one upload of this diagnostic is the extract file', () => {
    const mine = uploads.filter((s) => s.includes('e2e-net-connects'))
    expect(mine).toHaveLength(1)
    expect(pathsOf(mine[0])).toEqual([EXTRACT])
    expect(mine[0]).toContain('name: e2e-net-connects-shard-${{ matrix.shard }}')
    // outside this diagnostic's own steps and the shard job's variable, nothing in the workflow names the raw folder
    const naming = steps.filter((s) => s.includes('e2e-net-log'))
    expect(naming.every((s) => s.includes('scripts/e2e-shards.mjs run') || s.includes('scripts/e2e-net-log-extract.mjs'))).toBe(true)
  })
})
