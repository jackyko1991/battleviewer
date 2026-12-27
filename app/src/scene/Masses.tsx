import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/formation'
import type { HeightFn } from '../engine/terrain'

/**
 * Armies at true scale: each block is a body of about a thousand men by their arm (closed-up
 * spears, open lines of bows, troops of lancers, knots of light horse, the general's guard), drawn as one instance laid on the ground's slope. They are made to be
 * seen in the mass: no man has detail of his own, and with distance several men become one shape.
 */
export const FORM = { none: 0, foot: 1, horse: 2, wall: 3, crew: 4, archer: 5, light: 6, command: 7 } as const

const M = 0.01 // map units per metre
const LEVELS = [13, Infinity] // camera distance up to which each level is used

type Part = { geo: THREE.BufferGeometry; color: string; tint: number }

/** One figure drawn many times into a single geometry; `tint` parts take the faction colour. */
function mass(parts: Part[], spots: [number, number][], jitter: number): THREE.BufferGeometry {
  const src = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo
    return { pos: g.attributes.position.array, nor: g.attributes.normal.array, c: new THREE.Color(p.color), tint: p.tint }
  })
  const verts = src.reduce((a, s) => a + s.pos.length / 3, 0) * spots.length
  const pos = new Float32Array(verts * 3)
  const nor = new Float32Array(verts * 3)
  const col = new Float32Array(verts * 3)
  const tint = new Float32Array(verts)
  let v = 0
  spots.forEach(([sx, sz], i) => {
    const a = hash(i * 3.7) * 0.5
    const [c, s] = [Math.cos(a), Math.sin(a)]
    const x0 = sx + hash(i * 1.9) * jitter
    const z0 = sz + hash(i * 2.3) * jitter
    const tall = 1 + hash(i * 5.1) * 0.12
    const shade = 1 + hash(i * 7.9) * 0.35
    for (const p of src)
      for (let k = 0; k < p.pos.length; k += 3, v++) {
        pos[v * 3] = (x0 + p.pos[k] * c + p.pos[k + 2] * s) * M
        pos[v * 3 + 1] = p.pos[k + 1] * tall * M
        pos[v * 3 + 2] = (z0 - p.pos[k] * s + p.pos[k + 2] * c) * M
        nor[v * 3] = p.nor[k] * c + p.nor[k + 2] * s
        nor[v * 3 + 1] = p.nor[k + 1]
        nor[v * 3 + 2] = -p.nor[k] * s + p.nor[k + 2] * c
        // darker towards the feet, where the ranks shade each other
        const d = shade * (0.55 + 0.45 * Math.min(1, p.pos[k + 1] / 1.3))
        col[v * 3] = p.c.r * d
        col[v * 3 + 1] = p.c.g * d
        col[v * 3 + 2] = p.c.b * d
        tint[v] = p.tint
      }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1))
  return g
}

function ranks(files: number, deep: number, dx: number, dz: number): [number, number][] {
  const out: [number, number][] = []
  for (let r = 0; r < deep; r++) for (let f = 0; f < files; f++) out.push([(f - (files - 1) / 2) * dx, (r - (deep - 1) / 2) * dz])
  return out
}

/** Companies of a hundred with lanes between them: `cols` by `rows` of them, each files by deep. */
function companies(cols: number, rows: number, files: number, deep: number, dx: number, dz: number, lane: number, back: number, stagger = 0): [number, number][] {
  const w = (files - 1) * dx + lane
  const d = (deep - 1) * dz + back
  return Array.from({ length: cols * rows }, (_, i) => {
    const [c, r] = [i % cols, Math.floor(i / cols)]
    return ranks(files, deep, dx, dz).map(([x, z]): [number, number] => [x + (c - (cols - 1) / 2) * w + (r % 2) * stagger, z + (r - (rows - 1) / 2) * d])
  }).flat()
}

/** Horsemen in knots of three to five (黑韃事略: "三三五五四五，斷不簇聚"). */
function knots(n: number, w: number, d: number): [number, number][] {
  const out: [number, number][] = []
  for (let k = 0; out.length < n; k++) {
    const x = hash(k * 3.7 + 0.4) * w
    const z = hash(k * 5.9 + 2.1) * d
    const m = 3 + Math.floor((hash(k * 1.3) + 0.5) * 2.99)
    for (let i = 0; i < m && out.length < n; i++) out.push([x + (i - m / 2) * 2.4, z + Math.abs(i - m / 2) * 2.6])
  }
  return out
}

