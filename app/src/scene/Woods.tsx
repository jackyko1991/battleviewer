import { useMemo } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/formation'
import { RELIEF_X, type HeightFn } from '../engine/terrain'
import { coverAt, type LandCover } from './landcover'
import { uWind, WIND } from './wind'
import { LodField, mergeColoured, type LodLevel, type LodSource } from './LodField'

/**
 * The woods at true scale: trees 9-28 m tall, about 10 m apart, wherever the traced land cover (or the
 * hills) is wooded, round the villages, and singly in the fields. Near the camera they are
 * simple crowns, then clumps standing for about ten trees each; beyond that the ground
 * shader's canopy colour is enough.
 */
const T = 4 // tile side, map units
const PINE = 0
const BROAD = 1

export type Grove = { x: number; z: number; r: number }

const step = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b)

function woodsSource(land: LandCover, height: HeightFn, wl: number, half: number, clear: (x: number, z: number) => boolean, groves: Grove[]): LodSource {
  const near = new Map<string, Grove[]>()
  for (const g of groves)
    for (let i = Math.floor((g.x - g.r + half) / T); i <= Math.floor((g.x + g.r + half) / T); i++)
      for (let j = Math.floor((g.z - g.r + half) / T); j <= Math.floor((g.z + g.r + half) / T); j++) {
        const k = `${i},${j}`
        near.set(k, [...(near.get(k) ?? []), g])
      }
  const c = new THREE.Color()
  const make = (ix: number, iz: number, level: number) => {
    const clump = level === 1
    const pitch = clump ? 0.32 : 0.1
    const n = Math.round(T / pitch)
    const local = near.get(`${ix},${iz}`) ?? []
    const out: number[] = []
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const id = (iz * 97 + j) * 7919.13 + (ix * 89 + i) * 104.729
        const x = ix * T - half + (i + 0.5 + hash(id) * 0.9) * pitch
        const z = iz * T - half + (j + 0.5 + hash(id * 1.31 + 4) * 0.9) * pitch
        const cov = coverAt(land, x, z)
        if (cov[2] > 0.3) continue
        const h = height(x, z)
        if (h < wl + 0.05) continue // a crown's width clear of the water
        const rel = ((h - wl) * 100) / RELIEF_X // metres above the river
        const wood = Math.max(step(0.1, 0.6, cov[0]), step(35, 110, rel))
        let p = wood * 0.82
        if (p < 0.4) for (const g of local) if ((x - g.x) ** 2 + (z - g.z) ** 2 < g.r * g.r * (0.6 + 0.8 * (hash(id * 2.7) + 0.5))) p = Math.max(p, clump ? 0.5 : 0.34)
        // lone trees and little copses in the fields
        p = Math.max(p, clump ? 0 : hash(Math.floor(x * 0.9) * 13.7 + Math.floor(z * 0.9) * 57.3) > 0.42 ? 0.1 : 0.002)
        if (hash(id * 3.3 + 1) + 0.5 > p || !clear(x, z)) continue
        const pine = hash(id * 5.1) + 0.5 < THREE.MathUtils.clamp(0.12 + rel / 260, 0.12, 0.75)
        const r = hash(id * 7.7) + 0.5
        const tall = (pine ? 0.14 + r * 0.14 : 0.09 + r * 0.12) * (wood > 0.4 ? 1.05 : 0.85)
        const v = hash(id * 9.1)
        if (pine) c.set(v > -0.2 ? '#8fa070' : '#7d9468')
        else c.set(v > 0.1 ? '#93a562' : '#76925a')
        c.offsetHSL(hash(id * 11.3) * 0.03, 0, hash(id * 12.9) * 0.09)
        const w = clump ? 0.4 : tall * (0.9 + 0.25 * hash(id * 13.1))
        // kinds 0-1: pine, broadleaf; near ones pick a model of each by a further split
        out.push(x, h - 0.004, z, r * 40, w, clump ? tall * 0.95 : tall, w, (pine ? PINE : BROAD) * 2 + (v > 0 ? 1 : 0), c.r, c.g, c.b)
      }
    return new Float32Array(out)
  }
  return { size: T, half, y: height, make, share: [0, 1] }
}

