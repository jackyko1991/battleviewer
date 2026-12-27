import { inRing } from './city'
import { hash } from './formation'
import { distToPolyline } from './terrain'

type P = [number, number]
export type Town = { pos: readonly number[]; outline: readonly (readonly number[])[]; gates?: readonly { at: readonly number[] }[] }
/** A block's place in the lines (map units), the way it faces, and how far back from the front it stands. */
export type Post = { x: number; z: number; yaw: number; depth: number }

/** Blocks abreast in a division, their spacing along and behind the line, and the ground left between divisions. */
const ABREAST = 5
const [ALONG, BEHIND, BETWEEN] = [0.83, 0.66, 1.7]
/** Out of bowshot of the walls; beyond a moat, this far back from its outer bank. */
const [BOWSHOT, BANK] = [2.9, 0.9]

/** Convex outline of a set of points, in order. */
function hull(points: P[]): P[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (q: P[]) => {
    const h: P[] = []
    for (const c of q) {
      while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (c[1] - h[h.length - 2][1]) <= (h[h.length - 1][1] - h[h.length - 2][1]) * (c[0] - h[h.length - 2][0])) h.pop()
      h.push(c)
    }
    return h.slice(0, -1)
  }
  return [...half(p), ...half(p.reverse())]
}

/**
 * Siege lines round one or more walled towns: they keep to the line of the walls and the outer bank of the
 * moat, not to a circle. Divisions face the wall in straight fronts with ground between them, some further
 * forward than others, deepest opposite the gates; horse and reserves stand well behind. Where the river
 * itself covers a side nobody stands (the fleet closes it).
 */
