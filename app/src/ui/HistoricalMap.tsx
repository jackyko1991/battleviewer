import { geoArea, geoGraticule10, geoNaturalEarth1, geoPath } from 'd3-geo'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import type { FeatureCollection, Geometry } from 'geojson'
import { feature } from 'topojson-client'
import type { GeometryObject, Topology } from 'topojson-specification'
import { useEffect, useMemo, useRef, useState } from 'react'
import { areas } from '../content'
import relief from '../data/relief.json'
import { useT } from '../i18n'
import type { Side, War } from '../schema/catalog'
import { bannerDataUrl, ensureBannerFont } from './banner'
import type * as FlagRender from './flagRender'
import { useFlag3d } from './useFlag3d'

/**
 * Era-neutral home map in the style of an antique printed atlas (SVG, no WebGL):
 * parchment, hand-tinted coasts with "water lining" ripples, faint graticule,
 * italic region names, compass rose, and each war's
 * real banners as crossed flag pins. Choosing a war glides the map to it.
 */
const FOCUS_K = 2.6
const OLD_WORLD: [number, number][] = [
  [-12, 36], [-10, 58], [40, 66], [140, 60], [146, 30], [120, -2], [75, 2], [35, 2],
]
const areaColor = (w: War) => areas.find((a) => a.id === w.area)?.color ?? '#7a1f12'

type Land = FeatureCollection<Geometry>
type Rivers = FeatureCollection<Geometry, { rank: number; en: string; zh: string }>

/** Hand-lettered water names, as on a printed atlas: [lon, lat], size. */
const SEAS: { zh: string; en: string; at: [number, number]; big?: boolean }[] = [
  { zh: '太平洋', en: 'Pacific Ocean', at: [160, 22], big: true },
  { zh: '印度洋', en: 'Indian Ocean', at: [78, -10], big: true },
  { zh: '大西洋', en: 'Atlantic Ocean', at: [-32, 32], big: true },
  { zh: '地中海', en: 'Mediterranean', at: [19, 34.3] },
  { zh: '黑海', en: 'Black Sea', at: [34, 43.4] },
  { zh: '阿拉伯海', en: 'Arabian Sea', at: [63, 14] },
  { zh: '孟加拉灣', en: 'Bay of Bengal', at: [89, 14] },
  { zh: '南海', en: 'South China Sea', at: [114, 13] },
  { zh: '日本海', en: 'Sea of Japan', at: [134, 40.5] },
]

