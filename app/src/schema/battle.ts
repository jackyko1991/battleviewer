import { z } from 'zod'

/** Every user-facing content string must exist in both languages. */
export const L10n = z.object({ zh: z.string().min(1), en: z.string().min(1) })
export type L10n = z.infer<typeof L10n>

export const Mode = z.enum(['history', 'story', 'both'])
export type Mode = z.infer<typeof Mode>
export type ViewMode = 'history' | 'story'

export const Confidence = z.enum(['sourced', 'inferred', 'legend', 'fiction'])
export type Confidence = z.infer<typeof Confidence>

/** Local map coordinates: 1 unit = 100 m, x = east, z = south (three.js ground plane). */
const Vec2 = z.tuple([z.number(), z.number()])
export type Vec2 = z.infer<typeof Vec2>

export const Formation = z.enum(['line', 'column', 'square', 'wedge', 'siege-ring', 'convoy', 'garrison', 'scattered'])
export type Formation = z.infer<typeof Formation>

const Source = z.object({
  ref: z.string().min(1), // e.g. "宋史·卷四十六·度宗本紀"
  note: L10n.optional(),
  url: z.string().url().optional(),
})

/** A passage of a primary source in the original words, with our own translation. Only texts out of copyright. */
export const Quote = z.object({ text: z.string().min(1), en: z.string().min(1), ref: L10n, url: z.string().url() })
export type Quote = z.infer<typeof Quote>

/** A picture in the side panel (app/public/<file>); its author and licence are in content/credits.json. */
export const Picture = z.object({
  file: z.string(),
  caption: L10n,
  /** photo: the place today or in an old photograph; art: a historical picture; ai: made up by an image generator. */
  kind: z.enum(['photo', 'art', 'ai']),
})
export type Picture = z.infer<typeof Picture>

const Strength = z.object({
  min: z.number().int().nonnegative(),
  max: z.number().int().nonnegative(),
  confidence: Confidence,
  note: L10n.optional(),
})

const Unit = z.object({
  id: z.string(),
  faction: z.string(),
  type: z.string(), // key into the era unit registry
  name: L10n,
  commander: L10n.optional(),
  strength: Strength,
  /** The unit's standard on the map: a character banner (旗) or a horsetail tug. Default: the faction's. */
  standard: z.enum(['char', 'tug']).optional(),
  /** Fleets: how many hulls are drawn and what they are (default: from its strength, a war fleet). */
  fleet: z.object({ ships: z.number().int().min(1).max(72), make: z.enum(['war', 'relief', 'rafts']) }).optional(),
})

const UnitSnapshot = z.object({
  unit: z.string(),
  pos: Vec2,
  /** A fleet running a blockade: where it sets out in this phase; it breaks through towards `pos`, or is lost on the way. */
  from: Vec2.optional(),
  facing: z.number().default(0), // degrees, 0 = north (-z), clockwise
  formation: Formation.default('line'),
  state: z.enum(['idle', 'moving', 'fighting', 'routed', 'destroyed', 'surrendered']).default('idle'),
})

// yaw: degrees the camera swings round from due south; 0 = looking north, north at the top of the screen (the default)
const Camera = z.object({ target: Vec2, distance: z.number().positive(), pitch: z.number().default(50), yaw: z.number().default(0) })

const SupplyState = z.object({ route: z.string(), status: z.enum(['open', 'contested', 'cut']) })

/*
 * Tactical overlay (Hearts-of-Iron-style operations map), per phase, in map units like everything else.
 * Arrows: an operation's axis, drawn as a wide chevron arrow draped on the ground, tail to head.
 *   Styles: chevron (a main thrust; its label is written along the arrow), sweep (a thin ribbon fading in
 *   from the tail: a march, a night run, a flank), target (a curved axis ending on a round objective marker).
 * Fronts: a faction's line, drawn with teeth facing the enemy (towards `toward`; by default the centre
 *   of a closed ring, else the right-hand side of the line as drawn: going east, the teeth face south).
 *   Styles: comb (a band with square teeth, the army's name along it), teeth (triangles), dotted
 *   (a line of posts: forward positions, a front still forming), line (a plain band).
 * Zones: ground a faction holds, tinted in its colour (later zones paint over earlier ones).
 */
