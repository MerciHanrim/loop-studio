import { SHARE_MAX_BYTES, SHARE_PREFIX, encodeShareText, fitsShareLink, shareCompressionAvailable } from '../model/share'
import { PROTECTED_PREFIX, ProtectedShareError, sealShareText } from '../model/shareProtected'
import type { MessageKey } from '../i18n'

// SEMANTICS-U.md §U7 — the shared parts of "make a share link", used by the
// desktop `ShareButton` and the mobile More menu. The one-time disclosure (an
// in-app ConfirmDialog, docs/localization.md Slice 2b) and the clipboard write
// stay in the callers; everything deterministic lives here.

export const shareKb = (n: number): string => `${(n / 1024).toFixed(1)} KB`

/** The effective byte cap — `SHARE_MAX_BYTES`, except dev/E2E may lower it via
 *  `window.__shareMaxBytes` to exercise the §U3.1 hard reject on small files. */
export function shareCap(): number {
  if (!import.meta.env.DEV) return SHARE_MAX_BYTES
  return (window as unknown as { __shareMaxBytes?: number }).__shareMaxBytes ?? SHARE_MAX_BYTES
}

/**
 * A share link is always built on the fixed public base (`__SHARE_BASE_URL__`,
 * §U1.1) — never on `location`. Returns `null` if that base is not a valid
 * http(s) URL (a build misconfiguration — the caller surfaces an error, never a
 * silent `null/...` link).
 */
export function buildShareUrl(payload: string, prefix: string = SHARE_PREFIX): string | null {
  try {
    const u = new URL(`#${prefix}${payload}`, __SHARE_BASE_URL__)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}

export type ShareLinkResult =
  | { status: 'ok'; url: string }
  | { status: 'too-large'; bytes: number; cap: number }
  | { status: 'no-base' }
  /** the page has no Compression Streams: no link can be made here (§U1.3) */
  | { status: 'no-compression' }

/** Encode `doc` → payload, enforce the §U3.1 cap, build the URL. No side effects. */
export async function prepareShareLink(doc: string): Promise<ShareLinkResult> {
  if (!shareCompressionAvailable()) return { status: 'no-compression' }
  const { payload, bytes } = await encodeShareText(doc)
  const cap = shareCap()
  if (!fitsShareLink(bytes, cap)) return { status: 'too-large', bytes, cap }
  const url = buildShareUrl(payload)
  return url == null ? { status: 'no-base' } : { status: 'ok', url }
}

/**
 * Put a share link on the clipboard. Resolves `false` where the Clipboard API
 * is missing or refuses; the caller then leaves the link in its field for a
 * manual copy (§U7). The one copy path of desktop and phone, for a plain and a
 * protected link alike - and it is only ever handed the LINK, never a password.
 */
export async function copyShareLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url)
    return true
  } catch {
    return false
  }
}

export type ProtectedShareLinkResult =
  | ShareLinkResult
  | { status: 'unavailable' } // no Web Crypto on this page
  | { status: 'password' } // the 12..128 rule; the dialog checks it first, this is the second line

/**
 * SEMANTICS-P.md SS P5 - seal `doc` with `password`, enforce the SAME cap on the
 * protected payload (a hard reject, never a truncation), build the `#p1=` URL.
 * No side effects; the password is passed straight through and not kept.
 */
export async function prepareProtectedShareLink(doc: string, password: string): Promise<ProtectedShareLinkResult> {
  // before the key derivation: a page that cannot compress cannot make any link
  if (!shareCompressionAvailable()) return { status: 'no-compression' }
  let sealed: { payload: string; bytes: number }
  try {
    sealed = await sealShareText(doc, password)
  } catch (e) {
    return { status: e instanceof ProtectedShareError && e.reason === 'password' ? 'password' : 'unavailable' }
  }
  const cap = shareCap()
  if (!fitsShareLink(sealed.bytes, cap)) return { status: 'too-large', bytes: sealed.bytes, cap }
  const url = buildShareUrl(sealed.payload, PROTECTED_PREFIX)
  return url == null ? { status: 'no-base' } : { status: 'ok', url }
}

// #627 — the share flow both surfaces ran in their own copy (the desktop's `useShareSurface`, the phone's
// More menu): one link at a time, the three refusals a plain link alerts, and the protected order (anything
// but `ok` goes back to the dialog; on `ok` the LINK is copied). What a surface shows after (a panel, a sheet)
// stays with it.
//
// One at a time is a REF, not React state: two calls in the same tick both read the same render's state, and
// only a ref is already set when the second one looks. The phone's copy used state; through the screen that
// never made a second link, because the share dialog's own button and form keep their own ref
// (`ShareCreateDialog`'s `busyRef`), so this makes the two guards one rule rather than fixing an observed
// double link.

/** "a share link is being made": the surface's ref, and its own busy flag for what it disables meanwhile */
export type ShareGuard = { ref: { current: boolean }; setBusy?: (busy: boolean) => void }

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** run `make` unless a link is being made already (then `busyValue`), holding the guard meanwhile */
async function once<T>(guard: ShareGuard, busyValue: T, make: () => Promise<T>): Promise<T> {
  if (guard.ref.current) return busyValue
  guard.ref.current = true
  guard.setBusy?.(true)
  try {
    return await make()
  } finally {
    guard.ref.current = false
    guard.setBusy?.(false)
  }
}

/** what a plain link's refusal says (`null` for a link): over the cap, no public address, or no compression */
export function plainShareRefusal(result: ShareLinkResult, t: Translate): string | null {
  if (result.status === 'too-large') return t('share.tooLarge', { size: shareKb(result.bytes), cap: shareKb(result.cap) })
  if (result.status === 'no-base') return t('share.noBase')
  if (result.status === 'no-compression') return t('share.unavailable')
  return null
}

/** make a plain link from `doc()` and copy it. A refusal is alerted and gives `null`, as does a second call
 *  while one is running. `copied` is false where the clipboard refused: the surface shows the link to copy. */
export function runPlainShareLink(doc: () => string, guard: ShareGuard, t: Translate): Promise<{ url: string; copied: boolean } | null> {
  return once(guard, null, async () => {
    const result = await prepareShareLink(doc())
    if (result.status !== 'ok') {
      window.alert(plainShareRefusal(result, t) ?? '') // every status but `ok` has its message
      return null
    }
    return { url: result.url, copied: await copyShareLink(result.url) }
  })
}

/** make a protected link from `doc()` with `password`. Anything but `ok` is returned for the dialog to show
 *  (nothing is alerted); on `ok` the LINK is copied (never the password). A second call while one is running
 *  gives `unavailable`. */
export function runProtectedShareLink(doc: () => string, password: string, guard: ShareGuard): Promise<{ result: ProtectedShareLinkResult; copied: boolean }> {
  return once<{ result: ProtectedShareLinkResult; copied: boolean }>(guard, { result: { status: 'unavailable' }, copied: false }, async () => {
    const result = await prepareProtectedShareLink(doc(), password)
    if (result.status !== 'ok') return { result, copied: false }
    return { result, copied: await copyShareLink(result.url) }
  })
}
