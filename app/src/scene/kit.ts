import * as THREE from 'three'

type V3 = [number, number, number]

/**
 * A small modelling kit for buildings made in code: flat-shaded quads, boxes and beams gathered into one
 * geometry, each part in its own colour. Work in metres; `build` scales to map units (1 unit = 100 m).
 */
export class Kit {
  private pos: number[] = []
  private nor: number[] = []
  private col: number[] = []
  private uv: number[] = []
  private c = new THREE.Color()
  private seed = 1

  /** Metres of texture per repeat, for parts drawn with a masonry map. */
  private tile: number
  /** Which surface a colour stands for (buildingMaterial draws it); marked in the texture coordinates. */
  private skins?: Record<string, number>
  constructor(tile = 5, skins?: Record<string, number>) {
    this.tile = tile
    this.skins = skins
  }

  /** A repeatable random number, 0..1. */
  rand() {
    this.seed = (this.seed * 16807) % 2147483647
    return this.seed / 2147483647
  }

  private ox = 0
  private oz = 0
  private oy = 0
  private cs = 1
  private sn = 0
  /** Everything after this is set down at (x, z), turned about the upright, y up; no arguments: back to the middle. */
  place(x = 0, z = 0, turn = 0, y = 0) {
    this.oy = y
    this.ox = x
    this.oz = z
    this.cs = Math.cos(turn)
    this.sn = Math.sin(turn)
  }

  /** Corners in order round the face, anticlockwise seen from outside. `shade` darkens (< 1) or lightens; an array shades each corner. */
  quad(a: V3, b: V3, c: V3, d: V3, color: string, shade: number | [number, number, number, number] = 1, uvs?: [number, number][]) {
    const flat = [a, b, c, a, c, d] // before it is set down, so patterns follow the building
    const face = cross([c[0] - a[0], c[1] - a[1], c[2] - a[2]], [d[0] - b[0], d[1] - b[1], d[2] - b[2]]).map(Math.abs)
    const skin = (this.skins?.[color] ?? 0) * 1000
    if (this.ox || this.oz || this.oy || this.sn) {
      const put = (p: V3): V3 => [this.ox + p[0] * this.cs + p[2] * this.sn, p[1] + this.oy, this.oz - p[0] * this.sn + p[2] * this.cs]
      ;[a, b, c, d] = [put(a), put(b), put(c), put(d)]
    }
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const w: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    // the diagonal and whichever side is not degenerate
    let n = cross(u, w)
    if (Math.hypot(...n) < 1e-9) n = cross(w, v)
    const l = Math.hypot(...n) || 1
    this.c.set(color)
    const pts = [a, b, c, a, c, d]
    const sh = typeof shade === 'number' ? [shade, shade, shade, shade] : shade
    const s6 = [sh[0], sh[1], sh[2], sh[0], sh[2], sh[3]]
    const [ax, ay, az] = face
    pts.forEach((p, i) => {
      this.pos.push(...p)
      this.nor.push(n[0] / l, n[1] / l, n[2] / l)
      this.col.push(this.c.r * s6[i], this.c.g * s6[i], this.c.b * s6[i])
      if (uvs) this.uv.push(...uvs[[0, 1, 2, 0, 2, 3][i]])
      else {
        const t = flat[i]
        if (ay > ax && ay > az) this.uv.push(t[0] / this.tile - skin, t[2] / this.tile)
        else if (ax > az) this.uv.push(t[2] / this.tile - skin, t[1] / this.tile)
        else this.uv.push(t[0] / this.tile - skin, t[1] / this.tile)
      }
    })
  }

  /** Eight corners: 0-3 the bottom ring, 4-7 the top ring, both anticlockwise from above. */
  hexa(p: V3[], color: string, shade = 1, foot = 1) {
    const [a, b, c, d, e, f, g, h] = p
    this.quad(e, f, g, h, color, shade)
    this.quad(d, c, b, a, color, shade * foot * 0.7)
    for (const [i, j, k, l] of [[a, b, f, e], [b, c, g, f], [c, d, h, g], [d, a, e, h]]) this.quad(i, j, k, l, color, [shade * foot, shade * foot, shade, shade])
  }

