import { useEffect, useState } from 'react'
import { ensureBannerFont } from './banner'
import type * as FlagRender from './flagRender'

/** Loads the three.js flag renderer on demand (after the banner font), so the home chunk stays light. */
export function useFlag3d(): typeof FlagRender | null {
  const [mod, setMod] = useState<typeof FlagRender | null>(null)
  useEffect(() => {
    let live = true
    ensureBannerFont()
      .then(() => import('./flagRender'))
      .then((m) => live && setMod(m))
    return () => {
      live = false
    }
  }, [])
  return mod
}