export default function HistoricalMap({ wars, selected, onSelect }: { wars: War[]; selected: War; onSelect: (w: War) => void }) {
  const { l } = useT()
  const wrap = useRef<HTMLDivElement>(null!)
  const svg = useRef<SVGSVGElement>(null!)
  const layer = useRef<SVGGElement>(null!)
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  const [size, setSize] = useState({ w: 800, h: 500 })
  const [k, setK] = useState(1)
  const [land, setLand] = useState<Land | null>(null)
  const [rivers, setRivers] = useState<Rivers | null>(null)
  const [fontOk, setFontOk] = useState(false)

  useEffect(() => {
    import('world-atlas/land-50m.json').then((m) => {
      const topo = m.default as unknown as Topology<{ land: GeometryObject }>
      setLand(feature(topo, topo.objects.land) as unknown as Land)
    })
    import('../data/rivers.json').then((m) => setRivers(m.default as unknown as Rivers))
    ensureBannerFont().then(() => setFontOk(true))
  }, [])

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  // Frame the Old World (Iberia to Japan, Siberia to the Indian Ocean), where every v0.1 war is;
  // the rest of the globe is still reachable by panning.
  const projection = useMemo(
    () =>
      geoNaturalEarth1()
        .rotate([-62, 0])
        .fitExtent(
          [
            [30, 30],
            [size.w - 30, size.h - 30],
          ],
          { type: 'MultiPoint', coordinates: OLD_WORLD },
        ),
    [size],
  )
  const path = useMemo(() => geoPath(projection), [projection])
  const sphere = useMemo(() => path({ type: 'Sphere' }) ?? '', [path])
  const graticule = useMemo(() => path(geoGraticule10()) ?? '', [path])
  const landD = useMemo(() => (land ? (path(land) ?? '') : ''), [land, path])
  // water-lining ripples only around sizeable coasts: around specks of islands they read as noise
  const rippleD = useMemo(() => {
    if (!land) return ''
    const big = land.features.flatMap((f) =>
      f.geometry.type === 'MultiPolygon'
        ? f.geometry.coordinates.filter((c) => geoArea({ type: 'Polygon', coordinates: c }) > 0.0004)
        : f.geometry.type === 'Polygon'
          ? [f.geometry.coordinates]
          : [],
    )
    return path({ type: 'MultiPolygon', coordinates: big }) ?? ''
  }, [land, path])
  // terrain: Natural Earth shaded relief, pre-projected (tools/map/build_basemap.py) into the same
  // Natural Earth I / 62°E projection, so it is placed with the projection's scale and translate
  const reliefBox = useMemo(() => {
    const s = projection.scale()
    const [tx, ty] = projection.translate()
    return { x: tx + s * relief.x0, y: ty - s * relief.y1, w: s * (relief.x1 - relief.x0), h: s * (relief.y1 - relief.y0) }
  }, [projection])
  const riverPaths = useMemo(
    () =>
      (rivers?.features ?? []).map((f, i) => ({
        key: i,
        rank: f.properties.rank,
        d: path(f) ?? '',
      })),
    [rivers, path],
  )
  const bounds = useMemo(() => path.bounds({ type: 'Sphere' }), [path])

  // pan / zoom
  useEffect(() => {
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 24])
      .translateExtent(bounds)
      .on('zoom', (e) => {
        layer.current.setAttribute('transform', e.transform.toString())
        setK(e.transform.k)
      })
    zoomer.current = z
    select(svg.current).call(z)
    return () => {
      select(svg.current).on('.zoom', null)
    }
  }, [size, bounds])

  // glide to the selected war
  useEffect(() => {
    const z = zoomer.current
    const p = projection([selected.location[1], selected.location[0]])
    if (!z || !p) return
    const t = zoomIdentity
      .translate(size.w / 2, size.h * 0.55)
      .scale(FOCUS_K)
      .translate(-p[0], -p[1])
    select(svg.current).transition().duration(1400).call(z.transform, t)
  }, [selected, projection, size])

  // 3D-rendered flags (three.js, loaded on demand); the flat drawings stay as the fallback
  const render3d = useFlag3d()

  const inv = 1 / k

  // Declutter: pins closer on screen than a flag group's width would overlap. The selected war
  // always shows its flags; others (oldest first) show flags only if clear of every shown pin,
  // otherwise they shrink to a small dot. Draw order: dots, other flags, selected on top.
  const pins = useMemo(() => {
    const items = wars
      .map((w) => ({ w, p: projection([w.location[1], w.location[0]]), on: w.id === selected.id, collapsed: false }))
      .filter((x): x is { w: War; p: [number, number]; on: boolean; collapsed: boolean } => !!x.p)
    const shown: [number, number][] = []
    const MIN = 78 // px on screen
    for (const x of [...items].sort((a, b) => Number(b.on) - Number(a.on) || a.w.startYear - b.w.startYear)) {
      const clear = shown.every(([sx, sy]) => Math.hypot((x.p[0] - sx) * k, (x.p[1] - sy) * k) > MIN)
      if (x.on || clear) shown.push(x.p)
      else x.collapsed = true
    }
    return items.sort((a, b) => Number(!a.collapsed) - Number(!b.collapsed) || Number(a.on) - Number(b.on))
  }, [wars, projection, selected, k])
  return (
    <div className="hmap" ref={wrap}>
      <svg ref={svg} width={size.w} height={size.h} role="img" aria-label="Map of wars">
        <defs>
          <filter id="paper" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="4" />
            <feColorMatrix values="0 0 0 0 0.45  0 0 0 0 0.36  0 0 0 0 0.2  0 0 0 0.09 0" />
          </filter>
          <radialGradient id="vignette" cx="50%" cy="50%" r="75%">
            <stop offset="60%" stopColor="#8a6a3a" stopOpacity="0" />
            <stop offset="100%" stopColor="#8a6a3a" stopOpacity="0.28" />
          </radialGradient>
          <clipPath id="land-clip">
            <path d={landD} />
          </clipPath>
          <filter id="ground-shadow" x="-50%" y="-200%" width="200%" height="500%">
            <feGaussianBlur stdDeviation="3" />
          </filter>
          <filter id="wash" x="-20%" y="-20%" width="140%" height="140%">
            <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="9" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="18" />
            <feGaussianBlur stdDeviation="3" />
          </filter>
        </defs>

        <g ref={layer}>
          <path d={sphere} fill="#a9c2cc" />
          <path d={graticule} fill="none" stroke="#5d4a30" strokeOpacity={0.16} strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
          {/* water lining: ripples drawn as wide translucent strokes under the land */}
          {[18, 12, 7].map((w, i) => (
            <path key={w} d={rippleD} fill="none" stroke="#3f5f72" strokeOpacity={0.07 + i * 0.05} strokeWidth={w} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          ))}
          <path d={landD} fill="#efe1bd" />
          <image
            href={`${import.meta.env.BASE_URL}map/relief.webp`}
            x={reliefBox.x}
            y={reliefBox.y}
            width={reliefBox.w}
            height={reliefBox.h}
            preserveAspectRatio="none"
            clipPath="url(#land-clip)"
            opacity={0.9}
          />
          <g fill="none" stroke="#4d7488" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
            {riverPaths
              .filter((r) => r.rank <= (k < 2 ? 5 : k < 5 ? 7 : 10))
              .map((r) => (
                <path key={r.key} d={r.d} strokeWidth={r.rank <= 2 ? 1.5 : r.rank <= 4 ? 1.05 : 0.7} strokeOpacity={0.85} vectorEffect="non-scaling-stroke" />
              ))}
          </g>
          <path d={landD} fill="none" stroke="#6a5538" strokeWidth={0.85} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          {areas.map((a) => {
            const p = projection([a.labelAt[1], a.labelAt[0]])
            return p ? (
              <text key={a.id} className="hmap-region" transform={`translate(${p[0]},${p[1]}) scale(${inv})`} fill={a.color}>
                {l(a.name)}
              </text>
            ) : null
          })}
          {SEAS.map((sea) => {
            const p = projection(sea.at)
            return p ? (
              <text key={sea.en} className={`hmap-sea${sea.big ? ' big' : ''}`} transform={`translate(${p[0]},${p[1]}) scale(${inv})`}>
                {l(sea)}
              </text>
            ) : null
          })}
          {pins.map(({ w, p, on, collapsed }) =>
            collapsed ? (
              <g key={w.id} className="hmap-pin collapsed" transform={`translate(${p[0]},${p[1]}) scale(${inv})`} onClick={() => onSelect(w)}>
                <title>{l(w.title)}</title>
                <circle r={9} fill="transparent" />
                <circle r={5} fill={areaColor(w)} stroke="#fdf8ea" strokeWidth={1.6} />
              </g>
            ) : (
              <g
                key={w.id}
                className={`hmap-pin${on ? ' on' : ''}`}
                transform={`translate(${p[0]},${p[1]}) scale(${inv * (on ? 1.3 : 0.7)})`}
                onClick={() => onSelect(w)}
              >
                <title>{l(w.title)}</title>
                <FlagPin sides={w.sides} fontOk={fontOk} r3d={render3d} />
                {on && <Cartouche text={l(w.title)} y={-116} />}
              </g>
            ),
          )}
        </g>

        {/* fixed overlays: paper grain, vignette, compass */}
        <rect width={size.w} height={size.h} filter="url(#paper)" pointerEvents="none" />
        <rect width={size.w} height={size.h} fill="url(#vignette)" pointerEvents="none" />
        <Compass x={88} y={size.h - 96} r3d={render3d} />
        {/* neatline: double rule with an alternating graduated border, as on engraved maps */}
        <g pointerEvents="none" fill="none" stroke="#4a3a26">
          <rect x={6} y={6} width={size.w - 12} height={size.h - 12} strokeWidth={1.4} />
          <rect x={10.5} y={10.5} width={size.w - 21} height={size.h - 21} strokeWidth={4} strokeDasharray="22 22" strokeOpacity={0.75} />
          <rect x={13} y={13} width={size.w - 26} height={size.h - 26} strokeWidth={0.7} />
        </g>
      </svg>
    </div>
  )
}

