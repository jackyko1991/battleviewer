import * as THREE from 'three'
import { Kit } from './kit'
import { uWind, WIND } from './wind'

/**
 * City buildings made in code, in metres, each at three levels of detail: 0 close by (posts, lattice doors,
 * eaves), 1 for the city as a whole (the same shapes, plainer), 2 far off (walls under a roof).
 * Every building's front faces +z.
 */
type Lod = 0 | 1 | 2

/** Metres in one unit of a house model: an item's scale of 0.115 on the map (1 unit = 100 m) is true size. */
export const HOUSE_M = 11.5

const TILE = '#5b5e62'
export const PLASTER = '#d3c7b0'
const TIMBER = '#5f4534'
const RED = '#7b3325'
const DARK = '#2c221c'
const STONE = '#a59d8e'
const THATCH = '#80704c'
const THATCHED = 1000 // added to a roof's texture coordinate: straw instead of rows of tiles

/**
 * A roof with hollow slopes, from eaves (half sizes ex, ez at height y) in to an inner rectangle (ix, iz).
 * With ix = ex it is a gable roof along x, its ends closed `over` metres in.
 */
export function cap(k: Kit, L: Lod, y: number, ex: number, ez: number, ix: number, iz: number, rise: number, color = TILE, over = 0.7) {
  const nv = L === 2 ? 1 : L === 1 ? 2 : 4
  const gable = ix >= ex
  const flare = L === 2 || gable ? 0 : Math.min(0.9, ez * 0.12)
  const straw = color === THATCH ? THATCHED : 0
  const up = (v: number) => (L === 2 ? v : 0.66 * v + 0.34 * v * v) * rise
  for (const side of gable ? [0, 2] : [0, 1, 2, 3]) {
    const across = side % 2 === 0
    const s = side < 2 ? 1 : -1
    const [e0, e1, o0, o1] = across ? [ex, ix, ez, iz] : [ez, iz, ex, ix]
    const nu = flare ? (L === 0 ? 8 : 4) : 1
    const at = (u: number, v: number): [number, number, number] => {
      const a = u * (e0 + (e1 - e0) * v) * s
      const o = (o0 + (o1 - o0) * v) * s
      const h = y + up(v) + flare * u ** 4 * (1 - v) ** 2
      return across ? [a, h, o] : [o, h, -a]
    }
    const len = Math.hypot(o0 - o1, rise)
    const uv = (u: number, v: number): [number, number] => [straw + 200 + u * (e0 + (e1 - e0) * v), v * len]
    for (let i = 0; i < nu; i++) {
      const [u0, u1] = [(i / nu) * 2 - 1, ((i + 1) / nu) * 2 - 1]
      for (let j = 0; j < nv; j++) {
        const [v0, v1] = [j / nv, (j + 1) / nv]
        k.quad(at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1), color, 1, [uv(u0, v0), uv(u1, v0), uv(u1, v1), uv(u0, v1)])
      }
      if (L === 0) {
        const [a, b] = [at(u0, 0), at(u1, 0)]
        k.quad([a[0], a[1] - 0.28, a[2]], [b[0], b[1] - 0.28, b[2]], b, a, straw ? THATCH : TIMBER, 0.7)
      }
    }
  }
  if (gable) {
    for (const s of [-1, 1]) {
      const x = s * (ex - over)
      k.quad([x, y - 0.1, s * ez * 0.86], [x, y - 0.1, -s * ez * 0.86], [x, y + up(1) - 0.1, 0], [x, y + up(1) - 0.1, 0], straw ? '#9c8762' : PLASTER, 0.86)
      // the barge board along each gable
      if (L === 0) for (const z of [-1, 1]) k.beam([s * ex, y + 0.02, z * ez], [s * ex, y + rise, 0], 0.18, 0.4, straw ? THATCH : TIMBER, 0.8)
    }
  }
  if (iz === 0 && L < 2) {
    k.box(0, y + rise - 0.12, 0, ix * 2 + 0.1, straw ? 0.35 : 0.55, straw ? 0.9 : 0.42, straw ? THATCH : TILE, 0.72)
    if (L === 0 && !straw) for (const s of [-1, 1]) k.box(s * (ix - 0.2), y + rise + 0.3, 0, 0.5, 0.65, 0.42, TILE, 0.72, 0.08)
  }
}

type Hall = { w: number; d: number; h: number; rise: number; wall?: string; roof?: string; front?: 'doors' | 'shop' | 'plain'; base?: number; upper?: number; hip?: boolean; porch?: boolean }

