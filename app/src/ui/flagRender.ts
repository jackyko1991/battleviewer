import * as THREE from 'three'
import type { BannerSpec } from '../schema/catalog'
import { drawBanner } from './banner'

/**
 * Renders a belligerent's standard as a lit 3D model (one shared offscreen WebGL context)
 * and returns it as a transparent PNG sprite for the 2D map:
 * - cloth panels: wind-rippled silk (sheen, double-sided) on a pole, texture from drawBanner
 * - Song banners (武經總要): lacquered pole, 鎞首 spear tip, 纛頭 feather tuft, three flame-edged 火焰腳
 * - tug: gold trident tip, ring, a hanging mass of horse-hair strands
 *
 * Sprite frame (world units): the pole stands at x = 0 from y = 0 to POLE; the sprite spans
 * x ∈ [-extent, extent], y ∈ [BOTTOM, TOP], so callers can place it with the pole base on a pin.
 */
export const POLE = 3
export const TOP = 3.55
export const BOTTOM = -0.05
const PPU = 96 // pixels per world unit
const YAW = 0.42 // camera swings round the pole for a 3/4 view

export interface FlagSprite {
  url: string
  extent: number
}

let renderer: THREE.WebGLRenderer | null | undefined
function getRenderer() {
  if (renderer !== undefined) return renderer
  try {
    const canvas = document.createElement('canvas')
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.setClearColor(0x000000, 0)
  } catch {
    renderer = null
  }
  return renderer
}

const cache = new Map<string, FlagSprite | null>()

/** `flip` lets the cloth fly to the left of the pole (for the left-hand flag of a crossed pair). */
export function renderFlag(spec: BannerSpec, flip = false): FlagSprite | null {
  const key = JSON.stringify(spec) + flip
  if (cache.has(key)) return cache.get(key)!
  const r = getRenderer()
  if (!r) return null
  const dir = flip ? -1 : 1
  const scene = new THREE.Scene()
  const disposables: { dispose(): void }[] = []
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x)

  // light: warm sky fill + a key from upper front-left + a cool rim from behind
  scene.add(new THREE.HemisphereLight(0xfff3dc, 0x6b5a44, 1.25))
  const key1 = new THREE.DirectionalLight(0xfff1d8, 2.4)
  key1.position.set(-2.5, 4, 5)
  scene.add(key1)
  const rim = new THREE.DirectionalLight(0xcfe0ff, 0.9)
  rim.position.set(3, 2, -4)
  scene.add(rim)

  const tug = spec.kind === 'tug'
  const streamers = spec.kind === 'field' && (spec.tails ?? 0) > 0
  const poleColor = new THREE.Color(spec.pole ?? (tug ? '#5b4632' : '#5a4330'))
  const poleTop = tug ? POLE - 0.1 : POLE

  // pole
  const pole = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.035, 0.045, poleTop, 12)),
    track(new THREE.MeshStandardMaterial({ color: poleColor, roughness: spec.pole ? 0.32 : 0.7, metalness: 0.05 })),
  )
  pole.position.y = poleTop / 2
  scene.add(pole)

  const gold = track(new THREE.MeshStandardMaterial({ color: 0xd8b25a, roughness: 0.28, metalness: 0.85 }))
  let extent = 0.6

  if (tug) {
    extent = 0.7
    buildTug(scene, spec, gold, track)
  } else {
    // finial
    if (spec.finial === 'spear-tuft') buildSpearTuft(scene, gold, track)
    else {
      const knob = new THREE.Mesh(track(new THREE.SphereGeometry(0.07, 16, 12)), gold)
      knob.position.y = POLE + 0.05
      scene.add(knob)
    }
    // cloth panel
    const portrait = spec.emblem === 'char'
    const ph = portrait || streamers ? 1.2 : 0.95
    const pw = streamers ? ph * 0.8 : portrait ? ph * 0.8 : 1.35
    const [tw, th] = streamers ? [Math.round(256 * 0.8), 256] : portrait ? [205, 256] : [340, 240]
    const tex = track(new THREE.CanvasTexture(drawBanner(spec, tw, th)))
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    const silk = (map: THREE.Texture, alpha = false) =>
      track(
        new THREE.MeshPhysicalMaterial({
          map,
          side: THREE.DoubleSide,
          roughness: 0.62,
          sheen: 1,
          sheenRoughness: 0.45,
          sheenColor: new THREE.Color(0xfff0d0),
          alphaTest: alpha ? 0.5 : 0,
        }),
      )
    const top = POLE - 0.12
    const wave = (u: number, v: number) => 0.13 * Math.sin(Math.PI * 2.1 * u - 0.5 + v * 0.9) * Math.pow(u, 0.85)
    scene.add(new THREE.Mesh(track(clothGeometry(pw, ph, top, dir, wave)), silk(tex, spec.fly === 'tongues')))
    extent = pw + 0.25

    if (streamers) {
      const n = spec.tails ?? 3
      const rtex = track(new THREE.CanvasTexture(drawStreamer(spec)))
      rtex.colorSpace = THREE.SRGBColorSpace
      const len = 1.75
      for (let i = 0; i < n; i++) {
        const v = n === 1 ? 0.5 : 0.18 + (0.64 * i) / (n - 1)
        const y0 = top - v * ph
        const z0 = wave(1, v)
        scene.add(new THREE.Mesh(track(ribbonGeometry(pw, y0, z0, len, 0.2, i, dir)), silk(rtex, true)))
      }
      extent = pw + len * 0.98 + 0.15
    }
  }

  // camera: orthographic, swung round the pole; frame covers the pole's both sides
  const half = (TOP - BOTTOM) / 2 // ortho bounds are relative to the camera, which sits at mid-height
  const cam = new THREE.OrthographicCamera(-extent, extent, half, -half, 0.1, 50)
  cam.position.set(Math.sin(YAW * dir) * 8, (TOP + BOTTOM) / 2, Math.cos(YAW) * 8)
  cam.lookAt(0, (TOP + BOTTOM) / 2, 0)
  const W = Math.round(extent * 2 * PPU)
  const H = Math.round((TOP - BOTTOM) * PPU)
  r.setPixelRatio(1)
  r.setSize(W, H, false)
  r.render(scene, cam)
  const url = r.domElement.toDataURL('image/png')
  disposables.forEach((d) => d.dispose())
  const sprite = { url, extent }
  cache.set(key, sprite)
  return sprite
}

