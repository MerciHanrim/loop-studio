// docs/localization.md §L3.3 — Templates & modules slice of the canonical `en` catalog.
// The four domain files (ui / canvas / inspector / templates) are merged in
// `./index.ts`; that merged object is the key-set authority. Split is by first
// key namespace; an ambiguous shared string lives in `ui`. Keys and text are
// unchanged from the pre-split single file.

const templates = {
  'templates.menuLabel': 'Templates',
  'templates.group.games': 'Games',
  'templates.group.gamesBlurb': 'Gacha banner comparison, MMO progression and the Pickup gacha',
  'templates.equilibrium.name': 'Balanced production line',
  'templates.equilibrium.blurb': 'Material in, processing and scrap, finished goods out — a line that settles within a few steps.',
  'templates.deadlock.name': 'Capacity deadlock',
  'templates.deadlock.blurb': 'The same line with no shipment step: stock fills to capacity and everything stops.',
  'templates.mmoProgression.name': 'Early MMO progression (levels 1–15)',
  'templates.mmoProgression.blurb': 'Three zones of quests, hunts and rewards — how long reaching level 15 takes.',
  'templates.coffeeRoastery.name': 'Coffee roastery operations flow',
  'templates.coffeeRoastery.blurb': 'How roasting, sales and stock pull against each other over a day of trading.',
  'templates.gachaGeneral.name': 'General gacha',
  'templates.gachaGeneral.blurb': 'One banner, no pity. The hit rate counts against the target pulls; the run stops there.',
  'templates.gachaStandard.name': 'Standard gacha',
  'templates.gachaStandard.blurb': 'One banner with a hard pity ceiling: at the ceiling the next pull is a forced SSR.',
  'templates.gachaPickup.name': 'Pickup gacha',
  'templates.gachaPickup.blurb': 'Pity and a pickup guarantee: after an off-pickup SSR, the next SSR is the pickup.',
  'templates.gachaBannerZones.name': '3-zone gacha banner comparison',
  'templates.gachaBannerZones.blurb': 'Three banners on one budget, to see what pity and a pickup guarantee change.',
  'templates.replace.title': 'Load this template?',
  'templates.replace.body': 'Your current work will be replaced with: {name}',
  'templates.replace.confirm': 'Load template',
  'templates.replace.confirmUnsaved': 'Load template without exporting',
  // File menu (2026-10): a saved structure is a selection of nodes and their
  // connections, written to a file and inserted INTO the open document later —
  // not Import, which opens a whole document in place of this one
  'modules.insertSaved': 'Insert saved structure…',
  'modules.insertSaved.blurb': 'Adds a structure file you saved to this document.',
  // why the row is off, under its name (it inserts into the document)
  'modules.insertSaved.locked': 'Unavailable while editing is locked',
  'modules.extract': 'Save selected structure…',
  'modules.extract.blurb': 'Saves the selected nodes and the connections between them to a file.',
  'modules.error.title': 'Could not insert the structure',
  'modules.promote.title': 'Make this a parameter-driven (v2) model?',
  'modules.promote.body': 'Inserting this structure turns the document into a v2 model and the model-semantics digest changes. A single undo reverses the model change and the insert together.',
  'modules.promote.confirm': 'Promote and insert',
  'modules.promote.title.v3': 'Make this a model with resource kinds (v3)?',
  'modules.promote.body.v3': 'Inserting this structure turns the document into a v3 model: it declares resource kinds, and the model-semantics digest changes. A single undo reverses the model change and the insert together.',
  'modules.promote.title.v4': 'Make this a model with units (v4)?',
  'modules.promote.body.v4': 'Inserting this structure turns the document into a v4 model: it declares units or a step length, and the model-semantics digest changes. A single undo reverses the model change and the insert together.',
  'templates.desalination.name': 'Seawater desalination process',
  'templates.desalination.blurb': 'A seawater reverse-osmosis plant drawn as a process flow, from intake to the city and the sea. City demand follows a 24-hour example curve, and run rules hold each tank. Every number is an example assumption, not measured data; salinity, pressure and water quality are not computed.',
  'templates.coffeeRoastingBatch.name': 'Coffee roasting batch',
  'templates.coffeeRoastingBatch.blurb': 'One 54 kg batch from the hopper through the drum and the cooling tray to roasted beans, one minute per step. Only bean mass is computed: the gas and heat of the burner, afterburner and stack are not. Every number is an example assumption.',
  'modules.frames.title': 'Saved frames are not included',
  'modules.frames.insertBody': 'This file has saved group frames. Inserting it as a structure does not bring frames into your graph — everything else is inserted as usual.',
  'modules.frames.extractBody': 'Your graph has saved group frames. They are not written into the structure file — only the selected nodes and their internal connections are.',
  'modules.frames.continue': 'Continue',
} as const

export type TemplatesKey = keyof typeof templates
export default templates
