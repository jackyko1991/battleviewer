import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { blocksFor, formationSlots, hash, MAX_BLOCKS_PER_UNIT } from '../engine/formation'
import type { HeightFn } from '../engine/terrain'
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
    return { start, count, total }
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
      first: true,
    }
  }, [layout, all.length])

  const tokens = useRef<THREE.InstancedMesh>(null!)
  const shields = useRef<THREE.InstancedMesh>(null!)

  // phase -> targets + colours
  useEffect(() => {
    const snap = new Map(phase.units.map((s) => [s.unit, s]))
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
      formationSlots(formation, n, sim.slots)
      const yaw = (-(s?.facing ?? 0) * Math.PI) / 180
      const c = Math.cos(yaw)
      const si = Math.sin(yaw)
      for (let k = 0; k < n; k++) {
        const b = st + k
        if (s) {
          const lx = sim.slots[k * 2]
          const lz = sim.slots[k * 2 + 1]
          sim.tgt[b * 4] = s.pos[0] + lx * c + lz * si
          sim.tgt[b * 4 + 1] = s.pos[1] - lx * si + lz * c
          // garrisons/rings face outward from the centre
          sim.tgt[b * 4 + 2] =
            formation === 'garrison' || formation === 'siege-ring' ? Math.atan2(-lx, -lz) + Math.PI : yaw + hash(b) * 0.15
          sim.tgt[b * 4 + 3] = 1
        } else {
          sim.tgt[b * 4 + 3] = 0
        }
        sim.tSink[b] = s?.state === 'destroyed' ? 1 : 0
        stateColor(factionColor.get(u.faction) ?? '#888888', s?.state, col)
        tokens.current.setColorAt(b, col)
        shields.current.setColorAt(b, col.offsetHSL(0, -0.05, 0.12))
      }
    })
    if (tokens.current.instanceColor) tokens.current.instanceColor.needsUpdate = true
    if (shields.current.instanceColor) shields.current.instanceColor.needsUpdate = true
    if (sim.first) {
      sim.cur.set(sim.tgt)
      sim.unitCur.set(sim.unitTgt)
      sim.sink.set(sim.tSink)
      sim.first = false
    }
  }, [phase, all, layout, sim, factionColor])

  const m = useMemo(() => new THREE.Matrix4(), [])
  const local = useMemo(() => new THREE.Matrix4().makeTranslation(0, 0.55, -0.3), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const sc = useMemo(() => new THREE.Vector3(), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])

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
      const y = Math.max(height(x, z), battle.terrain.waterLevel) + 0.25 - sim.sink[b] * 0.35
      p.set(x, y, z)
      q.setFromAxisAngle(up, cur[i + 2])
      sc.set(s, s * (1 - sim.sink[b] * 0.5), s)
      m.compose(p, q, sc)
      tokens.current.setMatrixAt(b, m)
      m.multiply(local)
      shields.current.setMatrixAt(b, m)
    }
    tokens.current.instanceMatrix.needsUpdate = true
    shields.current.instanceMatrix.needsUpdate = true
    for (let u = 0; u < all.length; u++) {
      const i = u * 3
      sim.unitCur[i] += (sim.unitTgt[i] - sim.unitCur[i]) * k
      sim.unitCur[i + 1] += (sim.unitTgt[i + 1] - sim.unitCur[i + 1]) * k
      sim.unitCur[i + 2] += (sim.unitTgt[i + 2] - sim.unitCur[i + 2]) * k * 1.5
    }
  })

  const tokenGeom = useMemo(() => new RoundedBoxGeometry(1.7, 0.5, 1.1, 2, 0.12), [])
  const shieldGeom = useMemo(() => shieldGeometry(), [])
  const n = Math.max(1, layout.total)

  const snapById = useMemo(() => new Map(phase.units.map((s) => [s.unit, s])), [phase])

  return (
    <>
      <instancedMesh ref={tokens} args={[tokenGeom, undefined, n]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>
      <instancedMesh ref={shields} args={[shieldGeom, undefined, n]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.6} />
      </instancedMesh>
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
    if (label.current) label.current.style.opacity = String(Math.min(1, vis))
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
    <group ref={group}>
      <mesh position-y={poleH / 2}>
        <cylinderGeometry args={[0.07, 0.07, poleH, 6]} />
        <meshStandardMaterial color="#3a2c20" />
      </mesh>
      <mesh ref={flag} geometry={geo} position={[0.07, poleH - 1.1, 0]}>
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
