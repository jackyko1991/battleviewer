import * as THREE from 'three'

/**
 * The battlefield's ground materials (tools/textures/build_ground.py) as two texture arrays, one layer
 * per material, so six materials cost the terrain shader two texture units:
 *   colour: RGB (sRGB), height in alpha (alpha is stored linear)
 *   surface: normal x, y in RG, roughness in B, ambient occlusion in A
 * `mean` is each material's average linear colour: the shader divides by it, so a texture adds only its
 * detail to the painted ground colour and can fade to nothing with distance.
 */
export const GROUND = ['lush', 'dry', 'forest', 'mud', 'earth', 'cliff'] as const
const N = 1024

function array(n: number, data: Uint8Array<ArrayBuffer>, srgb: boolean) {
  const t = new THREE.DataArrayTexture(data, n, n, GROUND.length)
  t.format = THREE.RGBAFormat
  t.type = THREE.UnsignedByteType
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

const flat = (px: number[]) => new Uint8Array(GROUND.flatMap(() => px))
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

let shared: { colour: { value: THREE.DataArrayTexture }; surface: { value: THREE.DataArrayTexture }; mean: { value: THREE.Vector3[] } } | null = null

/** Shader uniforms, filled with flat ground until the images arrive (all at once). */
export function groundTextures() {
  if (shared) return shared
  const mid = linear(128 / 255)
  const u = {
    colour: { value: array(1, flat([128, 128, 128, 128]), true) },
    surface: { value: array(1, flat([128, 128, 235, 255]), false) },
    mean: { value: GROUND.map(() => new THREE.Vector3(mid, mid, mid)) },
  }
  shared = u
  fill().then(
    ({ colour, surface, mean }) => {
      u.colour.value.dispose()
      u.surface.value.dispose()
      u.colour.value = array(N, colour, true)
      u.surface.value = array(N, surface, false)
      u.mean.value = mean
    },
    (e) => console.warn('ground textures not loaded', e),
  )
  return u
}

async function pixels(url: string) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' })
  const g = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true })!
  // row 0 of the data is v = 0: turn the image over, so its top is north
  g.setTransform(1, 0, 0, -1, 0, N)
  g.drawImage(bmp, 0, 0, N, N)
  bmp.close()
  return g.getImageData(0, 0, N, N).data
}

async function fill() {
  const layer = N * N * 4
  const colour = new Uint8Array(layer * GROUND.length)
  const surface = new Uint8Array(layer * GROUND.length)
  const lut = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255))
  const mean = await Promise.all(
    GROUND.map(async (name, k) => {
      const base = `${import.meta.env.BASE_URL}textures/ground/${name}`
      const [c, n, h] = await Promise.all([pixels(`${base}_diff.jpg`), pixels(`${base}_nrm.jpg`), pixels(`${base}_ha.jpg`)])
      const o = layer * k
      const sum = [0, 0, 0]
      for (let i = 0; i < layer; i += 4) {
        for (let j = 0; j < 3; j++) {
          colour[o + i + j] = c[i + j]
          surface[o + i + j] = n[i + j]
          sum[j] += lut[c[i + j]]
        }
        colour[o + i + 3] = h[i]
        surface[o + i + 3] = h[i + 1]
      }
      return new THREE.Vector3(...(sum.map((s) => Math.max(s / (N * N), 0.01)) as [number, number, number]))
    }),
  )
  return { colour, surface, mean }
}