/** A rectangular cloth hanging from the pole at x = 0, flying towards `dir`, rippled by `wave(u, v)`. */
function clothGeometry(pw: number, ph: number, top: number, dir: number, wave: (u: number, v: number) => number) {
  const g = new THREE.PlaneGeometry(1, 1, 48, 36)
  const pos = g.attributes.position
  const uv = g.attributes.uv
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5 // 0 at the pole
    const v = 0.5 - pos.getY(i) // 0 at the top
    const sag = 0.06 * u * u
    pos.setXYZ(i, dir * (0.04 + u * pw * (1 - 0.03 * Math.sin(u * 3))), top - v * ph - sag, wave(u, v))
    // keep text readable when flying left: hoist side shows the texture's right edge
    if (dir < 0) uv.setX(i, 1 - uv.getX(i))
  }
  g.computeVertexNormals()
  return g
}

/** A streamer (火焰腳) leaving the fly edge, twisting and undulating as it trails in the wind. */
function ribbonGeometry(x0: number, y0: number, z0: number, len: number, wid: number, i: number, dir: number) {
  const seg = 64
  const positions: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  for (let j = 0; j <= seg; j++) {
    const t = j / seg
    const x = x0 + t * len * 0.98
    const y = y0 - 0.32 * t * t + 0.07 * Math.sin(t * 7 + i * 1.3) * t
    const z = z0 + 0.2 * Math.sin(t * 9.5 + i * 2.1) * (0.25 + t)
    const tw = 0.9 * Math.sin(t * 6 + i) * t // twist about the ribbon's length
    const hw = wid / 2
    for (const s of [-1, 1]) {
      positions.push(dir * x, y + s * hw * Math.cos(tw), z + s * hw * Math.sin(tw))
      uvs.push(t, s < 0 ? 0 : 1)
    }
    if (j < seg) {
      const a = j * 2
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** Texture for one streamer: tapering, flame-scalloped edges, gold edging and pale cuffs. Alpha = shape. */
function drawStreamer(spec: BannerSpec) {
  const L = 512
  const Hh = 64
  const c = document.createElement('canvas')
  c.width = L
  c.height = Hh
  const g = c.getContext('2d')!
  const top: [number, number][] = []
  const bot: [number, number][] = []
  for (let j = 0; j <= 120; j++) {
    const t = j / 120
    const x = t * L
    const scallop = 1 + 0.35 * Math.max(0, Math.sin(t * 52))
    const hw = (Hh / 2 - 3) * (1 - 0.82 * t) * scallop
    top.push([x, Hh / 2 - Math.min(hw, Hh / 2 - 1)])
    bot.push([x, Hh / 2 + Math.min(hw, Hh / 2 - 1)])
  }
  g.beginPath()
  top.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)))
  ;[...bot].reverse().forEach(([x, y]) => g.lineTo(x, y))
  g.closePath()
  g.fillStyle = spec.color
  g.fill()
  g.lineWidth = 4
  g.strokeStyle = '#e2b04a'
  g.stroke()
  g.strokeStyle = spec.fg ?? '#f6efe0'
  g.lineWidth = 7
  for (let j = 18; j < 110; j += 22) {
    g.beginPath()
    g.moveTo(top[j][0], top[j][1] + 2)
    g.lineTo(bot[j][0], bot[j][1] - 2)
    g.stroke()
  }
  return c
}

