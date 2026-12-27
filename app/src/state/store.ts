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
  showUnits: boolean // 3D figures (off by default: the operations map uses counters)
  showTactical: boolean // fronts, zones and operation arrows
  showLabels: boolean // city banners and unit counters
  baseMap: BaseMap
  panel: 'phase' | 'background' | 'people' | 'compare'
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
}

const initialLang: Lang = navigator.language?.startsWith('zh') ? 'zh' : 'en'

export const useViewer = create<ViewerState>((set) => ({
  battleId: 'xiangyang',
  mode: 'history',
  lang: (localStorage.getItem('bv.lang') as Lang | null) ?? initialLang,
  phaseIndex: 0,
  playing: false,
  showSupply: true,
  showUnits: false,
  showTactical: true,
  showLabels: true,
  baseMap: 'terrain',
  panel: 'phase',
  hiUnit: null,
  setHiUnit: (hiUnit) => set({ hiUnit }),
  setMode: (mode, phaseIndex) => set({ mode, phaseIndex }),
  setLang: (lang) => {
    localStorage.setItem('bv.lang', lang)
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en'
    set({ lang })
  },
  goTo: (phaseIndex) => set({ phaseIndex }),
  setPlaying: (playing) => set({ playing }),
  toggleSupply: () => set((s) => ({ showSupply: !s.showSupply })),
  toggleUnits: () => set((s) => ({ showUnits: !s.showUnits })),
  toggleTactical: () => set((s) => ({ showTactical: !s.showTactical })),
  toggleLabels: () => set((s) => ({ showLabels: !s.showLabels })),
  setBaseMap: (baseMap) => set({ baseMap }),
  setPanel: (panel) => set({ panel }),
}))
