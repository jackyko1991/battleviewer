import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { warships } from './boats'
import { flagMaterial, uWind } from './wind'
import { riverPath as channelPath } from '../engine/roads'
import { siegeLines } from '../engine/siege'
import { inRing } from '../engine/city'
import { type Fairway, fairway, meetings } from '../engine/fleet'
import { SeaFire } from './SeaFire'
import { armyOrder, fleetKinds, fleetOrder, fleetRanks, ROLE, SHIP, siegeRoles } from '../engine/order'
import { Standards } from './Standards'
import { buildingMaterial } from './buildings'
import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { BLOCK_SPACING, blocksFor, formationSlots, garrisonSlots, hash, MAX_BLOCKS_PER_UNIT, MAX_BLOCKS_REAL, siegeRing } from '../engine/formation'
import { useViewer } from '../state/store'
import { detailScale, wallHeight } from './World'
import { drawChar } from '../ui/banner'
import { distToPolyline, nearestOnPolyline, type HeightFn, riverPath } from '../engine/terrain'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'
import { type Fit, useModelParts } from './InstancedModel'
import { FORM, Masses } from './Masses'

type Unit = Battle['units'][number]
type State = Phase['units'][number]['state']

/** Water between two fighting fleets' vans, and how far a squadron runs in past its own (map units). */
const GAP = 2
const CHARGE = 8.5
type Fight = {
  at: [number, number]
  stakes: { x: number; z: number; up: number }[] // a bar across the river, broken where ships have forced it
  run?: { at: number; to: number; dir: number; lat: Float32Array; bank: number; flank: Set<number>; done: number; begin: () => void; bearing: number }
  met: boolean // the first shots are exchanged
  clock: number // seconds since
  loose: number // volleys due
  sides: { st: number; n: number; dir: number; home: Float32Array; waves: { ships: number[]; charge: boolean; wait: number }[]; press: number; lost: number }[]
}

/**
 * Stage A "refined wargame" units: every block is a rounded token with an upright
 * shield, one waving banner per unit bears the commander's character. All blocks
 * of all units live in two preallocated InstancedMeshes; positions are damped
 * towards per-phase targets, so transitions (and interruptions) are smooth and
 * allocate nothing per frame.
 */
