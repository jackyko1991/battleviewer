import * as THREE from 'three'
import { hash } from '../engine/hash'
import { beast, cart, COATS } from './beasts'
import { cap } from './buildings'
import { Kit } from './kit'

/**
 * Mongol camps, in metres about the camp's middle (x east, z south). After 黑韃事略: "主將駐帳必向東南…惟前面無軍營；
 * 帳之左右與夫帳後諸部軍馬，各歸頭項，以席而營。營又貴分，務令疎曠" - the general's tent faces south-east with nothing
 * camped before it, his captains' circles of gers stand apart to its left, right and rear, horses tethered
 * in each, and the camp has no wall. The river forts are the other kind: rammed earth, a ditch, a palisade
 * and towers, built by the siege army's Chinese troops, with the same gers inside.
 */
type V3 = [number, number, number]
type Ground = (x: number, z: number) => number | null
export type Camp = { near: THREE.BufferGeometry; far: THREE.BufferGeometry; flags: { x: number; y: number; z: number; h: number }[]; fires: V3[] }

const FELTS = ['#e8e1d1', '#e2d9c5', '#d5cab2', '#c4bba9', '#a9a196']
const ROPE = '#8a6f49'
const GILT = '#c08f35'
const BLUE = '#3c5f91'
const WOOD = '#6b5138'
const DARK = '#2a221c'
const LOG = '#7a6045'
const EARTH = '#a68d64'
const DITCH = '#6f5b3e'
const THATCH = '#80704c'
const SKIN: Record<string, number> = { [WOOD]: 2, [LOG]: 2 }
for (const c of FELTS) SKIN[c] = 5
SKIN[THATCH] = 0

/** A ger with its door towards `door` (radians; 0 is south, a quarter turn is east). */
function ger(k: Kit, far: boolean, x: number, y: number, z: number, r: number, door: number, felt: string, rank = 0) {
  const n = far ? 8 : r > 5 ? 20 : 12
  const h = r > 5 ? 2.6 : 1.55
  const rise = r * (r > 5 ? 0.5 : 0.42)
  k.place(x, z, door, y)
  const p = (i: number, q: number, up: number): V3 => {
    const a = ((i + 0.5) / n) * Math.PI * 2
    return [Math.sin(a) * q, up, Math.cos(a) * q]
  }
  const ring = (q0: number, y0: number, q1: number, y1: number, c: string, s0: number, s1 = s0) => {
    for (let i = 0; i < n; i++) k.quad(p(i, q0, y0), p(i + 1, q0, y0), p(i + 1, q1, y1), p(i, q1, y1), c, [s0, s0, s1, s1].map((v) => v * (i % 2 ? 1 : 0.95)) as [number, number, number, number])
  }
  ring(r, 0, r, h, felt, far ? 0.72 : 0.62, 0.9)
  if (far) {
    ring(r * 1.03, h, r * 0.2, h + rise, felt, 1.05)
    ring(r * 0.26, h + rise * 0.97, 0, h + rise * 1.08, rank ? GILT : DARK, 1)
    return
  }
  ring(r * 1.05, h - 0.12, r * 0.62, h + rise * 0.52, felt, 0.98, 1.05)
  ring(r * 0.62, h + rise * 0.52, r * 0.19, h + rise, felt, 1.05, 1.1)
  // the crown ring over the smoke hole, a flap drawn half across it, ropes round the wall
  ring(r * 0.24, h + rise * 0.97, r * 0.17, h + rise * 1.09, rank ? GILT : ROPE, 1, 1.15)
  ring(r * 0.17, h + rise * 1.09, 0, h + rise * 1.05, DARK, 1)
  k.quad([-r * 0.24, h + rise * 1.1, -r * 0.24], [r * 0.24, h + rise * 1.1, -r * 0.24], [r * 0.24, h + rise * 1.12, r * 0.02], [-r * 0.24, h + rise * 1.12, r * 0.02], felt, 0.9)
  for (const t of rank ? [0.3, 0.92] : [0.45, 0.9]) ring(r * 1.012, h * t, r * 1.012, h * t + (rank ? 0.24 : 0.09), rank ? (t > 0.5 ? BLUE : GILT) : ROPE, 1)
  // the door in its frame, and a rug before it
  const [dw, dh] = r > 5 ? [1.7, 2.3] : [0.95, 1.35]
  k.box(0, 0, r * 0.985, dw + 0.3, dh + 0.14, 0.24, rank ? GILT : ROPE, 0.9)
  k.box(0, 0, r * 0.985 + 0.05, dw, dh, 0.24, rank ? BLUE : '#7c3b2a', 0.95)
  if (rank) for (let i = 0; i < 8; i++) {
    // appliqué on the roof (the envoys describe patterned felt for the great)
    const a = ((i + 0.5) / 8) * Math.PI * 2
    const q = (u: number, w: number): V3 => [Math.sin(a + w) * r * (1.04 - u * 0.42), h - 0.04 + rise * 0.53 * u, Math.cos(a + w) * r * (1.04 - u * 0.42)]
    k.quad(q(0.1, -0.1), q(0.1, 0.1), q(0.75, 0.03), q(0.75, -0.03), i % 2 ? BLUE : GILT, 1)
  }
}

