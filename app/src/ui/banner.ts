import glyphs from '../data/banner-glyphs.json'
import type { BannerSpec } from '../schema/catalog'

/**
 * Draws a belligerent's banner procedurally (no copied artwork):
 * - field + char: East Asian war banner with a toothed "flame" border and a large character
 * - field + jerusalem-cross: gold cross potent with four crosslets on white
 * - field + none: plain coloured banner (e.g. Ayyubid yellow)
 * - tug: horse-tail standard (drawn as a 2D icon; the globe shows it in 3D)
 * Used for the 3D flags (CanvasTexture) and, via data URLs, for 2D UI chips.
 */
/** Canvas size for a banner at height h: a portrait panel, plus room for streamers if it has them. */
export function bannerSize(spec: BannerSpec, h: number): [number, number] {
  const panel = Math.round(h * 0.8)
  return [spec.kind === 'field' && (spec.tails ?? 0) > 0 ? Math.round(panel * 2.15) : panel, h]
}

/** `flip` puts the hoist (pole side) on the right, so streamers trail to the left; text stays readable. */
export function drawBanner(spec: BannerSpec, w = 128, h = 160, flip = false): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const fg = spec.fg ?? '#f6efe0'

  if (spec.kind === 'tug') {
    // horse-tail standard (tug): a gold trident tip, a gilt disc, and a long bell-shaped mass of
    // horse hair hanging from it, combed into strands and shaded from the crown down
    g.clearRect(0, 0, w, h)
    const cx = w / 2
    const s = Math.max(1, w / 64)
    // pole
    g.fillStyle = '#4a3624'
    g.fillRect(cx - w * 0.03, h * 0.12, w * 0.06, h * 0.88)
    // trident (三叉): a centre blade and two curved side prongs
    g.fillStyle = '#e2bc58'
    g.strokeStyle = '#6b4c17'
    g.lineWidth = s
    g.beginPath()
    g.moveTo(cx, 0)
    g.lineTo(cx + w * 0.05, h * 0.09)
    g.lineTo(cx + w * 0.03, h * 0.14)
    g.lineTo(cx - w * 0.03, h * 0.14)
    g.lineTo(cx - w * 0.05, h * 0.09)
    g.closePath()
    g.fill()
    g.stroke()
    for (const d of [-1, 1]) {
      g.beginPath()
      g.moveTo(cx + d * w * 0.03, h * 0.14)
      g.quadraticCurveTo(cx + d * w * 0.2, h * 0.13, cx + d * w * 0.17, h * 0.03)
      g.quadraticCurveTo(cx + d * w * 0.13, h * 0.1, cx + d * w * 0.02, h * 0.1)
      g.closePath()
      g.fill()
      g.stroke()
    }
    // gilt disc the hair hangs from
    g.beginPath()
    g.ellipse(cx, h * 0.17, w * 0.17, h * 0.035, 0, 0, Math.PI * 2)
    g.fill()
    g.stroke()
    // the hair: a bell, wide at the shoulder, tapering to a ragged hem
    const top = h * 0.19
    const bot = h * 0.92
    const bell = (t: number) => w * (0.14 + 0.24 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5) - 0.06 * t)
    g.beginPath()
    g.moveTo(cx - bell(0), top)
    for (let i = 1; i <= 20; i++) {
      const t = i / 20
      g.lineTo(cx - bell(t), top + (bot - top) * t)
    }
    for (let i = 0; i <= 12; i++) {
      const x = cx - bell(1) + (2 * bell(1) * i) / 12
      g.lineTo(x, bot - (i % 2 ? h * 0.05 : 0))
    }
    for (let i = 20; i >= 0; i--) {
      const t = i / 20
      g.lineTo(cx + bell(t), top + (bot - top) * t)
    }
    g.closePath()
    const hair = g.createLinearGradient(0, top, 0, bot)
    hair.addColorStop(0, '#8d8478')
    hair.addColorStop(0.25, spec.color)
    hair.addColorStop(1, '#d9d2c4')
    g.fillStyle = hair
    g.fill()
    g.lineWidth = 1.4 * s
    g.strokeStyle = '#2c2318'
    g.stroke()
    // combed strands
    g.save()
    g.clip()
    g.lineWidth = 0.9 * s
    for (let i = -7; i <= 7; i++) {
      const u = i / 7
      g.strokeStyle = i % 2 ? 'rgba(70,58,44,0.5)' : 'rgba(255,255,255,0.55)'
      g.beginPath()
      g.moveTo(cx + u * w * 0.12, top)
      g.bezierCurveTo(cx + u * w * 0.36, top + (bot - top) * 0.35, cx + u * w * 0.3, top + (bot - top) * 0.7, cx + u * w * 0.34, bot)
      g.stroke()
    }
    g.restore()
    return c
  }

  if (spec.kind === 'field' && (spec.tails ?? 0) > 0) {
    drawStreamerBanner(g, spec, w, h, flip)
    return c
  }

  if (spec.fly === 'tongues') {
    // two rounded tongues on the fly, split by a round-ended notch; the rest stays transparent
    const r = h * 0.18
    const n = h * 0.14
    const nx = w * 0.58
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(w - r, 0)
    g.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2)
    g.lineTo(nx, h / 2 - n)
    g.arc(nx, h / 2, n, -Math.PI / 2, Math.PI / 2, true)
    g.lineTo(w - r, h - 2 * r)
    g.arc(w - r, h - r, r, -Math.PI / 2, Math.PI / 2)
    g.lineTo(0, h)
    g.closePath()
    g.clip()
  }
  g.fillStyle = spec.color
  g.fillRect(0, 0, w, h)

  if (spec.emblem === 'crescent') {
    // white crescent near the hoist, horns towards the fly
    const R = Math.min(w, h) * 0.27
    const cx = w * 0.27
    const cy = h / 2
    g.fillStyle = fg
    g.beginPath()
    g.arc(cx, cy, R, 0, Math.PI * 2)
    g.arc(cx + R * 0.24, cy, R * 0.76, 0, Math.PI * 2, true)
    g.fill('evenodd')
  } else if (spec.emblem === 'char') {
    // border band with a fine inner rule (cloth trim), not saw teeth
    const b = Math.min(w, h) * 0.09
    g.strokeStyle = fg
    g.globalAlpha = 0.85
    g.lineWidth = b
    g.strokeRect(b / 2, b / 2, w - b, h - b)
    g.globalAlpha = 0.55
    g.lineWidth = Math.max(1, w / 90)
    g.strokeRect(b * 1.55, b * 1.55, w - b * 3.1, h - b * 3.1)
    g.globalAlpha = 1
    g.fillStyle = fg
    drawChar(g, spec.char ?? '', spec.script, w * 0.5, h * 0.52, w * 0.6)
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

/**
 * Song-style banner after 大駕鹵簿圖書: a red panel with a gold border band and a
 * white emblem, and flame-edged streamers with ringed cuffs trailing from the fly.
 */
function drawStreamerBanner(g: CanvasRenderingContext2D, spec: BannerSpec, w: number, h: number, flip: boolean) {
  const fg = spec.fg ?? '#f6efe0'
  const gold = '#e2b04a'
  const pw = Math.round(h * 0.8) // panel width
  g.save()
  if (flip) {
    g.translate(w, 0)
    g.scale(-1, 1)
  }
  // streamers first, so the panel overlaps their roots
  const n = spec.tails ?? 3
  for (let i = 0; i < n; i++) {
    const y0 = h * (0.16 + (i * 0.5) / Math.max(1, n - 1)) * 0.9
    const pts: [number, number][] = []
    const bot: [number, number][] = []
    const steps = 48
    for (let j = 0; j <= steps; j++) {
      const t = j / steps
      const x = pw - 4 + t * (w - pw)
      const cy = y0 + Math.sin(t * Math.PI * 2.4 + i * 0.9) * h * 0.06 * t - t * h * 0.08
      const hw = h * 0.09 * (1 - t * 0.75) * (1 + 0.28 * Math.max(0, Math.sin(t * 46)))
      pts.push([x, cy - hw])
      bot.push([x, cy + hw])
    }
    g.beginPath()
    pts.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)))
    bot.reverse().forEach(([x, y]) => g.lineTo(x, y))
    g.closePath()
    g.fillStyle = spec.color
    g.fill()
    g.lineWidth = Math.max(1.2, h / 70)
    g.strokeStyle = gold
    g.stroke()
    // ringed cuffs along the streamer
    g.strokeStyle = fg
    g.lineWidth = Math.max(1.5, h / 50)
    bot.reverse()
    for (let j = 8; j < steps; j += 9) {
      g.beginPath()
      g.moveTo(pts[j][0], pts[j][1])
      g.lineTo(bot[j][0], bot[j][1])
      g.stroke()
    }
  }
  // panel with gold border band and an inner white rule
  g.fillStyle = spec.color
  g.fillRect(0, 0, pw, h)
  const b = h * 0.075
  g.strokeStyle = gold
  g.lineWidth = b
  g.strokeRect(b / 2, b / 2, pw - b, h - b)
  g.strokeStyle = fg
  g.lineWidth = Math.max(1, h / 90)
  g.strokeRect(b * 1.5, b * 1.5, pw - b * 3, h - b * 3)
  const sh = g.createLinearGradient(0, 0, pw, 0)
  sh.addColorStop(0, 'rgba(0,0,0,0.14)')
  sh.addColorStop(0.6, 'rgba(255,255,255,0.05)')
  sh.addColorStop(1, 'rgba(0,0,0,0.12)')
  g.fillStyle = sh
  g.fillRect(0, 0, pw, h)
  g.restore()
  if (spec.emblem === 'char') {
    g.fillStyle = fg
    drawChar(g, spec.char ?? '', spec.script, flip ? w - pw / 2 : pw / 2, h * 0.52, pw * 0.64)
  }
}

