import type { CSSProperties } from 'react'

/**
 * Era themes. The home page is deliberately neutral ("atlas"); a war page and its
 * battles take the theme named in wars.json, so each era gets its own look.
 * Add a theme here (e.g. "archive" for 20th-century wars) and reference it from a war.
 */
export interface Theme {
  paper: string // page / 3D background + fog
  card: string
  ink: string
  inkSoft: string
  accent: string
  body: string // font stack: Latin face first, CJK fallback after it
  display: string
}

const CJK_NEUTRAL = "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', sans-serif"
/** Song-Yuan pages: a brush face for headings and a clear one for text. Yuji Mai is a Japanese font; WenKai fills in the characters it lacks. */
const CJK_BRUSH = "'Yuji Mai', 'LXGW WenKai TC', 'Kaiti TC', 'STKaiti', 'DFKai-SB', serif"
const CJK_TEXT = "'Chiron Hei HK', 'PingFang TC', 'Microsoft JhengHei', sans-serif"

export const themes = {
  atlas: {
    paper: '#f5efdc',
    card: '#fdf8ea',
    ink: '#22262b',
    inkSoft: '#5f6670',
    accent: '#b23a26',
    body: `'Inter', ${CJK_NEUTRAL}`,
    display: `'Cinzel', ${CJK_NEUTRAL}`,
  },
  'ink-wash': {
    paper: '#efe6d2',
    card: '#f7f0df',
    ink: '#2b2520',
    inkSoft: '#5d5247',
    accent: '#b5432f',
    body: `'Alegreya', ${CJK_TEXT}`,
    display: `'Alegreya', ${CJK_BRUSH}`,
  },
  parchment: {
    paper: '#e8d8b5',
    card: '#f2e5c6',
    ink: '#2a1f16',
    inkSoft: '#5e4a36',
    accent: '#8e1b1b',
    body: `'IM Fell English', ${CJK_NEUTRAL}`,
    display: `'IM Fell English SC', ${CJK_NEUTRAL}`,
  },
} satisfies Record<string, Theme>

export type ThemeId = keyof typeof themes
export const themeIds = Object.keys(themes) as ThemeId[]

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return `${n >> 16}, ${(n >> 8) & 255}, ${n & 255}`
}

export function themeVars(id: ThemeId): CSSProperties {
  const t: Theme = themes[id]
  return {
    '--paper': t.paper,
    '--paper-rgb': rgb(t.paper),
    '--card-rgb': rgb(t.card),
    '--ink': t.ink,
    '--ink-rgb': rgb(t.ink),
    '--ink-soft': t.inkSoft,
    '--seal': t.accent,
    '--serif': t.body,
    '--display': t.display,
    background: t.paper,
    color: t.ink,
    fontFamily: t.body,
  } as CSSProperties
}
