/**
 * A walled city's plan, shared by the renderer (World.tsx), the countryside (roads, bridges) and the
 * terrain (the ground built up under the barbicans): its wall edges with outward normals, and its
 * gates snapped onto the wall, each with its outward direction and the depth of its barbican (甕城).
 * Coordinates are the city's own (relative to its position); `toWorld` turns them into map units.
 */

export type P2 = [number, number]

export type CityEdge = { a: P2; b: P2; len: number; ux: number; uz: number; mx: number; mz: number; nx: number; nz: number; rot: number }
export type CityGate = { x: number; z: number; rot: number; edge: number; nx: number; nz: number; barbican: boolean }

type CityLike = { pos: number[]; size: number[]; rotation?: number; outline?: number[][]; gates?: { at: number[]; barbican?: boolean }[] }

/**
 * Component scale with a DEM: true scale. One map unit is 100 m; the city wall is modelled 1.6 high, so
 * 0.0625 makes it 10 m (as measured in Total War: Three Kingdoms, and near the real wall's ~11 m).
 */
export const DETAIL_REAL = 0.0625

/** Barbican depth out from the wall line, in gate units (multiplied by gateScale). */
export const BARBICAN_DEPTH = 5.2
/** Half the width of the barbican's outer gate opening, in gate units. */
export const BARBICAN_GATE = 0.9
/** Half the barbican's width, in gate units. */
export const BARBICAN_HALF = 3.2

/** Gatehouse scale: heroic scale (e < 1, with a DEM), else small towns get smaller gatehouses. */
export const gateScaleOf = (w: number, d: number, e: number) => (e < 1 ? e : Math.min(1, Math.min(w, d) / 15))

export function cityPlan(s: CityLike, e: number) {
  const [w, d] = s.size
  const poly: P2[] = (s.outline as P2[] | undefined) ?? [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ]
  const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length
  const cz = poly.reduce((a, p) => a + p[1], 0) / poly.length
  const edges: CityEdge[] = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const ux = (b[0] - a[0]) / len
    const uz = (b[1] - a[1]) / len
    const mx = (a[0] + b[0]) / 2
    const mz = (a[1] + b[1]) / 2
    // outward normal: the perpendicular pointing away from the centroid
    let nx = uz
    let nz = -ux
    if (nx * (mx - cx) + nz * (mz - cz) < 0) [nx, nz] = [-nx, -nz]
    return { a, b, len, ux, uz, mx, mz, nx, nz, rot: -Math.atan2(uz, ux) }
  })
  // gates: as given (snapped onto the nearest wall), else one per cardinal side at the middle of
  // the edge whose outward normal points most that way
  const gates: CityGate[] = s.gates
    ? s.gates.map((g) => {
        let best = { d: Infinity, x: 0, z: 0, i: 0 }
        edges.forEach((ed, i) => {
          const t = Math.max(0.05, Math.min(0.95, ((g.at[0] - ed.a[0]) * ed.ux + (g.at[1] - ed.a[1]) * ed.uz) / ed.len))
          const x = ed.a[0] + ed.ux * ed.len * t
          const z = ed.a[1] + ed.uz * ed.len * t
          const dd = Math.hypot(g.at[0] - x, g.at[1] - z)
          if (dd < best.d) best = { d: dd, x, z, i }
        })
        const ed = edges[best.i]
        return { x: best.x, z: best.z, rot: Math.atan2(-ed.nx, -ed.nz), edge: best.i, nx: ed.nx, nz: ed.nz, barbican: !!g.barbican }
      })
    : (
        [
          [0, -1],
          [1, 0],
          [0, 1],
          [-1, 0],
        ] as P2[]
      ).map(([gx, gz]) => {
        let i = 0
        edges.forEach((ed, k) => {
          if (ed.nx * gx + ed.nz * gz > edges[i].nx * gx + edges[i].nz * gz) i = k
        })
        const ed = edges[i]
        return { x: ed.mx, z: ed.mz, rot: Math.atan2(-ed.nx, -ed.nz), edge: i, nx: ed.nx, nz: ed.nz, barbican: true }
      })
  const gateScale = gateScaleOf(w, d, e)
  return { poly, edges, gates, gateScale }
}

/** City-local point to map coordinates (the city group is turned by -rotation degrees about y). */
export function toWorld(s: CityLike, x: number, z: number): P2 {
  const th = (-(s.rotation ?? 0) * Math.PI) / 180
  const c = Math.cos(th)
  const sn = Math.sin(th)
  return [s.pos[0] + x * c + z * sn, s.pos[1] - x * sn + z * c]
}

/** City-local direction to map coordinates. */
export function dirToWorld(s: CityLike, x: number, z: number): P2 {
  const [wx, wz] = toWorld(s, x, z)
  return [wx - s.pos[0], wz - s.pos[1]]
}

/** The ground a barbican stands on, as a map-coordinate rectangle (for the terrain to build up). */
export function barbicanFootprint(s: CityLike, g: CityGate, gateScale: number): P2[] {
  const k = gateScale
  const ux = -g.nz // along the wall
  const uz = g.nx
  const corner = (along: number, out: number) => toWorld(s, g.x + ux * along + g.nx * out, g.z + uz * along + g.nz * out)
  const hw = (BARBICAN_HALF + 0.3) * k
  const dp = (BARBICAN_DEPTH + 0.15) * k
  return [corner(-hw, 0), corner(hw, 0), corner(hw, dp), corner(-hw, dp)]
}

/** Where a bridge meets the banks: its run along its own z axis, trimmed to just past the water's edge, and both ends on the map. */
export function bridgeSpan(s: CityLike, height: (x: number, z: number) => number, wl: number): { from: number; to: number; ends: [P2, P2] } {
  const reach = (dir: 1 | -1) => {
    for (let r = 0.2; r < s.size[1] / 2 + 1.5; r += 0.02) {
      const [x, z] = toWorld(s, 0, dir * r)
      if (height(x, z) > wl + 0.05) return dir * (r + 0.14)
    }
    return (dir * s.size[1]) / 2
  }
  const [from, to] = [reach(-1), reach(1)]
  return { from, to, ends: [toWorld(s, 0, from), toWorld(s, 0, to)] }
}

/** Is (x, z) inside the closed ring? */
export function inRing(x: number, z: number, poly: [number, number][]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}
