import type { Battle, Vec2 } from '../schema/battle'
import type { HeightFn } from './terrain'

/**
 * Overland roads follow the ground: a least-cost path (A*) on a 1-unit (100 m) grid between a
 * route's waypoints, where climbing is expensive, steep ground more so, and every cell of water
 * costs a ferry or a ford. Roads keep off the river bank (it floods) and away from the map's edge (nothing
 * should skirt the river there just because the map ends). The result is lightly smoothed. Used for road and cart supply routes,
 * so the supply line, its cargo and the road painted on the ground are the same line.
 */
const cache = new WeakMap<HeightFn, Map<string, Vec2[]>>()
const riverCache = new WeakMap<HeightFn, Map<string, Vec2[]>>()
const grids = new WeakMap<HeightFn, Float32Array>()
const banks = new WeakMap<HeightFn, Uint8Array>()

/** Cells within 2 of water. */
function nearWater(H: Float32Array, N: number, wl: number, height: HeightFn): Uint8Array {
  let B = banks.get(height)
  if (B) return B
  B = new Uint8Array(N * N)
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      if (H[j * N + i] >= wl + 0.03) continue
      for (let b = Math.max(0, j - 2); b <= Math.min(N - 1, j + 2); b++) for (let a = Math.max(0, i - 2); a <= Math.min(N - 1, i + 2); a++) B[b * N + a] = 1
    }
  banks.set(height, B)
  return B
}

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
    p = ease(p, 40, (x, z) => height(x, z) >= wl + 0.03)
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
    p = ease(p, 60, (x, z) => height(x, z) < wl - 0.03)
    m.set(key, p)
  }
  return p
}

/** Every overland supply road: the routes themselves and their branches over open ground. */
export function supplyRoads(b: Battle, height: HeightFn): Vec2[][] {
  return b.supplyRoutes.flatMap((r) => [...(r.kind === 'road' || r.kind === 'cart' ? [roadPath(b, height, r.path)] : []), ...r.branches.filter((q) => q.kind === 'road').map((q) => roadPath(b, height, q.path))])
}

/** Going along a road that is already there, against breaking new ground. */
const ON_ROAD = 0.45

/**
 * The country's roads as they are laid, one after another: a new road prefers to run along the ones
 * already there, goes round walled towns, and is only drawn where it leaves them, so roads fork and
 * join instead of running side by side.
 */
export class RoadNet {
  readonly half: number
  private N: number
  readonly road: Uint8Array
  readonly shut: Uint8Array
  private bank: Int32Array
  private pts = new Map<number, Vec2[]>()
  private wl: number
  private height: HeightFn

  constructor(half: number, wl: number, height: HeightFn, walled: (x: number, z: number) => boolean) {
    this.half = half
    this.wl = wl
    this.height = height
    const N = (this.N = Math.round(half * 2))
    this.road = new Uint8Array(N * N)
    this.shut = new Uint8Array(N * N)
    // which stretches of land hang together, stepping over anything narrow enough to ford or bridge
    const dry = new Uint8Array(N * N)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const [x, z] = [i - half + 0.5, j - half + 0.5]
        if (walled(x, z)) this.shut[j * N + i] = 1
        if (height(x, z) < wl + 0.03) continue
        for (let b = Math.max(0, j - 1); b <= Math.min(N - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(N - 1, i + 1); a++) dry[b * N + a] = 1
      }
    this.bank = new Int32Array(N * N)
    let id = 0
    for (let s = 0; s < N * N; s++) {
      if (!dry[s] || this.bank[s]) continue
      this.bank[s] = ++id
      const todo = [s]
      while (todo.length) {
        const c = todo.pop()!
        const i = c % N
        for (const n of [i > 0 ? c - 1 : -1, i < N - 1 ? c + 1 : -1, c - N, c + N])
          if (n >= 0 && n < N * N && dry[n] && !this.bank[n]) {
            this.bank[n] = id
            todo.push(n)
          }
      }
    }
  }

  private cell([x, z]: Vec2) {
    const c = (t: number) => Math.max(0, Math.min(this.N - 1, Math.floor(t + this.half)))
    return c(z) * this.N + c(x)
  }

