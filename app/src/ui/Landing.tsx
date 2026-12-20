import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { areas, credits, warById, wars } from '../content'
import { useT } from '../i18n'
import type { BannerSpec, War } from '../schema/catalog'
import { href } from '../state/route'
import { themeVars } from '../themes'
import { bannerDataUrl } from './banner'
import type * as FlagRender from './flagRender'
import { useFlag3d } from './useFlag3d'
import { InkWash } from './InkWash'
import { LangToggle } from './Toggles'

const HistoricalMap = lazy(() => import('./HistoricalMap'))
const asset = (p: string) => `${import.meta.env.BASE_URL}${p}`
const areaOf = (w: War) => areas.find((a) => a.id === w.area)!

function WarArt({ war }: { war: War }) {
  return war.art ? (
    <img className="war-art" src={asset(war.art)} alt="" loading="lazy" style={{ objectPosition: war.artFocus }} />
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
  const r3d = useFlag3d()
  const area = areaOf(war)
  return (
    <aside className="home-card" key={war.id}>
      <div className="home-card-art">
        <WarArt war={war} />
        <ArtCredit war={war} />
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
              <FlagChip banner={s.banner} r3d={r3d} />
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

/**
 * A side's standard as a small chip: the 3D render cropped to the flag head (pole top and cloth),
 * or the flat drawing until the renderer has loaded / where WebGL is unavailable.
 */
function FlagChip({ banner, r3d }: { banner: BannerSpec; r3d: typeof FlagRender | null }) {
  const sprite = r3d?.renderFlag(banner)
  if (!r3d || !sprite) return <img className="flag-chip-flat" src={bannerDataUrl(banner)} alt="" />
  const tug = banner.kind === 'tug'
  const H = 46 // px shown
  const shown = tug ? 2.45 : 2.05 // world units below the top of the sprite that the chip shows
  const total = r3d.TOP - r3d.BOTTOM
  const imgH = (H * total) / shown
  const imgW = (imgH * sprite.extent * 2) / total
  const visW = tug ? imgW : imgW / 2 + imgW * 0.03
  return (
    <span className="flag-chip" style={{ width: visW, height: H }}>
      <img src={sprite.url} alt="" style={{ width: imgW, height: imgH, marginLeft: tug ? 0 : -(imgW / 2 - imgW * 0.03) }} />
    </span>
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

const yearLabel = (y: number, lang: 'zh' | 'en') => (y > 0 ? `${y}` : lang === 'zh' ? `前${-y}` : `${-y} BC`)

/**
 * Horizontal chronology, styled like a printed ruler rather than a Gantt chart:
 * - only centuries that contain a war get a slot; skipped stretches become a hatched
 *   fold band through every lane, labelled with what was skipped
 * - each war is a fixed-size bookmark tag ("383 東晉與前秦") pinned to a diamond node at
 *   its start year, with a hairline beneath showing its real duration, so a one-year war
 *   is as easy to click as a two-century one
 * - the selected war gets a red needle through all lanes, echoing the map pin
 */
function HorizontalTimeline({ selected, onSelect }: { selected: War; onSelect: (w: War) => void }) {
  const { l, lang } = useT()
  const lanes = areas.filter((a) => wars.some((w) => w.area === a.id))
  const GAP = 0.7 // width of a fold, in century slots
  const overlay = useRef<HTMLDivElement>(null)
  const [trackW, setTrackW] = useState(900)
  useEffect(() => {
    const el = overlay.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setTrackW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const layout = useMemo(() => {
    const set = new Set<number>()
    for (const w of wars) for (let c = centuryOf(w.startYear); c <= centuryOf(w.endYear); c++) if (c !== 0) set.add(c)
    const slots = [...set].sort((a, b) => a - b)
    const startAt = new Map<number, number>()
    const folds: { at: number; from: number; to: number }[] = []
    let u = 0
    slots.forEach((c, i) => {
      if (i > 0 && slots[i - 1] !== c - 1) {
        folds.push({ at: u, from: slots[i - 1] + 1, to: c - 1 })
        u += GAP
      }
      startAt.set(c, u)
      u += 1
    })
    return { slots, startAt, folds, total: u }
  }, [])

  const pct = (units: number) => (units / layout.total) * 100
  const x = (year: number) => {
    const c = centuryOf(year)
    const start = c > 0 ? (c - 1) * 100 : c * 100
    return pct((layout.startAt.get(c) ?? 0) + Math.min(1, Math.max(0, (year - start) / 100)))
  }
  /**
   * Tag placement within a lane: a tag opens rightwards unless a fold or the edge is close, then
   * leftwards. Neighbouring tags facing each other split the gap between their nodes; a tag's
   * max width is the room it gets (longer titles are ellipsized, full title on hover).
   */
  const px = (p: number) => (p / 100) * trackW
  const boundAfter = (at: number) => Math.min(100, ...layout.folds.map((f) => pct(f.at)).filter((f) => f > at))
  const boundBefore = (at: number) => Math.max(0, ...layout.folds.map((f) => pct(f.at + GAP)).filter((f) => f < at))
  const isFlipped = (w: War) => boundAfter(x(w.startYear)) - x(w.startYear) < 12
  const fit = (lane: War[], i: number) => {
    const w = lane[i]
    const at = x(w.startYear)
    const flip = isFlipped(w)
    if (!flip) {
      const nb = lane[i + 1]
      let end = px(boundAfter(at)) - 6
      if (nb && x(nb.startYear) < boundAfter(at) + 0.01) {
        const gap = px(x(nb.startYear)) - px(at)
        end = Math.min(end, px(at) + (isFlipped(nb) ? gap / 2 - 6 : gap - 8))
      }
      return { flip, room: end - px(at) }
    }
    const nb = lane[i - 1]
    let start = px(boundBefore(at)) + 6
    if (nb && x(nb.startYear) > boundBefore(at) - 0.01) {
      const gap = px(at) - px(x(nb.startYear))
      start = Math.max(start, px(at) - (isFlipped(nb) ? gap - 8 : gap / 2 - 6))
    }
    return { flip, room: px(at) - start }
  }
  const foldLabel = (f: { from: number; to: number }) =>
    f.from === f.to
      ? centuryLabel(f.from, lang)
      : lang === 'zh'
        ? `${centuryLabel(f.from, lang)}–${centuryLabel(f.to, lang).replace(/^前/, '')}`
        : `${centuryLabel(f.from, lang).replace(' c.', '')}–${centuryLabel(f.to, lang)}`

  return (
    <footer className="home-timeline">
      <div className="tl-lanes">
        <div className="tl-overlay" aria-hidden ref={overlay}>
          {layout.folds.map((f) => (
            <div key={f.at} className="tl-fold" style={{ left: `${pct(f.at)}%`, width: `${pct(GAP)}%` }} title={foldLabel(f)} />
          ))}
          <div className="tl-needle" style={{ left: `${x(selected.startYear)}%` }} />
        </div>
        {lanes.map((a) => (
          <div key={a.id} className="tl-lane">
            <span className="tl-lane-name" style={{ color: a.color }}>
              {l(a.name)}
            </span>
            <div className="tl-track">
              {wars
                .filter((w) => w.area === a.id)
                .map((w, i, laneWars) => {
                  const left = x(w.startYear)
                  const span = Math.max(0.25, x(w.endYear) - left)
                  const on = w.id === selected.id
                  const { flip, room } = fit(laneWars, i)
                  return (
                    <div key={w.id} className={`tl-war${on ? ' on' : ''}${flip ? ' flip' : ''}`} style={{ left: `${left}%`, '--c': a.color } as CSSProperties}>
                      <span className="tl-span" style={{ width: `calc(${(span / Math.max(0.001, 100 - left)) * 100}% )` }} />
                      <span className="tl-node" />
                      <button
                        className="tl-tag"
                        style={{ maxWidth: Math.max(70, room) }}
                        onClick={() => onSelect(w)}
                        title={`${l(w.title)} · ${l(w.period)}`}
                        aria-pressed={on}
                      >
                        <b>{yearLabel(w.startYear, lang)}</b>
                        <span className="tl-title">{l(w.title)}</span>
                      </button>
                    </div>
                  )
                })}
            </div>
          </div>
        ))}
        <div className="tl-axis">
          {layout.slots.map((c) => {
            const at = layout.startAt.get(c)!
            return (
              <div key={c} className="tl-century" style={{ left: `${pct(at)}%`, width: `${pct(1)}%` }}>
                <span className="tl-major" />
                <span className="tl-minor" style={{ left: '50%' }} />
                {[10, 20, 30, 40, 60, 70, 80, 90].map((m) => (
                  <span key={m} className="tl-micro" style={{ left: `${m}%` }} />
                ))}
                <span className="tl-cent-label">{centuryLabel(c, lang)}</span>
              </div>
            )
          })}
          {layout.folds.map((f) => (
            <span key={f.at} className="tl-fold-label" style={{ left: `${pct(f.at + GAP / 2)}%` }}>
              {lang === 'zh' ? `略 ${foldLabel(f)}` : `${foldLabel(f)} omitted`}
            </span>
          ))}
        </div>
      </div>
    </footer>
  )
}

/** Image credit for the card's artwork, behind a small ⓘ on the picture; also lists the map data. */
function ArtCredit({ war }: { war: War }) {
  const { t, l } = useT()
  const art = credits.assets.find((a) => war.art && a.file.endsWith(war.art))
  return (
    <details className="art-credit">
      <summary aria-label={t('credits')} title={t('credits')}>
        i
      </summary>
      <div className="art-credit-pop">
        <h5>{t('credits')}</h5>
        {art ? (
          <p>
            <a href={art.source} target="_blank" rel="noreferrer">
              {l(art.title)}
            </a>
            <br />
            {l(art.holder)} · {art.license}
          </p>
        ) : (
          <p>{lang2(l)}</p>
        )}
        <p className="muted">Natural Earth (coastlines, shaded relief, rivers) · Public domain</p>
      </div>
    </details>
  )
}
const lang2 = (l: (x: { zh: string; en: string }) => string) => l({ zh: '水墨示意圖（程式生成）', en: 'Procedural ink-wash illustration' })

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
            <button ref={closeRef} className="modal-close" onClick={onClose} aria-label={t('close')} title={t('close')}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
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
