import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { catmullRom, distToPolyline, fbm, type HeightFn } from '../engine/terrain'
import { roadPath } from '../engine/roads'
import { HouseSet, pickKind, type HouseItem, type HouseKind } from './Houses'
import { hash } from '../engine/formation'
import type { Battle, Vec2 } from '../schema/battle'
import { ModelOr, type Instance } from './InstancedModel'
import { coverAt, useLandCover, type LandCover } from './landcover'
import { groundPaint } from './tactical'
import { detailScale } from './World'

/**
 * The lived-in countryside of an illustrated campaign map (true-scale battles with traced land cover):
 *  - groves: clumps of small trees round farms, along field edges and in village groves,
 *  - grass tufts on the green fields (they read as texture from above, as grass up close),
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
    const towns = battle.structures.filter((s) => s.kind === 'city' || s.kind === 'fort')
    const moats = battle.terrain.tributaries.map((t) => ({ path: t.path, r: t.width / 2 + 0.6 }))
    return (x: number, z: number, margin = 0) => {
      if (Math.abs(x) > half - 2 || Math.abs(z) > half - 2) return false
      const h = height(x, z)
      if (h < wl + 0.12) return false
      if (coverAt(land, x, z)[2] > 0.2) return false
      const slope = Math.abs(height(x + 0.4, z) - h) + Math.abs(height(x, z + 0.4) - h)
      if (slope > 0.35) return false
      for (const s of towns) if (Math.abs(x - s.pos[0]) < s.size[0] / 2 + 1 + margin && Math.abs(z - s.pos[1]) < s.size[1] / 2 + 1 + margin) return false
      for (const m of moats) if (distToPolyline(x, z, m.path) < m.r) return false
      return true
    }
  }, [battle, height, land, wl, half])

  // ---- castle towns: lanes from the gates, houses along them, hamlets on the plain ----
  const town = useMemo(() => {
    const lanes: P[][] = []
    const houses: { x: number; z: number; rot: number; s: number ; kind: HouseKind }[] = []
    const taken = new Set<string>()
    // the ground just outside a gate stays open: the road and the barbican need it
    const gatePts = battle.structures.flatMap((st) => (st.gates ?? []).map((g) => [st.pos[0] + g.at[0], st.pos[1] + g.at[1]] as P))
    const claim = (x: number, z: number) => {
      if (gatePts.some(([gx, gz]) => (gx - x) ** 2 + (gz - z) ** 2 < 2.2 * 2.2)) return false
      const k = `${Math.round(x / 0.42)},${Math.round(z / 0.42)}`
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
        for (let t = 0; t < len; t += 0.5) {
          d += 0.5
          for (const side of [-1, 1]) {
            const k = seed + i * 13.1 + t * 7.7 + side * 3.3
            if (hash(k) + 0.5 > density * Math.exp(-d / fall)) continue
            const off = side * (0.42 + (hash(k * 1.9) + 0.5) * 0.3)
            const x = ax + tx * t - tz * off
            const z = az + tz * t + tx * off
            if (!site(x, z) || !claim(x, z)) continue
            houses.push({ x, z, rot: Math.atan2(tx, tz) + (hash(k * 2.3) > 0.3 ? 0 : Math.PI / 2), s: 0.85 + (hash(k * 3.1) + 0.5) * 0.35, kind: pickKind(k * 4.7, [[0, 5], [1, 2], [3, 2], [2, 1]]) })
          }
        }
      }
    }
    const wander = (start: P, dir: P, len: number, seed: number): P[] => {
      const pts: P[] = [start]
      let [x, z] = start
      let a = Math.atan2(dir[1], dir[0])
      for (let s = 0; s < len; s += 1.5) {
        a += fbm(seed + s * 0.07, seed * 0.3) * 0.35
        x += Math.cos(a) * 1.5
        z += Math.sin(a) * 1.5
        if (Math.abs(x) > half - 1 || Math.abs(z) > half - 1 || height(x, z) < wl + 0.1 || coverAt(land, x, z)[2] > 0.3) break
        pts.push([x, z])
      }
      return pts
    }
    const gateRoads: P[][] = []
    const moatBridges: { x: number; z: number; len: number; rot: number }[] = []
    battle.structures.forEach((s, si) => {
      if (s.kind !== 'city' || !s.gates) return
      for (const [gi, g] of s.gates.entries()) {
        const gx = s.pos[0] + g.at[0]
        const gz = s.pos[1] + g.at[1]
        const dx = g.at[0]
        const dz = g.at[1]
        const n = Math.hypot(dx, dz) || 1
        const seed = si * 31.7 + gi * 7.3
        // every gate has its road: out of the gate, over the easiest ground towards the country it faces
        // (a river gate opens on the quay instead: see the waterfront)
        const ux = dx / n
        const uz = dz / n
        // a moat or a stream before the gate: a bridge over it, and the road starts on the far bank
        let start: P = [gx + ux * 1.2, gz + uz * 1.2]
        let wet = -1
        for (let r = 0.5; r <= 7; r += 0.1) {
          const x = gx + ux * r
          const z = gz + uz * r
          const isWet = height(x, z) < wl + 0.03
          if (isWet && wet < 0) wet = r
          if (!isWet && wet >= 0) {
            if (r - wet < 4.5) {
              moatBridges.push({ x: gx + ux * ((wet + r) / 2), z: gz + uz * ((wet + r) / 2), len: r - wet + 0.5, rot: Math.atan2(ux, uz) })
              lanes.push([[gx, gz], [gx + ux * (r + 0.4), gz + uz * (r + 0.4)]])
              start = [gx + ux * (r + 0.4), gz + uz * (r + 0.4)]
            }
            break
          }
        }
        if (height(...start) < wl + 0.1) continue
        let dest: P | null = null
        const reach = 18 + (hash(seed) + 0.5) * 14
        for (let r = 2; r <= reach; r += 1) {
          const x = start[0] + ux * r
          const z = start[1] + uz * r
          if (Math.abs(x) > half - 1 || Math.abs(z) > half - 1 || height(x, z) < wl + 0.1 || coverAt(land, x, z)[2] > 0.3) break
          dest = [x, z]
        }
        if (!dest || Math.hypot(dest[0] - start[0], dest[1] - start[1]) < 4) continue
        const main: P[] = [[gx, gz], ...(roadPath(battle, height, [start, dest]) as P[])]
        lanes.push(main)
        gateRoads.push(main)
        houseAlong(main, 1.6, 7, seed)
        // side lanes every few hundred metres
        for (let i = 2; i < main.length - 1; i += 3) {
          const [ax, az] = main[i - 1]
          const [bx, bz] = main[i]
          for (const side of [-1, 1]) {
            if (hash(seed + i * 4.1 + side) > 0.15) continue
            const len = Math.hypot(bx - ax, bz - az) || 1
            const lane = wander([bx, bz], [(-(bz - az) / len) * side, ((bx - ax) / len) * side], 5 + (hash(seed + i) + 0.5) * 6, seed + i * 2.9 + side)
            if (lane.length < 2) continue
            lanes.push(lane)
            houseAlong(lane, 1.0, 5, seed + i * 9.7 + side)
          }
        }
      }
    })
    // waterfront: where a wall faces the river, a strip of riverside houses (市肆), a stone quay
    // along the shore, jetties with boats moored at them, and a landing lane from each river gate
    const quays: P[][] = []
    const jetties: { x: number; z: number; rot: number }[] = []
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
          for (const r of [1.0, 1.65]) {
            const k = si * 7.7 + ei * 3.1 + t * 5.3 + r
            if (r > dw - 0.45 || hash(k) + 0.5 > 0.8) continue
            const x = wx + nx * r
            const z = wz + nz * r
            if (claim(x, z)) houses.push({ x, z, rot: Math.atan2(tx, tz), s: 0.75 + (hash(k * 2.1) + 0.5) * 0.3, kind: pickKind(k * 4.7, [[2, 4], [1, 3], [0, 3]]) })
          }
          jet -= 0.4
          if (jet <= 0) {
            jet = 2.2 + (hash(si + ei + t) + 0.5) * 0.8
            jetties.push({ x: sx, z: sz, rot: Math.atan2(nx, nz) })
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
            jetties.push({ x: gx + (g.at[0] / n) * r, z: gz + (g.at[1] / n) * r, rot: Math.atan2(g.at[0] / n, g.at[1] / n) })
            break
          }
      }
    })

    // farm hamlets on the open plain: a few houses round a yard
    const hamlets: P[] = []
    for (let i = 0; i < 4000 && hamlets.length < 140; i++) {
      const x = hash(i * 3.17 + 0.3) * 2 * (half - 6)
      const z = hash(i * 5.71 + 1.1) * 2 * (half - 6)
      const c = coverAt(land, x, z)
      if (c[0] > 0.35 || !site(x, z, 4)) continue
      if (hamlets.some(([hx, hz]) => (hx - x) ** 2 + (hz - z) ** 2 < 36)) continue
      hamlets.push([x, z])
      const nh = 3 + Math.floor((hash(i * 7.3) + 0.5) * 6)
      const rot = hash(i * 1.3) * Math.PI
      for (let k = 0; k < nh; k++) {
        const a = (k / nh) * Math.PI * 2 + hash(i * 9 + k)
        const r = 0.5 + (hash(i * 11 + k) + 0.5) * 0.9
        const hx = x + Math.cos(a) * r
        const hz = z + Math.sin(a) * r
        if (site(hx, hz) && claim(hx, hz)) houses.push({ x: hx, z: hz, rot: rot + (k % 2) * (Math.PI / 2), s: 0.8 + (hash(i * 13 + k) + 0.5) * 0.3, kind: pickKind(i * 13 + k * 3.3, [[3, 6], [0, 3], [2, 1]]) })
      }
    }
    // one connected road network (Prim's tree): start from the supply roads and the gate roads, then
    // join the nearest unconnected hamlet to the nearest point already on the network, by a track that
    // follows the ground. Nothing dangles on its own.
    const net: P[] = []
    for (const r of battle.supplyRoutes) if (r.kind === 'road' || r.kind === 'cart') net.push(...(roadPath(battle, height, r.path) as P[]))
    for (const ln of gateRoads) net.push(...ln)
    const bestD = hamlets.map(() => Infinity)
    const bestP: (P | null)[] = hamlets.map(() => null)
    const done = hamlets.map(() => false)
    const relax = (pts: P[]) => {
      for (const [i, [hx, hz]] of hamlets.entries()) {
        if (done[i]) continue
        for (const q of pts) {
          const d = (q[0] - hx) ** 2 + (q[1] - hz) ** 2
          if (d < bestD[i]) [bestD[i], bestP[i]] = [d, q]
        }
      }
    }
    if (!net.length && hamlets.length) {
      done[0] = true
      net.push(hamlets[0])
    }
    relax(net)
    for (;;) {
      let i = -1
      for (let j = 0; j < hamlets.length; j++) if (!done[j] && bestP[j] && (i < 0 || bestD[j] < bestD[i])) i = j
      if (i < 0) break
      done[i] = true
      const to = bestP[i]!
      if (bestD[i] > 45 * 45) continue // a farm far out on its own keeps no road
      const track = roadPath(battle, height, [hamlets[i], to]) as P[]
      lanes.push(track)
      relax(track.filter((_, k) => k % 2 === 0))
    }
    return { lanes, houses, hamlets, quays, jetties, moatBridges }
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
      s.forEach((p, i) => (i ? g.ctx.lineTo(...P(p as P)) : g.ctx.moveTo(...P(p as P))))
      g.ctx.strokeStyle = style
      g.ctx.lineWidth = w
      g.ctx.stroke()
    }
    for (const q of town.quays) draw(q, 4.5, 'rgba(70, 64, 56, 0.6)')
    for (const q of town.quays) draw(q, 2.6, 'rgba(178, 170, 152, 0.95)') // stone quay
    for (const l of town.lanes) draw(l, 3.2, 'rgba(120, 100, 70, 0.45)')
    for (const l of town.lanes) draw(l, 2, 'rgba(214, 196, 150, 0.9)')
    for (const r of battle.supplyRoutes)
      if (r.kind === 'road' || r.kind === 'cart') {
        const rp = roadPath(battle, height, r.path) as P[]
        draw(rp, 5.5, 'rgba(120, 100, 70, 0.45)')
        draw(rp, 3.8, 'rgba(222, 204, 158, 0.95)')
      }
    g.tex.needsUpdate = true
  }, [town, battle, half, height])

  const houseItems = useMemo(
    (): HouseItem[] => town.houses.map((hs) => ({ x: hs.x, y: height(hs.x, hs.z), z: hs.z, rot: hs.rot, scale: hs.s * e * 1.2 * 0.95, kind: hs.kind })),
    [town, height, e],
  )

  // ---- groves: clumps of small trees ----
  const groves = useMemo(() => {
    const out: { x: number; z: number; s: number; pine: boolean }[] = []
    const centres: P[] = [...town.hamlets]
    for (let i = 0; i < 9000 && centres.length < 700; i++) {
      const x = hash(i * 2.13 + 0.7) * 2 * (half - 4)
      const z = hash(i * 4.37 + 2.9) * 2 * (half - 4)
      const c = coverAt(land, x, z)
      const clump = fbm(x * 0.09 + 5, z * 0.09 - 2)
      if (clump < 0.12 - c[0] * 0.4 || !site(x, z, 1.5)) continue
      centres.push([x, z])
    }
    centres.forEach(([cx, cz], ci) => {
      const n = 6 + Math.floor((hash(ci * 3.9) + 0.5) * 16)
      const R = 0.8 + (hash(ci * 5.3) + 0.5) * 1.6
      const elong = 0.5 + (hash(ci * 7.7) + 0.5) // hedgerow-like strips sometimes
      const a0 = hash(ci * 1.1) * Math.PI
      for (let k = 0; k < n; k++) {
        const r = Math.sqrt(hash(ci * 13 + k * 1.7) + 0.5) * R
        const a = (hash(ci * 17 + k * 2.3) + 0.5) * Math.PI * 2
        const lx = Math.cos(a) * r * elong
        const lz = Math.sin(a) * r / elong
        const x = cx + lx * Math.cos(a0) - lz * Math.sin(a0)
        const z = cz + lx * Math.sin(a0) + lz * Math.cos(a0)
        if (!site(x, z)) continue
        out.push({ x, z, s: (0.75 + (hash(ci * 19 + k) + 0.5) * 0.6) * e, pine: hash(ci * 23 + k * 0.7) > 0.1 })
      }
    })
    return out
  }, [town, land, site, half, e])

  const pines = useMemo(
    () => (info: { height: number }): Instance[] =>
      groves.filter((g) => g.pine).map((g, i) => ({
        x: g.x,
        y: height(g.x, g.z),
        z: g.z,
        rot: hash(i * 6.1) * Math.PI * 2,
        scale: (g.s * 2.6) / info.height,
        // the blue-green of a painted map's woods, a few lighter
        tint: new THREE.Color(hash(i * 2.9) > 0.3 ? '#8fae9a' : '#b4c98f').offsetHSL(hash(i * 3.7) * 0.03, 0, hash(i * 5.1) * 0.08),
      })),
    [groves, height],
  )
  const crowns = groves.filter((g) => !g.pine)
  const crown = useRef<THREE.InstancedMesh>(null!)
  const crownGeo = useMemo(() => new THREE.IcosahedronGeometry(0.9, 0).scale(1, 0.85, 1).translate(0, 1.2, 0), [])
  useLayoutEffect(() => {
    if (!crown.current) return
    const m = new THREE.Matrix4()
    const c = new THREE.Color()
    crowns.forEach((g, i) => {
      m.makeRotationY(hash(i * 1.3) * 6).scale(new THREE.Vector3(g.s, g.s, g.s)).setPosition(g.x, height(g.x, g.z), g.z)
      crown.current.setMatrixAt(i, m)
      crown.current.setColorAt(i, c.set(hash(i * 2.2) > 0 ? '#4d6b37' : '#5f7d3a').offsetHSL(0, 0, hash(i * 4.4) * 0.06))
    })
    crown.current.instanceMatrix.needsUpdate = true
    if (crown.current.instanceColor) crown.current.instanceColor.needsUpdate = true
    crown.current.computeBoundingSphere()
  }, [crowns, height])

  return (
    <>
      <HouseSet items={houseItems} />
      <ModelOr name="tree_pine" instances={pines} fallback={null} />
      <instancedMesh key={crowns.length} ref={crown} args={[crownGeo, undefined, Math.max(1, crowns.length)]} castShadow receiveShadow>
        <meshStandardMaterial roughness={0.95} flatShading />
      </instancedMesh>
      <GrassTufts battle={battle} height={height} land={land} site={site} />
      <Landings jetties={town.jetties} wl={wl} e={e} />
      <MoatBridges bridges={town.moatBridges} wl={wl} e={e} />
    </>
  )
}

/** Grass tufts: crossed blades on the green fields of the central map (cheap: 4 triangles each). */
function GrassTufts({ battle, height, land, site }: { battle: Battle; height: HeightFn; land: LandCover; site: (x: number, z: number) => boolean }) {
  const mesh = useRef<THREE.InstancedMesh>(null!)
  const e = detailScale(battle)
  const tufts = useMemo(() => {
    const out: [number, number, number, number][] = []
    for (let i = 0; i < 160000 && out.length < 40000; i++) {
      const x = hash(i * 1.77 + 0.2) * 150
      const z = hash(i * 3.31 + 0.9) * 150
      const c = coverAt(land, x, z)
      if (c[1] < 0.35 + (hash(i * 7.1) + 0.5) * 0.4 || c[0] > 0.6 || !site(x, z)) continue
      out.push([x, height(x, z), z, (0.18 + (hash(i * 9.3) + 0.5) * 0.2) * e])
    }
    return out
  }, [land, site, height, e])
  const geo = useMemo(() => {
    // two crossed triangles fanned into blades
    const g = new THREE.BufferGeometry()
    const v: number[] = []
    for (const a of [0, Math.PI / 2]) {
      const cx = Math.cos(a)
      const sz = Math.sin(a)
      v.push(-0.5 * cx, 0, -0.5 * sz, 0.5 * cx, 0, 0.5 * sz, 0.1 * cx, 1, 0.1 * sz)
      v.push(-0.35 * cx, 0, -0.35 * sz, 0.2 * cx, 0, 0.2 * sz, -0.3 * cx, 0.8, -0.3 * sz)
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    g.computeVertexNormals()
    return g
  }, [])
  useLayoutEffect(() => {
    if (!mesh.current) return
    const m = new THREE.Matrix4()
    const c = new THREE.Color()
    tufts.forEach(([x, y, z, s], i) => {
      m.makeRotationY(hash(i * 2.1) * 6).scale(new THREE.Vector3(s, s * 0.7, s)).setPosition(x, y, z)
      mesh.current.setMatrixAt(i, m)
      mesh.current.setColorAt(i, c.set(hash(i * 3.3) > 0.2 ? '#7f9a3e' : '#a6a650').offsetHSL(0, 0, hash(i * 4.9) * 0.08))
    })
    mesh.current.instanceMatrix.needsUpdate = true
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
    mesh.current.computeBoundingSphere()
  }, [tufts])
  return (
    <instancedMesh key={tufts.length} ref={mesh} args={[geo, undefined, Math.max(1, tufts.length)]} receiveShadow>
      <meshStandardMaterial roughness={1} side={THREE.DoubleSide} />
    </instancedMesh>
  )
}

/**
 * Landing stages (渡口, 碼頭): timber piers on piles running out from the quay, a cross-beam at the
 * head, and sampans moored alongside: a hull pointed at the bow, square at the stern, a bamboo awning.
 */
function Landings({ jetties, wl, e }: { jetties: { x: number; z: number; rot: number }[]; wl: number; e: number }) {
  const k = e / 0.3
  const L = 0.9 * k // pier length
  const W = 0.2 * k
  const deck = useRef<THREE.InstancedMesh>(null!)
  const pile = useRef<THREE.InstancedMesh>(null!)
  const hull = useRef<THREE.InstancedMesh>(null!)
  const awning = useRef<THREE.InstancedMesh>(null!)
  const boats = useMemo(
    () =>
      jetties.flatMap((j, i) => {
        const n = hash(i * 3.7) > -0.25 ? (hash(i * 5.3) > 0.15 ? 2 : 1) : 0
        return Array.from({ length: n }, (_, b) => {
          const side = b ? -1 : 1
          const along = (0.4 + b * 0.22) * k
          const off = (W / 2 + 0.08 * k) * side
          const c = Math.cos(j.rot)
          const sn = Math.sin(j.rot)
          // local (off, along) -> world: x = off*cos + along*sin, z = -off*sin + along*cos
          return { x: j.x + off * c + along * sn, z: j.z - off * sn + along * c, rot: j.rot + hash(i * 7 + b) * 0.12 + (b ? Math.PI : 0) }
        })
      }),
    [jetties, k, W],
  )
  const geos = useMemo(() => {
    const sh = new THREE.Shape()
    const hl = 0.26 * k // half length
    const hw = 0.065 * k
    sh.moveTo(-hw * 0.8, -hl)
    sh.lineTo(hw * 0.8, -hl)
    sh.quadraticCurveTo(hw * 1.1, 0, hw, hl * 0.55)
    sh.quadraticCurveTo(hw * 0.6, hl * 0.95, 0, hl)
    sh.quadraticCurveTo(-hw * 0.6, hl * 0.95, -hw, hl * 0.55)
    sh.quadraticCurveTo(-hw * 1.1, 0, -hw * 0.8, -hl)
    const hullG = new THREE.ExtrudeGeometry(sh, { depth: 0.05 * k, bevelEnabled: true, bevelThickness: 0.012 * k, bevelSize: 0.01 * k, bevelSegments: 1 })
      .rotateX(-Math.PI / 2)
      .translate(0, -0.015 * k, 0)
    const aw = new THREE.CylinderGeometry(0.06 * k, 0.06 * k, 0.2 * k, 8, 1, false, 0, Math.PI)
      .rotateZ(Math.PI / 2)
      .rotateY(Math.PI / 2)
      .translate(0, 0.05 * k, -0.04 * k)
    return { hull: hullG, awning: aw }
  }, [k])
  useLayoutEffect(() => () => {
    geos.hull.dispose()
    geos.awning.dispose()
  }, [geos])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const r = new THREE.Matrix4()
    const c = new THREE.Color()
    if (deck.current && pile.current) {
      let n = 0
      jetties.forEach((j, i) => {
        r.makeRotationY(j.rot)
        deck.current.setMatrixAt(i, m.copy(r).multiply(new THREE.Matrix4().makeScale(W, 0.03 * k, L)).setPosition(j.x + Math.sin(j.rot) * (L / 2 - 0.1 * k), wl + 0.07 * k, j.z + Math.cos(j.rot) * (L / 2 - 0.1 * k)))
        for (const a of [0.15, 0.5, 0.85])
          for (const sd of [-1, 1]) {
            const along = a * L - 0.1 * k + 0.1 * k
            const off = sd * W * 0.45
            pile.current.setMatrixAt(
              n++,
              m.makeScale(1, 1, 1).setPosition(j.x + off * Math.cos(j.rot) + along * Math.sin(j.rot), wl - 0.05 * k, j.z - off * Math.sin(j.rot) + along * Math.cos(j.rot)),
            )
          }
      })
      deck.current.instanceMatrix.needsUpdate = true
      pile.current.instanceMatrix.needsUpdate = true
      deck.current.computeBoundingSphere()
      pile.current.computeBoundingSphere()
    }
    if (hull.current && awning.current) {
      boats.forEach((b, i) => {
        m.makeRotationY(b.rot).setPosition(b.x, wl, b.z)
        hull.current.setMatrixAt(i, m)
        awning.current.setMatrixAt(i, m)
        hull.current.setColorAt(i, c.set(hash(i * 2.9) > 0 ? '#5b4430' : '#6e5236'))
      })
      for (const x of [hull, awning]) {
        x.current.instanceMatrix.needsUpdate = true
        x.current.computeBoundingSphere()
      }
      if (hull.current.instanceColor) hull.current.instanceColor.needsUpdate = true
    }
  }, [jetties, boats, wl, k, L, W])
  const nj = Math.max(1, jetties.length)
  const nb = Math.max(1, boats.length)
  return (
    <>
      <instancedMesh key={`d${nj}`} ref={deck} args={[undefined, undefined, nj]} castShadow receiveShadow>
        <boxGeometry />
        <meshStandardMaterial color="#8a6a48" roughness={0.95} />
      </instancedMesh>
      <instancedMesh key={`p${nj}`} ref={pile} args={[undefined, undefined, nj * 6]} castShadow>
        <cylinderGeometry args={[0.018 * k, 0.022 * k, 0.32 * k, 5]} />
        <meshStandardMaterial color="#4e3a28" roughness={0.95} />
      </instancedMesh>
      <instancedMesh key={`h${nb}`} ref={hull} args={[geos.hull, undefined, nb]} castShadow>
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      <instancedMesh key={`a${nb}`} ref={awning} args={[geos.awning, undefined, nb]} castShadow>
        <meshStandardMaterial color="#4a3f2e" roughness={0.95} side={THREE.DoubleSide} />
      </instancedMesh>
    </>
  )
}

