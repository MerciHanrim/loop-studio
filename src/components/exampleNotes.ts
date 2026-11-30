import type { MessageKey } from '../i18n'
import { MENU_TEMPLATES } from '../model/templates'

// Help ▸ Example notes — which paragraphs each example has. The dialog is in ExampleNotesDialog.tsx;
// the table is a module of its own so that file exports only components (#712).

// docs/localization.md §L7 precedent — a `Record`-typed table of literal
// `MessageKey`s, so `check-i18n.mjs`'s call-site scan sees every key.
export const NOTES: Record<string, readonly MessageKey[]> = {
  'coffee-roastery': ['help.examples.coffeeRoastery.p1', 'help.examples.coffeeRoastery.p2', 'help.examples.coffeeRoastery.p3'],
  desalination: ['help.examples.desalination.p1', 'help.examples.desalination.p2', 'help.examples.desalination.p7', 'help.examples.desalination.p8', 'help.examples.desalination.p9', 'help.examples.desalination.p3', 'help.examples.desalination.p4', 'help.examples.desalination.p5', 'help.examples.desalination.p6'],
  'coffee-roasting-batch': ['help.examples.coffeeRoastingBatch.p1', 'help.examples.coffeeRoastingBatch.p2', 'help.examples.coffeeRoastingBatch.p3', 'help.examples.coffeeRoastingBatch.p4'],
  'mmo-progression': ['help.examples.mmoProgression.p1', 'help.examples.mmoProgression.p2', 'help.examples.mmoProgression.p3'],
  'gacha-general': ['help.examples.gachaGeneral.p1', 'help.examples.gachaGeneral.p2', 'help.examples.gachaGeneral.p3'],
  'gacha-standard': ['help.examples.gachaStandard.p1', 'help.examples.gachaStandard.p2', 'help.examples.gachaStandard.p3'],
  'gacha-pickup': ['help.examples.gachaPickup.p1', 'help.examples.gachaPickup.p2', 'help.examples.gachaPickup.p3'],
  'gacha-banner-zones': ['help.examples.gachaBannerZones.p1', 'help.examples.gachaBannerZones.p2', 'help.examples.gachaBannerZones.p3'],
}

/** the menu's Templates that have notes, in the menu's order (every one does —
 *  `ExampleNotesDialog.test.ts` keeps it so) */
export const EXAMPLE_NOTE_IDS: readonly string[] = MENU_TEMPLATES.map((t) => t.id).filter((id) => NOTES[id])
