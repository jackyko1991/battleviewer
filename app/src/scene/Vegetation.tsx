import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { fillRoadField } from './roadField'
import { catmullRom, distToPolyline, type HeightFn } from '../engine/terrain'
import { RoadNet, supplyRoads } from '../engine/roads'
import { campGates } from './Camps'
import { HouseField, pickKind, type HouseItem, type HouseKind } from './Houses'
import { hash } from '../engine/formation'
import type { Battle, Vec2 } from '../schema/battle'
import { coverAt, useLandCover, type LandCover } from './landcover'
import { BERTHS, CIVIL_LENGTH, civilBoats, docks } from './boats'
import { buildingMaterial } from './buildings'
import { moatBridge } from './kit'
import { groundPaint } from './tactical'
import { Meadow } from './Meadow'
import { Woods, type Grove } from './Woods'
import { detailScale } from './World'
import { bridgeSpan, BARBICAN_DEPTH, cityPlan, dirToWorld, toWorld, inRing } from '../engine/city'

/**
 * The lived-in countryside of an illustrated campaign map (true-scale battles with traced land cover):
 *  - woods and village groves, at true scale (Woods.tsx),
 *  - castle towns (城下町): lanes radiating from every gate, houses thinning out along them,
 *    side lanes, and farm hamlets with their own groves across the plain; lanes are painted
 *    into the ground (groundPaint), so they follow the relief.
 */
export function Countryside({ battle, height }: { battle: Battle; height: HeightFn }) {
  const land = useLandCover(battle)
  if (!battle.terrain.dem || !land) return null
  return <CountrysideInner battle={battle} height={height} land={land} />
}

type P = [number, number]

