import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  displayLocaleOrder,
  enabledLocales,
  labelsEquivalent,
  matchesLanguageQuery,
  shouldShowLanguageSearch,
  useI18n,
  useT,
} from '../i18n'
import { useSideFlyoutPosition } from './toolbar/useAnchoredPosition'
import { useOutsideDismiss } from './toolbar/useOutsideDismiss'
import { Icon } from '../ui/icons'

// docs/localization.md §L5 — the language control is AUTO-GENERATED from the
// registry: `enabledLocales()` for the SET and `displayLocaleOrder()` for the
// order (§L5.6 — English name, pseudo last; the registry array's own order is
// data and is never displayed), each row showing the endonym
// (`nativeName`) plus its name in the active UI language (`displayNameKey`), the
// active one checked. Adding a locale needs NO change here.
//
// A trigger button + an absolutely-positioned popover `listbox`, so it changes
// neither the Toolbar height nor any Canvas geometry. The desktop Settings
// menu and the mobile More sheet mount this SAME component (the popover
// itself, its keyboard nav, and its search box are identical either way —
// only the trigger's own look changes). A search box appears once there are
// `LANGUAGE_SEARCH_THRESHOLD`+ shipped languages (`shouldShowLanguageSearch`
// — the dev pseudo-locale does not count); below that the list is short
// enough to scan. Selecting starts the atomic activation (§L4.5); a failed
// load leaves the current selection (`aria-selected` follows `activeLocale`).
//
// `variant: 'row'` (Hanrim's visual review, 2026-09-15) renders the trigger
// as a full-width Settings-menu row — a "Language" label + the current
// language + `›` — instead of the standalone toolbar pill, so it reads as
// one unified row with Theme's own row rather than an unrelated-looking
// button dropped into the menu. `open`/`onOpenChange` are controlled when
// supplied (a host that lists Language and Theme together uses this to keep
// their submenus mutually exclusive); otherwise this manages its own state,
// unchanged from before (mobile's pill usage never passes these).
export function LanguageSwitch({
  variant = 'pill',
  open: controlledOpen,
  onOpenChange,
}: {
  variant?: 'pill' | 'row'
  open?: boolean
  onOpenChange?: (open: boolean) => void
} = {}) {
  const t = useT()
  const active = useI18n((s) => s.activeLocale)
  const requested = useI18n((s) => s.requestedLocale)
  const loading = useI18n((s) => s.loading)
  const setLocale = useI18n((s) => s.setLocale)

  const locales = useMemo(() => displayLocaleOrder(enabledLocales()), [])
  const showSearch = shouldShowLanguageSearch(locales)

  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const setOpenState = onOpenChange ?? setLocalOpen
  const [query, setQuery] = useState('')
  const [focusIdx, setFocusIdx] = useState(0)

  const wrapRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<(HTMLDivElement | null)[]>([])
  const baseId = useId()
  const flyoutPos = useSideFlyoutPosition(btnRef, panelRef, variant === 'row' && open)
  const listId = `${baseId}-list`
  const optionId = (code: string) => `${baseId}-opt-${code}`

  const displayName = (l: (typeof locales)[number]) => t(l.displayNameKey)

  // a query also matches a language's name in the UI language, so the list is filtered again when
  // that language changes: `t` changes with it (#625 item 5, exhaustive-deps)
  const filtered = useMemo(
    () =>
      query.trim() === ''
        ? locales
        : locales.filter((l) => matchesLanguageQuery(l, t(l.displayNameKey), query)),
    [locales, query, t],
  )

  const activeIdxIn = (list: readonly (typeof locales)[number][]) =>
    Math.max(0, list.findIndex((l) => l.code === active))
  const current = locales[activeIdxIn(locales)] ?? locales[0]
  const activeDescId = filtered[focusIdx] ? optionId(filtered[focusIdx].code) : undefined
  // the row variant's popover starts `visibility: hidden` until
  // `useSideFlyoutPosition` lands its first measurement (avoids a flash at
  // a stale/default corner) -- browsers refuse to move focus into a hidden
  // subtree, so anything that focuses into the popover must wait for that;
  // the pill variant has no such gate (plain CSS-positioned, never hidden)
  const positionReady = variant !== 'row' || flyoutPos != null

  // #967 — not on the resize of an on-screen keyboard for the search field
  useOutsideDismiss(open, wrapRef, () => close(false), { keepOnTypingResize: true })

  // #967 — how the list was opened: by a touch or a pen, focus goes to the list, not the search field. Focus in a text
  // field brings up an on-screen keyboard, which on a tablet closed the list at once; the keyboard comes up only when
  // the person taps the search field. Opened by a mouse or the keyboard, the search field takes focus as before. Set
  // by the trigger's own pointerdown, cleared on close and on a keyboard open
  const openedByTouch = useRef(false)

  // put real focus where keystrokes should land, and keep the active option in view
  useEffect(() => {
    if (!open || !positionReady) return
    ;(showSearch && !openedByTouch.current ? searchRef.current : listRef.current)?.focus()
  }, [open, showSearch, positionReady])
  useEffect(() => {
    if (open) optionRefs.current[focusIdx]?.scrollIntoView({ block: 'nearest' })
  }, [open, focusIdx])

  // issue #307 - the combobox keeps its own keys (it is not a menu), with the
  // menus' entry points: Arrow Down on the closed button opens at the first
  // option, Arrow Up at the last; Enter / Space open at the current language
  function openMenu(at: 'current' | 'first' | 'last' = 'current') {
    setQuery('')
    setFocusIdx(at === 'first' ? 0 : at === 'last' ? Math.max(0, locales.length - 1) : activeIdxIn(locales))
    setOpenState(true)
  }
  function close(returnFocus = true) {
    openedByTouch.current = false
    setOpenState(false)
    setQuery('')
    if (returnFocus) btnRef.current?.focus()
  }
  function choose(idx: number) {
    const l = filtered[idx]
    if (!l) return
    setLocale(l.code)
    close(true)
  }

  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      openedByTouch.current = false
      openMenu(e.key === 'ArrowDown' ? 'first' : e.key === 'ArrowUp' ? 'last' : 'current')
    }
  }

  const onListKey = (e: KeyboardEvent) => {
    const n = filtered.length
    switch (e.key) {
      case 'Escape':
        e.preventDefault()
        if (showSearch && query !== '') setQuery('')
        else close(true)
        break
      case 'Tab':
        close(false) // let focus move on naturally
        break
      case 'ArrowDown':
        e.preventDefault()
        if (n) setFocusIdx((i) => (i + 1) % n)
        break
      case 'ArrowUp':
        e.preventDefault()
        if (n) setFocusIdx((i) => (i - 1 + n) % n)
        break
      case 'Home':
        e.preventDefault()
        setFocusIdx(0)
        break
      case 'End':
        e.preventDefault()
        setFocusIdx(Math.max(0, n - 1))
        break
      case 'Enter':
        e.preventDefault()
        choose(focusIdx)
        break
      case ' ':
        if (!showSearch) {
          e.preventDefault()
          choose(focusIdx)
        }
        break
    }
  }

  return (
    <div className="menu lang-menu" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={variant === 'row' ? 'settings-row lang-switch' : 'btn lang-switch'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={variant === 'row' ? undefined : t('lang.title')}
        title={t('lang.title')}
        data-locale={current.code}
        data-loading={loading || undefined}
        onPointerDown={(e) => {
          if (!open) openedByTouch.current = e.pointerType === 'touch' || e.pointerType === 'pen'
        }}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onTriggerKey}
      >
        {variant === 'row' ? (
          <>
            <span className="settings-row__label">{t('lang.rowLabel')}</span>
            <span className="settings-row__value">
              <span lang={current.code} dir="auto">{current.nativeName}</span>
              {/* points where the submenu opens: the layout's side, not the
                  text's — pinned ltr so an RTL paragraph does not mirror it
                  to `‹` (docs/localization.md §L9.2, 2026-10-29) */}
              <span aria-hidden="true" dir="ltr"> ›</span>
            </span>
          </>
        ) : (
          <>
            <span lang={current.code} dir="auto">{current.nativeName}</span>
            <Icon name="chevron-down" className="icon--caret" />
          </>
        )}
      </button>

      {open ? (
        <div
          ref={panelRef}
          className="menu__pop lang-menu__pop"
          onKeyDown={onListKey}
          style={
            variant === 'row'
              ? flyoutPos
                ? { position: 'fixed', top: flyoutPos.top, left: flyoutPos.left, right: 'auto', visibility: 'visible' }
                : { position: 'fixed', top: 0, left: 0, visibility: 'hidden' }
              : undefined
          }
        >
          {showSearch ? (
            <input dir="auto"
              ref={searchRef}
              type="text"
              className="lang-menu__search"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeDescId}
              aria-label={t('lang.search')}
              placeholder={t('lang.search')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setFocusIdx(0)
              }}
            />
          ) : null}

          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={t('lang.menuLabel')}
            aria-activedescendant={showSearch ? undefined : activeDescId}
            tabIndex={showSearch ? -1 : 0}
            className="lang-menu__list"
          >
            {filtered.length === 0 ? (
              <div className="lang-menu__empty">{t('lang.noResults')}</div>
            ) : (
              filtered.map((l, i) => {
                const isActive = l.code === active
                const isLoading = loading && l.code === requested
                const secondary = displayName(l)
                const showSecondary = !labelsEquivalent(l.nativeName, secondary)
                return (
                  <div
                    key={l.code}
                    ref={(el) => {
                      optionRefs.current[i] = el
                    }}
                    id={optionId(l.code)}
                    role="option"
                    aria-selected={isActive}
                    data-locale={l.code}
                    data-active={i === focusIdx || undefined}
                    className="menu__item lang-menu__item"
                    onClick={() => choose(i)}
                  >
                    <span className="menu__name" lang={l.code}>
                      {isActive ? <Icon name="check" className="icon--check" /> : null}
                      <bdi dir="auto">{l.nativeName}</bdi>
                      {isLoading ? ` · ${t('lang.loading')}` : ''}
                    </span>
                    {showSecondary ? <span className="menu__blurb">{secondary}</span> : null}
                  </div>
                )
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
