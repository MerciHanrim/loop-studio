// Issue #818, part C — a Web Locks manager and a BroadcastChannel for the unit
// tests, in one process: the tab under test is the module `sessionLock`, and
// "another tab" is the test itself, asking this manager for the same lock and
// posting on the same channel.
//
// The manager follows the Web Locks rules the code relies on: one queue per
// name, first come first served; a shared request is granted while no exclusive
// lock is held and nothing is queued before it; an exclusive one while nothing
// is held; `ifAvailable` answers `null` at once instead of queueing; an aborted
// request leaves the queue and rejects with an `AbortError`. It does NOT copy
// the Chromium behaviour that a queued shared request stays stuck after an
// exclusive one before it is aborted: the code never queues a shared request,
// and the real two-tab e2e runs against the real thing.

type Mode = 'shared' | 'exclusive'
type Options = { mode?: Mode; ifAvailable?: boolean; signal?: AbortSignal }
type Callback = (lock: { name: string; mode: Mode } | null) => unknown
type Waiting = { mode: Mode; grant: () => void }

export class FakeLocks {
  private held = new Map<string, Mode[]>()
  private queue = new Map<string, Waiting[]>()

  /** the modes of the locks held under `name` right now */
  holders(name: string): Mode[] {
    return [...(this.held.get(name) ?? [])]
  }
  /** how many requests wait under `name` */
  queued(name: string): number {
    return this.queue.get(name)?.length ?? 0
  }

  private free(name: string, mode: Mode, ahead: number): boolean {
    const held = this.held.get(name) ?? []
    if (ahead > 0) return false
    return mode === 'exclusive' ? held.length === 0 : !held.includes('exclusive')
  }

  private pump(name: string): void {
    const queue = this.queue.get(name) ?? []
    while (queue.length > 0 && this.free(name, queue[0]!.mode, 0)) queue.shift()!.grant()
  }

  request(name: string, options: Options, callback: Callback): Promise<unknown> {
    const mode = options.mode ?? 'exclusive'
    return new Promise((resolve, reject) => {
      const run = () => {
        const held = this.held.get(name) ?? []
        held.push(mode)
        this.held.set(name, held)
        const release = () => {
          const now = this.held.get(name) ?? []
          now.splice(now.indexOf(mode), 1)
          this.pump(name)
        }
        // the callback runs in a task of its own, as in a browser
        Promise.resolve()
          .then(() => callback({ name, mode }))
          .then(
            (value) => {
              release()
              resolve(value)
            },
            (error: unknown) => {
              release()
              reject(error)
            },
          )
      }
      const queue = this.queue.get(name) ?? []
      this.queue.set(name, queue)
      if (this.free(name, mode, queue.length)) {
        run()
        return
      }
      if (options.ifAvailable) {
        Promise.resolve()
          .then(() => callback(null))
          .then(resolve, reject)
        return
      }
      const waiting: Waiting = { mode, grant: run }
      queue.push(waiting)
      options.signal?.addEventListener('abort', () => {
        const at = queue.indexOf(waiting)
        if (at < 0) return
        queue.splice(at, 1)
        reject(new DOMException('The request was aborted.', 'AbortError'))
        this.pump(name)
      })
    })
  }
}

/** every open channel, by name: a message goes to the OTHER channels of its name */
const channels = new Map<string, Set<FakeChannel>>()

export class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null
  readonly name: string
  constructor(name: string) {
    this.name = name
    const set = channels.get(name) ?? new Set()
    channels.set(name, set)
    set.add(this)
  }
  postMessage(data: unknown): void {
    for (const other of channels.get(this.name) ?? []) {
      if (other === this) continue
      void Promise.resolve().then(() => other.onmessage?.({ data }))
    }
  }
  close(): void {
    channels.get(this.name)?.delete(this)
  }
  /** TESTS ONLY: no channel is left open */
  static closeAll(): void {
    channels.clear()
  }
}

/** let every promise chain that is ready run to its end (no timer is touched) */
export async function settle(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

/** a lock another tab holds, until `release` is called */
export function holdAsOtherTab(locks: FakeLocks, name: string, mode: Mode): { granted: Promise<void>; release: () => void } {
  let release = () => {}
  let granted = () => {}
  const whenGranted = new Promise<void>((resolve) => (granted = resolve))
  void locks.request(name, { mode }, () => {
    granted()
    return new Promise<void>((resolve) => (release = resolve))
  })
  return { granted: whenGranted, release: () => release() }
}