function CountrysideInner({ battle, height, land }: { battle: Battle; height: HeightFn; land: LandCover }) {
  const wl = battle.terrain.waterLevel
  const e = detailScale(battle)
  const half = battle.meta.mapSize[0] / 2

  // ground that can take a house or a tree: dry, not too steep, not in a town, fort, moat or the water
  const site = useMemo(() => {
    const towns = battle.structures.filter((s) => s.kind === 'city' || s.kind === 'fort' || s.kind === 'camp')
    const moats = battle.terrain.tributaries.map((t) => ({ path: t.path, r: t.width / 2 + 0.6 }))
    return (x: number, z: number, margin = 0) => {
      if (Math.abs(x) > half - 2 || Math.abs(z) > half - 2) return false
      const h = height(x, z)
      if (h < wl + 0.045) return false
      if (coverAt(land, x, z)[2] > 0.2) return false
      const slope = Math.abs(height(x + 0.4, z) - h) + Math.abs(height(x, z + 0.4) - h)
      if (slope > 0.2) return false
      // dry all round, not just at its middle: nothing leans out over the water
      for (const [dx, dz] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) if (height(x + dx, z + dz) < wl + 0.02) return false
      for (const s of towns) if (Math.abs(x - s.pos[0]) < s.size[0] / 2 + 1 + margin && Math.abs(z - s.pos[1]) < s.size[1] / 2 + 1 + margin) return false
      for (const m of moats) if (distToPolyline(x, z, m.path) < m.r) return false
      return true
    }
  }, [battle, height, land, wl, half])

  // ---- castle towns: lanes from the gates, houses along them, hamlets on the plain ----
  const town = useMemo(() => {
    const lanes: P[][] = []
    const trunks: P[][] = []
    const ends: P[] = [] // where a trunk road stops short of the map's edge: a village stands there
    const houses: { x: number; z: number; rot: number; s: number ; kind: HouseKind }[] = []
    const taken = new Set<string>()
    // the ground just outside a gate stays open: the road and the barbican need it
    const gatePts = battle.structures.flatMap((st) => (st.gates ?? []).map((g) => [st.pos[0] + g.at[0], st.pos[1] + g.at[1]] as P))
    // and so does the way from each bridge's landing to the nearest gate
    const landings = battle.terrain.dem
      ? battle.structures.filter((st) => st.kind === 'bridge').flatMap((st) =>
          bridgeSpan(st, height, wl).ends.map((p): P[] => [p, gatePts.reduce((m, g) => (Math.hypot(g[0] - p[0], g[1] - p[1]) < Math.hypot(m[0] - p[0], m[1] - p[1]) ? g : m), gatePts[0] ?? p)]),
        )
      : []
    lanes.push(...landings)
    const claim = (x: number, z: number) => {
      if (landings.some((l) => distToPolyline(x, z, l) < 0.2)) return false
      if (gatePts.some(([gx, gz]) => (gx - x) ** 2 + (gz - z) ** 2 < 0.4 * 0.4)) return false
      const k = `${Math.round(x / 0.15)},${Math.round(z / 0.15)}`
      if (taken.has(k)) return false
      taken.add(k)
      return true
    }
    const houseAlong = (path: P[], density: number, fall: number, seed: number) => {
      let d = 0
      for (let i = 1; i < path.length; i++) {
        const [ax, az] = path[i - 1]
        const [bx, bz] = path[i]
        const len = Math.hypot(bx - ax, bz - az)
        const tx = (bx - ax) / len
        const tz = (bz - az) / len
        for (let t = 0; t < len; t += 0.16) {
          d += 0.16
          for (const side of [-1, 1]) {
            const k = seed + i * 13.1 + t * 7.7 + side * 3.3
            if (hash(k) + 0.5 > density * Math.exp(-d / fall)) continue
            const off = side * (0.13 + Math.floor((hash(k * 1.9) + 0.5) * 2.4) * 0.17)
            const x = ax + tx * t - tz * off
            const z = az + tz * t + tx * off
            if (!site(x, z) || !claim(x, z)) continue
            houses.push({ x, z, rot: Math.atan2(tx, tz) + (hash(k * 2.3) > 0.3 ? 0 : Math.PI / 2), s: 1.25 + (hash(k * 3.1) + 0.5) * 0.35, kind: pickKind(k * 4.7, [[0, 5], [1, 2], [3, 2], [2, 1]]) })
          }
        }
      }
    }
    // the supply roads are there first; every road after them is laid into the same network
    const plans = battle.structures.flatMap((s) => (s.kind === 'city' ? [{ s, plan: cityPlan(s, e) }] : []))
    const rings = plans.map(({ s, plan }) => plan.poly.map(([x, z]) => toWorld(s, x, z) as P))
    const net = new RoadNet(half, wl, height, (x, z) => rings.some((r) => inRing(x, z, r) || distToPolyline(x, z, [...r, r[0]]) < 0.5))
    const supplyLines: P[][] = supplyRoads(battle, height).map((r) => net.add(r) as P[])
    // and the carts' way from the quay to the gate
    for (const r of battle.supplyRoutes)
      for (const b of r.branches) {
        if (b.kind !== 'street') continue
        const out = (catmullRom(b.path, 8) as P[]).filter(([x, z]) => height(x, z) > wl + 0.02 && !rings.some((q) => inRing(x, z, q)))
        if (out.length > 1 && out.every((q, i) => !i || Math.hypot(q[0] - out[i - 1][0], q[1] - out[i - 1][1]) < 1)) lanes.push(out)
      }
    // a road round each walled town, on the outer bank of its moat if it has one, that all its gates open onto
    for (const r of rings) {
      const [cx, cz] = r.reduce((a, q) => [a[0] + q[0] / r.length, a[1] + q[1] / r.length], [0, 0])
      const moat = battle.terrain.tributaries.find((t) => {
        const p = t.path as P[]
        const len = p.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0)
        return Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < len / 2 && inRing(cx, cz, p)
      })
      const mid0: P = [(r[0][0] + r[1][0]) / 2, (r[0][1] + r[1][1]) / 2] // (a ring of road closes halfway along a side, not at a corner)
      const line = moat ? (catmullRom(moat.path as P[], 8) as P[]) : [mid0, ...r.slice(1), r[0], mid0]
      const off = moat ? moat.width / 2 + 0.75 : 1
      const out: P[] = []
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]]
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (len < 1e-6) continue
        let [nx, nz] = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len]
        if (nx * (a[0] - cx) + nz * (a[1] - cz) < 0) [nx, nz] = [-nx, -nz]
        for (let t = 0; t < len; t += 0.5) {
          const q: P = [a[0] + ((b[0] - a[0]) * t) / len + nx * off, a[1] + ((b[1] - a[1]) * t) / len + nz * off]
          if (distToPolyline(q[0], q[1], line) > off - 0.05) out.push(q) // (inside a corner the offsets cross over)
        }
      }
      let run: P[] = []
      const flush = () => {
        // not quite a drawn line: people cut the corners
        for (let k = 0; k < 4; k++) run = run.map((q, i) => (i && i < run.length - 1 ? [(run[i - 1][0] + 2 * q[0] + run[i + 1][0]) / 4, (run[i - 1][1] + 2 * q[1] + run[i + 1][1]) / 4] : q))
        if (run.length > 6) lanes.push(net.add(run) as P[])
        run = []
      }
      if (!moat && out.length) out.push(out[0])
      for (const q of out) {
        if (height(q[0], q[1]) < wl + 0.03) flush()
        else {
          if (run.length && Math.hypot(q[0] - run[run.length - 1][0], q[1] - run[run.length - 1][1]) > 4) flush()
          run.push(q)
        }
      }
      flush()
    }
    const moatBridges: MoatBridge[] = []
    battle.structures.forEach((s, si) => {
      if (s.kind !== 'city' || !s.gates) return
      // the gates as the city draws them (snapped onto the wall, facing straight out of it)
      const plan = cityPlan(s, e)
      for (const [gi, g] of plan.gates.entries()) {
        const [gx, gz] = toWorld(s, g.x, g.z)
        const [ux, uz] = dirToWorld(s, g.nx, g.nz)
        const seed = si * 31.7 + gi * 7.3
        // every gate has its road: out of the gate (through its barbican), over the easiest ground
        // towards the country it faces (a river gate opens on the quay instead: see the waterfront)
        const r0 = (g.barbican ? BARBICAN_DEPTH : 0.6) * plan.gateScale
        // a moat or a stream before the gate: a bridge over it, and the road starts on the far bank
        let start: P = [gx + ux * (r0 + 0.4), gz + uz * (r0 + 0.4)]
        let wet = -1
        for (let r = r0; r <= 7; r += 0.1) {
          const x = gx + ux * r
          const z = gz + uz * r
          const isWet = height(x, z) < wl + 0.03
          if (isWet && wet < 0) wet = r
          if (!isWet && wet >= 0) {
            if (r - wet < 4.5) {
              // from the foot of the city bank to the far bank, meeting each a little above the water
              const b0 = Math.max(r0, wet - 0.2)
              const b1 = r + 0.12
              const y0 = Math.max(height(gx + ux * b0, gz + uz * b0), wl + 0.025)
              const y1 = Math.max(height(gx + ux * b1, gz + uz * b1), wl + 0.02)
              moatBridges.push({ x: gx + ux * b0, z: gz + uz * b0, y0, y1, len: b1 - b0, rot: Math.atan2(ux, uz) })
                      start = [gx + ux * (r + 0.4), gz + uz * (r + 0.4)]
            }
            break
          }
        }
        // dry ground: the same test as the moat scan above (the flood plain is only just above the water)
        const dry = (x: number, z: number) => height(x, z) >= wl + 0.03
        if (!dry(...start)) continue
        // straight on from the gate (or its bridge) to open ground, then a trunk road to the edge of the map:
        // to the nearest point of the compass the gate faces that can be reached without crossing the river
        const apron: P[] = [[gx, gz], start]
        for (let r = 0.5; r <= 1; r += 0.5) {
          const q: P = [start[0] + ux * r, start[1] + uz * r]
          const met = net.nearest(apron[apron.length - 1], 0.6) as P | null // out as far as the road round the town
          if (met) apron.push(met)
          if (met || !dry(...q)) break
          apron.push(q)
        }
        lanes.push(net.add(apron) as P[])
        const from = apron[apron.length - 1]
        const h0 = height(...from)
        let through = false
        for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1, -1, 1.3, -1.3]) {
          const [c, sn] = [Math.cos(turn), Math.sin(turn)]
          const [vx, vz] = [ux * c - uz * sn, ux * sn + uz * c]
          const r = Math.min((half - 0.6 - Math.sign(vx) * from[0]) / Math.max(1e-6, Math.abs(vx)), (half - 0.6 - Math.sign(vz) * from[1]) / Math.max(1e-6, Math.abs(vz)))
          const dest: P = [from[0] + vx * r, from[1] + vz * r]
          if (!dry(...dest) || height(...dest) - h0 > 2 || coverAt(land, ...dest)[2] > 0.3) continue
          const way = net.route(from, dest, 2)
          if (!way || way.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - way[i - 1][0], q[1] - way[i - 1][1]) : 0), 0) > r * 1.6) continue
          const laid = net.lay(way) as P[][]
          trunks.push(...laid)
          through = true
          break
        }
        if (!through) {
          // shut in by the river: the road runs on through the farmland to the farthest dry ground that way
          let far: P | null = null
          let best = 6
          for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1, -1]) {
            const [c, sn] = [Math.cos(turn), Math.sin(turn)]
            for (let r = 1; r < 60; r++) {
              const q: P = [from[0] + (ux * c - uz * sn) * r, from[1] + (ux * sn + uz * c) * r]
              if (Math.abs(q[0]) > half - 1 || Math.abs(q[1]) > half - 1 || !dry(...q) || height(...q) - h0 > 1) break
              if (r > best * 1.15) [best, far] = [r, [q[0] - (ux * c - uz * sn), q[1] - (ux * sn + uz * c)]]
            }
          }
          const way = far && net.route(from, far)
          if (way) {
            trunks.push(...(net.lay(way) as P[][]))
            ends.push(way[way.length - 1])
          }
        }
        houseAlong([...apron, ...(trunks[trunks.length - 1] && Math.hypot(trunks[trunks.length - 1][0][0] - from[0], trunks[trunks.length - 1][0][1] - from[1]) < 1.5 ? trunks[trunks.length - 1] : [])], 1.6, 7, seed)
      }
    })
    lanes.push(...trunks)
    // waterfront: where a wall faces the river, a strip of riverside houses (市肆), a stone quay
    // along the shore, jetties with boats moored at them, and a landing lane from each river gate
    const quays: P[][] = []
    const small: [number, number, number, number, Dock['kind']][] = []
    const jetties: Dock[] = []
    /** Set a dock on the shoreline nearest (x, z), square to it, unless one stands too near or the bank is not straight enough. */
    const dock = (x: number, z: number, nx: number, nz: number, kind: Dock['kind']) => {
      const edge = (px: number, pz: number) => {
        // the waterline along the normal, by halving
        let [lo, hi] = [-0.7, 0.7]
        if (height(px + nx * lo, pz + nz * lo) < wl || height(px + nx * hi, pz + nz * hi) > wl) return null
        for (let i = 0; i < 12; i++) {
          const m = (lo + hi) / 2
          if (height(px + nx * m, pz + nz * m) > wl) lo = m
          else hi = m
        }
        return [px + nx * lo, pz + nz * lo] as P
      }
      const w = kind === 0 ? 0.24 : 0.09
      const [a, m, b] = [edge(x + nz * w, z - nx * w), edge(x, z), edge(x - nz * w, z + nx * w)]
      if (!a || !b || !m) return
      const [ex, ez] = [b[0] - a[0], b[1] - a[1]]
      const len = Math.hypot(ex, ez)
      let [ox, oz] = [ez / len, -ex / len]
      if (ox * nx + oz * nz < 0) [ox, oz] = [-ox, -oz]
      // the middle of the chord, so both ends of a quay meet the bank alike
      const [px, pz] = [(a[0] + b[0] + m[0]) / 3, (a[1] + b[1] + m[1]) / 3]
      if (jetties.some((j) => Math.hypot(j.x - px, j.z - pz) < (kind === 0 && j.kind === 0 ? 1.4 : kind === 0 || j.kind === 0 ? 0.55 : 0.32))) return
      if (landings.some((l) => Math.hypot(l[0][0] - px, l[0][1] - pz) < (kind === 0 ? 0.55 : 0.3))) return
      const far = kind === 0 ? 0.5 : 0.24
      if (height(px + ox * far, pz + oz * far) > wl - 0.02) return
      jetties.push({ x: px, z: pz, rot: Math.atan2(ox, oz), kind })
    }
    // the river only: moats and side streams get no quays or jetties
    const streams = battle.terrain.tributaries.map((t) => ({ path: catmullRom(t.path as P[], 8) as P[], half: t.width / 2 + 0.6 }))
    const water = (x: number, z: number) => height(x, z) < wl + 0.02 && !streams.some((st) => distToPolyline(x, z, st.path) < st.half)
    battle.structures.forEach((s, si) => {
      if (s.kind !== 'city') return
      const poly: P[] = (s.outline ?? [[-s.size[0] / 2, -s.size[1] / 2], [s.size[0] / 2, -s.size[1] / 2], [s.size[0] / 2, s.size[1] / 2], [-s.size[0] / 2, s.size[1] / 2]]).map(([x, z]) => [s.pos[0] + x, s.pos[1] + z])
      const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length
      const cz = poly.reduce((a, p) => a + p[1], 0) / poly.length
      poly.forEach((a, ei) => {
        const b = poly[(ei + 1) % poly.length]
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const tx = (b[0] - a[0]) / len
        const tz = (b[1] - a[1]) / len
        let nx = tz
        let nz = -tx
        if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) [nx, nz] = [-nx, -nz]
        let run: P[] = []
        let jet = 1.2
        for (let t = 0.6; t < len - 0.6; t += 0.4) {
          const wx = a[0] + tx * t
          const wz = a[1] + tz * t
          let dw = -1
          for (let r = 0.6; r <= 6; r += 0.2)
            if (height(wx + nx * r, wz + nz * r) < wl + 0.02) {
              // the first water out from the wall: a quay only if it is the river, not the moat
              if (water(wx + nx * r, wz + nz * r)) dw = r
              break
            }
          if (dw < 0) {
            if (run.length > 1) quays.push(run)
            run = []
            continue
          }
          const sx = wx + nx * (dw - 0.15)
          const sz = wz + nz * (dw - 0.15)
          run.push([sx, sz])
          // one or two rows of riverside houses between the wall and the quay
          for (let r = 0.35; r < dw - 0.25; r += 0.17) for (const dt of [0, 0.135, 0.27]) {
            const k = si * 7.7 + ei * 3.1 + (t + dt) * 5.3 + r * 11
            if (hash(k) + 0.5 > 0.72) continue
            // roughly in rows, but no straighter than a waterfront ever is
            const [jr, jt] = [r + hash(k * 3.9) * 0.09, dt + hash(k * 5.7) * 0.07]
            const x = wx + nx * jr + tx * jt
            const z = wz + nz * jr + tz * jt
            const turn = Math.floor((hash(k * 7.3) + 0.5) * 2.6) * (Math.PI / 2)
            if (claim(x, z)) houses.push({ x, z, rot: Math.atan2(tx, tz) + turn + hash(k * 9.1) * 0.35, s: 0.95 + (hash(k * 2.1) + 0.5) * 0.65, kind: pickKind(k * 4.7, [[2, 1.6], [1, 2.4], [0, 4], [3, 2.6]]) })
          }
          jet -= 0.4
          if (jet <= 0) {
            jet = 0.7 + (hash(si + ei + t) + 0.5) * 1.3
            small.push([sx, sz, nx, nz, hash(si * 3 + ei + t * 2.7) > 0 ? 1 : 2])
          }
        }
        if (run.length > 1) quays.push(run)
      })
      // river gates: a landing lane to the water
      for (const g of s.gates ?? []) {
        const gx = s.pos[0] + g.at[0]
        const gz = s.pos[1] + g.at[1]
        const n = Math.hypot(g.at[0], g.at[1]) || 1
        for (let r = 0.4; r <= 6; r += 0.2)
          if (water(gx + (g.at[0] / n) * r, gz + (g.at[1] / n) * r)) {
            lanes.push([[gx, gz], [gx + (g.at[0] / n) * r, gz + (g.at[1] / n) * r]])
            // the wharf at the gate, or a little along the bank if the bridge has that place
            const [dx, dz] = [g.at[0] / n, g.at[1] / n]
            for (const o of [0, 0.6, -0.6, 1.1, -1.1, 1.7, -1.7]) dock(gx + dx * r + dz * o, gz + dz * r - dx * o, dx, dz, 0)
            break
          }
      }
    })

    // (after the wharves, which come first)
    for (const [x, z, nx, nz, kind] of small) dock(x, z, nx, nz, kind)
    // nobody lives on a wharf or its steps
    for (let i = houses.length - 1; i >= 0; i--) if (jetties.some((j) => Math.hypot(houses[i].x - j.x, houses[i].z - j.z) < (j.kind === 0 ? 0.3 : 0.16))) houses.splice(i, 1)

    // farm hamlets on the open plain: a few houses round a yard
    const hamlets: P[] = []
    for (let i = 0; i < 4000 && hamlets.length < 140; i++) {
      const x = ends[i]?.[0] ?? hash(i * 3.17 + 0.3) * 2 * (half - 6)
      const z = ends[i]?.[1] ?? hash(i * 5.71 + 1.1) * 2 * (half - 6)
      const c = coverAt(land, x, z)
      if (!ends[i] && (c[0] > 0.35 || !site(x, z, 4))) continue
      if (hamlets.some(([hx, hz]) => (hx - x) ** 2 + (hz - z) ** 2 < 36)) continue
      hamlets.push([x, z])
      // a village of 15-60 houses, thinning out from the middle
      const R = 0.4 + (hash(i * 7.3) + 0.5) * 0.55
      const nh = Math.round(R * R * 75)
      const rot = hash(i * 1.3) * Math.PI
      for (let k = 0; k < nh; k++) {
        const a = k * 2.39996 + hash(i * 9 + k) * 0.5
        const r = R * Math.sqrt((k + 0.7) / nh) * (0.9 + hash(i * 11 + k) * 0.3)
        const hx = x + Math.cos(a) * r
        const hz = z + Math.sin(a) * r
        if (site(hx, hz) && claim(hx, hz)) houses.push({ x: hx, z: hz, rot: rot + (k % 2) * (Math.PI / 2) + hash(i * 17 + k * 1.9) * 0.4, s: 1.0 + (hash(i * 13 + k) + 0.5) * 0.45, kind: pickKind(i * 13 + k * 3.3, [[3, 6], [0, 3], [2, 1]]) })
      }
    }
    // one connected road network (Prim's tree) that reads like farm country: villages link to each other
    // in chains, and only join the main roads at a few shared junctions. The roads offer a junction every
    // ~6 units and a link to one costs 1.6x its length, so a village next to a road usually ties to its
    // neighbour instead of sending its own spur (which drew a comb of parallel stubs along every road).
    const main: P[] = [...supplyLines.flat(), ...lanes.flat()]
    const JUNCTION = 6
    const ROAD_COST = 1.6
    const junctions: P[] = []
    for (const q of main) if (!junctions.some(([jx, jz]) => (jx - q[0]) ** 2 + (jz - q[1]) ** 2 < JUNCTION * JUNCTION)) junctions.push(q)
    const bestD = hamlets.map(() => Infinity)
    const bestP: (P | null)[] = hamlets.map(() => null)
    const done = hamlets.map(() => false)
    const relax = (pts: P[], cost: number) => {
      for (const [i, [hx, hz]] of hamlets.entries()) {
        if (done[i]) continue
        for (const q of pts) {
          const d = Math.hypot(q[0] - hx, q[1] - hz) * cost
          if (d < bestD[i]) [bestD[i], bestP[i]] = [d, q]
        }
      }
    }
    if (!junctions.length && hamlets.length) {
      done[0] = true
      relax([hamlets[0]], 1)
    }
    relax(junctions, ROAD_COST)
    for (;;) {
      let i = -1
      for (let j = 0; j < hamlets.length; j++) if (!done[j] && bestP[j] && (i < 0 || bestD[j] < bestD[i])) i = j
      if (i < 0) break
      done[i] = true
      const to = bestP[i]!
      const track = net.route(hamlets[i], to) as P[] | null
      // a village on the far bank is tied to its own side later (joinNetwork), not ferried across
      if (!track) {
        relax([hamlets[i]], 1)
        continue
      }
      lanes.push(...(net.lay(track) as P[][]))
      // the new village, and its track's far end, are now places others can tie to
      relax([hamlets[i], ...track.filter((_, k) => k % 3 === 0)], 1)
    }
    lanes.push(...joinNetwork(battle, height, wl, lanes, supplyLines, net))
    lanes.push(...addLoops(lanes, supplyLines, hamlets, net))
    // no house stands in the road
    const fine = new Set<number>()
    const cellOf = (x: number, z: number) => Math.floor((z + half) / 0.06) * 10000 + Math.floor((x + half) / 0.06)
    for (const l of [...lanes, ...supplyLines])
      for (let k = 1; k < l.length; k++) {
        const n = Math.ceil(Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]) / 0.05)
        for (let t = 0; t <= n; t++) fine.add(cellOf(l[k - 1][0] + ((l[k][0] - l[k - 1][0]) * t) / n, l[k - 1][1] + ((l[k][1] - l[k - 1][1]) * t) / n))
      }
    const inRoad = (x: number, z: number) => [-0.06, 0, 0.06].some((dx) => [-0.06, 0, 0.06].some((dz) => fine.has(cellOf(x + dx, z + dz))))
    for (let i = houses.length - 1; i >= 0; i--) if (inRoad(houses[i].x, houses[i].z)) houses.splice(i, 1)
    return { lanes, trunks, houses, hamlets, quays, jetties, moatBridges }
  }, [battle, site, height, land, wl, half])

  // paint the lanes into the ground (pale beaten earth with a darker edge)
  useEffect(() => {
    const g = groundPaint()
    const k = g.canvas.width / (2 * half)
    const P = ([x, z]: P): [number, number] => [(x + half) * k, (z + half) * k]
    g.ctx.clearRect(0, 0, g.canvas.width, g.canvas.height)
    g.ctx.lineJoin = g.ctx.lineCap = 'round'
    const draw = (pts: P[], w: number, style: string) => {
      const s = pts.length > 2 ? catmullRom(pts as Vec2[], 6) : pts
      g.ctx.beginPath()
      let down = false // the brush is lifted over water, or the road would show on the river bed
      for (let i = 1; i < s.length; i++) {
        const [ax, az] = s[i - 1]
        const [bx, bz] = s[i]
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.1))
        for (let t = i > 1 ? 1 : 0; t <= n; t++) {
          const x = ax + ((bx - ax) * t) / n
          const z = az + ((bz - az) * t) / n
          if (height(x, z) < wl + 0.012) down = false
          else if (down) g.ctx.lineTo(...P([x, z]))
          else {
            g.ctx.moveTo(...P([x, z]))
            down = true
          }
        }
      }
      g.ctx.strokeStyle = style
      g.ctx.lineWidth = w
      g.ctx.stroke()
    }
    for (const q of town.quays) draw(q, 1.6, 'rgba(150, 134, 104, 0.55)') // the trodden waterfront
    for (const l of town.lanes) draw(l, 2.4, 'rgba(120, 100, 70, 0.45)')
    for (const l of town.lanes) draw(l, 1.2, 'rgba(206, 186, 140, 0.85)')
    for (const l of town.trunks) draw(l, 3, 'rgba(120, 100, 70, 0.45)')
    for (const l of town.trunks) draw(l, 1.8, 'rgba(214, 195, 148, 0.92)')
    const roads: P[][] = [...town.lanes]
    for (const rp of supplyRoads(battle, height) as P[][]) {
      draw(rp, 3.4, 'rgba(120, 100, 70, 0.45)')
      draw(rp, 2, 'rgba(222, 204, 158, 0.95)')
      roads.push(rp)
    }
    // camps: the grass trodden to earth, most where most feet go
    for (const s of battle.structures) {
      if (s.kind !== 'fort' && s.kind !== 'camp') continue
      const R = Math.min(s.size[0], s.size[1]) / 2
      const worn = (x: number, z: number, r: number, a: number) => {
        const [px, pz] = P([s.pos[0] + x, s.pos[1] + z])
        const f = g.ctx.createRadialGradient(px, pz, 0, px, pz, r * k)
        f.addColorStop(0, `rgba(164, 138, 96, ${a})`)
        f.addColorStop(0.65, `rgba(158, 134, 92, ${a * 0.8})`)
        f.addColorStop(1, 'rgba(150, 128, 88, 0)')
        g.ctx.fillStyle = f
        g.ctx.fillRect(px - r * k, pz - r * k, 2 * r * k, 2 * r * k)
      }
      worn(0, 0, R * (s.kind === 'fort' ? 1.05 : 1.15), s.kind === 'fort' ? 0.95 : 0.5)
      for (let i = 0; i < 26; i++) worn(hash(i * 3.7) * 1.7 * R, hash(i * 5.3 + 1) * 1.7 * R, R * (0.14 + (hash(i * 2.1) + 0.5) * 0.16), 0.55)
      for (const a of campGates(s)) draw([[s.pos[0], s.pos[1]], [s.pos[0] + Math.sin(a) * R, s.pos[1] + Math.cos(a) * R]], 1.6, 'rgba(206, 186, 140, 0.8)')
    }
    g.tex.needsUpdate = true
    // the farm plots are laid out from these roads (terrain shader)
    fillRoadField(roads, half)
  }, [town, battle, half, height, wl])

  const houseItems = useMemo(
    (): HouseItem[] => town.houses.map((hs) => ({ x: hs.x, y: height(hs.x, hs.z), z: hs.z, rot: hs.rot, scale: hs.s * e * 1.14, kind: hs.kind })),
    [town, height, e],
  )

  // ---- woods: kept off roads, houses and walled places ----
  const clear = useMemo(() => {
    const cell = 0.08
    const n = Math.ceil((2 * half) / cell)
    const used = new Uint8Array(n * n)
    const mark = (x: number, z: number, r: number) => {
      const [i0, i1] = [Math.max(0, Math.floor((x - r + half) / cell)), Math.min(n - 1, Math.floor((x + r + half) / cell))]
      const [j0, j1] = [Math.max(0, Math.floor((z - r + half) / cell)), Math.min(n - 1, Math.floor((z + r + half) / cell))]
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) used[j * n + i] = 1
    }
    const line = (p: P[], r: number) => {
      const q = p.length > 2 ? (catmullRom(p as Vec2[], 6) as P[]) : p
      for (let k = 1; k < q.length; k++) {
        const m = Math.ceil(Math.hypot(q[k][0] - q[k - 1][0], q[k][1] - q[k - 1][1]) / cell)
        for (let t = 0; t <= m; t++) mark(q[k - 1][0] + ((q[k][0] - q[k - 1][0]) * t) / m, q[k - 1][1] + ((q[k][1] - q[k - 1][1]) * t) / m, r)
      }
    }
    for (const l of [...town.lanes, ...town.quays]) line(l, 0.08)
    for (const l of town.trunks) line(l, 0.13)
    for (const r of supplyRoads(battle, height)) line(r as P[], 0.1)
    for (const h of town.houses) mark(h.x, h.z, 0.07)
    const walled = battle.structures.filter((s) => s.kind === 'city' || s.kind === 'fort' || s.kind === 'camp').map((s) => [s.pos[0], s.pos[1], s.size[0] / 2 + 0.5, s.size[1] / 2 + 0.5])
    return (x: number, z: number) => {
      if (walled.some(([cx, cz, a, b]) => Math.abs(x - cx) < a && Math.abs(z - cz) < b)) return false
      const i = Math.floor((x + half) / cell)
      const j = Math.floor((z + half) / cell)
      return i >= 0 && j >= 0 && i < n && j < n && !used[j * n + i]
    }
  }, [town, battle, half, height])
  const groves = useMemo((): Grove[] => town.hamlets.map(([x, z], i) => ({ x, z, r: 0.9 + (hash(i * 3.9) + 0.5) * 0.7 })), [town])

  return (
    <>
      <HouseField items={houseItems} half={half} y={wl} />
      <Woods land={land} height={height} wl={wl} half={half} clear={clear} groves={groves} />
      <Meadow land={land} height={height} wl={wl} half={half} clear={clear} />
      <Docks docks={town.jetties} height={height} wl={wl} />
      <MoatBridges bridges={town.moatBridges} wl={wl} />
    </>
  )
}

