import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectUpdateReady, usePwaStore } from '../store/pwaStore'
import { isRegistrationAllowed, wireRegistration } from './register-sw'

// docs/pwa.md §P4 — the waiting-worker boundary. Fakes stand in for the real
// service-worker objects; `wireRegistration` is pure of `navigator` lookups.

class FakeTarget {
  private ls: Record<string, Set<() => void>> = {}
  addEventListener(t: string, fn: () => void) {
    ;(this.ls[t] ??= new Set()).add(fn)
  }
  removeEventListener(t: string, fn: () => void) {
    this.ls[t]?.delete(fn)
  }
  dispatch(t: string) {
    for (const fn of [...(this.ls[t] ?? [])]) fn()
  }
  count(t: string) {
    return this.ls[t]?.size ?? 0
  }
}
class FakeWorker extends FakeTarget {
  postMessage = vi.fn()
  state: string
  constructor(state = 'installed') {
    super()
    this.state = state
  }
  setState(s: string) {
    this.state = s
    this.dispatch('statechange')
  }
}
class FakeReg extends FakeTarget {
  waiting: FakeWorker | null = null
  installing: FakeWorker | null = null
  update = vi.fn(() => Promise.resolve())
}
class FakeContainer extends FakeTarget {
  controller: object | null = null
}

const wire = (reg: FakeReg, container: FakeContainer) =>
  wireRegistration(
    reg as unknown as ServiceWorkerRegistration,
    container as unknown as ServiceWorkerContainer,
    usePwaStore.getState(),
  )
const ready = () => selectUpdateReady(usePwaStore.getState())

let realWindow: unknown
beforeEach(() => {
  usePwaStore.setState({ waitingWorker: null, dismissedWorker: null, outdated: false, outdatedDismissed: false, applyFn: null }, false)
  realWindow = (globalThis as { window?: unknown }).window
  ;(globalThis as { window?: unknown }).window = { location: { reload: vi.fn() } }
})
afterEach(() => {
  ;(globalThis as { window?: unknown }).window = realWindow
})
const reloadSpy = () =>
  ((globalThis as unknown as { window: { location: { reload: ReturnType<typeof vi.fn> } } }).window
    .location.reload)

