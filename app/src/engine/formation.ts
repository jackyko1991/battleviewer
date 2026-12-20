import { hash } from './hash'
import type { Formation } from '../schema/battle'

/** Men represented by one wargame block (Stage A). Stage B replaces blocks with instanced soldiers. */
export const MEN_PER_BLOCK = 1000
export const MAX_BLOCKS_PER_UNIT = 24
export const BLOCK_SPACING = 2.2

export function blocksFor(strengthMax: number, strengthMin: number): number {
  const mid = (strengthMin + strengthMax) / 2
  return Math.max(1, Math.min(MAX_BLOCKS_PER_UNIT, Math.round(mid / MEN_PER_BLOCK)))
}

/**
 * Local slot offsets (x = right, z = back) for n blocks in a formation, facing -z.
 * Results are written into `out` (length >= 2n) to avoid per-frame allocation.
 */
export function formationSlots(formation: Formation, n: number, out: Float32Array): void {
  const s = BLOCK_SPACING
  switch (formation) {
    case 'column': {
      const w = Math.min(2, n)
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
      const r = formation === 'garrison' ? Math.max(2, n * 0.35) : Math.max(6, n * 1.4)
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
      const ranks = n > 12 ? 3 : n > 5 ? 2 : 1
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
