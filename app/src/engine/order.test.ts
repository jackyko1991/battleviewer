import { describe, expect, it } from 'vitest'
import type { Fairway } from './fleet'
import { armyOrder, fleetKinds, fleetOrder, fleetRanks, ROLE, SHIP } from './order'

const forms = ['line', 'column', 'square', 'scattered'] as const

describe('orders of battle', () => {
  for (const f of forms)
    for (const n of [3, 12, 40, 72])
      it(`${f} of ${n}: every block has a post of its own`, () => {
        const p = armyOrder(f, n, 0.35)
        expect(p.length).toBe(n)
        if (f === 'scattered') return
        for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) expect(Math.hypot(p[i].x - p[j].x, p[i].z - p[j].z), `${i} on ${j}`).toBeGreaterThan(0.55)
      })

  it('puts horse on the wings and bows behind the spears', () => {
    const p = armyOrder('line', 72, 0.35)
    const of = (r: number) => p.filter((q) => q.role === r)
    const edge = Math.max(...of(ROLE.foot).map((q) => Math.abs(q.x)))
    expect(of(ROLE.light).some((q) => q.x > edge) && of(ROLE.light).some((q) => q.x < -edge)).toBe(true)
    expect(Math.min(...of(ROLE.archer).map((q) => q.z))).toBeGreaterThan(Math.min(...of(ROLE.foot).map((q) => q.z)))
    expect(of(ROLE.command).length).toBe(1)
  })

  const way = (room: number): Fairway => ({ length: 200, at: (s) => ({ x: s, z: 0, tx: 1, tz: 0, left: room, right: room }), find: (x, z) => ({ s: x, lat: z }) })
  for (const make of ['war', 'relief', 'rafts'] as const)
    for (const f of ['line', 'convoy', 'square'] as const)
      for (const room of [0.5, 2]) {
        it(`${make} fleet in ${f}, ${room} of water each side: all afloat, none twice`, () => {
          const kinds = fleetKinds(40, make)
          expect(fleetRanks(kinds, f).flatMap((r) => r.ships).sort((a, b) => a - b)).toEqual(kinds.map((_, i) => i))
          const out = new Float32Array(80).fill(NaN)
          fleetOrder(way(room), 100, 0, 1, kinds, f, 0, out)
          for (let i = 0; i < 40; i++) {
            expect(Math.abs(out[i * 2 + 1])).toBeLessThanOrEqual(room + 1e-6)
            for (let j = 0; j < i; j++) expect(Math.hypot(out[i * 2] - out[j * 2], out[i * 2 + 1] - out[j * 2 + 1]), `${i} on ${j}`).toBeGreaterThan(0.12)
          }
        })
      }

  it('leads with fast boats and keeps tower ships inside', () => {
    const kinds = fleetKinds(50, 'war')
    const r = fleetRanks(kinds, 'line')
    expect(r[0].ships.every((i) => kinds[i] === SHIP.fast)).toBe(true)
    expect(r.findIndex((q) => q.ships.some((i) => kinds[i] === SHIP.tower))).toBeGreaterThan(1)
  })
})
