import { hash } from './hash'
import type { Formation } from '../schema/battle'

/** Men represented by one wargame block (Stage A). Stage B replaces blocks with instanced soldiers. */
export const MEN_PER_BLOCK = 1000
export const MAX_BLOCKS_PER_UNIT = 24
/** On a true-scale map a block is only ~70 m wide, so an army may show more of them. */
export const MAX_BLOCKS_REAL = 72
export const BLOCK_SPACING = 2.2

export function blocksFor(strengthMax: number, strengthMin: number, cap = MAX_BLOCKS_PER_UNIT): number {
  const mid = (strengthMin + strengthMax) / 2
  return Math.max(1, Math.min(cap, Math.round(mid / MEN_PER_BLOCK)))
}

/**
 * Local slot offsets (x = right, z = back) for n blocks in a formation, facing -z.
 * Results are written into `out` (length >= 2n) to avoid per-frame allocation.
 */
export function formationSlots(formation: Formation, n: number, out: Float32Array, k = 1): void {
  const s = BLOCK_SPACING * k
  switch (formation) {
    case 'column': {
      const w = Math.min(n > 40 ? 4 : 2, n)
      for (let i = 0; i < n; i++) set(out, i, ((i % w) - (w - 1) / 2) * s, Math.floor(i / w) * s)
      break
    }
    case 'square': {
      const w = Math.ceil(Math.sqrt(n))
      for (let i = 0; i < n; i++) set(out, i, ((i % w) - (w - 1) / 2) * s, (Math.floor(i / w) - (w - 1) / 2) * s)
      break
    }
    case 'wedge': {
      let row = 0
      let i = 0
      while (i < n) {
        const inRow = row + 1
        for (let k = 0; k < inRow && i < n; k++, i++) set(out, i, (k - row / 2) * s, row * s * 0.9)
        row++
      }
      break
    }
    case 'siege-ring':
    case 'garrison': {
      const r = (formation === 'garrison' ? Math.max(2, n * 0.35) : Math.max(6, n * 1.4)) * k
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        set(out, i, Math.cos(a) * r, Math.sin(a) * r)
      }
      break
    }
    case 'convoy': {
      for (let i = 0; i < n; i++) set(out, i, (i % 2 ? 0.6 : -0.6) * s, i * s * 0.8)
      break
    }
    case 'scattered': {
      for (let i = 0; i < n; i++) set(out, i, hash(i * 7.1) * s * 4, hash(i * 3.3 + 1) * s * 4)
      break
    }
    case 'line':
    default: {
      const ranks = n > 40 ? 5 : n > 12 ? 3 : n > 5 ? 2 : 1
      const w = Math.ceil(n / ranks)
      for (let i = 0; i < n; i++) set(out, i, ((i % w) - (w - 1) / 2) * s, Math.floor(i / w) * s)
    }
  }
}

function set(out: Float32Array, i: number, x: number, z: number) {
  out[i * 2] = x
  out[i * 2 + 1] = z
}

export { hash }

export interface Footprint {
  pos: readonly [number, number] | number[]
  size: readonly [number, number] | number[]
}

/**
 * Siege ring around the structure at `center` (world x, z), written as offsets from `center`:
 * the radius clears the target's walls; when one row can't hold every block, the rest form
 * further rows outside it; slots that would fall inside any other structure (a neighbouring
 * city across the river, a fort) are skipped, so a ring never runs through someone's walls.
 * `ok` rules out other ground (water). At true scale the blocks stand in divisions of seven abreast.
 * Returns the outer radius used (for placing the unit's banner/label on the ring).
 */
export function siegeRing(center: readonly number[], n: number, structures: Footprint[], out: Float32Array, k = 1, ok?: (x: number, z: number) => boolean): number {
  const inside = (x: number, z: number, f: Footprint, pad: number) =>
    Math.abs(x - f.pos[0]) < f.size[0] / 2 + pad && Math.abs(z - f.pos[1]) < f.size[1] / 2 + pad
  const target = structures.find((f) => inside(center[0], center[1], f, 1))
  const others = structures.filter((f) => f !== target)
  // true scale: centred on the walls themselves, not on the army's map position beside them
  const [ox, oz] = target && k < 1 ? [target.pos[0] - center[0], target.pos[1] - center[1]] : [0, 0]
  // k < 1 (true scale): the line runs just beyond the moat, rows a few hundred metres apart
  let r = target ? Math.hypot(target.size[0], target.size[1]) / 2 + (k < 1 ? 1.2 : 4) : Math.max(6, n * 0.9) * k
  const picked: [number, number][] = []
  for (let row = 0; row < (k < 1 ? 10 : 6) && picked.length < n; row++, r += BLOCK_SPACING * 1.5 * (k < 1 ? 0.19 : 1)) {
    const cap = Math.max(6, Math.floor((2 * Math.PI * r) / (BLOCK_SPACING * 1.3 * (k < 1 ? 0.29 : 1))))
    const free: [number, number][] = []
    for (let i = 0; i < cap; i++) {
      if (k < 1 && i % 10 > 6) continue // the gap between two divisions
      const a = (i / cap) * Math.PI * 2 + (k < 1 ? 0 : row * 0.35)
      const x = ox + Math.cos(a) * r
      const z = oz + Math.sin(a) * r
      if (target && k < 1 && inside(center[0] + x, center[1] + z, target, 2.4)) continue // the moat's inner bank
      if (!others.some((f) => inside(center[0] + x, center[1] + z, f, 2)) && (!ok || ok(center[0] + x, center[1] + z))) free.push([x, z])
    }
    const need = n - picked.length
    // spread the blocks evenly over this row's free slots
    const take = Math.min(need, free.length)
    for (let k = 0; k < take; k++) picked.push(free[Math.floor((k * free.length) / take)])
  }
  for (let i = 0; i < n; i++) {
    const p = picked[i] ?? [Math.cos(i) * r, Math.sin(i) * r]
    set(out, i, p[0], p[1])
  }
  return r
}

/**
 * Garrison manning the walls of the structure at `center`: blocks spread evenly along a
 * rectangle just inside the walls (offsets from `center`). Without a structure, a small circle.
 */
export function garrisonSlots(center: readonly number[], n: number, structures: Footprint[], out: Float32Array, k = 1): void {
  const target = structures.find(
    (f) => Math.abs(center[0] - f.pos[0]) < f.size[0] / 2 + 1 && Math.abs(center[1] - f.pos[1]) < f.size[1] / 2 + 1,
  )
  if (!target) {
    const r = Math.max(2, n * 0.35)
    for (let i = 0; i < n; i++) set(out, i, Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r)
    return
  }
  const hw = target.size[0] / 2 - 1.7 * k
  const hd = target.size[1] / 2 - 1.7 * k
  const per = 4 * (hw + hd)
  for (let i = 0; i < n; i++) {
    let t = ((i + 0.5) / n) * per
    let x: number
    let z: number
    if (t < 2 * hw) [x, z] = [-hw + t, -hd]
    else if ((t -= 2 * hw) < 2 * hd) [x, z] = [hw, -hd + t]
    else if ((t -= 2 * hd) < 2 * hw) [x, z] = [hw - t, hd]
    else [x, z] = [-hw, hd - (t - 2 * hw)]
    set(out, i, target.pos[0] - center[0] + x, target.pos[1] - center[1] + z)
  }
}
