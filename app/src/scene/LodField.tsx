import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'

/**
 * Tens of thousands of small things (trees, houses) at true scale, drawn as a few instanced meshes.
 * The field is cut into square tiles; each frame the camera moves, the tiles in view are gathered by
 * distance into levels of detail, near ones with full models and far ones with a handful of triangles.
 * Tiles can be made on demand (a few milliseconds a frame), so nothing far away costs anything.
 */

/** Numbers per item: x, y, z, turn, width, height, depth, kind, r, g, b (linear tint). */
export const STRIDE = 11

export type LodPart = { geometry: THREE.BufferGeometry; material: THREE.Material }
/** One level: used up to `dist` from the camera; `kinds[k]` draws items of kind k. */
export type LodLevel = { dist: number; kinds: LodPart[][]; cast?: boolean; cap: number }
export type LodSource = {
  size: number
  half: number
  /** Ground height at a tile's middle. */
  y: (x: number, z: number) => number
  /** Items of a tile for a level; called once per tile and level, then kept. */
  make: (ix: number, iz: number, level: number) => Float32Array
  /** Levels that share the same items (level -> the level that holds them). */
  share?: number[]
}

const EMPTY = new Float32Array(0)

/** A source over a fixed list of items (houses): binned once. */
export function binned(items: Float32Array, half: number, size: number, y: number): LodSource {
  const bins = new Map<number, number[]>()
  const n = Math.ceil((2 * half) / size)
  for (let o = 0; o < items.length; o += STRIDE) {
    const k = Math.floor((items[o + 2] + half) / size) * n + Math.floor((items[o] + half) / size)
    const b = bins.get(k)
    if (b) b.push(o)
    else bins.set(k, [o])
  }
  const tiles = new Map<number, Float32Array>()
  for (const [k, os] of bins) {
    const a = new Float32Array(os.length * STRIDE)
    os.forEach((o, i) => a.set(items.subarray(o, o + STRIDE), i * STRIDE))
    tiles.set(k, a)
  }
  return { size, half, y: () => y, make: (ix, iz) => tiles.get(iz * n + ix) ?? EMPTY, share: [0, 0, 0] }
}