export const Arrow = z.object({
  faction: z.string(),
  kind: z.enum(['attack', 'relief', 'retreat', 'bombard']).default('attack'),
  path: z.array(Vec2).min(2),
  label: L10n.optional(),
  style: z.enum(['chevron', 'sweep', 'target']).default('chevron'),
  /** The operation failed: the arrow stops short with a ✕ at its head. */
  fails: z.boolean().default(false),
})
export type Arrow = z.infer<typeof Arrow>
export const Front = z.object({
  faction: z.string(),
  path: z.array(Vec2).min(2),
  closed: z.boolean().default(false),
  toward: Vec2.optional(),
  style: z.enum(['comb', 'teeth', 'dotted', 'line']).default('teeth'),
  label: L10n.optional(),
})
export type Front = z.infer<typeof Front>
export const Zone = z.object({ faction: z.string(), polygon: z.array(Vec2).min(3) })
export type Zone = z.infer<typeof Zone>

export const Phase = z.object({
  id: z.string(),
  order: z.number(), // ordering within the resolved list; story phases may slot between history phases
  mode: Mode,
  replacesEventId: z.string().optional(),
  confidence: Confidence,
  dateLabel: L10n,
  title: L10n,
  desc: L10n,
  sources: z.array(Source).default([]),
  pictures: z.array(Picture).default([]),
  quote: Quote.optional(),
  camera: Camera,
  units: z.array(UnitSnapshot),
  supply: z.array(SupplyState).default([]),
  structuresRemoved: z.array(z.string()).default([]),
  arrows: z.array(Arrow).default([]),
  fronts: z.array(Front).default([]),
  zones: z.array(Zone).default([]),
})
export type Phase = z.infer<typeof Phase>

const SupplyRoute = z.object({
  id: z.string(),
  faction: z.string(),
  kind: z.enum(['river', 'road', 'cart', 'water-source']),
  name: L10n,
  path: z.array(Vec2).min(2),
  throughput: z.number().min(0).max(1),
  /**
   * Where the goods go from the route's end (or anywhere on it): 'road' finds its way over the ground, 'street'
   * runs as drawn, through a gate, over a bridge (hidden once that structure is gone), down a camp's lane.
   */
  branches: z.array(z.object({ kind: z.enum(['road', 'street']), path: z.array(Vec2).min(2), over: z.string().optional() })).default([]),
  /** the place the route comes from, marked on the map at its root (often just off the map edge) */
  from: L10n.optional(),
})

const Structure = z.object({
  id: z.string(),
  kind: z.enum(['city', 'fort', 'bridge', 'camp', 'spring']),
  faction: z.string().optional(),
  name: L10n,
  pos: Vec2,
  size: Vec2, // footprint (w, d) in map units — also used to flatten terrain
  rotation: z.number().default(0),
  /** Optional wall outline (local coords, clockwise from the NW corner); within `size`. Default: the rectangle. */
  outline: z.array(Vec2).min(3).optional(),
  /** Gates (local coords, snapped to the nearest wall), each with or without a barbican (甕城). Default: one per side. */
  gates: z.array(z.object({ at: Vec2, barbican: z.boolean().default(true), name: L10n.optional() })).optional(),
  /** Extra walls (local polylines): wing walls down to a river (雁翅城), an inner citadel, etc. */
  walls: z.array(z.array(Vec2).min(2)).default([]),
  /** Bridges: stakes driven into the river either side, linked by iron chains (the 1268–73 襄樊 barrier). */
  barrier: z.boolean().default(false),
})

const Faction = z.object({
  id: z.string(),
  name: L10n,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Default unit standard for this faction (Mongols: tug; Chinese armies: character banners). */
  standard: z.enum(['char', 'tug']).default('char'),
  /** Figure models for this side: infantry_<figures>, cavalry_<figures> (default: the faction id). */
  figures: z.string().optional(),
  /** Share of an infantry unit's blocks drawn as horsemen (a mixed army, e.g. the Mongol besiegers). */
  cavalryShare: z.number().min(0).max(1).default(0),
})

const Person = z.object({
  id: z.string(),
  name: L10n,
  role: L10n,
  mode: Mode, // 'story' = fictional person, 'both' = real person who also appears in the story
  bio: L10n,
  portrait: Picture.optional(),
})

