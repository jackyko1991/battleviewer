import { geoCircle, geoGraticule10, geoNaturalEarth1, geoPath } from 'd3-geo'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import type { FeatureCollection, Geometry } from 'geojson'
import { feature } from 'topojson-client'
import type { GeometryObject, Topology } from 'topojson-specification'
import { useEffect, useMemo, useRef, useState } from 'react'
import { areas } from '../content'
import { useT } from '../i18n'
import type { Side, War } from '../schema/catalog'
import { bannerDataUrl, ensureBannerFont } from './banner'

/**
 * Era-neutral home map in the style of an antique printed atlas (SVG, no WebGL):
 * parchment, hand-tinted coasts with "water lining" ripples, faint graticule,
 * watercolour region washes, italic region names, compass rose, and each war's
 * real banners as crossed flag pins. Choosing a war glides the map to it.
 */
const FOCUS_K = 7

type Land = FeatureCollection<Geometry>

export default function HistoricalMap({ wars, selected, onSelect }: { wars: War[]; selected: War; onSelect: (w: War) => void }) {
  const { l } = useT()
  const wrap = useRef<HTMLDivElement>(null!)
  const svg = useRef<SVGSVGElement>(null!)
  const layer = useRef<SVGGElement>(null!)
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  const [size, setSize] = useState({ w: 800, h: 500 })
  const [k, setK] = useState(1)
  const [land, setLand] = useState<Land | null>(null)
  const [fontOk, setFontOk] = useState(false)

  useEffect(() => {
    import('world-atlas/land-50m.json').then((m) => {
      const topo = m.default as unknown as Topology<{ land: GeometryObject }>
      setLand(feature(topo, topo.objects.land) as unknown as Land)
    })
    ensureBannerFont().then(() => setFontOk(true))
  }, [])

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const projection = useMemo(
    () => geoNaturalEarth1().fitExtent([[20, 20], [size.w - 20, size.h - 20]], { type: 'Sphere' }),
    [size],
  )
  const path = useMemo(() => geoPath(projection), [projection])
  const sphere = useMemo(() => path({ type: 'Sphere' }) ?? '', [path])
  const graticule = useMemo(() => path(geoGraticule10()) ?? '', [path])
  const landD = useMemo(() => (land ? (path(land) ?? '') : ''), [land, path])
  const washes = useMemo(
    () => areas.map((a) => ({ a, d: path(geoCircle().center([a.center[1], a.center[0]]).radius(a.radius)()) ?? '' })),
    [path],
  )

  // pan / zoom
  useEffect(() => {
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 24])
      .translateExtent([
        [0, 0],
        [size.w, size.h],
      ])
      .on('zoom', (e) => {
        layer.current.setAttribute('transform', e.transform.toString())
        setK(e.transform.k)
      })
    zoomer.current = z
    select(svg.current).call(z)
    return () => {
      select(svg.current).on('.zoom', null)
    }
  }, [size])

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

  const inv = 1 / k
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
            <path key={w} d={landD} fill="none" stroke="#3f5f72" strokeOpacity={0.07 + i * 0.05} strokeWidth={w} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          ))}
          <path d={landD} fill="#efe1bd" stroke="#4a3a26" strokeWidth={1.1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          {washes.map(({ a, d }) => (
            <path key={a.id} d={d} fill={a.color} fillOpacity={0.14} stroke={a.color} strokeOpacity={0.6} strokeWidth={1.4} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" filter="url(#wash)" />
          ))}
          {areas.map((a) => {
            const p = projection([a.labelAt[1], a.labelAt[0]])
            return p ? (
              <text key={a.id} className="hmap-region" transform={`translate(${p[0]},${p[1]}) scale(${inv})`} fill={a.color}>
                {l(a.name)}
              </text>
            ) : null
          })}
          {wars.map((w) => {
            const p = projection([w.location[1], w.location[0]])
            if (!p) return null
            const on = w.id === selected.id
            return (
              <g
                key={w.id}
                className={`hmap-pin${on ? ' on' : ''}`}
                transform={`translate(${p[0]},${p[1]}) scale(${inv * (on ? 1 : 0.62)})`}
                onClick={() => onSelect(w)}
              >
                <FlagPin sides={w.sides} fontOk={fontOk} />
                {on && (
                  <text className="hmap-pin-label" y={-104}>
                    {l(w.title)}
                  </text>
                )}
              </g>
            )
          })}
        </g>

        {/* fixed overlays: paper grain, vignette, compass */}
        <rect width={size.w} height={size.h} filter="url(#paper)" pointerEvents="none" />
        <rect width={size.w} height={size.h} fill="url(#vignette)" pointerEvents="none" />
        <Compass x={70} y={size.h - 80} />
      </svg>
    </div>
  )
}

/** Crossed flag pins: two sides cross like an emblem, three fan out; cloth hangs outward. */
function FlagPin({ sides, fontOk }: { sides: Side[]; fontOk: boolean }) {
  const n = sides.length
  const H = 86
  return (
    <g>
      <ellipse cx={0} cy={2} rx={9} ry={3.5} fill="#000" opacity={0.18} />
      {sides.map((s, i) => {
        const k = i - (n - 1) / 2
        const dir = k < 0 ? -1 : 1
        const angle = n === 2 ? (k < 0 ? -16 : 16) : k * 22
        const h = n === 3 && k === 0 ? H * 1.12 : H
        const tug = s.banner.kind === 'tug'
        const portrait = s.banner.emblem === 'char'
        const [fw, fh] = tug ? [46, 58] : portrait ? [34, 42] : [46, 32]
        const href = fontOk || !portrait ? bannerDataUrl(s.banner) : undefined
        return (
          <g key={s.id} transform={`rotate(${angle})`}>
            <line x1={0} y1={0} x2={0} y2={-h} stroke="#4b3826" strokeWidth={2.6} strokeLinecap="round" />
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
      <circle r={4.5} fill="#7a1f12" stroke="#fdf8ea" strokeWidth={1.5} />
    </g>
  )
}

function Compass({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x},${y})`} className="hmap-compass" pointerEvents="none">
      <circle r={34} fill="none" stroke="#4a3a26" strokeOpacity={0.5} />
      <circle r={28} fill="none" stroke="#4a3a26" strokeOpacity={0.3} strokeDasharray="2 3" />
      {[0, 90, 180, 270].map((a) => (
        <path key={a} d="M0,-32 L5,0 L0,6 L-5,0 Z" transform={`rotate(${a})`} fill={a === 0 ? '#7a1f12' : '#4a3a26'} opacity={0.85} />
      ))}
      {[45, 135, 225, 315].map((a) => (
        <path key={a} d="M0,-20 L3,0 L0,4 L-3,0 Z" transform={`rotate(${a})`} fill="#4a3a26" opacity={0.5} />
      ))}
      <text y={-38} textAnchor="middle" className="hmap-compass-n">
        N
      </text>
    </g>
  )
}