  /** A box standing on y; `batter` leans every side in by so many metres at the top. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, shade = 1, batter = 0) {
    const [a, b] = [w / 2, d / 2]
    const [c, e] = [a - batter, b - batter]
    this.hexa(
      [[x - a, y, z + b], [x + a, y, z + b], [x + a, y, z - b], [x - a, y, z - b], [x - c, y + h, z + e], [x + c, y + h, z + e], [x + c, y + h, z - e], [x - c, y + h, z - e]],
      color,
      shade,
    )
  }

  /** A squared timber from a to b, w wide and h deep. */
  beam(a: V3, b: V3, w: number, h: number, color: string, shade = 1) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0))
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
    side.normalize()
    const up = new THREE.Vector3().crossVectors(side, dir).multiplyScalar(h / 2)
    side.multiplyScalar(w / 2)
    const at = (p: V3, s: number, u: number): V3 => [p[0] + side.x * s + up.x * u, p[1] + side.y * s + up.y * u, p[2] + side.z * s + up.z * u]
    // bottom ring a-left, a-right, b-right, b-left
    this.hexa([at(a, -1, -1), at(a, 1, -1), at(b, 1, -1), at(b, -1, -1), at(a, -1, 1), at(a, 1, 1), at(b, 1, 1), at(b, -1, 1)], color, shade)
  }

  /** A round post (seven sides), tapering a little. */
  post(x: number, y0: number, y1: number, z: number, r: number, color: string, shade = 1) {
    const n = 7
    for (let i = 0; i < n; i++) {
      const [p, q] = [(i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2]
      const s = shade * (0.88 + 0.12 * Math.cos(p))
      this.quad([x + Math.cos(q) * r, y0, z + Math.sin(q) * r], [x + Math.cos(p) * r, y0, z + Math.sin(p) * r], [x + Math.cos(p) * r * 0.9, y1, z + Math.sin(p) * r * 0.9], [x + Math.cos(q) * r * 0.9, y1, z + Math.sin(q) * r * 0.9], color, s)
    }
  }

  /**
   * A tiled roof over a rectangle: from the eaves (half sizes ex, ez at height y) in and up to an inner
   * rectangle (ix, iz) `rise` higher (iz = 0 for a ridge), with the hollow curve and upturned corners of a
   * Chinese roof, ribbed with rows of tiles, over a dark fascia.
   */
  roof(y: number, ex: number, ez: number, ix: number, iz: number, rise: number, color: string, flare = 0.9, edge = '#5a2b20') {
    const nv = 6
    const faces: ((u: number, v: number) => V3)[] = []
    const at = (x0: number, z0: number, x1: number, z1: number, u: number, v: number): V3 => {
      const lift = flare * Math.abs(u) ** 4 * (1 - v) ** 2
      return [x0 + (x1 - x0) * v, y + rise * (0.62 * v + 0.38 * v * v * v) + lift, z0 + (z1 - z0) * v]
    }
    faces.push((u, v) => at(u * ex, ez, u * ix, iz, u, v))
    faces.push((u, v) => at(ex, -u * ez, ix, -u * iz, u, v))
    faces.push((u, v) => at(-u * ex, -ez, -u * ix, -iz, u, v))
    faces.push((u, v) => at(-ex, u * ez, -ix, u * iz, u, v))
    faces.forEach((f, k) => {
      const nu = Math.round(((k % 2 ? ez : ex) * 2) / 0.5) * 2
      for (let i = 0; i < nu; i++) {
        const [u0, u1] = [(i / nu) * 2 - 1, ((i + 1) / nu) * 2 - 1]
        // every other strip a raised row of cover tiles
        const rib = i % 2 ? 0.13 : 0
        const up = (p: V3): V3 => [p[0], p[1] + rib, p[2]]
        const tone = (i % 2 ? 1.22 : 0.62) * (0.92 + 0.16 * this.rand())
        for (let j = 0; j < nv; j++) {
          const [v0, v1] = [j / nv, (j + 1) / nv]
          this.quad(up(f(u0, v0)), up(f(u1, v0)), up(f(u1, v1)), up(f(u0, v1)), color, tone)
        }
        // eave: fascia board, then the soffit back to the wall
        const [a, b] = [f(u0, 0), f(u1, 0)]
        this.quad([a[0], a[1] - 0.35, a[2]], [b[0], b[1] - 0.35, b[2]], up(b), up(a), edge)
        const [p, q] = [f(u0, 0.45), f(u1, 0.45)]
        this.quad([q[0], a[1] - 0.3, q[2]], [b[0], b[1] - 0.35, b[2]], [a[0], a[1] - 0.35, a[2]], [p[0], a[1] - 0.3, p[2]], edge, 0.5)
      }
    })
    // hips, and the ridge with its end ornaments
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        for (let j = 0; j < nv; j++) {
          const p = at(sx * ex, sz * ez, sx * ix, sz * iz, 1, j / nv)
          const q = at(sx * ex, sz * ez, sx * ix, sz * iz, 1, (j + 1) / nv)
          this.beam([p[0], p[1] + 0.2, p[2]], [q[0], q[1] + 0.2, q[2]], 0.4, 0.45, color, 0.85)
        }
    if (iz === 0) {
      this.box(0, y + rise - 0.1, 0, ix * 2 + 0.4, 0.75, 0.5, color, 0.8)
      for (const s of [-1, 1]) {
        this.box(s * ix, y + rise + 0.3, 0, 0.8, 1.1, 0.5, color, 0.95, 0.1)
        this.beam([s * ix, y + rise + 1.3, 0], [s * (ix - 0.8), y + rise + 1.9, 0], 0.35, 0.45, color, 0.95)
      }
    }
  }

  build(scale = 0.01): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos.map((v) => v * scale), 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    return g
  }
}

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

