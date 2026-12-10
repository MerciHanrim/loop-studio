// Issue #789 (diagnostic) - what is kept of Chromium's own network log (`--log-net-log`, written by every browser of
// an e2e shard job when E2E_NET_LOG_DIR is set, see playwright.config.ts). The raw log holds every request of the job
// with its URL, and is some megabytes per page load; it stays on the runner. This module reduces it to the one thing
// the issue asks: for each WebSocket request, which addresses the browser tried to connect to, how long each attempt
// took and how it ended; and every TCP connect that ended with an error, with the requests it can be tied to.
//
// The output holds kinds, numbers, booleans, error names from the log's own table, literal loopback addresses
// (`[::1]:port`, `127.0.0.1:port`) and the fixed classes below. Any other address is written as `other`. No URL,
// path, query string, token, header, cookie, host name or socket group is passed on: a request's URL is reduced to
// its scheme and a path class the moment its line is read, and a socket group is kept only as a number in memory.
// `checkRecord` is that rule as code: the command line tool
// (e2e-net-log-extract.mjs) writes no record that does not pass it. Unit tests: net-log-connects.test.mjs.

const LOOPBACK = /^(\[::1\]|127\.0\.0\.1):\d{1,5}$/
/** a literal loopback address with its port, else `other` */
export const loopbackAddress = (address) => (typeof address === 'string' && LOOPBACK.test(address) ? address : 'other')

const FILE = /^net-log-\d+-\d+\.json$/
/** the log's own file name when it is one this run made (`net-log-<pid>-<time>.json`), else `other` */
export const fileLabel = (name) => (typeof name === 'string' && FILE.test(name) ? name : 'other')

const int = (v) => (Number.isInteger(v) ? v : null)
const ERROR_NAME = /^ERR_[A-Z0-9_]{1,60}$/

