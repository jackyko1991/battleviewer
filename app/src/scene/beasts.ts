import * as THREE from 'three'
import { Kit } from './kit'
import { uWind } from './wind'

/**
 * Beasts, carts and carriers in metres, heads towards -z. Standing ones are drawn into a camp's own model;
 * the ones on the road are whole little teams whose legs walk and wheels turn in the shader.
 */
type V3 = [number, number, number]
type Beast = { coat: string; mane?: string; size?: number }

export const COATS = ['#5f4229', '#7a5233', '#3f3027', '#8d7a63', '#a5937a', '#6d3f26', '#2f2a27']
const HIDE = '#8a6a43'
const WOOD = '#6f563c'
const SACK = '#b19c70'
const FELT = '#d9d1bd'

/** A horse, mule, ox or camel standing at (0, z); `legs` takes the legs when they are to walk. */
export function beast(k: Kit, kind: 'horse' | 'mule' | 'ox' | 'camel', o: Beast, x = 0, z = 0, leg?: (x: number, z: number, h: number, phase: number, color: string, r: number) => void, plain = false) {
  const s = (o.size ?? 1) * (kind === 'mule' ? 0.86 : kind === 'camel' ? 1.28 : 1)
  const mane = o.mane ?? '#2a221d'
  const ox = kind === 'ox'
  const [hip, len, wide, deep] = ox ? [0.72, 1.75, 0.72, 0.8] : kind === 'camel' ? [1.05, 1.5, 0.6, 0.62] : [0.85, 1.45, 0.54, 0.58]
  const p = (a: number, b: number, c: number): V3 => [x + a * s, b * s, z + c * s]
  // the barrel, deeper at the chest
  const [f, b] = [-len / 2, len / 2]
  k.hexa([p(-wide * 0.42, hip, b), p(wide * 0.42, hip, b), p(wide * 0.44, hip - 0.06, f), p(-wide * 0.44, hip - 0.06, f), p(-wide * 0.34, hip + deep * 0.96, b - 0.05), p(wide * 0.34, hip + deep * 0.96, b - 0.05), p(wide * 0.34, hip + deep, f + 0.1), p(-wide * 0.34, hip + deep, f + 0.1)], o.coat, 1, 0.75)
  const neck: [V3, V3] = ox ? [p(0, hip + 0.6, f + 0.1), p(0, hip + 0.6, f - 0.45)] : kind === 'camel' ? [p(0, hip + 0.3, f + 0.1), p(0, hip + 0.85, f - 0.75)] : [p(0, hip + 0.42, f + 0.15), p(0, hip + 1.02, f - 0.42)]
  k.beam(neck[0], neck[1], 0.3 * s, (ox ? 0.5 : 0.36) * s, o.coat, 0.98)
  const h = neck[1]
  k.beam([h[0], h[1] + 0.05 * s, h[2] + 0.1 * s], [h[0], h[1] - (ox ? 0.3 : 0.24) * s, h[2] - 0.42 * s], 0.2 * s, 0.24 * s, o.coat, 0.9)
  const step = leg ?? ((lx: number, lz: number, up: number, _: number, c: string, r: number) => k.beam([lx, up, lz], [lx, 0, lz], r, r, c, 0.8))
  if (!plain || leg) for (const [lx, lz, ph] of [[-1, f + 0.16, 0], [1, f + 0.16, Math.PI], [-1, b - 0.14, Math.PI * 1.5], [1, b - 0.14, Math.PI / 2]]) step(x + lx * wide * 0.32 * s, z + lz * s, (hip + 0.12) * s, ph, o.coat, 0.15 * s)
  if (plain) return
  if (ox) for (const q of [-1, 1]) k.beam([h[0], h[1] + 0.12 * s, h[2]], [h[0] + q * 0.42 * s, h[1] + 0.34 * s, h[2] - 0.1 * s], 0.07 * s, 0.07 * s, '#cfc4a6')
  else if (kind === 'camel') {
    for (const c of [-0.3, 0.32]) k.box(x, (hip + deep - 0.05) * s, z + c * s, 0.36 * s, 0.42 * s, 0.38 * s, o.coat, 1.05, 0.1 * s)
    k.beam([h[0], h[1], h[2]], [h[0], h[1] + 0.22 * s, h[2] - 0.12 * s], 0.2 * s, 0.2 * s, o.coat)
  } else k.beam([neck[0][0], neck[0][1] + 0.22 * s, neck[0][2]], [neck[1][0], neck[1][1] + 0.16 * s, neck[1][2] + 0.06 * s], 0.08 * s, 0.2 * s, mane)
  k.beam(p(0, hip + deep * 0.85, b), p(0, hip * 0.55, b + 0.18), 0.1 * s, 0.12 * s, ox ? o.coat : mane, 0.8)
}