/** One building: walls in bays between posts, doors and windows on the front, under its roof. */
function hall(k: Kit, L: Lod, x: number, z: number, turn: number, o: Hall) {
  k.place(x, z, turn)
  const { w, d, h, wall = PLASTER, front = 'doors', base = 0.35 } = o
  const post = wall === RED ? RED : TIMBER
  if (L < 2 || base > 1) k.box(0, 0, 0, w + 1, base, d + 1.2, STONE, 0.95)
  const storey = (y: number, w: number, d: number, h: number, front: Hall['front']) => {
    const [a, b] = [w / 2, d / 2]
    const foot = 0.8
    const sh: [number, number, number, number] = [foot, foot, 1, 1]
    k.quad([-a, y, b], [a, y, b], [a, y + h, b], [-a, y + h, b], wall, sh)
    k.quad([a, y, -b], [-a, y, -b], [-a, y + h, -b], [a, y + h, -b], wall, sh)
    k.quad([a, y, b], [a, y, -b], [a, y + h, -b], [a, y + h, b], wall, sh)
    k.quad([-a, y, -b], [-a, y, b], [-a, y + h, b], [-a, y + h, -b], wall, sh)
    if (L === 2 || front === 'plain') return
    const n = Math.max(3, Math.round(w / 3.1) | 1)
    const bw = w / n
    const face = (x0: number, x1: number, y0: number, y1: number, out: number, c: string, s = 1) => k.quad([x0, y + y0, b + out], [x1, y + y0, b + out], [x1, y + y1, b + out], [x0, y + y1, b + out], c, s)
    if (L === 1) {
      if (front === 'shop') face(-a + 0.3, a - 0.3, 0.2, h * 0.7, 0.06, DARK, 1.3)
      else for (let i = 0; i < n; i++) face(-a + i * bw + 0.35, -a + (i + 1) * bw - 0.35, i === n >> 1 ? 0.1 : h * 0.32, h * 0.78, 0.06, DARK, 1.6)
      return
    }
    for (let i = 0; i < n; i++) {
      const x0 = -a + i * bw + 0.16
      const x1 = x0 + bw - 0.32
      const mid = i === n >> 1
      if (front === 'shop') {
        // open to the street over a counter
        face(x0, x1, 0.05, h * 0.74, 0.03, DARK)
        if (!mid) k.box((x0 + x1) / 2, y, b + 0.35, x1 - x0, 0.95, 0.6, TIMBER, 1.25)
        continue
      }
      const y0 = mid ? 0.05 : h * 0.3
      face(x0, x1, y0, h * 0.8, 0.04, DARK, 1.2)
      const bars = Math.max(3, Math.round((x1 - x0) / 0.5))
      for (let j = 0; j <= bars; j++) {
        const c = x0 + ((x1 - x0) * j) / bars
        face(c - 0.05, c + 0.05, y0, h * 0.8, 0.08, post, 1.35)
      }
      face(x0, x1, h * 0.5, h * 0.54, 0.09, post, 1.35)
      if (mid) face(x0, x1, 0.05, h * 0.26, 0.07, post, 1.1)
    }
    for (let i = 0; i <= n; i++) for (const s of [1, -1]) k.box(-a + i * bw, y, s * b, 0.26, h, 0.26, post, 1.05)
    for (const s of [1, -1]) {
      k.box(0, y + h - 0.3, s * b, w + 0.3, 0.3, 0.3, post, 0.95)
      k.box(s * a, y + h - 0.3, 0, 0.3, 0.3, d, post, 0.95)
    }
  }
  const over = front === 'shop' ? 1.1 : 0.9
  storey(base, w, d, h, front)
  let y = base + h
  let [tw, td] = [w, d]
  if (o.upper) {
    ;[tw, td] = [w * 0.92, d * 0.84]
    cap(k, L, y - 0.1, w / 2 + 1.2, d / 2 + 1.2, tw / 2, td / 2, 1, o.roof)
    y += 0.7
    storey(y, tw, td, o.upper, front === 'plain' ? 'plain' : 'doors')
    y += o.upper
  }
  const [ex, ez] = [tw / 2 + over, td / 2 + over]
  if (o.hip) cap(k, L, y - 0.1, ex + 0.5, ez + 0.5, Math.max(0.5, tw / 2 - td * 0.32), 0, o.rise, o.roof)
  else cap(k, L, y - 0.15, ex, ez, ex, 0, o.rise, o.roof, over)
  if (o.porch && L < 2) {
    // a colonnade before the front, and steps up to it
    const n = Math.max(3, Math.round(w / 3.6) | 1)
    if (L === 0) for (let i = 0; i <= n; i++) k.post(-w / 2 + (i * w) / n, base, y - 0.1, d / 2 + over + 0.1, 0.24, RED, 1.2)
    k.box(0, 0, d / 2 + 0.6 + base * 0.6, w * 0.3, base * 0.6, base * 1.4, STONE, 1.05)
  }
  k.place()
}

/** A garden wall with its tiled coping, from (x0, z0) to (x1, z1) along x or z. */
function wall(k: Kit, L: Lod, x0: number, z0: number, x1: number, z1: number, h = 2.3) {
  const along = Math.abs(x1 - x0) > Math.abs(z1 - z0)
  const [cx, cz, len] = [(x0 + x1) / 2, (z0 + z1) / 2, Math.abs(along ? x1 - x0 : z1 - z0)]
  const put = (y: number, t: number, hh: number, c: string, s: number, b = 0) => k.box(cx, y, cz, along ? len : t, hh, along ? t : len, c, s, b)
  put(0, 0.4, h, PLASTER, 0.86)
  if (L < 2) put(h, 0.95, 0.4, TILE, 0.85, L ? 0 : 0.12)
}

