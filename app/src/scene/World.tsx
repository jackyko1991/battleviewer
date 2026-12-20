import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Water as WaterImpl } from 'three/examples/jsm/objects/Water.js'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'
import { distToPolyline, fbm, type HeightFn } from '../engine/terrain'
import { hash } from '../engine/formation'
import { pbr, worldBox } from './textures'

/* ------------------------------------------------------------------ */
/* Terrain: PBR splatting — grass and rock/earth sets (colour, normal,  */
/* roughness) blended per vertex by slope, height and fBm; the old      */
/* palette survives as a gentle hue tint                               */
/* ------------------------------------------------------------------ */

const SAND = new THREE.Color('#cdbb8e')
const FIELD = new THREE.Color('#a9a873')
const GRASS = new THREE.Color('#8f9a63')
const FOREST_FLOOR = new THREE.Color('#6f7a50')
const ROCK = new THREE.Color('#8b7d66')
const EARTH = new THREE.Color('#a48d68')

export function Terrain({ battle, height }: { battle: Battle; height: HeightFn }) {
  const geom = useMemo(() => {
    const [w, d] = battle.meta.mapSize
    const g = new THREE.PlaneGeometry(w, d, 240, 240)
    g.rotateX(-Math.PI / 2)
    const pos = g.attributes.position
    for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)))
    g.computeVertexNormals()
    const nrm = g.attributes.normal
    const colors = new Float32Array(pos.count * 3)
    const splat = new Float32Array(pos.count) // 0 = grass set, 1 = rock/earth set
    const c = new THREE.Color()
    const white = new THREE.Color(1, 1, 1)
    const wl = battle.terrain.waterLevel
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const rel = pos.getY(i) - wl
      const slope = 1 - nrm.getY(i) // 0 flat .. 1 vertical
      const n1 = fbm(x * 0.045, z * 0.045)
      const n2 = fbm(x * 0.21 + 7, z * 0.21 - 3, 3)
      // base by height: banks -> fields -> grass -> wooded hills
      if (rel < 0.45) c.copy(SAND)
      else if (rel < 2.2) c.copy(FIELD).lerp(GRASS, THREE.MathUtils.clamp(0.5 + n1, 0, 1))
      else c.copy(GRASS).lerp(FOREST_FLOOR, THREE.MathUtils.clamp((rel - 2.2) / 6 + n1 * 0.5, 0, 1))
      // patches of bare earth in the fields, rock on steep ground
      if (rel >= 0.45 && rel < 2.2 && n2 > 0.22) c.lerp(EARTH, Math.min(1, (n2 - 0.22) * 3) * 0.6)
      c.lerp(ROCK, THREE.MathUtils.smoothstep(slope, 0.12, 0.32))
      c.offsetHSL(0, 0, n2 * 0.05)
      // the textures carry the brightness; the palette only tints the hue (normalised to ~1)
      const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b
      c.multiplyScalar(0.95 / Math.max(lum, 0.05)).lerp(white, 0.2)
      colors.set([c.r, c.g, c.b], i * 3)
      const bank = rel < 0.45 ? 0.9 : 0
      const earth = rel >= 0.45 && rel < 2.2 && n2 > 0.22 ? Math.min(1, (n2 - 0.22) * 3) * 0.55 : 0
      splat[i] = Math.min(1, Math.max(bank, earth, THREE.MathUtils.smoothstep(slope, 0.1, 0.28)))
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    g.setAttribute('splat', new THREE.BufferAttribute(splat, 1))
    return g
  }, [battle, height])

  const material = useMemo(() => splatMaterial(battle.meta.mapSize[0] / 7), [battle])
  return (
    <>
      <mesh geometry={geom} material={material} receiveShadow />
      <Water battle={battle} />
    </>
  )
}