export function Units({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase }) {
  const all = useMemo(() => [...battle.units, ...battle.storyOnlyUnits], [battle])
  const factionColor = useMemo(() => new Map(battle.factions.map((f) => [f.id, f.color])), [battle])
  const factionStandard = useMemo(() => new Map(battle.factions.map((f) => [f.id, f.standard])), [battle])

  // block layout: unit i owns blocks [start[i], start[i] + count[i])
  const layout = useMemo(() => {
    let total = 0
    const start: number[] = []
    const count: number[] = []
    for (const u of all) {
      start.push(total)
      // on a true-scale map a fleet shows its hulls and a battery its engines, not one for every thousand men
      const men = (u.strength.max + u.strength.min) / 2
      const n =
        u.type === 'hero' ? 0
        : !battle.terrain.dem ? blocksFor(u.strength.max, u.strength.min)
        : u.type === 'ship' ? (u.fleet?.ships ?? Math.min(60, Math.max(3, Math.round(men / 900))))
        : u.type === 'siege' ? Math.min(20, Math.max(1, Math.round(men / 300)))
        : blocksFor(u.strength.max, u.strength.min, MAX_BLOCKS_REAL)
      count.push(n)
      total += n
    }
    const blockUnit = new Int16Array(Math.max(1, total))
    const ship = new Uint8Array(Math.max(1, total))
    const siege = new Uint8Array(Math.max(1, total))
    // figure sets: each block's figures are drawn by one model (infantry_<set> or cavalry_<set>)
    const kinds: string[] = []
    const kindBlocks: number[][] = []
    const kindStride: number[] = [] // instance slots per block: FIG for foot, CAV for horsemen
    const figKind = new Uint8Array(Math.max(1, total)).fill(NO_FIGS)
    const figSlot = new Int32Array(Math.max(1, total))
    const cav = new Uint8Array(Math.max(1, total))
    const factions = new Map(battle.factions.map((f) => [f.id, f]))
    all.forEach((u, ui) => {
      const f = factions.get(u.faction)
      const set = f?.figures ?? u.faction
      const share = f?.cavalryShare ?? 0
      for (let k = 0; k < count[ui]; k++) {
        const b = start[ui] + k
        blockUnit[b] = ui
        ship[b] = u.type === 'ship' ? 1 : 0
        siege[b] = u.type === 'siege' ? 1 : 0
        // a mixed army: spread the horsemen evenly through the unit's blocks
        const horse = u.type === 'cavalry' || (u.type === 'infantry' && Math.floor((k + 1) * share) > Math.floor(k * share))
        cav[b] = horse ? 1 : 0
        if (u.type === 'ship') continue // crews are not drawn: no figure slots
        const name = `${horse ? 'cavalry' : 'infantry'}_${set}`
        let ki = kinds.indexOf(name)
        if (ki < 0) {
          ki = kinds.push(name) - 1
          kindBlocks.push([])
          kindStride.push(horse ? CAV : FIG)
        }
        figKind[b] = ki
        figSlot[b] = kindBlocks[ki].push(b) - 1
      }
    })
    // ships by kind (engine/order.ts); engines likewise have slots of their own, so nothing is drawn for
    // the blocks that are neither
    const fleet: number[][] = Object.values(SHIP).map(() => [])
    const engine: number[] = []
    const slotOf = new Int32Array(Math.max(1, total))
    const shipKind = new Uint8Array(Math.max(1, total))
    all.forEach((u, ui) => u.type === 'ship' && shipKind.set(fleetKinds(count[ui], u.fleet?.make ?? 'war'), start[ui]))
    for (let b = 0; b < total; b++) {
      if (ship[b]) slotOf[b] = fleet[shipKind[b]].push(b) - 1
      else if (siege[b]) slotOf[b] = engine.push(b) - 1
    }
    return { fleet, engine, slotOf, shipKind, start, count, total, blockUnit, ship, siege, kinds, kindBlocks, kindStride, figKind, figSlot, cav }
  }, [all, battle])

  // DEM battles are at true scale: a block of a thousand men ~70 m wide (Masses), a ~30 m junk, a ~11 m engine
  const K = useMemo(() => {
    const real = detailScale(battle) < 1
    return real ? { slot: 0.38, fig: 0.09, ship: 0.13, engine: 0.075, v: 0.3, real } : { slot: 1, fig: 1, ship: 1, engine: 1, v: 1, real }
  }, [battle])
  const wallTopH = wallHeight(battle)
  // where a block may be drawn, also on the march: men on dry ground outside the walls, ships afloat
  const allowed = useMemo(() => {
    const wl = battle.terrain.waterLevel
    const walled = battle.structures.filter((s) => s.kind === 'city')
    // a town is as its walls run, not the box round them: there is open ground outside a slanting wall
    const rings = walled.map((s) => s.outline?.map((p): [number, number] => [s.pos[0] + p[0], s.pos[1] + p[1]]) ?? null)
    const round = [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]
    return {
      land: (x: number, z: number) =>
        round.every(([dx, dz]) => height(x + dx, z + dz) > wl + 0.02) && !walled.some((s, i) => Math.abs(x - s.pos[0]) < s.size[0] / 2 + 0.4 && Math.abs(z - s.pos[1]) < s.size[1] / 2 + 0.4 && (!rings[i] || inRing(x, z, rings[i]) || distToPolyline(x, z, [...rings[i], rings[i][0]]) < 0.4)),
      water: (x: number, z: number, big = 1.5) => round.every(([dx, dz]) => height(x + dx * 0.5 * big, z + dz * 0.5 * big) < wl - 0.02),
    }
  }, [battle, height])
  // the fleets' way: the middle of the river, and how much water there is either side of it
  const way = useMemo((): Fairway | null => (K.real && layout.ship.includes(1) ? fairway(channelPath(battle, height, battle.terrain.river), (x, z) => allowed.water(x, z, 1.5)) : null), [battle, height, layout, K, allowed])
  const sim = useMemo(() => {
    const n = layout.total
    return {
      // ships on the river: distance along it and out from its middle, now and to come; speed, its limit, heading when there (+1 down the path)
      sail: new Float32Array(n * 4),
      pace: new Float32Array(n * 2),
      head: new Float32Array(n).fill(1),
      cur: new Float32Array(n * 4), // x, z, yaw, scale
      tgt: new Float32Array(n * 4),
      sink: new Float32Array(n), // destroyed units sink
      tSink: new Float32Array(n),
      slots: new Float32Array(Math.max(MAX_BLOCKS_PER_UNIT, MAX_BLOCKS_REAL) * 2),
      unitCur: new Float32Array(all.length * 3), // centre x, z, visible
      unitTgt: new Float32Array(all.length * 3),
      unitKind: new Uint8Array(all.length), // footprint: 0 none, 1 rectangle, 2 ring
      unitYaw: new Float32Array(all.length),
      unitMoving: new Uint8Array(all.length),
      // soldiers: FIG figures per block, local (x, z, yaw jitter, scale); 0 scale = hidden
      figLocal: new Float32Array(n * FIG * 4),
      form: new Uint8Array(n), // FORM of each block (true-scale battles)
      tone: new Float32Array(n * 3), // its colour
      onWall: new Uint8Array(n), // garrison block standing on a wall walk
      mark: new Uint8Array(n), // carries a standard: 1 a division's, 2 the general's
      last: new Float32Array(n * 5).fill(NaN), // pose the figures were last laid out for
      first: true,
      fights: [] as Fight[],
      hit: new Uint8Array(n), // ships that have been shot at in this fight
    }
  }, [layout, all.length])
  const fire = useMemo(() => new SeaFire(), [])
  useEffect(() => () => fire.dispose(), [fire])

  // per figure set: [2k] faction-coloured parts (coat, shield), [2k + 1] fixed-colour parts (head, helmet, legs, spear)
  const figMeshes = useRef<(THREE.InstancedMesh | null)[]>([])
  const engines = useRef<THREE.InstancedMesh>(null!) // counterweight trebuchets
  // warships by kind: [2k] the parts in the side's colour, [2k + 1] the rest
  const ships = useRef<(THREE.InstancedMesh | null)[]>([])

  // phase -> targets + colours
  useEffect(() => {
    const snap = new Map(phase.units.map((s) => [s.unit, s]))
    const standing = battle.structures.filter((st) => !phase.structuresRemoved.includes(st.id))
    const col = new THREE.Color()
    all.forEach((u, ui) => {
      const s = snap.get(u.id)
      const st = layout.start[ui]
      const n = layout.count[ui]
      sim.unitTgt[ui * 3 + 2] = s ? 1 : 0
      if (s) {
        sim.unitTgt[ui * 3] = s.pos[0]
        sim.unitTgt[ui * 3 + 1] = s.pos[1]
      }
      if (n === 0) return
      if (way && u.type === 'ship') {
        if (s) {
          const f = way.find(s.pos[0], s.pos[1])
          const a = way.at(f.s)
          const yaw = (-(s.facing ?? 0) * Math.PI) / 180
          const dir = -Math.sin(yaw) * a.tx - Math.cos(yaw) * a.tz >= 0 ? 1 : -1
          const kinds = Array.from(layout.shipKind.subarray(st, st + n))
          fleetOrder(way, f.s, f.lat, dir, kinds, s.formation, s.state === 'routed' ? 0.35 : 0, sim.slots)
          // the flagships, and one ship in each squadron's leading rank
          sim.mark.fill(0, st, st + n)
          fleetRanks(kinds, s.formation).forEach((rank, i) => rank.ships.forEach((k, j) => (sim.mark[st + k] = kinds[k] === SHIP.tower ? 2 : i % 2 === 0 && j === rank.ships.length >> 1 ? 1 : 0)))
          for (let k = 0; k < n; k++) {
            const b = st + k
            const o = b * 4
            sim.sail[o + 2] = sim.slots[k * 2]
            sim.sail[o + 3] = sim.slots[k * 2 + 1]
            sim.head[b] = dir
            if (sim.first || sim.cur[o + 3] < 0.05) {
              // not on the map until now: it is simply there
              sim.sail[o] = sim.sail[o + 2]
              sim.sail[o + 1] = sim.sail[o + 3]
              const p = way.at(sim.sail[o])
              sim.cur[o + 2] = Math.atan2(-p.tx * dir, -p.tz * dir)
            }
            // under way: up to a minute or so for a long reach, never faster than a couple of ship's lengths a second
            sim.pace[b * 2 + 1] = THREE.MathUtils.clamp(Math.abs(sim.sail[o + 2] - sim.sail[o]) / 45, 0.12, 0.9)
          }
        }
        for (let k = 0; k < n; k++) {
          const b = st + k
          sim.tgt[b * 4 + 3] = s ? 1 : 0
          sim.tSink[b] = s?.state === 'destroyed' ? 1 : 0
          stateColor(factionColor.get(u.faction) ?? '#888888', s?.state, col)
          ships.current[layout.shipKind[b] * 2]?.setColorAt(layout.slotOf[b], col)
          col.toArray(sim.tone, b * 3)
          sim.form[b] = FORM.none
          layoutFigures(sim.figLocal, b, 'none')
        }
        sim.unitKind[ui] = s ? 1 : 0
        sim.unitMoving[ui] = s?.state === 'moving' ? 1 : 0
        return
      }
      const formation = s?.state === 'routed' ? 'scattered' : (s?.formation ?? 'line')
      const ring = formation === 'siege-ring' && s
      const walls = formation === 'garrison' && s
      // true scale: every arm in its place (engine/order.ts)
      const ordered = K.real && s && !walls && (u.type === 'infantry' || u.type === 'cavalry')
      const horse = u.type === 'cavalry' ? 1 : (battle.factions.find((f) => f.id === u.faction)?.cavalryShare ?? 0)
      let posts: { role: number; flag?: boolean }[] | null = null
      // true scale: lines that follow the walls of every town the army lies about
      const towns = ring && ordered ? standing.flatMap((t) => (t.kind === 'city' && t.outline && Math.abs(s.pos[0] - t.pos[0]) < t.size[0] / 2 + 1 && Math.abs(s.pos[1] - t.pos[1]) < t.size[1] / 2 + 1 ? [{ ...t, outline: t.outline }] : [])) : []
      const lines = towns.length ? siegeLines(towns, n, (x, z) => height(x, z) < battle.terrain.waterLevel, allowed.land) : null
      sim.mark.fill(0, st, st + n)
      sim.unitKind[ui] = !s ? 0 : ring || walls ? 2 : 1
      sim.unitMoving[ui] = s?.state === 'moving' ? 1 : 0
      sim.unitYaw[ui] = (-(s?.facing ?? 0) * Math.PI) / 180
      if (walls) garrisonSlots(s.pos, n, standing, sim.slots, K.slot)
      else if (ring && lines?.length === n) {
        lines.forEach((q, k) => sim.slots.set([q.x - s.pos[0], q.z - s.pos[1]], k * 2))
        posts = siegeRoles(sim.slots, n, horse, lines.map((q) => q.depth))
        const hq = lines[Math.max(0, posts.findIndex((q) => q.role === ROLE.command))]
        sim.unitTgt[ui * 3] = hq.x
        sim.unitTgt[ui * 3 + 1] = hq.z
      } else if (ring) {
        // world-aligned ring around the besieged structure; banner/label sit on the side facing
        // away from the nearest other structure, so they don't land on a neighbouring city
        const r = siegeRing(s.pos, n, standing, sim.slots, K.slot, K.real && u.type !== 'ship' ? allowed.land : undefined)
        let dx = 0
        let dz = -1
        let best = Infinity
        for (const o of standing) {
          const ox = o.pos[0] - s.pos[0]
          const oz = o.pos[1] - s.pos[1]
          const d = Math.hypot(ox, oz)
          if (d > 2 && d < best) {
            best = d
            dx = -ox / d
            dz = -oz / d
          }
        }
        if (ordered) posts = siegeRoles(sim.slots, n, horse)
        sim.unitTgt[ui * 3] = s.pos[0] + dx * (r + 2 * K.slot)
        sim.unitTgt[ui * 3 + 1] = s.pos[1] + dz * (r + 2 * K.slot)
      } else if (ordered) {
        const order = armyOrder(formation, n, horse)
        order.forEach((q, k) => sim.slots.set([q.x * BLOCK_SPACING * K.slot, q.z * BLOCK_SPACING * K.slot], k * 2))
        posts = order
      } else formationSlots(formation, n, sim.slots, K.slot)
      const yaw = ring || walls ? 0 : (-(s?.facing ?? 0) * Math.PI) / 180
      // ships need sea room: spread fleet formations out
      if (u.type === 'ship' && !ring && !walls) for (let k = 0; k < n * 2; k++) sim.slots[k] *= 1.6
      const c = Math.cos(yaw)
      const si = Math.sin(yaw)
      // true scale: a formation that would lie across a shore moves as a whole, keeping its shape, to the
      // nearest place where every block (or as many as can) stands on its own side
      let ox = 0
      let oz = 0
      if (K.real && s && !ring && !walls) {
        const ok = u.type === 'ship' ? (x: number, z: number) => allowed.water(x, z, 2.5) : allowed.land
        let least = Infinity
        for (let t = 0; t < 260 && least > 0; t++) {
          const r = 0.8 * Math.sqrt(t)
          const dx = Math.cos(t * 2.39996) * r
          const dz = Math.sin(t * 2.39996) * r
          let bad = 0
          for (let k = 0; k < n && bad < least; k++) {
            const lx = sim.slots[k * 2]
            const lz = sim.slots[k * 2 + 1]
            if (!ok(s.pos[0] + dx + lx * c + lz * si, s.pos[1] + dz - lx * si + lz * c)) bad++
          }
          if (bad < least) [least, ox, oz] = [bad, dx, dz]
        }
        sim.unitTgt[ui * 3] = s.pos[0] + ox
        sim.unitTgt[ui * 3 + 1] = s.pos[1] + oz
      }
      for (let k = 0; k < n; k++) {
        const b = st + k
        if (s) {
          const lx = sim.slots[k * 2]
          const lz = sim.slots[k * 2 + 1]
          let tx = s.pos[0] + ox + lx * c + lz * si
          let tz = s.pos[1] + oz - lx * si + lz * c
          // ships stay afloat: a slot on the bank is pulled into the channel
          if (u.type === 'ship' && height(tx, tz) > battle.terrain.waterLevel + 0.05 * K.v) {
            const [rx, rz] = nearestOnPolyline(tx, tz, riverPath(battle))
            const d = Math.hypot(tx - rx, tz - rz) || 1
            const keep = Math.min(d, battle.terrain.riverWidth / 2 - 1.2 * K.slot)
            tx = rx + ((tx - rx) / d) * keep
            tz = rz + ((tz - rz) / d) * keep
          }
          // true scale: a slot on the wrong side of the shore moves to the nearest place on its own side
          if (K.real && !ring && !walls) {
            const ok = u.type === 'ship' ? (x: number, z: number) => allowed.water(x, z, 2.5) : allowed.land
            for (let t = 1; !ok(tx, tz) && t < 160; t++) {
              const r = 0.14 * t
              const a = t * 2.39996
              if (ok(tx + Math.cos(a) * r, tz + Math.sin(a) * r)) {
                tx += Math.cos(a) * r
                tz += Math.sin(a) * r
              }
            }
          }
          // garrisons man the wall walk: snap the block onto the nearest wall, facing out
          let wallYaw: number | null = null
          if (walls && u.type !== 'ship') {
            const hit = nearestWall(tx, tz, standing)
            if (hit) {
              tx = hit.x
              tz = hit.z
              wallYaw = Math.atan2(-hit.nx, -hit.nz)
            }
          }
          sim.onWall[b] = wallYaw === null ? 0 : 1
          // land troops never stand on the river: a ring slot that falls in the water stays empty
          const wet = u.type !== 'ship' && wallYaw === null && height(tx, tz) < battle.terrain.waterLevel + 0.05 * K.v
          sim.form[b] = u.type === 'ship' || wet ? FORM.none : u.type === 'siege' ? FORM.crew : wallYaw !== null ? FORM.wall : (posts?.[k].role ?? (layout.cav[b] ? FORM.horse : FORM.foot))
          sim.mark[b] = wet ? 0 : posts ? (posts[k].role === ROLE.command ? 2 : posts[k].flag ? 1 : 0) : walls ? (k % 5 === 2 ? 1 : 0) : u.type === 'siege' && k === 0 ? 1 : 0
          layoutFigures(sim.figLocal, b, u.type === 'ship' || wet ? 'none' : u.type === 'siege' ? 'crew' : wallYaw !== null ? 'wall' : layout.cav[b] ? 'cav' : 'block')
          sim.tgt[b * 4] = tx
          sim.tgt[b * 4 + 1] = tz
          // garrisons face outward from the centre; besiegers face inward, towards the walls, but for the light
          // horse, who watch the country behind
          sim.tgt[b * 4 + 2] =
            wallYaw !== null
              ? wallYaw
              : formation === 'garrison'
              ? Math.atan2(-lx, -lz)
              : formation === 'siege-ring'
                ? (lines?.length === n ? lines[k].yaw : Math.atan2(lx, lz)) + (posts?.[k].role === ROLE.light ? Math.PI : 0)
                : yaw + hash(b) * 0.15
          sim.tgt[b * 4 + 3] = 1
        } else {
          sim.tgt[b * 4 + 3] = 0
        }
        sim.tSink[b] = s?.state === 'destroyed' ? 1 : 0
        stateColor(factionColor.get(u.faction) ?? '#888888', s?.state, col)
        if (layout.ship[b]) ships.current[layout.shipKind[b] * 2]?.setColorAt(layout.slotOf[b], col)
        col.toArray(sim.tone, b * 3)
        const fk = layout.figKind[b]
        const body = fk === NO_FIGS ? null : figMeshes.current[fk * 2]
        const stride = layout.kindStride[fk]
        if (body) for (let f = 0; f < stride; f++) body.setColorAt(layout.figSlot[b] * stride + f, col)
        sim.last[b * 5] = NaN // re-lay its figures
      }
    })
    // enemy fleets within reach of each other close and fight (fightOn); the rest keep their stations
    sim.fights = []
    sim.hit.fill(0)
    fire.clear()
    if (way) {
      const fleets = all.flatMap((u, unit) => {
        const s = snap.get(u.id)
        return s && u.type === 'ship' ? [{ unit, faction: u.faction, state: s.state, s: way.find(s.pos[0], s.pos[1]).s }] : []
      })
      const marks = phase.arrows.filter((a) => a.style === 'target').map((a) => way.find(...a.path[a.path.length - 1]).s)
      for (const m of meetings(fleets, marks)) {
        const runner = [m.a, m.b].find((ui) => snap.get(all[ui].id)!.from)
        if (runner !== undefined) {
          const guard = runner === m.a ? m.b : m.a
          sim.fights.push(blockade(runner, guard, snap.get(all[runner].id)!, snap.get(all[guard].id)!))
          continue
        }
        const p = way.at(m.at)
        sim.fights.push({
          at: [p.x, p.z],
          stakes: [],
          met: false,
          clock: 0,
          loose: 0,
          sides: ([m.a, m.b] as const).map((ui, side) => {
            const s = snap.get(all[ui].id)!
            const [st, n, dir] = [layout.start[ui], layout.count[ui], m.toward[side]]
            const kinds = Array.from(layout.shipKind.subarray(st, st + n))
            fleetOrder(way, m.at, 0, dir, kinds, s.formation, s.state === 'routed' ? 0.35 : 0, sim.slots)
            let van = -Infinity
            for (let k = 0; k < n; k++) van = Math.max(van, sim.slots[k * 2] * dir)
            const home = new Float32Array(n)
            for (let k = 0; k < n; k++) {
              home[k] = m.at - dir * (GAP + van - sim.slots[k * 2] * dir)
              sim.sail[(st + k) * 4 + 3] = sim.slots[k * 2 + 1]
              sim.head[st + k] = dir
              sim.tSink[st + k] = 0
              // the phase opens as they close, just out of bowshot: a long haul from the last station is not the story
              const o = (st + k) * 4
              const start = home[k] - dir * 1.6
              if (sim.first || Math.abs(sim.sail[o] - start) > 3) {
                sim.sail[o] = start
                sim.sail[o + 1] = sim.sail[o + 3]
                if (!sim.first) sim.cur[o + 3] = 0.05 // coming into sight, not leaping there
                sim.cur[(st + k) * 4 + 2] = Math.atan2(-p.tx * dir, -p.tz * dir)
              }
            }
            // squadrons go in by turns, the first at once; a beaten fleet does not press so far; laden ships stay out of it
            const waves = fleetRanks(kinds, s.formation).map((r, i) => ({ ships: r.ships.filter((k) => kinds[k] !== SHIP.grain).map((k) => st + k), charge: i % 2 === 0, wait: 0 }))
            const lost = s.state === 'destroyed' ? 1 : s.state === 'routed' ? 0.22 : 0
            return { st, n, dir, home, waves, press: s.state === 'routed' ? 0.7 : 1, lost }
          }),
        })
      }
    }
    for (const r of [...ships.current.filter((_, i) => i % 2 === 0), ...figMeshes.current.filter((_, i) => i % 2 === 0)]) if (r?.instanceColor) r.instanceColor.needsUpdate = true
    if (sim.first) {
      const yaws = sim.cur.slice()
      sim.cur.set(sim.tgt)
      if (way) for (let b = 0; b < layout.total; b++) if (layout.ship[b]) sim.cur[b * 4 + 2] = yaws[b * 4 + 2]
      sim.unitCur.set(sim.unitTgt)
      sim.sink.set(sim.tSink)
      sim.first = false
    }
  }, [phase, all, layout, sim, factionColor, battle.structures, battle.terrain, height, allowed, K, way, fire])

  const m = useMemo(() => new THREE.Matrix4(), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const sc = useMemo(() => new THREE.Vector3(), [])
  const tilt = useMemo(() => new THREE.Euler(), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])

  /** Write the FIG figure matrices of block b (rotation about y, uniform scale) straight into both meshes. */
  const placeFigures = (b: number, bx: number, bz: number, yaw: number, s: number, sink: number, wallTop: number) => {
    const fk = layout.figKind[b]
    if (fk === NO_FIGS) return
    const body = figMeshes.current[fk * 2]
    const kit = figMeshes.current[fk * 2 + 1]
    if (!body || !kit) return
    const A = body.instanceMatrix.array as Float32Array
    const G = kit.instanceMatrix.array as Float32Array
    const slot = layout.figSlot[b]
    const stride = layout.kindStride[fk]
    const c = Math.cos(yaw)
    const si = Math.sin(yaw)
    for (let f = 0; f < stride; f++) {
      const j = (b * FIG + f) * 4
      const o = (slot * stride + f) * 16
      const fs = sim.figLocal[j + 3] * s * K.fig
      if (fs < 1e-4) {
        A.fill(0, o, o + 16)
        G.fill(0, o, o + 16)
        continue
      }
      const lx = sim.figLocal[j] * K.slot
      const lz = sim.figLocal[j + 1] * K.slot
      const wx = bx + lx * c + lz * si
      const wz = bz - lx * si + lz * c
      const wy = (Number.isNaN(wallTop) ? Math.max(height(wx, wz), battle.terrain.waterLevel) : wallTop) - sink * 0.25 * K.fig
      const a = yaw + sim.figLocal[j + 2]
      const ca = Math.cos(a) * fs
      const sa = Math.sin(a) * fs
      const sy = fs * (1 - sink * 0.8)
      A[o] = ca; A[o + 1] = 0; A[o + 2] = -sa; A[o + 3] = 0
      A[o + 4] = 0; A[o + 5] = sy; A[o + 6] = 0; A[o + 7] = 0
      A[o + 8] = sa; A[o + 9] = 0; A[o + 10] = ca; A[o + 11] = 0
      A[o + 12] = wx; A[o + 13] = wy; A[o + 14] = wz; A[o + 15] = 1
      for (let e = 0; e < 16; e++) G[o + e] = A[o + e]
    }
  }

  /**
   * A blockade to be run: one fleet comes along the river in close order; the other has barred it with stakes and
   * cable and lies across it bank to bank, and its fast boats wait under the bank to strike the flank.
   */
  const blockade = (ri: number, gi: number, rs: Phase['units'][number], gs: Phase['units'][number]): Fight => {
    const w = way!
    const { sail, cur } = sim
    const [from, to, at] = [w.find(...rs.from!).s, w.find(...rs.pos).s, w.find(...gs.pos).s]
    const dir = to >= from ? 1 : -1
    const p = w.at(at)
    const kindsOf = (ui: number) => Array.from(layout.shipKind.subarray(layout.start[ui], layout.start[ui] + layout.count[ui]))
    const run = { st: layout.start[ri], n: layout.count[ri], dir, home: new Float32Array(layout.count[ri]), waves: [], press: 1, lost: rs.state === 'destroyed' ? 1 : 0.12 }
    const bar = { st: layout.start[gi], n: layout.count[gi], dir: -dir, home: new Float32Array(layout.count[gi]), waves: [], press: 1, lost: 0 }
    // the flank attack comes from the bank its arrow is on
    const arrow = phase.arrows.find((a) => a.style === 'target' && a.faction === all[gi].faction)
    const bank = arrow && w.find(...arrow.path[0]).lat > 0 ? 1 : -1
    const kinds = kindsOf(gi)
    const flank = kinds.flatMap((k, i) => (k === SHIP.fast || k === SHIP.ram ? [i] : []))
    const line = kinds.flatMap((k, i) => (k === SHIP.fast || k === SHIP.ram ? [] : [i]))
    const lat = new Float32Array(layout.total)
    fleetOrder(w, from, 0, dir, kindsOf(ri), rs.formation, 0, sim.slots)
    for (let k = 0; k < run.n; k++) {
      run.home[k] = sim.slots[k * 2]
      lat[run.st + k] = sim.slots[k * 2 + 1]
    }
    const abreast = 13
    line.forEach((i, k) => {
      const row = Math.floor(k / abreast)
      const m = Math.min(abreast, line.length - row * abreast)
      const s = at + dir * (1.1 + row * 1.1)
      const q = w.at(s)
      bar.home[i] = s
      lat[bar.st + i] = -q.left + ((k % abreast) + 0.5 + (row % 2) * 0.2) * ((q.left + q.right) / m)
    })
    flank.forEach((i, k) => {
      const s = at - dir * (1.4 + Math.floor(k / 3) * 0.75)
      const q = w.at(s)
      bar.home[i] = s
      lat[bar.st + i] = bank * ((bank > 0 ? q.right : q.left) - 0.2 - (k % 3) * 0.65)
    })
    // stakes and cable from bank to bank
    const stakes: Fight['stakes'] = []
    for (const side of [-1, 1])
      for (let r = side > 0 ? 0 : 0.42; r < 14; r += 0.42) {
        const [x, z] = [p.x - p.tz * r * side, p.z + p.tx * r * side]
        if (height(x, z) > battle.terrain.waterLevel) break
        stakes.push({ x, z, up: 1 })
      }
    const begin = () => {
      for (const q of [run, bar])
        for (let k = 0; k < q.n; k++) {
          const b = q.st + k
          const o = b * 4
          sail[o] = sail[o + 2] = q.home[k]
          sail[o + 1] = sail[o + 3] = lat[b]
          sim.pace[b * 2] = 0
          sim.head[b] = q.dir
          sim.tSink[b] = sim.sink[b] = sim.hit[b] = 0
          const a = w.at(sail[o])
          cur[o + 2] = Math.atan2(-a.tx * q.dir, -a.tz * q.dir)
          cur[o + 3] = 0.05
          sim.tgt[o + 3] = 1
        }
      for (const q of stakes) q.up = 1
    }
    begin()
    return { at: [p.x, p.z], met: false, clock: 0, loose: 0, sides: [run, bar], stakes, run: { at, to, dir, lat, bank, flank: new Set(flank.map((i) => bar.st + i)), done: 0, begin, bearing: Math.atan2(p.tx, p.tz) } }
  }

  /** The orders of a blockade, given anew each frame. */
  const runBlockade = (f: Fight, dt: number, limit: number) => {
    const { sail, pace, cur } = sim
    const { at, to, dir, lat, bank, flank, begin } = f.run!
    const [run, bar] = f.sides
    let [van, rear, mid, m] = [-Infinity, Infinity, 0, 0]
    let left = 0
    const go = to - (run.home.reduce((a, b) => a + b, 0) / run.n || 0)
    for (let k = 0; k < run.n; k++) {
      const b = run.st + k
      if (sim.tSink[b]) continue
      const o = b * 4
      sail[o + 2] = run.home[k] + go
      sail[o + 3] = lat[b]
      left += Math.abs(sail[o + 2] - sail[o])
      const s = sail[o] * dir
      van = Math.max(van, s)
      rear = Math.min(rear, s)
      mid += s
      m++
      // hacking through the cable and the press of ships is slow; clear of them they run
      pace[b * 2 + 1] = limit * (Math.abs(s - at * dir) < 2 ? 0.65 : 1.3)
      for (const q of f.stakes) if (q.up && Math.hypot(q.x - cur[o], q.z - cur[o + 1]) < 0.4) q.up = 0
    }
    mid /= m || 1
    const near = m > 0 && van > at * dir - 5
    const through = m > 0 && rear > at * dir + 3
    for (let k = 0; k < bar.n; k++) {
      const b = bar.st + k
      const o = b * 4
      pace[b * 2 + 1] = limit * (through ? 1 : 0.9)
      if (through) {
        // too late: they turn and give chase, but not under the walls
        const s = Math.min(rear - 2 - (hash(b) + 0.5) * 5, at * dir + 14)
        sail[o + 2] = Math.max(s, bar.home[k] * dir) * dir
        sail[o + 3] = lat[b] * 0.6
      } else if (near && flank.has(b)) {
        // out from under the bank into their side, across and back again
        const out = Math.sin(f.clock * 0.42 + hash(b * 1.9) * 2.4) > -0.25
        sail[o + 2] = (mid + hash(b * 4.1) * (van - rear + 2.5)) * dir
        sail[o + 3] = out ? -bank * (0.4 + (hash(b * 7.3) + 0.5) * 2) : bank * (2.4 + hash(b * 7.3))
      } else {
        sail[o + 2] = bar.home[k]
        sail[o + 3] = lat[b]
      }
    }
    // it is told again from the start a while after it is decided
    if (m === 0 || left / m < 1.5) f.run!.done += dt
    if (f.run!.done > 9) for (const q of f.sides) for (let k = 0; k < q.n; k++) sim.tgt[(q.st + k) * 4 + 3] = 0
    if (f.run!.done > 11.5) {
      f.run!.done = f.clock = 0
      f.met = false
      begin()
    }
  }

  /** Move ship b along the river towards its station, bow the way it goes. */
  const sailOn = (b: number, dt: number) => {
    const { sail, pace, cur } = sim
    const o = b * 4
    const left = sail[o + 2] - sail[o]
    // gathers way slowly and loses it coming up to its station
    const want = Math.sign(left) * Math.min(pace[b * 2 + 1], Math.abs(left) * 0.35)
    pace[b * 2] += (want - pace[b * 2]) * (1 - Math.exp(-dt * 0.9))
    sail[o] += pace[b * 2] * dt
    const most = Math.max(pace[b * 2 + 1], 0.05) * dt
    const over = THREE.MathUtils.clamp((sail[o + 3] - sail[o + 1]) * (1 - Math.exp(-dt * 0.8)), -most, most)
    sail[o + 1] += over
    const a = way!.at(sail[o])
    const lat = THREE.MathUtils.clamp(sail[o + 1], -a.left, a.right)
    cur[o] = a.x - a.tz * lat
    cur[o + 1] = a.z + a.tx * lat
    const dir = Math.abs(left) > 1.2 ? Math.sign(left) : sim.head[b]
    // bow the way she moves, also when that is across the stream
    const [ahead, abeam] = [Math.max(Math.abs(pace[b * 2]), 0.04) * dir, over / Math.max(dt, 1e-4)]
    let turn = Math.atan2(-(a.tx * ahead - a.tz * abeam), -(a.tz * ahead + a.tx * abeam)) - cur[o + 2]
    turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    cur[o + 2] += turn * (1 - Math.exp(-dt * 0.7))
  }

  /**
   * A fight on the river: by turns each squadron runs in through the enemy's line and wheels home, and both
   * sides shoot as they pass. Ships keep off each other. Those that are lost take fire, and go down one by one.
   */
  const fightOn = (f: Fight, dt: number, camera: THREE.Camera) => {
    const { sail, pace, cur } = sim
    if (f.met) f.clock += dt // nothing burns before the first volley
    const wl = battle.terrain.waterLevel
    // as with the supply boats: calm on the screen from any height
    const limit = THREE.MathUtils.clamp(Math.hypot(camera.position.x - f.at[0], camera.position.y, camera.position.z - f.at[1]) * 0.0085, 0.07, 0.6)
    const down = (b: number) => sim.tSink[b] === 1
    const alive: number[][] = [[], []]
    if (f.run) runBlockade(f, dt, limit)
    f.sides.forEach((q, side) => {
      for (const w of q.waves) {
        let left = 0
        let m = 0
        for (const b of w.ships) {
          if (down(b)) continue
          sail[b * 4 + 2] = q.home[b - q.st] + (w.charge ? q.dir * CHARGE * q.press : 0)
          left += Math.abs(sail[b * 4 + 2] - sail[b * 4])
          m++
        }
        if (m && left / m < 0.8 && (w.wait += dt) > 1.5) {
          w.charge = !w.charge
          w.wait = 0
        }
      }
      for (let k = 0; k < q.n; k++) {
        const b = q.st + k
        const o = b * 4
        const fate = hash(b * 3.7) + 0.5 // 0..1, which ships are lost and when
        const struck = sim.hit[b] === 1 || f.clock > 50
        if (fate < q.lost && struck && f.clock > 14 + (fate / q.lost) * 55) sim.tSink[b] = 1
        // the lost burn before they go down, and what is left of them after; a few on either side are alight and fight on
        const alight = struck && (fate < q.lost ? f.clock > 5 + (fate / q.lost) * 45 && (!down(b) || k % 3 === 0) : fate > 0.86 && f.clock > 4)
        if (alight && Math.random() < dt * 5) {
          const spread = () => (Math.random() - 0.5) * 0.1
          fire.burst([cur[o] + spread(), wl + 0.03, cur[o + 1] + spread()], 0.13 + Math.random() * 0.07, 2.4, uWind.value)
        }
        if (down(b)) {
          sail[o + 2] = sail[o]
          pace[b * 2 + 1] = 0
          continue
        }
        if (!f.run) {
          if (!q.waves.some((w) => w.ships.includes(b))) sail[o + 2] = q.home[k]
          pace[b * 2 + 1] = limit * (0.85 + 0.3 * fate)
        }
        alive[side].push(b)
      }
    })
    const near = alive.flat()
    for (let i = 0; i < near.length; i++)
      for (let j = i + 1; j < near.length; j++) {
        const [a, b] = [near[i] * 4, near[j] * 4]
        const ds = sail[a] - sail[b]
        const dl = sail[a + 1] - sail[b + 1]
        const d = Math.hypot(ds * 0.7, dl)
        if (d > 0.75) continue
        const push = (0.75 - d) * dt * 1.4 * (dl >= 0 ? 1 : -1)
        sail[a + 1] += push
        sail[b + 1] -= push
      }
    // volleys: some ship looses at the nearest enemy, a handful of arrows at a time
    f.loose += dt * 7
    for (; f.loose > 1; f.loose--) {
      const side = Math.random() < 0.5 ? 0 : 1
      const [own, foe] = [alive[side], alive[1 - side]]
      if (!own.length || !foe.length) continue
      const a = own[Math.floor(Math.random() * own.length)] * 4
      let to = -1
      let best = 4.5
      for (const b of foe) {
        const d = Math.hypot(cur[b * 4] - cur[a], cur[b * 4 + 1] - cur[a + 1])
        if (d < best) [best, to] = [d, b * 4]
      }
      if (to < 0) continue
      f.met = true
      sim.hit[to / 4] = 1
      const spread = () => (Math.random() - 0.5) * 0.3
      for (let k = 0; k < 4; k++) {
        const hit: [number, number, number] = [cur[to] + spread(), wl + 0.04, cur[to + 1] + spread()]
        const lands = fire.loose([cur[a] + spread() * 0.4, wl + 0.06, cur[a + 1] + spread() * 0.4], hit, k * 0.07)
        if (k === 0 && Math.random() < 0.3) fire.burst(hit, 0.12, 1.8, uWind.value, lands)
      }
    }
  }

  useFrame(({ camera }, dt) => {
    for (const f of sim.fights) fightOn(f, Math.min(dt, 0.1), camera)
    fire.tick(Math.min(dt, 0.1), sim.fights.length > 0)
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * (K.real ? 1 : 2.2)) // slow enough to watch a line wheel into a ring
    const { cur, tgt } = sim
    let dirty = false
    for (let b = 0; b < layout.total; b++) {
      const i = b * 4
      if (way && layout.ship[b]) sailOn(b, Math.min(dt, 0.1))
      else {
        cur[i] += (tgt[i] - cur[i]) * k
        cur[i + 1] += (tgt[i + 1] - cur[i + 1]) * k
        let dy = tgt[i + 2] - cur[i + 2]
        dy = Math.atan2(Math.sin(dy), Math.cos(dy))
        cur[i + 2] += dy * k
      }
      cur[i + 3] += (tgt[i + 3] - cur[i + 3]) * k * 1.5
      sim.sink[b] += (sim.tSink[b] - sim.sink[b]) * k
      let s = Math.max(cur[i + 3], 0.0001)
      const x = cur[i]
      const z = cur[i + 1]
      const isShip = layout.ship[b] === 1
      const ground = Math.max(height(x, z), battle.terrain.waterLevel)
      const sink = sim.sink[b]
      if (isShip) {
        // lifting on the water, heeled a little by the wind and more in a gust
        const t = uWind.value.z
        const beat = Math.sin(t * 0.9 + b * 1.7)
        p.set(x, ground + (0.02 + 0.006 * Math.sin(t * 1.3 + b * 2.3)) * K.ship - sink * 0.6 * K.ship, z)
        const across = Math.cos(cur[i + 2]) * uWind.value.x - Math.sin(cur[i + 2]) * uWind.value.y
        q.setFromEuler(tilt.set(0.012 * Math.sin(t * 1.1 + b), cur[i + 2], -across * (0.05 + 0.025 * beat) + 0.012 * beat, 'YXZ'))
        // true size near by, up to 2.5 times it from high up, as the supply boats
        const big = K.real ? THREE.MathUtils.clamp(Math.hypot(camera.position.x - x, camera.position.y, camera.position.z - z) / 24, 1, 2.5) : 1
        s = K.real && !allowed.water(x, z, big) ? 0.0001 : s * big
        sc.set(s * K.ship, s * (1 - sink * 0.5) * K.ship, s * K.ship)
        m.compose(p, q, sc)
        for (const d of [0, 1]) ships.current[layout.shipKind[b] * 2 + d]?.setMatrixAt(layout.slotOf[b], m)
      } else {
        const siege = layout.siege[b] === 1
        p.set(x, ground - sink * 0.3 * K.engine, z)
        q.setFromAxisAngle(up, cur[i + 2])
        sc.set(s * 0.9 * K.engine, s * 0.9 * (1 - sink * 0.6) * K.engine, s * 0.9 * K.engine)
        m.compose(p, q, sc)
        if (siege) engines.current.setMatrixAt(layout.slotOf[b], m)
      }
      // lay out this block's figures only when its pose has changed
      const L = b * 5
      if (
        Math.abs(sim.last[L] - x) + Math.abs(sim.last[L + 1] - z) + Math.abs(sim.last[L + 2] - cur[i + 2]) > 0.002 ||
        Math.abs(sim.last[L + 3] - s) > 0.002 ||
        Math.abs(sim.last[L + 4] - sink) > 0.002 ||
        Number.isNaN(sim.last[L])
      ) {
        sim.last[L] = x
        sim.last[L + 1] = z
        sim.last[L + 2] = cur[i + 2]
        sim.last[L + 3] = s
        sim.last[L + 4] = sink
        placeFigures(b, x, z, cur[i + 2], s, sink, sim.onWall[b] === 1 ? ground + wallTopH : NaN)
        dirty = true
      }
    }
    for (const r of [...ships.current, engines.current]) if (r) r.instanceMatrix.needsUpdate = true
    if (dirty) for (const r of figMeshes.current) if (r) r.instanceMatrix.needsUpdate = true
    for (let u = 0; u < all.length; u++) {
      const i = u * 3
      if (way && all[u].type === 'ship' && layout.count[u]) {
        // a fleet's standard goes with its ships
        const b = (layout.start[u] + (layout.count[u] >> 1)) * 4
        sim.unitCur[i] = cur[b]
        sim.unitCur[i + 1] = cur[b + 1]
      } else {
        sim.unitCur[i] += (sim.unitTgt[i] - sim.unitCur[i]) * k
        sim.unitCur[i + 1] += (sim.unitTgt[i + 1] - sim.unitCur[i + 1]) * k
      }
      sim.unitCur[i + 2] += (sim.unitTgt[i + 2] - sim.unitCur[i + 2]) * k * 1.5
    }
  })

  const soldier = useMemo(() => soldierGeometry(), [])
  const engineGeom = useMemo(() => trebuchetGeometry(), [])
  const cloth = useMemo(() => flagMaterial(), [])
  const shipGeom = useMemo(() => warships(0.01 / 0.13), [])
  // pipeline models (pipeline/make_assets.py) replace the procedural shapes once loaded
  const treb = useModelParts('trebuchet_huihui', engineFit)
  const n = Math.max(1, layout.total)

  // hovering a block shows its unit's label
  const setHi = useViewer((st) => st.setHiUnit)
  const onMoveBlock = (blocks: number[], e: { instanceId?: number; stopPropagation: () => void }) => {
    if (e.instanceId === undefined) return
    e.stopPropagation()
    setHi(all[layout.blockUnit[blocks[e.instanceId]]]?.id ?? null)
  }
  const onMoveFig = (kind: number, e: { instanceId?: number; stopPropagation: () => void }) => {
    if (e.instanceId === undefined) return
    e.stopPropagation()
    setHi(all[layout.blockUnit[layout.kindBlocks[kind][Math.floor(e.instanceId / layout.kindStride[kind])]]]?.id ?? null)
  }
  const onOut = () => setHi(null)

  const snapById = useMemo(() => new Map(phase.units.map((s) => [s.unit, s])), [phase])

  return (
    <>
      {K.real && <Masses n={n} sim={sim} height={height} waterLevel={battle.terrain.waterLevel} wallTop={wallTopH} allowed={(b, x, z) => sim.onWall[b] === 1 || allowed.land(x, z)} onHover={(b) => setHi(b === null ? null : (all[layout.blockUnit[b]]?.id ?? null))} />}
      {(K.real ? [] : layout.kinds).map((name, ki) => (
        <FigureSet
          key={name}
          name={name}
          count={Math.max(1, layout.kindBlocks[ki].length) * layout.kindStride[ki]}
          fallback={soldier}
          body={(el) => void (figMeshes.current[ki * 2] = el)}
          kit={(el) => void (figMeshes.current[ki * 2 + 1] = el)}
          onMove={(e) => onMoveFig(ki, e)}
          onOut={onOut}
        />
      ))}
      <instancedMesh ref={engines} args={[undefined, undefined, Math.max(1, layout.engine.length)]} visible={layout.engine.length > 0} geometry={treb?.fixed ?? engineGeom} frustumCulled={false} castShadow onPointerMove={(e) => onMoveBlock(layout.engine, e)} onPointerOut={onOut}>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </instancedMesh>
      {layout.fleet.map((blocks, kind) =>
        blocks.length
          ? [shipGeom[kind].tinted, shipGeom[kind].fixed].map((geometry, d) => (
              <instancedMesh key={`${kind}-${d}-${blocks.length}`} ref={(el) => void (ships.current[kind * 2 + d] = el)} args={[geometry, undefined, blocks.length]} frustumCulled={false} castShadow receiveShadow onPointerMove={(e) => onMoveBlock(blocks, e)} onPointerOut={onOut}>
                {d ? <primitive object={buildingMaterial('moving')} attach="material" /> : <primitive object={cloth} attach="material" />}
              </instancedMesh>
            ))
          : null,
      )}
      <primitive object={fire.group} />
      <Boom fights={() => sim.fights} y={battle.terrain.waterLevel} />
      {K.real && <Standards n={n} sim={sim} ship={layout.ship} height={height} waterLevel={battle.terrain.waterLevel} wallTop={wallTopH} allowed={(b, x, z) => sim.onWall[b] === 1 || (layout.ship[b] ? allowed.water(x, z, 1) : allowed.land(x, z))} />}
      <Footprints all={all} layout={layout} sim={sim} height={height} waterLevel={battle.terrain.waterLevel} factionColor={factionColor} k={K.slot} />
      {all.map((u, ui) => (
        <Banner
          key={u.id}
          unit={u}
          index={ui}
          sim={sim.unitCur}
          height={height}
          waterLevel={battle.terrain.waterLevel}
          color={factionColor.get(u.faction) ?? '#888888'}
          state={snapById.get(u.id)?.state}
          tug={(u.standard ?? factionStandard.get(u.faction)) === 'tug'}
          script={battle.meta.bannerScript}
          real={K.real}
        />
      ))}
    </>
  )
}

