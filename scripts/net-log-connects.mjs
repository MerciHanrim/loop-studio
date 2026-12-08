// Issue #789 (diagnostic) - what is kept of Chromium's own network log (`--log-net-log`, written by every browser of
// an e2e shard job when E2E_NET_LOG_DIR is set, see playwright.config.ts). The raw log holds every request of the job
// with its URL, and is some megabytes per page load; it stays on the runner. This module reduces it to the one thing
// the issue asks: for each WebSocket request, which addresses the browser tried to connect to, how long each attempt
// took and how it ended; and every TCP connect that ended with an error.
//
// The output holds kinds, numbers, booleans, error names from the log's own table and literal loopback addresses
// (`[::1]:port`, `127.0.0.1:port`). Any other address is written as `other`. No URL, path, query string, token,
// header, cookie or host name is passed on. `checkRecord` is that rule as code: the command line tool
// (e2e-net-log-extract.mjs) writes no record that does not pass it. Unit tests: net-log-connects.test.mjs.

const LOOPBACK = /^(\[::1\]|127\.0\.0\.1):\d{1,5}$/
/** a literal loopback address with its port, else `other` */
export const loopbackAddress = (address) => (typeof address === 'string' && LOOPBACK.test(address) ? address : 'other')

const FILE = /^net-log-\d+-\d+\.json$/
/** the log's own file name when it is one this run made (`net-log-<pid>-<time>.json`), else `other` */
export const fileLabel = (name) => (typeof name === 'string' && FILE.test(name) ? name : 'other')

const int = (v) => (Number.isInteger(v) ? v : null)
const ERROR_NAME = /^ERR_[A-Z0-9_]{1,60}$/

/** the constants object of a log, from the text before its `"events"` key */
function readConstants(head) {
  const at = head.indexOf('"events"')
  if (at < 0) return null
  return JSON.parse(head.slice(0, at).replace(/,\s*$/, '') + '}').constants
}

// one event per line; the keys of an event and of its source are written in alphabetical order, so the source's
// type and the event's own type can be read without parsing the line. A line these do not match is parsed instead.
const SOURCE = /"source":\{"id":(\d+),"start_time":"\d+","type":(\d+)\}/
const EVENT_TYPE = /"type":(\d+)\},?\s*$/
const MAX_HEAD = 8 * 1024 * 1024

/**
 * Reads one network log, a line at a time (`line`), and gives its records (`finish`). A file the browser did not
 * finish still reads: what is there is used, and a line that is not an event is counted as unreadable.
 */
