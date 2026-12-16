// docs/localization.md §L3.3 — Templates & modules slice of the `es-ES`
// catalog.//
// docs/localization.md §L2.15 — `es-ES` is a REGION AUDIT over the finished
// `es-419` catalog, not a re-translation. A string differs only where a Spain
// reader would find the Latin American one wrong or unnatural; everywhere else
// the two are deliberately identical, and that is not laziness.
//
// What actually differs, in the whole catalog: `ordenador` for the device
// (4 keys), `pulsar` for pressing a key or button (4), `escribir` for typing
// into a field (2), and a NO-BREAK SPACE before the percent sign (2) because
// `Intl.NumberFormat('es-ES')` emits one and `es-419` emits none.
//
// What deliberately does NOT differ: the `usted` register (Spain uses it for
// software too, and `vosotros` would be a tone change, not a correction),
// `archivo` (entirely natural in Spain — `fichero` is not required), the
// impersonal and infinitive command forms, and the whole node-kind glossary.
//
// Carried over unchanged from `es-419`: sentence case, `“…”` for user-facing
// prose, and the `¿` / `¡` opening marks.
//
// `etapa` is the PROCESS sense of "step" (a stage of a production line);
// `paso` is reserved for the simulation timestep and its commands (§L2.13).

const templates = {
  'templates.menuLabel': 'Plantillas',
  'templates.group.games': 'Juegos',
  'templates.group.gamesBlurb': 'Comparación de banners gacha, progresión de MMO y gacha con UP',
  'templates.equilibrium.name': 'Línea de producción equilibrada',
  // Measured in the real 272 px box (line-height 16.875, clamp 2): the literal
  // rendering of the English noun-phrase list needed a third line, and a first
  // shortening kept that list shape and read like a gloss. This is an action
  // sentence with the four beats intact — material in, finished goods out,
  // scrap discarded, the line settling — at 2 lines and 0 px of overflow,
  // without widening the menu or raising the clamp (§L2.13).
  'templates.equilibrium.blurb': 'Entra material, salen productos y se descarta la merma; la línea se estabiliza en pocos pasos.',
  'templates.deadlock.name': 'Bloqueo por capacidad',
  'templates.deadlock.blurb': 'La misma línea sin etapa de envío: el inventario llega al tope y todo se detiene.',
  'templates.mmoProgression.name': 'Progresión temprana de MMO (niveles 1–15)',
  'templates.mmoProgression.blurb': 'Tres zonas de misiones, cacerías y recompensas: cuánto toma llegar al nivel 15.',
  'templates.coffeeRoastery.name': 'Flujo de operaciones de un tostador de café',
  'templates.coffeeRoastery.blurb': 'Cómo el tostado, las ventas y el inventario tiran unos de otros durante un día de operación.',
  'templates.gachaBannerZones.name': 'Comparación de 3 zonas de banner gacha',
  'templates.gachaBannerZones.blurb': 'Tres banners con un mismo presupuesto, para ver qué cambian el pity y el UP garantizado.',
  'templates.replace.title': '¿Cargar esta plantilla?',
  'templates.replace.body': 'Su trabajo actual se reemplazará por: {name}',
  'templates.replace.confirm': 'Cargar plantilla',
  'templates.replace.confirmUnsaved': 'Cargar plantilla sin exportar',
  'modules.extract': 'Guardar la estructura seleccionada…',
  'modules.error.title': 'No se pudo insertar la estructura',
  'modules.promote.title': '¿Convertir esto en un modelo con parámetros (v2)?',
  'modules.promote.body': 'Insertar esta estructura convierte el documento en un modelo v2 y cambia el resumen de semántica del modelo. Un solo deshacer revierte a la vez el cambio de modelo y la inserción.',
  'modules.promote.confirm': 'Convertir e insertar',
  'modules.promote.title.v3': '¿Convertir este documento en un modelo con tipos de recurso (v3)?',
  'modules.promote.body.v3': 'Insertar esta estructura convierte el documento en un modelo v3: declara tipos de recurso y el resumen de semántica del modelo cambia. Un solo deshacer revierte juntos el cambio de modelo y la inserción.',
  'modules.promote.title.v4': '¿Convertirlo en un modelo con unidades (v4)?',
  'modules.promote.body.v4': 'Insertar esta estructura convierte el documento en un modelo v4: declara unidades o una duración de paso y el resumen de semántica del modelo cambia. Un solo deshacer revierte juntos el cambio de modelo y la inserción.',
  'templates.desalination.name': 'Proceso de desalación de agua de mar',
  'templates.desalination.blurb': 'Una planta de ósmosis inversa de agua de mar dibujada como flujo de proceso, desde la toma hasta la ciudad y el mar. La demanda de la ciudad sigue una curva de ejemplo de 24 horas y las reglas de marcha sostienen cada tanque. Cada número es un supuesto de ejemplo, no datos medidos; la salinidad, la presión y la calidad del agua no se calculan.',
  'templates.coffeeRoastingBatch.name': 'Tueste de café: un lote',
  'templates.coffeeRoastingBatch.blurb': 'Un lote de 54 kg desde la tolva, por el tambor y la bandeja de enfriamiento, hasta el café tostado, un minuto por paso. Solo se calcula la masa del grano; el gas y el calor del quemador, el posquemador y la chimenea no se calculan. Cada número es un supuesto de ejemplo.',
  'modules.frames.title': 'Los marcos guardados no se incluyen',
  'modules.frames.insertBody': 'Este archivo tiene marcos de grupo guardados. Insertarlo como estructura no trae los marcos a su grafo — todo lo demás se inserta de la forma habitual.',
  'modules.frames.extractBody': 'Su grafo tiene marcos de grupo guardados. No se escriben en el archivo de estructura — solo se guardan los nodos seleccionados y sus conexiones internas.',
  'modules.frames.continue': 'Continuar',

  // 2026-10 — the strings added since the archive (the workbench redesign)
  'templates.gachaGeneral.name': 'Gacha general',
  'templates.gachaGeneral.blurb': 'Un banner, sin pity. La tasa de aciertos se cuenta sobre las tiradas objetivo; la ejecución se detiene ahí.',
  'templates.gachaStandard.name': 'Gacha estándar',
  'templates.gachaStandard.blurb': 'Un banner con un límite de Hard Pity: en el límite, la siguiente tirada es un SSR forzado.',
  'templates.gachaPickup.name': 'Gacha con UP',
  'templates.gachaPickup.blurb': 'Pity y garantía de UP: tras un SSR fuera de UP, el siguiente SSR es el UP.',
  'modules.insertSaved': 'Insertar estructura guardada…',
  'modules.insertSaved.blurb': 'Añade a este documento un archivo de estructura que usted guardó.',
  'modules.insertSaved.locked': 'No disponible mientras la edición está bloqueada',
  'modules.extract.blurb': 'Guarda en un archivo los nodos seleccionados y las conexiones entre ellos.',
} as const

export type TemplatesKey = keyof typeof templates
export default templates