describe('wireRegistration — waiting-worker boundary', () => {
  it('1. a worker already waiting + a controller ⇒ the bar shows immediately', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    reg.waiting = new FakeWorker('installed')
    container.controller = {}
    wire(reg, container)
    expect(ready()).toBe(true)
    expect(usePwaStore.getState().waitingWorker).toBe(reg.waiting)
  })

  it('7. no controller (first install) ⇒ no bar', () => {
    const reg = new FakeReg()
    const container = new FakeContainer() // controller stays null
    reg.waiting = new FakeWorker('installed')
    wire(reg, container)
    expect(ready()).toBe(false)

    // …and the install-later path is equally quiet without a controller
    reg.installing = new FakeWorker('installing')
    reg.dispatch('updatefound')
    reg.installing.setState('installed')
    expect(ready()).toBe(false)
  })

  it('2. Dismiss on a worker, then a re-check of the SAME worker ⇒ still hidden', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    reg.waiting = new FakeWorker('installed')
    container.controller = {}
    const { recheck } = wire(reg, container)
    expect(ready()).toBe(true)

    usePwaStore.getState().dismiss()
    expect(ready()).toBe(false)

    recheck() // visibilitychange / hourly poll — same worker object
    recheck()
    expect(ready()).toBe(false)
    expect(usePwaStore.getState().dismissedWorker).toBe(reg.waiting)
  })

  it('3. a DIFFERENT worker arrives ⇒ the bar re-shows', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    const { recheck } = wire(reg, container)
    usePwaStore.getState().dismiss()
    expect(ready()).toBe(false)

    reg.waiting = new FakeWorker('installed') // a new deploy → a new object
    recheck()
    expect(ready()).toBe(true)
    expect(usePwaStore.getState().waitingWorker).toBe(reg.waiting)
    expect(usePwaStore.getState().dismissedWorker).toBeNull()
  })

  it('4. Update registers the controllerchange listener BEFORE postMessage', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    const addSpy = vi.spyOn(container, 'addEventListener')
    wire(reg, container)

    usePwaStore.getState().apply()

    expect(addSpy).toHaveBeenCalledWith('controllerchange', expect.any(Function))
    expect(addSpy.mock.invocationCallOrder[0]).toBeLessThan(
      reg.waiting.postMessage.mock.invocationCallOrder[0],
    )
    expect(reg.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })

  it('5. controllerchange firing many times ⇒ reload exactly once, listener removed', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    wire(reg, container)
    usePwaStore.getState().apply()

    container.dispatch('controllerchange')
    container.dispatch('controllerchange')
    container.dispatch('controllerchange')

    expect(reloadSpy()).toHaveBeenCalledTimes(1)
    expect(container.count('controllerchange')).toBe(0)
  })

  it('6b. Update when the waiting worker has vanished ⇒ resync, no message, no reload', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    wire(reg, container)
    expect(ready()).toBe(true)

    reg.waiting = null // gone (activated / redundant elsewhere)
    usePwaStore.getState().apply()

    expect(reloadSpy()).not.toHaveBeenCalled()
    expect(ready()).toBe(false) // cleared / resynced
  })

  // #835 — what runs right before the reload (the confirmed loss that the
  // browser does not ask about again) runs only when the reload happens
  it('7. beforeReload runs once, right before the reload, on the controllerchange', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    wire(reg, container)
    const beforeReload = vi.fn()
    usePwaStore.getState().apply(beforeReload)
    expect(beforeReload).not.toHaveBeenCalled() // the worker was only messaged

    container.dispatch('controllerchange')
    container.dispatch('controllerchange')

    expect(beforeReload).toHaveBeenCalledTimes(1)
    expect(beforeReload.mock.invocationCallOrder[0]).toBeLessThan(reloadSpy().mock.invocationCallOrder[0])
  })

  it('7b. no waiting worker, or no controllerchange: beforeReload never runs', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    wire(reg, container)
    const beforeReload = vi.fn()
    usePwaStore.getState().apply(beforeReload) // messaged; the controller never changes
    reg.waiting = null
    usePwaStore.getState().apply(beforeReload) // the worker is gone
    expect(beforeReload).not.toHaveBeenCalled()
    expect(reloadSpy()).not.toHaveBeenCalled()
  })
})