const TIMBER = '#6b5c4c'
const PLANK = '#8d7d69'
const RED = '#7d3526'
const STONE = '#a39c8f'
const TILE = '#4d5156'

/** Coursed stone blocks filling a box, each block a shade apart. */
function blocks(k: Kit, x: number, y: number, z: number, w: number, h: number, d: number) {
  const rows = Math.max(1, Math.round(h / 0.8))
  const cols = Math.max(1, Math.round(w / 1.6))
  const deep = Math.max(1, Math.round(d / 1.6))
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      for (let q = 0; q < deep; q++) {
        if (r < rows - 1 && c > 0 && c < cols - 1 && q > 0 && q < deep - 1) continue // hidden inside
        k.box(x - w / 2 + ((c + 0.5) * w) / cols, y + (r * h) / rows, z - d / 2 + ((q + 0.5) * d) / deep, w / cols - 0.05, h / rows - 0.04, d / deep - 0.05, STONE, 0.82 + 0.3 * k.rand())
      }
}

/**
 * The timber bridge over a city moat, in metres along +z from the city bank: `y0`, `y1` the banks and `wl`
 * the water, all relative to the origin. A plank deck on stringers over bents of raking piles, a slight
 * camber, railed sides, stone abutments, and at the city end a lifting leaf (吊橋) hung by chains from a
 * tiled frame.
 */
export function moatBridge(len: number, y0: number, y1: number, wl: number): THREE.BufferGeometry {
  const k = new Kit()
  const W = 8
  const half = W / 2
  const camber = Math.min(2.6, len * 0.02)
  const yAt = (z: number) => {
    const t = Math.min(1, Math.max(0, z / len))
    return y0 + 0.35 + (y1 - y0) * t + camber * 4 * t * (1 - t)
  }
  const LEAF = Math.min(16, len * 0.3)
  // deck planks, laid across, no two alike
  const pitch = 0.62
  const n = Math.round(len / pitch)
  for (let i = 0; i < n; i++) {
    const z = ((i + 0.5) * len) / n
    const over = (k.rand() - 0.5) * 0.25
    const y = yAt(z) + (k.rand() - 0.5) * 0.05
    k.beam([-half - 0.25 + over, y, z], [half + 0.25 + over, y, z], pitch - 0.07, 0.18, PLANK, (z < LEAF ? 0.86 : 1) * (0.76 + 0.4 * k.rand()))
  }
  // stringers, kerbs and rails follow the camber bay by bay
  const bays = Math.max(2, Math.round(len / 9))
  const bay = len / bays
  const run = (x: number, dy: number, w: number, h: number, c: string, z0 = 0, s = 1) => {
    const m = Math.max(1, Math.round((len - z0) / bay))
    for (let i = 0; i < m; i++) {
      const a = z0 + ((len - z0) * i) / m
      const b = z0 + ((len - z0) * (i + 1)) / m
      k.beam([x, yAt(a) + dy, a], [x, yAt(b) + dy, b], w, h, c, s)
    }
  }
  for (const x of [-3.2, -1.1, 1.1, 3.2]) run(x, -0.36, 0.4, 0.5, TIMBER, 0, 0.8)
  for (const s of [-1, 1]) {
    run(s * half, 0.22, 0.28, 0.26, TIMBER)
    run(s * half, 1.35, 0.17, 0.2, RED, LEAF)
    run(s * half, 0.8, 0.12, 0.14, RED, LEAF, 0.85)
    const posts = Math.round((len - LEAF) / 3)
    for (let i = 0; i <= posts; i++) {
      const z = LEAF + ((len - LEAF) * i) / posts
      const y = yAt(z)
      k.box(s * half, y, z, 0.26, 1.65, 0.26, RED, 0.9)
      k.box(s * half, y + 1.65, z, 0.4, 0.22, 0.4, RED, 1.25)
    }
  }
  // bents: four piles, the outer pair raking, a cap beam, crossed braces, and a waling at the waterline
  for (let i = 1; i < bays; i++) {
    const z = i * bay
    const top = yAt(z) - 0.62
    const foot = wl - 7
    const rake = (y: number) => ((top - y) / 12) * 1.1
    k.beam([-half - 0.7, top - 0.25, z], [half + 0.7, top - 0.25, z], 0.55, 0.55, TIMBER, 0.95)
    for (const x of [-1.2, 1.2]) k.post(x, foot, top - 0.5, z, 0.3, TIMBER, 0.85)
    for (const s of [-1, 1]) k.beam([s * (3.4 + rake(foot)), foot, z], [s * 3.4, top - 0.5, z], 0.55, 0.55, TIMBER, 0.85)
    const low = wl + 0.5
    k.beam([-3.4 - rake(low), low, z + 0.32], [3.4, top - 0.8, z + 0.32], 0.16, 0.3, TIMBER, 0.75)
    k.beam([3.4 + rake(low), low, z - 0.32], [-3.4, top - 0.8, z - 0.32], 0.16, 0.3, TIMBER, 0.75)
    k.beam([-3.9 - rake(low), low, z], [3.9 + rake(low), low, z], 0.35, 0.35, TIMBER, 0.7)
  }
  // abutments: stone, stepped wider than the deck, with a paved approach meeting the road
  for (const [z, y, s] of [[0, y0, -1], [len, y1, 1]] as const) {
    blocks(k, 0, wl - 3, z - s * 1.5, W + 3, y - wl + 3.1, 5)
    for (const sx of [-1, 1]) {
      blocks(k, sx * (half + 1), y, z + s * 0.4, 0.9, 1.5, 3.6)
      k.box(sx * (half + 1), y + 1.5, z + s * 0.4, 1.2, 0.3, 3.9, STONE, 1.1)
    }
    for (let i = 0; i < 6; i++) k.box(0, y - 0.6, z + s * (1.4 + i * 1.3), W + 1.2 - i * 0.2, 0.86 - i * 0.05, 1.22, STONE, 0.85 + 0.25 * k.rand())
  }
  // the lifting frame on the city bank, its chains down to the end of the leaf
  const fy = y0 + 0.3
  for (const s of [-1, 1]) {
    k.post(s * (half + 0.75), fy, fy + 9, 0.2, 0.42, RED)
    k.beam([s * (half + 0.75), fy + 5, 0.2], [s * (half + 0.75), fy, -4.5], 0.35, 0.35, RED, 0.8)
    const [a, b]: V3[] = [[s * (half + 0.4), fy + 8.3, 0.5], [s * (half + 0.1), yAt(LEAF) + 0.5, LEAF - 0.4]]
    k.beam(a, b, 0.13, 0.13, '#2d2b29')
    // the windlass
    k.post(s * (half + 1.9), fy, fy + 1.6, -2.4, 0.5, TIMBER, 0.9)
  }
  k.beam([-half - 1.5, fy + 8.6, 0.2], [half + 1.5, fy + 8.6, 0.2], 0.5, 0.7, RED)
  k.beam([-half - 0.75, fy + 7.5, 0.2], [half + 0.75, fy + 7.5, 0.2], 0.3, 0.45, RED, 0.85)
  k.roof(fy + 9.2, half + 2.2, 1.6, half + 0.4, 0, 1.3, TILE, 0.5)
  return k.build()
}

