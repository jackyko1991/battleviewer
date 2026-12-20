import { z } from 'zod'
import { Confidence, L10n } from './battle'

/** Procedurally drawn banner of one belligerent (see ui/banner.ts). */
export const BannerSpec = z.object({
  kind: z.enum(['field', 'tug']), // cloth banner, or horse-tail standard
  color: z.string(),
  fg: z.string().optional(),
  emblem: z.enum(['none', 'char', 'jerusalem-cross', 'crescent']).default('none'),
  // fly edge: plain, or cut into two rounded tongues (the Mamluk banner of the Catalan Atlas, 1375)
  fly: z.enum(['straight', 'tongues']).default('straight'),
  char: z.string().optional(),
  // flame-shaped streamers (旒) trailing from the fly, as on Song banners in 大駕鹵簿圖書
  tails: z.number().int().min(0).max(5).default(0),
  // pole top: Song 武經總要 banners carry a spear-like 鎞首 over a feather tuft (纛頭) on a lacquered pole (漆竿)
  finial: z.enum(['none', 'spear-tuft']).default('none'),
  pole: z.string().optional(),
  /** Script of the banner character, matched to the period: 漢隸 clerical (Han–Jin), Song-print 仿宋, or modern 楷 fallback. */
  script: z.enum(['li', 'fangsong', 'kai']).default('kai'),
})
export type BannerSpec = z.infer<typeof BannerSpec>

const Side = z.object({ id: z.string(), name: L10n, banner: BannerSpec, confidence: Confidence, note: L10n })
export type Side = z.infer<typeof Side>

const Campaign = z.object({
  id: z.string(),
  battle: z.string().nullable(), // null = coming soon
  title: L10n,
  date: L10n,
  teaser: L10n,
})

export const War = z.object({
  id: z.string(),
  title: L10n,
  period: L10n,
  startYear: z.number(), // negative = BCE
  endYear: z.number(),
  region: L10n,
  area: z.string(), // lane on the landing timeline; must exist in catalog.areas
  location: z.tuple([z.number(), z.number()]), // [lat, lon] of the flag on the globe
  sides: z.array(Side).min(2).max(3), // belligerents and the banners they actually flew
  summary: L10n,
  art: z.string().nullable(), // path under app/public; null = procedural ink-wash
  artFocus: z.string().default('50% 50%'), // CSS object-position: where the artwork's subject is
  palette: z.string(),
  theme: z.enum(['ink-wash', 'parchment']), // era look for the war page and its battles (see src/themes.ts)
  campaigns: z.array(Campaign).min(1),
})
export type War = z.infer<typeof War>
export type Campaign = z.infer<typeof Campaign>

export const Area = z.object({
  id: z.string(),
  name: L10n,
  color: z.string(),
  center: z.tuple([z.number(), z.number()]), // [lat, lon] of the glow on the globe
  radius: z.number(), // degrees
  labelAt: z.tuple([z.number(), z.number()]), // [lat, lon] of the region name on the map
})
export type Area = z.infer<typeof Area>

export const Catalog = z.object({ areas: z.array(Area).min(1), wars: z.array(War) })

export const Credits = z.object({
  assets: z.array(
    z.object({ file: z.string(), title: L10n, holder: L10n, source: z.string().url(), license: z.string(), changes: z.string() }),
  ),
})
export type Credits = z.infer<typeof Credits>
