// docs/localization.md §L3.3 — Templates & modules slice of the `zh-Hans`
// catalog. Mainland-China professional-tool register: Chinese punctuation in
// prose, ASCII kept for ids, extensions, key names, expression syntax, wire
// enums and the product name. Glossary: 模板 template · 模块 module · 参数
// parameter · 分组框 frame · 节点 node · 连线 edge.
//
// `satisfies Record<TemplatesKey, string>` makes `tsc` fail on a missing or an
// extra key against `../en/templates`. Merged in `./index.ts`.

import type { TemplatesKey } from '../en/templates'

const templates = {
  'templates.menuLabel': '模板',
  'templates.group.games': '游戏',
  'templates.group.gamesBlurb': '抽卡卡池对比、MMO 成长和 UP 抽卡',
  'templates.equilibrium.name': '平衡的生产线',
  'templates.equilibrium.blurb': '原料进入，加工与废料，成品产出——几步之内就能稳定下来的产线。',
  'templates.deadlock.name': '产能死锁',
  'templates.deadlock.blurb': '同一条产线去掉出货环节：库存堆到容量上限，一切随之停摆。',
  'templates.mmoProgression.name': 'MMO 前期成长（1–15 级）',
  'templates.mmoProgression.blurb': '三个区域的任务、狩猎与奖励——看看升到 15 级要花多久。',
  'templates.coffeeRoastery.name': '咖啡烘焙坊运营流程',
  'templates.coffeeRoastery.blurb': '一天营业里，烘焙、销售与库存如何相互牵制。',
  'templates.gachaBannerZones.name': '三卡池抽卡对比',
  'templates.gachaBannerZones.blurb': '同一预算下的三个卡池，看看保底与 UP 必得带来什么差别。',
  'templates.replace.title': '加载此模板？',
  'templates.replace.body': '当前内容将被替换为：{name}',
  'templates.replace.confirm': '加载模板',
  'templates.replace.confirmUnsaved': '不导出，直接加载模板',
  'modules.extract': '保存所选结构…',
  'modules.error.title': '无法插入该结构',
  'modules.promote.title': '转换为参数驱动（v2）模型？',
  'modules.promote.body': '插入该结构会把文档变成 v2 模型，模型语义摘要也随之改变。一次撤销会同时回退模型变更与这次插入。',
  'modules.promote.confirm': '转换并插入',
  'modules.promote.title.v3': '将此文档变为带资源种类的模型（v3）？',
  'modules.promote.body.v3': '插入此结构会使文档成为 v3 模型：它声明资源种类，模型语义摘要也会改变。一次撤销会同时撤回模型变更和插入。',
  'modules.promote.title.v4': '要将其变为带单位的模型（v4）吗？',
  'modules.promote.body.v4': '插入此结构会使文档成为 v4 模型：它声明单位或步长，模型语义摘要也会改变。一次撤销会同时撤回模型变更和插入。',
  'templates.desalination.name': '海水淡化工艺',
  'templates.desalination.blurb': '以工艺流程绘制的海水反渗透厂，从取水到城市和大海。城市需求遵循 24 小时示例曲线，运行规则维持各储罐。所有数字都是示例假设，不是实测数据；盐度、压力和水质不作计算。',
  'templates.coffeeRoastingBatch.name': '咖啡烘焙：一个批次',
  'templates.coffeeRoastingBatch.blurb': '一批 54 kg 的生豆从料斗经滚筒和冷却盘变成熟豆，每步一分钟。只计算豆的质量；燃烧器、后燃器和烟囱的气体与热量不作计算。所有数字都是示例假设。',
  'modules.frames.title': '不包含已保存的分组框',
  'modules.frames.insertBody': '该文件保存了分组框。以结构方式插入时不会把分组框带进你的图——其余内容照常插入。',
  'modules.frames.extractBody': '你的图中保存了分组框。它们不会写入结构文件——只有所选节点及其内部连线会被写入。',
  'modules.frames.continue': '继续',

  // 2026-10 — the strings added since the archive (the workbench redesign)
  'templates.gachaGeneral.name': '普通抽卡',
  'templates.gachaGeneral.blurb': '单个卡池，没有保底。出货率按目标抽数统计，达到目标即停止运行。',
  'templates.gachaStandard.name': '常驻抽卡',
  'templates.gachaStandard.blurb': '单个卡池，带硬保底上限：触顶后的下一抽为强制 SSR。',
  'templates.gachaPickup.name': 'UP 抽卡',
  'templates.gachaPickup.blurb': '保底加 UP 保底：出了非 UP SSR 后，下一个 SSR 必定是 UP。',
  'modules.insertSaved': '插入已保存的结构…',
  'modules.insertSaved.blurb': '把你保存的结构文件添加到此文档。',
  'modules.insertSaved.locked': '编辑锁定期间不可用',
  'modules.extract.blurb': '把所选节点及它们之间的连线保存到文件。',
} satisfies Record<TemplatesKey, string>

export default templates
