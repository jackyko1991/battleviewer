import { barbicanFootprint, cityPlan, DETAIL_REAL } from './city'
import type { Battle, Vec2 } from '../schema/battle'

/**
 * Battle ground. With a DEM (real relief from `pixi run dem`, true scale, 1 unit = 100 m) the
 * ground is the measured surface; without one it falls back to procedural hills. Either way the
 * rivers are carved to their period channel below a flat water level, and the ground is
 * terraced flat under cities and forts.
 */
export type HeightFn = (x: number, z: number) => number

/** Vertical exaggeration for the procedural fallback only; DEM ground is true scale. */
export const RELIEF = 2.4

/** A loaded heightmap: metres above sea level on a regular grid in map units. */
export type Dem = { cols: number; rows: number; cell: number; x0: number; z0: number; m: Float32Array }

const demCache = new Map<string, Promise<Dem>>()
export function loadDem(name: string): Promise<Dem> {
  let p = demCache.get(name)
  if (!p) {
    const base = `${import.meta.env.BASE_URL}terrain/${name}`
    p = Promise.all([fetch(`${base}.json`).then((r) => r.json()), fetch(`${base}.bin`).then((r) => r.arrayBuffer())]).then(
      ([meta, buf]) => {
        const q = new Uint16Array(buf)
        const m = new Float32Array(q.length)
        for (let i = 0; i < q.length; i++) m[i] = meta.base_m + q[i] / 10
        return { cols: meta.cols, rows: meta.rows, cell: meta.cell, x0: meta.x0, z0: meta.z0, m }
      },
    )
    demCache.set(name, p)
  }
  return p
}

/**
 * The traced river (tools/terrain/clean_imagery.py): signed distance to the real shore in map units
 * (+ in the water) over the whole map, so the river keeps its true, varying width, sandbars and islands.
 */
export type WaterSdf = { n: number; half: number; d: Float32Array }

