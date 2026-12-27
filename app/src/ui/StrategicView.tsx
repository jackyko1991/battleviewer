import { geoDistance, geoPath, type GeoProjection } from 'd3-geo'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity } from 'd3-zoom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { strategyByWar, warById } from '../content'
import { useT } from '../i18n'
import type { War } from '../schema/catalog'
import type { Strategy } from '../schema/strategy'
import { href } from '../state/route'
import { themeVars } from '../themes'
import theatreRelief from '../data/theatre-relief.json'
import { AtlasLayers, atlasProjection, useAtlasData, type ReliefDetail } from './atlas'
import { LangToggle } from './Toggles'
import { Compass } from './HistoricalMap'
import { useFlag3d } from './useFlag3d'

/**
 * Strategic level (戰略): the war's theatre on the shared base map, in its era look (ink wash for
 * Chinese wars). Phases step through frontiers, campaign routes and the places that fell; the
 * panel explains the phase and opens its campaign (戰役) in 3D. One screen, no page scroll.
 */
type LL = [number, number] // [lat, lon]
type Phase = Strategy['phases'][number]
type Place = Strategy['places'][number]

export function StrategicView({ warId }: { warId: string }) {
  const { t, l } = useT()
  const war = warById.get(warId)
  const strategy = strategyByWar.get(warId)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [hover, setHover] = useState<string | null>(null)

  useEffect(() => {
    if (!playing || !strategy) return
    const id = setTimeout(() => {
      if (index >= strategy.phases.length - 1) setPlaying(false)
      else setIndex(index + 1)
    }, 5200)
    return () => clearTimeout(id)
  }, [playing, index, strategy])

  useEffect(() => {
    if (!strategy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(strategy.phases.length - 1, i + 1))
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1))
      if (e.key === 'Escape') location.hash = href({ kind: 'home' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [strategy])

  if (!war) return <div className="loading">{t('notFound')}</div>
  const phase = strategy?.phases[index]
  const ink = war.theme === 'ink-wash'

  return (
    <div className={`strat theme-${war.theme}${ink ? ' ink' : ''}`} style={themeVars(war.theme)}>
      <header className="strat-top">
        <a className="btn-back" href={href({ kind: 'home' })}>
          ← {t('allWars')}
        </a>
        <div className="strat-title">
          <span className="strat-level">{t('strategicLevel')}</span>
          <h1>{l(war.title)}</h1>
          <span className="strat-period">{l(war.period)}</span>
        </div>
        <LangToggle />
      </header>

      <div className="strat-main">
        <StrategicMap war={war} strategy={strategy} phase={phase} hover={hover} setHover={setHover} ink={ink} />
        <aside className="strat-panel">
          {phase ? (
            <PhasePanel war={war} strategy={strategy!} phase={phase} setHover={setHover} />
          ) : (
            <section className="strat-phase">
              <p className="strat-desc">{l(war.summary)}</p>
            </section>
          )}
          <Campaigns war={war} current={phase?.campaign} />
        </aside>
      </div>

      {strategy && (
        <footer className="strat-timeline">
          <div className="strat-controls">
            <button className="btn-icon" onClick={() => setIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label={t('prev')}>
              <i className="sym">◀</i>
            </button>
            <button className="btn-play" onClick={() => setPlaying(!playing)}>
              <i className="sym">{playing ? '❚❚' : '▶'}</i> {t(playing ? 'pause' : 'play')}
            </button>
            <button
              className="btn-icon"
              onClick={() => setIndex(Math.min(strategy.phases.length - 1, index + 1))}
              disabled={index === strategy.phases.length - 1}
              aria-label={t('next')}
            >
              <i className="sym">▶</i>
            </button>
          </div>
          <YearTrack strategy={strategy} index={index} onPick={(i) => (setIndex(i), setPlaying(false))} />
        </footer>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function PhasePanel({ war, strategy, phase, setHover }: { war: War; strategy: Strategy; phase: Phase; setHover: (id: string | null) => void }) {
  const { t, l } = useT()
  const byId = new Map(strategy.places.map((p) => [p.id, p]))
  return (
    <section className="strat-phase" key={phase.id}>
      <div className="strat-phase-head">
        <span className="strat-years">{phase.start === phase.end ? phase.start : `${phase.start}–${phase.end}`}</span>
        <span className={`badge conf-${phase.confidence}`}>{t(phase.confidence)}</span>
      </div>
      <h2>{l(phase.title)}</h2>
      <p className="strat-desc">{l(phase.desc)}</p>
      {phase.focus.length > 0 && (
        <ul className="strat-places">
          {phase.focus.map((id) => {
            const p = byId.get(id)
            return p ? (
              <li key={id} onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover(null)} title={p.note ? l(p.note) : undefined}>
                <PlaceGlyph kind={p.kind} color={factionColor(strategy, p.faction)} size={11} />
                {l(p.name)}
              </li>
            ) : null
          })}
        </ul>
      )}
      {phase.sources.length > 0 && (
        <p className="strat-sources">
          <span>{t('sources')}</span> {phase.sources.map((s) => `〔${s}〕`).join(' ')}
        </p>
      )}
      <span className="sr-only">{l(war.title)}</span>
    </section>
  )
}

function Campaigns({ war, current }: { war: War; current?: string }) {
  const { t, l } = useT()
  return (
    <section className="strat-campaigns">
      <h3>{t('campaigns')}</h3>
      <ol>
        {war.campaigns.map((c) => (
          <li key={c.id} className={`${c.id === current ? 'on ' : ''}${c.battle ? 'ready' : 'soon'}`}>
            <div>
              <span className="campaign-date">{l(c.date)}</span>
              <strong>{l(c.title)}</strong>
              <p>{l(c.teaser)}</p>
            </div>
            {c.battle ? (
              <a className="btn-seal" href={href({ kind: 'battle', id: c.battle })}>
                {t('enter')} →
              </a>
            ) : (
              <span className="soon-tag">{t('comingSoon')}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Ruler timeline in the home page's style: fine rule, year ticks, serif years, phase diamonds, a bookmark on the current phase. */
function YearTrack({ strategy, index, onPick }: { strategy: Strategy; index: number; onPick: (i: number) => void }) {
  const { l } = useT()
  const first = strategy.phases[0].start
  const last = strategy.phases[strategy.phases.length - 1].end
  const lo = Math.floor(first / 5) * 5
  const hi = Math.ceil((last + 1) / 5) * 5
  const x = (y: number) => `${((y - lo) / (hi - lo)) * 100}%`
  const ticks = []
  for (let y = lo; y <= hi; y++) ticks.push(y)
  const cur = strategy.phases[index]
  // span from this phase's diamond to the middle of its last year, stopping short of the next diamond
  const next = strategy.phases[index + 1]
  const spanEnd = Math.max(cur.start + 0.5, Math.min(cur.end + 0.5, next ? next.start + 0.5 - 0.7 : Infinity))
  return (
    <div className="strat-track">
      <div className="strat-rule">
        <span className="strat-span" style={{ left: x(cur.start + 0.5), width: `calc(${x(spanEnd)} - ${x(cur.start + 0.5)})` }} />
        {ticks.map((y) => (
          <span key={y} className={`strat-tick${y % 10 === 0 ? ' major' : y % 5 === 0 ? ' mid' : ''}`} style={{ left: x(y) }}>
            {y % 10 === 0 && <em>{y}</em>}
          </span>
        ))}
        {strategy.phases.map((p, i) => (
          <button
            key={p.id}
            className={`strat-node${i === index ? ' on' : ''}${i < index ? ' past' : ''}`}
            style={{ left: x(p.start + 0.5) }}
            onClick={() => onPick(i)}
            title={`${p.start}–${p.end} ${l(p.title)}`}
            aria-label={`${p.start} ${l(p.title)}`}
          />
        ))}
        <span className={`strat-bookmark${(cur.start - lo) / (hi - lo) > 0.62 ? ' flip' : ''}`} style={{ left: x(cur.start + 0.5) }}>
          <b>{cur.start === cur.end ? cur.start : `${cur.start}–${String(cur.end).slice(-2)}`}</b> {l(cur.title)}
        </span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Map                                                                  */
/* ------------------------------------------------------------------ */

const factionColor = (s: Strategy | undefined, id?: string) => s?.factions.find((f) => f.id === id)?.color ?? '#4a4038'

/** Catmull–Rom through screen points, resampled, for smooth campaign routes. */
function smooth(pts: [number, number][], steps = 10): [number, number][] {
  if (pts.length < 2) return pts
  if (pts.length === 2) {
    const [a, b] = pts
    return Array.from({ length: steps + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps] as [number, number])
  }
  const out: [number, number][] = []
  const P = [pts[0], ...pts, pts[pts.length - 1]]
  for (let i = 1; i < P.length - 2; i++)
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
      out.push([f(P[i - 1][0], P[i][0], P[i + 1][0], P[i + 2][0]), f(P[i - 1][1], P[i][1], P[i + 1][1], P[i + 2][1])])
    }
  out.push(pts[pts.length - 1])
  return out
}

/** An open arrowhead (chevron) at the end of a polyline: `len` back along the route, `half` either side. */
function chevron(pts: [number, number][], len: number, half: number) {
  const tip = pts[pts.length - 1]
  // direction from a point roughly `len` back, so curves don't skew the head
  let k = pts.length - 2
  while (k > 0 && Math.hypot(tip[0] - pts[k][0], tip[1] - pts[k][1]) < len) k--
  const dx = tip[0] - pts[k][0]
  const dy = tip[1] - pts[k][1]
  const d = Math.hypot(dx, dy) || 1
  const [ux, uy] = [dx / d, dy / d]
  const bx = tip[0] - ux * len
  const by = tip[1] - uy * len
  const f = (x: number, y: number) => `${x.toFixed(2)},${y.toFixed(2)}`
  return `M${f(bx - uy * half, by + ux * half)} L${f(tip[0], tip[1])} L${f(bx + uy * half, by - ux * half)}`
}

/** Drop the last `cut` px of a polyline so an arrowhead stops short of its target marker. */
function trimEnd(pts: [number, number][], cut: number): [number, number][] {
  const out = [...pts]
  let left = cut
  while (out.length > 2 && left > 0) {
    const a = out[out.length - 2]
    const b = out[out.length - 1]
    const d = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (d > left) {
      out[out.length - 1] = [b[0] - ((b[0] - a[0]) / d) * left, b[1] - ((b[1] - a[1]) / d) * left]
      break
    }
    out.pop()
    left -= d
  }
  return out
}

/** A tapered brush arrow along `pts`: thin tail, swelling body, broad head. Returns path data. */
function taperedArrow(pts: [number, number][], w0: number, w1: number) {
  const n = pts.length
  const len: number[] = [0]
  for (let i = 1; i < n; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const total = len[n - 1] || 1
  w1 = Math.min(w1, total / 9) // short routes get a smaller arrow
  w0 = Math.min(w0, w1 * 0.4)
  const head = Math.min(total * 0.35, w1 * 2.8)
  // body stops where the head starts
  const L: [number, number][] = []
  const R: [number, number][] = []
  let tip: [number, number] = pts[n - 1]
  let base: [number, number] = pts[n - 1]
  let dir: [number, number] = [1, 0]
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(n - 1, i + 1)]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const d = Math.hypot(dx, dy) || 1
    const nx = -dy / d
    const ny = dx / d
    if (len[i] > total - head) {
      base = pts[i]
      dir = [dx / d, dy / d]
      break
    }
    const t = len[i] / total
    const w = (w0 + (w1 - w0) * Math.sqrt(t)) / 2
    L.push([pts[i][0] + nx * w, pts[i][1] + ny * w])
    R.push([pts[i][0] - nx * w, pts[i][1] - ny * w])
  }
  tip = pts[n - 1]
  // aim the head from its base to the tip so a curving route doesn't skew it
  {
    const d = Math.hypot(tip[0] - base[0], tip[1] - base[1]) || 1
    dir = [(tip[0] - base[0]) / d, (tip[1] - base[1]) / d]
  }
  const hw = w1 * 1.15
  const [nx, ny] = [-dir[1], dir[0]]
  const f = (p: [number, number]) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`
  return (
    `M${f(L[0] ?? base)} ` +
    L.slice(1).map((p) => `L${f(p)}`).join(' ') +
    ` L${f([base[0] + nx * hw, base[1] + ny * hw])} L${f(tip)} L${f([base[0] - nx * hw, base[1] - ny * hw])} ` +
    [...R].reverse().map((p) => `L${f(p)}`).join(' ') +
    ' Z'
  )
}

function StrategicMap(props: {
  war: War
  strategy: Strategy | undefined
  phase: Phase | undefined
  hover: string | null
  setHover: (id: string | null) => void
  ink: boolean
}) {
  const { war, strategy, phase, hover, setHover } = props
  const { t, l } = useT()
  const wrap = useRef<HTMLDivElement>(null!)
  const svg = useRef<SVGSVGElement>(null!)
  const layer = useRef<SVGGElement>(null!)
  const [size, setSize] = useState({ w: 900, h: 600 })
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const k = view.k
  const [showPlate, setShowPlate] = useState(false)
  const { land, rivers } = useAtlasData()
  const r3d = useFlag3d()

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  // frame the theatre (or ±8° round the war's location if it has no strategic data yet)
  const projection = useMemo(() => {
    const [[s0, w0], [n0, e0]] = strategy?.theatre ?? [
      [war.location[0] - 8, war.location[1] - 10],
      [war.location[0] + 8, war.location[1] + 10],
    ]
    // keep the theatre clear of the legend in the bottom-left corner
    return atlasProjection().fitExtent(
      [
        [LEGEND_X + LEGEND_W + 16, 30],
        [size.w - 30, size.h - 30],
      ],
      { type: 'MultiPoint', coordinates: [[w0, s0], [e0, n0], [w0, n0], [e0, s0]] },
    )
  }, [strategy, war, size])
  const path = useMemo(() => geoPath(projection), [projection])
  const pt = (a: LL): [number, number] => (projection([a[1], a[0]]) as [number, number]) ?? [0, 0]
  const landD = useMemo(() => (land ? (path(land) ?? '') : ''), [land, path])

  useEffect(() => {
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 8])
      .translateExtent([
        [-size.w * 0.3, -size.h * 0.3],
        [size.w * 1.3, size.h * 1.3],
      ])
      .on('zoom', (e) => {
        layer.current.setAttribute('transform', e.transform.toString())
        setView({ k: e.transform.k, x: e.transform.x, y: e.transform.y })
      })
    select(svg.current).call(z).call(z.transform, zoomIdentity)
    return () => {
      select(svg.current).on('.zoom', null)
    }
  }, [size])

  const inv = 1 / k
  const fallen = useMemo(() => {
    const out = new Set<string>()
    if (!strategy || !phase) return out
    for (const p of strategy.phases) {
      for (const f of p.falls) out.add(f)
      if (p.id === phase.id) break
    }
    return out
  }, [strategy, phase])
  const focus = new Set(phase?.focus ?? [])
  const lines = strategy?.lines.filter((ln) => phase?.frontiers.includes(ln.id)) ?? []
  const places = strategy?.places ?? []
  const year = phase?.start ?? war.startYear
  const plate = strategy?.historicalMaps.find((m) => year >= m.years[0] && year <= m.years[1]) ?? strategy?.historicalMaps[0]

  // label placement in screen space: this phase's places first, then capitals, then the rest when
  // zoomed in; each tries its preferred side, then right / left / top / bottom, and is dropped if
  // all four collide with a label already placed or with a move label
  // label placement in screen space. Reserve every marker and every route first, then place the
  // move labels (trying spots along each route, either side), then place names: this phase's
  // first, then capitals, then the rest when zoomed in, each trying its preferred side, then
  // right / left / top / bottom, dropped if all four collide.
  type Box = [number, number, number, number]
  type MoveLabel = { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
  const { labels, moveLabels, terrainLabels, endIds, shortIds } = useMemo(() => {
    const out = new Map<string, LabelSide>()
    const shortOut = new Set<string>()
    const moveOut: MoveLabel[] = []
    if (!strategy) return { labels: out, moveLabels: moveOut, terrainLabels: new Set<string>(), endIds: new Set<string>(), shortIds: shortOut }
    const boxes: Box[] = []
    const width = (txt: string, px: number) => [...txt].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? px : px * 0.52), 0)
    const hits = (b: Box) => boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])
    const scr = (a: LL) => pt(a).map((v) => v * k) as [number, number]
    // the legend floats over the map in screen space; reserve its box in zoomed-map space
    const lh = legendHeight(strategy)
    boxes.push([LEGEND_X - view.x, size.h - LEGEND_X - lh - view.y, LEGEND_X + LEGEND_W - view.x, size.h - LEGEND_X - view.y])
    const markers: Box[] = []
    for (const p of strategy.places) {
      const [x, y] = scr(p.at)
      boxes.push([x - 7, y - 7, x + 7, y + 7])
      markers.push([x - 7, y - 7, x + 7, y + 7])
    }
    const routes = (phase?.moves ?? []).map((m) => smooth(m.path.map(scr), 12))
    for (const r of routes) {
      for (let i = 0; i < r.length; i++) {
        const [x, y] = r[i]
        boxes.push([x - 4, y - 4, x + 4, y + 4])
      }
      // the arrowhead is wider than the shaft: give its tip room
      const [tx, ty] = r[r.length - 1]
      boxes.push([tx - 16, ty - 16, tx + 16, ty + 16])
    }
    // the graduated border and its degree labels run round the frame
    const F = 30
    const [fx, fy] = [-view.x, -view.y]
    boxes.push([fx, fy, fx + size.w, fy + F], [fx, fy + size.h - F, fx + size.w, fy + size.h])
    boxes.push([fx, fy, fx + F, fy + size.h], [fx + size.w - F, fy, fx + size.w, fy + size.h])
    // places where this phase's moves start or end are named too
    const ends = routes.flatMap((r) => [r[0], r[r.length - 1]])
    const isEnd = (p: Place) => {
      const [x, y] = scr(p.at)
      return ends.some(([ex, ey]) => Math.hypot(ex - x, ey - y) < 8)
    }
    const prio = (p: Place) => (focus.has(p.id) || hover === p.id || isEnd(p) ? 0 : p.kind === 'capital' ? 1 : p.kind === 'battle' ? 2 : 3)
    // markers are already reserved; a label may not cover any marker but its own
    const placeName = (p: Place, text = l(p.name), last = true): boolean => {
      const pr = prio(p)
      if (pr === 1 && k < 1.3) return true
      if (pr >= 2 && k < 2.6) return true
      const [x, y] = scr(p.at)
      const w = width(text, pr === 0 ? 15 : 12.5)
      const h = pr === 0 ? 17 : 14
      const box = (side: LabelSide): Box =>
        side === 'r' ? [x + 9, y - h / 2, x + 11 + w, y + h / 2]
        : side === 'l' ? [x - 11 - w, y - h / 2, x - 9, y + h / 2]
        : side === 't' ? [x - w / 2, y - 12 - h, x + w / 2, y - 8]
        : side === 'b' ? [x - w / 2, y + 8, x + w / 2, y + 12 + h]
        : side === 'tr' ? [x + 5, y - 9 - h, x + 7 + w, y - 5]
        : side === 'tl' ? [x - 7 - w, y - 9 - h, x - 5, y - 5]
        : side === 'br' ? [x + 5, y + 5, x + 7 + w, y + 9 + h]
        : [x - 7 - w, y + 5, x - 5, y + 9 + h]
      // the four sides first, then the corners for crowded spots
      const sides: LabelSide[] = [p.label, ...(['r', 'l', 't', 'b', 'tr', 'tl', 'br', 'bl'] as const).filter((sd) => sd !== p.label)]
      // this phase's places always keep a label (on their preferred side if every side is taken)
      // covering another place's marker hides that place: far worse than crossing a route or a label
      const area = (b: Box, o: Box) => Math.max(0, Math.min(b[2], o[2]) - Math.max(b[0], o[0])) * Math.max(0, Math.min(b[3], o[3]) - Math.max(b[1], o[1]))
      const own = markers[strategy.places.indexOf(p)]
      const overlap = (b: Box) =>
        boxes.reduce((a, o) => a + area(b, o), 0) + markers.reduce((a, o) => (o === own ? a : a + 40 * area(b, o)), 0)
      const side =
        sides.find((sd) => !hits(box(sd))) ??
        (pr === 0 && last ? sides.reduce((best, sd) => (overlap(box(sd)) < overlap(box(best)) ? sd : best)) : undefined)
      if (!side) return false
      out.set(p.id, side)
      if (text !== l(p.name)) shortOut.add(p.id)
      boxes.push(box(side))
      return true
    }
    // in a crowded spot, drop a bracketed alias (桃里寺（大不里士） → 桃里寺) before covering anything
    const placeAny = (p: Place) => {
      const short = shortName(l(p.name))
      if (short === l(p.name) || !placeName(p, l(p.name), false)) placeName(p, short)
    }
    // this phase's names go before the move labels, so those route round them
    const ordered = [...strategy.places].sort((a, b) => prio(a) - prio(b))
    for (const p of ordered) if (prio(p) === 0) placeAny(p)
    ;(phase?.moves ?? []).forEach((m, i) => {
      const r = routes[i]
      const w = width(l(m.label), 14) + 6
      const h = 18
      let chosen: { box: Box; lab: MoveLabel } | null = null
      let fallback: { box: Box; lab: MoveLabel } | null = null
      // nearest first; further out only when every spot close to the route is taken
      for (const off of [12, 30, 50])
        for (const t of [0.45, 0.32, 0.6, 0.22, 0.72, 0.52, 0.38]) {
        const j = Math.max(0, Math.min(r.length - 1, Math.round((r.length - 1) * t)))
        const ra = r[Math.max(0, j - 1)]
        const rb = r[Math.min(r.length - 1, j + 1)]
        const dx = rb[0] - ra[0]
        const dy = rb[1] - ra[1]
        const d = Math.hypot(dx, dy) || 1
        for (const sd of [1, -1]) {
          const nx = (-dy / d) * sd
          const ny = (dx / d) * sd
          const cx = r[j][0] + nx * off
          const cy = r[j][1] + ny * off
          // anchor the text so it grows away from the route
          const anchor: MoveLabel['anchor'] = Math.abs(nx) < 0.35 ? 'middle' : nx > 0 ? 'start' : 'end'
          const x0 = anchor === 'start' ? cx : anchor === 'end' ? cx - w : cx - w / 2
          const y0 = Math.abs(nx) < 0.35 ? (ny > 0 ? cy : cy - h) : cy - h / 2
          const box: Box = [x0, y0, x0 + w, y0 + h]
          const lab = { x: anchor === 'start' ? x0 + 3 : anchor === 'end' ? x0 + w - 3 : x0 + w / 2, y: y0 + h / 2, anchor }
          fallback ??= { box, lab }
          if (!hits(box)) {
            chosen = { box, lab }
            break
          }
        }
          if (chosen) break
        }
      const pick = chosen ?? fallback!
      boxes.push(pick.box)
      moveOut.push({ x: pick.lab.x / k, y: pick.lab.y / k, anchor: pick.lab.anchor })
    })
    for (const p of ordered) if (prio(p) > 0) placeAny(p)
    // terrain names are background: each is shown only where it clears everything placed above
    const terrainOut = new Set<string>()
    for (const r of strategy.riverLabels) {
      const [x, y] = scr(r.at)
      const w = [...l(r.name)].length * 13 * 1.25
      boxes.push([x - w / 2, y - 9, x + w / 2, y + 9])
    }
    for (const tr of strategy.terrain) {
      const [x, y] = scr(tr.at)
      const n = [...l(tr.name)].length
      const cjk = l(tr.name).charCodeAt(0) > 0x2e80
      let box: Box
      if (tr.kind === 'pass') {
        const w = 10 + width(l(tr.name), 11)
        box = [x - 6, y - 7, x + w, y + 7]
      } else {
        const px = tr.kind === 'region' ? 17 : 13
        const w = cjk ? n * px * (tr.kind === 'region' ? 1.7 : 1.45) : n * px * 0.62
        const a = (tr.angle * Math.PI) / 180
        const hw = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * px) / 2
        const hh = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * px) / 2
        box = [x - hw, y - hh, x + hw, y + hh]
      }
      if (hits(box)) continue
      terrainOut.add(tr.name.en)
      boxes.push(box)
    }
    return { labels: out, moveLabels: moveOut, terrainLabels: terrainOut, shortIds: shortOut, endIds: new Set(strategy.places.filter(isEnd).map((p) => p.id)) }
  }, [strategy, phase, focus, hover, k, view.x, view.y, size.w, size.h, l, pt])

  // territory: a watercolour wash each side of a frontier, clipped to the land
  const territory = strategy?.territories.find((t) => t.id === phase?.territory)
  const ring = (r: LL[]) => 'M' + smooth(r.map(pt), 8).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L') + ' Z'
  const wash = (ln: Strategy['lines'][number], side: 'south' | 'north') => {
    const pts = ln.path
    const off = side === 'south' ? -45 : 45
    const close = side === 'south' ? ln.southClose : ln.northClose
    const ring: LL[] = close.length
      ? [...pts, ...close]
      : [...pts, [pts[pts.length - 1][0] + off, pts[pts.length - 1][1]], [pts[0][0] + off, pts[0][1]]]
    return 'M' + ring.map((p) => pt(p).map((v) => v.toFixed(1)).join(',')).join(' L') + ' Z'
  }

  return (
    <div className="strat-map" ref={wrap}>
      <svg ref={svg} width={size.w} height={size.h} role="img" aria-label={l(war.title)}>
        <defs>
          <clipPath id="strat-land">
            <path d={landD} />
          </clipPath>
          <filter id="watercolour" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="5" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="26" />
            <feGaussianBlur stdDeviation="7" />
          </filter>
          <filter id="brush" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="7" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" />
          </filter>
          <filter id="arrow-shadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0.6" dy="1.2" stdDeviation="1.1" floodColor="#3a2a18" floodOpacity="0.35" />
          </filter>
          <filter id="paper-grain" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="4" />
            <feColorMatrix values="0 0 0 0 0.45  0 0 0 0 0.36  0 0 0 0 0.2  0 0 0 0.09 0" />
          </filter>
          <radialGradient id="strat-vignette" cx="50%" cy="50%" r="75%">
            <stop offset="60%" stopColor="#8a6a3a" stopOpacity="0" />
            <stop offset="100%" stopColor="#8a6a3a" stopOpacity="0.28" />
          </radialGradient>
        </defs>
        <g ref={layer}>
          <AtlasLayers projection={projection} land={land} rivers={rivers} k={k * 2} emphasize={strategy?.keyRivers} detail={(theatreRelief as Record<string, ReliefDetail>)[war.id]} />

          {/* territory: each realm a watercolour wash clipped to the land; the Song border dashed */}
          <g clipPath="url(#strat-land)" className="strat-washes">
            {territory
              ? territory.realms.map((r) => (
                  <path
                    key={`${territory.id}-${r.faction}`}
                    d={r.polygons.map(ring).join(' ')}
                    fillRule="evenodd"
                    fill={factionColor(strategy, r.faction)}
                    opacity={r.faction === 'mongol' ? 0.19 : 0.18}
                    filter="url(#watercolour)"
                  />
                ))
              : lines.map((ln) =>
                  (['south', 'north'] as const).map((side) =>
                    ln[side] ? (
                      <path key={`${ln.id}-${side}`} d={wash(ln, side)} fill={factionColor(strategy, ln[side])} opacity={ln[side] === 'mongol' ? 0.13 : 0.17} filter="url(#watercolour)" />
                    ) : null,
                  ),
                )}
            {territory?.realms
              .filter((r) => r.faction !== 'mongol')
              .map((r) => (
                <path
                  key={`${territory.id}-${r.faction}-edge`}
                  d={r.polygons.map(ring).join(' ')}
                  fill="none"
                  stroke="#6e2a18"
                  strokeOpacity={0.75}
                  strokeWidth={1.5}
                  strokeDasharray="7 5"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
          </g>

          {/* rivers missing from the base data, and river names */}
          {strategy?.rivers.map((r) => (
            <path key={r.id} d={'M' + smooth(r.path.map(pt), 8).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L')} fill="none" stroke="#3a6378" strokeWidth={2.3} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" strokeLinecap="round">
              <title>{l(r.name)}</title>
            </path>
          ))}
          {/* terrain that shaped the war: regions widely spaced and faint, ranges in umber, passes marked */}
          {strategy?.terrain.map((tr) => {
            if (!terrainLabels.has(tr.name.en)) return null
            const [x, y] = pt(tr.at)
            if (tr.kind === 'pass')
              return (
                <g key={tr.name.en} className="strat-pass" transform={`translate(${x},${y}) scale(${inv})`}>
                  <path d="M-5,-4 Q-1.5,0 -5,4 M5,-4 Q1.5,0 5,4" />
                  <text x={8} y={4}>{l(tr.name)}</text>
                </g>
              )
            return (
              <text
                key={tr.name.en}
                className={`strat-terrain ${tr.kind}`}
                transform={`translate(${x},${y}) rotate(${tr.angle}) scale(${inv})`}
              >
                {l(tr.name)}
              </text>
            )
          })}
          {strategy?.riverLabels.map((r) => {
            const [x, y] = pt(r.at)
            return (
              <text key={r.name.en} className="strat-river-label" transform={`translate(${x},${y}) rotate(${r.angle}) scale(${inv})`}>
                {l(r.name)}
              </text>
            )
          })}

          {/* frontier lines: soft curves over the washes */}
          {lines.map((ln) => (
            <path
              key={ln.id}
              d={'M' + smooth(ln.path.map(pt), 8).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L')}
              stroke="#6e2a18"
              strokeWidth={1.6}
              strokeOpacity={0.75}
              strokeDasharray="8 5"
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              filter="url(#brush)"
            >
              <title>{`${l(ln.name)}${ln.note ? ` — ${l(ln.note)}` : ''}`}</title>
            </path>
          ))}

          {/* campaign movements: smooth, tapered brush arrows */}
          {phase?.moves.map((m, i) => {
            const pts = trimEnd(smooth(m.path.map(pt), 12), 9 * inv)
            const c = factionColor(strategy, m.faction)
            const ml = moveLabels[i]
            const dashed = m.kind !== 'advance'
            return (
              <g key={`${phase.id}-${i}`} className={`strat-move ${m.kind}`} style={{ animationDelay: `${i * 0.45}s` }}>
                {dashed ? (
                  <>
                  <path
                    d={chevron(pts, 11 * inv, 6.5 * inv)}
                    stroke={c}
                    strokeWidth={2.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                    className="strat-chevron"
                  />
                  <path
                    d={'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L')}
                    stroke={c}
                    strokeWidth={2.6}
                    strokeDasharray={m.kind === 'flight' ? '2 6' : '9 6'}
                    strokeLinecap="round"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                    filter="url(#arrow-shadow)"
                  />
                  </>
                ) : (
                  <>
                    <path d={taperedArrow(pts, 3.5 * inv, 9 * inv)} fill={c} fillOpacity={0.9} stroke="#fdf8ea" strokeWidth={1.2} strokeOpacity={0.85} vectorEffect="non-scaling-stroke" strokeLinejoin="round" filter="url(#arrow-shadow)" />
                    {/* flow: pale dashes marching along the body show which way the army moved */}
                    <path
                      className="strat-flow"
                      d={'M' + trimEnd(pts, 24 * inv).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L')}
                      vectorEffect="non-scaling-stroke"
                    />
                  </>
                )}
                <text className="strat-move-label" transform={`translate(${ml.x},${ml.y}) scale(${inv})`} fill={c} textAnchor={ml.anchor} dominantBaseline="middle">
                  {l(m.label)}
                </text>
              </g>
            )
          })}
          {/* places: only this phase's places at full strength; the rest recede */}
          {places.map((p) => {
            const [x, y] = pt(p.at)
            const on = focus.has(p.id) || hover === p.id || endIds.has(p.id)
            const isFallen = fallen.has(p.id)
            const opacity = on ? 1 : p.kind === 'capital' ? 0.6 : isFallen ? 0.45 : 0.28
            const lab = labels.get(p.id)
            const c = factionColor(strategy, p.faction)
            return (
              <g
                key={p.id}
                className={`strat-place ${p.kind}${on ? ' on' : ''}${isFallen ? ' fallen' : ''}${p.campaign ? ' linked' : ''}`}
                transform={`translate(${x},${y}) scale(${inv * (on ? 1.15 : 0.9)})`}
                style={{ opacity }}
                onMouseEnter={() => setHover(p.id)}
                onMouseLeave={() => setHover(null)}
                onClick={() => {
                  const camp = p.campaign && war.campaigns.find((cc) => cc.id === p.campaign)
                  if (camp && camp.battle) location.hash = href({ kind: 'battle', id: camp.battle })
                }}
              >
                <title>{`${l(p.name)}${p.note ? ` — ${l(p.note)}` : ''}`}</title>
                <PlaceGlyph kind={p.kind} color={c} size={p.kind === 'capital' ? 13 : p.kind === 'battle' ? 14 : 9} />
                {isFallen && <path d="M-6,-6 L6,6 M6,-6 L-6,6" stroke="#2a2420" strokeWidth={1.8} strokeLinecap="round" />}
                {lab && (
                  <text
                    className="strat-place-label"
                    x={LABEL_POS[lab][0]}
                    y={LABEL_POS[lab][1]}
                    textAnchor={LABEL_POS[lab][2]}
                  >
                    {shortIds.has(p.id) ? shortName(l(p.name)) : l(p.name)}
                  </text>
                )}
              </g>
            )
          })}

        </g>
        <rect width={size.w} height={size.h} filter="url(#paper-grain)" pointerEvents="none" />
        <rect width={size.w} height={size.h} fill="url(#strat-vignette)" pointerEvents="none" />
        <Legend strategy={strategy} x={LEGEND_X} y={size.h - LEGEND_X} />
        <Compass x={size.w - 84} y={size.h - 92} r3d={r3d} />
        <ScaleBar projection={projection} view={view} x={222} y={size.h - 46} w={size.w} h={size.h} />
        <Neatline projection={projection} view={view} w={size.w} h={size.h} legendTop={strategy ? size.h - LEGEND_X - legendHeight(strategy) : size.h} />
      </svg>
      {plate && (
        <button className="strat-plate-btn" onClick={() => setShowPlate(true)} title={l(plate.title)}>
          <img src={`${import.meta.env.BASE_URL}${plate.file}`} alt="" />
          <span>
            <b>{t('historicalMap')}</b>
            {l(plate.title)}
          </span>
        </button>
      )}
      {plate && showPlate && <PlateViewer plate={plate} onClose={() => setShowPlate(false)} />}
    </div>
  )
}

type View = { k: number; x: number; y: number }
const NICE_DEG = [0.25, 0.5, 1, 2, 5, 10, 20]

/** Geographic coordinates under a screen point, given the projection and the current zoom. */
function geoAt(projection: GeoProjection, v: View, sx: number, sy: number): [number, number] | null {
  const r = projection.invert?.([(sx - v.x) / v.k, (sy - v.y) / v.k])
  return r && Number.isFinite(r[0]) && Number.isFinite(r[1]) ? (r as [number, number]) : null
}

function fmtDeg(v: number, axis: 'lon' | 'lat') {
  const a = Math.abs(v)
  const d = Math.floor(a + 1e-9)
  const m = Math.round((a - d) * 60)
  const hemi = axis === 'lon' ? (v >= 0 ? 'E' : 'W') : v >= 0 ? 'N' : 'S'
  return `${d}°${m ? `${String(m).padStart(2, '0')}′` : ''}${hemi}`
}

/**
 * Map border graduated as on a printed sheet: along the top and bottom each black or white bar
 * spans one interval of longitude, along the sides one interval of latitude, read from the live
 * projection so the bars move and re-divide as the map is zoomed and panned. Labelled degrees
 * sit inside the inner rule at the major divisions.
 */
function Neatline({ projection, view, w, h, legendTop }: { projection: GeoProjection; view: View; w: number; h: number; legendTop: number }) {
  const B0 = 8 // outer edge of the bar band
  const B1 = 13 // inner edge
  const mid = (B0 + B1) / 2
  const edges = useMemo(() => {
    type Edge = { side: 't' | 'b' | 'l' | 'r'; axis: 'lon' | 'lat'; len: number; at: (s: number) => [number, number] }
    const list: Edge[] = [
      { side: 't', axis: 'lon', len: w, at: (s) => [s, mid] },
      { side: 'b', axis: 'lon', len: w, at: (s) => [s, h - mid] },
      { side: 'l', axis: 'lat', len: h, at: (s) => [mid, s] },
      { side: 'r', axis: 'lat', len: h, at: (s) => [w - mid, s] },
    ]
    // one interval for the whole sheet, chosen from the scale at the map's centre so that a bar is ≥ 26 px
    const c0 = geoAt(projection, view, w / 2 - 50, h / 2)
    const c1 = geoAt(projection, view, w / 2 + 50, h / 2)
    const degPx = c0 && c1 ? Math.abs(c1[0] - c0[0]) / 100 : 0.05
    const step = NICE_DEG.find((d) => d / degPx >= 26) ?? 20
    const major = NICE_DEG.find((d) => d >= step && d / degPx >= 95 && Math.abs(d / step - Math.round(d / step)) < 1e-6) ?? step * 4
    return list.map((e) => {
      const lo = B1
      const hi = e.len - B1
      const bars: { a: number; b: number; dark: boolean }[] = []
      const ticks: { s: number; v: number }[] = []
      let prev: { s: number; v: number } | null = null
      let start = lo
      for (let s = lo; s <= hi + 0.01; s += 1.5) {
        const g = geoAt(projection, view, ...e.at(Math.min(s, hi)))
        if (!g) continue
        const v = e.axis === 'lon' ? g[0] : g[1]
        if (prev) {
          const i0 = Math.floor(prev.v / step)
          const i1 = Math.floor(v / step)
          if (i1 !== i0) {
            const edgeV = Math.max(i0, i1) * step
            const cut = prev.s + ((edgeV - prev.v) / (v - prev.v)) * (Math.min(s, hi) - prev.s)
            bars.push({ a: start, b: cut, dark: ((i0 % 2) + 2) % 2 === 0 })
            if (Math.abs(edgeV / major - Math.round(edgeV / major)) < 1e-6) ticks.push({ s: cut, v: edgeV })
            start = cut
          }
        } else {
          prev = { s, v }
        }
        prev = { s: Math.min(s, hi), v }
      }
      if (prev) bars.push({ a: start, b: hi, dark: ((Math.floor(prev.v / step) % 2) + 2) % 2 === 0 })
      return { ...e, bars, ticks }
    })
  }, [projection, view, w, h, mid])

  return (
    <g pointerEvents="none" className="strat-neatline">
      <rect x={6} y={6} width={w - 12} height={h - 12} fill="none" stroke="#4a3a26" strokeWidth={1.4} />
      <rect x={B0} y={B0} width={w - 2 * B0} height={h - 2 * B0} fill="none" stroke="#f3ead6" strokeWidth={B1 - B0 + 0.5} />
      {edges.map((e) =>
        e.bars
          .filter((b) => b.dark)
          .map((b, i) =>
            e.side === 't' || e.side === 'b' ? (
              <rect key={`${e.side}${i}`} x={b.a} width={b.b - b.a} y={e.side === 't' ? B0 : h - B1} height={B1 - B0} fill="#3b2e1f" />
            ) : (
              <rect key={`${e.side}${i}`} y={b.a} height={b.b - b.a} x={e.side === 'l' ? B0 : w - B1} width={B1 - B0} fill="#3b2e1f" />
            ),
          ),
      )}
      <rect x={B0} y={B0} width={w - 2 * B0} height={h - 2 * B0} fill="none" stroke="#4a3a26" strokeWidth={0.6} />
      <rect x={B1} y={B1} width={w - 2 * B1} height={h - 2 * B1} fill="none" stroke="#4a3a26" strokeWidth={0.7} />
      {edges.map((e) =>
        e.ticks
          .filter((tk) => tk.s > 60 && tk.s < e.len - 60)
          .map((tk) => {
            const txt = fmtDeg(tk.v, e.axis)
            if (e.side === 't' || e.side === 'b') {
              const y0 = e.side === 't' ? B1 : h - B1
              const dir = e.side === 't' ? 1 : -1
              return (
                <g key={`${e.side}t${tk.v}`}>
                  <line x1={tk.s} x2={tk.s} y1={y0} y2={y0 + dir * 6} stroke="#4a3a26" strokeWidth={0.9} />
                  <text className="strat-grad" x={tk.s} y={y0 + dir * (e.side === 't' ? 16 : 9)} textAnchor="middle">
                    {txt}
                  </text>
                </g>
              )
            }
            const x0 = e.side === 'l' ? B1 : w - B1
            const dir = e.side === 'l' ? 1 : -1
            // the legend covers the lower left: keep its latitude labels out from under it
            if (e.side === 'l' && tk.s > legendTop - 10) return null
            return (
              <g key={`${e.side}t${tk.v}`}>
                <line y1={tk.s} y2={tk.s} x1={x0} x2={x0 + dir * 6} stroke="#4a3a26" strokeWidth={0.9} />
                <text className="strat-grad" x={x0 + dir * 9} y={tk.s + 3.5} textAnchor={dir > 0 ? 'start' : 'end'}>
                  {txt}
                </text>
              </g>
            )
          }),
      )}
    </g>
  )
}

const NICE_KM = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000]

/** Alternating-bar scale in kilometres, measured on the ground at the map centre and re-chosen on zoom. */
function ScaleBar({ projection, view, x, y, w, h }: { projection: GeoProjection; view: View; x: number; y: number; w: number; h: number }) {
  const { lang } = useT()
  const a = geoAt(projection, view, w / 2 - 50, h / 2)
  const b = geoAt(projection, view, w / 2 + 50, h / 2)
  if (!a || !b) return null
  const kmPx = (geoDistance(a, b) * 6371) / 100
  const km = [...NICE_KM].reverse().find((d) => d / kmPx <= 170) ?? NICE_KM[0]
  const len = km / kmPx
  const n = 4
  const unit = lang === 'zh' ? '公里' : 'km'
  return (
    <g className="strat-scale" transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect x={-8} y={-22} width={len + 58} height={34} rx={2} className="strat-scale-bg" />
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={(i * len) / n} y={0} width={len / n} height={4.5} fill={i % 2 ? '#f6efdf' : '#3b2e1f'} stroke="#3b2e1f" strokeWidth={0.7} />
      ))}
      {[0, n / 2, n].map((i) => (
        <text key={i} x={(i * len) / n} y={-5} textAnchor="middle" className="strat-grad">
          {(i * km) / n}
        </text>
      ))}
      <text x={len + 7} y={5} className="strat-grad">
        {unit}
      </text>
    </g>
  )
}

/** A public-domain historical map plate, zoomable and pannable, with its credit. */
function PlateViewer({ plate, onClose }: { plate: Strategy['historicalMaps'][number]; onClose: () => void }) {
  const { t, l } = useT()
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose())
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="plate-viewer" role="dialog" aria-label={l(plate.title)}>
      <div
        className="plate-stage"
        onWheel={(e) => setView((v) => ({ ...v, k: Math.min(6, Math.max(1, v.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) }))}
        onPointerDown={(e) => ((drag.current = { x: e.clientX, y: e.clientY }), (e.target as HTMLElement).setPointerCapture(e.pointerId))}
        onPointerMove={(e) => {
          if (!drag.current) return
          const dx = e.clientX - drag.current.x
          const dy = e.clientY - drag.current.y
          drag.current = { x: e.clientX, y: e.clientY }
          setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => setView({ k: 1, x: 0, y: 0 })}
      >
        <img src={`${import.meta.env.BASE_URL}${plate.file}`} alt={l(plate.title)} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }} draggable={false} />
      </div>
      <div className="plate-caption">
        <div>
          <strong>{l(plate.title)}</strong>
          <span>
            {l(plate.credit)} ·{' '}
            <a href={plate.source} target="_blank" rel="noreferrer">
              Wikimedia Commons
            </a>
          </span>
        </div>
        <button className="btn-secondary" onClick={onClose}>
          {t('backToMap')}
        </button>
      </div>
    </div>
  )
}

function PlaceGlyph({ kind, color, size }: { kind: Place['kind']; color: string; size: number }) {
  const r = size / 2
  if (kind === 'capital')
    // a square seal (印) with an inner frame
    return (
      <g>
        <rect x={-r} y={-r} width={size} height={size} fill={color} stroke="#fdf8ea" strokeWidth={1.2} />
        <rect x={-r + 2.5} y={-r + 2.5} width={size - 5} height={size - 5} fill="none" stroke="#fdf8ea" strokeWidth={0.8} />
      </g>
    )
  if (kind === 'fortress')
    // a mountain fortress: a peak with a wall line
    return <path d={`M${-r},${r * 0.7} L0,${-r} L${r},${r * 0.7} Z`} fill={color} stroke="#fdf8ea" strokeWidth={1.2} />
  if (kind === 'pass') return <path d={`M${-r},${r * 0.4} L0,${-r * 0.6} L${r},${r * 0.4}`} fill="none" stroke="#3a3028" strokeWidth={2} />
  if (kind === 'battle')
    // crossed blades in a seal-red disc
    return (
      <g>
        <circle r={r} fill="#a8321f" stroke="#fdf8ea" strokeWidth={1.4} />
        <path d={`M${-r * 0.5},${-r * 0.5} L${r * 0.5},${r * 0.5} M${r * 0.5},${-r * 0.5} L${-r * 0.5},${r * 0.5}`} stroke="#fdf8ea" strokeWidth={1.6} strokeLinecap="round" />
      </g>
    )
  return <circle r={r} fill={color} stroke="#fdf8ea" strokeWidth={1.2} />
}

/** a place name without its bracketed alias: 桃里寺（大不里士） → 桃里寺 */
const shortName = (name: string) => name.replace(/\s*[（(][^）)]*[）)]\s*/, '') || name

type LabelSide = 'r' | 'l' | 't' | 'b' | 'tr' | 'tl' | 'br' | 'bl'
/** where a place name sits round its marker: x, baseline y, anchor (marker space) */
const LABEL_POS: Record<LabelSide, [number, number, 'start' | 'middle' | 'end']> = {
  r: [11, 5, 'start'],
  l: [-11, 5, 'end'],
  t: [0, -12, 'middle'],
  b: [0, 20, 'middle'],
  tr: [7, -9, 'start'],
  tl: [-7, -9, 'end'],
  br: [7, 19, 'start'],
  bl: [-7, 19, 'end'],
}

const LEGEND_X = 26
const LEGEND_W = 156
const legendHeight = (s: Strategy) => (s.factions.length + 6) * 19 + 14

function Legend({ strategy, x, y }: { strategy: Strategy | undefined; x: number; y: number }) {
  const { t, l } = useT()
  if (!strategy) return null
  const rows: [string, React.ReactNode][] = [
    ...strategy.factions.map((f) => [l(f.name), <rect key="r" x={-6} y={-4} width={12} height={8} fill={f.color} />] as [string, React.ReactNode]),
    [t('frontier'), <path key="f" d="M-8,0 L8,0" stroke="#6e2a18" strokeWidth={1.6} strokeDasharray="5 3" />],
    [t('advance'), <path key="a" d="M-9,1.2 L4,2.2 L4,4 L9,0 L4,-4 L4,-2.2 L-9,-1.2 Z" fill="#4a4038" />],
    [t('capital'), <PlaceGlyph key="c" kind="capital" color="#4a4038" size={10} />],
    [t('fortress'), <PlaceGlyph key="m" kind="fortress" color="#4a4038" size={10} />],
    [t('battleSite'), <PlaceGlyph key="b" kind="battle" color="#a8321f" size={11} />],
  ]
  const h = legendHeight(strategy)
  return (
    <g transform={`translate(${x},${y - h})`} className="strat-legend" pointerEvents="none">
      <rect className="strat-legend-bg" width={LEGEND_W} height={h} />
      <rect className="strat-legend-rule" x={3.5} y={3.5} width={149} height={h - 7} />
      {rows.map(([label, glyph], i) => (
        <g key={i} transform={`translate(16,${16 + i * 19})`}>
          {glyph}
          <text x={16} y={4}>
            {label}
          </text>
        </g>
      ))}
    </g>
  )
}
