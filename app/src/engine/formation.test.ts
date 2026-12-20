import { describe, expect, it } from 'vitest'
import { battleById } from '../content'
import { siegeRing } from './formation'

describe('siegeRing', () => {
  const b = battleById.get('xiangyang')!
  const inside = (x: number, z: number, f: { pos: number[]; size: number[] }) =>
    Math.abs(x - f.pos[0]) < f.size[0] / 2 && Math.abs(z - f.pos[1]) < f.size[1] / 2

  for (const target of ['fancheng', 'xiangyang']) {
    it(`ring around ${target} stays outside every structure`, () => {
      const t = b.structures.find((s) => s.id === target)!
      const out = new Float32Array(48)
      siegeRing(t.pos, 24, b.structures, out)
      for (let i = 0; i < 24; i++) {
        const x = t.pos[0] + out[i * 2]
        const z = t.pos[1] + out[i * 2 + 1]
        for (const s of b.structures) expect(inside(x, z, s), `block ${i} inside ${s.id}`).toBe(false)
      }
    })
  }
})