/** Pipeline models in figure units: figures are modelled in metres (0.2 units a metre, as the procedural soldier). */
const FIG_M = 0.2
const figFit: Fit = () => ({ s: FIG_M })
/** The trebuchet to the procedural engine's height. */
const engineFit: Fit = (i) => ({ s: 1.6 / i.height })

/** One figure set's two instanced meshes (faction-tinted parts, fixed-colour parts), model or procedural. */
function FigureSet(props: {
  name: string
  count: number
  fallback: { body: THREE.BufferGeometry; gear: THREE.BufferGeometry }
  body: (el: THREE.InstancedMesh | null) => void
  kit: (el: THREE.InstancedMesh | null) => void
  onMove: (e: { instanceId?: number; stopPropagation: () => void }) => void
  onOut: () => void
}) {
  const model = useModelParts(props.name, figFit)
  return (
    <>
      <instancedMesh ref={props.body} args={[undefined, undefined, props.count]} geometry={model?.tinted ?? props.fallback.body} frustumCulled={false} castShadow onPointerMove={props.onMove} onPointerOut={props.onOut}>
        <meshStandardMaterial roughness={0.85} />
      </instancedMesh>
      <instancedMesh ref={props.kit} args={[undefined, undefined, props.count]} geometry={model?.fixed ?? props.fallback.gear} frustumCulled={false} castShadow>
        <meshStandardMaterial vertexColors roughness={0.7} metalness={0.15} />
      </instancedMesh>
    </>
  )
}