// ── which requests a failed connect can be tied to (`owner` of a `connect-failed` record) ────────────────────────
// How the log ties a TCP connect to a request: the socket's connect job (TRANSPORT_CONNECT_JOB_CONNECT_ATTEMPT), the
// HTTP stream job the pool BOUND to that connect job (SOCKET_POOL_BOUND_TO_CONNECT_JOB), the stream job's controller,
// and the URL request the controller is bound to (HTTP_STREAM_JOB_CONTROLLER_BOUND). `link` says how it was tied:
//   bound          the log binds the connect job to these requests. The pool binds a connect job late, to a request
//                  that was waiting for a socket of its group: that need not be the request that made the job start.
//   group-waiting  a BACKUP connect job (Chromium starts one when a connect is slow); the log binds it to no request.
//                  The candidates are the requests whose stream job was waiting in the pool for a socket of the same
//                  group when the backup job was created: inferred from the group, not bound by the log.
//   preconnect     a stream job made for a preconnect, which has no request.
//   not-traced     the walk stopped (a link this reader does not know, or a log cut short); counted in the summary.
// `candidates` is how many distinct requests the connect can belong to. Each `candidate…` list holds the distinct
// values over all candidates, sorted: with two or more candidates it says what they are, never which one it was.
// `candidateFinalResults` is each candidate request's OWN final result (the end of its REQUEST_ALIVE: `ok`, an error
// name, or `not-ended`), not the result of the connect. `candidateSamePort` is, per candidate, whether its URL's port
// is the e2e dev server's (DEV_SERVER_PORT): `[true]`, `[false]`, or `[false, true]` when the candidates differ.
export const OWNER_LINKS = ['bound', 'group-waiting', 'preconnect', 'not-traced']
/** the e2e dev server's port: PORT in playwright.config.ts (a unit test reads that file to keep the two equal) */
export const DEV_SERVER_PORT = 5173
const DEFAULT_PORT = { http: 80, https: 443, ws: 80, wss: 443 }
export const SCHEMES = ['http', 'https', 'ws', 'wss', 'other']
export const PATH_CLASSES = ['root', 'vite-client', 'vite-internal', 'src-module', 'dependency', 'asset', 'websocket', 'other']
const ASSET = /\.(png|svg|jpe?g|webp|gif|ico|woff2?|ttf|otf|css|json|webmanifest|wasm)$/i
/** a URL as its scheme, path class and whether its port is the dev server's; the URL itself is not kept */
export function urlClass(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return { scheme: 'other', path: 'other', samePort: false }
  }
  const scheme = SCHEMES.includes(u.protocol.slice(0, -1)) ? u.protocol.slice(0, -1) : 'other'
  if (scheme === 'other') return { scheme, path: 'other', samePort: false }
  const samePort = Number(u.port || DEFAULT_PORT[scheme]) === DEV_SERVER_PORT
  if (scheme === 'ws' || scheme === 'wss') return { scheme, path: 'websocket', samePort }
  const p = u.pathname
  const path =
    p === '/' || /\.html?$/i.test(p)
      ? 'root'
      : p === '/@vite/client'
        ? 'vite-client'
        : /^\/@(vite|id|fs|react-refresh)(\/|$)/.test(p)
          ? 'vite-internal'
          : p.startsWith('/node_modules/')
            ? 'dependency'
            : p.startsWith('/src/')
              ? 'src-module'
              : ASSET.test(p)
                ? 'asset'
                : 'other'
  return { scheme, path, samePort }
}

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
  // for the owner of a failed connect, over EVERY request (not only WebSocket ones):
  /** URL_REQUEST id → { scheme, path, final } (final: null until its REQUEST_ALIVE ends) */
  const anyRequests = new Map()
  /** HTTP_STREAM_JOB_CONTROLLER id → URL_REQUEST id; the ids of preconnect controllers */
  const anyControllers = new Map()
  const preconnects = new Set()
  /** HTTP_STREAM_JOB id → { controller, group, waitFrom, waitTo } (the time it waited in the pool for a socket) */
  const anyStreams = new Map()
  /** TRANSPORT_CONNECT_JOB id → the stream jobs the pool bound to it */
  const bound = new Map()
  /** socket group text → a number; the text is not kept anywhere else and never written */
  const groups = new Map()
  const groupNo = (text) => {
    if (typeof text !== 'string') return null
    if (!groups.has(text)) groups.set(text, groups.size)
    return groups.get(text)
  }
  const stream = (id) => {
    let s = anyStreams.get(id)
    if (!s) anyStreams.set(id, (s = { controller: null, group: null, waitFrom: null, waitTo: null }))
    return s
  }

  const wall = (time) => offset + Number(time)
  const errorName = (code) => {
    if (code === undefined || code === null) return null
    const known = errorNames.get(code)
    return known !== undefined && ERROR_NAME.test(known) ? known : int(code)
  }
  const connectJob = (id) => {
    let job = connectJobs.get(id)
    if (!job) connectJobs.set(id, (job = { request: null, sockets: [], fallback: null, ipv6Available: null, backup: false, group: null, created: null }))
    return job
  }

  /** what the owner walk reads of an event; the WebSocket walk below reads the same event again */
  function ownerEvent(e, id, type, p, dependency) {
    if (type === S.URL_REQUEST) {
      if (e.type === T.REQUEST_ALIVE && e.phase === 1) anyRequests.set(id, { ...urlClass(p.url), final: null })
      else if (e.type === T.REQUEST_ALIVE && e.phase === 2 && anyRequests.has(id)) anyRequests.get(id).final = p.net_error === undefined ? 'ok' : errorName(p.net_error)
      else if (e.type === T.HTTP_STREAM_JOB_CONTROLLER_BOUND && dependency !== undefined) anyControllers.set(dependency, id)
    } else if (type === S.HTTP_STREAM_JOB_CONTROLLER) {
      if (e.type === T.HTTP_STREAM_JOB_CONTROLLER && e.phase === 1 && p.is_preconnect === true) preconnects.add(id)
      else if (e.type === T.HTTP_STREAM_REQUEST_STARTED_JOB && dependency !== undefined) stream(dependency).controller = id
    } else if (type === S.HTTP_STREAM_JOB) {
      if (e.type === T.HTTP_STREAM_JOB && e.phase === 1 && dependency !== undefined) stream(id).controller ??= dependency
      else if (e.type === T.TCP_CLIENT_SOCKET_POOL_REQUESTED_SOCKET) stream(id).group = groupNo(p.group_id)
      else if (e.type === T.SOCKET_POOL && e.phase === 1) stream(id).waitFrom = Number(e.time)
      else if (e.type === T.SOCKET_POOL && e.phase === 2) stream(id).waitTo = Number(e.time)
      else if (e.type === T.SOCKET_POOL_BOUND_TO_CONNECT_JOB && dependency !== undefined) {
        if (!bound.has(dependency)) bound.set(dependency, [])
        bound.get(dependency).push(id)
      }
    } else if (type === S.TRANSPORT_CONNECT_JOB) {
      if (e.type === T.SOCKET_POOL_CONNECT_JOB_CREATED) Object.assign(connectJob(id), { backup: p.backup_job === true, group: groupNo(p.group_id), created: Number(e.time) })
    }
  }

  /** the `owner` of a failed connect: the requests it can be tied to, as classes only */
  function ownerOf(socketId, jobOfSocket) {
    const jobId = jobOfSocket.get(socketId)
    const job = jobId === undefined ? undefined : connectJobs.get(jobId)
    let link = 'not-traced'
    let streams = []
    if (job && bound.has(jobId)) {
      link = 'bound'
      streams = bound.get(jobId)
    } else if (job?.backup && job.group !== null && job.created !== null) {
      link = 'group-waiting'
      for (const [sid, s] of anyStreams) if (s.group === job.group && s.waitFrom !== null && s.waitFrom <= job.created && (s.waitTo === null || s.waitTo >= job.created)) streams.push(sid)
    }
    const requestIds = new Set()
    let preconnect = false
    for (const sid of streams) {
      const controller = anyStreams.get(sid)?.controller
      const request = anyControllers.get(controller)
      if (request !== undefined && anyRequests.has(request)) requestIds.add(request)
      else if (preconnects.has(controller)) preconnect = true
    }
    if (requestIds.size === 0) link = preconnect && link === 'bound' ? 'preconnect' : 'not-traced'
    const candidates = [...requestIds].map((r) => anyRequests.get(r))
    const distinct = (values) => [...new Set(values)].sort((a, b) => String(a).localeCompare(String(b)))
    return {
      link,
      candidates: candidates.length,
      candidateSchemes: distinct(candidates.map((c) => c.scheme)),
      candidatePaths: distinct(candidates.map((c) => c.path)),
      candidateSamePort: distinct(candidates.map((c) => c.samePort)),
      candidateFinalResults: distinct(candidates.map((c) => c.final ?? 'not-ended')),
    }
  }

  function event(e) {
    const id = e?.source?.id
    const type = e?.source?.type
    const p = e.params ?? {}
    const dependency = p.source_dependency?.id
    ownerEvent(e, id, type, p, dependency)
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
        // most lines are the bodies and headers of requests: of a request only its start, its end and its stream
        // controller are read further, and of the other sources only the events the two walks use
        const own = EVENT_TYPE.exec(text)
        if (own) {
          const eventType = Number(own[1])
          if (type === S.URL_REQUEST && eventType !== T.REQUEST_ALIVE && eventType !== T.URL_REQUEST_START_JOB && eventType !== T.HTTP_STREAM_JOB_CONTROLLER_BOUND) return
          if (type === S.SOCKET && eventType !== T.TCP_CONNECT && eventType !== T.TCP_CONNECT_ATTEMPT) return
          if (
            type === S.HTTP_STREAM_JOB &&
            eventType !== T.SOCKET_POOL_BOUND_TO_CONNECT_JOB &&
            eventType !== T.HTTP_STREAM_JOB &&
            eventType !== T.TCP_CLIENT_SOCKET_POOL_REQUESTED_SOCKET &&
            eventType !== T.SOCKET_POOL
          )
            return
          if (type === S.HTTP_STREAM_JOB_CONTROLLER && eventType !== T.HTTP_STREAM_REQUEST_STARTED_JOB && eventType !== T.HTTP_STREAM_JOB_CONTROLLER) return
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
      let notTraced = 0
      const jobOfSocket = new Map()
      for (const [jobId, job] of connectJobs) for (const socketId of job.sockets) jobOfSocket.set(socketId, jobId)
      for (const [socketId, s] of sockets) {
        if (s.osError === null && s.netError === null) continue
        failedConnects++
        const owner = ownerOf(socketId, jobOfSocket)
        if (owner.link === 'not-traced') notTraced++
        records.push({ kind: 'connect-failed', file, t: s.start, address: s.address, ms: s.end === null ? null : s.end - s.start, osError: s.osError, netError: s.netError, owner })
      }
      const summary = {
        kind: 'summary',
        file,
        lines,
        unreadable,
        websocketRequests: requests.size,
        websocketFailed: failedRequests,
        connects: sockets.size,
        connectsFailed: failedConnects,
        connectsNotTraced: notTraced,
      }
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
/** a list of distinct values, each passing `ok` */
const setOf = (ok) => (v) => Array.isArray(v) && v.length <= 16 && v.every(ok) && new Set(v).size === v.length
const isFinal = (v) => v === 'ok' || v === 'not-ended' || (v !== null && isError(v))
const OWNER = {
  link: (v) => OWNER_LINKS.includes(v),
  candidates: (v) => isInt(v) && v >= 0,
  candidateSchemes: setOf((v) => SCHEMES.includes(v)),
  candidatePaths: setOf((v) => PATH_CLASSES.includes(v)),
  candidateSamePort: setOf((v) => typeof v === 'boolean'),
  candidateFinalResults: setOf(isFinal),
}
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
  'connect-failed': {
    kind: (v) => v === 'connect-failed',
    file: isFile,
    t: isInt,
    address: isAddress,
    ms: intOrNull,
    osError: intOrNull,
    netError: isError,
    owner: (v) => shapeProblems(v, OWNER).length === 0,
  },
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
    connectsNotTraced: isInt,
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