/** The figures in metres, facing -z: a near and a far version of each FORM. */
function geometries(): THREE.BufferGeometry[][] {
  const tube = (top: number, bottom: number, h: number, seg: number, y: number) => new THREE.CylinderGeometry(top, bottom, h, seg, 1, true).translate(0, y + h / 2, 0)
  const sliver = (h: number, w: number, x: number, y: number, z: number, lean = 0) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([x - w, y, z, x + w, y, z, x, y + h, z - lean], 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0.4, -0.9, 0, 0.4, -0.9, 0, 0.4, -0.9], 3))
    return g
  }
  const man: Part[] = [
    { geo: tube(0.24, 0.36, 1.5, 3, 0), color: '#ffffff', tint: 1 },
    { geo: new THREE.ConeGeometry(0.25, 0.42, 3, 1, true).translate(0, 1.65, 0), color: '#6d6a64', tint: 0 },
  ]
  const spearman: Part[] = [...man, { geo: sliver(4.4, 0.05, 0.35, 0.3, 0, 0.5), color: '#8d7657', tint: 0 }]
  const shield: Part[] = [...spearman, { geo: new THREE.PlaneGeometry(0.95, 1.25).rotateX(-0.12).translate(0, 0.8, -0.5), color: '#d8cdb8', tint: 1 }]
  // four men as one lump
  const lump = (color: string): Part[] => [{ geo: new THREE.ConeGeometry(1.15, 2.3, 4, 1, true).rotateY(Math.PI / 4).translate(0, 1.15, 0), color, tint: 1 }]
  const mount = (coat: string): Part[] => [
    { geo: new THREE.ConeGeometry(0.42, 2.4, 4, 1, true).rotateX(-Math.PI / 2).translate(0, 1.1, -0.1), color: coat, tint: 0 },
    { geo: tube(0.16, 0.3, 0.9, 3, 0).rotateX(-0.7).translate(0, 1.2, -0.85), color: coat, tint: 0 },
    { geo: tube(0.24, 0.34, 1.2, 3, 1.3), color: '#ffffff', tint: 1 },
  ]
  // armoured horse under lances; light horse on ponies of every colour, bow in hand
  const lancer: Part[] = [...mount('#4a4540'), { geo: new THREE.ConeGeometry(0.25, 0.45, 3, 1, true).translate(0, 2.65, 0), color: '#8b8a86', tint: 0 }, { geo: sliver(4.2, 0.05, 0.4, 1.4, 0, 1.1), color: '#8d7657', tint: 0 }]
  const bowman: Part[] = [...mount('#7a5b3c'), { geo: new THREE.ConeGeometry(0.27, 0.35, 3, 1, true).translate(0, 2.6, 0), color: '#6a4c33', tint: 0 }]
  const horseFar = (color: string): Part[] => [{ geo: new THREE.ConeGeometry(1.5, 2.6, 4, 1, true).rotateY(Math.PI / 4).translate(0, 1.3, 0), color, tint: 1 }]
  const led: Part[] = mount('#6b4a30').slice(0, 2) // spare horses
  const drum: Part[] = [
    { geo: new THREE.BoxGeometry(3.4, 1, 2.4).translate(0, 0.9, 0), color: '#6b4f35', tint: 0 },
    { geo: new THREE.CylinderGeometry(1, 1, 1.5, 9).rotateX(Math.PI / 2).translate(0, 2.4, 0), color: '#8a2f22', tint: 0 },
  ]
  // foot: ten companies of a hundred, closed up, shields before them and the spears of all ranks up
  const foot = companies(5, 2, 10, 10, 1.25, 1.55, 2.6, 4)
  const front = foot.filter((_, i) => Math.floor(i / 500) === 0 && i % 100 < 10)
  const rest = foot.filter((p) => !front.includes(p))
  const wall = ranks(26, 2, 1.7, 1.5)
  const crew = ranks(12, 4, 2.2, 2.2).map(([x, z]): [number, number] => [x, z + 11])
  // the general: guards in a square about the standard and drums, spare horses behind
  const guard = ranks(16, 14, 2.6, 3).filter(([x, z]) => Math.max(Math.abs(x) / 21, Math.abs(z) / 21) > 0.62)
  return [
    [merged([mass(rest.length ? spearman : man, rest, 0.22), mass(shield, front, 0.12)]), mass(lump('#e4ded2'), companies(5, 2, 5, 5, 2.5, 3.1, 2.6, 4), 0.3)],
    // armoured horse: eight troops, knee to knee, five deep, with room to wheel
    [mass(lancer, companies(4, 2, 9, 5, 1.7, 3.3, 5, 7), 0.3), mass(horseFar('#a59a90'), companies(4, 2, 4, 3, 3.6, 5, 7.5, 8), 0.3)],
    [mass(spearman, wall, 0.3), mass(man, wall, 0.3)],
    [mass(man, crew, 0.9), mass(man, crew, 0.9)],
    // bows and crossbows: open order, three lines that step up in turn
    [mass(man, companies(4, 3, 12, 5, 1.45, 1.7, 3, 5.5, 3), 0.4), mass(lump('#cfc6b4'), companies(4, 3, 5, 2, 3.6, 3.4, 4.5, 5.5, 3), 0.5)],
    [mass(bowman, knots(190, 92, 62), 0.8), mass(horseFar('#c2a784'), knots(66, 92, 62), 1)],
    [merged([mass(lancer, guard, 0.3), mass(led, companies(3, 1, 7, 3, 2.1, 3.4, 4, 4).map(([x, z]): [number, number] => [x, z + 27]), 0.9), mass(drum, [[-7, 4], [7, 4]], 0.4)]), mass(horseFar('#d8cdb8'), guard.filter((_, i) => i % 3 === 0), 0.5)],
  ]
}