/**
 * Draw one banner character centred at (cx, cy), `size` px per em, in the period script:
 * outlines from banner-glyphs.json (漢隸 / 仿宋, extracted by tools/fonts/build_banner_glyphs.py),
 * falling back to the brush 楷 web font for 'kai' or any character not extracted.
 */
export function drawChar(g: CanvasRenderingContext2D, ch: string, script: string | undefined, cx: number, cy: number, size: number) {
  const glyph = script && script !== 'kai' ? (glyphs as Record<string, Record<string, { d: string; adv: number }>>)[script]?.[ch] : undefined
  if (glyph) {
    g.save()
    g.translate(cx - (glyph.adv * size) / 2, cy - size / 2)
    g.scale(size, size)
    const path = new Path2D(glyph.d)
    g.fill(path)
    // 仿宋 is a light book face: thicken it to the weight of a character cut for a banner
    if (script === 'fangsong') {
      g.strokeStyle = g.fillStyle
      g.lineWidth = 0.035
      g.lineJoin = 'round'
      g.stroke(path)
    }
    g.restore()
    return
  }
  g.font = `700 ${Math.round(size * 0.92)}px "LXGW WenKai TC", "Kaiti TC", "STKaiti", serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(ch, cx, cy + size * 0.02)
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
export function bannerDataUrl(spec: BannerSpec, flip = false): string {
  // don't cache a fallback-font rendering: key includes whether the font is ready
  const key = JSON.stringify(spec) + flip + document.fonts.check(BANNER_FONT, '宋')
  let u = urlCache.get(key)
  if (!u) {
    const [w, h] = bannerSize(spec, 120)
    u = drawBanner(spec, w, h, flip).toDataURL()
    urlCache.set(key, u)
  }
  return u
}