type Dock = { x: number; z: number; rot: number; kind: 0 | 1 | 2 }

/**
 * Docks (碼頭, 渡口) set exactly on the waterline and square to it, with civilian boats at their berths: a
 * stone wharf below each river gate, timber landings and water steps along the rest of the front (boats.ts).
 */
function Docks({ docks: list, height, wl }: { docks: Dock[]; height: HeightFn; wl: number }) {
  const geos = useMemo(() => ({ dock: docks(), boat: civilBoats(true) }), [])
  const boats = useMemo(() => {
    const out: { x: number; z: number; rot: number }[][] = geos.boat.map(() => [])
    list.forEach((d, i) =>
      BERTHS[d.kind].forEach(([bx, bz, turn, room], j) => {
        const r = hash(i * 7.3 + j * 3.1) + 0.5
        if (r > 0.82) return // an empty berth
        // the largest that fits, or sometimes a smaller one
        const fits = CIVIL_LENGTH.map((l, k) => [l, k]).filter(([l]) => l <= room + 0.5).sort((p, q) => q[0] - p[0])
        const k = fits[Math.min(fits.length - 1, Math.floor(r * 2.4))][1]
        const [c, s] = [Math.cos(d.rot), Math.sin(d.rot)]
        const [lx, lz] = [bx / 100, bz / 100]
        const [x, z] = [d.x + lx * c + lz * s, d.z - lx * s + lz * c]
        if (height(x, z) < wl - 0.015) out[k].push({ x, z, rot: d.rot + turn + hash(i * 3.7 + j) * 0.08 })
      }),
    )
    return out
  }, [list, geos, height, wl])
  const at = useMemo(() => [0, 1, 2].map((k) => list.filter((d) => d.kind === k)), [list])
  return (
    <>
      {geos.dock.map((g, k) => <Placed key={`d${k}`} geometry={g} items={at[k]} y={wl} />)}
      {geos.boat.map((g, k) => <Placed key={`b${k}`} geometry={g} items={boats[k]} y={wl} afloat />)}
    </>
  )
}

