import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { blocksFor, formationSlots, garrisonSlots, hash, MAX_BLOCKS_PER_UNIT, siegeRing } from '../engine/formation'
import { useViewer } from '../state/store'
import { nearestOnPolyline, type HeightFn } from '../engine/terrain'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'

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
    all.forEach((u, ui) => {
      for (let k = 0; k < count[ui]; k++) {
        blockUnit[start[ui] + k] = ui
        ship[start[ui] + k] = u.type === 'ship' ? 1 : 0
      }
    })
    return { start, count, total, blockUnit, ship }
  }, [all])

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
      first: true,
    }
  }, [layout, all.length])

  const tokens = useRef<THREE.InstancedMesh>(null!)
  const shields = useRef<THREE.InstancedMesh>(null!)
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
      if (walls) garrisonSlots(s.pos, n, standing, sim.slots)
      else if (ring) {
        // world-aligned ring around the besieged structure; banner/label sit on the side facing
        // away from the nearest other structure, so they don't land on a neighbouring city
        const r = siegeRing(s.pos, n, standing, sim.slots)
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
        sim.unitTgt[ui * 3] = s.pos[0] + dx * (r + 2)
        sim.unitTgt[ui * 3 + 1] = s.pos[1] + dz * (r + 2)
      } else formationSlots(formation, n, sim.slots)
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
          if (u.type === 'ship' && height(tx, tz) > battle.terrain.waterLevel + 0.05) {
            const [rx, rz] = nearestOnPolyline(tx, tz, battle.terrain.river)
            const d = Math.hypot(tx - rx, tz - rz) || 1
            const keep = Math.min(d, battle.terrain.riverWidth / 2 - 1.2)
            tx = rx + ((tx - rx) / d) * keep
            tz = rz + ((tz - rz) / d) * keep
          }
          sim.tgt[b * 4] = tx
          sim.tgt[b * 4 + 1] = tz
          // garrisons face outward from the centre; besiegers face inward, towards the walls
          sim.tgt[b * 4 + 2] =
            formation === 'garrison'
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
        tokens.current.setColorAt(b, col)
        hulls.current.setColorAt(b, col)
        shields.current.setColorAt(b, col.offsetHSL(0, -0.05, 0.12))
      }
    })
    for (const r of [tokens, shields, hulls]) if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true
    if (sim.first) {
      sim.cur.set(sim.tgt)
      sim.unitCur.set(sim.unitTgt)
      sim.sink.set(sim.tSink)
      sim.first = false
    }
  }, [phase, all, layout, sim, factionColor, battle.structures, battle.terrain, height])

  const m = useMemo(() => new THREE.Matrix4(), [])
  const local = useMemo(() => new THREE.Matrix4().makeTranslation(0, 0.55, -0.3), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const sc = useMemo(() => new THREE.Vector3(), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const zero = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), [])

  useFrame((_, dt) => {
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 2.2)
    const { cur, tgt } = sim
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
      const y = ground + (isShip ? 0.02 : 0.25) - sim.sink[b] * (isShip ? 0.6 : 0.35)
      p.set(x, y, z)
      q.setFromAxisAngle(up, cur[i + 2])
      sc.set(s, s * (1 - sim.sink[b] * 0.5), s)
      m.compose(p, q, sc)
      if (isShip) {
        hulls.current.setMatrixAt(b, m)
        sails.current.setMatrixAt(b, m)
        tokens.current.setMatrixAt(b, zero)
        shields.current.setMatrixAt(b, zero)
      } else {
        tokens.current.setMatrixAt(b, m)
        m.multiply(local)
        shields.current.setMatrixAt(b, m)
        hulls.current.setMatrixAt(b, zero)
        sails.current.setMatrixAt(b, zero)
      }
    }
    for (const r of [tokens, shields, hulls, sails]) r.current.instanceMatrix.needsUpdate = true
    for (let u = 0; u < all.length; u++) {
      const i = u * 3
      sim.unitCur[i] += (sim.unitTgt[i] - sim.unitCur[i]) * k
      sim.unitCur[i + 1] += (sim.unitTgt[i + 1] - sim.unitCur[i + 1]) * k
      sim.unitCur[i + 2] += (sim.unitTgt[i + 2] - sim.unitCur[i + 2]) * k * 1.5
    }
  })

  const tokenGeom = useMemo(() => new RoundedBoxGeometry(1.7, 0.5, 1.1, 2, 0.12), [])
  const shieldGeom = useMemo(() => shieldGeometry(), [])
  const hullGeom = useMemo(() => hullGeometry(), [])
  const sailGeom = useMemo(() => sailGeometry(), [])
  const n = Math.max(1, layout.total)

  // hovering a block shows its unit's label
  const setHi = useViewer((st) => st.setHiUnit)
  const onMove = (e: { instanceId?: number; stopPropagation: () => void }) => {
    if (e.instanceId === undefined) return
    e.stopPropagation()
    setHi(all[layout.blockUnit[e.instanceId]]?.id ?? null)
  }
  const onOut = () => setHi(null)

  const snapById = useMemo(() => new Map(phase.units.map((s) => [s.unit, s])), [phase])

  return (
    <>
      <instancedMesh ref={tokens} args={[tokenGeom, undefined, n]} frustumCulled={false} castShadow onPointerMove={onMove} onPointerOut={onOut}>
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>
      <instancedMesh ref={shields} args={[shieldGeom, undefined, n]} frustumCulled={false} castShadow>
        <meshStandardMaterial roughness={0.6} />
      </instancedMesh>
      <instancedMesh ref={hulls} args={[hullGeom, undefined, n]} frustumCulled={false} castShadow onPointerMove={onMove} onPointerOut={onOut}>
        <meshStandardMaterial roughness={0.75} />
      </instancedMesh>
      <instancedMesh ref={sails} args={[sailGeom, undefined, n]} frustumCulled={false} castShadow onPointerMove={onMove} onPointerOut={onOut}>
        <meshStandardMaterial color="#efe6d0" roughness={0.9} side={THREE.DoubleSide} />
      </instancedMesh>
      <Footprints all={all} layout={layout} sim={sim} height={height} waterLevel={battle.terrain.waterLevel} factionColor={factionColor} />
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
        />
      ))}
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
  all: Unit[]
  layout: { start: number[]; count: number[] }
  sim: { cur: Float32Array; unitTgt: Float32Array; unitCur: Float32Array; unitKind: Uint8Array; unitYaw: Float32Array; unitMoving: Uint8Array }
  height: HeightFn
  waterLevel: number
  factionColor: Map<string, string>
}) {
  const { all, layout, sim, height, waterLevel, factionColor } = props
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
      const y = Math.max(height(cx, cz), waterLevel) + 0.12
      if (kind === 2) {
        let r = 0
        for (let k = 0; k < n; k++) r += Math.hypot(sim.cur[(st + k) * 4] - cx, sim.cur[(st + k) * 4 + 1] - cz)
        r /= n
        ring.visible = true
        ring.position.set(cx, y, cz)
        ring.scale.setScalar(Math.max(1, r))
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
      rect.scale.set(maxx - minx + 3, maxz - minz + 3, 1)
      if (sim.unitMoving[ui]) {
        arrow.visible = true
        const ahead = (maxz - minz) / 2 + 3.5
        arrow.position.set(cx - s * ahead, y + 0.02, cz - c * ahead)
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

function shieldGeometry() {
  const s = new THREE.Shape()
  s.moveTo(-0.45, 0.4)
  s.lineTo(0.45, 0.4)
  s.lineTo(0.45, -0.05)
  s.quadraticCurveTo(0.4, -0.35, 0, -0.5)
  s.quadraticCurveTo(-0.4, -0.35, -0.45, -0.05)
  s.closePath()
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.03, bevelSegments: 1 })
  g.translate(0, 0.5, 0)
  return g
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
function bannerTexture(char: string, color: string, gold: boolean) {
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
  g.font = '700 88px "LXGW WenKai TC", "Kaiti TC", "STKaiti", serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(char, 64, 84)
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
}) {
  const { unit, index, sim, height, waterLevel, color, state } = props
  const { l, lang } = useT()
  const hero = unit.type === 'hero'
  const group = useRef<THREE.Group>(null!)
  const flag = useRef<THREE.Mesh>(null!)
  const label = useRef<HTMLDivElement>(null!)
  const char = (unit.commander?.zh ?? unit.name.zh).charAt(0)
  const flagColor = state === 'surrendered' ? '#eeeae0' : state === 'destroyed' ? '#4a4642' : color
  const fontReady = useFontReady()
  const hi = useViewer((st) => st.hiUnit === unit.id)
  const setHi = useViewer((st) => st.setHiUnit)
  const showLabel = hero || hi
  const tex = useMemo(() => bannerTexture(char, flagColor, hero), [char, flagColor, hero, fontReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1.6, 2, 10, 4)
    g.translate(0.8, 0, 0)
    return g
  }, [])
  const base = useMemo(() => Float32Array.from(geo.attributes.position.array), [geo])
  const poleH = hero ? 6 : 4.6

  useFrame(({ clock }) => {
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
    group.current.position.set(x, Math.max(height(x, z), waterLevel) + 0.2, z)
    group.current.scale.setScalar(Math.max(vis, 0.001))
    group.current.rotation.z = fallen ? 0.9 : 0
    if (label.current) label.current.style.opacity = showLabel ? String(Math.min(1, vis)) : '0'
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
      <mesh ref={flag} geometry={geo} position={[0.07, poleH - 1.1, 0]} castShadow>
        <meshStandardMaterial map={tex} side={THREE.DoubleSide} roughness={0.9} />
      </mesh>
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