export function createExtractor(name) {
  const file = fileLabel(name)
  let constants = null
  let head = ''
  let T = {}
  let S = {}
  let errorNames = new Map()
  let offset = 0
  let lines = 0
  let unreadable = 0
  /** URL_REQUEST id → the WebSocket request */
  const requests = new Map()
  /** HTTP_STREAM_JOB_CONTROLLER id → request id; HTTP_STREAM_JOB id → request id */
  const controllers = new Map()
  const streamJobs = new Map()
  /** TRANSPORT_CONNECT_JOB id → { request, sockets, fallback, ipv6Available } */
  const connectJobs = new Map()
  /** SOCKET id → one TCP connect attempt */
  const sockets = new Map()

  const wall = (time) => offset + Number(time)
  const errorName = (code) => {
    if (code === undefined || code === null) return null
    const known = errorNames.get(code)
    return known !== undefined && ERROR_NAME.test(known) ? known : int(code)
  }
  const connectJob = (id) => {
    let job = connectJobs.get(id)
    if (!job) connectJobs.set(id, (job = { request: null, sockets: [], fallback: null, ipv6Available: null }))
    return job
  }

  function event(e) {
    const id = e?.source?.id
    const type = e?.source?.type
    const p = e.params ?? {}
    const dependency = p.source_dependency?.id
    if (type === S.URL_REQUEST) {
      if (e.type === T.REQUEST_ALIVE && e.phase === 1) {
        if (typeof p.url !== 'string' || !/^wss?:/i.test(p.url)) return
        let port = null
        try {
          port = int(Number(new URL(p.url).port)) || null
        } catch {
          port = null
        }
        requests.set(id, { start: wall(e.time), end: null, result: null, token: /[?&]token=/.test(p.url), port, job: null })
        return
      }
      const request = requests.get(id)
      if (!request) return
      if (e.type === T.HTTP_STREAM_JOB_CONTROLLER_BOUND && dependency !== undefined) controllers.set(dependency, id)
      // the request's verdict on its connection: the end of URL_REQUEST_START_JOB
      else if (e.type === T.URL_REQUEST_START_JOB && e.phase === 2 && request.end === null) {
        request.end = wall(e.time)
        request.result = p.net_error === undefined ? 'ok' : errorName(p.net_error)
      }
    } else if (type === S.HTTP_STREAM_JOB_CONTROLLER) {
      if (e.type === T.HTTP_STREAM_REQUEST_STARTED_JOB && dependency !== undefined && controllers.has(id)) streamJobs.set(dependency, controllers.get(id))
    } else if (type === S.HTTP_STREAM_JOB) {
      if (e.type === T.SOCKET_POOL_BOUND_TO_CONNECT_JOB && dependency !== undefined && streamJobs.has(id)) connectJob(dependency).request = streamJobs.get(id)
    } else if (type === S.TRANSPORT_CONNECT_JOB) {
      if (e.type === T.TRANSPORT_CONNECT_JOB_CONNECT_ATTEMPT && dependency !== undefined) connectJob(id).sockets.push(dependency)
      else if (e.type === T.TRANSPORT_CONNECT_JOB_IPV6_FALLBACK) connectJob(id).fallback = wall(e.time)
      else if (e.type === T.HOST_RESOLVER_MANAGER_IPV6_REACHABILITY_CHECK) connectJob(id).ipv6Available = typeof p.ipv6_available === 'boolean' ? p.ipv6_available : null
    } else if (type === S.SOCKET) {
      if (e.type === T.TCP_CONNECT_ATTEMPT && e.phase === 1) {
        sockets.set(id, { address: loopbackAddress(p.address), start: wall(e.time), end: null, osError: null, netError: null })
        return
      }
      const socket = sockets.get(id)
      if (!socket) return
      if (e.type === T.TCP_CONNECT_ATTEMPT && e.phase === 2) {
        socket.end = wall(e.time)
        socket.osError = int(p.os_error)
      } else if (e.type === T.TCP_CONNECT && e.phase === 2) {
        socket.netError = errorName(p.net_error)
      }
    }
  }

  return {
    line(raw) {
      if (!constants) {
        head += raw
        if (head.length > MAX_HEAD) throw new Error('net log: no "events" key in the first 8 MB')
        constants = readConstants(head)
        if (!constants) return
        head = ''
        T = constants.logEventTypes ?? {}
        S = constants.logSourceType ?? {}
        errorNames = new Map(Object.entries(constants.netError ?? {}).map(([k, v]) => [v, k]))
        offset = Number(constants.timeTickOffset) || 0
        return
      }
      const text = raw.trim()
      if (!text.startsWith('{')) return
      lines++
      const source = SOURCE.exec(text)
      if (source) {
        const type = Number(source[2])
        if (type !== S.URL_REQUEST && type !== S.HTTP_STREAM_JOB_CONTROLLER && type !== S.HTTP_STREAM_JOB && type !== S.TRANSPORT_CONNECT_JOB && type !== S.SOCKET) return
        // most lines are requests for a module: only a WebSocket's request, and what it names, is read further
        if (type === S.URL_REQUEST && !requests.has(Number(source[1])) && !/"url":"wss?:/i.test(text)) return
        const own = EVENT_TYPE.exec(text)
        if (own) {
          const eventType = Number(own[1])
          if (type === S.SOCKET && eventType !== T.TCP_CONNECT && eventType !== T.TCP_CONNECT_ATTEMPT) return
          if (type === S.HTTP_STREAM_JOB && eventType !== T.SOCKET_POOL_BOUND_TO_CONNECT_JOB) return
          if (type === S.HTTP_STREAM_JOB_CONTROLLER && eventType !== T.HTTP_STREAM_REQUEST_STARTED_JOB) return
        }
      }
      let parsed
      try {
        parsed = JSON.parse(text.replace(/,$/, ''))
      } catch {
        unreadable++
        return
      }
      if (parsed === null || typeof parsed !== 'object' || typeof parsed.source !== 'object' || parsed.source === null) {
        unreadable++
        return
      }
      event(parsed)
    },
    finish() {
      const records = []
      for (const job of connectJobs.values()) {
        const request = job.request === null ? undefined : requests.get(job.request)
        if (request) request.job = job
      }
      let failedRequests = 0
      for (const request of requests.values()) {
        if (request.result !== 'ok') failedRequests++
        const attempts = (request.job?.sockets ?? [])
          .map((id) => sockets.get(id))
          .filter(Boolean)
          .map((s) => ({ address: s.address, startMs: s.start - request.start, ms: s.end === null ? null : s.end - s.start, osError: s.osError, netError: s.netError }))
        records.push({
          kind: 'ws',
          file,
          t: request.start,
          ms: request.end === null ? null : request.end - request.start,
          result: request.result,
          token: request.token,
          port: request.port,
          ipv6Available: request.job?.ipv6Available ?? null,
          fallbackMs: request.job?.fallback == null ? null : request.job.fallback - request.start,
          attempts,
        })
      }
      let failedConnects = 0
      for (const s of sockets.values()) {
        if (s.osError === null && s.netError === null) continue
        failedConnects++
        records.push({ kind: 'connect-failed', file, t: s.start, address: s.address, ms: s.end === null ? null : s.end - s.start, osError: s.osError, netError: s.netError })
      }
      const summary = { kind: 'summary', file, lines, unreadable, websocketRequests: requests.size, websocketFailed: failedRequests, connects: sockets.size, connectsFailed: failedConnects }
      return { records, summary, constantsRead: constants !== null }
    },
  }
}

// ── the rule every written record has to pass ────────────────────────────────────────────────────────────────

const isInt = (v) => Number.isInteger(v)
const intOrNull = (v) => v === null || isInt(v)
const boolOrNull = (v) => v === null || typeof v === 'boolean'
const isAddress = (v) => v === 'other' || (typeof v === 'string' && LOOPBACK.test(v))
const isError = (v) => v === null || isInt(v) || (typeof v === 'string' && ERROR_NAME.test(v))
const isFile = (v) => v === 'other' || (typeof v === 'string' && FILE.test(v))

const ATTEMPT = { address: isAddress, startMs: isInt, ms: intOrNull, osError: intOrNull, netError: isError }
const SHAPES = {
  ws: {
    kind: (v) => v === 'ws',
    file: isFile,
    t: isInt,
    ms: intOrNull,
    result: (v) => v === 'ok' || isError(v),
    token: (v) => typeof v === 'boolean',
    port: intOrNull,
    ipv6Available: boolOrNull,
    fallbackMs: intOrNull,
    attempts: (v) => Array.isArray(v) && v.every((a) => shapeProblems(a, ATTEMPT).length === 0),
  },
  'connect-failed': { kind: (v) => v === 'connect-failed', file: isFile, t: isInt, address: isAddress, ms: intOrNull, osError: intOrNull, netError: isError },
  summary: {
    kind: (v) => v === 'summary',
    file: isFile,
    bytes: isInt,
    lines: isInt,
    unreadable: isInt,
    websocketRequests: isInt,
    websocketFailed: isInt,
    connects: isInt,
    connectsFailed: isInt,
    rejected: isInt,
    extractMs: isInt,
  },
  run: { kind: (v) => v === 'run', files: isInt, bytes: isInt, diskFreeBytes: intOrNull, diskSizeBytes: intOrNull, extractMs: isInt },
}

function shapeProblems(value, shape) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['not an object']
  const problems = []
  for (const key of Object.keys(value)) if (!(key in shape)) problems.push(`key not allowed: ${key}`)
  for (const [key, ok] of Object.entries(shape)) {
    if (!(key in value)) problems.push(`key missing: ${key}`)
    else if (!ok(value[key])) problems.push(`value not allowed: ${key}`)
  }
  return problems
}

/** what is wrong with a record, as text that repeats none of its values; an empty list when it may be written */
export function checkRecord(record) {
  const shape = record !== null && typeof record === 'object' ? SHAPES[record.kind] : undefined
  if (!shape) return ['kind not allowed']
  return shapeProblems(record, shape)
}
