import { useT } from '../i18n'
import { useViewer } from '../state/store'

export function LangToggle() {
  const lang = useViewer((s) => s.lang)
  const setLang = useViewer((s) => s.setLang)
  return (
    <div className="seg" role="group" aria-label="Language">
      <button className={lang === 'zh' ? 'on' : ''} onClick={() => setLang('zh')}>
        中
      </button>
      <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>
        EN
      </button>
    </div>
  )
}

export function ModeToggle({ onChange, available }: { onChange: (m: 'history' | 'story') => void; available: string[] }) {
  const { t } = useT()
  const mode = useViewer((s) => s.mode)
  if (available.length < 2) return null
  return (
    <div className="seg mode" role="group" aria-label="History or Story">
      <button className={mode === 'history' ? 'on' : ''} onClick={() => onChange('history')}>
        {t('history')}
      </button>
      <button className={mode === 'story' ? 'on story' : ''} onClick={() => onChange('story')}>
        {t('story')}
      </button>
    </div>
  )
}