export type GateSpec = { /** Masonry base: width across the wall, depth, height. */ w: number; d: number; h: number; /** Passage width at the ground and its height. */ open: number; openH: number; /** Storeys of the tower on top. */ storeys: 1 | 2; /** The tower's lower hall, wide by deep. */ hall: [number, number] }
/** The main gatehouse, and the smaller one on a barbican's outer gate. Proportions after Han-Song city gates. */
export const MAIN_GATE: GateSpec = { w: 35, d: 17, h: 11, open: 7.4, openH: 7, storeys: 2, hall: [20, 10.5] }
export const OUTER_GATE: GateSpec = { w: 19, d: 11, h: 11, open: 6, openH: 6, storeys: 1, hall: [12, 6.6] }

/** One storey of a timber hall: posts, plastered bays, lattice windows, and an open gallery of columns round it. */
function hall(k: Kit, y: number, w: number, d: number, h: number, gallery: number) {
  k.box(0, y, 0, w, h, d, '#6d3024', 0.9)
  const side = (len: number, off: number, turn: boolean) => {
    const n = Math.max(3, Math.round(len / 2.7) | 1)
    for (const s of [-1, 1])
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + ((i + 0.5) * len) / n
        const bw = len / n
        const put = (o: number, y0: number, wide: number, tall: number, out: number, color: string, shade = 1) => (turn ? k.box(s * (off + out / 2 - 0.05), y0, c + o, out + 0.1, tall, wide, color, shade) : k.box(c + o, y0, s * (off + out / 2 - 0.05), wide, tall, out + 0.1, color, shade))
        put(0, y + h * 0.3, bw * 0.72, h * 0.42, 0.1, '#33241c') // lattice shutters
        for (const o of [-0.24, 0, 0.24]) put(o * bw, y + h * 0.3, 0.09, h * 0.42, 0.16, RED, 1.2)
        put(0, y + 0.1, bw * 0.8, h * 0.18, 0.1, '#b7a88d', 0.95) // plastered panel
        put(0, y + h * 0.78, bw * 0.86, h * 0.1, 0.1, '#b7a88d', 0.8)
        put(-bw / 2, y, 0.34, h, 0.24, RED)
      }
  }
  side(w, d / 2, false)
  side(d, w / 2, true)
  if (!gallery) return
  const [gx, gz] = [w / 2 + gallery, d / 2 + gallery]
  const nx = Math.round((gx * 2) / 3.4)
  const nz = Math.round((gz * 2) / 3.4)
  const cols: [number, number][] = []
  for (let i = 0; i <= nx; i++) for (const s of [-1, 1]) cols.push([-gx + (i * gx * 2) / nx, s * gz])
  for (let i = 1; i < nz; i++) for (const s of [-1, 1]) cols.push([s * gx, -gz + (i * gz * 2) / nz])
  for (const [x, z] of cols) {
    k.box(x, y, z, 0.7, 0.2, 0.7, STONE)
    k.post(x, y + 0.2, y + h, z, 0.21, RED, 1.15)
    k.box(x, y + h - 0.45, z, 0.95, 0.45, 0.95, '#8a5a3a', 1, -0.2) // bracket set
  }
  for (const s of [-1, 1]) {
    k.beam([-gx, y + h - 0.55, s * gz], [gx, y + h - 0.55, s * gz], 0.24, 0.42, '#7a4a30')
    k.beam([s * gx, y + h - 0.55, -gz], [s * gx, y + h - 0.55, gz], 0.24, 0.42, '#7a4a30')
    k.beam([-gx, y + 0.95, s * gz], [gx, y + 0.95, s * gz], 0.12, 0.14, RED)
    k.beam([s * gx, y + 0.95, -gz], [s * gx, y + 0.95, gz], 0.12, 0.14, RED)
  }
}

