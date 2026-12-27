import { useMemo } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/formation'
import type { HeightFn } from '../engine/terrain'
import { coverAt, type LandCover } from './landcover'
import { LodField, type LodLevel, type LodSource } from './LodField'
import { uWind, WIND } from './wind'

/**
 * Tall grass, reeds along the water and patches of wild flowers, as tufts of a few blades bending in the
 * wind. Only near the camera; they shrink away with distance, where the ground's own colour takes over.
 */
const T = 1
const REACH = 9
const GRASS = 0
const FLOWER = 1
const PETALS = ['#e9dfc2', '#dcb84a', '#c77f8e', '#8f83b8', '#cf6a45']

/** Smooth noise 0..1 for patches. */
function patch(x: number, z: number) {
  const [i, j] = [Math.floor(x), Math.floor(z)]
  const s = (t: number) => t * t * (3 - 2 * t)
  const [u, v] = [s(x - i), s(z - j)]
  const h = (a: number, b: number) => hash(a * 127.1 + b * 311.7) + 0.5
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v
}

function source(land: LandCover, height: HeightFn, wl: number, half: number, clear: (x: number, z: number) => boolean): LodSource {
  const c = new THREE.Color()
  const make = (ix: number, iz: number) => {
    const pitch = 0.036
    const n = Math.round(T / pitch)
    const out: number[] = []
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const id = (iz * 83 + j) * 6151.7 + (ix * 71 + i) * 87.31
        const x = ix * T - half + (i + 0.5 + hash(id) * 0.95) * pitch
        const z = iz * T - half + (j + 0.5 + hash(id * 1.7 + 3) * 0.95) * pitch
        const h = height(x, z)
        if (h < wl + 0.004) continue
        const reed = h < wl + 0.05
        const thick = patch(x * 1.1, z * 1.1) * 0.65 + patch(x * 3.7 + 9, z * 3.7) * 0.35
        const p = reed ? 0.75 * THREE.MathUtils.smoothstep(thick, 0.35, 0.55) : THREE.MathUtils.smoothstep(thick, 0.42, 0.7) * 0.8 + 0.04
        if (hash(id * 2.9 + 1) + 0.5 > p || !clear(x, z)) continue
        const cov = coverAt(land, x, z)
        if (cov[2] > 0.6 && !reed) continue
        const bloom = !reed && patch(x * 0.8 + 40, z * 0.8 - 7) > 0.56 && hash(id * 5.3) > 0.05
        const r = hash(id * 7.1) + 0.5
        const tall = reed ? 0.02 + 0.014 * r : bloom ? 0.009 + 0.005 * r : 0.009 + 0.009 * r
        const wide = reed ? 0.03 : bloom ? 0.03 : 0.03 + 0.016 * r
        if (bloom) c.set(PETALS[Math.floor(patch(x * 0.5, z * 0.5 + 60) * 0.999 * PETALS.length + hash(id * 3.7) * 0.9 + PETALS.length) % PETALS.length])
        else c.set(reed ? '#a39a5c' : r > 0.6 ? '#93984d' : '#718a43').offsetHSL(hash(id * 9.7) * 0.03, 0, hash(id * 4.3) * 0.08)
        out.push(x, h - 0.001, z, r * 40, wide, tall, wide, bloom ? FLOWER : GRASS, c.r, c.g, c.b)
      }
    return new Float32Array(out)
  }
  return { size: T, half, y: height, make: (i, j) => make(i, j) }
}

/** A tuft one unit wide and high: blades leaning out from the root; with `heads`, a petal cluster on each. */
function tuft(heads: boolean) {
  const pos: number[] = []
  const col: number[] = []
  const n = heads ? 11 : 9
  for (let i = 0; i < n; i++) {
    const a = i * 2.4
    const lean = (heads ? 0.05 : 0.08) + 0.26 * ((i * 0.37) % 1)
    const h = 0.7 + 0.3 * ((i * 0.61) % 1)
    const [rx, rz] = [Math.cos(a), Math.sin(a)]
    const from = 0.08 + 0.2 * ((i * 0.71) % 1)
    const [bx, bz] = [rx * from, rz * from]
    const [tx, tz] = [rx * (from + lean), rz * (from + lean)]
    const w = heads ? 0.045 : 0.085
    pos.push(bx - rz * w, 0, bz + rx * w, bx + rz * w, 0, bz - rx * w, tx, h, tz)
    // the root is dark, the tip bright; flower stalks stay green (-1 in red marks a stalk)
    for (const s of [0.6, 0.6, 1.1]) col.push(heads ? -s : s, s, s)
    if (heads) {
      const f = 0.05 + 0.03 * ((i * 0.53) % 1)
      const up = h + 0.02
      pos.push(tx - f, up, tz - f, tx - f, up, tz + f, tx + f, up + 0.05, tz + f, tx - f, up, tz - f, tx + f, up + 0.05, tz + f, tx + f, up, tz - f)
      for (let k = 0; k < 6; k++) col.push(1.2, 1.2, 1.2)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  // lit like the ground they stand on
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  return g
}

export function Meadow({ land, height, wl, half, clear }: { land: LandCover; height: HeightFn; wl: number; half: number; clear: (x: number, z: number) => boolean }) {
  const src = useMemo(() => source(land, height, wl, half, clear), [land, height, wl, half, clear])
  const levels = useMemo((): LodLevel[] => {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, envMapIntensity: 0.4 })
    material.onBeforeCompile = (s) => {
      s.uniforms.uWind = uWind
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${WIND}`)
        .replace('#include <color_vertex>', '#include <color_vertex>\nif (color.r < 0.0) vColor.rgb = vec3(0.16, 0.24, 0.07) * -color.r;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
{
  vec2 at = instanceMatrix[3].xz;
  float far = distance((modelMatrix * instanceMatrix[3]).xyz, cameraPosition);
  transformed *= 1.0 - smoothstep(${(REACH * 0.6).toFixed(1)}, ${REACH.toFixed(1)}, far);
  float g = gust(at);
  float tall = length(instanceMatrix[1].xyz);
  float bend = position.y * position.y * tall * (0.15 + 0.75 * g + 0.16 * sin(uWind.z * 4.2 + at.x * 60.0 + at.y * 43.0));
  transformed = sway(instanceMatrix, transformed, uWind.xy * bend);
  transformed.y *= 1.0 - 0.22 * g * position.y;
}`,
        )
    }
    // lit from above on both sides, like the ground
    const lit = material.onBeforeCompile
    material.onBeforeCompile = (s, r) => {
      lit(s, r)
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
    }
    return [{ dist: REACH, kinds: [[{ geometry: tuft(false), material }], [{ geometry: tuft(true), material }]], cap: 26000, cast: false }]
  }, [])
  return <LodField source={src} levels={levels} mirrored={false} />
}