/** Standard material whose map/normal/roughness lookups blend two PBR sets by a `splat` attribute. */
function splatMaterial(repeat: number) {
  const grass = pbr('grass_ground', repeat)
  const rock = pbr('aerial_ground_rock', repeat)
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...grass, roughness: 1, metalness: 0 })
  m.normalScale.set(0.9, 0.9)
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rockMap = { value: rock.map }
    sh.uniforms.rockNormal = { value: rock.normalMap }
    sh.uniforms.rockRough = { value: rock.roughnessMap }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float splat;\nvarying float vSplat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D rockMap;\nuniform sampler2D rockNormal;\nuniform sampler2D rockRough;\nvarying float vSplat;')
      .replace(
        'vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
        'vec4 sampledDiffuseColor = mix( texture2D( map, vMapUv ), texture2D( rockMap, vMapUv ), vSplat );',
      )
      .replace(
        'vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );',
        'vec4 texelRoughness = mix( texture2D( roughnessMap, vRoughnessMapUv ), texture2D( rockRough, vRoughnessMapUv ), vSplat );',
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec3 mapN = mix( texture2D( normalMap, vNormalMapUv ).xyz, texture2D( rockNormal, vNormalMapUv ).xyz, vSplat ) * 2.0 - 1.0;',
      )
  }
  return m
}

/* ------------------------------------------------------------------ */
/* Water: low roughness, sky reflections, drifting ripple normals       */
/* ------------------------------------------------------------------ */

/** Sun direction shared by the key light and the water's specular glint (see BattleView). */
export const SUN_POSITION: [number, number, number] = [-150, 105, 110]

function Water({ battle }: { battle: Battle }) {
  const [w, d] = battle.meta.mapSize
  const water = useMemo(() => {
    const normals = rippleNormals()
    const wtr = new WaterImpl(new THREE.PlaneGeometry(w, d), {
      textureWidth: 1024,
      textureHeight: 1024,
      waterNormals: normals,
      sunDirection: new THREE.Vector3(...SUN_POSITION).normalize(),
      sunColor: 0xfff0d6,
      waterColor: 0x31504c, // silty deep teal: an ancient river is not clear blue
      distortionScale: 1.6,
      fog: true,
      alpha: 1,
    })
    wtr.rotation.x = -Math.PI / 2
    wtr.position.y = battle.terrain.waterLevel
    // no shadow receiving: the water shader would paint cast shadows pitch-black
    const u = wtr.material.uniforms
    u.size.value = 2.2
    return wtr
  }, [w, d, battle.terrain.waterLevel])
  useEffect(() => () => {
    water.geometry.dispose()
    water.material.dispose()
  }, [water])
  useFrame((_, dt) => {
    water.material.uniforms.time.value += dt * 0.35
  })
  return <primitive object={water} />
}

/** Tileable ripple normal map from a sum of integer-frequency waves. */
function rippleNormals() {
  const S = 128
  const hgt = new Float32Array(S * S)
  const waves = [
    [3, 1, 0.0],
    [1, 4, 1.3],
    [5, -2, 2.1],
    [-2, 6, 0.7],
    [7, 3, 2.9],
  ]
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let h = 0
      for (const [fx, fy, ph] of waves) h += Math.sin(((fx * x + fy * y) / S) * Math.PI * 2 + ph) / Math.hypot(fx, fy)
      hgt[y * S + x] = h
    }
  const data = new Uint8Array(S * S * 4)
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = hgt[y * S + ((x + 1) % S)] - hgt[y * S + ((x - 1 + S) % S)]
      const dy = hgt[((y + 1) % S) * S + x] - hgt[((y - 1 + S) % S) * S + x]
      const n = new THREE.Vector3(-dx * 2, -dy * 2, 1).normalize()
      const i = (y * S + x) * 4
      data[i] = (n.x * 0.5 + 0.5) * 255
      data[i + 1] = (n.y * 0.5 + 0.5) * 255
      data[i + 2] = (n.z * 0.5 + 0.5) * 255
      data[i + 3] = 255
    }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.needsUpdate = true
  return tex
}

/* ------------------------------------------------------------------ */
/* Forest: instanced two-tier conifers on the hills, away from action  */
/* ------------------------------------------------------------------ */