export function LodField({ source, levels, mirrored = true }: { source: LodSource; levels: LodLevel[]; mirrored?: boolean }) {
  const group = useRef<THREE.Group>(null!)
  const meshes = useMemo(
    () =>
      levels.map((lv) =>
        lv.kinds.map((parts) =>
          parts.map((p) => {
            const m = new THREE.InstancedMesh(p.geometry, p.material, lv.cap)
            m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(lv.cap * 3), 3)
            m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
            m.frustumCulled = false
            m.castShadow = lv.cast !== false
            m.receiveShadow = true
            m.count = 0
            m.raycast = () => {}
            return m
          }),
        ),
      ),
    [levels],
  )
  useEffect(() => () => meshes.flat(2).forEach((m) => m.dispose()), [meshes])

  const st = useMemo(() => ({ cache: new Map<number, Float32Array>(), key: '', pending: true, fr: new THREE.Frustum(), pm: new THREE.Matrix4(), cam: new THREE.Vector3(), sph: new THREE.Sphere() }), [source, meshes]) // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(({ camera }) => {
    const g = group.current
    if (!g) return
    camera.updateMatrixWorld()
    g.updateWorldMatrix(true, false)
    // re-gather only when the view has changed enough to matter, or tiles are still being made
    const e = camera.matrixWorld.elements
    const alt = Math.max(0.5, e[13])
    const key = `${Math.round((e[12] / alt) * 60)},${Math.round((e[14] / alt) * 60)},${Math.round(Math.log(alt) * 60)},${Math.round(e[8] * 90)},${Math.round(e[9] * 90)},${Math.round(e[10] * 90)},${Math.round((camera as THREE.PerspectiveCamera).aspect * 50)}`
    if (key === st.key && !st.pending) return
    st.key = key
    st.pending = false
    st.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(g.matrixWorld)
    st.fr.setFromProjectionMatrix(st.pm)
    g.worldToLocal(st.cam.setFromMatrixPosition(camera.matrixWorld))
    const { size, half } = source
    const n = Math.ceil((2 * half) / size)
    const far = levels[levels.length - 1].dist
    const clampI = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + half) / size)))
    const [i0, i1, j0, j1] = [clampI(st.cam.x - far), clampI(st.cam.x + far), clampI(st.cam.z - far), clampI(st.cam.z + far)]
    const tiles: [number, number, number, number][] = [] // distance, ix, iz, level
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * size - half
        const z = (j + 0.5) * size - half
        if (Math.abs(x - st.cam.x) > far || Math.abs(z - st.cam.z) > far) continue
        const y = source.y(x, z)
        st.sph.center.set(x, y, z)
        st.sph.radius = size * 0.71 + 0.5 // (the margin keeps shadows cast in from just outside)
        if (!st.fr.intersectsSphere(st.sph)) continue
        const d = Math.max(0, st.cam.distanceTo(st.sph.center) - size * 0.4)
        const lv = levels.findIndex((l) => d < l.dist)
        if (lv >= 0) tiles.push([d, i, j, lv])
      }
    tiles.sort((a, b) => a[0] - b[0])
    const counts = levels.map((l) => l.kinds.map(() => 0))
    const t0 = performance.now()
    for (const [, i, j, want] of tiles) {
      let lv = want
      const id = (l: number) => (j * n + i) * 4 + (source.share?.[l] ?? l)
      let a = st.cache.get(id(lv))
      if (!a) {
        if (performance.now() - t0 < 6) st.cache.set(id(lv), (a = source.make(i, j, source.share?.[lv] ?? lv)))
        else {
          st.pending = true
          // stand in with another level already made
          const other = levels.findIndex((_, l) => l > lv && st.cache.has(id(l)))
          if (other < 0) continue
          lv = other
          a = st.cache.get(id(lv))!
        }
      }
      const { kinds, cap } = levels[lv]
      for (let o = 0; o < a.length; o += STRIDE) {
        const k = a[o + 7]
        const c = counts[lv][k]
        if (c >= cap || !kinds[k]) continue
        const cs = Math.cos(a[o + 3])
        const sn = Math.sin(a[o + 3])
        for (const m of meshes[lv][k]) {
          const M = m.instanceMatrix.array as Float32Array
          const q = c * 16
          M[q] = cs * a[o + 4]
          M[q + 2] = -sn * a[o + 4]
          M[q + 5] = a[o + 5]
          M[q + 8] = sn * a[o + 6]
          M[q + 10] = cs * a[o + 6]
          M[q + 12] = a[o]
          M[q + 13] = a[o + 1]
          M[q + 14] = a[o + 2]
          M[q + 15] = 1
          const C = m.instanceColor!.array as Float32Array
          C[c * 3] = a[o + 8]
          C[c * 3 + 1] = a[o + 9]
          C[c * 3 + 2] = a[o + 10]
        }
        counts[lv][k] = c + 1
      }
    }
    meshes.forEach((ks, lv) =>
      ks.forEach((parts, k) => {
        for (const m of parts) {
          m.count = counts[lv][k]
          m.visible = m.count > 0
          m.instanceMatrix.clearUpdateRanges()
          m.instanceMatrix.addUpdateRange(0, m.count * 16)
          m.instanceMatrix.needsUpdate = true
          m.instanceColor!.clearUpdateRanges()
          m.instanceColor!.addUpdateRange(0, m.count * 3)
          m.instanceColor!.needsUpdate = true
        }
      }),
    )
  })
  return (
    <group ref={group} userData={{ mirrored }}>
      {meshes.flat(2).map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  )
}

/** Merge geometries into one, each in its own colour (as vertex colours); optional shading by height. */
export function mergeColoured(parts: { geo: THREE.BufferGeometry; color: string }[], shade = 0): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const c = new THREE.Color()
  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo
    c.set(p.color)
    const a = g.attributes.position.array
    const b = g.attributes.normal.array
    for (let i = 0; i < a.length; i += 3) {
      pos.push(a[i], a[i + 1], a[i + 2])
      nor.push(b[i], b[i + 1], b[i + 2])
      const s = 1 - shade * (1 - Math.min(1, Math.max(0, a[i + 1])))
      col.push(c.r * s, c.g * s, c.b * s)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}