function mergeGeoms(parts: THREE.BufferGeometry[]) {
  const pos: number[] = []
  const nor: number[] = []
  for (const p of parts) {
    pos.push(...(p.attributes.position.array as Float32Array))
    nor.push(...(p.attributes.normal.array as Float32Array))
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.computeVertexNormals()
  return g
}

/**
 * Faint faction-coloured ground footprint under each formation (rounded rectangle aligned with
 * its facing, or a ring for sieges/garrisons), plus an arrow ahead of units on the move, so
 * encirclements and break-outs read even from far away. Updated from the live block positions.
 */
function Footprints(props: {
  /** Footprint padding scale (1 on the old map, smaller at true scale). */
  k: number
  all: Unit[]
  layout: { start: number[]; count: number[] }
  sim: { cur: Float32Array; unitTgt: Float32Array; unitCur: Float32Array; unitKind: Uint8Array; unitYaw: Float32Array; unitMoving: Uint8Array }
  height: HeightFn
  waterLevel: number
  factionColor: Map<string, string>
}) {
  const { all, layout, sim, height, waterLevel, factionColor, k } = props
  const rects = useRef<(THREE.Mesh | null)[]>([])
  const rings = useRef<(THREE.Mesh | null)[]>([])
  const arrows = useRef<(THREE.Mesh | null)[]>([])
  const rectTex = useMemo(() => roundedRectTexture(), [])
  const arrowGeo = useMemo(() => {
    const s = new THREE.Shape()
    s.moveTo(0, 1.6)
    s.lineTo(1.1, 0)
    s.lineTo(0.38, 0)
    s.lineTo(0.38, -1.4)
    s.lineTo(-0.38, -1.4)
    s.lineTo(-0.38, 0)
    s.lineTo(-1.1, 0)
    s.closePath()
    const g = new THREE.ShapeGeometry(s)
    g.rotateX(-Math.PI / 2) // shape +y -> world -z (forward)
    return g
  }, [])

  useFrame(() => {
    all.forEach((_, ui) => {
      const rect = rects.current[ui]
      const ring = rings.current[ui]
      const arrow = arrows.current[ui]
      if (!rect || !ring || !arrow) return
      const kind = sim.unitKind[ui]
      const n = layout.count[ui]
      const vis = sim.unitCur[ui * 3 + 2]
      rect.visible = ring.visible = arrow.visible = false
      if (n === 0 || kind === 0 || vis < 0.05) return
      // centroid and extents of the blocks in the unit's facing frame
      const st = layout.start[ui]
      let cx = 0
      let cz = 0
      for (let b = 0; b < n; b++) {
        cx += sim.cur[(st + b) * 4]
        cz += sim.cur[(st + b) * 4 + 1]
      }
      cx /= n
      cz /= n
      const y = Math.max(height(cx, cz), waterLevel) + 0.12 * k * k
      if (kind === 2) {
        if (k < 1) return // true scale: the ring of blocks itself shows it
        let r = 0
        for (let k = 0; k < n; k++) r += Math.hypot(sim.cur[(st + k) * 4] - cx, sim.cur[(st + k) * 4 + 1] - cz)
        r /= n
        ring.visible = true
        ring.position.set(cx, y, cz)
        ring.scale.setScalar(Math.max(k, r))
        return
      }
      const yaw = sim.unitYaw[ui]
      const c = Math.cos(yaw)
      const s = Math.sin(yaw)
      let minx = Infinity
      let maxx = -Infinity
      let minz = Infinity
      let maxz = -Infinity
      for (let k = 0; k < n; k++) {
        const dx = sim.cur[(st + k) * 4] - cx
        const dz = sim.cur[(st + k) * 4 + 1] - cz
        const lx = dx * c - dz * s
        const lz = dx * s + dz * c
        minx = Math.min(minx, lx)
        maxx = Math.max(maxx, lx)
        minz = Math.min(minz, lz)
        maxz = Math.max(maxz, lz)
      }
      if (k < 1 && all[ui].type === 'ship') return // a fleet's box would lie across the banks
      rect.visible = true
      rect.position.set(cx, y, cz)
      rect.rotation.set(-Math.PI / 2, 0, yaw)
      rect.scale.set(maxx - minx + 3 * k, maxz - minz + 3 * k, 1)
      if (sim.unitMoving[ui]) {
        arrow.visible = true
        const ahead = (maxz - minz) / 2 + 3.5 * k
        arrow.position.set(cx - s * ahead, y + 0.02 * k, cz - c * ahead)
        arrow.scale.setScalar(k)
        arrow.rotation.set(0, yaw, 0)
      }
    })
  })

  return (
    <>
      {all.map((u, ui) => {
        const color = factionColor.get(u.faction) ?? '#888888'
        return (
          <group key={u.id}>
            <mesh ref={(el) => void (rects.current[ui] = el)} renderOrder={1}>
              <planeGeometry args={[1, 1]} />
              <meshBasicMaterial map={rectTex} color={color} transparent opacity={0.38} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
            </mesh>
            <mesh ref={(el) => void (rings.current[ui] = el)} rotation-x={-Math.PI / 2} renderOrder={1}>
              <ringGeometry args={[0.93, 1.0, 72]} />
              <meshBasicMaterial color={color} transparent opacity={0.4} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
            </mesh>
            <mesh ref={(el) => void (arrows.current[ui] = el)} geometry={arrowGeo} renderOrder={1}>
              <meshBasicMaterial color={color} transparent opacity={0.45} depthWrite={false} />
            </mesh>
          </group>
        )
      })}
    </>
  )
}

/** White rounded rectangle: faint fill, stronger rim (tinted by the material colour). */
function roundedRectTexture() {
  const S = 128
  const c = document.createElement('canvas')
  c.width = c.height = S
  const g = c.getContext('2d')!
  const r = 26
  g.beginPath()
  g.roundRect(6, 6, S - 12, S - 12, r)
  g.fillStyle = 'rgba(255,255,255,0.28)'
  g.fill()
  g.lineWidth = 5
  g.strokeStyle = 'rgba(255,255,255,0.85)'
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function stateColor(base: string, state: State | undefined, out: THREE.Color) {
  out.set(base)
  if (state === 'routed') out.offsetHSL(0, -0.35, 0.15)
  else if (state === 'destroyed') out.lerp(new THREE.Color('#3b3835'), 0.75)
  else if (state === 'surrendered') out.lerp(new THREE.Color('#f2efe6'), 0.7)
}

/** Canvas text needs the web font loaded first, or the banner falls back to a system font. */
let fontPromise: Promise<unknown> | null = null
function useFontReady() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    fontPromise ??= document.fonts.load('700 88px "LXGW WenKai TC"', '呂范阿劉夏張亦郭楊蒙襄')
    fontPromise.then(() => setReady(true), () => setReady(true))
  }, [])
  return ready
}