function merged(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aTint', 1]] as const) {
    const a = new Float32Array(gs.reduce((n, q) => n + q.attributes[name].array.length, 0))
    let o = 0
    for (const q of gs) {
      a.set(q.attributes[name].array, o)
      o += q.attributes[name].array.length
    }
    g.setAttribute(name, new THREE.BufferAttribute(a, size))
  }
  return g
}

function massMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTint;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = mix(color.rgb, vColor.rgb, aTint);')
  }
  return m
}

/** Dyed cloth, leather and dust: the faction colour is muted towards this. */
const CLOTH = new THREE.Color('#5d5546')
/** What each block looks like now: `cur` x, z, yaw, scale; `form` a FORM; `tone` its colour. */
export type MassState = { cur: Float32Array; sink: Float32Array; form: Uint8Array; tone: Float32Array; onWall: Uint8Array }

export function Masses(props: { n: number; sim: MassState; height: HeightFn; waterLevel: number; wallTop: number; allowed: (block: number, x: number, z: number) => boolean; onHover: (block: number | null) => void }) {
  const { n, sim, height, waterLevel, wallTop, allowed, onHover } = props
  const pick = useRef<THREE.InstancedMesh>(null!)
  // seen from afar: a plate of the side's colour under each block, wider with distance, so that a division
  // closes up into one bar and a line, a column or a ring reads as such from the campaign camera
  const plates = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.72, 0.5).rotateX(-Math.PI / 2)
    const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), n)
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3)
    m.frustumCulled = false
    m.renderOrder = 2
    m.raycast = () => {}
    m.count = 0
    return m
  }, [n])
  useEffect(
    () => () => {
      plates.geometry.dispose()
      ;(plates.material as THREE.Material).dispose()
      plates.dispose()
    },
    [plates],
  )
  const meshes = useMemo(() => {
    const mat = massMaterial()
    return geometries().map((levels) =>
      levels.map((g) => {
        const m = new THREE.InstancedMesh(g, mat, n)
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3)
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        m.instanceColor.setUsage(THREE.DynamicDrawUsage)
        m.frustumCulled = false
        m.castShadow = m.receiveShadow = true
        m.raycast = () => {}
        m.count = 0
        return m
      }),
    )
  }, [n])
  useEffect(
    () => () => {
      for (const m of meshes.flat()) {
        m.geometry.dispose()
        m.dispose()
      }
      ;(meshes[0][0].material as THREE.Material).dispose()
    },
    [meshes],
  )
  const v = useMemo(() => ({ m: new THREE.Matrix4(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), p: new THREE.Vector3(), c: new THREE.Color(), s: new THREE.Sphere(new THREE.Vector3(), 1e4), f: new THREE.Frustum(), pm: new THREE.Matrix4(), pm2: new THREE.Matrix4(), b: new THREE.Sphere(new THREE.Vector3(), 0.8) }), [])

  useFrame(({ camera }) => {
    for (const m of meshes.flat()) m.count = 0
    plates.count = 0
    v.f.setFromProjectionMatrix(v.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    for (let b = 0; b < n; b++) {
      const x = sim.cur[b * 4]
      const z = sim.cur[b * 4 + 1]
      const yaw = sim.cur[b * 4 + 2]
      const s = sim.form[b] === FORM.none || !allowed(b, x, z) ? 0 : sim.cur[b * 4 + 3]
      if (s < 0.02) {
        pick.current.setMatrixAt(b, v.m.makeScale(0, 0, 0))
        continue
      }
      const walls = sim.onWall[b] === 1
      const y = Math.max(height(x, z), waterLevel) + (walls ? wallTop : 0)
      // lie on the slope the block covers
      const d = 0.28
      if (walls) v.y.set(0, 1, 0)
      else v.y.set((height(x - d, z) - height(x + d, z)) / (2 * d), 1, (height(x, z - d) - height(x, z + d)) / (2 * d)).normalize()
      v.z.set(Math.sin(yaw), 0, Math.cos(yaw))
      v.x.crossVectors(v.y, v.z).normalize()
      v.z.crossVectors(v.x, v.y)
      v.p.set(x, y, z)
      v.m.makeBasis(v.x.multiplyScalar(s), v.y.multiplyScalar(s * (1 - 0.85 * sim.sink[b])), v.z.multiplyScalar(s)).setPosition(v.p)
      pick.current.setMatrixAt(b, v.m)
      v.b.center.copy(v.p)
      if (!v.f.intersectsSphere(v.b)) continue
      const dist = camera.position.distanceTo(v.p)
      const mesh = meshes[sim.form[b] - 1][LEVELS.findIndex((l) => dist < l)]
      mesh.setMatrixAt(mesh.count, v.m)
      v.c.fromArray(sim.tone, b * 3).lerp(CLOTH, THREE.MathUtils.clamp(0.4 - dist * 0.006, 0.08, 0.4)) // the side's colour carries further than the cloth's
        .toArray(mesh.instanceColor!.array, mesh.count * 3)
      mesh.count++
      const far = THREE.MathUtils.smoothstep(dist, 16, 55)
      if (far > 0.01 && sim.form[b] !== FORM.wall) {
        const wide = far * (1 + THREE.MathUtils.clamp((dist - 30) / 70, 0, 1) * 0.7)
        v.p.y += 0.02 + dist * 0.0006
        plates.setMatrixAt(plates.count, v.m.multiply(v.pm2.makeScale(wide, 1, wide)).setPosition(v.p))
        plates.setColorAt(plates.count, v.c.fromArray(sim.tone, b * 3))
        plates.count++
      }
    }
    for (const m of [...meshes.flat(), plates]) {
      m.visible = m.count > 0
      m.instanceMatrix.needsUpdate = m.instanceColor!.needsUpdate = m.visible
    }
    pick.current.instanceMatrix.needsUpdate = true
    pick.current.boundingSphere = v.s
  })
  return (
    <>
      {meshes.flat().map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      <primitive object={plates} />
      {/* what the pointer hits, in place of a million triangles */}
      <instancedMesh
        ref={pick}
        args={[undefined, undefined, n]}
        visible={false}
        frustumCulled={false}
        onPointerMove={(e) => {
          if (e.instanceId === undefined) return
          e.stopPropagation()
          onHover(e.instanceId)
        }}
        onPointerOut={() => onHover(null)}
      >
        <boxGeometry args={[0.72, 0.06, 0.48]} />
      </instancedMesh>
    </>
  )
}
