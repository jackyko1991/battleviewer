import { hash } from './hash'
import type { Formation } from '../schema/battle'
import type { Fairway } from './fleet'

/**
 * Orders of battle: which kind of troops or ship stands where in an army or a fleet. Sources and the
 * reasoning behind the numbers: docs/formations.md.
 */

/** What a block of about a thousand is (the numbers are Masses' FORM). */
export const ROLE = { foot: 1, heavy: 2, archer: 5, light: 6, command: 7 } as const
export type Post = {
  /** right and back of the army's middle, in block spacings; the army faces -z */
  x: number
  z: number
  role: number
  /** Carries its division's standard (one to a commander, as 黑韃事略 has it). */
  flag?: boolean
}

/** An army shared out by arm; `horse` is the mounted share. */
export function shares(n: number, horse: number) {
  const command = n > 7 ? 1 : 0
  const mounted = Math.min(n - command, Math.round(n * horse))
  // three in ten of the horse are armoured lancers in the van; the rest scout, hold the wings or wait
  const van = Math.round(mounted * 0.3)
  const screen = Math.round(mounted * 0.18)
  const reserve = Math.round(mounted * 0.16)
  const wings = mounted - van - screen - reserve
  return { command, van, screen, reserve, wings, foot: n - command - mounted }
}

/** Divisions of foot side by side: spears and shields in front, bows and crossbows shooting over them. */
function footLine(out: Post[], n: number, z0: number, wide = 5, gap = 1.3): { width: number; depth: number } {
  if (!n) return { width: 0, depth: 0 }
  const d = Math.max(1, Math.round(n / 15))
  const width = d * wide + (d - 1) * gap
  let depth = 0
  for (let k = 0, i = 0; k < d; k++) {
    const m = Math.floor(n / d) + (k < n % d ? 1 : 0)
    const rows = Math.ceil(m / wide)
    depth = Math.max(depth, rows)
    const cx = k * (wide + gap) - (width - wide) / 2
    for (let j = 0; j < m; j++, i++) {
      const row = Math.floor(j / wide)
      const across = Math.min(wide, m - row * wide)
      out.push({ x: cx + (j % wide) - (across - 1) / 2, z: z0 + row * 1.05, role: rows > 1 && row === rows - 1 ? ROLE.archer : ROLE.foot, flag: row === 0 && j === wide >> 1 })
    }
  }
  return { width, depth }
}

/** A body of horse: heavy in the leading rows, light behind; every other rank set over so they can pass through one another. */
function horseBody(out: Post[], n: number, x0: number, z0: number, wide: number, heavy: number, slant = 0) {
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / wide)
    const across = Math.min(wide, n - row * wide)
    const c = (i % wide) - (across - 1) / 2
    out.push({ x: x0 + c * 1.12 + (row % 2) * 0.3, z: z0 + row * 1.15 + c * slant, role: i < heavy ? ROLE.heavy : ROLE.light, flag: i === across >> 1 })
  }
}

