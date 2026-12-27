import type { Battle, Vec2 } from '../schema/battle'
import type { HeightFn } from './terrain'

/**
 * Overland roads follow the ground: a least-cost path (A*) on a 1-unit (100 m) grid between a
 * route's waypoints, where climbing is expensive, steep ground more so, and every cell of water
 * costs a ferry or a ford. The result is lightly smoothed. Used for road and cart supply routes,
 * so the supply line, its cargo and the road painted on the ground are the same line.
 */
const cache = new WeakMap<HeightFn, Map<string, Vec2[]>>()
const riverCache = new WeakMap<HeightFn, Map<string, Vec2[]>>()
const grids = new WeakMap<HeightFn, Float32Array>()

export function roadPath(b: Battle, height: HeightFn, way: Vec2[]): Vec2[] {
  let m = cache.get(height)
  if (!m) cache.set(height, (m = new Map()))
  const key = JSON.stringify(way)
  let p = m.get(key)
  if (!p) {
    const half = b.meta.mapSize[0] / 2
    const wl = b.terrain.waterLevel
    p = []
    for (let i = 0; i < way.length - 1; i++) {
      const leg = astar(way[i], way[i + 1], half, wl, height)
      p.push(...(i ? leg.slice(1) : leg))
    }
    p = smooth(p, 3)
    m.set(key, p)
  }
  return p
}

/**
 * River supply routes keep to the water: the same least-cost search, where a cell of land costs a
 * portage (so the route follows the channel round every bend) and water near a bank costs a little
 * more than open water (so boats keep to midstream). Lightly smoothed, which stays inside the channel.
 */
export function riverPath(b: Battle, height: HeightFn, way: Vec2[]): Vec2[] {
  let m = riverCache.get(height)
  if (!m) riverCache.set(height, (m = new Map()))
  const key = JSON.stringify(way)
  let p = m.get(key)
  if (!p) {
    const half = b.meta.mapSize[0] / 2
    const wl = b.terrain.waterLevel
    p = []
    for (let i = 0; i < way.length - 1; i++) {
      const leg = astar(way[i], way[i + 1], half, wl, height, true)
      p.push(...(i ? leg.slice(1) : leg))
    }
    p = smooth(p, 2)
    m.set(key, p)
  }
  return p
}

function astar(a: Vec2, b: Vec2, half: number, wl: number, height: HeightFn, onWater = false): Vec2[] {
  const N = Math.round(half * 2) // 1-unit cells
  const idx = (i: number, j: number) => j * N + i
  const cell = (x: number) => Math.max(0, Math.min(N - 1, Math.floor(x + half)))
  let H = grids.get(height)
  if (!H || H.length !== N * N) {
    H = new Float32Array(N * N)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[idx(i, j)] = height(i - half + 0.5, j - half + 0.5)
    grids.set(height, H)
  }
  const si = cell(a[0])
  const sj = cell(a[1])
  const ti = cell(b[0])
  const tj = cell(b[1])
  const g = new Float32Array(N * N).fill(Infinity)
  const from = new Int32Array(N * N).fill(-1)
  const open = new MinHeap()
  g[idx(si, sj)] = 0
  open.push(idx(si, sj), 0)
  const DIRS = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
  ]
  const goal = idx(ti, tj)
  while (open.size) {
    const cur = open.pop()
    if (cur === goal) break
    const ci = cur % N
    const cj = (cur - ci) / N
    for (const [di, dj, len] of DIRS) {
      const ni = ci + di
      const nj = cj + dj
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue
      const n = idx(ni, nj)
      let cost: number
      if (onWater) {
        // land: a portage, only where there is no way round by water; water next to land: shallows
        const wet = (k: number) => H[k] < wl
        if (!wet(n)) cost = len * 60
        else {
          let bank = 0
          for (let dj2 = -2; dj2 <= 2; dj2++)
            for (let di2 = -2; di2 <= 2; di2++) {
              const ii = ni + di2
              const jj = nj + dj2
              if (ii >= 0 && jj >= 0 && ii < N && jj < N && !wet(idx(ii, jj))) bank++
            }
          cost = len * (1 + bank * 0.35)
        }
      } else {
        const dh = Math.abs(H[n] - H[cur])
        const slope = dh / len
        cost = len * (1 + 30 * slope + 400 * slope * slope)
        if (H[n] < wl + 0.05) cost += 25 // a ford or a ferry: crossing water is a last resort
      }
      const ng = g[cur] + cost
      if (ng < g[n]) {
        g[n] = ng
        from[n] = cur
        open.push(n, ng + Math.hypot(ni - ti, nj - tj))
      }
    }
  }
  const out: Vec2[] = [b]
  for (let c = from[goal]; c >= 0 && c !== idx(si, sj); c = from[c]) {
    const i = c % N
    out.push([i - half + 0.5, (c - i) / N - half + 0.5])
  }
  out.push(a)
  return out.reverse()
}

function smooth(p: Vec2[], passes: number): Vec2[] {
  let q = p
  for (let k = 0; k < passes; k++)
    q = q.map((v, i) => (i === 0 || i === q.length - 1 ? v : [(q[i - 1][0] + 2 * v[0] + q[i + 1][0]) / 4, (q[i - 1][1] + 2 * v[1] + q[i + 1][1]) / 4]))
  return q
}

class MinHeap {
  private k: number[] = []
  private v: number[] = []
  get size() {
    return this.k.length
  }
  push(key: number, val: number) {
    this.k.push(key)
    this.v.push(val)
    let i = this.k.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.v[p] <= this.v[i]) break
      this.swap(i, p)
      i = p
    }
  }
  pop(): number {
    const top = this.k[0]
    const lk = this.k.pop()!
    const lv = this.v.pop()!
    if (this.k.length) {
      this.k[0] = lk
      this.v[0] = lv
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < this.k.length && this.v[l] < this.v[m]) m = l
        if (r < this.k.length && this.v[r] < this.v[m]) m = r
        if (m === i) break
        this.swap(i, m)
        i = m
      }
    }
    return top
  }
  private swap(a: number, b: number) {
    ;[this.k[a], this.k[b]] = [this.k[b], this.k[a]]
    ;[this.v[a], this.v[b]] = [this.v[b], this.v[a]]
  }
}