/** Crossed flag pins: two sides cross like an emblem, three fan out; cloth hangs outward. */
function FlagPin({ sides, fontOk, r3d }: { sides: Side[]; fontOk: boolean; r3d: typeof FlagRender | null }) {
  const n = sides.length
  const H = 86
  // poles stand apart on the ground and cross in an X a third of the way up
  const crossAt = H / 3
  const angles = sides.map((_, i) => {
    const k = i - (n - 1) / 2
    return n === 2 ? (k < 0 ? -16 : 16) : k * 22
  })
  const bases = angles.map((a) => -crossAt * Math.sin((a * Math.PI) / 180))
  const span = Math.max(8, ...bases.map(Math.abs))
  return (
    <g>
      <ellipse cx={6} cy={3} rx={span + 10} ry={4.5} fill="#3a2a14" opacity={0.32} filter="url(#ground-shadow)" />
      {sides.map((s, i) => {
        const k = i - (n - 1) / 2
        const dir = k < 0 ? -1 : 1
        const angle = angles[i]
        const base = bases[i]
        const h = n === 3 && k === 0 ? H * 1.12 : H
        const tug = s.banner.kind === 'tug'
        const portrait = s.banner.emblem === 'char'
        const streamers = (s.banner.tails ?? 0) > 0
        const [fw, fh] = tug ? [46, 58] : streamers ? [76, 40] : portrait ? [34, 42] : [46, 32]
        const sprite = r3d?.renderFlag(s.banner, dir < 0)
        if (r3d && sprite) {
          const u = h / r3d.POLE
          return (
            <g key={s.id} transform={`translate(${base},0) rotate(${angle})`}>
              <image
                href={sprite.url}
                x={-sprite.extent * u}
                y={-r3d.TOP * u}
                width={sprite.extent * 2 * u}
                height={(r3d.TOP - r3d.BOTTOM) * u}
                className="hmap-flag3d"
              />
            </g>
          )
        }
        const href = fontOk || !portrait ? bannerDataUrl(s.banner, streamers && dir < 0) : undefined
        return (
          <g key={s.id} transform={`translate(${base},0) rotate(${angle})`}>
            <line x1={0} y1={0} x2={0} y2={-h} stroke={s.banner.pole ?? '#4b3826'} strokeWidth={2.6} strokeLinecap="round" />
            {s.banner.finial === 'spear-tuft' && (
              <g transform={`translate(0,${-h})`}>
                {/* 纛頭: feather tuft under the tip */}
                {[-50, -25, 0, 25, 50].map((a) => (
                  <path key={a} d="M0,0 q1.5,6 0,10" stroke="#3a2a22" strokeWidth={2.2} fill="none" strokeLinecap="round" transform={`rotate(${a})`} />
                ))}
                {/* 鎞首: spear-like tip */}
                <path d="M0,-13 L3,-3 L1.2,0 L-1.2,0 L-3,-3 Z" fill="#d4b062" stroke="#6b5226" strokeWidth={0.8} />
              </g>
            )}
            {href && (
              <image
                href={href}
                x={tug ? -fw / 2 : dir > 0 ? 1 : -fw - 1}
                y={tug ? -h - 6 : -h + 2}
                width={fw}
                height={fh}
                preserveAspectRatio={tug ? 'xMidYMin meet' : 'none'}
              />
            )}
          </g>
        )
      })}
    </g>
  )
}