/** A cart's body on the ground at rest or behind its beast; wheels go to `wheel`, or are drawn where they stand. */
export function cart(k: Kit, load: 'felt' | 'sacks' | 'hay' | 'empty', z = 0, wheel?: (x: number, y: number, z: number, r: number) => void) {
  k.box(0, 1, z, 1.5, 0.16, 2.8, WOOD)
  for (const s of [-1, 1]) {
    k.box(s * 0.72, 1.14, z, 0.08, 0.5, 2.7, WOOD, 0.9)
    k.beam([s * 0.6, 1.05, z - 1.3], [s * 0.48, 0.95, z - 3.8], 0.1, 0.1, WOOD) // shafts
    if (wheel) wheel(s * 0.92, 0.85, z + 0.15, 0.85)
    else spokes(k, s * 0.92, 0.85, z + 0.15, 0.85)
  }
  if (load === 'felt') {
    const n = 5
    const at = (i: number, zz: number): V3 => [Math.cos((i / n) * Math.PI) * 0.86, 1.35 + Math.sin((i / n) * Math.PI) * 1.05, zz]
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) k.quad(at(i, z - 1.5 + j * 1.5), at(i + 1, z - 1.5 + j * 1.5), at(i + 1, z + j * 1.5), at(i, z + j * 1.5), FELT, 0.9 + 0.12 * ((i + j) % 2))
  } else if (load === 'sacks') for (let i = 0; i < 9; i++) k.box(-0.42 + (i % 2) * 0.84, 1.16 + (i > 5 ? 0.45 : 0), z - 0.95 + (Math.floor(i / 2) % 3) * 0.9, 0.78, 0.46, 0.82, SACK, 0.82 + 0.06 * (i % 4), 0.08)
  else if (load === 'hay') k.box(0, 1.16, z, 1.9, 1.5, 3.1, '#b39a55', 1, 0.35)
}

function spokes(k: Kit, x: number, y: number, z: number, r: number) {
  const n = 10
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2]
    k.beam([x, y + Math.sin(a) * r, z + Math.cos(a) * r], [x, y + Math.sin(b) * r, z + Math.cos(b) * r], 0.12, 0.13, '#54412d')
    if (i % 2 === 0) k.beam([x, y, z], [x, y + Math.sin(a) * r, z + Math.cos(a) * r], 0.07, 0.07, WOOD)
  }
}

/** A team on the road: still parts, and legs and wheels that move (aMove: 1 a leg or 2 a wheel, then its pivot y and z, and its phase). */
class Team {
  k = new Kit(1)
  private parts: { g: THREE.BufferGeometry; move: [number, number, number, number] }[] = []
  leg = (x: number, z: number, h: number, phase: number, c: string, r: number) => {
    const q = new Kit(1)
    q.beam([x, h, z], [x, h * 0.5, z + 0.03], r * 1.15, r * 1.15, c, 0.85)
    q.beam([x, h * 0.52, z + 0.03], [x, 0, z], r * 0.8, r * 0.8, c, 0.7)
    this.parts.push({ g: q.build(1), move: [1, h, z, phase] })
  }
  wheel = (x: number, y: number, z: number, r: number) => {
    const q = new Kit(1)
    spokes(q, x, y, z, r)
    this.parts.push({ g: q.build(1), move: [2, y, z, r] })
  }
  man = (x: number, z: number, coat: string, hat = '#9b8455') => {
    this.k.box(x, 0.75, z, 0.46, 0.75, 0.3, coat, 1, 0.05)
    this.k.box(x, 1.5, z, 0.22, 0.24, 0.22, '#b98d68')
    this.k.box(x, 1.68, z, 0.56, 0.16, 0.56, hat, 1, 0.24)
    this.leg(x - 0.11, z, 0.8, 0, '#4a4036', 0.17)
    this.leg(x + 0.11, z, 0.8, Math.PI, '#4a4036', 0.17)
  }
  build(): THREE.BufferGeometry {
    const all = [{ g: this.k.build(1), move: [0, 0, 0, 0] as [number, number, number, number] }, ...this.parts]
    const g = new THREE.BufferGeometry()
    for (const name of ['position', 'normal', 'color'] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(all.flatMap((p) => Array.from(p.g.attributes[name].array)), 3))
    g.setAttribute('aMove', new THREE.Float32BufferAttribute(all.flatMap((p) => Array.from({ length: p.g.attributes.position.count }, () => p.move).flat()), 4))
    return g.scale(0.01, 0.01, 0.01)
  }
}

