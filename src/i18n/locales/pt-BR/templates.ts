// docs/localization.md §L3.3 — Templates & modules slice of the `pt-BR`
// catalog. Brazilian Portuguese (§L2.14): `arquivo` never `ficheiro`, `tela`
// never `ecrã`, `salvar` never `guardar`, `usuário` never `utilizador`,
// `caractere` never `carácter`, sentence case, `“…”` for user-facing prose.
//
// `etapa` is the PROCESS sense of "step" (a stage of a production line);
// `passo` is reserved for the simulation timestep and its commands.
//
// **`Template` is deliberately NOT `Modelo`.** `Modelo` is the standard
// Brazilian word for a document template, but `modelo` is already this
// product's word for the simulation MODEL — 10 keys and 14 occurrences say
// "the model", "a v2 model", "model versions", "run the model". Using one word
// for both would make `modules.promote.*` read as though loading a Template
// changed the model version. `Template` is the word Brazilian game- and
// dev-tool users already use for a starting-point document, so the anglicism
// is the clearer of the two (native review pending).
//
// CASE: it is an ordinary common noun, not a proper name. `Template` /
// `Templates` only where UI context capitalises the first word (a menu button,
// a menu label); `template` / `templates` everywhere inside a sentence.
// The English-residue guard allows the word ONLY on the keys that own the
// template concept, never catalog-wide.

const templates = {
  'templates.menuLabel': 'Templates',
  'templates.group.games': 'Jogos',
  'templates.group.gamesBlurb': 'Comparação de banners de gacha, progressão de MMO e gacha UP',
  'templates.equilibrium.name': 'Linha de produção equilibrada',
  // Same shape the Spanish blurb was measured into: an action sentence with
  // the four beats intact (material in, goods out, scrap discarded, the line
  // settling) rather than the English noun-phrase list, which needs a third
  // line in the 272 px box. Re-measured in that box before this ships.
  'templates.equilibrium.blurb': 'Entra material, saem produtos e sai refugo; a linha se estabiliza em poucos passos.',
  'templates.deadlock.name': 'Bloqueio por capacidade',
  'templates.deadlock.blurb': 'A mesma linha sem a etapa de expedição: o estoque enche até o limite e tudo para.',
  'templates.mmoProgression.name': 'Progressão inicial de MMO (níveis 1–15)',
  'templates.mmoProgression.blurb': 'Três zonas de missões, caçadas e recompensas: quanto tempo leva para chegar ao nível 15.',
  'templates.coffeeRoastery.name': 'Fluxo de operações de uma torrefação de café',
  'templates.coffeeRoastery.blurb': 'Como torra, vendas e estoque puxam uns contra os outros ao longo de um dia de operação.',
  'templates.gachaBannerZones.name': 'Comparação de banners de gacha em 3 zonas',
  // `pity` and `UP` are what Brazilian gacha players say; translating them
  // would name nothing the reader recognises (template-scoped, guarded).
  'templates.gachaBannerZones.blurb': 'Três banners com um mesmo orçamento, para ver o que o pity e o UP garantido mudam.',
  'templates.replace.title': 'Carregar este template?',
  'templates.replace.body': 'Seu trabalho atual será substituído por: {name}',
  'templates.replace.confirm': 'Carregar template',
  'templates.replace.confirmUnsaved': 'Carregar template sem exportar',
  'modules.extract': 'Salvar a estrutura selecionada…',
  'modules.error.title': 'Não foi possível inserir a estrutura',
  'modules.promote.title': 'Tornar isto um modelo orientado a parâmetros (v2)?',
  'modules.promote.body': 'Inserir esta estrutura converte o documento em um modelo v2 e altera o resumo de semântica do modelo. Um único desfazer reverte de uma vez a mudança de modelo e a inserção.',
  'modules.promote.confirm': 'Converter e inserir',
  'modules.promote.title.v3': 'Tornar este documento um modelo com tipos de recurso (v3)?',
  'modules.promote.body.v3': 'Inserir esta estrutura torna o documento um modelo v3: ele declara tipos de recurso e o resumo de semântica do modelo muda. Um único desfazer reverte juntos a mudança de modelo e a inserção.',
  'modules.promote.title.v4': 'Torná-lo um modelo com unidades (v4)?',
  'modules.promote.body.v4': 'Inserir esta estrutura torna o documento um modelo v4: ele declara unidades ou uma duração de passo e o resumo de semântica do modelo muda. Um único desfazer reverte juntos a mudança de modelo e a inserção.',
  'templates.desalination.name': 'Dessalinização de água do mar',
  'templates.desalination.blurb': 'Uma instalação de osmose reversa de água do mar desenhada como fluxo de processo, da captação à cidade e ao mar. A demanda da cidade segue uma curva de exemplo de 24 horas, e regras de marcha sustentam cada tanque. Cada número é uma suposição de exemplo, não dados medidos; salinidade, pressão e qualidade da água não são calculadas.',
  'templates.coffeeRoastingBatch.name': 'Torra de café: um lote',
  'templates.coffeeRoastingBatch.blurb': 'Um lote de 54 kg da moega, pelo tambor e pela bandeja de resfriamento, até o café torrado, um minuto por passo. Só a massa dos grãos é calculada; o gás e o calor do queimador, do pós-queimador e da chaminé não são. Cada número é uma suposição de exemplo.',
  'modules.frames.title': 'Os quadros salvos não são incluídos',
  'modules.frames.insertBody': 'Este arquivo tem quadros de grupo salvos. Inseri-lo como estrutura não traz os quadros para o seu grafo; todo o resto é inserido normalmente.',
  'modules.frames.extractBody': 'Seu grafo tem quadros de grupo salvos. Eles não são gravados no arquivo da estrutura: somente os nós selecionados e suas conexões internas são.',
  'modules.frames.continue': 'Continuar',

  // 2026-10 — the strings added since the archive (the workbench redesign)
  'templates.gachaGeneral.name': 'Gacha geral',
  'templates.gachaGeneral.blurb': 'Um banner, sem pity. A taxa de acerto é contada sobre a meta de invocações; a execução para ali.',
  'templates.gachaStandard.name': 'Gacha padrão',
  'templates.gachaStandard.blurb': 'Um banner com limite de Hard Pity: no limite, a próxima invocação é um SSR forçado.',
  'templates.gachaPickup.name': 'Gacha UP',
  'templates.gachaPickup.blurb': 'Pity e garantia de UP: depois de um SSR fora do UP, o próximo SSR é o UP.',
  'modules.insertSaved': 'Inserir estrutura salva…',
  'modules.insertSaved.blurb': 'Adiciona a este documento um arquivo de estrutura que você salvou.',
  'modules.insertSaved.locked': 'Indisponível enquanto a edição está bloqueada',
  'modules.extract.blurb': 'Salva em um arquivo os nós selecionados e as conexões entre eles.',
} as const

export type TemplatesKey = keyof typeof templates
export default templates
