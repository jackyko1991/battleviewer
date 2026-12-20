import type { Battle, Vec2 } from '../schema/battle'

/**
 * Procedural placeholder terrain built from battle.terrain, following the plan's
 * "DEM is reference, not truth" rules: smooth hills, a river carved below a flat
 * water level, and flat pads under structures. A DEM-derived heightmap will
 * replace `baseHeight` later; the carving/pad logic stays.
 */
export type HeightFn = (x: number, z: number) => number

export function makeHeightFn(b: Battle): HeightFn {
  const { river, riverWidth, waterLevel, hills } = b.terrain
  const pads = b.structures.filter((s) => s.kind !== 'bridge' && s.kind !== 'spring')
  const bankLevel = waterLevel + 0.6

  const baseHeight = (x: number, z: number) => {
    let h = bankLevel + 0.4 * Math.sin(x * 0.05) * Math.cos(z * 0.04) + 0.25 * Math.sin(x * 0.13 + z * 0.09)
    for (const hl of hills) {
      const d2 = ((x - hl.pos[0]) ** 2 + (z - hl.pos[1]) ** 2) / (hl.radius * hl.radius)
      h += hl.height * Math.exp(-d2 * 2.2)
    }
    return h
  }

  return (x, z) => {
    let h = baseHeight(x, z)
    // flatten pads under cities/forts (blend over a 3-unit margin)
    for (const p of pads) {
      const dx = Math.max(0, Math.abs(x - p.pos[0]) - p.size[0] / 2)
      const dz = Math.max(0, Math.abs(z - p.pos[1]) - p.size[1] / 2)
      const t = smoothstep(0, 3, Math.hypot(dx, dz))
      h = lerp(bankLevel, h, t)
    }
    // carve river: bed sits below water level, banks blend back up
    const d = distToPolyline(x, z, river)
    const half = riverWidth / 2
    if (d < half + 4) {
      const t = smoothstep(half - 1, half + 4, d)
      h = lerp(waterLevel - 1.2, Math.max(h, bankLevel), t)
    }
    return h
  }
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