/**
 * A city gate (城門), in metres: a battered masonry base standing proud of the wall, a tapering timber-lined
 * passage with its doors open, battlements, and a tower (城樓) of one or two storeys under curved tile roofs.
 * The country lies towards -z. Masonry (drawn with the wall's own stone) and timber come as two geometries.
 */
export function cityGate(g: GateSpec): { stone: THREE.BufferGeometry; timber: THREE.BufferGeometry } {
  const s = new Kit(5)
  const k = new Kit()
  const B = 0.075 // batter
  const white = '#ffffff'
  const X = (y: number) => g.w / 2 - y * B
  const Z = (y: number) => g.d / 2 - y * B
  const o0 = g.open / 2
  const o1 = o0 * 0.74
  const FOOT = -4 // sunk into the ground, for sites that are not level
  for (const f of [-1, 1]) {
    // a face with the passage cut out of it (f = 1 towards the city, -1 the country)
    const p = (x: number, y: number): V3 => [x * f, y, f * Z(y)]
    const q = (a: V3, b: V3, c: V3, d: V3, sh: number | [number, number, number, number]) => s.quad(a, b, c, d, white, sh)
    const dark = 0.72
    q(p(-X(FOOT), FOOT), p(-o0, FOOT), p(-o1, g.openH), p(-X(g.openH), g.openH), [dark, dark, 1, 1])
    q(p(o0, FOOT), p(X(FOOT), FOOT), p(X(g.openH), g.openH), p(o1, g.openH), [dark, dark, 1, 1])
    q(p(-X(g.openH), g.openH), p(X(g.openH), g.openH), p(X(g.h), g.h), p(-X(g.h), g.h), 1)
    // the sides
    s.quad([f * X(FOOT), FOOT, f * Z(FOOT)], [f * X(FOOT), FOOT, -f * Z(FOOT)], [f * X(g.h), g.h, -f * Z(g.h)], [f * X(g.h), g.h, f * Z(g.h)], white, [dark, dark, 1, 1])
    // the passage: walls and the timber lining's posts
    const zi = Z(0)
    s.quad([f * o0, 0, zi * f], [f * o1, g.openH, zi * f], [f * o1, g.openH, -zi * f], [f * o0, 0, -zi * f], '#6f675c', 0.5)
    for (let z = -Z(0) + 0.3; z < Z(0); z += 2.6) k.beam([f * (o0 - 0.15), 0, z], [f * (o1 - 0.15), g.openH, z], 0.4, 0.4, TIMBER, Math.abs(z) > Z(0) - 2 ? 0.9 : 0.4)
    // the opening's frame and lintel, and a name board
    k.beam([-o1 - 0.7, g.openH + 0.15, f * (Z(g.openH) + 0.05)], [o1 + 0.7, g.openH + 0.15, f * (Z(g.openH) + 0.05)], 0.5, 0.6, TIMBER, 0.9)
    k.box(0, g.openH + 1.1, f * (Z(g.openH + 2) + 0.12), 4.2, 1.7, 0.3, '#4a2018')
    k.box(0, g.openH + 1.35, f * (Z(g.openH + 2) + 0.3), 3.6, 1.2, 0.08, '#c9a656', 0.8)
    // battlements: a parapet with merlons on every side
    const rail = (a: number, along: 'x' | 'z') => {
      const len = (along === 'x' ? X(g.h) : Z(g.h)) * 2
      const put = (c: number, y: number, w: number, h: number, t: number, sh: number) => (along === 'x' ? s.box(c, y, f * a, w, h, t, white, sh) : s.box(f * a, y, c, t, h, w, white, sh))
      put(0, g.h - 0.1, len, 1, 0.6, 0.95)
      const n = Math.round(len / 2.3)
      for (let i = 0; i < n; i++) put(-len / 2 + ((i + 0.5) * len) / n, g.h + 0.9, (len / n) * 0.62, 0.95, 0.6, 1.02)
    }
    rail(Z(g.h) - 0.35, 'x')
    rail(X(g.h) - 0.35, 'z')
    // a string course below the battlements
    s.beam([-X(g.h) - 0.1, g.h - 0.35, f * (Z(g.h) + 0.08)], [X(g.h) + 0.1, g.h - 0.35, f * (Z(g.h) + 0.08)], 0.35, 0.35, white, 0.8)
    // door leaves, standing open against the passage walls
    k.box(f * (o1 - 0.35), 0.1, Z(0) * 0.25, 0.3, g.openH - 0.7, o0 * 0.95, '#6a2a1f', 0.75)
  }
  k.quad([-o1, g.openH, Z(g.openH)], [-o1, g.openH, -Z(g.openH)], [o1, g.openH, -Z(g.openH)], [o1, g.openH, Z(g.openH)], TIMBER, 0.35)
  s.quad([-X(g.h), g.h, Z(g.h)], [X(g.h), g.h, Z(g.h)], [X(g.h), g.h, -Z(g.h)], [-X(g.h), g.h, -Z(g.h)], white, 0.85)
  // the tower
  const [w, d] = g.hall
  const y = g.h
  s.box(0, y, 0, w + 4.4, 0.5, d + 4.4, white, 1.05)
  hall(k, y + 0.5, w, d, 3.9, 1.6)
  if (g.storeys === 2) {
    const [w2, d2] = [w * 0.78, d * 0.72]
    k.roof(y + 4.4, w / 2 + 3, d / 2 + 3, w2 / 2, d2 / 2, 2, TILE, 0.8)
    hall(k, y + 5.9, w2, d2, 3.3, 0)
    k.roof(y + 9.2, w2 / 2 + 2.4, d2 / 2 + 2.4, w2 / 2 - 1.6, 0, 3.9, TILE, 1)
  } else k.roof(y + 4.4, w / 2 + 3, d / 2 + 3, w / 2 - 1.2, 0, 3.6, TILE, 0.9)
  return { stone: s.build(), timber: k.build() }
}

