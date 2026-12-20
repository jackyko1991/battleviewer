import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { areas, credits, warById, wars } from '../content'
import { useT } from '../i18n'
import type { War } from '../schema/catalog'
import { href } from '../state/route'
import { themeVars } from '../themes'
import { bannerDataUrl } from './banner'
import { InkWash } from './InkWash'
import { LangToggle } from './Toggles'

const HistoricalMap = lazy(() => import('./HistoricalMap'))
const asset = (p: string) => `${import.meta.env.BASE_URL}${p}`
const areaOf = (w: War) => areas.find((a) => a.id === w.area)!

function WarArt({ war }: { war: War }) {
  return war.art ? (
    <img className="war-art" src={asset(war.art)} alt="" loading="lazy" />
  ) : (
    <InkWash seed={wars.indexOf(war) * 7 + 3} tint={war.palette} />
  )
}

/* ------------------------------------------------------------------ */
/* Home: era-neutral atlas — globe, selected war card, horizontal time */
/* ------------------------------------------------------------------ */

/** `#/` shows the map; `#/war/<id>` shows the same page with that war's detail modal open. */
export function Landing({ openWarId }: { openWarId?: string }) {
  const { t } = useT()
  const firstPlayable = wars.find((w) => w.campaigns.some((c) => c.battle)) ?? wars[0]
  const [selected, setSelected] = useState<War>(() => (openWarId && warById.get(openWarId)) || firstPlayable)
  const [focus, setFocus] = useState<'about' | 'campaigns'>('about')
  const modalWar = openWarId ? warById.get(openWarId) : undefined

  useEffect(() => {
    if (modalWar) setSelected(modalWar)
  }, [modalWar])

  const openModal = (w: War, f: 'about' | 'campaigns') => {
    setFocus(f)
    location.hash = href({ kind: 'war', id: w.id })
  }

  return (
    <div className="home" style={themeVars('atlas')}>
      <div className="home-globe">
        <Suspense fallback={null}>
          <HistoricalMap wars={wars} selected={selected} onSelect={setSelected} />
        </Suspense>
      </div>

      <header className="home-brand">
        <img className="logo" src={asset('favicon.svg')} alt="" width={44} height={44} />
        <div>
          <h1>BattleViewer</h1>
          <p>{t('tagline')}</p>
        </div>
      </header>
      <div className="home-lang">
        <LangToggle />
      </div>

      <WarCard war={selected} onOpen={(f) => openModal(selected, f)} />
      <HorizontalTimeline selected={selected} onSelect={setSelected} />
      {modalWar && <WarModal war={modalWar} focus={focus} onClose={() => (location.hash = href({ kind: 'home' }))} />}
    </div>
  )
}

function WarCard({ war, onOpen }: { war: War; onOpen: (f: 'about' | 'campaigns') => void }) {
  const { t, l } = useT()
  const area = areaOf(war)
  return (
    <aside className="home-card" key={war.id}>
      <div className="home-card-art">
        <WarArt war={war} />
      </div>
      <div className="home-card-body">
        <span className="area-chip" style={{ borderColor: area.color, color: area.color }}>
          {l(area.name)} · {l(war.region)}
        </span>
        <h2>{l(war.title)}</h2>
        <span className="home-card-period">{l(war.period)}</span>
        <p className="home-card-summary">{l(war.summary)}</p>
        <h4>{t('belligerents')}</h4>
        <ul className="home-sides">
          {war.sides.map((s) => (
            <li key={s.id} title={l(s.note)}>
              <img src={bannerDataUrl(s.banner)} alt="" />
              <span>{l(s.name)}</span>
              <span className={`badge conf-${s.confidence}`}>{t(s.confidence)}</span>
            </li>
          ))}
        </ul>
        <div className="home-card-actions">
          <button className="btn-primary" onClick={() => onOpen('campaigns')}>
            {t('campaigns')}
            <span className="count">{war.campaigns.length}</span>
          </button>
          <button className="btn-secondary" onClick={() => onOpen('about')}>
            {t('aboutWar')}
          </button>
        </div>
      </div>
    </aside>
  )
}

/** Century bucket for a year (<= 0 means BCE). */
const centuryOf = (y: number) => (y > 0 ? Math.ceil(y / 100) : -Math.ceil((1 - y) / 100))

