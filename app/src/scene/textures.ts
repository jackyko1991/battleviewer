import * as THREE from 'three'

/**
 * Poly Haven CC0 PBR sets (1K, see content/credits.json), loaded once and shared.
 * Textures are created synchronously and fill in when their image arrives (no Suspense).
 */
export type PbrSet = 'grass_ground' | 'aerial_ground_rock' | 'brick_wall_02' | 'ceramic_roof_01'
export interface Pbr {
  map: THREE.Texture
  normalMap: THREE.Texture
  roughnessMap: THREE.Texture
}

const loader = new THREE.TextureLoader()
const cache = new Map<string, Pbr>()
const base = `${import.meta.env.BASE_URL}textures/`

/** One PBR set with its own repeat (each distinct repeat gets its own texture objects). */
export function pbr(set: PbrSet, repeat = 1): Pbr {
  const key = `${set}@${repeat}`
  let p = cache.get(key)
  if (!p) {
    const load = (kind: string, srgb: boolean) => {
      const t = loader.load(`${base}${set}_${kind}_1k.jpg`)
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.repeat.set(repeat, repeat)
      t.anisotropy = 8
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      return t
    }
    p = { map: load('diff', true), normalMap: load('nor_gl', false), roughnessMap: load('rough', false) }
    cache.set(key, p)
  }
  return p
}

/**
 * Box geometry whose UVs are in world units / `tile`, so a texture keeps the same scale on a
 * long wall and a small tower (BoxGeometry would stretch one copy over each face).
 */
export function worldBox(sx: number, sy: number, sz: number, tile: number) {
  const g = new THREE.BoxGeometry(sx, sy, sz)
  const uv = g.attributes.uv
  // face order: +x, -x, +y, -y, +z, -z; 4 vertices each
  const dims: [number, number][] = [
    [sz, sy],
    [sz, sy],
    [sx, sz],
    [sx, sz],
    [sx, sy],
    [sx, sy],
  ]
  for (let f = 0; f < 6; f++)
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v
      uv.setXY(i, (uv.getX(i) * dims[f][0]) / tile, (uv.getY(i) * dims[f][1]) / tile)
    }
  return g
}