export function Forest({ battle, height }: { battle: Battle; height: HeightFn }) {
  const lower = useRef<THREE.InstancedMesh>(null!)
  const upper = useRef<THREE.InstancedMesh>(null!)
  const trees = useMemo(() => {
    const [w, d] = battle.meta.mapSize
    const wl = battle.terrain.waterLevel
    const half = battle.terrain.riverWidth / 2
    // keep clear: rivers and banks, structures (and the ground a siege ring needs), routes, armies
    const keepOut: [number, number, number][] = []
    for (const s of battle.structures) keepOut.push([s.pos[0], s.pos[1], Math.hypot(s.size[0], s.size[1]) / 2 + (s.kind === 'city' ? 14 : 6)])
    for (const p of battle.phases) for (const u of p.units) keepOut.push([u.pos[0], u.pos[1], 9])
    const out: [number, number, number, number][] = []
    for (let i = 0; i < 9000 && out.length < 1800; i++) {
      const x = (hash(i * 1.37 + 0.11) * 0.96) * w
      const z = (hash(i * 2.91 + 5.3) * 0.96) * d
      if (distToPolyline(x, z, battle.terrain.river) < half + 4) continue
      if (keepOut.some(([kx, kz, r]) => (x - kx) ** 2 + (z - kz) ** 2 < r * r)) continue
      if (battle.supplyRoutes.some((r) => r.kind !== 'river' && distToPolyline(x, z, r.path) < 3)) continue
      const h = height(x, z)
      const rel = h - wl
      // woods favour the hills and form clumps (fBm), with sparse trees on the plain
      const clump = fbm(x * 0.06 + 11, z * 0.06 - 4)
      const p = THREE.MathUtils.clamp((rel - 1.5) / 5, 0, 1) * 0.85 + Math.max(0, clump) * 0.9 - 0.15
      if (hash(i * 9.1 + 2.2) + 0.5 > p) continue
      out.push([x, h, z, 0.75 + (hash(i * 4.3) + 0.5) * 0.7])
    }
    return out
  }, [battle, height])

  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const c = new THREE.Color()
    trees.forEach(([x, y, z, s], i) => {
      m.makeScale(s, s * (0.9 + hash(i * 3.3) * 0.25), s).setPosition(x, y, z)
      lower.current.setMatrixAt(i, m)
      upper.current.setMatrixAt(i, m)
      c.set('#3f5a3a').offsetHSL(hash(i * 1.9) * 0.02, 0, hash(i * 7.1) * 0.05)
      lower.current.setColorAt(i, c)
      c.set('#58734a').offsetHSL(0, 0, hash(i * 5.7) * 0.05)
      upper.current.setColorAt(i, c)
    })
    for (const r of [lower, upper]) {
      r.current.instanceMatrix.needsUpdate = true
      if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true
      r.current.computeBoundingSphere()
    }
  }, [trees])

  const lowerGeo = useMemo(() => new THREE.ConeGeometry(0.95, 1.8, 7).translate(0, 1.15, 0), [])
  const upperGeo = useMemo(() => new THREE.ConeGeometry(0.62, 1.4, 7).translate(0, 2.2, 0), [])
  return (
    <>
      <instancedMesh ref={lower} args={[lowerGeo, undefined, trees.length]} castShadow receiveShadow>
        <meshStandardMaterial roughness={0.9} flatShading />
      </instancedMesh>
      <instancedMesh ref={upper} args={[upperGeo, undefined, trees.length]} castShadow>
        <meshStandardMaterial roughness={0.9} flatShading />
      </instancedMesh>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Structures                                                          */
/* ------------------------------------------------------------------ */

const WALL = '#b7b0a2' // tint over the greyscale brick texture (Song grey brick)
const ROOF = '#7a7771' // tint over the greyscale tile texture (grey tile)
const BRICK_TILE = 1.6 // world units per brick texture repeat

/** Shared PBR materials for masonry and roofs. */
function useMasonry() {
  return useMemo(() => {
    const brick = new THREE.MeshStandardMaterial({ ...pbr('brick_wall_02'), color: WALL, roughness: 1 })
    const tile = new THREE.MeshStandardMaterial({ ...pbr('ceramic_roof_01', 1.5), color: ROOF, roughness: 1, flatShading: true })
    return { brick, tile }
  }, [])
}
const PLASTER = '#ddd2ba'

export function Structures({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase | undefined }) {
  const { l } = useT()
  const removed = new Set(phase?.structuresRemoved ?? [])
  return (
    <>
      {battle.structures.map((s) => {
        if (removed.has(s.id)) return null
        const y = Math.max(height(s.pos[0], s.pos[1]), battle.terrain.waterLevel)
        return (
          <group key={s.id} position={[s.pos[0], y, s.pos[1]]} rotation-y={(-s.rotation * Math.PI) / 180}>
            {s.kind === 'city' && <City w={s.size[0]} d={s.size[1]} seed={s.id.length * 7.3} />}
            {s.kind === 'fort' && <Fort w={s.size[0]} d={s.size[1]} />}
            {s.kind === 'bridge' && <Bridge w={s.size[0]} d={s.size[1]} />}
            {s.kind !== 'bridge' && (
              <Html
                position={[0, 0.5, (s.kind === 'city' ? s.size[1] / 2 : s.size[1] / 2) + 3.2]}
                center
                className={`map-label${s.kind === 'city' ? ' city' : ''}`}
                zIndexRange={[10, 0]}
              >
                {l(s.name)}
              </Html>
            )}
          </group>
        )
      })}
    </>
  )
}

/** A walled city: wall circuit with crenellated top, corner towers, gatehouses with barbicans
 *  (甕城), a cross of main streets and instanced tiled-roof houses in the blocks between. */
function City({ w, d, seed }: { w: number; d: number; seed: number }) {
  const t = 1.0
  const h = 2.4
  const mat = useMasonry()
  const houseBody = useRef<THREE.InstancedMesh>(null!)
  const houseRoof = useRef<THREE.InstancedMesh>(null!)

  const houses = useMemo(() => {
    const out: { x: number; z: number; sx: number; sz: number; rot: number }[] = []
    const inset = 3.2 // leave the wall walk clear for the garrison
    const cell = 1.7
    for (let x = -w / 2 + inset; x <= w / 2 - inset; x += cell)
      for (let z = -d / 2 + inset; z <= d / 2 - inset; z += cell) {
        if (Math.abs(x) < 1.4 || Math.abs(z) < 1.4) continue // main streets
        const k = x * 3.7 + z * 1.3 + seed
        if (hash(k) > 0.32) continue // courtyards (~18% of plots)
        const rot = hash(k * 1.7) > 0 ? 0 : Math.PI / 2
        out.push({ x: x + hash(k * 2.1) * 0.15, z: z + hash(k * 3.3) * 0.15, sx: 1.15 + hash(k * 5.1) * 0.25, sz: 0.95 + hash(k * 6.7) * 0.2, rot })
      }
    return out
  }, [w, d, seed])

  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const c = new THREE.Color()
    houses.forEach((hs, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hs.rot)
      m.compose(new THREE.Vector3(hs.x, 0, hs.z), q, new THREE.Vector3(hs.sx, 1, hs.sz))
      houseBody.current.setMatrixAt(i, m)
      houseRoof.current.setMatrixAt(i, m)
      c.set(PLASTER).offsetHSL(0, 0, hash(i * 2.7) * 0.04)
      houseBody.current.setColorAt(i, c)
      c.setScalar(1).offsetHSL(0, 0, hash(i * 4.1) * 0.06 - 0.03)
      houseRoof.current.setColorAt(i, c)
    })
    for (const r of [houseBody, houseRoof]) {
      r.current.instanceMatrix.needsUpdate = true
      if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true
      r.current.computeBoundingSphere()
    }
  }, [houses])

  const bodyGeo = useMemo(() => new THREE.BoxGeometry(1.2, 0.7, 1, 1, 1, 1).translate(0, 0.35, 0), [])
  const roofGeo = useMemo(() => gableRoof(1.45, 1.25, 0.55).translate(0, 0.7, 0), [])
  const crenel = useMemo(() => crenellations(w, d, h), [w, d, h])

  const towers: [number, number][] = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [-w / 2, d / 2],
    [w / 2, d / 2],
  ]
  const gates: [number, number, number][] = [
    [0, -d / 2, 0],
    [0, d / 2, Math.PI],
    [-w / 2, 0, Math.PI / 2],
    [w / 2, 0, -Math.PI / 2],
  ]
  return (
    <group>
      {/* wall circuit */}
      {[
        [0, -d / 2, w + t, t],
        [0, d / 2, w + t, t],
        [-w / 2, 0, t, d],
        [w / 2, 0, t, d],
      ].map(([x, z, sx, sz], i) => (
        <mesh key={i} position={[x, h / 2, z]} geometry={worldBox(sx, h, sz, BRICK_TILE)} material={mat.brick} castShadow receiveShadow />
      ))}
      <mesh geometry={crenel} material={mat.brick} castShadow />
      {/* corner towers: taller, two-tier roofs */}
      {towers.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position-y={1.8} geometry={worldBox(2.3, 3.6, 2.3, BRICK_TILE)} material={mat.brick} castShadow receiveShadow />
          <Pavilion y={3.6} size={2.0} tile={mat.tile} />
        </group>
      ))}
      {/* gatehouses (城樓) with barbicans (甕城) outside */}
      {gates.map(([x, z, r], i) => (
        <group key={i} position={[x, 0, z]} rotation-y={r}>
          <mesh position-y={1.6} geometry={worldBox(3.6, 3.2, 2, BRICK_TILE)} material={mat.brick} castShadow receiveShadow />
          <Pavilion y={3.2} size={3.0} tiers={2} tile={mat.tile} />
          {/* barbican: a U of wall in front of the gate */}
          {[
            [0, -3.2, 5.2, 0.8],
            [-2.2, -2.0, 0.8, 2.4],
            [2.2, -2.0, 0.8, 2.4],
          ].map(([bx, bz, sx, sz], j) => (
            <mesh key={j} position={[bx, 1, bz]} geometry={worldBox(sx, 2, sz, BRICK_TILE)} material={mat.brick} castShadow receiveShadow />
          ))}
        </group>
      ))}
      {/* streets: paved cross */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.03} receiveShadow>
        <planeGeometry args={[w - 1, 2.2]} />
        <meshStandardMaterial color="#b9ab8c" roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.031} receiveShadow>
        <planeGeometry args={[2.2, d - 1]} />
        <meshStandardMaterial color="#b9ab8c" roughness={1} />
      </mesh>
      <instancedMesh ref={houseBody} args={[bodyGeo, undefined, houses.length]} castShadow receiveShadow>
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={houseRoof} args={[roofGeo, mat.tile, houses.length]} castShadow receiveShadow />
    </group>
  )
}