/** A gateway (牌樓) of three bays over a road w metres wide, standing on y. */
function gateway(k: Kit, y: number, z: number, w: number) {
  const [a, b] = [w / 2 + 0.6, w / 2 + 4]
  for (const s of [-1, 1]) {
    for (const [x, h, r] of [[a, 8.4, 0.36], [b, 6.2, 0.3]]) {
      k.box(s * x, y - 1.5, z, 1.3, 2.4, 1.6, STONE, 0.95, 0.1)
      k.post(s * x, y + 0.8, y + h, z, r, RED)
    }
    k.beam([s * a, y + 5.4, z], [s * b, y + 5.4, z], 0.35, 0.6, RED, 0.85)
    k.box(s * ((a + b) / 2), y + 5.7, z, b - a, 0.5, 0.5, '#3f5a52')
    k.place(s * ((a + b) / 2), z)
    k.roof(y + 6.3, (b - a) / 2 + 0.7, 1.3, (b - a) / 2, 0, 1, TILE, 0.35)
    k.place()
  }
  k.beam([-a, y + 6.5, z], [a, y + 6.5, z], 0.4, 0.65, RED, 0.9)
  k.beam([-a, y + 8.1, z], [a, y + 8.1, z], 0.4, 0.55, RED)
  k.box(0, y + 6.75, z, w * 0.5, 1.1, 0.5, '#2f3f52')
  k.place(0, z)
  k.roof(y + 8.6, a + 1.1, 1.6, a + 0.1, 0, 1.3, TILE, 0.5)
  k.place()
}

/**
 * A floating bridge (浮橋) along z, `len` metres long: boats moored side by side across the current, a railed
 * plank deck over them that dips between boats and climbs the banks at both ends, anchor cables out into the
 * stream and a gateway on each bank. `ground` is the land's height over the water, in metres. With `barrier`,
 * rows of heavy piles joined by sagging chains stand that far to either side.
 */