function centuryLabel(c: number, lang: 'zh' | 'en') {
  const n = Math.abs(c)
  if (lang === 'zh') return c > 0 ? `${n}世紀` : `前${n}世紀`
  const suf = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${suf} c.${c > 0 ? '' : ' BCE'}`
}

/**
 * Horizontal timeline: one row per region, wars drawn as bars over their years.
 * Only centuries that contain a war get a slot (empty stretches collapse into a
 * "≈" break), so ancient and modern wars fit on one screen.
 */
function HorizontalTimeline({ selected, onSelect }: { selected: War; onSelect: (w: War) => void }) {
  const { t, l, lang } = useT()
  const lanes = areas.filter((a) => wars.some((w) => w.area === a.id))
  const slots = useMemo(() => {
    const set = new Set<number>()
    for (const w of wars) for (let c = centuryOf(w.startYear); c <= centuryOf(w.endYear); c++) if (c !== 0) set.add(c)
    return [...set].sort((a, b) => a - b)
  }, [])
  const x = (year: number) => {
    const c = centuryOf(year)
    const i = slots.indexOf(c)
    const start = c > 0 ? (c - 1) * 100 : c * 100
    return ((i + Math.min(1, Math.max(0, (year - start) / 100))) / slots.length) * 100
  }

  return (
    <footer className="home-timeline">
      <div className="tl-lanes">
        {lanes.map((a) => (
          <div key={a.id} className="tl-lane">
            <span className="tl-lane-name" style={{ color: a.color }}>
              {l(a.name)}
            </span>
            <div className="tl-track">
              {wars
                .filter((w) => w.area === a.id)
                .map((w) => {
                  const left = x(w.startYear)
                  const width = Math.max(0.8, x(w.endYear) - left)
                  const playable = w.campaigns.some((c) => c.battle)
                  return (
                    <button
                      key={w.id}
                      className={`tl-war${w.id === selected.id ? ' on' : ''}${playable ? ' playable' : ''}`}
                      style={{ left: `${left}%`, '--w': `${width}%`, '--c': a.color } as CSSProperties}
                      onClick={() => onSelect(w)}
                      title={`${l(w.title)} · ${l(w.period)}`}
                    >
                      <span className="tl-bar" />
                      <span className="tl-name">
                        <span className="tl-flag">⚑</span>
                        {l(w.title)}
                      </span>
                    </button>
                  )
                })}
            </div>
          </div>
        ))}
        <div className="tl-axis">
          {slots.map((c, i) => (
            <span key={c} className="tl-tick" style={{ left: `${(i / slots.length) * 100}%` }}>
              {i > 0 && slots[i - 1] !== c - 1 && <i className="tl-gap">≈</i>}
              {centuryLabel(c, lang)}
            </span>
          ))}
        </div>
      </div>
      <details className="home-credits">
        <summary>{t('credits')}</summary>
        <ul>
          {credits.assets.map((a) => (
            <li key={a.file}>
              <a href={a.source} target="_blank" rel="noreferrer">
                {l(a.title)}
              </a>{' '}
              · {a.license}
            </li>
          ))}
          <li>Natural Earth (world-atlas) · Public domain</li>
        </ul>
      </details>
    </footer>
  )
}

/* ------------------------------------------------------------------ */
/* War detail modal: themed to its era                                 */
/* ------------------------------------------------------------------ */

function WarModal({ war, focus, onClose }: { war: War; focus: 'about' | 'campaigns'; onClose: () => void }) {
  const { t, l } = useT()
  const campaignsRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    closeRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (focus === 'campaigns') campaignsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [focus, war])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal war-detail theme-${war.theme}`}
        style={themeVars(war.theme)}
        role="dialog"
        aria-modal="true"
        aria-label={l(war.title)}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="war-hero">
          <div className="war-hero-art">
            <WarArt war={war} />
          </div>
          <div className="war-hero-veil" />
          <div className="modal-tools">
            <LangToggle />
            <button ref={closeRef} className="modal-close" onClick={onClose} aria-label={t('close')}>
              ×
            </button>
          </div>
          <div className="hero-text">
            <span className="war-period">{l(war.period)}</span>
            <h1>{l(war.title)}</h1>
            <p>{l(war.summary)}</p>
          </div>
        </header>
        <section className={`paper${focus === 'campaigns' ? ' focus' : ''}`} ref={campaignsRef}>
          <h2 className="brush-heading">{t('campaigns')}</h2>
          <ol className="campaign-scroll">
            {war.campaigns.map((c) => (
              <li key={c.id} className={c.battle ? 'ready' : 'soon'}>
                <span className="campaign-date">{l(c.date)}</span>
                <span className="campaign-dot" />
                <div className="campaign-card">
                  <h3>{l(c.title)}</h3>
                  <p>{l(c.teaser)}</p>
                  {c.battle ? (
                    <a className="btn-seal" href={href({ kind: 'battle', id: c.battle })}>
                      {t('enter')} →
                    </a>
                  ) : (
                    <span className="soon-tag">{t('comingSoon')}</span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
