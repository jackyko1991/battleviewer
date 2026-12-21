import { useEffect, useState } from 'react'
import * as THREE from 'three'
import type { Battle } from '../schema/battle'

/**
 * Land cover traced from satellite imagery (tools/terrain/clean_imagery.py), for battles with
 * terrain.imagery: a soft colour map for the ground, a cover map (R forest, G field greenness,
 * B water) for the shader and for placing trees, and the measured water colour.
 * The square covers the DEM: x and z from -half to +half (battle units), row 0 = north (-z).
 */
export type LandCover = {
  tint: THREE.Texture
  cover: THREE.Texture
  pixels: Uint8ClampedArray
  size: number
  half: number
  water: THREE.Color
}

const cache = new Map<string, Promise<LandCover | null>>()

function load(dem: string, half: number): Promise<LandCover | null> {
  let p = cache.get(dem)
  if (p) return p
  const base = `${import.meta.env.BASE_URL}terrain/${dem}`
  p = Promise.all([
    new THREE.TextureLoader().loadAsync(`${base}-tint.jpg`),
    fetch(`${base}-cover.png`).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))),
    fetch(`${base}-cover.json`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))),
  ])
    .then(async ([tint, blob, meta]: [THREE.Texture, Blob, { water: [number, number, number] }]) => {
      tint.colorSpace = THREE.SRGBColorSpace
      tint.anisotropy = 8
      const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
      const canvas = document.createElement('canvas')
      canvas.width = bmp.width
      canvas.height = bmp.height
      const g = canvas.getContext('2d', { willReadFrequently: true })!
      g.drawImage(bmp, 0, 0)
      const pixels = g.getImageData(0, 0, bmp.width, bmp.height).data
      const cover = new THREE.CanvasTexture(canvas)
      cover.colorSpace = THREE.NoColorSpace
      const water = new THREE.Color().setRGB(meta.water[0], meta.water[1], meta.water[2], THREE.SRGBColorSpace)
      return { tint, cover, pixels, size: bmp.width, half, water }
    })
    .catch(() => null)
  cache.set(dem, p)
  return p
}

/** The battle's traced land cover: undefined while loading, null if the battle has none (or it failed). */
export function useLandCover(battle: Battle): LandCover | null | undefined {
  const dem = battle.terrain.imagery ? battle.terrain.dem : undefined
  const half = battle.meta.mapSize[0] / 2
  const [land, setLand] = useState<LandCover | null | undefined>(dem ? undefined : null)
  useEffect(() => {
    if (!dem) return setLand(null)
    let live = true
    load(dem, half).then((l) => live && setLand(l))
    return () => {
      live = false
    }
  }, [dem, half])
  return land
}

/** Cover at world (x, z): forest density, field greenness, water, each 0..1. */
export function coverAt(land: LandCover, x: number, z: number): [number, number, number] {
  const n = land.size
  const i = Math.min(n - 1, Math.max(0, Math.floor(((x + land.half) / (2 * land.half)) * n)))
  const j = Math.min(n - 1, Math.max(0, Math.floor(((z + land.half) / (2 * land.half)) * n)))
  const o = (j * n + i) * 4
  return [land.pixels[o] / 255, land.pixels[o + 1] / 255, land.pixels[o + 2] / 255]
}

const satCache = new Map<string, Promise<THREE.Texture | null>>()
/** The modern satellite image (2016) for the optional "today" layer, loaded on first request. */
export function useSatellite(battle: Battle, wanted: boolean): THREE.Texture | null {
  const dem = battle.terrain.imagery ? battle.terrain.dem : undefined
  const [tex, setTex] = useState<THREE.Texture | null>(null)
  useEffect(() => {
    if (!dem || !wanted) return
    let p = satCache.get(dem)
    if (!p) {
      p = new THREE.TextureLoader()
        .loadAsync(`${import.meta.env.BASE_URL}terrain/${dem}-sat.jpg`)
        .then((t) => {
          t.colorSpace = THREE.SRGBColorSpace
          t.anisotropy = 8
          return t
        })
        .catch(() => null)
      satCache.set(dem, p)
    }
    let live = true
    p.then((t) => live && setTex(t))
    return () => {
      live = false
    }
  }, [dem, wanted])
  return tex
}