/** Banner texture: faction field, pale border, commander's character (or unit name) in the centre. */
function bannerTexture(char: string, color: string, gold: boolean, script: string) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 160
  const g = c.getContext('2d')!
  g.fillStyle = color
  g.fillRect(0, 0, 128, 160)
  g.strokeStyle = gold ? '#e0b74a' : 'rgba(255,248,230,0.85)'
  g.lineWidth = 10
  g.strokeRect(8, 8, 112, 144)
  g.fillStyle = gold ? '#f6dc8a' : '#fbf5e6'
  drawChar(g, char, script, 64, 82, 92)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function Banner(props: {
  unit: Unit
  index: number
  sim: Float32Array
  height: HeightFn
  waterLevel: number
  color: string
  state: State | undefined
  tug: boolean
  script: string
  /** True-scale battle: the standard is drawn as a marker that grows with camera distance. */
  real?: boolean
}) {
  const { unit, index, sim, height, waterLevel, color, state, tug, script, real } = props
  const { l, lang } = useT()
  const hero = unit.type === 'hero'
  const group = useRef<THREE.Group>(null!)
  const flag = useRef<THREE.Mesh>(null!)
  const hair = useRef<THREE.Group>(null!)
  const label = useRef<HTMLDivElement>(null!)
  const tugGeo = useMemo(() => (tug ? tugGeometry() : null), [tug])
  const char = (unit.commander?.zh ?? unit.name.zh).charAt(0)
  const flagColor = state === 'surrendered' ? '#eeeae0' : state === 'destroyed' ? '#4a4642' : color
  const fontReady = useFontReady()
  const hi = useViewer((st) => st.hiUnit === unit.id)
  const setHi = useViewer((st) => st.setHiUnit)
  const showLabel = hero || hi
  const tex = useMemo(() => bannerTexture(char, flagColor, hero, script), [char, flagColor, hero, script, fontReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1.6, 2, 10, 4)
    g.translate(0.8, 0, 0)
    return g
  }, [])
  const base = useMemo(() => Float32Array.from(geo.attributes.position.array), [geo])
  const poleH = hero ? 6 : 4.6

  useFrame(({ clock, camera }) => {
    const i = index * 3
    const vis = sim[i + 2]
    group.current.visible = vis > 0.02
    if (!group.current.visible) {
      if (label.current) label.current.style.opacity = '0'
      return
    }
    const x = sim[i]
    const z = sim[i + 1]
    const fallen = state === 'destroyed'
    const gy = Math.max(height(x, z), waterLevel)
    group.current.position.set(x, gy + (real ? 0.002 : 0.2), z)
    // true scale: a ~9 m standard up close, a legible marker from afar (like Total War's unit flags)
    const ds = real ? Math.min(1.7, Math.max(0.05, camera.position.distanceTo(group.current.position) * 0.0085)) : 1
    group.current.scale.setScalar(Math.max(vis, 0.001) * ds)
    group.current.rotation.z = fallen ? 0.9 : 0
    if (label.current) label.current.style.opacity = showLabel ? String(Math.min(1, vis)) : '0'
    if (tug) {
      // horsetail strands sway from the ring
      const t = clock.elapsedTime * (state === 'fighting' ? 3.2 : 1.6) + index
      if (hair.current) {
        hair.current.rotation.z = Math.sin(t) * 0.12
        hair.current.rotation.x = Math.sin(t * 0.7 + 1) * 0.08
      }
      return
    }
    // waving flag: displace vertices by distance from the pole
    const pos = flag.current.geometry.attributes.position as THREE.BufferAttribute
    const t = clock.elapsedTime * (state === 'fighting' ? 5 : 2.6) + index
    for (let v = 0; v < pos.count; v++) {
      const bx = base[v * 3]
      pos.setZ(v, Math.sin(bx * 2.6 - t) * 0.18 * bx)
    }
    pos.needsUpdate = true
  })

  return (
    <group ref={group} onPointerOver={(e) => (e.stopPropagation(), setHi(unit.id))} onPointerOut={() => setHi(null)}>
      <mesh position-y={poleH / 2} castShadow>
        <cylinderGeometry args={[0.07, 0.07, poleH, 6]} />
        <meshStandardMaterial color="#3a2c20" />
      </mesh>
      {tug && tugGeo ? (
        <>
          {/* trident finial and ring */}
          <mesh geometry={tugGeo.head} position-y={poleH} castShadow>
            <meshStandardMaterial color="#b89a56" metalness={0.7} roughness={0.35} />
          </mesh>
          {/* horsetail hair: white for the Mongol standard (cf. the white tug, 白纛) */}
          <group ref={hair} position-y={poleH - 0.05}>
            <mesh geometry={tugGeo.hair} castShadow>
              <meshStandardMaterial color={state === 'destroyed' ? '#6b665e' : '#efe9da'} roughness={0.95} />
            </mesh>
          </group>
        </>
      ) : (
        <mesh ref={flag} geometry={geo} position={[0.07, poleH - 1.1, 0]} castShadow>
          <meshStandardMaterial map={tex} side={THREE.DoubleSide} roughness={0.9} />
        </mesh>
      )}
      {hero && (
        <mesh rotation-x={-Math.PI / 2} position-y={0.15}>
          <ringGeometry args={[1.2, 1.5, 32]} />
          <meshBasicMaterial color="#d9a521" transparent opacity={0.85} />
        </mesh>
      )}
      <Html position={[0, poleH + 0.8, 0]} center zIndexRange={[20, 0]}>
        <div ref={label} className={`unit-label${hero ? ' is-hero' : ''}`} lang={lang === 'zh' ? 'zh-Hant' : 'en'}>
          {l(unit.name)}
        </div>
      </Html>
    </group>
  )
}

