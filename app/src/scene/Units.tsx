import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { blocksFor, formationSlots, garrisonSlots, hash, MAX_BLOCKS_PER_UNIT, siegeRing } from '../engine/formation'
import { useViewer } from '../state/store'
import { detailScale, wallHeight } from './World'
import { drawChar } from '../ui/banner'
import { nearestOnPolyline, type HeightFn, riverPath } from '../engine/terrain'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'
import { type Fit, useModelParts } from './InstancedModel'

type Unit = Battle['units'][number]
type State = Phase['units'][number]['state']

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
      const n = u.type === 'hero' ? 0 : blocksFor(u.strength.max, u.strength.min)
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
    return { start, count, total, blockUnit, ship, siege, kinds, kindBlocks, kindStride, figKind, figSlot, cav }
  }, [all, battle.factions])

  // DEM battles at heroic RTS scale (World DETAIL_REAL): blocks, figures, ships and engines readable from camera height
  const K = useMemo(() => {
    const real = detailScale(battle) < 1
    return real ? { slot: 0.85, fig: 0.41, ship: 0.6, engine: 0.55, v: 0.45, real } : { slot: 1, fig: 1, ship: 1, engine: 1, v: 1, real }
  }, [battle])
  const wallTopH = wallHeight(battle)
  const sim = useMemo(() => {
    const n = layout.total
    return {
      cur: new Float32Array(n * 4), // x, z, yaw, scale
      tgt: new Float32Array(n * 4),
      sink: new Float32Array(n), // destroyed units sink
      tSink: new Float32Array(n),
      slots: new Float32Array(MAX_BLOCKS_PER_UNIT * 2),
      unitCur: new Float32Array(all.length * 3), // centre x, z, visible
      unitTgt: new Float32Array(all.length * 3),
      unitKind: new Uint8Array(all.length), // footprint: 0 none, 1 rectangle, 2 ring
      unitYaw: new Float32Array(all.length),
      unitMoving: new Uint8Array(all.length),
      // soldiers: FIG figures per block, local (x, z, yaw jitter, scale); 0 scale = hidden
      figLocal: new Float32Array(n * FIG * 4),
      onWall: new Uint8Array(n), // garrison block standing on a wall walk
      last: new Float32Array(n * 5).fill(NaN), // pose the figures were last laid out for
      first: true,
    }
  }, [layout, all.length])

  // per figure set: [2k] faction-coloured parts (coat, shield), [2k + 1] fixed-colour parts (head, helmet, legs, spear)
  const figMeshes = useRef<(THREE.InstancedMesh | null)[]>([])
  const engines = useRef<THREE.InstancedMesh>(null!) // counterweight trebuchets
  const hulls = useRef<THREE.InstancedMesh>(null!)
  const sails = useRef<THREE.InstancedMesh>(null!)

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
      const formation = s?.state === 'routed' ? 'scattered' : (s?.formation ?? 'line')
      const ring = formation === 'siege-ring' && s
      const walls = formation === 'garrison' && s
      sim.unitKind[ui] = !s ? 0 : ring || walls ? 2 : 1
      sim.unitMoving[ui] = s?.state === 'moving' ? 1 : 0
      sim.unitYaw[ui] = (-(s?.facing ?? 0) * Math.PI) / 180
      if (walls) garrisonSlots(s.pos, n, standing, sim.slots, K.slot)
      else if (ring) {
        // world-aligned ring around the besieged structure; banner/label sit on the side facing
        // away from the nearest other structure, so they don't land on a neighbouring city
        const r = siegeRing(s.pos, n, standing, sim.slots, K.slot)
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
        sim.unitTgt[ui * 3] = s.pos[0] + dx * (r + 2 * K.slot)
        sim.unitTgt[ui * 3 + 1] = s.pos[1] + dz * (r + 2 * K.slot)
      } else formationSlots(formation, n, sim.slots, K.slot)
      const yaw = ring || walls ? 0 : (-(s?.facing ?? 0) * Math.PI) / 180
      // ships need sea room: spread fleet formations out
      if (u.type === 'ship' && !ring && !walls) for (let k = 0; k < n * 2; k++) sim.slots[k] *= 1.6
      const c = Math.cos(yaw)
      const si = Math.sin(yaw)
      for (let k = 0; k < n; k++) {
        const b = st + k
        if (s) {
          const lx = sim.slots[k * 2]
          const lz = sim.slots[k * 2 + 1]
          let tx = s.pos[0] + lx * c + lz * si
          let tz = s.pos[1] - lx * si + lz * c
          // ships stay afloat: a slot on the bank is pulled into the channel
          if (u.type === 'ship' && height(tx, tz) > battle.terrain.waterLevel + 0.05 * K.v) {
            const [rx, rz] = nearestOnPolyline(tx, tz, riverPath(battle))
            const d = Math.hypot(tx - rx, tz - rz) || 1
            const keep = Math.min(d, battle.terrain.riverWidth / 2 - 1.2 * K.slot)
            tx = rx + ((tx - rx) / d) * keep
            tz = rz + ((tz - rz) / d) * keep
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
          layoutFigures(sim.figLocal, b, u.type === 'ship' || wet ? 'none' : u.type === 'siege' ? 'crew' : wallYaw !== null ? 'wall' : layout.cav[b] ? 'cav' : 'block')
          sim.tgt[b * 4] = tx
          sim.tgt[b * 4 + 1] = tz
          // garrisons face outward from the centre; besiegers face inward, towards the walls
          sim.tgt[b * 4 + 2] =
            wallYaw !== null
              ? wallYaw
              : formation === 'garrison'
              ? Math.atan2(-lx, -lz) + Math.PI
              : formation === 'siege-ring'
                ? Math.atan2(-lx, -lz)
                : yaw + hash(b) * 0.15
          sim.tgt[b * 4 + 3] = 1
        } else {
          sim.tgt[b * 4 + 3] = 0
        }
        sim.tSink[b] = s?.state === 'destroyed' ? 1 : 0
        stateColor(factionColor.get(u.faction) ?? '#888888', s?.state, col)
        hulls.current.setColorAt(b, col)
        const fk = layout.figKind[b]
        const body = fk === NO_FIGS ? null : figMeshes.current[fk * 2]
        const stride = layout.kindStride[fk]
        if (body) for (let f = 0; f < stride; f++) body.setColorAt(layout.figSlot[b] * stride + f, col)
        sim.last[b * 5] = NaN // re-lay its figures
      }
    })
    for (const r of [hulls.current, ...figMeshes.current.filter((_, i) => i % 2 === 0)]) if (r?.instanceColor) r.instanceColor.needsUpdate = true
    if (sim.first) {
      sim.cur.set(sim.tgt)
      sim.unitCur.set(sim.unitTgt)
      sim.sink.set(sim.tSink)
      sim.first = false
    }
  }, [phase, all, layout, sim, factionColor, battle.structures, battle.terrain, height])

  const m = useMemo(() => new THREE.Matrix4(), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const sc = useMemo(() => new THREE.Vector3(), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const zero = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), [])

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

  useFrame((_, dt) => {
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 2.2)
    const { cur, tgt } = sim
    let dirty = false
    for (let b = 0; b < layout.total; b++) {
      const i = b * 4
      cur[i] += (tgt[i] - cur[i]) * k
      cur[i + 1] += (tgt[i + 1] - cur[i + 1]) * k
      let dy = tgt[i + 2] - cur[i + 2]
      dy = Math.atan2(Math.sin(dy), Math.cos(dy))
      cur[i + 2] += dy * k
      cur[i + 3] += (tgt[i + 3] - cur[i + 3]) * k * 1.5
      sim.sink[b] += (sim.tSink[b] - sim.sink[b]) * k
      const s = Math.max(cur[i + 3], 0.0001)
      const x = cur[i]
      const z = cur[i + 1]
      const isShip = layout.ship[b] === 1
      const ground = Math.max(height(x, z), battle.terrain.waterLevel)
      const sink = sim.sink[b]
      if (isShip) {
        p.set(x, ground + 0.02 * K.ship - sink * 0.6 * K.ship, z)
        q.setFromAxisAngle(up, cur[i + 2])
        sc.set(s * K.ship, s * (1 - sink * 0.5) * K.ship, s * K.ship)
        m.compose(p, q, sc)
        hulls.current.setMatrixAt(b, m)
        sails.current.setMatrixAt(b, m)
        engines.current.setMatrixAt(b, zero)
      } else {
        hulls.current.setMatrixAt(b, zero)
        sails.current.setMatrixAt(b, zero)
        const siege = layout.siege[b] === 1
        p.set(x, ground - sink * 0.3 * K.engine, z)
        q.setFromAxisAngle(up, cur[i + 2])
        sc.set(s * 0.9 * K.engine, s * 0.9 * (1 - sink * 0.6) * K.engine, s * 0.9 * K.engine)
        m.compose(p, q, sc)
        engines.current.setMatrixAt(b, siege ? m : zero)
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
    for (const r of [hulls, sails, engines]) r.current.instanceMatrix.needsUpdate = true
    if (dirty) for (const r of figMeshes.current) if (r) r.instanceMatrix.needsUpdate = true
    for (let u = 0; u < all.length; u++) {
      const i = u * 3
      sim.unitCur[i] += (sim.unitTgt[i] - sim.unitCur[i]) * k
      sim.unitCur[i + 1] += (sim.unitTgt[i + 1] - sim.unitCur[i + 1]) * k
      sim.unitCur[i + 2] += (sim.unitTgt[i + 2] - sim.unitCur[i + 2]) * k * 1.5
    }
  })

  const soldier = useMemo(() => soldierGeometry(), [])
  const engineGeom = useMemo(() => trebuchetGeometry(), [])
  const hullGeom = useMemo(() => hullGeometry(), [])
  const sailGeom = useMemo(() => sailGeometry(), [])
  // pipeline models (pipeline/make_assets.py) replace the procedural shapes once loaded
  const junk = useModelParts('ship_junk', shipFit)
  const treb = useModelParts('trebuchet_huihui', engineFit)
  const n = Math.max(1, layout.total)

  // hovering a block shows its unit's label
  const setHi = useViewer((st) => st.setHiUnit)
  const onMove = (e: { instanceId?: number; stopPropagation: () => void }) => {
    if (e.instanceId === undefined) return
    e.stopPropagation()
    setHi(all[layout.blockUnit[e.instanceId]]?.id ?? null)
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
      {layout.kinds.map((name, ki) => (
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
      <instancedMesh ref={engines} args={[undefined, undefined, n]} geometry={treb?.fixed ?? engineGeom} frustumCulled={false} castShadow onPointerMove={onMove} onPointerOut={onOut}>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </instancedMesh>
      <instancedMesh ref={hulls} args={[undefined, undefined, n]} geometry={junk?.tinted ?? hullGeom} frustumCulled={false} castShadow onPointerMove={onMove} onPointerOut={onOut}>
        <meshStandardMaterial roughness={0.75} side={junk ? THREE.DoubleSide : THREE.FrontSide} />
      </instancedMesh>
      <instancedMesh ref={sails} args={[undefined, undefined, n]} geometry={junk?.fixed ?? sailGeom} frustumCulled={false} castShadow onPointerMove={onMove} onPointerOut={onOut}>
        {/* the junk's fixed parts carry their own colours (hull timber, matting sails); the procedural sail is plain canvas */}
        <meshStandardMaterial key={junk ? 'model' : 'proc'} vertexColors={!!junk} color={junk ? '#ffffff' : '#efe6d0'} roughness={0.9} side={THREE.DoubleSide} />
      </instancedMesh>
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
/** The junk to the procedural hull's length, sitting a little into the water. */
const shipFit: Fit = (i) => {
  const s = 2.4 / i.footprint[1]
  return { s, y: -i.height * 0.06 * s }
}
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

/** River warship: a long pointed hull (along z, bow at -z) with a raised stern deck. */
function hullGeometry() {
  const s = new THREE.Shape()
  s.moveTo(0, -1.25)
  s.quadraticCurveTo(0.5, -0.7, 0.48, 0.2)
  s.lineTo(0.42, 1.05)
  s.lineTo(-0.42, 1.05)
  s.lineTo(-0.48, 0.2)
  s.quadraticCurveTo(-0.5, -0.7, 0, -1.25)
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.32, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 })
  g.rotateX(Math.PI / 2) // shape's y becomes z, extrusion goes down
  g.translate(0, 0.34, 0)
  const deck = new THREE.BoxGeometry(0.7, 0.22, 0.5).translate(0, 0.44, 0.75)
  return mergeGeoms([g.toNonIndexed(), deck.toNonIndexed()])
}

/** Junk rig: fore-and-aft lug sails (main + fore) in the hull's plane, slightly bellied, on masts. */
function sailGeometry() {
  const lug = (r: number, h: number, theta: number, y: number, z: number) =>
    new THREE.CylinderGeometry(r, r, h, 8, 4, true, -theta / 2, theta)
      .translate(0, 0, -r + 0.18) // arc bellies out to +x by ~0.18
      .rotateY(Math.PI / 2) // sail plane along the hull (z)
      .translate(0, y, z)
  const main = lug(3, 1.15, 0.36, 1.3, 0.2)
  const fore = lug(2.2, 0.75, 0.32, 1.0, -0.7)
  const mainMast = new THREE.CylinderGeometry(0.04, 0.05, 2.1, 5).translate(0, 1.1, 0.2)
  const foreMast = new THREE.CylinderGeometry(0.035, 0.045, 1.5, 5).translate(0, 0.8, -0.7)
  return mergeGeoms([main.toNonIndexed(), fore.toNonIndexed(), mainMast.toNonIndexed(), foreMast.toNonIndexed()])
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
      for (let k = 0; k < n; k++) {
        cx += sim.cur[(st + k) * 4]
        cz += sim.cur[(st + k) * 4 + 1]
      }
      cx /= n
      cz /= n
      const y = Math.max(height(cx, cz), waterLevel) + 0.12 * k * k
      if (kind === 2) {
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
    const ds = real ? Math.min(1, Math.max(0.02, camera.position.distanceTo(group.current.position) * 0.0055)) : 1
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