/** The posts of an army of n blocks in the open field, on the march or broken. */
export function armyOrder(formation: Formation, n: number, horse: number): Post[] {
  const out: Post[] = []
  const s = shares(n, horse)
  if (formation === 'scattered') {
    // broken: knots of whoever is left, the horse farthest off
    const kinds = armyOrder('line', n, horse).map((p) => p.role)
    kinds.forEach((role, i) => {
      const k = hash(Math.floor(i / 4) * 5.7) * 2
      const r = (role === ROLE.light || role === ROLE.heavy ? 1.3 : 0.8) * Math.sqrt(n)
      out.push({ x: (k + hash(i * 7.1) * 0.5) * r, z: (hash(Math.floor(i / 4) * 3.3 + 1) * 2 + hash(i * 2.9) * 0.5) * r, role })
    })
    return out
  }
  if (formation === 'column' || formation === 'convoy') {
    // on the march: scouts far ahead and abreast, the van, the foot by divisions, headquarters, the rear guard
    let z = 0
    for (let i = 0; i < s.screen; i++) out.push({ x: (i % 2 ? 1 : -1) * (2.6 + (i % 3)), z: -3 + i * 1.7, role: ROLE.light })
    const body = (m: number, wide: number, role: (row: number, rows: number) => number) => {
      const rows = Math.ceil(m / wide)
      for (let i = 0; i < m; i++) {
        const row = Math.floor(i / wide)
        out.push({ x: (i % wide) - (Math.min(wide, m - row * wide) - 1) / 2, z: z + row * 1.1, role: role(row, rows), flag: i === wide >> 1 })
      }
      if (m) z += rows * 1.1 + 0.8
    }
    body(s.van, 3, () => ROLE.heavy)
    const divisions = Math.max(1, Math.round(s.foot / 15))
    for (let k = 0; k < divisions; k++) {
      if (k === divisions >> 1) body(s.command, 1, () => ROLE.command)
      body(Math.floor(s.foot / divisions) + (k < s.foot % divisions ? 1 : 0), 3, (row, rows) => (row > rows * 0.6 ? ROLE.archer : ROLE.foot))
    }
    body(s.wings, 3, () => ROLE.light)
    body(s.reserve, 3, () => ROLE.heavy)
    const mid = z / 2
    return out.map((p) => ({ ...p, z: p.z - mid }))
  }
  if (formation === 'square') {
    // all-round defence: spears outside, bows within, the general and the horse in the middle
    const w = Math.ceil(Math.sqrt(n))
    const cells = Array.from({ length: n }, (_, i): [number, number] => [(i % w) - (w - 1) / 2, Math.floor(i / w) - (Math.ceil(n / w) - 1) / 2])
    const order = cells.map((c, i) => ({ c, i, r: Math.max(Math.abs(c[0]), Math.abs(c[1])) })).sort((a, b) => a.r - b.r)
    order.forEach(({ c, r }, k) => {
      const role = k < s.command ? ROLE.command : k < s.command + s.van + s.screen + s.reserve + s.wings ? ROLE.heavy : r > (w - 1) / 2 - 0.6 ? ROLE.foot : ROLE.archer
      out.push({ x: c[0], z: c[1], role, flag: k % 12 === 1 })
    })
    return out
  }
  // in the field: foot in the centre by divisions, horse thrown forward on both wings, armoured horse before
  // the centre, light horse spread in front of it all, the general and his reserve behind
  const foot = footLine(out, s.foot, 0)
  const edge = foot.width / 2
  horseBody(out, s.van, 0, -2.6 - Math.ceil(s.van / 5) * 0.6, 5, s.van)
  for (const side of [-1, 1]) {
    const m = side < 0 ? Math.ceil(s.wings / 2) : Math.floor(s.wings / 2)
    const wide = m > 4 ? 3 : 2
    horseBody(out, m, side * (edge + 1.4 + (wide * 1.12) / 2), -1.6, wide, Math.ceil(m * 0.3), -side * 0.45)
  }
  const reach = edge + 5
  for (let i = 0; i < s.screen; i++) out.push({ x: ((i + 0.5) / s.screen - 0.5) * 2 * reach + hash(i * 3.1), z: -6.4 + hash(i * 5.3) * 1.6 + Math.abs((i + 0.5) / s.screen - 0.5) * 2, role: ROLE.light })
  if (s.command) out.push({ x: 0, z: foot.depth * 1.05 + 0.7, role: ROLE.command, flag: true })
  horseBody(out, s.reserve, 0, foot.depth * 1.05 + 2, 4, s.reserve)
  return out
}

/**
 * Arms for the blocks of a siege line, from how far out each stands: foot behind their bank nearest the
 * walls (or by `depth`, how far behind the front it is), bows among them, horse outside to ride down a sally or a relief. `ring` holds (x, z) pairs.
 */
export function siegeRoles(ring: Float32Array, n: number, horse: number, depth?: number[]): { role: number; flag: boolean }[] {
  let [cx, cz] = [0, 0]
  for (let i = 0; i < n; i++) [cx, cz] = [cx + ring[i * 2] / n, cz + ring[i * 2 + 1] / n]
  const order = Array.from({ length: n }, (_, i) => ({ i, r: depth?.[i] ?? Math.hypot(ring[i * 2] - cx, ring[i * 2 + 1] - cz) })).sort((a, b) => a.r - b.r)
  const out = Array.from({ length: n }, () => ({ role: ROLE.foot as number, flag: false }))
  const mounted = Math.round(n * horse)
  order.forEach(({ i }, k) => {
    out[i] = { role: k >= n - mounted ? (k % 3 ? ROLE.light : ROLE.heavy) : k > (n - mounted) * 0.62 ? ROLE.archer : ROLE.foot, flag: i % 7 === 3 }
  })
  if (n > 7) out[order[n - 1].i] = { role: ROLE.command, flag: true }
  return out
}

/* ------------------------------------------------------------------ */

/** Ships by kind, in the order boats.ts draws them. */
export const SHIP = { tower: 0, junk: 1, fast: 2, ram: 3, raft: 4, grain: 5 } as const

/** What a fleet is made of: a kind for each of its n ships. */
export function fleetKinds(n: number, make: 'war' | 'relief' | 'rafts'): number[] {
  if (make === 'rafts') return Array.from({ length: n }, () => SHIP.raft)
  if (n < 4) return Array.from({ length: n }, () => SHIP.junk)
  const count = make === 'war' ? { tower: 0.07, ram: 0.17, fast: 0.3, grain: 0 } : { tower: 0.06, ram: 0.06, fast: 0.22, grain: 0.3 }
  const out: number[] = []
  const add = (kind: number, m: number) => { for (let i = 0; i < m; i++) out.push(kind) }
  add(SHIP.tower, Math.max(1, Math.round(n * count.tower)))
  add(SHIP.ram, Math.round(n * count.ram))
  add(SHIP.fast, Math.round(n * count.fast))
  add(SHIP.grain, Math.round(n * count.grain))
  while (out.length < n) out.push(SHIP.junk)
  return out.slice(0, n)
}

/** Ships abreast, bow to stern spacing after them, and how much of the river they spread over. */
type Rank = { ships: number[]; gap: number; spread: number }