/** A garden tree: a trunk and a few rounded masses of leaves. */
function tree(k: Kit, L: Lod, x: number, z: number, h: number, color = '#55693a') {
  if (L < 2) k.box(x, 0, z, 0.4, h * 0.5, 0.4, '#5a4a38', 0.8, 0.06)
  const blob = (bx: number, by: number, bz: number, r: number, s: number) => {
    const n = L === 0 ? 7 : L === 1 ? 5 : 4
    const m = L === 0 ? 4 : L === 1 ? 3 : 2
    const p = (i: number, j: number): [number, number, number] => {
      const [a, b] = [(i / n) * Math.PI * 2, (j / m) * Math.PI - Math.PI / 2]
      const q = r * (1 + 0.16 * Math.sin(i * 5.1 + j * 3.7 + bx) * Math.cos(b))
      return [bx + Math.cos(a) * Math.cos(b) * q, by + Math.sin(b) * q * 0.8, bz - Math.sin(a) * Math.cos(b) * q]
    }
    const tone = (j: number) => s * (0.6 + (0.55 * j) / m)
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) k.quad(p(i, j), p((i + 1) % n, j), p((i + 1) % n, j + 1), p(i, j + 1), color, [tone(j), tone(j), tone(j + 1), tone(j + 1)])
  }
  const r = h * 0.32
  blob(x, h * 0.66, z, r, 1)
  if (L < 2) {
    blob(x + r * 0.65, h * 0.54, z + r * 0.35, r * 0.66, 0.92)
    blob(x - r * 0.5, h * 0.58, z - r * 0.55, r * 0.7, 1.06)
  }
}

const floor = (k: Kit, x: number, z: number, w: number, d: number, y: number, c: string, s = 1) => k.quad([x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2], c, s)

/** Surfaces drawn by the material: 1 plaster over brick, 2 boards, 3 dressed stone, 4 woven matting. */
export const SKINS: Record<string, number> = {}
for (const c of [PLASTER, '#c4b08c', '#ddd4c2', '#ad9674', '#ab946d', '#a08a66', '#9c8762']) SKINS[c] = 1
for (const c of [TIMBER, RED, '#8f7152', '#86684a']) SKINS[c] = 2
SKINS[STONE] = 3

const WALLS = [PLASTER, PLASTER, '#c4b08c', '#ddd4c2', '#ad9674', '#8f7152']
const ROOFS = [TILE, TILE, '#686259', '#53575f', '#72675a']

/** One design of house plot: w metres across its front by d deep. */
type Plot = { w: number; d: number; make: (k: Kit, L: Lod) => void }

/** Repeatable random numbers; every design draws the same ones at each level of detail. */
function dice(seed: number) {
  let s = seed * 7919 + 17
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  r()
  r()
  return { r, in: (a: number, b: number) => a + (b - a) * r(), is: (p: number) => r() < p, of: <T,>(a: T[]) => a[Math.floor(r() * a.length)] }
}

/** A courtyard house: a main hall at the back, with or without wings, a street row, a second court, a garden. */
function courtyard(seed: number, w: number, d: number): Plot {
  return {
    w,
    d,
    make: (k, L) => {
      const q = dice(seed)
      const [a, b] = [w / 2, d / 2]
      const roof = q.of(ROOFS)
      const tone = q.of(WALLS)
      const look = () => ({ wall: q.is(0.7) ? tone : q.of(WALLS), roof: q.is(0.7) ? roof : q.of(ROOFS) })
      floor(k, 0, 0, w, d, 0.12, q.of(['#968b77', '#8b7a5e', '#a19882', '#877c62']))
      // the main hall
      const mw = Math.min(w - 2.5, w * q.in(0.58, 0.88))
      const md = q.in(6.2, 8.4)
      const mz = -b + md / 2 + q.in(0.9, 2)
      hall(k, L, q.in(-0.5, 0.5) * (w - mw - 2.5), mz, 0, { w: mw, d: md, h: q.in(3.4, 4.2), rise: q.in(2.7, 3.7), base: q.in(0.3, 0.9), upper: q.is(0.28) ? q.in(2.5, 3) : 0, ...look() })
      const top = mz + md / 2 + 1.6
      // the row on the street
      const fd = q.in(4, 5)
      const row = q.is(0.62)
      const gateX = q.of([-1, 1]) * (a - q.in(2.6, 5))
      const fw = Math.max(5, (w - 5) * q.in(0.45, 0.95))
      if (row) hall(k, L, -Math.sign(gateX) * (a - fw / 2 - 0.6), b - fd / 2 - 0.5, Math.PI, { w: fw, d: fd, h: q.in(2.6, 3.1), rise: q.in(1.8, 2.3), ...look() })
      const low = b - (row ? fd + 1.8 : 1)
      // the wings
      for (const s of [-1, 1]) {
        const there = q.is(0.74)
        const len = Math.min(15, (low - top) * q.in(0.55, 0.98))
        const deep = Math.min(w * 0.24, q.in(4, 5.6))
        const straw = q.is(0.14)
        const at = top + len / 2 + (low - top - len) * q.r()
        const o = { w: len, d: deep, h: q.in(2.5, 3.2), rise: q.in(1.9, 2.5), ...look(), ...(straw ? { roof: THATCH } : {}) }
        if (there && len > 4.5) hall(k, L, s * (a - deep / 2 - 0.9), at, (-s * Math.PI) / 2, o)
      }
      // a hall between two courts on the deep plots
      if (d > 36) hall(k, L, q.in(-1.5, 1.5), top + (low - top) * 0.5, 0, { w: w * 0.44, d: 5.6, h: 3.3, rise: 2.7, ...look() })
      const green = q.is(0.4)
      const gz = d > 36 ? top + (low - top) * 0.8 : (top + low) / 2
      const gw = w * q.in(0.2, 0.42)
      if (green) floor(k, 0, gz, gw, (low - top) * 0.36, 0.2, '#69703f')
      const trees = Math.floor(q.r() * 3.3)
      for (let i = 0; i < trees; i++) tree(k, L, q.in(-0.24, 0.24) * w, gz + q.in(-0.16, 0.16) * (low - top), q.in(4.5, 9), q.of(['#55693a', '#64733c', '#4a5f38']))
      // walls round it all, and the gate
      const h = q.in(1.9, 2.8)
      for (const s of [-1, 1]) wall(k, L, s * a, -b, s * a, b, h)
      wall(k, L, -a, -b, a, -b, h)
      wall(k, L, -a, b, gateX - 1.6, b, h)
      wall(k, L, gateX + 1.6, b, a, b, h)
      if (q.is(0.75)) hall(k, L, gateX, b - 0.4, 0, { w: 3.2, d: 2, h: 2.8, rise: 1.4, base: 0.2, roof })
    },
  }
}