/** 武經總要 pole top: 鎞首 (a long spear-like tip) over 纛頭 (a tuft of dark feathers). */
function buildSpearTuft(scene: THREE.Scene, gold: THREE.Material, track: <T extends { dispose(): void }>(x: T) => T) {
  const tip = new THREE.Mesh(track(new THREE.ConeGeometry(0.075, 0.42, 4)), gold)
  tip.position.y = POLE + 0.36
  tip.rotation.y = Math.PI / 4
  scene.add(tip)
  const collar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.05, 0.1, 12)), gold)
  collar.position.y = POLE + 0.12
  scene.add(collar)
  const feather = track(new THREE.MeshStandardMaterial({ color: 0x2f2420, roughness: 0.85 }))
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2
    const out = 0.16 + 0.06 * Math.sin(i * 2.7)
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, POLE + 0.08, 0),
      new THREE.Vector3(Math.cos(a) * out * 0.6, POLE + 0.02, Math.sin(a) * out * 0.6),
      new THREE.Vector3(Math.cos(a) * out, POLE - 0.2 - 0.05 * Math.cos(i), Math.sin(a) * out),
    ])
    scene.add(new THREE.Mesh(track(new THREE.TubeGeometry(curve, 10, 0.022, 5)), feather))
  }
}

/** Horse-tail standard (tug): trident tip, gold ring, and a mass of long hair strands swaying in the wind. */
function buildTug(scene: THREE.Scene, spec: BannerSpec, gold: THREE.Material, track: <T extends { dispose(): void }>(x: T) => T) {
  const top = POLE - 0.1
  const mid = new THREE.Mesh(track(new THREE.ConeGeometry(0.07, 0.5, 6)), gold)
  mid.position.y = top + 0.45
  scene.add(mid)
  for (const s of [-1, 1]) {
    const prong = new THREE.Mesh(track(new THREE.ConeGeometry(0.04, 0.26, 5)), gold)
    prong.position.set(s * 0.15, top + 0.3, 0)
    scene.add(prong)
  }
  const bar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 8)), gold)
  bar.rotation.z = Math.PI / 2
  bar.position.y = top + 0.17
  scene.add(bar)
  const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.13, 0.035, 10, 32)), gold)
  ring.rotation.x = Math.PI / 2
  ring.position.y = top
  scene.add(ring)

  const base = new THREE.Color(spec.color)
  const strands = 90
  for (let i = 0; i < strands; i++) {
    const a = (i / strands) * Math.PI * 2 + Math.sin(i * 12.9) * 0.2
    const r0 = 0.11 * Math.sqrt(Math.abs(Math.sin(i * 5.3)))
    const len = 1.35 + 0.3 * Math.abs(Math.sin(i * 4.1))
    const sway = 0.12 + 0.05 * Math.sin(i * 1.7) // a light wind
    const spread = 0.1 + 0.06 * Math.sin(i * 3.3)
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 6; k++) {
      const t = k / 6
      pts.push(
        new THREE.Vector3(
          Math.cos(a) * (r0 + spread * t) + sway * t * t + 0.02 * Math.sin(t * 5 + i),
          top - 0.02 - len * t,
          Math.sin(a) * (r0 + spread * t * 0.8),
        ),
      )
    }
    const shade = base.clone().offsetHSL(0, 0, -0.08 * Math.abs(Math.sin(i * 7.3)))
    const mat = track(new THREE.MeshStandardMaterial({ color: shade, roughness: 0.5 }))
    scene.add(new THREE.Mesh(track(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 18, 0.024 - 0.004 * Math.sin(i), 5)), mat))
  }
}