export function floatingBridge(len: number, ground: (x: number, z: number) => number, barrier = 0): THREE.BufferGeometry {
  const k = new Kit()
  const W = 8
  const half = W / 2
  const DECK = 2.1
  const need = (z: number) => {
    // clear of the ground right across, eased along the length
    let m = DECK
    for (let o = -14; o <= 14; o += 2) {
      const g = Math.max(ground(-half, z + o), ground(half, z + o)) + 0.35
      m = Math.max(m, g - Math.abs(o) * 0.14)
    }
    return m
  }
  const N = Math.ceil(len / 2)
  const line = Array.from({ length: N + 1 }, (_, i) => need(-len / 2 + (i * len) / N))
  const pitch = 8.6
  const deckY = (z: number) => {
    const f = Math.min(N - 1e-6, Math.max(0, ((z + len / 2) / len) * N))
    const i = Math.floor(f)
    const y = line[i] + (line[i + 1] - line[i]) * (f - i)
    return y - (y < DECK + 0.3 ? 0.13 * (1 - Math.cos((z / pitch) * Math.PI * 2)) : 0)
  }
  // planks
  const n = Math.round(len / 0.9)
  for (let i = 0; i < n; i++) {
    const z = -len / 2 + ((i + 0.5) * len) / n
    const o = (k.rand() - 0.5) * 0.35
    k.beam([-half - 0.2 + o, deckY(z), z], [half + 0.2 + o, deckY(z), z], len / n - 0.08, 0.2, PLANK, 0.74 + 0.42 * k.rand())
  }
  // bearers, kerbs, rails and posts, bay by bay
  const bay = pitch / 2
  const bays = Math.round(len / bay)
  for (let i = 0; i < bays; i++) {
    const [a, b] = [-len / 2 + (i * len) / bays, -len / 2 + ((i + 1) * len) / bays]
    const [ya, yb] = [deckY(a), deckY(b)]
    for (const x of [-3, 0, 3]) k.beam([x, ya - 0.32, a], [x, yb - 0.32, b], 0.35, 0.42, TIMBER, 0.75)
    for (const s of [-1, 1]) {
      k.beam([s * half, ya + 0.2, a], [s * half, yb + 0.2, b], 0.25, 0.22, TIMBER)
      k.beam([s * half, ya + 1.25, a], [s * half, yb + 1.25, b], 0.15, 0.17, RED, 1.1)
      k.beam([s * half, ya + 0.75, a], [s * half, yb + 0.75, b], 0.1, 0.12, RED, 0.9)
      k.box(s * half, ya, a, 0.22, 1.5, 0.22, RED)
      // a banner every so often
      if (i % 8 === 4) {
        k.beam([s * (half + 0.15), ya, a], [s * (half + 0.15), ya + 5.2, a], 0.12, 0.12, TIMBER)
        k.box(s * (half + 0.15), ya + 2.7, a + 0.55, 0.06, 2.3, 0.95, '#a5392b', 0.85 + 0.3 * k.rand())
      }
    }
  }
  // boats
  const boats = Math.floor(len / pitch)
  for (let i = 0; i < boats; i++) {
    const z = (i - (boats - 1) / 2) * pitch
    if (Math.max(ground(-9, z), ground(9, z), ground(0, z)) > -0.6) {
      // too shallow to float: the deck rests on trestles
      const top = deckY(z) - 0.5
      const low = Math.min(ground(-half, z), ground(half, z)) - 1
      if (top > low + 1.2) {
        for (const x of [-3, 0, 3]) k.post(x, low, top, z, 0.24, TIMBER, 0.85)
        k.beam([-half - 0.4, top, z], [half + 0.4, top, z], 0.4, 0.4, TIMBER)
      }
      continue
    }
    boat(k, (k.rand() - 0.5) * 1.4, z, 17 + k.rand() * 3, 4 + k.rand() * 0.5, i % 5 === 2)
    // anchor cables up and down stream
    for (const s of [-1, 1]) if (i % 2 === (s > 0 ? 0 : 1)) k.beam([s * 8.6, 1.5, z], [s * 24, -0.4, z + (k.rand() - 0.5) * 3], 0.1, 0.1, '#6f624b')
  }
  // landings and gateways, where the bank is reached
  for (const s of [-1, 1]) {
    const end = s * (len / 2)
    const y = deckY(end)
    blocks(k, 0, y - 3.2, end - s * 2, W + 5, 3.1, 6.4)
    for (const x of [-1, 1]) {
      blocks(k, x * (half + 1.6), y - 0.2, end - s * 2, 1, 1.5, 6.4)
      k.post(x * (half + 4.2), y - 3, y + 0.9, end - s * 7, 0.45, TIMBER)
      k.beam([x * (half + 4.2), y + 0.5, end - s * 7], [x * 7, 1.6, end - s * 30], 0.14, 0.14, '#6f624b')
    }
    gateway(k, y, end - s * 1.2, W)
  }
  // the barrier: piles in the bed, a few braced from behind, with chains hung between their heads
  if (barrier)
    for (const s of [-1, 1]) {
      const gap = 7
      let last: V3 | null = null
      for (let i = 0; i <= len / gap; i++) {
        const z = -len / 2 + i * gap + (k.rand() - 0.5) * 1.6
        const x = s * barrier + (k.rand() - 0.5) * 1.4
        const g = ground(x, z)
        const top = 3.4 + k.rand() * 1.3
        if (g > 1) {
          last = null
          continue
        }
        const lean = (k.rand() - 0.5) * 0.9
        const w = 0.75 + k.rand() * 0.25
        k.beam([x, -7, z], [x + lean, top, z], w, w, TIMBER, 0.6 + 0.3 * k.rand())
        k.beam([x + lean, top, z], [x + lean * 1.1, top + 0.75, z], w * 0.5, w * 0.5, TIMBER, 1.1) // sharpened
        k.box(x + lean * 0.85, top - 0.95, z, w + 0.14, 0.3, w + 0.14, '#33302d')
        if (i % 3 === 0) k.beam([x + s * 5.5, -4, z], [x + lean * 0.8, top - 1.5, z], 0.5, 0.5, TIMBER, 0.65)
        const head: V3 = [x + lean * 0.85, top - 0.8, z]
        if (last) {
          const p = (t: number): V3 => [last![0] + (head[0] - last![0]) * t, last![1] + (head[1] - last![1]) * t - 5.6 * t * (1 - t), last![2] + (head[2] - last![2]) * t]
          for (let j = 0; j < 5; j++) k.beam(p(j / 5), p((j + 1) / 5), 0.2, 0.26, '#37332f', j % 2 ? 1.25 : 0.85)
        }
        last = head
      }
    }
  return k.build()
}

