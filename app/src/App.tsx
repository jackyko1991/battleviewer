import { lazy, Suspense, useEffect } from 'react'
import { useRoute } from './state/route'
import { useViewer } from './state/store'
import { Landing } from './ui/Landing'
import { StrategicView } from './ui/StrategicView'

// three.js + the scene only load when a battle is opened
const BattleView = lazy(() => import('./ui/BattleView').then((m) => ({ default: m.BattleView })))

export default function App() {
  const route = useRoute()
  const lang = useViewer((s) => s.lang)
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en'
  }, [lang])

  if (route.kind === 'battle')
    return (
      <Suspense fallback={<div className="loading">{lang === 'zh' ? '戰場載入中…' : 'Loading battlefield…'}</div>}>
        <BattleView id={route.id} params={route.params} />
      </Suspense>
    )
  if (route.kind === 'war') return <StrategicView key={route.id} warId={route.id} />
  return <Landing />
}