/** Bridges over the moat in front of the gates: a stone deck on two piers, with parapets. */
function MoatBridges({ bridges, wl, e }: { bridges: { x: number; z: number; len: number; rot: number }[]; wl: number; e: number }) {
  const k = e / 0.3
  return (
    <>
      {bridges.map((b, i) => (
        <group key={i} position={[b.x, wl, b.z]} rotation-y={b.rot}>
          <mesh position-y={0.12 * k} castShadow receiveShadow>
            <boxGeometry args={[0.42 * k, 0.06 * k, b.len]} />
            <meshStandardMaterial color="#b4ab9a" roughness={1} />
          </mesh>
          {[-1, 1].map((sd) => (
            <mesh key={sd} position={[sd * 0.2 * k, 0.18 * k, 0]} castShadow>
              <boxGeometry args={[0.035 * k, 0.07 * k, b.len]} />
              <meshStandardMaterial color="#a09684" roughness={1} />
            </mesh>
          ))}
          {[-0.22, 0.22].map((f) => (
            <mesh key={f} position={[0, 0, f * b.len]} castShadow>
              <boxGeometry args={[0.38 * k, 0.24 * k, 0.12 * k]} />
              <meshStandardMaterial color="#9a9080" roughness={1} />
            </mesh>
          ))}
        </group>
      ))}
    </>
  )
}