/** Poorer lanes: small houses, tiled and thatched, crowded at odd angles. */
function crowd(seed: number, w: number, d: number): Plot {
  return {
    w,
    d,
    make: (k, L) => {
      const q = dice(seed)
      floor(k, 0, 0, w, d, 0.1, q.of(['#8b7a5e', '#85775c', '#7f7a56']))
      const nx = Math.max(1, Math.round(w / 11.5))
      const nz = Math.max(2, Math.round(d / 9.5))
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          const [cw, cd] = [w / nx, d / nz]
          const x = -w / 2 + (i + 0.5) * cw + q.in(-0.7, 0.7)
          const z = -d / 2 + (j + 0.5) * cd + q.in(-0.6, 0.6)
          const across = q.is(0.3)
          const straw = q.is(0.4)
          const o = { w: (across ? cd : cw) * q.in(0.62, 0.86), d: Math.min(6.4, (across ? cw : cd) * q.in(0.5, 0.66)), h: q.in(2.3, 3.1), rise: straw ? q.in(2.6, 3.4) : q.in(1.9, 2.8), wall: straw ? '#a08a66' : q.of(WALLS), roof: straw ? THATCH : q.of(ROOFS), base: 0.15 }
          const turn = (across ? Math.PI / 2 : 0) + q.of([0, Math.PI]) + q.in(-0.1, 0.1)
          const [skip, green] = [q.is(0.12), q.in(4.5, 8)]
          if (skip) tree(k, L, x, z, green)
          else hall(k, L, x, z, turn, o)
        }
    },
  }
}

/** Open ground inside the city: vegetable beds, an orchard, a shed. */
function garden(seed: number, w: number, d: number): Plot {
  return {
    w,
    d,
    make: (k, L) => {
      const q = dice(seed)
      floor(k, 0, 0, w, d, 0.1, q.of(['#77754a', '#6d7044']))
      const bw = w * q.in(0.4, 0.6)
      const beds = Math.floor(d / 3.6)
      for (let i = 0; i < beds; i++) {
        const c = q.of(['#5f7438', '#74793f', '#6a6a3c', '#7d7748'])
        if (L < 2) k.box(-w / 2 + bw / 2 + 1, 0.1, -d / 2 + 2.4 + i * 3.4, bw, 0.3, 2, c)
      }
      hall(k, L, w / 2 - 4.6, -d / 2 + 4, 0, { w: 7, d: 4.8, h: 2.4, rise: 2.5, wall: '#a08a66', roof: THATCH, base: 0.15 })
      const n = 3 + Math.floor(q.r() * 4)
      for (let i = 0; i < n; i++) tree(k, L, w * q.in(0.14, 0.44), d * q.in(-0.16, 0.44), q.in(5, 9.5), q.of(['#55693a', '#66753c', '#4a5f38']))
    },
  }
}

const SINGLES = 5
export const PLOTS: Plot[] = [
  ...([[17, 21], [20, 24], [24, 25], [22, 30], [27, 27], [30, 24], [26, 34], [32, 31], [19, 33], [29, 41], [34, 26], [24, 40], [36, 38]] as const).map(([w, d], i) => courtyard(i * 3 + 5, w, d)),
  ...([[24, 24], [33, 27], [21, 35]] as const).map(([w, d], i) => crowd(i * 5 + 3, w, d)),
  ...([[26, 24], [22, 34]] as const).map(([w, d], i) => garden(i * 5 + 11, w, d)),
]