/** Copies of one building or boat, each at its place and turn. */
function Placed({ geometry, items, y, afloat }: { geometry: THREE.BufferGeometry; items: { x: number; z: number; rot: number }[]; y: number; afloat?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    if (!ref.current) return
    const m = new THREE.Matrix4()
    items.forEach((d, i) => ref.current!.setMatrixAt(i, m.makeRotationY(d.rot).setPosition(d.x, y, d.z)))
    ref.current.instanceMatrix.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [items, y])
  if (!items.length) return null
  return <instancedMesh key={items.length} ref={ref} args={[geometry, buildingMaterial(afloat ? 'moored' : 'placed'), items.length]} castShadow receiveShadow />
}

/**
 * Make the roads one network: group every lane (and the supply roads, and the floating bridges,
 * which link the two banks) into connected pieces, then join each stray piece to the main network by
 * a track over the easiest ground, never straight across the river. Returns the new tracks.
 */
function joinNetwork(battle: Battle, height: HeightFn, wl: number, lanes: P[][], supply: P[][], net: RoadNet) {
  type Piece = { pts: P[]; draw: boolean }
  const pieces: Piece[] = lanes.filter((l) => l.length > 1).map((l) => ({ pts: l, draw: true }))
  for (const l of supply) if (l.length > 1) pieces.push({ pts: l, draw: false })
  for (const st of battle.structures) {
    if (st.kind !== 'bridge') continue
    const th = (-st.rotation * Math.PI) / 180
    const half = st.size[1] / 2 + 0.6
    const [dx, dz] = [Math.sin(th) * half, Math.cos(th) * half]
    pieces.push({ pts: [[st.pos[0] - dx, st.pos[1] - dz], [st.pos[0], st.pos[1]], [st.pos[0] + dx, st.pos[1] + dz]], draw: false })
  }
  // union-find over pieces that touch (any two points within 0.9 units), via a 1-unit grid
  const parent = pieces.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const grid = new Map<string, number[]>()
  const key = (x: number, z: number) => `${Math.floor(x)},${Math.floor(z)}`
  pieces.forEach((pc, i) => {
    // densify long segments so a junction mid-segment still registers
    for (let k = 0; k < pc.pts.length; k++) {
      const [ax, az] = pc.pts[k]
      const [bx, bz] = pc.pts[Math.min(k + 1, pc.pts.length - 1)]
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.7))
      for (let t = 0; t < n; t++) {
        const x = ax + ((bx - ax) * t) / n
        const z = az + ((bz - az) * t) / n
        for (let gx = -1; gx <= 1; gx++)
          for (let gz = -1; gz <= 1; gz++)
            for (const j of grid.get(key(x + gx, z + gz)) ?? []) {
              const q = pieces[j].pts
              if (q.some(([qx, qz]) => (qx - x) ** 2 + (qz - z) ** 2 < 0.81)) parent[find(i)] = find(j)
            }
        const kk = key(x, z)
        const cell = grid.get(kk)
        if (cell) {
          if (cell[cell.length - 1] !== i) cell.push(i)
        } else grid.set(kk, [i])
      }
    }
  })
  const groups = new Map<number, number[]>()
  pieces.forEach((_, i) => {
    const r = find(i)
    groups.set(r, [...(groups.get(r) ?? []), i])
  })
  const size = (g: number[]) => g.reduce((a, i) => a + pieces[i].pts.length, 0)
  const order = [...groups.values()].sort((a, b) => size(b) - size(a))
  // a straight line between two points that crosses the river (or a wide stretch of water)
  const wet = (a: P, b: P) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5)
    let run = 0
    for (let t = 1; t < n; t++) {
      if (height(a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n) < wl + 0.02) {
        if (++run > 4) return true
      } else run = 0
    }
    return false
  }
  // join the pieces as a tree over the shortest dry links (Kruskal): every pair of pieces that can be
  // linked without crossing the river, nearest first. (Joining each only to the biggest piece left
  // the pieces on the other bank from it unjoined, even to each other.)
  const tracks: P[][] = []
  const gpts = order.map((g) => g.flatMap((i) => pieces[i].pts).filter((_, k, arr) => k % 2 === 0 || k === arr.length - 1))
  const links: [number, number, number, P, P][] = []
  for (let x = 0; x < gpts.length; x++)
    for (let y = x + 1; y < gpts.length; y++) {
      // the closest few point pairs between the two pieces; the first that stays dry
      const cand: [number, P, P][] = []
      for (const pa of gpts[x])
        for (const pb of gpts[y]) {
          const d = (pa[0] - pb[0]) ** 2 + (pa[1] - pb[1]) ** 2
          if (cand.length < 24 || d < cand[cand.length - 1][0]) {
            cand.push([d, pa, pb])
            cand.sort((u, v) => u[0] - v[0])
            if (cand.length > 24) cand.pop()
          }
        }
      const ok = cand.find(([, pa, pb]) => !wet(pa, pb))
      if (ok) links.push([ok[0], x, y, ok[1], ok[2]])
    }
  links.sort((u, v) => u[0] - v[0])
  const gp = order.map((_, i) => i)
  const gf = (i: number): number => (gp[i] === i ? i : (gp[i] = gf(gp[i])))
  for (const [, x, y, pa, pb] of links) {
    if (gf(x) === gf(y)) continue
    const t = net.route(pa, pb, 4) as P[] | null
    if (!t) continue // more than a ford
    gp[gf(x)] = gf(y)
    tracks.push(...(net.lay(t) as P[][]))
  }
  return tracks
}