  /** Take a road into the network. Returns it with a point at least every half unit, so others can meet it anywhere. */
  add(line: Vec2[]): Vec2[] {
    const out: Vec2[] = line.length ? [line[0]] : []
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]]
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5))
      for (let t = 1; t <= n; t++) out.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n])
    }
    for (const q of out) {
      const c = this.cell(q)
      if (this.height(q[0], q[1]) >= this.wl + 0.03) this.road[c] = 1
      const l = this.pts.get(c)
      if (l) l.push(q)
      else this.pts.set(c, [q])
    }
    return out
  }

  /** The nearest point of any road within r (at most 1). */
  nearest([x, z]: Vec2, r: number): Vec2 | null {
    let best: Vec2 | null = null
    let d = r
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++)
        for (const q of this.pts.get(this.cell([x + i, z + j])) ?? []) {
          const e = Math.hypot(q[0] - x, q[1] - z)
          if (e < d) [d, best] = [e, q]
        }
    return best
  }

  /** The way from a to b over the easiest ground and the roads there are, or null if the river lies between. */
  route(a: Vec2, b: Vec2, fords = 3): Vec2[] | null {
    if (this.bank[this.cell(a)] !== this.bank[this.cell(b)]) return null
    const p = smooth(astar(a, b, this.half, this.wl, this.height, false, this), 3)
    return p.filter(([x, z]) => this.height(x, z) < this.wl + 0.03).length > fords ? null : p
  }

  /** Lay a route: the stretches of it that are not on a road already, each tied to the roads at its ends. */
  lay(route: Vec2[]): Vec2[][] {
    const on = route.map((q) => this.nearest(q, 0.8))
    const out: Vec2[][] = []
    for (let i = 0; i < route.length; i++) {
      if (on[i]) continue
      const run: Vec2[] = i ? [on[i - 1]!] : []
      while (i < route.length && !on[i]) run.push(route[i++])
      if (i < route.length) run.push(on[i]!)
      if (run.length > 1) out.push(run)
    }
    return out.map((r) => this.add(r))
  }
}

function astar(a: Vec2, b: Vec2, half: number, wl: number, height: HeightFn, onWater = false, net?: { road: Uint8Array; shut: Uint8Array }): Vec2[] {
  const N = Math.round(half * 2) // 1-unit cells
  const idx = (i: number, j: number) => j * N + i
  const cell = (x: number) => Math.max(0, Math.min(N - 1, Math.floor(x + half)))
  let H = grids.get(height)
  if (!H || H.length !== N * N) {
    H = new Float32Array(N * N)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[idx(i, j)] = height(i - half + 0.5, j - half + 0.5)
    grids.set(height, H)
  }
  const bankCells = onWater ? null : nearWater(H, N, wl, height)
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
  const least = net ? ON_ROAD : 1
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
        cost = len * (1 + 60 * slope + 1600 * slope * slope)
        if (H[n] < wl + 0.03) cost += 40 // a ford or a ferry: crossing water is a last resort
        else if (bankCells![n]) cost += len * 1.5
        const edge = Math.min(ni, nj, N - 1 - ni, N - 1 - nj)
        if (edge < 8 && !net) cost += len * (8 - edge) * 0.8
        if (net?.road[n]) cost *= ON_ROAD
        else if (net?.shut[n]) cost += len * 30
      }
      const ng = g[cur] + cost
      if (ng < g[n]) {
        g[n] = ng
        from[n] = cur
        open.push(n, ng + least * Math.hypot(ni - ti, nj - tj))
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

/**
 * A grid path as people and boats really go: even half-unit steps, worn round until its bends are a few
 * hundred metres wide. A point only moves where `ok` (dry for a road, deep enough for a boat) still holds.
 */
function ease(p: Vec2[], passes: number, ok: (x: number, z: number) => boolean): Vec2[] {
  const q: Vec2[] = [p[0]]
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]]
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5))
    for (let t = 1; t <= n; t++) q.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n])
  }
  let was = q
  for (let k = 0; k < passes; k++) {
    const from = was
    was = from.map((v, i): Vec2 => {
      if (!i || i === from.length - 1) return v
      const m: Vec2 = [(from[i - 1][0] + 2 * v[0] + from[i + 1][0]) / 4, (from[i - 1][1] + 2 * v[1] + from[i + 1][1]) / 4]
      return ok(m[0], m[1]) || !ok(v[0], v[1]) ? m : v
    })
  }
  return was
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