/** The kind (for HouseField) of the design that best fits a piece of land w by d metres, by a random number 0..1; `green` for open ground. */
export function plotFor(w: number, d: number, pick: number, poor: number, green = false): number {
  let [best, at] = [Infinity, 0]
  PLOTS.forEach((p, i) => {
    const type = i < 13 ? 0 : i < 16 ? 1 : 2
    const chance = ((Math.sin((pick + i * 0.618) * 91.7) + 1) / 2) * 0.55
    const cost = Math.abs(Math.log(w / p.w)) * 2 + Math.abs(Math.log(d / p.d)) * 2 + chance + (type === 1 ? 0.25 - poor * 0.45 : type === 2 ? (green ? -9 : 0.27) : 0)
    if (cost < best) [best, at] = [cost, i]
  })
  return SINGLES + at
}
export const plotSize = (kind: number): [number, number] => [PLOTS[kind - SINGLES].w, PLOTS[kind - SINGLES].d]

/** Kinds as HouseKind (Houses.tsx): single houses 0-4, then the plots. */
const KINDS: ((k: Kit, L: Lod) => void)[] = [
  // 0 a gabled house of three bays
  (k, L) => hall(k, L, 0, 0, 0, { w: 10, d: 6.8, h: 3.4, rise: 3 }),
  // 1 a shop-house (樓): open to the street, living rooms above
  (k, L) => {
    hall(k, L, 0, 0, 0, { w: 8.6, d: 7.6, h: 3.3, rise: 2.5, upper: 2.7, front: 'shop' })
    if (L < 2) {
      k.beam([3.6, 1.4, 5.5], [3.6, 5.6, 5.5], 0.12, 0.12, TIMBER)
      k.box(3.6, 3.2, 5.62, 0.75, 2.2, 0.08, '#a5392b')
    }
  },
  // 2 a long timber hall: a warehouse, a granary
  (k, L) => hall(k, L, 0, 0, 0, { w: 17, d: 7.4, h: 3.8, rise: 2.8, wall: '#86684a' }),
  // 3 a thatched cottage (茅屋)
  (k, L) => hall(k, L, 0, 0, 0, { w: 8.6, d: 6, h: 2.7, rise: 3.5, wall: '#ab946d', roof: THATCH, base: 0.15 }),
  // 4 a temple or an official's hall: red walls, a hipped roof, on a plinth
  (k, L) => hall(k, L, 0, 0, 0, { w: 12, d: 8, h: 4.2, rise: 3.9, wall: RED, hip: true, base: 1.1, porch: true }),
  // and the plots
  ...PLOTS.map((p) => p.make),
]

const built: THREE.BufferGeometry[][] = []
/** Every kind at one level of detail, made once. */
export const buildingKinds = (L: Lod) =>
  (built[L] ??= KINDS.map((make) => {
    const k = new Kit(1, SKINS)
    make(k, L)
    return k.build(1 / HOUSE_M)
  }))

/** The prefecture's offices (衙署), filling a ward of w x d metres: gate, court with side ranges, main hall, rear hall. */
export function yamen(w: number, d: number): THREE.BufferGeometry {
  const k = new Kit(1, SKINS)
  const [a, b] = [w / 2 - 3, d / 2 - 3]
  floor(k, 0, 0, a * 2, b * 2, 0.2, '#857b68')
  floor(k, 0, b * 0.35, 9, b * 1.2, 0.3, '#a29782') // the axial way
  for (const s of [-1, 1]) {
    wall(k, 0, s * a, -b, s * a, b, 3.6)
    wall(k, 0, s * 13, b, s * a, b, 3.6)
  }
  wall(k, 0, -a, -b, a, -b, 3.6)
  hall(k, 0, 0, b, 0, { w: 25, d: 10, h: 5, rise: 4.6, wall: RED, hip: true, base: 1.2, porch: true })
  hall(k, 0, 0, -b * 0.12, 0, { w: 40, d: 17, h: 6, rise: 6.5, upper: 3.6, wall: RED, hip: true, base: 2.4, porch: true })
  hall(k, 0, 0, -b * 0.72, 0, { w: 30, d: 12, h: 4.6, rise: 5, wall: RED, hip: true, base: 1.2, porch: true })
  for (const s of [-1, 1]) {
    for (const z of [b * 0.55, b * 0.08]) hall(k, 0, s * a * 0.62, z, (-s * Math.PI) / 2, { w: Math.min(30, b * 0.42), d: 8.5, h: 4, rise: 3.6, base: 0.6 })
    hall(k, 0, s * a * 0.68, -b * 0.7, 0, { w: a * 0.42, d: 9, h: 3.8, rise: 3.6, base: 0.6 })
    for (const z of [0.8, 0.3, -0.35]) {
      tree(k, 0, s * a * 0.32, b * z, 9.5)
      tree(k, 0, s * a * 0.9, b * z - 6, 8, '#66753c')
    }
  }
  return k.build()
}