/* ------------------------------------------------------------------ */
/* Soldiers: each block of ~1,000 men is drawn as FIG figures          */
/* ------------------------------------------------------------------ */

/** Figures per block (the block stands for ~1,000 men; figures are ~20x life size to read at map scale). */
export const FIG = 45
/** Horsemen per cavalry block (the first CAV of its FIG figure slots; see layoutFigures 'cav'). */
const CAV = 24
/** figKind of a block that draws no figures (ships). */
const NO_FIGS = 255

/** Local figure layout for a block: ranks for field blocks, a two-deep line for a wall walk, crew for engines. */
function layoutFigures(out: Float32Array, b: number, kind: 'block' | 'cav' | 'wall' | 'crew' | 'none') {
  for (let f = 0; f < FIG; f++) {
    const j = (b * FIG + f) * 4
    let x = 0
    let z = 0
    let on = 1
    if (kind === 'block') {
      // 9 files x 5 ranks, loosely dressed
      const col = f % 9
      const row = Math.floor(f / 9)
      x = (col - 4) * 0.19 + hash(b * 131 + f * 1.7) * 0.05
      z = (row - 2) * 0.22 + hash(b * 71 + f * 2.3) * 0.05
    } else if (kind === 'cav') {
      // horsemen: 8 files x 3 ranks, a horse length apart; the rest of the block's figures unused
      if (f >= CAV) on = 0
      const col = f % 8
      const row = Math.floor(f / 8)
      x = (col - 3.5) * 0.21 + hash(b * 131 + f * 1.7) * 0.05
      z = (row - 1) * 0.55 + hash(b * 71 + f * 2.3) * 0.08
    } else if (kind === 'wall') {
      // two ranks along the parapet (the wall is 0.8 thick); the rest held in reserve below
      if (f >= 40) on = 0
      const col = f % 20
      const row = Math.floor(f / 20)
      x = (col - 9.5) * 0.16 + hash(b * 31 + f) * 0.03
      z = -0.15 + row * 0.24
    } else if (kind === 'crew') {
      // a dozen crew behind the engine
      if (f >= 12) on = 0
      x = ((f % 6) - 2.5) * 0.2
      z = 0.75 + Math.floor(f / 6) * 0.22
    } else on = 0
    out[j] = x
    out[j + 1] = z
    out[j + 2] = hash(b * 17 + f * 5.1) * 0.35
    out[j + 3] = on ? 1 + hash(b * 7 + f * 3.3) * 0.12 : 0
  }
}

