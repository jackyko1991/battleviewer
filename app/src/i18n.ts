import type { L10n } from './schema/battle'
import { useViewer, type Lang } from './state/store'

/** UI chrome strings. Content strings live in battle.json as {zh, en}. */
const ui = {
  appName: { zh: '戰史三維', en: 'BattleViewer' },
  history: { zh: '史實', en: 'History' },
  story: { zh: '故事', en: 'Story' },
  play: { zh: '播放', en: 'Play' },
  pause: { zh: '暫停', en: 'Pause' },
  prev: { zh: '上一階段', en: 'Previous phase' },
  next: { zh: '下一階段', en: 'Next phase' },
  supply: { zh: '補給線', en: 'Supply lines' },
  troops: { zh: '立體部隊', en: '3D troops' },
  fold: { zh: '收起', en: 'Fold panel' },
  unfold: { zh: '展開', en: 'Unfold panel' },
  layers: { zh: '地圖', en: 'Map' },
  terrain: { zh: '地形', en: 'Terrain' },
  satellite: { zh: '現代衛星', en: 'Today (satellite)' },
  fronts: { zh: '戰線', en: 'Fronts' },
  markers: { zh: '據點兵力', en: 'Counters' },
  satNote: { zh: '2016 年衛星影像（今貌，非宋元地貌）', en: '2016 imagery, not 13th-c. land' },
  front: { zh: '戰線（齒向敵）', en: 'Front (teeth face the enemy)' },
  attack: { zh: '進攻／行動', en: 'Attack / operation' },
  phase: { zh: '戰況', en: 'Phase' },
  background: { zh: '歷史背景', en: 'Background' },
  people: { zh: '人物', en: 'People' },
  compare: { zh: '史實與故事', en: 'History vs Story' },
  sources: { zh: '史料出處', en: 'Sources' },
  aiImagined: { zh: 'AI 想像圖', en: 'AI-imagined' },
  oldPicture: { zh: '後世畫像', en: 'Later picture' },
  units: { zh: '部隊', en: 'Forces' },
  strength: { zh: '兵力', en: 'Strength' },
  draft: { zh: '草稿：內容待考證', en: 'Draft: content still being verified' },
  sourced: { zh: '史料', en: 'Sourced' },
  inferred: { zh: '推斷', en: 'Inferred' },
  legend: { zh: '傳說', en: 'Legend' },
  fiction: { zh: '虛構', en: 'Fiction' },
  disputed: { zh: '有爭議', en: 'Disputed' },
  notFound: { zh: '找不到這場戰爭', en: 'War not found' },
  allWars: { zh: '所有戰爭', en: 'All wars' },
  strategicLevel: { zh: '戰略', en: 'Strategy' },
  frontier: { zh: '邊界（示意）', en: 'Frontier (schematic)' },
  capital: { zh: '都城', en: 'Capital' },
  fortress: { zh: '山城要塞', en: 'Mountain fortress' },
  battleSite: { zh: '戰役', en: 'Battle' },
  advance: { zh: '進軍', en: 'Advance' },
  historicalMap: { zh: '史圖', en: 'Historical map' },
  backToMap: { zh: '返回地圖', en: 'Back to the map' },
  open: { zh: '暢通', en: 'Open' },
  contested: { zh: '受威脅', en: 'Contested' },
  cut: { zh: '被切斷', en: 'Cut' },
  storyWork: { zh: '故事來源', en: 'Story source' },
  inStory: { zh: '故事中', en: 'In the story' },
  inHistory: { zh: '史實上', en: 'In history' },
  tagline: {
    zh: '在三維地圖上重現世界各地的歷史戰役：陣型、補給線、時間線，並對照史實與故事。',
    en: 'Battles from across history in 3D: formations, supply lines and timelines, with the record set beside the stories told about it.',
  },
  belligerents: { zh: '交戰方與旗號', en: 'Belligerents & banners' },
  playable: { zh: '可進入', en: 'playable' },
  close: { zh: '關閉', en: 'Close' },
  north: { zh: '北', en: 'N' },
  northUp: { zh: '回正北（北方朝上）', en: 'Reset view to north-up' },
  aboutWar: { zh: '戰爭概覽', en: 'About this war' },
  chooseWar: { zh: '選擇戰爭', en: 'Choose a war' },
  campaigns: { zh: '戰役', en: 'Campaigns' },
  understandWar: { zh: '認識這場戰爭', en: 'Understand this war' },
  enter: { zh: '進入戰場', en: 'Enter battle' },
  comingSoon: { zh: '即將推出', en: 'Coming soon' },
  credits: { zh: '圖像出處', en: 'Image credits' },
  backHome: { zh: '返回首頁', en: 'All wars' },
  backWar: { zh: '返回戰爭', en: 'Back to war' },
  openSource: { zh: '開源教育專案', en: 'An open-source history education project' },
  noWebgl: {
    zh: '瀏覽器目前無法使用 WebGL，三維畫面無法顯示。請確認已開啟「使用圖形加速功能」，然後完全結束瀏覽器（Mac：⌘Q）再重新開啟；若仍失敗，可在網址列輸入 chrome://gpu 檢查 WebGL 狀態。文字內容仍可閱讀。',
    en: 'WebGL is currently unavailable, so the 3D view cannot be shown. Make sure "Use graphics acceleration" is on, then fully quit the browser (Mac: ⌘Q) and reopen it. If it still fails, open chrome://gpu to check the WebGL status. The text panels still work.',
  },
  controls: {
    zh: '左鍵拖曳平移 · 右鍵旋轉 · 滾輪縮放 · WASD 移動 · 空白鍵播放',
    en: 'Left-drag pan · Right-drag rotate · Wheel zoom · WASD move · Space play',
  },
} satisfies Record<string, L10n>

export type UiKey = keyof typeof ui

export function useT() {
  const lang = useViewer((s) => s.lang)
  return {
    lang,
    t: (k: UiKey) => ui[k][lang],
    l: (s: L10n | undefined) => (s ? s[lang] : ''),
  }
}

export const tr = (s: L10n, lang: Lang) => s[lang]
