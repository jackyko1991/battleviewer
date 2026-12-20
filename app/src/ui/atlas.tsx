import { geoArea, geoGraticule10, geoNaturalEarth1, geoPath, type GeoProjection } from 'd3-geo'
import type { FeatureCollection, Geometry } from 'geojson'
import { feature } from 'topojson-client'
import type { GeometryObject, Topology } from 'topojson-specification'
import { useEffect, useId, useMemo, useState } from 'react'
import relief from '../data/relief.json'

/**
 * Shared base map for the home atlas and the strategic views: Natural Earth land, shaded relief
 * (pre-projected by tools/map/build_basemap.py), rivers and coasts, in one projection family:
 * Natural Earth I centred on 62°E. Any `fitExtent` of that projection keeps the relief aligned,
 * because the image is placed from the projection's scale and translate.
 *
 * Two looks: 'atlas' (hand-tinted printed atlas) and 'ink' (Chinese ink wash on rice paper).
 */
export type Land = FeatureCollection<Geometry>
export type Rivers = FeatureCollection<Geometry, { rank: number; en: string; zh: string }>

export const atlasProjection = () => geoNaturalEarth1().rotate([-62, 0])

export function useAtlasData() {
  const [land, setLand] = useState<Land | null>(null)
  const [rivers, setRivers] = useState<Rivers | null>(null)
  useEffect(() => {
    let live = true
    import('world-atlas/land-50m.json').then((m) => {
      const topo = m.default as unknown as Topology<{ land: GeometryObject }>
      if (live) setLand(feature(topo, topo.objects.land) as unknown as Land)
    })
    import('../data/rivers.json').then((m) => live && setRivers(m.default as unknown as Rivers))
    return () => {
      live = false
    }
  }, [])
  return { land, rivers }
}

/** Extent of a regional relief image on the unit sphere, as written by tools/map/build_theatre_relief.py. */
export type ReliefDetail = { file: string; x0: number; y0: number; x1: number; y1: number }