/** Map label on a small parchment cartouche with an ink rule, in calligraphic type. */
function Cartouche({ text, y }: { text: string; y: number }) {
  const cjk = /[\u3400-\u9fff]/.test(text)
  const w = cjk ? text.length * 17 + 26 : text.length * 8.6 + 26
  return (
    <g transform={`translate(0,${y})`} className="hmap-cartouche">
      <rect x={-w / 2 + 2} y={-12} width={w} height={26} rx={2} fill="#3a2a14" opacity={0.18} />
      <rect x={-w / 2} y={-14} width={w} height={26} rx={2} fill="#f4e8cb" stroke="#4a3a26" strokeWidth={0.9} />
      <rect x={-w / 2 + 3} y={-11} width={w - 6} height={20} rx={1} fill="none" stroke="#4a3a26" strokeOpacity={0.45} strokeWidth={0.6} />
      <text y={0} className="hmap-pin-label">
        {text}
      </text>
    </g>
  )
}

function Compass({ x, y, r3d }: { x: number; y: number; r3d: typeof FlagRender | null }) {
  const url = r3d?.renderCompass()
  return (
    <g transform={`translate(${x},${y})`} className="hmap-compass" pointerEvents="none">
      {url ? (
        <image href={url} x={-38} y={-38} width={76} height={76} className="hmap-compass-3d" />
      ) : (
        <>
          <circle r={34} fill="none" stroke="#4a3a26" strokeOpacity={0.5} />
          {[0, 90, 180, 270].map((a) => (
            <path key={a} d="M0,-32 L5,0 L0,6 L-5,0 Z" transform={`rotate(${a})`} fill={a === 0 ? '#7a1f12' : '#4a3a26'} opacity={0.85} />
          ))}
        </>
      )}
      <text y={-43} textAnchor="middle" className="hmap-compass-n">
        N
      </text>
    </g>
  )
}