/**
 * A soldier, facing -z, ~0.34 tall: `body` holds the faction-coloured parts (tunic, shield),
 * `gear` the rest with vertex colours (legs, face, iron helmet, spear).
 */
function soldierGeometry() {
  const paint = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex)
    const n = g.attributes.position.count
    const a = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3)
    g.setAttribute('color', new THREE.BufferAttribute(a, 3))
    return g
  }
  const tunic = new THREE.CylinderGeometry(0.042, 0.062, 0.15, 7).translate(0, 0.19, 0)
  const shoulders = new THREE.BoxGeometry(0.11, 0.035, 0.06).translate(0, 0.255, 0)
  const shield = new THREE.CylinderGeometry(0.055, 0.055, 0.014, 10).rotateX(Math.PI / 2).translate(-0.06, 0.19, -0.035)
  const body = mergeColored([tunic, shoulders, shield], false)
  const legs = paint(new THREE.BoxGeometry(0.07, 0.12, 0.045).translate(0, 0.06, 0), '#3a3028')
  const head = paint(new THREE.SphereGeometry(0.032, 8, 6).translate(0, 0.3, 0), '#c49a74')
  const helmet = paint(new THREE.ConeGeometry(0.04, 0.055, 8).translate(0, 0.335, 0), '#57534b')
  const brim = paint(new THREE.CylinderGeometry(0.045, 0.045, 0.008, 8).translate(0, 0.31, 0), '#4a463f')
  const spear = paint(new THREE.CylinderGeometry(0.005, 0.005, 0.56, 4).translate(0.065, 0.27, -0.01), '#6e5132')
  const tip = paint(new THREE.ConeGeometry(0.01, 0.04, 4).translate(0.065, 0.57, -0.01), '#b8b4a8')
  const gear = mergeColored([legs, head, helmet, brim, spear, tip], true)
  return { body, gear }
}

