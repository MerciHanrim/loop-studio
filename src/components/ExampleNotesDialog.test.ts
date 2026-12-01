import { describe, expect, it } from 'vitest'
import { MENU_GAME_TEMPLATES, MENU_TEMPLATES, MENU_TOP_TEMPLATES } from '../model/templates'
import { NOTES } from './exampleNotes'

// Help ▸ Example notes (2026-10-20): every example the Templates menu offers
// has a note, in the menu's order — a Template added to the menu without one
// fails here rather than silently missing from the list. #644: read the way the
// dialog reads it (its top and game lists, each filtered by `NOTES`).
describe('Example notes', () => {
  it('cover every Template the menu offers, in the menu’s order', () => {
    const listed = (ts: readonly { id: string }[]) => ts.map((t) => t.id).filter((id) => NOTES[id])
    expect([...listed(MENU_TOP_TEMPLATES), ...listed(MENU_GAME_TEMPLATES)]).toEqual(MENU_TEMPLATES.map((t) => t.id))
  })
})