/**
 * A tree of roads leaves every gate road and village track a dead end, and two villages a field apart
 * can be an hour's walk apart by road. Real farm country has loops: link two places (villages) when the road between them is far longer than the straight line,
 * nearest pairs first, by a track over the easiest ground that keeps off the river and out of the
 * walled cities (RoadNet). Returns the new tracks.
 */
function addLoops(lanes: P[][], supply: P[][], hamlets: P[], net: RoadNet) {
  // the network as a graph: every road point a node (points in the same 0.3-unit cell are one)
  const ids = new Map<string, number>()
  const adj: [number, number][][] = []
  const node = ([x, z]: P) => {
    const k = `${Math.round(x / 0.3)},${Math.round(z / 0.3)}`
    let i = ids.get(k)
    if (i === undefined) {
      ids.set(k, (i = adj.length))
      adj.push([])
    }
    return i
  }
  const addLine = (l: P[]) => {
    for (let k = 1; k < l.length; k++) {
      const a = node(l[k - 1])
      const b = node(l[k])
      if (a === b) continue
      const d = Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1])
      adj[a].push([b, d])
      adj[b].push([a, d])
    }
  }
  for (const l of lanes) addLine(l)
  for (const l of supply) addLine(l)
  // road distance from a to b, given up beyond `cap`
  const roadDist = (a: number, b: number, cap: number) => {
    const dist = new Map<number, number>([[a, 0]])
    const open: [number, number][] = [[0, a]]
    while (open.length) {
      let m = 0
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[m][0]) m = i
      const [d, u] = open[m]
      open[m] = open[open.length - 1]
      open.pop()
      if (u === b) return d
      if (d > cap || d > (dist.get(u) ?? Infinity)) continue
      for (const [v, w] of adj[u]) {
        const nd = d + w
        if (nd < (dist.get(v) ?? Infinity) && nd <= cap) {
          dist.set(v, nd)
          open.push([nd, v])
        }
      }
    }
    return Infinity
  }
  const places = hamlets.map((p) => ({ p, reach: 10 }))
  const pairs: [number, number, number][] = []
  for (let i = 0; i < places.length; i++)
    for (let j = i + 1; j < places.length; j++) {
      const d = Math.hypot(places[i].p[0] - places[j].p[0], places[i].p[1] - places[j].p[1])
      if (d > 2 && d < Math.max(places[i].reach, places[j].reach)) pairs.push([d, i, j])
    }
  pairs.sort((a, b) => a[0] - b[0])
  const tracks: P[][] = []
  for (const [d, i, j] of pairs) {
    if (tracks.length >= 70) break
    const a = places[i].p
    const b = places[j].p
    if (roadDist(node(a), node(b), d * 2.4) <= d * 2.4) continue // already close by road
    const t = net.route(a, b, 1) as P[] | null
    if (!t) continue // through water
    let len = 0
    for (let k = 1; k < t.length; k++) len += Math.hypot(t[k][0] - t[k - 1][0], t[k][1] - t[k - 1][1])
    if (len > d * 1.6) continue // round a hill or a marsh: not worth a track
    for (const l of net.lay(t) as P[][]) {
      tracks.push(l)
      addLine(l)
    }
  }
  return tracks
}

/** A drawbridge (吊橋) over the moat before a gate: from the gate threshold to the far bank. */
type MoatBridge = { x: number; z: number; y0: number; y1: number; len: number; rot: number }

/** The timber bridges before the city gates (kit.ts), one mesh each. */
function MoatBridges({ bridges, wl }: { bridges: MoatBridge[]; wl: number }) {
  const geos = useMemo(() => bridges.map((b) => moatBridge(b.len * 100, 0, (b.y1 - b.y0) * 100, (wl - b.y0) * 100)), [bridges, wl])
  useEffect(() => () => geos.forEach((g) => g.dispose()), [geos])
  return (
    <>
      {bridges.map((b, i) => (
        <mesh key={i} geometry={geos[i]} position={[b.x, b.y0, b.z]} rotation-y={b.rot} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.92} />
        </mesh>
      ))}
    </>
  )
}
