import { useEffect, useState } from 'react'

/** The lettering drawn on canvases for the map: Alegreya for Latin, Yuji Mai for Chinese, WenKai for the characters it lacks. */
export const MAP_FONT = '"Alegreya", "Yuji Mai", "LXGW WenKai TC", "Kaiti TC", serif'

/** Canvases do not wait for web fonts: true once those needed for `text` are in, so the lettering can be drawn again. */
export function useMapFont(text: string): boolean {
  const [ready, setReady] = useState('')
  useEffect(() => {
    let live = true
    if (text) document.fonts.load(`italic 700 72px ${MAP_FONT}`, text).then(() => live && setReady(text), () => undefined)
    return () => {
      live = false
    }
  }, [text])
  return ready === text
}
