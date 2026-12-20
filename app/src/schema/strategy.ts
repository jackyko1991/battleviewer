import { z } from 'zod'

/**
 * A war's strategic view (戰略): its theatre, places, frontier lines and phases with campaign
 * movements. Coordinates are [lat, lon] like wars.json. Each item carries a confidence so the
 * page can mark reconstructions honestly.
 */
const L10n = z.object({ zh: z.string(), en: z.string() })
const LatLon = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])
const Confidence = z.enum(['sourced', 'inferred', 'disputed'])

const Place = z.object({
  id: z.string(),
  name: L10n,
  at: LatLon,
  kind: z.enum(['capital', 'city', 'fortress', 'pass', 'battle']),
  faction: z.string().optional(),
  note: L10n.optional(),
  /** Campaign id in wars.json: the place opens that campaign. */
  campaign: z.string().optional(),
  /** Label side: right (default), left, top or bottom — to keep close neighbours apart. */
  label: z.enum(['r', 'l', 't', 'b']).default('r'),
})

const Line = z.object({
  id: z.string(),
  name: L10n,
  path: z.array(LatLon).min(2),
  confidence: Confidence,
  note: L10n.optional(),
  /** Faction holding the land south / north of this line: drawn as a watercolour wash. */
  south: z.string().optional(),
  north: z.string().optional(),
  /** Points closing each wash polygon from the line's last point back round to its first (default: straight south / north). */
  southClose: z.array(LatLon).default([]),
  northClose: z.array(LatLon).default([]),
})

const River = z.object({ id: z.string(), name: L10n, path: z.array(LatLon).min(2) })
const RiverLabel = z.object({ name: L10n, at: LatLon, angle: z.number().default(0) })
/** Named terrain that shaped the war: mountain ranges, basins and plains, passes and gorges. */
const Terrain = z.object({
  name: L10n,
  at: LatLon,
  kind: z.enum(['range', 'region', 'pass']),
  angle: z.number().default(0),
})
const HistoricalMap = z.object({
  id: z.string(),
  title: L10n,
  file: z.string(), // under app/public
  years: z.tuple([z.number().int(), z.number().int()]),
  credit: L10n,
  source: z.string().url(),
})

const Move = z.object({
  faction: z.string(),
  label: L10n,
  path: z.array(LatLon).min(2),
  /** 'advance' (arrow), 'retreat' (dashed arrow), 'flight' (dotted, e.g. a court fleeing) */
  kind: z.enum(['advance', 'retreat', 'flight']).default('advance'),
  confidence: Confidence,
})

/**
 * Who held what in a period: each faction's realm as one or more polygons ([lat, lon] rings).
 * Rings may run out to sea or off the map: washes are clipped to the land.
 */
const Territory = z.object({
  id: z.string(),
  realms: z.array(z.object({ faction: z.string(), polygons: z.array(z.array(LatLon).min(3)).min(1) })),
  confidence: Confidence,
  note: L10n.optional(),
})

const Phase = z.object({
  id: z.string(),
  start: z.number().int(),
  end: z.number().int(),
  title: L10n,
  desc: L10n,
  /** Frontier line ids drawn in this phase. */
  frontiers: z.array(z.string()).default([]),
  /** Territory id washed in this phase (falls back to washes either side of the frontiers). */
  territory: z.string().optional(),
  moves: z.array(Move).default([]),
  /** Places emphasised in this phase. */
  focus: z.array(z.string()).default([]),
  /** Places that fall in this phase (drawn with a burnt mark from here on). */
  falls: z.array(z.string()).default([]),
  campaign: z.string().optional(),
  sources: z.array(z.string()).default([]),
  confidence: Confidence,
})

export const Strategy = z.object({
  war: z.string(),
  /** Theatre framing: [south-west, north-east] corners as [lat, lon]. */
  theatre: z.tuple([LatLon, LatLon]),
  factions: z.array(z.object({ id: z.string(), name: L10n, color: z.string().regex(/^#[0-9a-fA-F]{6}$/) })),
  places: z.array(Place),
  lines: z.array(Line).default([]),
  territories: z.array(Territory).default([]),
  /** Rivers missing from the base data (drawn like the emphasised ones). */
  rivers: z.array(River).default([]),
  /** Natural Earth river names (en) to draw prominently: the war's strategic waterways. */
  keyRivers: z.array(z.string()).default([]),
  riverLabels: z.array(RiverLabel).default([]),
  terrain: z.array(Terrain).default([]),
  historicalMaps: z.array(HistoricalMap).default([]),
  phases: z.array(Phase).min(1),
})
export type Strategy = z.infer<typeof Strategy>

/** Cross-reference checks (zod can't see across arrays): returns human-readable errors. */
export function validateStrategy(s: Strategy, campaignIds: Set<string>): string[] {
  const errs: string[] = []
  const places = new Set(s.places.map((p) => p.id))
  const lines = new Set(s.lines.map((l) => l.id))
  const factions = new Set(s.factions.map((f) => f.id))
  for (const t of s.territories)
    for (const r of t.realms) if (!factions.has(r.faction)) errs.push(`territory ${t.id}: unknown faction ${r.faction}`)
  for (const ln of s.lines)
    for (const f of [ln.south, ln.north]) if (f && !factions.has(f)) errs.push(`line ${ln.id}: unknown faction ${f}`)
  for (const p of s.places) {
    if (p.campaign && !campaignIds.has(p.campaign)) errs.push(`place ${p.id}: unknown campaign ${p.campaign}`)
    if (p.faction && !factions.has(p.faction)) errs.push(`place ${p.id}: unknown faction ${p.faction}`)
  }
  let prevEnd = -Infinity
  for (const ph of s.phases) {
    if (ph.end < ph.start) errs.push(`phase ${ph.id}: end before start`)
    if (ph.start < prevEnd - 1) errs.push(`phase ${ph.id}: out of order`)
    prevEnd = ph.end
    for (const f of ph.frontiers) if (!lines.has(f)) errs.push(`phase ${ph.id}: unknown line ${f}`)
    if (ph.territory && !s.territories.some((t) => t.id === ph.territory)) errs.push(`phase ${ph.id}: unknown territory ${ph.territory}`)
    for (const id of [...ph.focus, ...ph.falls]) if (!places.has(id)) errs.push(`phase ${ph.id}: unknown place ${id}`)
    for (const m of ph.moves) if (!factions.has(m.faction)) errs.push(`phase ${ph.id}: unknown faction ${m.faction}`)
    if (ph.campaign && !campaignIds.has(ph.campaign)) errs.push(`phase ${ph.id}: unknown campaign ${ph.campaign}`)
  }
  return errs
}