/** A flat river boat lying across the bridge (along x), waterline at 0; some with a matted shelter aft. */
function boat(k: Kit, x0: number, z: number, len: number, beam: number, shelter: boolean) {
  const m = 8
  const st = Array.from({ length: m + 1 }, (_, i) => {
    const t = (i / m) * 2 - 1
    const e = Math.abs(t)
    return { x: x0 + (t * len) / 2, w: (beam / 2) * (1 - 0.42 * e ** 3), top: 1.15 + 1.1 * e ** 3, low: -0.8 + 1.35 * e ** 4 }
  })
  const hull = '#5f4a37'
  for (let i = 0; i < m; i++) {
    const [a, b] = [st[i], st[i + 1]]
    for (const s of [-1, 1]) {
      const p = (q: typeof a, w: number, y: number): V3 => [q.x, y, z + s * w]
      const strake = (f0: number, f1: number, c: string, sh: number) => {
        const y = (q: typeof a, f: number) => q.low + (q.top - q.low) * f
        const w = (q: typeof a, f: number) => q.w * (0.74 + 0.26 * f)
        const v: [V3, V3, V3, V3] = [p(a, w(a, f0), y(a, f0)), p(b, w(b, f0), y(b, f0)), p(b, w(b, f1), y(b, f1)), p(a, w(a, f1), y(a, f1))]
        if (s > 0) k.quad(...v, c, sh)
        else k.quad(v[1], v[0], v[3], v[2], c, sh)
      }
      strake(0, 0.5, hull, 0.6)
      strake(0.5, 0.86, hull, 0.95)
      strake(0.86, 1, TIMBER, 1.25)
      // inside of the hull
      const v: [V3, V3, V3, V3] = [p(b, b.w * 0.9, b.top), p(a, a.w * 0.9, a.top), p(a, a.w * 0.8, 0.5), p(b, b.w * 0.8, 0.5)]
      k.quad(v[0], v[1], v[2], v[3], hull, 0.55)
    }
    k.quad([a.x, 0.5 + (a.top - 1.15), z + a.w * 0.86], [b.x, 0.5 + (b.top - 1.15), z + b.w * 0.86], [b.x, 0.5 + (b.top - 1.15), z - b.w * 0.86], [a.x, 0.5 + (a.top - 1.15), z - a.w * 0.86], PLANK, i % 2 ? 0.62 : 0.72)
  }
  // square bow and stern, and the beams the deck is lashed to
  for (const [q, s] of [[st[0], -1], [st[m], 1]] as const) k.quad([q.x, q.low, z + s * q.w * 0.74], [q.x, q.low, z - s * q.w * 0.74], [q.x, q.top, z - s * q.w], [q.x, q.top, z + s * q.w], TIMBER, 0.95)
  for (const x of [-3.4, 0, 3.4]) k.beam([x, 1.4, z - beam / 2 - 0.2], [x, 1.4, z + beam / 2 + 0.2], 0.4, 0.45, TIMBER, 0.9)
  if (shelter) {
    const [a, b, r] = [x0 + len * 0.27, x0 + len * 0.45, beam * 0.4]
    for (let i = 0; i < 6; i++) {
      const [p, q] = [(i / 6) * Math.PI, ((i + 1) / 6) * Math.PI]
      k.quad([b, 1.2 + Math.sin(p) * r, z + Math.cos(p) * r], [b, 1.2 + Math.sin(q) * r, z + Math.cos(q) * r], [a, 1.2 + Math.sin(q) * r, z + Math.cos(q) * r], [a, 1.2 + Math.sin(p) * r, z + Math.cos(p) * r], '#8a7a55', 0.85 + 0.1 * (i % 2))
    }
  }
}