// #837 — the page still runs the code it loaded with, but a newer worker is already active: another tab applied
// the update, or this page's own reload did not happen. The bar stays and Update reloads; nothing reloads itself.
describe('wireRegistration — a page left on the older code (#837)', () => {
  /** a page that started controlled, with B waiting: the bar is up */
  const controlledWithWaiting = () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    reg.waiting = new FakeWorker('installed')
    const wired = wire(reg, container)
    expect(ready()).toBe(true)
    return { reg, container, ...wired }
  }
  /** another tab applied the update: the worker this page waited for is active and controls it */
  const appliedElsewhere = (reg: FakeReg, container: FakeContainer) => {
    reg.waiting!.state = 'activated'
    reg.waiting = null
    container.dispatch('controllerchange')
  }

  it('another tab applied the update: this page is outdated, keeps the bar, and does not reload by itself', () => {
    const { reg, container, recheck } = controlledWithWaiting()
    appliedElsewhere(reg, container)
    expect(usePwaStore.getState().outdated).toBe(true)
    expect(usePwaStore.getState().waitingWorker).toBeNull()
    expect(ready()).toBe(true)
    recheck() // the visibility check finds no worker waiting: the bar stays
    expect(ready()).toBe(true)
    expect(reloadSpy()).not.toHaveBeenCalled()
  })

  it('its Update reloads once, runs beforeReload right before, and messages no worker', () => {
    const { reg, container } = controlledWithWaiting()
    const old = reg.waiting!
    appliedElsewhere(reg, container)
    const beforeReload = vi.fn()
    usePwaStore.getState().apply(beforeReload)
    expect(beforeReload).toHaveBeenCalledTimes(1)
    expect(reloadSpy()).toHaveBeenCalledTimes(1)
    expect(beforeReload.mock.invocationCallOrder[0]).toBeLessThan(reloadSpy().mock.invocationCallOrder[0])
    expect(old.postMessage).not.toHaveBeenCalled()
  })

  it('its own reload did not happen (the leave question answered "stay"): the bar stays, and Update tries again', () => {
    const { reg, container } = controlledWithWaiting()
    const beforeReload = vi.fn()
    usePwaStore.getState().apply(beforeReload) // SKIP_WAITING
    expect(reg.waiting!.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    appliedElsewhere(reg, container) // the new worker takes over; the reload is called and does not happen here
    expect(reloadSpy()).toHaveBeenCalledTimes(1)
    expect(beforeReload).toHaveBeenCalledTimes(1)
    expect(usePwaStore.getState().outdated).toBe(true)
    expect(ready()).toBe(true) // the bar is still up, not cleared

    usePwaStore.getState().apply(beforeReload) // pressed again
    expect(reloadSpy()).toHaveBeenCalledTimes(2)
    expect(beforeReload).toHaveBeenCalledTimes(2)
    expect(ready()).toBe(true) // still outdated until a reload really happens

    usePwaStore.getState().apply(beforeReload) // and again: every press tries the reload
    expect(reloadSpy()).toHaveBeenCalledTimes(3)
  })

  it('Dismiss hides the outdated bar; a later deploy shows it again, and its Update messages that worker', () => {
    const { reg, container, recheck } = controlledWithWaiting()
    appliedElsewhere(reg, container)
    usePwaStore.getState().dismiss()
    expect(ready()).toBe(false)
    recheck()
    expect(ready()).toBe(false)

    reg.waiting = new FakeWorker('installed') // generation C
    recheck()
    expect(ready()).toBe(true)
    usePwaStore.getState().apply()
    expect(reg.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    expect(reloadSpy()).not.toHaveBeenCalled() // waits for C's controllerchange
  })

  it('a Dismiss of the waiting worker carries over when that worker becomes active elsewhere', () => {
    const { reg, container } = controlledWithWaiting()
    usePwaStore.getState().dismiss()
    appliedElsewhere(reg, container)
    expect(usePwaStore.getState().outdated).toBe(true)
    expect(ready()).toBe(false)
  })

  it('the control: a page that started UNCONTROLLED (a first install) is never marked outdated', () => {
    const reg = new FakeReg()
    const container = new FakeContainer() // no controller at start
    wire(reg, container)
    container.controller = {} // it starts being controlled (as a claim would)
    container.dispatch('controllerchange')
    expect(usePwaStore.getState().outdated).toBe(false)
    expect(ready()).toBe(false)
    usePwaStore.getState().apply()
    expect(reloadSpy()).not.toHaveBeenCalled()
  })

  it('the control: a controlled page whose controller never changes is not outdated, and Update with no worker only clears', () => {
    const reg = new FakeReg()
    const container = new FakeContainer()
    container.controller = {}
    wire(reg, container)
    expect(usePwaStore.getState().outdated).toBe(false)
    usePwaStore.getState().apply()
    expect(reloadSpy()).not.toHaveBeenCalled()
  })
})

describe('isRegistrationAllowed (§P7 — Production host only)', () => {
  // `__PWA_TEST_ORIGIN__` is '' in the vitest build, so only the real host passes
  it('allows exactly the canonical Production origin', () => {
    expect(isRegistrationAllowed('https://cozy-loop-studio.pages.dev')).toBe(true)
  })
  it('refuses a Cloudflare Preview subdomain', () => {
    expect(isRegistrationAllowed('https://abc123.cozy-loop-studio.pages.dev')).toBe(false)
  })
  it('refuses localhost, a custom port, and file:// ("null")', () => {
    expect(isRegistrationAllowed('http://localhost:5173')).toBe(false)
    expect(isRegistrationAllowed('http://localhost:4174')).toBe(false)
    expect(isRegistrationAllowed('null')).toBe(false)
  })
})