/** Counterweight trebuchet (回回砲), facing -z: two A-frames, axle, a long arm cocked back, weight box. */
function trebuchetGeometry() {
  const wood = '#6b4c2e'
  const dark = '#4a3826'
  const parts: THREE.BufferGeometry[] = []
  const add = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex)
    const n = g.attributes.position.count
    const a = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3)
    g.setAttribute('color', new THREE.BufferAttribute(a, 3))
    parts.push(g)
  }
  // base frame
  add(new THREE.BoxGeometry(0.08, 0.08, 1.3).translate(-0.3, 0.04, 0), dark)
  add(new THREE.BoxGeometry(0.08, 0.08, 1.3).translate(0.3, 0.04, 0), dark)
  add(new THREE.BoxGeometry(0.68, 0.07, 0.08).translate(0, 0.04, -0.6), dark)
  add(new THREE.BoxGeometry(0.68, 0.07, 0.08).translate(0, 0.04, 0.6), dark)
  // A-frame uprights on each side
  for (const sx of [-0.3, 0.3])
    for (const lean of [-1, 1])
      add(new THREE.BoxGeometry(0.06, 1.05, 0.06).rotateX(lean * 0.36).translate(sx, 0.5, lean * -0.18), wood)
  // axle
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.7, 6).rotateZ(Math.PI / 2).translate(0, 0.98, 0), dark)
  // throwing arm, cocked: long end down at the back, short end up at the front
  add(new THREE.BoxGeometry(0.07, 0.07, 1.9).rotateX(-0.55).translate(0, 0.98 + 0.1, 0.2), wood)
  // counterweight box hanging from the short (front) end
  add(new THREE.BoxGeometry(0.34, 0.3, 0.3).translate(0, 1.05, -0.62), dark)
  return mergeColored(parts, true)
}

function mergeColored(parts: THREE.BufferGeometry[], colored: boolean) {
  const pos: number[] = []
  const col: number[] = []
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0
    pos.push(...(g.attributes.position.array as Float32Array))
    if (colored) col.push(...(g.attributes.color.array as Float32Array))
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  if (colored) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

/** Nearest point on any standing city's wall to (x, z), with the wall's outward normal. */
function nearestWall(x: number, z: number, structures: Battle['structures']) {
  let best: { x: number; z: number; nx: number; nz: number; d: number } | null = null
  for (const st of structures) {
    if (st.kind !== 'city') continue
    const local: [number, number][] = (st.outline as [number, number][] | undefined) ?? [
      [-st.size[0] / 2, -st.size[1] / 2],
      [st.size[0] / 2, -st.size[1] / 2],
      [st.size[0] / 2, st.size[1] / 2],
      [-st.size[0] / 2, st.size[1] / 2],
    ]
    const ring = local.map(([a, c]) => [a + st.pos[0], c + st.pos[1]] as [number, number])
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i]
      const [bx, bz] = ring[(i + 1) % ring.length]
      const vx = bx - ax
      const vz = bz - az
      const len2 = vx * vx + vz * vz
      // stay clear of the corner towers
      const t = Math.max(0.12, Math.min(0.88, ((x - ax) * vx + (z - az) * vz) / len2))
      const px = ax + t * vx
      const pz = az + t * vz
      const d = Math.hypot(x - px, z - pz)
      if (d > 12 || (best && d >= best.d)) continue // (map units)
      const len = Math.sqrt(len2)
      let nx = vz / len
      let nz = -vx / len
      if (nx * (px - st.pos[0]) + nz * (pz - st.pos[1]) < 0) [nx, nz] = [-nx, -nz]
      best = { x: px, z: pz, nx, nz, d }
    }
  }
  return best
}

/** Tug (horsetail standard): trident finial with a ring, and a cone of hanging hair strands. */
function tugGeometry() {
  const head = mergeGeoms([
    new THREE.ConeGeometry(0.09, 0.7, 6).translate(0, 0.45, 0).toNonIndexed(),
    new THREE.ConeGeometry(0.05, 0.4, 5).rotateZ(-0.35).translate(0.22, 0.32, 0).toNonIndexed(),
    new THREE.ConeGeometry(0.05, 0.4, 5).rotateZ(0.35).translate(-0.22, 0.32, 0).toNonIndexed(),
    new THREE.BoxGeometry(0.5, 0.06, 0.06).translate(0, 0.1, 0).toNonIndexed(),
    new THREE.TorusGeometry(0.2, 0.045, 6, 18).rotateX(Math.PI / 2).toNonIndexed(),
  ])
  const strands: THREE.BufferGeometry[] = []
  for (let i = 0; i < 70; i++) {
    const a = (i / 70) * Math.PI * 2 + hash(i) * 0.3
    const r = 0.12 + (hash(i * 3.1) + 0.5) * 0.1
    const len = 1.7 + hash(i * 5.7) * 0.5
    const lean = 0.14 + (hash(i * 2.3) + 0.5) * 0.1
    strands.push(
      new THREE.CylinderGeometry(0.018, 0.03, len, 3)
        .translate(0, -len / 2, 0)
        .rotateZ(lean * Math.cos(a))
        .rotateX(-lean * Math.sin(a))
        .translate(Math.cos(a) * r, 0, Math.sin(a) * r)
        .toNonIndexed(),
    )
  }
  return { head, hair: mergeGeoms(strands) }
}

const STAKES = 80
/** The bar of a blockade: driven stakes with an iron cable slung between them. */
function Boom({ fights, y }: { fights: () => Fight[]; y: number }) {
  const mesh = useRef<THREE.InstancedMesh>(null!)
  const { geo, mat } = useMemo(() => {
    const stake = new THREE.CylinderGeometry(0.018, 0.024, 0.2, 6).translate(0, 0.03, 0).toNonIndexed()
    const cable = new THREE.TorusGeometry(0.26, 0.008, 4, 10, Math.PI * 0.62).rotateZ(Math.PI * 1.19).translate(0.21, 0.29, 0).toNonIndexed()
    const paint = (g: THREE.BufferGeometry, c: string) => {
      const [k, n] = [new THREE.Color(c), g.attributes.position.count]
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [k.r, k.g, k.b][i % 3]), 3))
      return g
    }
    return { geo: mergeGeometries([paint(stake, '#5b432b'), paint(cable, '#2b2a2a')]), mat: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) }
  }, [])
  useEffect(() => () => void (geo.dispose(), mat.dispose()), [geo, mat])
  const v = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }), [])
  useFrame(({ camera }) => {
    let n = 0
    for (const f of fights()) {
      if (!f.run) continue
      const grow = THREE.MathUtils.clamp(Math.hypot(camera.position.x - f.at[0], camera.position.y, camera.position.z - f.at[1]) / 16, 1, 3)
      v.q.setFromAxisAngle(v.up, f.run.bearing)
      for (const q of f.stakes) {
        if (!q.up || n >= STAKES) continue
        mesh.current.setMatrixAt(n++, v.m.compose(v.p.set(q.x, y, q.z), v.q, v.s.set(1, grow, grow)))
      }
    }
    mesh.current.count = n
    mesh.current.visible = n > 0
    mesh.current.instanceMatrix.needsUpdate = n > 0
  })
  return <instancedMesh ref={mesh} args={[geo, mat, STAKES]} frustumCulled={false} castShadow />
}
