import { describe, expect, it } from 'vitest'
import { siegeLines } from './siege'

const square = [[-8, -6], [8, -6], [8, 6], [-8, 6]]
const south = { pos: [0, 12], outline: square }
const north = { pos: [0, -12], outline: square }
// a river between the two towns, and a moat round the southern one
const moat = (x: number, z: number) => {
  const d = Math.max(Math.abs(x) - 8, Math.abs(z - 12) - 6)
  return d > 1 && d < 3
}
const wet = (x: number, z: number) => Math.abs(z) < 6 || moat(x, z)
const lines = siegeLines([south, north], 72, wet, (x, z) => !wet(x, z))

describe('siegeLines', () => {
  it('places everyone, on dry ground, outside the moat and out of bowshot', () => {
    expect(lines).toHaveLength(72)
    for (const p of lines) {
      expect(wet(p.x, p.z)).toBe(false)
      const t = p.z > 0 ? south : north
      expect(Math.max(Math.abs(p.x) - 8, Math.abs(p.z - t.pos[1]) - 6)).toBeGreaterThan(p.z > 0 ? 3 : 1.6)
    }
  })
  it('besieges both towns', () => {
    const n = lines.filter((p) => p.z < 0).length
    expect(n).toBeGreaterThan(20)
    expect(n).toBeLessThan(52)
  })
  it('follows the walls: the front facing the long south wall is nearly straight', () => {
    const z = lines.filter((p) => p.z > 18 && Math.abs(p.x) < 6 && p.depth === 0).map((p) => p.z)
    expect(z.length).toBeGreaterThan(3)
    expect(Math.max(...z) - Math.min(...z)).toBeLessThan(2.6)
  })
  it('faces the walls', () => {
    for (const p of lines.filter((q) => q.z > 23 && Math.abs(q.x) < 6)) expect(Math.cos(p.yaw)).toBeGreaterThan(0.9)
  })
})