/** A hipped pavilion roof (one or two tiers) on top of a tower or gatehouse. */
function Pavilion({ y, size, tiers = 1, tile }: { y: number; size: number; tiers?: number; tile: THREE.Material }) {
  return (
    <group position-y={y}>
      <mesh position-y={0.45} castShadow>
        <boxGeometry args={[size * 0.78, 0.9, size * 0.62]} />
        <meshStandardMaterial color="#7b3b2c" roughness={0.9} />
      </mesh>
      <mesh position-y={1.05} rotation-y={Math.PI / 4} castShadow material={tile}>
        <coneGeometry args={[size * 0.82, 0.75, 4]} />
      </mesh>
      {tiers > 1 && (
        <>
          <mesh position-y={1.55} castShadow>
            <boxGeometry args={[size * 0.5, 0.6, size * 0.4]} />
            <meshStandardMaterial color="#7b3b2c" roughness={0.9} />
          </mesh>
          <mesh position-y={2.05} rotation-y={Math.PI / 4} castShadow material={tile}>
            <coneGeometry args={[size * 0.55, 0.6, 4]} />
          </mesh>
        </>
      )}
    </group>
  )
}

/** Gable roof: a triangular prism along x. */
function gableRoof(len: number, depth: number, rise: number) {
  const s = new THREE.Shape()
  s.moveTo(-depth / 2, 0)
  s.lineTo(depth / 2, 0)
  s.lineTo(0, rise)
  s.closePath()
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false })
  g.translate(0, 0, -len / 2)
  g.rotateY(Math.PI / 2)
  return g
}

