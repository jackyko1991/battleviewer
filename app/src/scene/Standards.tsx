import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { HeightFn } from '../engine/terrain'
import { uWind, WIND } from './wind'

/** What Units keeps for each block (or ship), as far as its standard needs it. */
type Sim = { cur: Float32Array; sink: Float32Array; tone: Float32Array; mark: Uint8Array; onWall: Uint8Array }

/** A pole one unit high with a swallow-tailed flag; aCloth: how far along the cloth (0 at the pole), -1 for the pole. */
export function flagGeometry() {
  const pos: number[] = []
  const col: number[] = []
  const cloth: number[] = []
  const tri = (pts: [number, number, number][], c: THREE.Color, along: (p: [number, number, number]) => number) => {
    for (const p of pts) {
      pos.push(...p)
      col.push(c.r, c.g, c.b)
      cloth.push(along(p))
    }
  }
  const wood = new THREE.Color('#4a3828')
  const brass = new THREE.Color('#c9a24e')
  const hair = new THREE.Color('#e9e2d2')
  const r = 0.011
  for (const [ax, az, bx, bz] of [[-r, -r, r, -r], [r, -r, r, r], [r, r, -r, r], [-r, r, -r, -r]]) {
    const q: [number, number, number][] = [[ax, 0, az], [bx, 0, bz], [bx, 1, bz], [ax, 0, az], [bx, 1, bz], [ax, 1, az]]
    tri(q, wood, () => -1)
    tri([[ax * 2.4, 1, az * 2.4], [bx * 2.4, 1, bz * 2.4], [0, 1.09, 0]], brass, () => -1)
    // a tuft of horsehair under the spike
    tri([[ax * 1.5, 0.99, az * 1.5], [ax * 4.5, 0.86, az * 4.5], [bx * 4.5, 0.86, bz * 4.5]], hair, () => -1)
  }
  const [W, H, N] = [0.66, 0.4, 10]
  const white = new THREE.Color('#ffffff')
  const edge = new THREE.Color('#2f2a26')
  const top = (t: number) => 0.95 - t * 0.05
  for (let i = 0; i < N; i++) {
    const [t0, t1] = [i / N, (i + 1) / N]
    // the fly is cut to two tails
    const low = (t: number, v: number) => top(t) - H * v * (1 - t * 0.12)
    const slit = (t: number) => Math.max(0, (t - 0.6) / 0.4) * 0.34
    for (const [v0, v1] of [[0, 0.5], [0.5, 1]]) {
      const v = (t: number, u: number) => (u === 0.5 ? 0.5 + (v0 === 0 ? -slit(t) : slit(t)) : u)
      const p = (t: number, u: number): [number, number, number] => [0.012 + t * W, low(t, v(t, u)), 0]
      tri([p(t0, v1), p(t1, v1), p(t1, v0), p(t0, v1), p(t1, v0), p(t0, v0)], white, (q) => (q[0] - 0.012) / W)
    }
    for (const u of [0, 0.93]) {
      const p = (t: number, w: number): [number, number, number] => [0.012 + t * W, low(t, u + w), 0.002]
      tri([p(t0, 0.07), p(t1, 0.07), p(t1, 0), p(t0, 0.07), p(t1, 0), p(t0, 0)], edge, (q) => (q[0] - 0.012) / W)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setAttribute('aCloth', new THREE.Float32BufferAttribute(cloth, 1))
  g.computeVertexNormals()
  return g
}

export function standardMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide })
  m.onBeforeCompile = (s) => {
    s.uniforms.uWind = uWind
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aCloth;\n${WIND}`)
      // the cloth is dyed in the side's colour, the pole and the hems are not
      .replace('#include <color_vertex>', '#include <color_vertex>\nif (aCloth < 0.0 || color.r < 0.5) vColor.rgb = color.rgb;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
if (aCloth > 0.0) {
  float t = uWind.z * 4.2 + float(gl_InstanceID) * 1.7;
  float g = 0.45 + 0.75 * gust(instanceMatrix[3].xz);
  transformed.z += aCloth * g * (0.075 * sin(aCloth * 7.0 - t) + 0.03 * sin(aCloth * 13.0 - t * 1.6 + position.y * 4.0));
  transformed.y -= aCloth * aCloth * 0.20 * (1.05 - g);
}`)
  }
  return m
}

/**
 * The standards of an army's divisions and a fleet's squadrons: one flag to a commander, planted among his
 * men or flown from his ship. They grow with distance, so that from the campaign camera the flags show
 * where each division stands and which way the whole is drawn up.
 */
export function Standards({ n, sim, ship, height, waterLevel, wallTop, allowed }: { n: number; sim: Sim; ship: Uint8Array; height: HeightFn; waterLevel: number; wallTop: number; allowed: (b: number, x: number, z: number) => boolean }) {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(flagGeometry(), standardMaterial(), n)
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3)
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    m.frustumCulled = false
    m.castShadow = true
    m.raycast = () => {}
    m.count = 0
    return m
  }, [n])
  useEffect(
    () => () => {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
      mesh.dispose()
    },
    [mesh],
  )
  const v = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), c: new THREE.Color() }), [])
  useFrame(({ camera }) => {
    let k = 0
    // streaming downwind, but turned far enough across the view to be read from any side
    const e = camera.matrixWorld.elements
    const w = uWind.value
    const side = e[0] * w.x + e[2] * w.y < 0 ? -1 : 1
    const yaw = -Math.atan2(w.y * 0.45 + e[2] * side, w.x * 0.45 + e[0] * side)
    for (let b = 0; b < n; b++) {
      if (!sim.mark[b]) continue
      const [x, z, show] = [sim.cur[b * 4], sim.cur[b * 4 + 1], sim.cur[b * 4 + 3]]
      if (show < 0.05 || !allowed(b, x, z)) continue
      v.p.set(x, Math.max(height(x, z), waterLevel) + (sim.onWall[b] ? wallTop : 0) + (ship[b] ? 0.03 : 0), z)
      const d = camera.position.distanceTo(v.p)
      const size = THREE.MathUtils.clamp(d * 0.027, sim.mark[b] > 1 ? 0.24 : 0.17, sim.mark[b] > 1 ? 2.8 : 2) * show * (1 - 0.7 * sim.sink[b])
      v.q.setFromAxisAngle(v.up, yaw)
      mesh.setMatrixAt(k, v.m.compose(v.p, v.q, v.s.setScalar(size)))
      mesh.setColorAt(k, v.c.fromArray(sim.tone, b * 3))
      k++
    }
    mesh.count = k
    mesh.visible = k > 0
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = k > 0
  })
  return <primitive object={mesh} />
}