/** Ranks from the head of the fleet to its tail (each a list of ship numbers). */
export function fleetRanks(kinds: number[], formation: Formation): Rank[] {
  const by = (k: number) => kinds.flatMap((v, i) => (v === k ? [i] : []))
  const [tower, junk, fast, ram, raft, grain] = [0, 1, 2, 3, 4, 5].map(by)
  const out: Rank[] = []
  const rows = (ships: number[], wide: number, gap: number, spread: number) => {
    while (ships.length) out.push({ ships: ships.splice(0, wide), gap, spread })
  }
  if (raft.length) {
    // a square (方陳): every raft within reach of the next
    rows(raft, Math.max(2, Math.ceil(Math.sqrt(raft.length))), 0.42, 0)
    return out
  }
  if (formation === 'line' || formation === 'siege-ring' || formation === 'wedge') {
    // across the river: fast boats out ahead, the covered rams, then the war junks in lines with the tower
    // ships in their middle; the last fast boats wait behind
    rows(fast.splice(0, Math.ceil(fast.length * 0.6)), 6, 0.5, 1)
    rows(ram, 6, 0.55, 0.7)
    const lines = Math.max(1, Math.ceil((junk.length + tower.length) / 7))
    for (let i = 0; i < lines; i++) {
      const t = tower.splice(0, Math.ceil(tower.length / (lines - i)))
      const j = junk.splice(0, Math.ceil(junk.length / (lines - i)))
      const half = j.length >> 1
      out.push({ ships: [...j.slice(0, half), ...t, ...j.slice(half)], gap: 0.72, spread: 0.8 })
    }
    rows(grain, 4, 0.66, 0.4)
    rows(fast, 4, 0.5, 1)
    return out
  }
  // under way: scouts ahead, war junks in file down both sides, whatever they guard between them, a rear guard
  rows(fast.splice(0, Math.ceil(fast.length * 0.55)), 3, 0.6, 1)
  if (junk.length > 4) rows(junk.splice(0, 3), 3, 0.6, 0.4)
  const rear = junk.splice(0, Math.min(3, junk.length >> 2))
  // the flagship in the middle of the column, not at its head
  const inside = [...ram, ...grain]
  inside.splice(inside.length >> 1, 0, ...tower)
  while (junk.length || inside.length) {
    const side = junk.splice(0, 2)
    const mid = inside.splice(0, tower.includes(inside[0]) ? 1 : side.length ? 2 : 4)
    out.push({ ships: side.length > 1 ? [side[0], ...mid, side[1]] : [...side, ...mid], gap: 0.66, spread: 0.45 })
  }
  rows(rear, 3, 0.6, 0.4)
  rows(fast, 3, 0.55, 0.9)
  return out
}

/** Half a ship's beam and its oars, by kind, in map units. */
const ROOM = [0.13, 0.1, 0.13, 0.08, 0.1, 0.07]

/**
 * Stations for a fleet about (s, lat) on the river, its head facing `dir` (+1 along the path). Ranks spread
 * over the water there is and break in two where it is too narrow. Writes (distance along, lateral) pairs.
 */
export function fleetOrder(way: Fairway, s: number, lat: number, dir: number, kinds: number[], formation: Formation, loose: number, out: Float32Array) {
  const ranks = fleetRanks(kinds, formation)
  const long = ranks.reduce((a, r) => a + r.gap, 0)
  const mid = Math.max(long / 2, Math.min(way.length - long / 2, s))
  let ahead = long / 2
  const queue = [...ranks]
  while (queue.length) {
    const r = queue.shift()!
    const here = mid + dir * ahead
    const { left, right } = way.at(here)
    const width = left + right
    const need = r.ships.reduce((a, i) => a + ROOM[kinds[i]] * 2 + 0.06, 0)
    if (r.ships.length > 1 && need > width + 0.2) {
      const half = Math.ceil(r.ships.length / 2)
      queue.unshift({ ...r, ships: r.ships.slice(0, half) }, { ...r, ships: r.ships.slice(half) })
      continue
    }
    // side by side, opened out to its share of the channel
    const open = r.ships.length > 1 ? Math.max(0, Math.min(0.8, (width * r.spread - need) / (r.ships.length - 1))) : 0
    const wing = (need + open * (r.ships.length - 1)) / 2
    const centre = Math.max(-left + wing, Math.min(right - wing, r.spread > 0.7 ? (right - left) / 2 : lat))
    let x = (width < wing * 2 ? (right - left) / 2 : centre) - wing
    r.ships.forEach((i, k) => {
      const w = ROOM[kinds[i]] * 2 + 0.06
      const c = k - (r.ships.length - 1) / 2
      out[i * 2] = here - dir * (Math.abs(c) * 0.09 + (kinds[i] === SHIP.fast ? hash(i * 3.7) * 0.25 : hash(i * 3.7) * 0.06)) + hash(i * 9.1) * loose * 3
      out[i * 2 + 1] = Math.max(-left, Math.min(right, x + w / 2 + hash(i * 5.9) * (0.03 + loose)))
      x += w + open
    })
    ahead -= r.gap
  }
}