/** Horses tethered along a rope between two posts. */
function picket(k: Kit, far: boolean, ground: Ground, x: number, z: number, along: number, n: number, seed: number) {
  const [c, s] = [Math.cos(along), Math.sin(along)]
  for (let i = 0; i < n; i++) {
    const d = (i - (n - 1) / 2) * 1.75
    const side = i % 2 ? 1 : -1
    const [px, pz] = [x + c * d - s * side * 1.5, z + s * d + c * side * 1.5]
    const y = ground(px, pz)
    if (y === null || hash(seed + i * 3.3) > 0.38) continue
    k.place(px, pz, -along + (side > 0 ? 0 : Math.PI) + hash(seed + i) * 0.5, y)
    beast(k, 'horse', { coat: COATS[Math.floor((hash(seed + i * 7.7) + 0.5) * COATS.length)], size: 0.92 }, 0, 0, undefined, far)
  }
  const y = ground(x, z)
  if (far || y === null) return
  k.place(x, z, -along, y)
  const w = (n * 1.75) / 2
  for (const e of [-w, 0, w]) k.post(e, 0, 1.5, 0, 0.08, WOOD)
  k.beam([-w, 1.4, 0], [w, 1.4, 0], 0.05, 0.05, ROPE)
}

export function buildCamp(o: { radius: number; walled: boolean; gates: number[]; ground: Ground }): Camp {
  const { radius: R, walled, gates, ground } = o
  const flags: Camp['flags'] = []
  const fires: V3[] = []
  const make = (far: boolean) => {
    const k = new Kit(1, SKIN)
    const put = (x: number, z: number, turn = 0) => {
      const y = ground(x, z)
      if (y === null) return false
      k.place(x, z, turn, y)
      return true
    }
    const flag = (x: number, z: number, h: number, up = 0) => {
      const y = ground(x, z)
      if (!far && y !== null) flags.push({ x, y: y + up, z, h })
    }
    /** The lanes in from the gates stay open. */
    const lane = (x: number, z: number, m: number) => gates.some((g) => x * Math.sin(g) + z * Math.cos(g) > -m && Math.abs(x * Math.cos(g) - z * Math.sin(g)) < m)

    /** One captain's people: a circle of gers about his own, their horses within, wagons drawn up behind. */
    const circle = (cx: number, cz: number, r: number, seed: number) => {
      const face = Math.PI / 4
      const n = Math.floor((Math.PI * 2 * r) / 11.5)
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + seed
        if (Math.cos(a - face) > 0.95) continue // open to the south-east
        const q = r + hash(seed + i * 2.7) * 3
        const [x, z] = [cx + Math.sin(a) * q, cz + Math.cos(a) * q]
        const y = ground(x, z)
        if (y === null || lane(x, z, 7) || hash(seed * 3 + i) > 0.46) continue
        ger(k, far, x, y, z, 2.7 + hash(seed + i * 5.1) * 0.9, face + hash(seed + i * 9.1) * 0.5, FELTS[Math.floor((hash(seed + i * 4.3) + 0.5) * FELTS.length)])
      }
      const y = ground(cx, cz)
      if (y !== null && !lane(cx, cz, 7)) ger(k, far, cx, y, cz, 4.4, face, FELTS[0], 1)
      flag(cx + 6, cz + 7, 9)
      picket(k, far, ground, cx - r * 0.42, cz + r * 0.18, 0.7 + seed, 12, seed * 5)
      if (r > 36) picket(k, far, ground, cx + r * 0.3, cz - r * 0.42, 0.7 + seed, 14, seed * 7)
      for (let i = 0; i < 5; i++) {
        const a = face + Math.PI + (i - 2) * 0.2
        const [x, z] = [cx + Math.sin(a) * (r + 13), cz + Math.cos(a) * (r + 13)]
        if (lane(x, z, 7) || !put(x, z, a + hash(seed + i) * 0.4)) continue
        cart(k, (['felt', 'felt', 'sacks', 'hay', 'empty'] as const)[Math.floor((hash(seed + i * 3) + 0.5) * 5)], 0, far ? () => {} : undefined)
      }
      const fy = ground(cx + r * 0.32, cz + r * 0.3)
      if (!far && fy !== null) {
        fires.push([cx + r * 0.32, fy, cz + r * 0.3])
        k.place(cx + r * 0.32, cz + r * 0.3, 0, fy)
        for (let i = 0; i < 6; i++) k.beam([Math.cos(i) * 0.7, 0.1, Math.sin(i) * 0.7], [0, 0.5, 0], 0.16, 0.16, DARK)
        k.beam([-0.9, 0, 0], [0, 1.9, 0], 0.08, 0.08, WOOD)
        k.beam([0.9, 0, 0], [0, 1.9, 0], 0.08, 0.08, WOOD)
        k.box(0, 0.7, 0, 0.7, 0.45, 0.7, '#3a3632', 1, 0.08)
      }
    }

    // ---- the general: a great ger on a timber floor, his guards' gers behind it, nine white tails before it
    const seat = (x: number, z: number, r: number, face: number) => {
      const y = ground(x, z)
      if (y === null) return
      k.place(x, z, face, y)
      const w = r * 1.55
      k.box(0, 0, 0, w * 2, 0.9, w * 2, LOG, 0.95, 0.2)
      for (let i = 0; i < 3; i++) k.box(0, 0, w + 0.9 - i * 0.5, 5, 0.3 + i * 0.28, 1, LOG, 1.05)
      ger(k, far, x, y + 0.9, z, r, face, FELTS[0], 1)
      const at = (a: number, b: number): [number, number] => [x + a * Math.cos(face) + b * Math.sin(face), z - a * Math.sin(face) + b * Math.cos(face)]
      if (!far) {
        k.place(x, z, face, y + 0.9)
        // an awning over the door on gilded posts
        for (const s of [-1, 1]) k.post(s * 2.4, 0, 2.9, r + 3, 0.12, GILT)
        k.quad([-2.7, 2.85, r + 3.2], [2.7, 2.85, r + 3.2], [2.3, 3.1, r * 0.95], [-2.3, 3.1, r * 0.95], BLUE, 1)
      }
      for (const s of [-1, 1]) flag(...at(s * (w - 1), w - 1), 15, 0.9)
      for (let i = 0; i < 9; i++) flag(...at((i - 4) * 4.4, w + 15 - Math.abs(i - 4) * 0.8), i === 4 ? 15 : 10.5)
      for (let i = 0; i < 11; i++) {
        const a = Math.PI + (i - 5) * 0.36
        const [gx, gz] = at(Math.sin(a) * (w + 13), Math.cos(a) * (w + 13))
        const gy = ground(gx, gz)
        if (gy !== null && !lane(gx, gz, 6)) ger(k, far, gx, gy, gz, 3.4, face, FELTS[i % 2], i % 3 === 1 ? 1 : 0)
      }
      for (const s of [-1, 1]) {
        const [px, pz] = at(s * (w + 13), w + 2)
        picket(k, far, ground, px, pz, -face + Math.PI / 2, 14, s * 11.3 + 40)
      }
    }

    if (walled) {
      // ---- the bank, its ditch and palisade, broken at the gates
      const n = far ? 56 : 112
      const gap = 5.5 / R
      const off = (a: number) => Math.min(...gates.map((g) => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g)))))
      const at = (a: number, r: number, up: number): V3 | null => {
        const [x, z] = [Math.sin(a) * r, Math.cos(a) * r]
        const y = ground(x, z)
        return y === null ? null : [x, y + up, z]
      }
      k.place()
      const strip = (a0: number, a1: number, r0: number, h0: number, r1: number, h1: number, c: string, s0: number, s1: number) => {
        const q = [at(a0, r0, h0), at(a1, r0, h0), at(a1, r1, h1), at(a0, r1, h1)]
        if (q.every(Boolean)) k.quad(q[0]!, q[1]!, q[2]!, q[3]!, c, [s0, s0, s1, s1])
      }
      for (let i = 0; i < n; i++) {
        const [a0, a1] = [(i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2]
        if (off((a0 + a1) / 2) < gap + Math.PI / n) continue
        const v = 1 + hash(i * 3.1) * 0.14
        strip(a0, a1, R + 14, 0.05, R + 10.5, 0.02, EARTH, 0.9 * v, 0.7)
        strip(a0, a1, R + 10.5, 0.03, R + 5, 0.03, DITCH, 0.62, 0.62 * v)
        strip(a0, a1, R + 5, 0.02, R + 1.2, 2.5, EARTH, 0.72, 1.02 * v)
        strip(a0, a1, R + 1.2, 2.5, R - 2.2, 2.5, EARTH, 1.12, 1.12 * v)
        strip(a0, a1, R - 2.2, 2.5, R - 5.5, 0, EARTH, 1, 0.8 * v)
        if (far) {
          strip(a0, a1, R + 0.8, 2.3, R + 0.8, 5, LOG, 0.72, 0.95)
          continue
        }
        // stakes, split and pointed, lashed to two rails
        const m = Math.max(3, Math.round(((a1 - a0) * R) / 0.95))
        for (let j = 0; j < m; j++) {
          const b = a0 + ((j + 0.5) * (a1 - a0)) / m
          const [x, z] = [Math.sin(b) * (R + 0.8), Math.cos(b) * (R + 0.8)]
          const y = ground(x, z)
          if (y === null) continue
          k.place(x, z, b, y + 2.2)
          const h = 2.7 + hash(i * 7 + j * 1.7) * 0.5
          const sh = 0.95 + hash(i + j * 2.9) * 0.3
          for (const [p, q] of [[[-0.4, 0.14], [0.4, 0.14]], [[0.4, -0.14], [-0.4, -0.14]]]) {
            k.quad([p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], h, q[1]], [p[0], h, p[1]], LOG, sh)
            k.quad([p[0], h, p[1]], [q[0], h, q[1]], [0, h + 0.55, 0], [0, h + 0.55, 0], LOG, sh * 1.15)
          }
        }
        k.place()
        for (const up of [3, 4.3]) {
          const [p, q] = [at(a0, R + 0.55, up), at(a1, R + 0.55, up)]
          if (p && q) k.beam(p, q, 0.16, 0.2, WOOD, 0.85)
        }
      }
      // ---- gates: earth shoulders, log posts and lintel under a thatched roof, leaves standing open
      for (const g of gates) {
        if (!put(Math.sin(g) * R, Math.cos(g) * R, g)) continue
        for (const s of [-1, 1]) {
          k.box(s * 9.4, 0, -0.6, 8, 3.2, 9, EARTH, 0.95, 1.4)
          k.box(s * 9.2, 3.2, -0.6, 4.6, 2.3, 4.8, FELTS[3], 0.72)
          for (const [a, b] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) k.post(s * 9.2 + a, 2, 6.4, -0.6 + b, 0.2, LOG)
          k.post(s * 4.3, 0, 7.6, 0, 0.55, LOG)
          k.box(s * 6, 0, 1.6 * 1.4, 0.35, 3.8, 3.4, LOG, 0.85)
        }
        k.beam([-5.4, 6.3, 0], [5.4, 6.3, 0], 0.6, 0.6, LOG)
        k.beam([-5.2, 5, 0], [5.2, 5, 0], 0.35, 0.35, LOG)
        for (const s of [-1, 0, 1]) {
          const w = s ? 3.7 : 5.6
          const c = Math.sin(g) * R + s * 9.2 * Math.cos(g) - (s ? 0.6 : 0) * Math.sin(g)
          const d = Math.cos(g) * R - s * 9.2 * Math.sin(g) - (s ? 0.6 : 0) * Math.cos(g)
          const y = ground(Math.sin(g) * R, Math.cos(g) * R)!
          k.place(c, d, g, y)
          cap(k, far ? 2 : 1, s ? 5.6 : 7.4, w, s ? 3.3 : 2.4, w, 0, s ? 2 : 1.6, THATCH)
        }
        for (const s of [-1, 1]) flag(Math.sin(g) * (R + 4) + s * 5.4 * Math.cos(g), Math.cos(g) * (R + 4) - s * 5.4 * Math.sin(g), 13)
      }
      // ---- watchtowers on the bank: a battered timber body, a railed gallery, a hide-hung cabin
      const towers = 6
      for (let i = 0; i < towers; i++) {
        const a = gates[0] + ((i + 0.5) / towers) * Math.PI * 2
        if (off(a) < gap * 3 || !put(Math.sin(a) * (R - 3.4), Math.cos(a) * (R - 3.4), a)) continue
        k.box(0, 0, 0, 6.2, 6.4, 6.2, LOG, 0.92, 1.2)
        k.box(0, 6.4, 0, 6, 0.35, 6, WOOD, 1.1)
        k.box(0, 6.75, 0, 3.4, 2.5, 3.4, LOG, 1.02)
        if (!far) {
          for (const s of [-1, 1]) {
            k.box(s * 1.72, 7.6, 0, 0.06, 0.8, 1.6, DARK)
            k.box(0, 7.6, s * 1.72, 1.6, 0.8, 0.06, DARK)
            for (const t of [-1, 1]) k.post(s * 2.85, 6.7, 7.8, t * 2.85, 0.1, WOOD)
            k.beam([s * 2.85, 7.7, -2.85], [s * 2.85, 7.7, 2.85], 0.12, 0.12, WOOD)
            k.beam([-2.85, 7.7, s * 2.85], [2.85, 7.7, s * 2.85], 0.12, 0.12, WOOD)
          }
          for (const s of [-1, 1]) k.beam([s * 2.9, 0.2, 3.05], [-s * 2, 6.2, 1.95], 0.25, 0.25, WOOD)
        }
        cap(k, far ? 2 : 1, 9.2, 2.7, 2.7, 0.3, 0, 1.9, THATCH)
        flag(Math.sin(a) * (R - 3.4), Math.cos(a) * (R - 3.4), 7, 9.6)
      }
      // ---- inside: the captain in the middle, gers in two rings, stores by the gate
      seat(0, -R * 0.02, 5.6, Math.PI / 4)
      for (const [f, step] of [[0.55, 10.5], [0.7, 10.5], [0.86, 11]] as const) {
        const m = Math.floor((Math.PI * 2 * R * f) / step)
        for (let i = 0; i < m; i++) {
          const a = (i / m) * Math.PI * 2 + f * 9
          const [x, z] = [Math.sin(a) * R * f + hash(i * 3.3 + f) * 2.5, Math.cos(a) * R * f + hash(i * 5.7 + f) * 2.5]
          const y = ground(x, z)
          if (y === null || lane(x, z, 9) || i % 9 === 0 || hash(i * 1.9 + f) > 0.4) continue
          ger(k, far, x, y, z, 2.7 + hash(i * 2.3) * 0.7, Math.PI / 4 + hash(i * 4.9) * 0.5, FELTS[Math.floor((hash(i * 6.1 + f) + 0.5) * FELTS.length)], i % 17 === 5 ? 1 : 0)
          if (!far && i % 23 === 7) fires.push([x + 6, y, z + 5])
        }
      }
      for (let i = 0; i < 6; i++) {
        // granaries of matting on stilts, along the lane
        const g = gates[0]
        const [a, b] = [i % 2 ? 15 : -15, R * 0.42 + (i >> 1) * 13]
        const [x, z] = [a * Math.cos(g) + b * Math.sin(g), -a * Math.sin(g) + b * Math.cos(g)]
        if (!put(x, z, g + Math.PI / 2)) continue
        k.box(0, 0.5, 0, 9.5, 2.6, 6, '#a08d64', 1)
        cap(k, far ? 2 : 1, 3.1, 5.6, 3.9, 5.6, 0, 2.3, THATCH)
      }
      // wagon parks, hay and folds of sheep fill the ground between the seat and the gers
      for (let p = 0; p < 6; p++) {
        const a = p * 1.047 + 0.52
        const [cx, cz] = [Math.sin(a) * R * 0.27, Math.cos(a) * R * 0.27]
        if (lane(cx, cz, 26)) continue
        if (p % 2) {
          for (let i = 0; i < 12; i++) {
            const [x, z] = [cx + ((i % 6) - 2.5) * 4.6, cz + (i < 6 ? -5 : 5)]
            if (put(x, z, hash(i + p) * 0.25)) cart(k, (['felt', 'sacks', 'empty', 'hay'] as const)[(i * 3 + p) % 4], 0, far ? () => {} : undefined)
          }
          continue
        }
        for (let i = 0; i < 3; i++) if (put(cx - 13 + i * 6, cz - 11)) cap(k, 1, 0, 2.6, 2.6, 0.5, 0.5, 3, '#c0a45c')
        for (let i = 0; i < 34; i++) if (put(cx + hash(i * 1.7 + p) * 17, cz + hash(i * 2.9 + p) * 12, hash(i + p) * 6)) k.box(0, 0.3, 0, 0.55, 0.55, 1.1, i % 6 ? '#ddd4c0' : '#4a4038', 1, 0.1)
        if (!far && put(cx, cz))
          for (const h of [0.55, 1.1])
            for (const [p0, q0] of [[[-10, -7.5], [10, -7.5]], [[10, -7.5], [10, 7.5]], [[10, 7.5], [-10, 7.5]], [[-10, 7.5], [-10, -7.5]]]) k.beam([p0[0], h, p0[1]], [q0[0], h, q0[1]], 0.12, 0.12, WOOD)
      }
      for (let i = 0; i < 5; i++) picket(k, far, ground, Math.sin(i * 1.26 + 0.9) * R * 0.38, Math.cos(i * 1.26 + 0.9) * R * 0.38, i * 1.26, 12, i * 13.7)
    } else {
      const face = Math.PI / 4
      const at = (a: number, r: number): [number, number] => [Math.sin(face + a) * r * R, Math.cos(face + a) * r * R]
      seat(...at(0, 0.3), 10.5, face)
      let i = 0
      // left, right and behind; none before the general
      for (const [a, r, q] of [[1.25, 0.46, 44], [-1.25, 0.46, 44], [2.35, 0.36, 40], [-2.35, 0.36, 40], [0.95, 0.83, 42], [-0.95, 0.83, 42], [1.62, 0.85, 46], [-1.62, 0.85, 46], [2.3, 0.82, 44], [-2.3, 0.82, 44], [Math.PI, 0.84, 46]] as const) {
        const [x, z] = at(a, r)
        circle(x, z, q, ++i * 1.7)
      }
      // herds at grass round the outside, sheep and spare horses, and scouts' fires out in front
      for (let h = 0; h < 9; h++) {
        const [hx, hz] = at(0.7 + h * 0.63, 1.02 + hash(h * 3.1) * 0.12)
        for (let j = 0; j < 26; j++) {
          const [x, z] = [hx + hash(h * 31 + j * 1.7) * 62, hz + hash(h * 17 + j * 2.9) * 48]
          if (lane(x, z, 8) || !put(x, z, hash(j + h) * 6)) continue
          if (h % 2) beast(k, 'horse', { coat: COATS[(j * 5 + h) % COATS.length], size: 0.9 }, 0, 0, undefined, far)
          else k.box(0, 0.3, 0, 0.55, 0.55, 1.1, j % 6 ? '#ddd4c0' : '#4a4038', 1, 0.1)
        }
      }
      for (const a of [-0.35, 0.35]) {
        const [x, z] = at(a, 0.95)
        const y = ground(x, z)
        if (y !== null && !far) fires.push([x, y, z])
      }
    }
    return k.build()
  }
  return { near: make(false), far: make(true), flags, fires }
}