/** A temple ward with its pagoda (塔): eight sides, seven storeys, ~50 m to the finial; its halls on the axis. */
export function temple(w: number, d: number): THREE.BufferGeometry {
  const k = new Kit(1, SKINS)
  const [a, b] = [w / 2 - 3, d / 2 - 3]
  floor(k, 0, 0, a * 2, b * 2, 0.2, '#7f7760')
  for (const s of [-1, 1]) {
    wall(k, 0, s * a, -b, s * a, b, 3.2)
    wall(k, 0, s * 9, b, s * a, b, 3.2)
  }
  wall(k, 0, -a, -b, a, -b, 3.2)
  hall(k, 0, 0, b, 0, { w: 17, d: 8, h: 4.2, rise: 4, wall: RED, hip: true, base: 0.8, porch: true })
  hall(k, 0, 0, -b * 0.62, 0, { w: 30, d: 15, h: 5.6, rise: 6, wall: RED, hip: true, base: 1.8, porch: true })
  for (const s of [-1, 1]) {
    hall(k, 0, s * a * 0.7, -b * 0.2, (-s * Math.PI) / 2, { w: 24, d: 8, h: 3.8, rise: 3.4, base: 0.5 })
    for (const z of [0.75, 0.5, -0.9]) tree(k, 0, s * a * (0.45 + z * 0.2), b * z, 10)
  }
  const pz = b * 0.12
  const p = (i: number, r: number, y: number): [number, number, number] => {
    const t = ((i + 0.5) / 8) * Math.PI * 2
    return [Math.sin(t) * r, y, pz + Math.cos(t) * r]
  }
  const ring = (y0: number, r0: number, y1: number, r1: number, c: string, s0 = 1, s1 = s0, tiled = false) => {
    for (let i = 0; i < 8; i++) {
      const [e0, e1] = [r0 * 0.383, r1 * 0.383]
      const len = Math.hypot(r0 - r1, y1 - y0)
      k.quad(p(i, r0, y0), p(i + 1, r0, y0), p(i + 1, r1, y1), p(i, r1, y1), c, [s0, s0, s1, s1], tiled ? [[200 - e0, 0], [200 + e0, 0], [200 + e1, len], [200 - e1, len]] : undefined)
    }
  }
  ring(0, 11, 1.6, 10.6, STONE, 0.8, 1)
  ring(1.6, 10.6, 1.6, 0, STONE)
  let y = 1.6
  for (let f = 0; f < 7; f++) {
    const r = 6.8 - f * 0.55
    const h = f ? 4.3 - f * 0.12 : 6
    ring(y, r, y + h, r - 0.12, '#cfc3aa', 0.82, 0.95)
    for (let i = 0; i < 8; i++) {
      // posts at the corners; a door or a lattice window on each face by turns
      const [q, n] = [p(i, r + 0.05, y), p(i + 1, r + 0.05, y)]
      k.beam(q, [q[0], y + h, q[2]], 0.4, 0.4, RED)
      const mix = (t: number, yy: number, out = 1.012): [number, number, number] => [(q[0] + (n[0] - q[0]) * t) * out, yy, pz + (q[2] - pz + (n[2] - q[2]) * t) * out]
      const [t0, t1, y0] = (i + f) % 2 ? [0.32, 0.68, y + 0.3] : [0.26, 0.74, y + h * 0.36]
      k.quad(mix(t0, y0), mix(t1, y0), mix(t1, y + h * 0.72), mix(t0, y + h * 0.72), DARK)
      // balcony rail
      if (f) k.beam(p(i, r + 0.95, y + 0.95), p(i + 1, r + 0.95, y + 0.95), 0.12, 0.14, RED)
    }
    y += h
    ring(y - 0.5, r, y - 0.1, r + 2.1, TIMBER, 0.6, 0.8)
    ring(y - 0.1, r + 2.1, y + 0.45, r + 1, TILE, 1, 1, true)
    ring(y + 0.45, r + 1, y + 1.2, r - 0.5, TILE, 1, 1, true)
    if (f < 6) y += 0.9
  }
  ring(y + 1, 3.1, y + 3.6, 0.3, TILE, 1, 1, true)
  k.post(0, 0, 0, 0, 0, STONE)
  for (let i = 0; i < 6; i++) ring(y + 3.6 + i * 0.75, 0.95 - i * 0.13, y + 4.1 + i * 0.75, 0.9 - i * 0.13, '#a8874a')
  ring(y + 3.6, 0.25, y + 10, 0.05, '#a8874a')
  return k.build()
}