let compassUrl: string | null | undefined
/**
 * A brass-and-ink compass rose rendered in 3D (top-down, lit from the upper left like the
 * flags): parchment card, brass bezel with ticks, ridged star points (north in red), domed boss.
 * Returned as a transparent PNG data URL, cached.
 */
export function renderCompass(): string | null {
  if (compassUrl !== undefined) return compassUrl
  const r = getRenderer()
  if (!r) return (compassUrl = null)
  const scene = new THREE.Scene()
  const disposables: { dispose(): void }[] = []
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x)
  scene.add(new THREE.HemisphereLight(0xfff3dc, 0x6b5a44, 1.1))
  const key = new THREE.DirectionalLight(0xfff1d8, 2.6)
  key.position.set(-3, 4, 6)
  scene.add(key)

  const brass = track(new THREE.MeshStandardMaterial({ color: 0xc9a55a, roughness: 0.32, metalness: 0.85 }))
  const ink = track(new THREE.MeshStandardMaterial({ color: 0x4a3a26, roughness: 0.55, metalness: 0.1 }))
  const red = track(new THREE.MeshStandardMaterial({ color: 0xa8321f, roughness: 0.5, metalness: 0.1 }))
  const card = track(new THREE.MeshStandardMaterial({ color: 0xf1e4c3, roughness: 0.95 }))

  // card and bezel (geometry in the XY plane, +z towards the camera)
  const disc = new THREE.Mesh(track(new THREE.CylinderGeometry(1, 1, 0.06, 64)), card)
  disc.rotation.x = Math.PI / 2
  scene.add(disc)
  const bezel = new THREE.Mesh(track(new THREE.TorusGeometry(1.0, 0.07, 16, 96)), brass)
  bezel.position.z = 0.05
  scene.add(bezel)
  const inner = new THREE.Mesh(track(new THREE.TorusGeometry(0.8, 0.018, 8, 96)), ink)
  inner.position.z = 0.04
  scene.add(inner)
  const tick = track(new THREE.BoxGeometry(0.018, 0.1, 0.03))
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2
    const t = new THREE.Mesh(tick, ink)
    const rr = i % 4 === 0 ? 0.86 : 0.88
    t.position.set(Math.sin(a) * rr, Math.cos(a) * rr, 0.05)
    t.rotation.z = -a
    t.scale.y = i % 4 === 0 ? 1.6 : 0.8
    scene.add(t)
  }

  // ridged star points: two facets meeting along a raised ridge, so one side catches the light
  const point = (len: number, half: number, rise: number) => {
    const g = new THREE.BufferGeometry()
    const v = [
      // left facet: centre-ridge, tip, left base
      0, 0, rise, 0, len, 0.04, -half, half * 0.9, 0.04,
      // right facet
      0, 0, rise, half, half * 0.9, 0.04, 0, len, 0.04,
    ]
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    g.computeVertexNormals()
    return track(g)
  }
  const main = point(0.92, 0.17, 0.22)
  const diag = point(0.6, 0.11, 0.14)
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(diag, brass)
    m.rotation.z = -Math.PI / 4 - (i * Math.PI) / 2
    scene.add(m)
  }
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(main, i === 0 ? red : ink)
    m.rotation.z = -(i * Math.PI) / 2
    m.position.z = 0.02
    scene.add(m)
  }
  const boss = new THREE.Mesh(track(new THREE.SphereGeometry(0.09, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2)), brass)
  boss.rotation.x = Math.PI / 2
  boss.position.z = 0.1
  scene.add(boss)

  const cam = new THREE.OrthographicCamera(-1.12, 1.12, 1.12, -1.12, 0.1, 20)
  cam.position.set(0, 0, 8)
  cam.lookAt(0, 0, 0)
  r.setPixelRatio(1)
  r.setSize(256, 256, false)
  r.render(scene, cam)
  compassUrl = r.domElement.toDataURL('image/png')
  disposables.forEach((d) => d.dispose())
  return compassUrl
}