export function siegeLines(towns: Town[], n: number, wet: (x: number, z: number) => boolean, ok: (x: number, z: number) => boolean): Post[] {
  const divisions: { x: number; z: number; nx: number; nz: number; weight: number }[] = []
  towns.forEach((t, ti) => {
    // the works take no notice of the notches and bastions of the wall, only of its general run
    const ring = hull(t.outline.map((p): P => [t.pos[0] + p[0], t.pos[1] + p[1]]))
    const shut = [...ring, ring[0]]
    let area = 0
    for (let i = 0; i < ring.length; i++) area += shut[i][0] * shut[i + 1][1] - shut[i + 1][0] * shut[i][1]
    const out = area > 0 ? 1 : -1
    // points round the wall and the way out from each; corners fan round
    const walk: { p: P; a: number }[] = []
    const edge = ring.map((p, i) => Math.atan2(-(shut[i + 1][0] - p[0]) * out, (shut[i + 1][1] - p[1]) * out))
    ring.forEach((p, i) => {
      const from = edge[(i + ring.length - 1) % ring.length]
      const turn = Math.atan2(Math.sin(edge[i] - from), Math.cos(edge[i] - from))
      const fan = Math.ceil(Math.abs(turn) / 0.12)
      for (let k = 0; k < fan; k++) walk.push({ p, a: from + (turn * k) / fan })
      const len = Math.hypot(shut[i + 1][0] - p[0], shut[i + 1][1] - p[1])
      for (let s = 0; s < len; s += 0.3) walk.push({ p: [p[0] + ((shut[i + 1][0] - p[0]) * s) / len, p[1] + ((shut[i + 1][1] - p[1]) * s) / len], a: edge[i] })
    })
    // how far out the line runs at each: past the moat, or none where the water does not end
    const line = walk.map(({ p, a }, i) => {
      const [nx, nz] = [Math.cos(a), Math.sin(a)]
      let end = 0
      for (let d = 0.4; d < 9; d += 0.2) if (wet(p[0] + nx * d, p[1] + nz * d)) end = d
      if (end > 8) return null
      const d = Math.max(BOWSHOT, end ? end + BANK : 0) + 0.5 * Math.sin(i * 0.031 + ti * 2) + 0.4 * Math.sin(i * 0.083 + 1)
      const [x, z] = [p[0] + nx * d, p[1] + nz * d]
      return distToPolyline(x, z, shut) > Math.min(d, BOWSHOT) - 0.4 && !inRing(x, z, ring) && ok(x, z) ? { x, z, nx, nz } : null
    })
    // start where the line is broken, so a division is not cut in two there
    const gap = line.indexOf(null)
    const at = line.map((_, i) => line[(i + Math.max(0, gap)) % line.length])
    const pitch = ABREAST * ALONG + BETWEEN
    let run: NonNullable<(typeof line)[number]>[] = []
    const lay = () => {
      const cum = [0]
      for (let i = 1; i < run.length; i++) cum.push(cum[i - 1] + Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z))
      const L = cum[cum.length - 1] ?? 0
      const m = Math.floor((L + BETWEEN) / pitch)
      for (let k = 0; k < m; k++) {
        const s = ((k + 0.5) / m) * L + hash(k * 3.1 + ti * 17) * 0.9
        const by = (d: number) => run[Math.max(0, cum.findIndex((c) => c >= Math.max(0, Math.min(L, d))))]
        const q = by(s)
        // it fronts along the line over its own width, so neighbours stand nearly in line with each other
        const [a, b] = [by(s - 3), by(s + 3)]
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1
        let [nx, nz] = [(b.z - a.z) / l, -(b.x - a.x) / l]
        if (nx * q.nx + nz * q.nz < 0) [nx, nz] = [-nx, -nz]
        const back = hash(k * 7.7 + ti * 5) * 0.8 // some have pushed their works further forward
        const door = Math.min(...(t.gates ?? []).map((g) => Math.hypot(t.pos[0] + g.at[0] - q.x, t.pos[1] + g.at[1] - q.z)), 99)
        divisions.push({ x: q.x + nx * back, z: q.z + nz * back, nx, nz, weight: door < 7 ? 1.7 : 1 })
      }
      run = []
    }
    for (const q of at) {
      const last = run[run.length - 1]
      if (!q || (last && Math.hypot(q.x - last.x, q.z - last.z) > 2.5)) lay()
      if (q) run.push(q)
    }
    lay()
  })
  const posts: Post[] = []
  if (!divisions.length) return posts
  // the ways out of the gates stay open between two bodies of men, watched from either side
  const roads = towns.flatMap((t) =>
    (t.gates ?? []).map((g) => {
      const at: P = [t.pos[0] + g.at[0], t.pos[1] + g.at[1]]
      const shut = [...t.outline, t.outline[0]] as P[]
      let way: P = [1, 0]
      let near = Infinity
      for (let i = 1; i < shut.length; i++) {
        const d = distToPolyline(g.at[0], g.at[1], [shut[i - 1], shut[i]])
        const l = Math.hypot(shut[i][0] - shut[i - 1][0], shut[i][1] - shut[i - 1][1]) || 1
        if (d < near) [near, way] = [d, [(shut[i][1] - shut[i - 1][1]) / l, -(shut[i][0] - shut[i - 1][0]) / l]]
      }
      if (way[0] * g.at[0] + way[1] * g.at[1] < 0) way = [-way[0], -way[1]]
      return { at, way }
    }),
  )
  const onRoad = (r: { at: P; way: P }, x: number, z: number) => {
    const [dx, dz] = [x - r.at[0], z - r.at[1]]
    const s = dx * r.way[0] + dz * r.way[1]
    return s > 0 && s < 10 && Math.abs(dx * r.way[1] - dz * r.way[0]) < 0.75
  }
  const clear = (x: number, z: number) => ok(x, z) && towns.every((t) => distToPolyline(x - t.pos[0], z - t.pos[1], [...t.outline, t.outline[0]] as P[]) > 1.6) && posts.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > 0.42) && !roads.some((r) => onRoad(r, x, z))
  const put = (d: (typeof divisions)[number], along: number, back: number) => {
    const [x, z] = [d.x - d.nz * along + d.nx * back, d.z + d.nx * along + d.nz * back]
    if (posts.length < n && clear(x, z)) posts.push({ x, z, yaw: Math.atan2(d.nx, d.nz) + hash(posts.length * 1.3) * 0.08, depth: back })
  }
  // the lines take four in five, shared by weight; the rest is the second line
  const front = Math.round(n * 0.8)
  const sum = divisions.reduce((a, d) => a + d.weight, 0)
  let due = 0
  for (const d of divisions) {
    due += (front * d.weight) / sum
    for (let k = 0; posts.length < Math.round(due) && k < 40; k++) {
      const row = Math.floor(k / ABREAST)
      put(d, ((k % ABREAST) - (ABREAST - 1) / 2) * ALONG, row * BEHIND)
    }
  }
  for (let k = 0; posts.length < n && k < n * 12; k++) {
    const d = divisions[(k * 5 + 2) % divisions.length]
    const squad = Math.floor(k / divisions.length)
    put(d, ((squad % 3) - 1) * 1.05 + hash(k) * 0.3, 3.6 + Math.floor(squad / 3) * 0.95 + hash(k * 2.3) * 0.3)
  }
  return posts
}
