import { describe, expect, it } from 'vitest'
import { validateBattleRefs } from '../schema/battle'
import { matchPhaseIndex, resolvePhases } from '../engine/modeResolver'
import { battles } from './index'

describe.each(battles.map((b) => [b.id, b] as const))('battle %s', (_id, b) => {
  it('passes cross-reference checks', () => {
    expect(validateBattleRefs(b)).toEqual([])
  })

  it('history mode contains no story phases or story-only units', () => {
    const storyUnits = new Set(b.storyOnlyUnits.map((u) => u.id))
    for (const p of resolvePhases(b, 'history')) {
      expect(p.mode).not.toBe('story')
      for (const s of p.units) expect(storyUnits.has(s.unit)).toBe(false)
    }
  })

  it('story mode swaps replaced phases and keeps order', () => {
    const story = resolvePhases(b, 'story')
    const replaced = b.phases.filter((p) => p.replacesEventId).map((p) => p.replacesEventId)
    for (const id of replaced) expect(story.some((p) => p.id === id)).toBe(false)
    for (let i = 1; i < story.length; i++) expect(story[i].order).toBeGreaterThanOrEqual(story[i - 1].order)
  })

  it('mode switch lands on the matching phase', () => {
    const history = resolvePhases(b, 'history')
    const story = resolvePhases(b, 'story')
    for (const p of b.phases.filter((x) => x.replacesEventId)) {
      const from = history.find((h) => h.id === p.replacesEventId)
      expect(story[matchPhaseIndex(from, story)].id).toBe(p.id)
    }
  })
})

describe('catalog', async () => {
  const { wars, credits, areas } = await import('./index')
  const fs = await import('node:fs')
  const path = await import('node:path')
  const root = path.resolve(__dirname, '../../..')

  it('every war sits in a known area lane', () => {
    const ids = new Set(areas.map((a) => a.id))
    for (const w of wars) expect(ids.has(w.area)).toBe(true)
  })

  it('a battle shared by several wars belongs to the narrowest', async () => {
    const { warOfBattle } = await import('./index')
    expect(warOfBattle('xiangyang')?.id).toBe('song-yuan')
  })

  it('every linked battle exists', () => {
    for (const w of wars) for (const c of w.campaigns) if (c.battle) expect(battles.some((b) => b.id === c.battle)).toBe(true)
  })

  it('every art file exists and has a credits entry', () => {
    const credited = new Set(credits.assets.map((a) => a.file))
    for (const w of wars) {
      if (!w.art) continue
      expect(fs.existsSync(path.join(root, 'app/public', w.art))).toBe(true)
      expect(credited.has(`app/public/${w.art}`)).toBe(true)
    }
    for (const dir of ['photos', 'people'])
      for (const f of fs.readdirSync(path.join(root, 'app/public', dir))) expect(credited.has(`app/public/${dir}/${f}`), f).toBe(true)
    // every picture a battle shows is there
    for (const b of battles)
      for (const m of JSON.stringify(b).matchAll(/"file":"([^"]+)"/g)) expect(fs.existsSync(path.join(root, 'app/public', m[1])), m[1]).toBe(true)
    for (const f of fs.readdirSync(path.join(root, 'app/public/art'))) expect(credited.has(`app/public/art/${f}`)).toBe(true)
    // pipeline models (pipeline/normalize_assets.py) need a credit too
    const models = path.join(root, 'app/public/assets/models')
    if (fs.existsSync(models))
      for (const f of fs.readdirSync(models)) if (f.endsWith('.glb')) expect(credited.has(`app/public/assets/models/${f}`)).toBe(true)
  })
})

describe('strategy', async () => {
  const { strategies, warById } = await import('./index')
  const { validateStrategy } = await import('../schema/strategy')

  it('every strategic view belongs to a war and cross-references cleanly', () => {
    for (const s of strategies) {
      const war = warById.get(s.war)
      expect(war, s.war).toBeDefined()
      expect(validateStrategy(s, new Set(war!.campaigns.map((c) => c.id)))).toEqual([])
    }
  })

  it('places sit inside the theatre', () => {
    for (const s of strategies) {
      const [[s0, w0], [n0, e0]] = s.theatre
      for (const p of s.places) {
        if (p.id === 'kaiping' || p.id === 'dadu') continue // capitals may lie beyond the frame
        expect(p.at[0] >= s0 && p.at[0] <= n0 && p.at[1] >= w0 && p.at[1] <= e0, p.id).toBe(true)
      }
    }
  })
})
