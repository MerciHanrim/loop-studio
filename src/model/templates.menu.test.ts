import { describe, expect, it } from 'vitest'
import { MENU_TEMPLATES, TEMPLATES } from './templates'

// 0.28.1 (Hanrim / Lumi, 2026-10-14) took Early MMO out of the menu as a
// developer stress fixture; 0.30.0 (Hanrim / Lumi, 2026-10-24) puts it back,
// unchanged: the same entry, its start framing and its edit lock. 2026-11-07
// (Hanrim / Lumi): the two basic examples leave the menu, because beside the
// others they show too little. Their files and checks stay. 2026-12-16
// (Hanrim / Lumi): the General and Standard gachas leave the menu too, the same
// way — the 3-zone comparison shows their rules side by side, and the Pickup
// gacha is the single banner to edit. Their entries stay, so documents opened
// from them still switch language.

describe('the Templates the menu offers', () => {
  it('are every Template but the two basic examples and two single-banner gachas, in the same order (Desalination → Coffee roasting batch → Coffee → 3-zone gacha → MMO → Pickup gacha)', () => {
    // 2026-10-20: the general gacha (docs/gacha-general.md), the standard
    // gacha (docs/gacha-standard.md) and the pickup gacha (docs/gacha-pickup.md),
    // before the 3-zone comparison. #471 (2026-11-04): the desalination plant
    // after the two basic examples and before Coffee, so Coffee → MMO → Gacha
    // (Hanrim, 2026-09-13) stays adjacent as decided. 2026-11-13: the coffee roasting
    // batch after the desalination process, the two process examples together.
    // 2026-12-16: the games are the 3-zone comparison, Early MMO, then the
    // Pickup gacha
    expect(MENU_TEMPLATES.map((t) => t.id)).toEqual([
      'desalination',
      'coffee-roasting-batch',
      'coffee-roastery',
      'gacha-banner-zones',
      'mmo-progression',
      'gacha-pickup',
    ])
    expect(TEMPLATES.filter((t) => t.menu === false).map((t) => t.id)).toEqual([
      'equilibrium',
      'deadlock',
      'gacha-general',
      'gacha-standard',
    ])
  })
  it('Early MMO comes back with its start framing; it opens editable since issue #428 (locked until v0.31.0)', () => {
    const mmo = TEMPLATES.find((t) => t.id === 'mmo-progression')!
    expect(mmo.initialView).toEqual({
      rect: { x: 44, y: -4, width: 927, height: 368 },
      minZoom: 0.6,
      keep: { x: 48, y: 36, width: 1188, height: 200 },
    })
    expect(mmo.recommendedRunConfig?.canvasLocked).toBeUndefined()
    // the one Template that still opts into the lock, by its own decision (GZ2/GZ3)
    expect(TEMPLATES.filter((t) => t.recommendedRunConfig?.canvasLocked === true).map((t) => t.id)).toEqual(['gacha-banner-zones'])
  })
})
