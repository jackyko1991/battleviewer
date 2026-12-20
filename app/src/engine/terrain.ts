import type { Battle, Vec2 } from '../schema/battle'

/**
 * Procedural placeholder terrain built from battle.terrain, following the plan's
 * "DEM is reference, not truth" rules: smooth hills, a river carved below a flat
 * water level, and flat pads under structures. A DEM-derived heightmap will
 * replace `baseHeight` later; the carving/pad logic stays.
 */
export type HeightFn = (x: number, z: number) => number

/** Vertical relief multiplier: hills are drawn taller than life so the ground reads at battle-map zoom. */
export const RELIEF = 2.4

export function makeHeightFn(b: Battle): HeightFn {
  const { riverWidth, waterLevel, hills } = b.terrain
  const river = riverPath(b)
  const pads = b.structures.filter((s) => s.kind !== 'bridge' && s.kind !== 'spring')
  const bankLevel = waterLevel + 0.6
  const half = riverWidth / 2

  const baseHeight = (x: number, z: number) => {
    let h = bankLevel + 0.4 * Math.sin(x * 0.05) * Math.cos(z * 0.04) + 0.25 * Math.sin(x * 0.13 + z * 0.09)
    for (const hl of hills) {
      const d2 = ((x - hl.pos[0]) ** 2 + (z - hl.pos[1]) ** 2) / (hl.radius * hl.radius)
      // ridged falloff: a firmer summit and long foot slopes
      h += hl.height * RELIEF * Math.exp(-d2 * 2.2) * (1 + 0.18 * fbm(x * 0.09 + hl.pos[0], z * 0.09))
    }
    // rolling country away from the flood plain
    const away = smoothstep(half + 14, half + 60, distToPolyline(x, z, river))
    h += away * (2.6 * Math.max(0, fbm(x * 0.018 + 3.1, z * 0.018 - 1.7) + 0.15))
    return h
  }

  const padLevel = pads.map((p) => Math.max(bankLevel, baseHeight(p.pos[0], p.pos[1])))
  return (x, z) => {
    let h = baseHeight(x, z)
    // terrace pads under cities/forts at their own ground level (a fort on a hill stays on top)
    pads.forEach((p, i) => {
      const dx = Math.max(0, Math.abs(x - p.pos[0]) - p.size[0] / 2)
      const dz = Math.max(0, Math.abs(z - p.pos[1]) - p.size[1] / 2)
      const t = smoothstep(0, 4, Math.hypot(dx, dz))
      h = lerp(padLevel[i], h, t)
    })
    // carve the river: a bed below the water, then a shelving mud bank rising to the plain
    const d = distToPolyline(x, z, river)
    if (d < half + 9) {
      const bed = waterLevel - 1.2
      if (d < half) h = lerp(bed, waterLevel - 0.15, smoothstep(half * 0.15, half, d))
      else h = lerp(waterLevel - 0.15, Math.max(h, bankLevel), smoothstep(half, half + 9, d) ** 0.8)
    }
    return h
  }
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