/** Merlons along the top of the wall circuit, merged into one geometry. */
function crenellations(w: number, d: number, h: number) {
  const parts: THREE.BufferGeometry[] = []
  const step = 1.1
  const add = (x: number, z: number) => parts.push(worldBox(0.5, 0.45, 0.5, BRICK_TILE).translate(x, h + 0.22, z))
  for (let x = -w / 2; x <= w / 2; x += step) {
    add(x, -d / 2 - 0.3)
    add(x, d / 2 + 0.3)
  }
  for (let z = -d / 2; z <= d / 2; z += step) {
    add(-w / 2 - 0.3, z)
    add(w / 2 + 0.3, z)
  }
  return mergeBoxes(parts)
}

function mergeBoxes(parts: THREE.BufferGeometry[]) {
  const pos: number[] = []
  const nor: number[] = []
  const uvs: number[] = []
  const idx: number[] = []
  let off = 0
  for (const p of parts) {
    const g = p
    pos.push(...(g.attributes.position.array as Float32Array))
    nor.push(...(g.attributes.normal.array as Float32Array))
    uvs.push(...(g.attributes.uv.array as Float32Array))
    for (const i of g.index!.array) idx.push(i + off)
    off += g.attributes.position.count
    p.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  out.setIndex(idx)
  return out
}

function Fort({ w, d }: { w: number; d: number }) {
  const posts = []
  const n = 30
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    posts.push(
      <mesh key={i} position={[(Math.cos(a) * w) / 2, 0.9, (Math.sin(a) * d) / 2]} castShadow>
        <cylinderGeometry args={[0.22, 0.26, 1.8 + hash(i) * 0.2, 5]} />
        <meshStandardMaterial color="#6e5a42" roughness={1} />
      </mesh>,
    )
  }
  return (
    <group>
      {posts}
      {/* watchtower */}
      <mesh position-y={1.6} castShadow receiveShadow>
        <boxGeometry args={[1.6, 3.2, 1.6]} />
        <meshStandardMaterial color="#7d6a52" roughness={1} />
      </mesh>
      <mesh position-y={3.55} rotation-y={Math.PI / 4} castShadow>
        <coneGeometry args={[1.5, 0.8, 4]} />
        <meshStandardMaterial color={ROOF} flatShading />
      </mesh>
      {/* tents */}
      {[
        [-1.8, 1.4],
        [1.9, -1.2],
        [1.4, 1.9],
      ].map(([x, z], i) => (
        <mesh key={i} position={[x, 0.45, z]} castShadow>
          <coneGeometry args={[0.8, 0.9, 6]} />
          <meshStandardMaterial color="#d8ccb0" roughness={1} />
        </mesh>
      ))}
    </group>
  )
}

function Bridge({ w, d }: { w: number; d: number }) {
  const boats = Math.floor(d / 1.3)
  return (
    <group position-y={0.05}>
      <mesh position-y={0.35} castShadow receiveShadow>
        <boxGeometry args={[w * 0.6, 0.12, d]} />
        <meshStandardMaterial color="#8a6a45" roughness={0.9} />
      </mesh>
      {Array.from({ length: boats }, (_, i) => (
        <mesh key={i} position={[0, 0.12, -d / 2 + 0.65 + i * 1.3]} rotation-z={Math.PI / 2} castShadow>
          <capsuleGeometry args={[0.3, w - 0.6, 2, 6]} />
          <meshStandardMaterial color="#5e4630" roughness={0.9} />
        </mesh>
      ))}
    </group>
  )
}
