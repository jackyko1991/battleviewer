import { useEffect, useState } from 'react'

export type BattleParams = { mode?: 'history' | 'story'; phase?: number; lang?: 'zh' | 'en' }
export type Route = { kind: 'home' } | { kind: 'war'; id: string } | { kind: 'battle'; id: string; params: BattleParams }

/**
 * Hash routing keeps GitHub Pages happy (no server rewrites needed).
 * Battles accept deep-link params, e.g. #/battle/xiangyang?mode=story&phase=2&lang=zh
 */
export function parseHash(h: string): Route {
  const [path, query = ''] = h.replace(/^#/, '').split('?')
  const [, kind, id] = path.split('/')
  if (kind === 'war' && id) return { kind: 'war', id }
  if (kind === 'battle' && id) {
    const q = new URLSearchParams(query)
    const mode = q.get('mode')
    const lang = q.get('lang')
    const phase = Number(q.get('phase'))
    return {
      kind: 'battle',
      id,
      params: {
        mode: mode === 'story' || mode === 'history' ? mode : undefined,
        lang: lang === 'zh' || lang === 'en' ? lang : undefined,
        phase: Number.isInteger(phase) && phase > 0 ? phase - 1 : undefined, // 1-based in URLs
      },
    }
  }
  return { kind: 'home' }
}

export const href = (r: { kind: 'home' } | { kind: 'war'; id: string } | { kind: 'battle'; id: string }) =>
  r.kind === 'home' ? '#/' : `#/${r.kind}/${r.id}`

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash))
  useEffect(() => {
    const on = () => {
      setRoute(parseHash(location.hash))
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}
