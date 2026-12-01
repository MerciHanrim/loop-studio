import { useEffect, useState } from 'react'
import { MENU_GAME_TEMPLATES, MENU_TEMPLATES, MENU_TOP_TEMPLATES } from '../model/templates'
import { useT } from '../i18n'
import { templateMenuBack } from './templateActions'
import { TEMPLATE_KEY } from './templateKeys'
import { DescribedRow } from './toolbar/DescribedMenu'

// The workbench's File ▸ Templates submenu. Replacing the current diagram is
// confirmed by the caller (Toolbar.tsx, the phone's More menu) through the shared
// in-app dialog. Opening a Template (`loadTemplate`) and the submenu's way back
// (`templateMenuBack`) are in ./templateActions (#712). #644 removed the
// toolbar's old Templates button, which nothing mounted.

const focusRow = (sel: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`.dmenu--sub ${sel}`)?.focus())

/** the rows of the workbench's File ▸ Templates submenu: one per listed
 *  Template, its name; its description shows in the submenu's description
 *  area (docs/workbench.md §WB2.2). `onPick` decides whether to confirm first
 *  (the caller owns the dialog, which must outlive the menu).
 *
 *  #545 (Hanrim / Lumi, 2026-11-10) — the game examples are a group: a "Games ›" row after
 *  the process and industry Templates turns the submenu's rows into the game Templates, under
 *  a "‹ Templates" row that turns them back, as the phone's Templates sheet does. Click,
 *  Enter, Space or Arrow Right on "Games" go in, focus on the first game; the back row,
 *  Escape or Arrow Left go back, focus on "Games". */
export function TemplateMenuItems({ onPick }: { onPick: (id: string) => void }) {
  const t = useT()
  const open = t('workbench.file.open')
  const [games, setGames] = useState(false)
  // the row chosen is replaced either way, so focus moves with it, by key or by pointer:
  // in, to the first game; back, to "Games". Left on a row that is gone, focus would drop
  // to the page, and the submenu's keys (Escape back, the arrows) would stop answering
  const enter = () => {
    setGames(true)
    focusRow(`[data-template="${MENU_GAME_TEMPLATES[0]?.id}"]`)
  }
  const back = () => {
    setGames(false)
    focusRow('[data-template-group="games"]')
  }
  useEffect(() => {
    if (!games) return
    templateMenuBack.current = () => {
      back()
      return true
    }
    return () => {
      templateMenuBack.current = null
    }
  }, [games])
  const row = (tpl: (typeof MENU_TEMPLATES)[number]) => (
    <DescribedRow
      key={tpl.id}
      name={t(TEMPLATE_KEY[tpl.id as keyof typeof TEMPLATE_KEY].name)}
      description={t(TEMPLATE_KEY[tpl.id as keyof typeof TEMPLATE_KEY].blurb)}
      action={open}
      onSelect={() => onPick(tpl.id)}
      attrs={{ 'data-template': tpl.id }}
    />
  )
  // the layout's side, pinned ltr (see LanguageSwitch.tsx), as File's own submenu rows
  const chev = (c: string) => (
    <span className="dmenu__chev" aria-hidden="true" dir="ltr">
      {c}
    </span>
  )
  if (games) {
    return (
      <>
        <DescribedRow
          key="back"
          name={t('workbench.menu.templates')}
          onSelect={back}
          attrs={{ 'data-template-back': 'true' }}
          lead={chev('‹')}
        />
        <div className="menu__divider" role="separator" />
        {MENU_GAME_TEMPLATES.map(row)}
      </>
    )
  }
  return (
    <>
      {MENU_TOP_TEMPLATES.map(row)}
      {MENU_GAME_TEMPLATES.length > 0 ? (
        <>
          <div className="menu__divider" role="separator" />
          <DescribedRow
            key="games"
            name={t('templates.group.games')}
            description={t('templates.group.gamesBlurb')}
            onSelect={enter}
            attrs={{ 'data-template-group': 'games', 'aria-haspopup': 'menu' }}
            trail={chev('›')}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight') return
              e.preventDefault()
              e.stopPropagation()
              enter()
            }}
          />
        </>
      ) : null}
    </>
  )
}
