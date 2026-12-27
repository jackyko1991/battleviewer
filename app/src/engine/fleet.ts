import type { Vec2 } from '../schema/battle'

/** A place on the river: where its middle is, the way the path runs there, and the water to either side. */
export type Reach = { x: number; z: number; tx: number; tz: number; left: number; right: number }
/** The middle of the river as ships use it, by distance along it (map units). `lat` is out to the right of the path (-tz, tx). */
export type Fairway = { length: number; at: (s: number) => Reach; find: (x: number, z: number) => { s: number; lat: number } }

const STEP = 0.5
/** Kept clear of the banks. */
const MARGIN = 0.35

export function fairway(path: Vec2[], water: (x: number, z: number) => boolean): Fairway {
  // even steps along it, smoothed so ships do not follow the kinks of a traced line
  let p: Vec2[] = [path[0]]
  for (let i = 1, need = STEP; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    let t = need
    for (; t <= len; t += STEP) p.push([a[0] + ((b[0] - a[0]) * t) / len, a[1] + ((b[1] - a[1]) * t) / len])
    need = t - len
  }
  for (let k = 0; k < 40; k++)
    p = p.map((q, i) => {
      if (!i || i === p.length - 1) return q
      const m: Vec2 = [(p[i - 1][0] + 2 * q[0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * q[1] + p[i + 1][1]) / 4]
      return water(m[0], m[1]) ? m : q
    })
  const n = p.length
  const t = p.map((_, i): Vec2 => {
    const [a, b] = [p[Math.max(0, i - 3)], p[Math.min(n - 1, i + 3)]]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
  })
  const room = (side: number) => {
    const w = p.map((q, i) => {
      let r = 0
      while (r < 9 && water(q[0] - t[i][1] * side * (r + 0.1), q[1] + t[i][0] * side * (r + 0.1))) r += 0.1
      return Math.max(0, r - MARGIN)
    })
    // the narrowest within a ship's length or three, then eased, so a line of ships closes up in good time
    const low = w.map((_, i) => Math.min(...w.slice(Math.max(0, i - 3), i + 4)))
    return low.map((_, i) => {
      const near = low.slice(Math.max(0, i - 3), i + 4)
      return Math.min(w[i], near.reduce((a, b) => a + b, 0) / near.length)
    })
  }
  const [left, right] = [room(-1), room(1)]
  const at = (s: number): Reach => {
    const f = Math.max(0, Math.min(n - 1.001, s / STEP))
    const i = Math.floor(f)
    const u = f - i
    const mix = (a: number, b: number) => a + (b - a) * u
    const [tx, tz] = [mix(t[i][0], t[i + 1][0]), mix(t[i][1], t[i + 1][1])]
    const l = Math.hypot(tx, tz) || 1
    return { x: mix(p[i][0], p[i + 1][0]), z: mix(p[i][1], p[i + 1][1]), tx: tx / l, tz: tz / l, left: mix(left[i], left[i + 1]), right: mix(right[i], right[i + 1]) }
  }
  const find = (x: number, z: number) => {
    let best = 0
    let d = Infinity
    p.forEach((q, i) => {
      const e = (q[0] - x) ** 2 + (q[1] - z) ** 2
      if (e < d) [d, best] = [e, i]
    })
    return { s: best * STEP, lat: (x - p[best][0]) * -t[best][1] + (z - p[best][1]) * t[best][0] }
  }
  return { length: (n - 1) * STEP, at, find }
}

export type Fleet = { unit: number; faction: string; state?: string; s: number }
/** Two fleets at blows: where on the river they meet, and which way each has the other (+1 down the path). */
export type Meeting = { a: number; b: number; at: number; toward: [number, number] }

/** How far apart along the river (map units) two fleets may lie and still be in the same fight. */
const REACH = 45

/** The fights of a phase. They meet at an objective marked near by (`marks`, by distance along the river), or half way. */
export function meetings(fleets: Fleet[], marks: number[]): Meeting[] {
  const out: Meeting[] = []
  fleets.forEach((a, i) =>
    fleets.slice(i + 1).forEach((b) => {
      if (a.faction === b.faction || (a.state !== 'fighting' && b.state !== 'fighting') || Math.abs(a.s - b.s) > REACH) return
      const [lo, hi] = [Math.min(a.s, b.s) - 12, Math.max(a.s, b.s) + 12]
      const mark = marks.find((m) => m > lo && m < hi)
      const dir = b.s >= a.s ? 1 : -1
      out.push({ a: a.unit, b: b.unit, at: mark ?? (a.s + b.s) / 2, toward: [dir, -dir] })
    }),
  )
  return out
}
