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

let paint: ReturnType<typeof makeLayer> | null = null
/** Static ground paint for the battle (lanes and tracks of the countryside), under the zones. */
export function groundPaint() {
  if (!paint) paint = makeLayer()
  return paint
}

/** Paint the phase's zones and fronts (or clear them). Call from inside the scene. */
export function useTacticalOverlay(battle: Battle, phase: Phase, show: boolean, lang: 'zh' | 'en') {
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
  }, [battle, phase, show, lang])
}

/**
 * A front line in one of four styles: comb (a band in the side's colour with square teeth on the
 * enemy side, as on a modern operations map), teeth (triangles), dotted (a line of posts) or line;
 * its label (the army, the work) is lettered along it.
 */
function drawFront(ctx: CanvasRenderingContext2D, f: Front, c: string, P: (p: Vec2) => [number, number], k: number) {
  const pts = f.closed ? [...f.path, f.path[0], f.path[1]] : f.path
  let s = catmullRom(pts, 16)
  if (f.closed) s = s.slice(0, s.length - 16) // the duplicated lead-in closes the ring smoothly
  const px = s.map(P)
  ctx.lineJoin = ctx.lineCap = 'round'
  const stroke = (w: number, style: string, dash: number[] = []) => {
    ctx.beginPath()
    px.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)))
    ctx.setLineDash(dash)
    ctx.strokeStyle = style
    ctx.lineWidth = w
    ctx.stroke()
    ctx.setLineDash([])
  }
  // stations every `step` px, with the unit tangent and the normal turned towards the enemy
  const toward = f.toward ?? (f.closed ? centroid(f.path) : null)
  const stations = (step: number) => {
    const out: { x: number; y: number; tx: number; ty: number; nx: number; ny: number }[] = []
    let acc = step / 2
    for (let i = 1; i < s.length; i++) {
      const [ax, az] = s[i - 1]
      const [bx, bz] = s[i]
      const len = Math.hypot(bx - ax, bz - az)
      const seg = len * k
      if (!seg) continue
      acc += seg
      if (acc < step) continue
      acc = 0
      const tx = (bx - ax) / len
      const ty = (bz - az) / len
      let nx = -ty // right-hand normal: going east (+x), it points south (+z)
      let ny = tx
      if (toward && nx * (toward[0] - bx) + ny * (toward[1] - bz) < 0) [nx, ny] = [-nx, -ny]
      const [x, y] = P([bx, bz])
      out.push({ x, y, tx, ty, nx, ny })
    }
    return out
  }
  const ink = 'rgba(14, 10, 6, 0.85)'
  const style = f.style
  if (style === 'comb') {
    // square teeth on the enemy side, then the band over their roots
    const W = 11
    for (const p of stations(13)) {
      const bx = p.x + p.nx * 6
      const by = p.y + p.ny * 6
      const q = [
        [bx - p.tx * 3, by - p.ty * 3],
        [bx - p.tx * 3 + p.nx * W, by - p.ty * 3 + p.ny * W],
        [bx + p.tx * 3 + p.nx * W, by + p.ty * 3 + p.ny * W],
        [bx + p.tx * 3, by + p.ty * 3],
      ]
      ctx.beginPath()
      q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.closePath()
      ctx.fillStyle = c
      ctx.fill()
      ctx.strokeStyle = ink
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    stroke(17, ink)
    stroke(13.5, c)
    stroke(8, withAlpha(lighten(c, 0.6), 0.95))
  } else if (style === 'teeth') {
    ctx.fillStyle = c
    for (const p of stations(20)) {
      ctx.beginPath()
      ctx.moveTo(p.x - p.tx * 7, p.y - p.ty * 7)
      ctx.lineTo(p.x + p.nx * 13, p.y + p.ny * 13)
      ctx.lineTo(p.x + p.tx * 7, p.y + p.ty * 7)
      ctx.closePath()
      ctx.fill()
    }
    stroke(11, ink)
    stroke(7, c)
    stroke(1.5, withAlpha(lighten(c, 0.6), 0.7))
  } else if (style === 'dotted') {
    // a chain of posts: a faint track, then dots in the side's colour
    stroke(3, withAlpha(c, 0.45), [2, 6])
    for (const p of stations(16)) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2)
      ctx.fillStyle = lighten(c, 0.15)
      ctx.fill()
      ctx.strokeStyle = ink
      ctx.lineWidth = 1.8
      ctx.stroke()
    }
  } else {
    stroke(10, ink)
    stroke(6.5, c)
  }
  // the label is lettered by the scene (FrontLabel in Arrows.tsx), sharp at any zoom
}

/**
 * Letter `text` along a polyline (canvas px), centred on it, each glyph turned to the line. If the
 * line runs right to left there, it is read the other way, so the text is never upside down
 * on a north-up map.
 */
export function textAlongPath(ctx: CanvasRenderingContext2D, px: [number, number][], text: string, size: number, fill: string, halo: boolean) {
  const cum = [0]
  for (let i = 1; i < px.length; i++) cum.push(cum[i - 1] + Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]))
  const L = cum[cum.length - 1]
  ctx.font = `700 ${size}px "Noto Serif TC", "Songti TC", serif`
  const glyphs = [...text]
  const widths = glyphs.map((g) => ctx.measureText(g).width + size * 0.08)
  const tw = widths.reduce((a, b) => a + b, 0)
  if (tw > L * 0.9) return
  // which way does the line run under the label's middle?
  const at = (d: number) => {
    let i = 1
    while (i < cum.length - 1 && cum[i] < d) i++
    const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)
    const [ax, ay] = px[i - 1]
    const [bx, by] = px[i]
    return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, a: Math.atan2(by - ay, bx - ax) }
  }
  const mid = at(L / 2)
  const rev = Math.cos(mid.a) < 0
  let d = L / 2 - tw / 2
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const order = rev ? [...glyphs.keys()].reverse() : [...glyphs.keys()]
  for (const gi of order) {
    const w = widths[gi]
    const p = at(d + w / 2)
    d += w
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(rev ? p.a + Math.PI : p.a)
    if (halo) {
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(10, 8, 6, 0.85)'
      ctx.strokeText(glyphs[gi], 0, 0)
    }
    ctx.fillStyle = fill
    ctx.fillText(glyphs[gi], 0, 0)
    ctx.restore()
  }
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
