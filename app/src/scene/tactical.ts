import { useEffect } from 'react'
import * as THREE from 'three'
import { catmullRom } from '../engine/terrain'
import type { Battle, Front, Phase, Vec2 } from '../schema/battle'

/**
 * The operations map painted onto the ground (Hearts-of-Iron style): faction zones as a translucent
 * tint, and fronts with their teeth, drawn into two map-sized canvases that the terrain and water
 * shaders sample by map position. Painted into the ground, they follow every hill and bank, and
 * cannot z-fight. `zones` tints the ground colour (lit); `lines` is laid over the lit result (crisp).
 * Canvas row 0 is the north edge (-z), like the land-cover images.
 */
const SIZE = 2048

function makeLayer() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return { canvas, ctx: canvas.getContext('2d')!, tex }
}

let layers: { zones: ReturnType<typeof makeLayer>; lines: ReturnType<typeof makeLayer> } | null = null
/** The shared overlay textures (created on first use). */
export function tacticalLayers() {
  if (!layers) layers = { zones: makeLayer(), lines: makeLayer() }
  return layers
}

/** Paint the phase's zones and fronts (or clear them). Call from inside the scene. */
export function useTacticalOverlay(battle: Battle, phase: Phase, show: boolean) {
  useEffect(() => {
    const { zones, lines } = tacticalLayers()
    const half = battle.meta.mapSize[0] / 2
    const k = SIZE / (2 * half)
    const P = ([x, z]: Vec2): [number, number] => [(x + half) * k, (z + half) * k]
    const color = new Map(battle.factions.map((f) => [f.id, f.color]))
    zones.ctx.clearRect(0, 0, SIZE, SIZE)
    lines.ctx.clearRect(0, 0, SIZE, SIZE)
    if (show) {
      for (const z of phase.zones) {
        const c = color.get(z.faction) ?? '#888'
        const path = new Path2D()
        z.polygon.forEach((p, i) => (i ? path.lineTo(...P(p)) : path.moveTo(...P(p))))
        path.closePath()
        // later zones replace earlier ones underneath them
        zones.ctx.globalCompositeOperation = 'destination-out'
        zones.ctx.fillStyle = '#000'
        zones.ctx.fill(path)
        zones.ctx.globalCompositeOperation = 'source-over'
        zones.ctx.fillStyle = withAlpha(c, 0.2)
        zones.ctx.fill(path)
        // the border: a soft band of the colour, then a fine line
        lines.ctx.lineJoin = 'round'
        lines.ctx.strokeStyle = withAlpha(c, 0.28)
        lines.ctx.lineWidth = 9
        lines.ctx.stroke(path)
        lines.ctx.strokeStyle = withAlpha(lighten(c, 0.25), 0.85)
        lines.ctx.lineWidth = 2
        lines.ctx.stroke(path)
      }
      for (const f of phase.fronts) drawFront(lines.ctx, f, color.get(f.faction) ?? '#888', P, k)
    }
    zones.tex.needsUpdate = true
    lines.tex.needsUpdate = true
  }, [battle, phase, show])
}

/** A front line: a dark-edged band in the faction's colour with teeth facing the enemy. */
function drawFront(ctx: CanvasRenderingContext2D, f: Front, c: string, P: (p: Vec2) => [number, number], k: number) {
  const pts = f.closed ? [...f.path, f.path[0], f.path[1]] : f.path
  let s = catmullRom(pts, 16)
  if (f.closed) s = s.slice(0, s.length - 16) // the duplicated lead-in closes the ring smoothly
  const px = s.map(P)
  ctx.lineJoin = ctx.lineCap = 'round'
  const stroke = (w: number, style: string) => {
    ctx.beginPath()
    px.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)))
    ctx.strokeStyle = style
    ctx.lineWidth = w
    ctx.stroke()
  }
  // teeth first (under the band's dark edge), every ~TOOTH px
  const toward = f.toward ?? (f.closed ? centroid(f.path) : null)
  const TOOTH = 20
  const LEN = 13
  ctx.fillStyle = c
  let acc = 0
  for (let i = 1; i < s.length; i++) {
    const [ax, az] = s[i - 1]
    const [bx, bz] = s[i]
    const seg = Math.hypot(bx - ax, bz - az) * k
    acc += seg
    if (acc < TOOTH || seg === 0) continue
    acc = 0
    const tx = (bx - ax) / (seg / k)
    const tz = (bz - az) / (seg / k)
    let nx = -tz // right-hand normal: going east (+x), it points south (+z)
    let nz = tx
    if (toward && nx * (toward[0] - bx) + nz * (toward[1] - bz) < 0) {
      nx = -nx
      nz = -nz
    }
    const [cx, cy] = P([bx, bz])
    ctx.beginPath()
    ctx.moveTo(cx - tx * 7, cy - tz * 7)
    ctx.lineTo(cx + nx * LEN, cy + nz * LEN)
    ctx.lineTo(cx + tx * 7, cy + tz * 7)
    ctx.closePath()
    ctx.fill()
  }
  stroke(11, 'rgba(14, 10, 6, 0.85)')
  stroke(7, c)
  stroke(1.5, withAlpha(lighten(c, 0.6), 0.7))
}

function centroid(pts: Vec2[]): Vec2 {
  let x = 0
  let z = 0
  for (const p of pts) {
    x += p[0]
    z += p[1]
  }
  return [x / pts.length, z / pts.length]
}

export function withAlpha(hex: string, a: number) {
  const c = new THREE.Color(hex).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace) // (THREE.Color stores linear)
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${a})`
}
export function lighten(hex: string, t: number) {
  return '#' + new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), t).getHexString()
}
export function darken(hex: string, t: number) {
  return '#' + new THREE.Color(hex).lerp(new THREE.Color('#000000'), t).getHexString()
}