export function AtlasLayers({
  projection,
  land,
  rivers,
  k,
  look = 'atlas',
  riverRank,
  emphasize = [],
  detail,
}: {
  projection: GeoProjection
  land: Land | null
  rivers: Rivers | null
  k: number
  look?: 'atlas' | 'ink'
  /** Highest river rank drawn (1 = biggest); default depends on zoom. */
  riverRank?: number
  /** River names (Natural Earth, English) drawn as strategic waterways: bolder, darker. */
  emphasize?: string[]
  /** A high-resolution regional relief (tint × hillshade) laid over the world relief. */
  detail?: ReliefDetail
}) {
  const uid = useId().replace(/:/g, '')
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
  const reliefBox = useMemo(() => {
    const s = projection.scale()
    const [tx, ty] = projection.translate()
    return { x: tx + s * relief.x0, y: ty - s * relief.y1, w: s * (relief.x1 - relief.x0), h: s * (relief.y1 - relief.y0) }
  }, [projection])
  const detailBox = useMemo(() => {
    if (!detail) return null
    const s = projection.scale()
    const [tx, ty] = projection.translate()
    return { x: tx + s * detail.x0, y: ty - s * detail.y1, w: s * (detail.x1 - detail.x0), h: s * (detail.y1 - detail.y0) }
  }, [projection, detail])
  const riverPaths = useMemo(
    () => (rivers?.features ?? []).map((f, i) => ({ key: i, rank: f.properties.rank, key2: emphasize.includes(f.properties.en), d: path(f) ?? '' })),
    [rivers, path, emphasize.join()],
  )
  const maxRank = riverRank ?? (k < 2 ? 5 : k < 5 ? 7 : 10)
  const ink = look === 'ink'

  return (
    <g>
      <defs>
        <clipPath id={`land-${uid}`}>
          <path d={landD} />
        </clipPath>
        {ink && (
          <>
            {/* ink bleeding into paper: a slightly rough, soft edge */}
            <filter id={`bleed-${uid}`} x="-5%" y="-5%" width="110%" height="110%">
              <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="3" result="n" />
              <feDisplacementMap in="SourceGraphic" in2="n" scale="3" />
              <feGaussianBlur stdDeviation="0.6" />
            </filter>
            {/* relief as ink wash: grey, contrasty, multiplied into the paper */}
            <filter id={`inkwash-${uid}`} colorInterpolationFilters="sRGB">
              <feColorMatrix type="saturate" values="0" />
              {/* shade → ink: deep shadows go to a blue-green ink (青綠), light stays paper-white */}
              <feComponentTransfer>
                <feFuncR type="table" tableValues="0.16 0.36 0.66 0.93 1" />
                <feFuncG type="table" tableValues="0.22 0.42 0.7 0.94 1" />
                <feFuncB type="table" tableValues="0.22 0.4 0.66 0.9 0.98" />
                <feFuncA type="linear" slope="1.25" />
              </feComponentTransfer>
              <feGaussianBlur stdDeviation="0.4" />
            </filter>
          </>
        )}
      </defs>
      <path d={sphere} fill={ink ? '#e7dfca' : '#a9c2cc'} />
      {!ink && <path d={graticule} fill="none" stroke="#5d4a30" strokeOpacity={0.16} strokeWidth={0.6} vectorEffect="non-scaling-stroke" />}
      {/* water lining: ripples drawn as wide translucent strokes under the land */}
      {(ink ? [22, 12, 5] : [18, 12, 7]).map((w, i) => (
        <path
          key={w}
          d={rippleD}
          fill="none"
          stroke={ink ? '#55606a' : '#3f5f72'}
          strokeOpacity={ink ? 0.05 + i * 0.035 : 0.07 + i * 0.05}
          strokeWidth={w}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
      ))}
      <path d={landD} fill={ink ? '#f4eedd' : '#efe1bd'} />
      <image
        href={`${import.meta.env.BASE_URL}map/relief.webp`}
        x={reliefBox.x}
        y={reliefBox.y}
        width={reliefBox.w}
        height={reliefBox.h}
        preserveAspectRatio="none"
        clipPath={`url(#land-${uid})`}
        opacity={ink ? 0.95 : 0.9}
        filter={ink ? `url(#inkwash-${uid})` : undefined}
        style={ink ? { mixBlendMode: 'multiply' } : undefined}
      />
      {detail && detailBox && (
        <image
          href={`${import.meta.env.BASE_URL}${detail.file}`}
          x={detailBox.x}
          y={detailBox.y}
          width={detailBox.w}
          height={detailBox.h}
          preserveAspectRatio="none"
          clipPath={`url(#land-${uid})`}
          filter={ink ? `url(#inkwash-${uid})` : undefined}
          style={ink ? { mixBlendMode: 'multiply' } : undefined}
        />
      )}
      <g
        fill="none"
        stroke={ink ? '#3e4a52' : '#4d7488'}
        strokeLinecap="round"
        strokeLinejoin="round"
        pointerEvents="none"
        filter={ink ? `url(#bleed-${uid})` : undefined}
      >
        {riverPaths
          .filter((r) => r.rank <= maxRank || r.key2)
          .map((r) => (
            <path
              key={r.key}
              d={r.d}
              stroke={r.key2 ? (ink ? '#2c3a44' : '#3a6378') : undefined}
              strokeWidth={r.key2 ? 2.3 : (r.rank <= 2 ? 1.5 : r.rank <= 4 ? 1.05 : 0.7) * (ink ? 1.35 : 1)}
              strokeOpacity={ink ? 0.7 : r.key2 ? 0.95 : 0.85}
              vectorEffect="non-scaling-stroke"
            />
          ))}
      </g>
      <path
        d={landD}
        fill="none"
        stroke={ink ? '#2f2a24' : '#6a5538'}
        strokeWidth={ink ? 1.1 : 0.85}
        strokeOpacity={ink ? 0.75 : 1}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        filter={ink ? `url(#bleed-${uid})` : undefined}
      />
    </g>
  )
}
