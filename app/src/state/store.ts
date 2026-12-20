import { create } from 'zustand'
import type { ViewMode } from '../schema/battle'

export type Lang = 'zh' | 'en'

interface ViewerState {
  battleId: string
  mode: ViewMode
  lang: Lang
  phaseIndex: number // target phase in the resolved list
  playing: boolean
  showSupply: boolean
  panel: 'phase' | 'background' | 'people' | 'compare'
  setMode: (m: ViewMode, phaseIndex: number) => void
  setLang: (l: Lang) => void
  goTo: (i: number) => void
  setPlaying: (p: boolean) => void
  toggleSupply: () => void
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
  panel: 'phase',
  setMode: (mode, phaseIndex) => set({ mode, phaseIndex }),
  setLang: (lang) => {
    localStorage.setItem('bv.lang', lang)
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en'
    set({ lang })
  },
  goTo: (phaseIndex) => set({ phaseIndex }),
  setPlaying: (playing) => set({ playing }),
  toggleSupply: () => set((s) => ({ showSupply: !s.showSupply })),
  setPanel: (panel) => set({ panel }),
}))