/** Bundles roped on either side of a pack saddle. */
function pack(k: Kit, y: number, z: number, s: number, cloth: string) {
  k.box(0, y, z, 0.62 * s, 0.1, 0.95 * s, '#7c4a35')
  for (const q of [-1, 1]) k.box(q * 0.44 * s, y - 0.42 * s, z, 0.42 * s, 0.62 * s, 0.85 * s, cloth, 0.95, 0.07)
  k.box(0, y + 0.08, z, 0.55 * s, 0.36 * s, 0.72 * s, SACK, 1, 0.08)
}

/** Teams on the road, in map units: horse cart, ox cart, pack mules, camels, porters. */
export function teams(): THREE.BufferGeometry[] {
  const horseCart = new Team()
  beast(horseCart.k, 'horse', { coat: COATS[1] }, 0, -2, horseCart.leg)
  cart(horseCart.k, 'sacks', 2.2, horseCart.wheel)
  horseCart.man(-1.1, -2.6, '#6f6a5c')

  const oxCart = new Team()
  beast(oxCart.k, 'ox', { coat: '#9a7446' }, 0, -2, oxCart.leg)
  cart(oxCart.k, 'felt', 2.2, oxCart.wheel)
  oxCart.man(1.2, -2.2, '#5d6470', '#5b4a3a')

  const mules = new Team()
  for (const [z, c, cloth] of [[-2.2, COATS[0], '#8c8a5e'], [2, COATS[4], '#a3835a']] as const) {
    beast(mules.k, 'mule', { coat: c }, 0, z, mules.leg)
    pack(mules.k, 1.32, z, 0.95, cloth)
  }
  mules.man(-0.75, -3.9, '#7b6a50')

  const camels = new Team()
  for (const [z, cloth] of [[-2.8, '#7a3f32'], [2.4, '#8c8a5e']] as const) {
    beast(camels.k, 'camel', { coat: '#a98458' }, 0, z, camels.leg)
    pack(camels.k, 2.05, z, 1.15, cloth)
  }
  camels.man(0.9, -4.9, '#5d6470', '#5b4a3a')

  // porters with shoulder poles, a basket at each end
  const porters = new Team()
  for (const [z, x] of [[-1.4, -0.4], [1.5, 0.4]]) {
    porters.man(x, z, z < 0 ? '#77705f' : '#5f6b6a', '#b29a62')
    porters.k.beam([x + 0.2, 1.46, z - 0.95], [x + 0.2, 1.46, z + 0.95], 0.06, 0.05, HIDE)
    for (const q of [-0.9, 0.9]) porters.k.box(x + 0.2, 0.5, z + q, 0.5, 0.42, 0.5, SACK, 0.95, 0.06)
  }
  return [horseCart, oxCart, mules, camels, porters].map((t) => t.build())
}

export function teamMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide })
  m.onBeforeCompile = (s) => {
    s.uniforms.uWind = uWind
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMove;\nuniform vec4 uWind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
float beat = uWind.z * 5.2 + float(gl_InstanceID) * 1.3;
if (aMove.x > 1.5) {
  vec2 o = transformed.yz - aMove.yz * 0.01;
  float a = -beat * 0.55;
  transformed.yz = aMove.yz * 0.01 + vec2(o.x * cos(a) - o.y * sin(a), o.x * sin(a) + o.y * cos(a));
} else if (aMove.x > 0.5) {
  float a = 0.42 * sin(beat + aMove.w);
  float down = aMove.y * 0.01 - transformed.y;
  transformed.z += down * sin(a);
  transformed.y += down * (1.0 - cos(a)) + max(0.0, cos(beat + aMove.w)) * down * 0.09;
} else transformed.y += 0.0004 * sin(beat * 2.0);`,
    )
  }
  return m
}