const waterCache = new Map<string, Promise<WaterSdf | null>>()
export function loadWater(name: string, half: number): Promise<WaterSdf | null> {
  let p = waterCache.get(name)
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}terrain/${name}-water.png`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then((bmp) => {
        const c = new OffscreenCanvas(bmp.width, bmp.height)
        const g = c.getContext('2d')!
        g.drawImage(bmp, 0, 0)
        const px = g.getImageData(0, 0, bmp.width, bmp.height).data
        const d = new Float32Array(bmp.width * bmp.height)
        for (let i = 0; i < d.length; i++) d[i] = (px[i * 4] - 128) / 48
        return { n: bmp.width, half, d }
      })
      .catch(() => null)
    waterCache.set(name, p)
  }
  return p
}

/** Signed distance to the traced shore (map units, + in the water), bilinear. */
export function waterDepthAt(w: WaterSdf, x: number, z: number): number {
  const fx = Math.max(0, Math.min(w.n - 1.001, ((x + w.half) / (2 * w.half)) * w.n - 0.5))
  const fz = Math.max(0, Math.min(w.n - 1.001, ((z + w.half) / (2 * w.half)) * w.n - 0.5))
  const i = Math.floor(fx)
  const j = Math.floor(fz)
  const u = fx - i
  const v = fz - j
  const a = w.d[j * w.n + i]
  const b = w.d[j * w.n + i + 1]
  const c = w.d[(j + 1) * w.n + i]
  const e = w.d[(j + 1) * w.n + i + 1]
  return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v
}

/** Bilinear sample of a DEM in metres (clamped at the edges). */
export function sampleDem(d: Dem, x: number, z: number): number {
  const fx = Math.max(0, Math.min(d.cols - 1.001, (x - d.x0) / d.cell - 0.5))
  const fz = Math.max(0, Math.min(d.rows - 1.001, (z - d.z0) / d.cell - 0.5))
  const i = Math.floor(fx)
  const j = Math.floor(fz)
  const u = fx - i
  const v = fz - j
  const a = d.m[j * d.cols + i]
  const b = d.m[j * d.cols + i + 1]
  const c = d.m[(j + 1) * d.cols + i]
  const e = d.m[(j + 1) * d.cols + i + 1]
  return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v
}

/**
 * Battles with a DEM keep the real terrain's shape with its relief exaggerated, a little so the
 * hills frame the valley; everything built or grown on it is at true scale (see engine/city DETAIL_REAL).
 */
export const RELIEF_X = 1.5

/** With a traced river, the bed shelves to full depth over this distance from the shore (map units). */
const SHELF = 1.5
/**
 * The shore on real ground: the land and the bed run dead straight through the waterline at this slope, so
 * however coarse the ground mesh, land and water meet in one clean line, with firm ground close behind it.
 */
const SHORE = 0.16

export function makeHeightFn(b: Battle, dem?: Dem, water?: WaterSdf | null): HeightFn {
  const { riverWidth, waterLevel, hills } = b.terrain
  type Channel = { path: Vec2[]; half: number; sdf?: WaterSdf }
  // the traced river replaces the main centreline channel (one width everywhere); side streams stay paths
  const channels: Channel[] = [
    water ? { path: [], half: SHELF, sdf: water } : { path: riverPath(b), half: riverWidth / 2 },
    ...b.terrain.tributaries.map((t) => ({ path: catmullRom(t.path, 12), half: t.width / 2 })),
  ]
  const pads = b.structures.filter((s) => s.kind !== 'bridge' && s.kind !== 'spring')
  // with a DEM: a channel deep enough to read, in banks shelving over ~200 m;
  // the procedural ground keeps its old profile
  const real = !!dem
  const depth = real ? 0.2 : 1.2
  const bankW = real ? 2.2 : 9
  const bankLevel = waterLevel + (real ? 0.08 : 0.6)
  const padRamp = real ? 2 : 4

  const baseHeight = (x: number, z: number) => {
    if (dem) return waterLevel + ((sampleDem(dem, x, z) - b.terrain.demWaterM) / 100) * RELIEF_X
    let h = bankLevel + 0.4 * Math.sin(x * 0.05) * Math.cos(z * 0.04) + 0.25 * Math.sin(x * 0.13 + z * 0.09)
    for (const hl of hills) {
      const d2 = ((x - hl.pos[0]) ** 2 + (z - hl.pos[1]) ** 2) / (hl.radius * hl.radius)
      // ridged falloff: a firmer summit and long foot slopes
      h += hl.height * RELIEF * Math.exp(-d2 * 2.2) * (1 + 0.18 * fbm(x * 0.09 + hl.pos[0], z * 0.09))
    }
    // rolling country away from the flood plain
    const away = smoothstep(riverWidth / 2 + 14, riverWidth / 2 + 60, distToPolyline(x, z, riverPath(b)))
    h += away * (2.6 * Math.max(0, fbm(x * 0.018 + 3.1, z * 0.018 - 1.7) + 0.15))
    return h
  }

  const padLevel = pads.map((p) => Math.max(bankLevel + (real ? 0.02 : 0), baseHeight(p.pos[0], p.pos[1])))
  // walled towns keep a strip of firm bank (quay, landing, riverside street) round the wall: the river
  // and the moat are carved only beyond it, so the wall never stands straight up out of the water
  const berm = real ? 0.55 : 2
  const bermRamp = real ? 0.25 : 1
  const rings = pads
    .map((p, i) => ({ i, ring: p.kind === 'city' && p.outline ? (p.outline as Vec2[]).map(([x, z]) => [p.pos[0] + x, p.pos[1] + z] as Vec2) : null }))
    .filter((r): r is { i: number; ring: Vec2[] } => !!r.ring)
    .map((r): { i: number; ring: Vec2[]; berm: number; ramp: number } => ({ ...r, berm, ramp: bermRamp }))
  // the barbicans (甕城) stand on built-up ground in front of their gates: the moat goes round them
  pads.forEach((p, i) => {
    if (p.kind !== 'city' || !p.outline || !p.gates) return
    const plan = cityPlan(p, real ? DETAIL_REAL : 1)
    // only the barbican's own footprint: no strip of bank beyond it, so the moat keeps its width
    for (const g of plan.gates) if (g.barbican) rings.push({ i, ring: barbicanFootprint(p, g, plan.gateScale), berm: 0.02, ramp: real ? 0.12 : 0.5 })
  })
  const inRing = (x: number, z: number, poly: Vec2[]) => {
    let c = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i]
      const [xj, zj] = poly[j]
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
    }
    return c
  }
  let distAt: ((ci: number, x: number, z: number) => number) | null = null
  // distance from a channel's middle: for the traced river, SHELF minus the signed shore distance
  const dist = (ci: number, x: number, z: number) => {
    const sdf = channels[ci].sdf
    if (sdf) return SHELF - waterDepthAt(sdf, x, z)
    return distAt ? distAt(ci, x, z) : distToPolyline(x, z, channels[ci].path)
  }
  const full: HeightFn = (x, z) => {
    let h = baseHeight(x, z)
    // terrace pads under cities/forts at their own ground level (a fort on a hill stays on top)
    pads.forEach((p, i) => {
      const dx = Math.max(0, Math.abs(x - p.pos[0]) - p.size[0] / 2)
      const dz = Math.max(0, Math.abs(z - p.pos[1]) - p.size[1] / 2)
      const t = smoothstep(0, padRamp, Math.hypot(dx, dz))
      h = lerp(padLevel[i], h, t)
    })
    if (real) {
      // distance to the nearest waterline, + on land
      let d = Infinity
      for (let ci = 0; ci < channels.length; ci++) {
        let c = dist(ci, x, z) - channels[ci].half
        // moats and streams are drawn as plain paths: their banks slump, silt up and wander a little
        if (!channels[ci].sdf && Math.abs(c) < 1) c += (1 - c * c) * (0.2 * valueNoise(x * 0.55 + 7.3, z * 0.55 - 2.9) + 0.13 * valueNoise(x * 1.5 - 4.1, z * 1.5 + 8.7))
        // where two waters meet, the point of land between them is worn round
        const near = Math.max(0, 0.4 - Math.abs(d - c)) / 0.4
        d = Math.min(d, c) - near * near * 0.1
      }
      if (d < 0) h = waterLevel + Math.max(-depth, d * SHORE)
      else {
        const low = waterLevel + Math.min(bankLevel - waterLevel, d * SHORE)
        h = lerp(low, Math.max(h, bankLevel), smoothstep(0, bankW, d))
      }
    }
    // the old map: carve each channel: a bed below the water, then a shelving bank rising to the plain
    for (let ci = 0; !real && ci < channels.length; ci++) {
      const ch = channels[ci]
      const d = dist(ci, x, z)
      if (d >= ch.half + bankW) continue
      const bed = waterLevel - depth
      if (d < ch.half) h = Math.min(h, lerp(bed, waterLevel - depth * 0.12, smoothstep(ch.half * 0.15, ch.half, d)))
      else h = Math.min(h, lerp(waterLevel - depth * 0.12, Math.max(h, bankLevel), smoothstep(ch.half, ch.half + bankW, d) ** 0.8))
    }
    for (const { i, ring, berm: bm, ramp } of rings) {
      const d = inRing(x, z, ring) ? 0 : distToPolyline(x, z, [...ring, ring[0]])
      if (d >= bm + ramp) continue
      const lvl = padLevel[i]
      h = Math.max(h, d <= bm ? lvl : lerp(lvl, Math.min(h, lvl), smoothstep(bm, bm + ramp, d)))
    }
    return h
  }
  if (!dem) return full
  // bake once onto a grid twice as fine as the DEM (rivers stay crisp), then sample bilinearly
  const cell = dem.cell / 2
  const cols = dem.cols * 2
  const rows = dem.rows * 2
  // distance fields: each segment only touches the cells near it
  const fields = channels.map((ch) => {
    const f = new Float32Array(cols * rows).fill(1e9)
    const reach = ch.half + bankW + cell * 2
    for (let k = 0; k < ch.path.length - 1; k++) {
      const [ax, az] = ch.path[k]
      const [bx, bz] = ch.path[k + 1]
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - dem.x0) / cell))
      const i1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + reach - dem.x0) / cell))
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - dem.z0) / cell))
      const j1 = Math.min(rows - 1, Math.ceil((Math.max(az, bz) + reach - dem.z0) / cell))
      const vx = bx - ax
      const vz = bz - az
      const vv = vx * vx + vz * vz || 1
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = dem.x0 + (i + 0.5) * cell
          const z = dem.z0 + (j + 0.5) * cell
          const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / vv))
          const d = Math.hypot(x - (ax + t * vx), z - (az + t * vz))
          const idx = j * cols + i
          if (d < f[idx]) f[idx] = d
        }
    }
    return f
  })
  distAt = (ci, x, z) => {
    const i = Math.max(0, Math.min(cols - 1, Math.floor((x - dem.x0) / cell)))
    const j = Math.max(0, Math.min(rows - 1, Math.floor((z - dem.z0) / cell)))
    return fields[ci][j * cols + i]
  }
  const m = new Float32Array(cols * rows)
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) m[j * cols + i] = full(dem.x0 + (i + 0.5) * cell, dem.z0 + (j + 0.5) * cell)
  distAt = null
  const baked: Dem = { cols, rows, cell, x0: dem.x0, z0: dem.z0, m }
  return (x, z) => sampleDem(baked, x, z)
}

const pathCache = new WeakMap<Battle, Vec2[]>()
/** River centreline, smoothed with a centripetal Catmull–Rom spline (no kinks at the bends). */
export function riverPath(b: Battle): Vec2[] {
  let p = pathCache.get(b)
  if (!p) pathCache.set(b, (p = catmullRom(b.terrain.river, 12)))
  return p
}

export function catmullRom(pts: Vec2[], steps: number): Vec2[] {
  if (pts.length < 3) return pts
  const out: Vec2[] = []
  const P = [pts[0], ...pts, pts[pts.length - 1]]
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]]
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const t2 = t * t
      const t3 = t2 * t
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])])
    }
  }
  out.push(pts[pts.length - 1])
  return out
}

export function distToPolyline(x: number, z: number, pts: Vec2[]): number {
  let best = Infinity
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i]
    const [bx, bz] = pts[i + 1]
    const vx = bx - ax
    const vz = bz - az
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)))
    best = Math.min(best, Math.hypot(x - (ax + t * vx), z - (az + t * vz)))
  }
  return best
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
function smoothstep(e0: number, e1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Smooth value noise in [-1, 1] (hash lattice + smoothstep interpolation), deterministic. */
export function valueNoise(x: number, z: number): number {
  const xi = Math.floor(x)
  const zi = Math.floor(z)
  const fx = x - xi
  const fz = z - zi
  const u = fx * fx * (3 - 2 * fx)
  const v = fz * fz * (3 - 2 * fz)
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
    return (s - Math.floor(s)) * 2 - 1
  }
  const a = h(xi, zi)
  const b = h(xi + 1, zi)
  const c = h(xi, zi + 1)
  const d = h(xi + 1, zi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** Fractal Brownian motion: octaves of value noise, roughly in [-1, 1]. */
export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0
  let amp = 0.5
  let f = 1
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(x * f, z * f)
    f *= 2.03
    amp *= 0.5
  }
  return sum
}

/** Nearest point on a polyline to (x, z). */
export function nearestOnPolyline(x: number, z: number, pts: Vec2[]): [number, number] {
  let best = Infinity
  let out: [number, number] = [pts[0][0], pts[0][1]]
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i]
    const [bx, bz] = pts[i + 1]
    const vx = bx - ax
    const vz = bz - az
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)))
    const px = ax + t * vx
    const pz = az + t * vz
    const d = Math.hypot(x - px, z - pz)
    if (d < best) {
      best = d
      out = [px, pz]
    }
  }
  return out
}