export const Battle = z.object({
  id: z.string(),
  draft: z.boolean().default(false),
  meta: z.object({
    title: L10n,
    dates: L10n,
    location: L10n,
    era: z.string(),
    modes: z.array(Mode.exclude(['both'])).min(1),
    mapSize: Vec2,
    /** Script of the characters on unit banners, matched to the period (see BannerSpec.script). */
    bannerScript: z.enum(['li', 'fangsong', 'kai']).default('kai'),
  }),
  background: z.array(z.object({ heading: L10n, body: L10n, picture: Picture.optional(), quote: Quote.optional() })),
  factions: z.array(Faction).min(1),
  people: z.array(Person).default([]),
  units: z.array(Unit),
  storyOnlyUnits: z.array(Unit).default([]),
  structures: z.array(Structure).default([]),
  supplyRoutes: z.array(SupplyRoute).default([]),
  terrain: z.object({
    waterLevel: z.number(),
    /** Main river centreline and its low-water channel width (map units). */
    river: z.array(Vec2).min(2),
    riverWidth: z.number().positive(),
    /** The main river's name, written on the water. */
    riverName: L10n.optional(),
    /** Side rivers carved into the ground like the main one. */
    tributaries: z.array(z.object({ path: z.array(Vec2).min(2), width: z.number().positive(), name: L10n.optional() })).default([]),
    /**
     * Real relief: a heightmap built by `pixi run dem` (app/public/terrain/<dem>.bin/.json), at true
     * scale. `demWaterM` is the elevation (m) taken as the water surface (waterLevel).
     */
    dem: z.string().optional(),
    demWaterM: z.number().default(0),
    /**
     * Paint the terrain from traced satellite land cover (tools/terrain/clean_imagery.py):
     * terrain/<dem>-tint.jpg (colour), -cover.png (forest, field greenness, water), -cover.json.
     */
    imagery: z.boolean().default(false),
    /** Procedural hills, used only without a DEM. */
    hills: z.array(z.object({ pos: Vec2, radius: z.number(), height: z.number() })).default([]),
  }),
  phases: z.array(Phase).min(1),
  story: z
    .object({ work: L10n, creator: L10n, divergences: z.array(z.object({ story: L10n, history: L10n, picture: Picture.optional(), quote: Quote.optional() })) })
    .optional(),
})
export type Battle = z.infer<typeof Battle>
export type BattleInput = z.input<typeof Battle>

/** Cross-reference checks zod cannot express structurally. Returns a list of problems (empty = ok). */
export function validateBattleRefs(b: Battle): string[] {
  const errs: string[] = []
  const unitIds = new Set([...b.units, ...b.storyOnlyUnits].map((u) => u.id))
  const storyOnly = new Set(b.storyOnlyUnits.map((u) => u.id))
  const factionIds = new Set(b.factions.map((f) => f.id))
  const routeIds = new Set(b.supplyRoutes.map((r) => r.id))
  const structIds = new Set(b.structures.map((s) => s.id))
  for (const r of b.supplyRoutes) for (const q of r.branches) if (q.over && !structIds.has(q.over)) errs.push(`route ${r.id}: branch over unknown ${q.over}`)
  const phaseById = new Map(b.phases.map((p) => [p.id, p]))

  if (phaseById.size !== b.phases.length) errs.push('duplicate phase id')
  for (const u of [...b.units, ...b.storyOnlyUnits]) {
    if (!factionIds.has(u.faction)) errs.push(`unit ${u.id}: unknown faction ${u.faction}`)
    if (u.strength.min > u.strength.max) errs.push(`unit ${u.id}: strength min > max`)
  }
  for (const p of b.phases) {
    if (p.confidence === 'sourced' && p.sources.length === 0) errs.push(`phase ${p.id}: sourced but no sources`)
    if (p.mode === 'story' && !['legend', 'fiction'].includes(p.confidence))
      errs.push(`phase ${p.id}: story phase must be legend/fiction`)
    if (p.replacesEventId) {
      const target = phaseById.get(p.replacesEventId)
      if (!target) errs.push(`phase ${p.id}: replaces unknown ${p.replacesEventId}`)
      else if (target.mode !== 'history') errs.push(`phase ${p.id}: may only replace a history phase`)
      if (p.mode !== 'story') errs.push(`phase ${p.id}: only story phases may replace`)
    }
    for (const s of p.units) {
      if (!unitIds.has(s.unit)) errs.push(`phase ${p.id}: unknown unit ${s.unit}`)
      if (storyOnly.has(s.unit) && p.mode === 'history') errs.push(`phase ${p.id}: story-only unit ${s.unit} in history phase`)
    }
    for (const s of p.supply) if (!routeIds.has(s.route)) errs.push(`phase ${p.id}: unknown route ${s.route}`)
    for (const s of p.structuresRemoved) if (!structIds.has(s)) errs.push(`phase ${p.id}: unknown structure ${s}`)
    for (const o of [...p.arrows, ...p.fronts, ...p.zones])
      if (!factionIds.has(o.faction)) errs.push(`phase ${p.id}: tactical overlay with unknown faction ${o.faction}`)
  }
  return errs
}
