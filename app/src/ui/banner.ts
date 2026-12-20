import type { BannerSpec } from '../schema/catalog'

/**
 * Draws a belligerent's banner procedurally (no copied artwork):
 * - field + char: East Asian war banner with a toothed "flame" border and a large character
 * - field + jerusalem-cross: gold cross potent with four crosslets on white
 * - field + none: plain coloured banner (e.g. Ayyubid yellow)
 * - tug: horse-tail standard (drawn as a 2D icon; the globe shows it in 3D)
 * Used for the 3D flags (CanvasTexture) and, via data URLs, for 2D UI chips.
 */
export function drawBanner(spec: BannerSpec, w = 128, h = 160): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const fg = spec.fg ?? '#f6efe0'

  if (spec.kind === 'tug') {
    // horse-tail standard: gold trident tip, a ring, nine outlined tails hanging from it
    g.clearRect(0, 0, w, h)
    const cx = w / 2
    g.fillStyle = '#5b4632'
    g.fillRect(cx - w * 0.025, h * 0.1, w * 0.05, h * 0.9)
    g.fillStyle = '#c9a54a'
    g.beginPath()
    g.moveTo(cx, 0)
    g.lineTo(cx - w * 0.09, h * 0.16)
    g.lineTo(cx + w * 0.09, h * 0.16)
    g.fill()
    g.fillRect(cx - w * 0.16, h * 0.16, w * 0.32, h * 0.035)
    g.lineWidth = Math.max(1.5, w / 60)
    g.strokeStyle = 'rgba(60,45,30,0.55)'
    for (let i = 0; i < 9; i++) {
      const t = i / 8 - 0.5
      const x0 = cx + t * w * 0.3
      const x1 = cx + t * w * 0.78
      const y0 = h * 0.2
      const y1 = h * (0.86 - Math.abs(t) * 0.18)
      g.beginPath()
      g.moveTo(x0 - w * 0.03, y0)
      g.quadraticCurveTo(x1 - w * 0.07, (y0 + y1) / 2, x1, y1)
      g.quadraticCurveTo(x1 + w * 0.05, (y0 + y1) / 2, x0 + w * 0.03, y0)
      g.closePath()
      g.fillStyle = spec.color
      g.fill()
      g.stroke()
    }
    return c
  }

  g.fillStyle = spec.color
  g.fillRect(0, 0, w, h)

  if (spec.emblem === 'char') {
    // toothed border (火焰邊) on the three free edges
    g.fillStyle = fg
    const t = Math.round(w / 9)
    for (let x = 0; x < w; x += t) tri(g, x, 0, t, t * 0.8, 'down')
    for (let x = 0; x < w; x += t) tri(g, x, h, t, t * 0.8, 'up')
    for (let y = 0; y < h; y += t) tri(g, w, y, t, t * 0.8, 'left')
    g.strokeStyle = fg
    g.lineWidth = Math.max(2, w / 40)
    g.strokeRect(w * 0.14, h * 0.14, w * 0.66, h * 0.72)
    g.fillStyle = fg
    g.font = `700 ${Math.round(w * 0.55)}px "LXGW WenKai TC", "Kaiti TC", "STKaiti", serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(spec.char ?? '', w * 0.47, h * 0.52)
  } else if (spec.emblem === 'jerusalem-cross') {
    g.fillStyle = fg
    potent(g, w / 2, h / 2, Math.min(w, h) * 0.34, Math.min(w, h) * 0.075)
    const s = Math.min(w, h) * 0.09
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const cx = w / 2 + dx * w * 0.26
      const cy = h / 2 + dy * h * 0.24
      g.fillRect(cx - s, cy - s * 0.25, s * 2, s * 0.5)
      g.fillRect(cx - s * 0.25, cy - s, s * 0.5, s * 2)
    }
  }
  // subtle cloth shading
  const sh = g.createLinearGradient(0, 0, w, 0)
  sh.addColorStop(0, 'rgba(0,0,0,0.12)')
  sh.addColorStop(0.5, 'rgba(255,255,255,0.06)')
  sh.addColorStop(1, 'rgba(0,0,0,0.10)')
  g.fillStyle = sh
  g.fillRect(0, 0, w, h)
  return c
}

function tri(g: CanvasRenderingContext2D, x: number, y: number, t: number, d: number, dir: 'up' | 'down' | 'left') {
  g.beginPath()
  if (dir === 'down') {
    g.moveTo(x, y)
    g.lineTo(x + t, y)
    g.lineTo(x + t / 2, y + d)
  } else if (dir === 'up') {
    g.moveTo(x, y)
    g.lineTo(x + t, y)
    g.lineTo(x + t / 2, y - d)
  } else {
    g.moveTo(x, y)
    g.lineTo(x, y + t)
    g.lineTo(x - d, y + t / 2)
  }
  g.fill()
}

/** Cross potent: a Greek cross whose arms end in crossbars. */
function potent(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, a: number) {
  g.fillRect(cx - r, cy - a, r * 2, a * 2)
  g.fillRect(cx - a, cy - r, a * 2, r * 2)
  const bar = r * 0.42
  g.fillRect(cx - r - a, cy - bar, a * 2, bar * 2)
  g.fillRect(cx + r - a, cy - bar, a * 2, bar * 2)
  g.fillRect(cx - bar, cy - r - a, bar * 2, a * 2)
  g.fillRect(cx - bar, cy + r - a, bar * 2, a * 2)
}

const BANNER_FONT = '700 70px "LXGW WenKai TC"'
let fontPromise: Promise<unknown> | null = null
/** Canvas text needs the web font loaded first; resolves once the banner glyphs are available. */
export function ensureBannerFont(): Promise<unknown> {
  fontPromise ??= document.fonts.load(BANNER_FONT, '宋曹孫劉晉秦').catch(() => undefined)
  return fontPromise
}

const urlCache = new Map<string, string>()
export function bannerDataUrl(spec: BannerSpec): string {
  // don't cache a fallback-font rendering: key includes whether the font is ready
  const key = JSON.stringify(spec) + document.fonts.check(BANNER_FONT, '宋')
  let u = urlCache.get(key)
  if (!u) {
    u = drawBanner(spec, 96, 120).toDataURL()
    urlCache.set(key, u)
  }
  return u
}
