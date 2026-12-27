import { create } from 'zustand'
import type { ViewMode } from '../schema/battle'

export type Lang = 'zh' | 'en'
/** Ground layer: our terrain (painted land cover with the relief drawn in), or the modern (2016) satellite view. */
export type BaseMap = 'terrain' | 'satellite'

interface ViewerState {
  battleId: string
  mode: ViewMode
  lang: Lang
  phaseIndex: number // target phase in the resolved list
  playing: boolean
  showSupply: boolean
  showUnits: boolean // the armies on the ground, in formation, under their counters
  showTactical: boolean // fronts, zones and operation arrows
  showLabels: boolean // city banners and unit counters
  baseMap: BaseMap
  panel: 'phase' | 'background' | 'people' | 'compare'
  panelOpen: boolean // the side panel: open, or folded up to its tabs
  hiUnit: string | null // unit under the pointer (in the scene or the side panel): shows its label
  setHiUnit: (id: string | null) => void
  setMode: (m: ViewMode, phaseIndex: number) => void
  setLang: (l: Lang) => void
  goTo: (i: number) => void
  setPlaying: (p: boolean) => void
  toggleSupply: () => void
  toggleUnits: () => void
  toggleTactical: () => void
  toggleLabels: () => void
  setBaseMap: (b: BaseMap) => void
  setPanel: (p: ViewerState['panel']) => void
  setPanelOpen: (open: boolean) => void
}

const initialLang: Lang = navigator.language?.startsWith('zh') ? 'zh' : 'en'

export const useViewer = create<ViewerState>((set) => ({
  battleId: 'xiangyang',
  mode: 'history',
  lang: (localStorage.getItem('bv.lang') as Lang | null) ?? initialLang,
  phaseIndex: 0,
  playing: false,
  showSupply: true,
  showUnits: true,
  showTactical: true,
  showLabels: true,
  baseMap: 'terrain',
  panel: 'phase',
  panelOpen: localStorage.getItem('bv.panel') !== 'folded',
  hiUnit: null,
  setHiUnit: (hiUnit) => set({ hiUnit }),
  setMode: (mode, phaseIndex) => set({ mode, phaseIndex }),
  setLang: (lang) => {
    localStorage.setItem('bv.lang', lang)
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en'
    // a link that names a language follows the choice, or a reload would bring the old one back
    const hash = location.hash.replace(/([?&]lang=)(zh|en)\b/, `$1${lang}`)
    if (hash !== location.hash) history.replaceState(history.state, '', hash)
    set({ lang })
  },
  goTo: (phaseIndex) => set({ phaseIndex }),
  setPlaying: (playing) => set({ playing }),
  toggleSupply: () => set((s) => ({ showSupply: !s.showSupply })),
  toggleUnits: () => set((s) => ({ showUnits: !s.showUnits })),
  toggleTactical: () => set((s) => ({ showTactical: !s.showTactical })),
  toggleLabels: () => set((s) => ({ showLabels: !s.showLabels })),
  setBaseMap: (baseMap) => set({ baseMap }),
  // choosing a page opens the panel if it was folded
  setPanel: (panel) => {
    localStorage.setItem('bv.panel', 'open')
    set({ panel, panelOpen: true })
  },
  setPanelOpen: (panelOpen) => {
    localStorage.setItem('bv.panel', panelOpen ? 'open' : 'folded')
    set({ panelOpen })
  },
}))