const shared: Partial<Record<Surface, THREE.MeshStandardMaterial>> = {}
/** What the material is for: things that stand still, boats lying at their moorings, vessels under way. */
type Surface = 'placed' | 'moored' | 'moving'
/** Random numbers to blur between: one fetch in place of four hashes. */
function noiseTexture() {
  const d = new Uint8Array(256 * 256)
  let s = 7
  for (let i = 0; i < d.length; i++) d[i] = ((s = (s * 16807) % 2147483647) >> 8) & 255
  const t = new THREE.DataTexture(d, 256, 256, THREE.RedFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}
const surface = (file: string) => {
  const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/${file}`)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/**
 * All of these share one material: vertex colours for what a thing is, photographs of tiles, brick and trodden
 * earth for its surface. The photographs average out to nothing from high up, so each surface also has
 * weathering a metre or more across (patched and mossy tiles, rain-stained plaster, worn yards) and every
 * building its own shade. Vessels under way leave out what is fixed to a place on the map; their sails draw.
 */
export function buildingMaterial(use: Surface = 'placed'): THREE.MeshStandardMaterial {
  const had = shared[use]
  if (had) return had
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide })
  m.defines = { ...m.defines, ...(use === 'moving' ? { SAILING: 1 } : { PLACED: 1 }), ...(use === 'moored' ? { MOORED: 1 } : {}) }
  const noise = noiseTexture()
  const [brick, tiles, earth] = ['brick_wall_02_diff_1k.jpg', 'ceramic_roof_01_diff_1k.jpg', 'street_city_diff_1k.jpg'].map(surface)
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = uWind
    sh.uniforms.uNoise = { value: noise }
    sh.uniforms.uBrick = { value: brick }
    sh.uniforms.uTiles = { value: tiles }
    sh.uniforms.uEarth = { value: earth }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vRoof;
varying vec3 vPlace; // metres on the map, and how far the face looks up
varying vec2 vOwn; // this building's own two random numbers
${WIND}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vRoof = uv;
vPlace = vec3(0.0);
vOwn = vec2(0.5);
#ifdef SAILING
  // sails (surface 5) fill and slacken
  if (uv.x < -4500.0) transformed.x += (uv.x + 5000.0) * 0.0035 * sin(uWind.z * 1.7 + uv.y * 0.35 + instanceMatrix[3].x * 5.0);
#endif
#ifdef MOORED
  // rising and rolling at the quay
  float ph = uWind.z * 1.2 + dot(instanceMatrix[3].xz, vec2(37.0, 23.0));
  transformed.y += 0.0010 * sin(ph) + transformed.x * 0.045 * sin(ph * 0.8 + 1.0) + transformed.z * 0.012 * sin(ph * 0.6);
#endif
#ifdef PLACED
  vec4 at = vec4(position, 1.0);
  vec2 home = modelMatrix[3].xz;
  #ifdef USE_INSTANCING
    at = instanceMatrix * at;
    home += instanceMatrix[3].xz;
  #endif
  vPlace = vec3((modelMatrix * at).xz * 100.0, normal.y);
  vOwn = fract(sin(vec2(dot(home, vec2(12.9898, 78.233)), dot(home, vec2(39.346, 11.135)))) * 4375.85);
#endif`)
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vRoof;
varying vec3 vPlace;
varying vec2 vOwn;
uniform sampler2D uBrick;
uniform sampler2D uTiles;
uniform sampler2D uEarth;
float bHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
uniform sampler2D uNoise;
float bNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  return textureLod(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0, 0.0).r;
}
float bLum(vec3 c) { return dot(c, vec3(0.333)); }`).replace(
      '#include <color_fragment>',
      `#include <color_fragment>
{
  vec2 fw = fwidth(vRoof);
  float skin = floor(-vRoof.x / 1000.0 + 0.5);
  vec2 own = floor(vOwn * 90.0); // shifts every pattern, so no two buildings wear alike
  if (skin > 0.5) {
    // walls, boards, stone, matting: coordinates in metres, height up the wall in y
    vec2 w = vec2(vRoof.x + skin * 1000.0, vRoof.y);
    vec2 g = w + own;
    float px = max(fw.x, fw.y);
    float fine = 1.0 - smoothstep(0.05, 0.22, px);
    float broad = bNoise(g * 0.42 + 3.7) * 0.65 + bNoise(g * 1.3) * 0.35;
    if (skin < 1.5) {
      vec3 brick = texture2D(uBrick, w / 2.6).rgb;
      brick = vec3(0.30, 0.275, 0.245) * (0.45 + 1.15 * bLum(brick) / 0.42);
      // plaster stained in patches and streaked by rain, worn off to the brick at the foot and here and there
      float streak = bNoise(vec2(g.x * 2.6, w.y * 0.22));
      diffuseColor.rgb *= mix(vec3(0.80, 0.77, 0.72), vec3(1.0, 0.98, 0.95), vOwn.x);
      diffuseColor.rgb *= (0.62 + 0.56 * broad) * mix(0.74, 1.12, streak);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.67, 0.56), 1.0 - smoothstep(0.3, 2.0, w.y + broad * 0.8));
      float bare = max(1.0 - smoothstep(0.55, 0.72, w.y + (bNoise(g * vec2(1.1, 0.7)) - 0.5) * 0.9), smoothstep(0.66, 0.73, bNoise(g * 0.75 + 11.0)) * step(w.y, 2.9));
      diffuseColor.rgb = mix(diffuseColor.rgb, brick, bare * 0.85);
    } else if (skin < 2.5) {
      float board = floor(w.x / 0.3);
      float seam = smoothstep(0.0, 0.09, abs(fract(w.x / 0.3) - 0.5) * -1.0 + 0.5);
      float grain = bNoise(vec2(w.x * 26.0, w.y * 1.4 + board * 3.0));
      diffuseColor.rgb *= mix(1.0, (0.8 + 0.4 * bHash(vec2(board, 2.0))) * mix(0.55, 1.0, seam) * (0.82 + 0.36 * grain), fine);
      diffuseColor.rgb *= 0.78 + 0.44 * broad;
    } else if (skin < 3.5) {
      vec3 s = texture2D(uBrick, w / 4.2).rgb;
      diffuseColor.rgb *= mix(1.0, 0.5 + 1.2 * bLum(s), 0.85) * (0.8 + 0.4 * broad);
    } else {
      vec2 c = w / 0.24;
      float weave = mix(sin(6.2832 * c.x), sin(6.2832 * c.y), step(0.5, fract((floor(c.x) + floor(c.y)) * 0.5)));
      diffuseColor.rgb *= (1.0 + 0.16 * weave * fine) * (0.82 + 0.34 * broad);
    }
  } else if (vRoof.x > 600.0) {
    // straw: stalks down the slope, bleached and rotted in patches, thinner towards the eaves
    vec2 g = vRoof + own;
    float s = bHash(vec2(floor(vRoof.x * 9.0), floor(vRoof.y * 1.3)));
    diffuseColor.rgb *= mix(1.0, 0.68 + 0.6 * s, 1.0 - smoothstep(0.04, 0.16, fw.x));
    float worn = bNoise(g * vec2(1.5, 0.45)) * 0.6 + bNoise(g * 0.5) * 0.4;
    diffuseColor.rgb *= mix(vec3(0.60, 0.60, 0.56), vec3(1.22, 1.17, 1.08), worn) * (0.86 + 0.28 * vOwn.x);
  } else if (vRoof.x > 100.0) {
    // a photograph of old tiles (its ridge strip left out), twenty columns and twelve courses to a repeat
    vec2 g = vRoof + own;
    vec2 q = g / vec2(8.4, 6.6);
    vec2 cut = vec2(q.x, 0.03 + fract(q.y) * 0.90);
    vec2 k = vec2(1.0, 0.90);
    float photo = bLum(textureGrad(uTiles, cut, dFdx(q) * k, dFdy(q) * k).rgb) / 0.52;
    diffuseColor.rgb *= mix(1.0, photo, 0.9);
    // the half-round cover tiles stand proud in rows down the slope
    float row = 0.5 + 0.5 * cos(6.2832 * vRoof.x / 0.42);
    diffuseColor.rgb *= mix(1.0, 0.62 + 0.72 * row, 1.0 - smoothstep(0.3, 0.9, fw.x / 0.42));
    // from farther off the rows read in bundles, no two bundles alike
    float far = smoothstep(0.35, 0.9, fw.x / 0.42) * (1.0 - smoothstep(0.5, 1.1, fw.x / 1.26));
    diffuseColor.rgb *= 1.0 + far * (0.30 * cos(6.2832 * vRoof.x / 1.26) + 0.24 * (bHash(vec2(floor(g.x / 1.26), 5.0)) - 0.5));
    // rain streaks down the slope, patches relaid in newer tiles, moss from the eaves up and in the damp places
    float streak = bNoise(vec2(g.x * 1.1, g.y * 0.22));
    float broad = bNoise(g * 0.33 + 5.0) * 0.6 + bNoise(g * 0.9) * 0.4;
    diffuseColor.rgb *= (0.62 + 0.62 * streak) * (0.80 + 0.40 * broad);
    vec2 bay = floor(g / vec2(2.6, 1.9));
    float relaid = step(0.86, bHash(bay + 3.0));
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.42, 1.34, 1.24), relaid * 0.7);
    float moss = smoothstep(0.58, 0.95, bNoise(g * vec2(0.8, 0.45) + 21.0) + 0.3 * (1.0 - smoothstep(0.0, 3.0, vRoof.y)));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.098, 0.100, 0.070) * (0.6 + 0.8 * photo), moss * 0.42);
    // each roof its own clay and age: blue-grey to brown-grey
    diffuseColor.rgb *= mix(vec3(0.86, 0.92, 1.02), vec3(1.20, 1.06, 0.90), vOwn.x) * (0.80 + 0.42 * vOwn.y);
  }
#ifdef PLACED
  else if (vPlace.z > 0.9) {
    // yards and plots: trodden earth and old paving, worn pale where people walk, dark where water stands
    vec2 g = vPlace.xy;
    float photo = bLum(texture2D(uEarth, g / 7.0).rgb) / bLum(textureLod(uEarth, vec2(0.5), 10.0).rgb);
    float broad = bNoise(g * 0.16) * 0.5 + bNoise(g * 0.42 + 9.0) * 0.5;
    diffuseColor.rgb *= mix(1.0, photo, 0.9) * mix(vec3(0.62, 0.59, 0.53), vec3(1.26, 1.24, 1.18), broad);
  }
#endif
}`,
    )
  }
  return (shared[use] = m)
}