export function Woods({ land, height, wl, half, clear, groves }: { land: LandCover; height: HeightFn; wl: number; half: number; clear: (x: number, z: number) => boolean; groves: Grove[] }) {
  const source = useMemo(() => woodsSource(land, height, wl, half, clear, groves), [land, height, wl, half, clear, groves])
  const levels = useMemo((): LodLevel[] => {
    const mat = (color: string) => {
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, color, roughness: 1, envMapIntensity: 0.4 })
      // leaf masses: light and dark patches 1-4 m across break up the plain crowns
      m.onBeforeCompile = (s) => {
        s.uniforms.uWind = uWind
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vLeaf;\nvarying float vGust;\n${WIND}`).replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vLeaf = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
{
  // the whole tree leans with the gust and springs back, its top the most; the crown shivers
  vec2 at = instanceMatrix[3].xz;
  vGust = gust(at);
  float tall = length(instanceMatrix[1].xyz);
  float id = dot(at, vec2(31.0, 47.0));
  float bend = position.y * position.y * tall * (0.02 + 0.11 * vGust + 0.035 * sin(uWind.z * 2.1 + id));
  float shiver = position.y * tall * 0.012 * (0.4 + vGust) * sin(uWind.z * 7.0 + id + position.x * 9.0 + position.z * 7.0);
  transformed = sway(instanceMatrix, transformed, uWind.xy * bend + vec2(-uWind.y, uWind.x) * shiver);
}`,
        )
        s.fragmentShader = s.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vLeaf;
            varying float vGust;
            float lh(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
            float ln(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
              return mix(mix(mix(lh(i), lh(i + vec3(1, 0, 0)), f.x), mix(lh(i + vec3(0, 1, 0)), lh(i + vec3(1, 1, 0)), f.x), f.y),
                mix(mix(lh(i + vec3(0, 0, 1)), lh(i + vec3(1, 0, 1)), f.x), mix(lh(i + vec3(0, 1, 1)), lh(i + vec3(1, 1, 1)), f.x), f.y), f.z); }`,
          )
          .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.35 + 1.25 * mix(ln(vLeaf * 34.0), ln(vLeaf * 95.0), 0.45);\ndiffuseColor.rgb *= 0.92 + 0.2 * vGust; // leaves turned pale side up')
      }
      return m
    }
    const cone = (r: number, h: number, y: number, seg: number) => new THREE.ConeGeometry(r, h, seg, 1, true).translate(0, y + h / 2, 0)
    const ball = (r: number, sy: number, y: number, a: number, b: number) => {
      const g = new THREE.SphereGeometry(r, a, b)
      const p = g.attributes.position
      // lumpy, not a ball
      for (let i = 0; i < p.count; i++) {
        const k = 1 + 0.16 * Math.sin(p.getX(i) * 23 + p.getZ(i) * 17) * Math.cos(p.getY(i) * 19)
        p.setXYZ(i, p.getX(i) * k, p.getY(i) * sy * k + y, p.getZ(i) * k)
      }
      g.computeVertexNormals()
      return g
    }
    const pine = mergeColoured([{ geo: cone(0.36, 0.62, 0.12, 7), color: '#ffffff' }, { geo: cone(0.24, 0.52, 0.48, 6), color: '#ffffff' }], 0.55)
    const broad = mergeColoured([{ geo: ball(0.44, 0.78, 0.6, 8, 5), color: '#ffffff' }, { geo: new THREE.CylinderGeometry(0.03, 0.045, 0.4, 4, 1, true).translate(0, 0.2, 0), color: '#6b5236' }], 0.55)
    const tuft = (x: number, z: number, s: number) => cone(0.19 * s, 0.95 * s, 0, 5).translate(x, 0, z)
    const pines = mergeColoured([tuft(0, 0.02, 1.05), tuft(0.27, 0.22, 0.86), tuft(-0.24, 0.26, 0.92), tuft(0.22, -0.26, 0.95), tuft(-0.27, -0.2, 0.88)].map((geo) => ({ geo, color: '#ffffff' })), 0.55)
    const crown = (x: number, z: number, s: number) => new THREE.IcosahedronGeometry(0.21 * s, 0).scale(1, 2.1, 1).rotateY(x * 40).translate(x, 0.5 * s, z)
    const broads = mergeColoured([crown(0.03, 0.02, 1.05), crown(0.27, 0.2, 0.9), crown(-0.22, 0.27, 0.95), crown(0.24, -0.25, 0.92), crown(-0.27, -0.2, 0.86)].map((geo) => ({ geo, color: '#ffffff' })), 0.55)
    const [mp, mb] = [mat('#6b8058'), mat('#7f9456')]
    const simple = [[{ geometry: pine, material: mp }], [{ geometry: pine, material: mp }], [{ geometry: broad, material: mb }], [{ geometry: broad, material: mb }]]
    const clumps = [[{ geometry: pines, material: mp }], [{ geometry: pines, material: mp }], [{ geometry: broads, material: mb }], [{ geometry: broads, material: mb }]]
    return [
      { dist: 11, kinds: simple, cap: 16000 },
      { dist: 75, kinds: clumps, cap: 14000, cast: false },
    ]
  }, [])
  return <LodField source={source} levels={levels} />
}
