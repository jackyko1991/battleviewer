import { Figure, Portrait, QuoteBlock } from './Exhibits'
import { Environment } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import * as THREE from 'three'
import { useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { battleById, warOfBattle } from '../content'
import { matchPhaseIndex, resolvePhases } from '../engine/modeResolver'
import { loadDem, loadWater, makeHeightFn, type Dem, type WaterSdf } from '../engine/terrain'
import { useT } from '../i18n'
import { CameraRig, NORTH_EVENT } from '../scene/CameraRig'
import { Supply } from '../scene/Supply'
import { Units } from '../scene/Units'
import { Arrows } from '../scene/Arrows'
import { Counters } from '../scene/Counters'
import { Countryside } from '../scene/Vegetation'
import { useTacticalOverlay } from '../scene/tactical'
import { Forest, Structures, Terrain } from '../scene/World'
import { SKY_HORIZON, SKY_ZENITH, SUN_POSITION } from '../scene/sky'
import { DevViews } from '../scene/DevViews'
import { PostFX } from '../scene/PostFX'
import { ShadowFollow, SkyDome } from '../scene/Atmosphere'
import { themes, themeVars } from '../themes'
import type { Battle, Confidence, Phase } from '../schema/battle'
import { href, type BattleParams } from '../state/route'
import { useViewer, type BaseMap } from '../state/store'
import { LangToggle, ModeToggle } from './Toggles'
import { WebGLGuard } from './WebGLGuard'
import { useFlag3d } from './useFlag3d'

const PHASE_SECONDS = 7

export function BattleView({ id, params }: { id: string; params: BattleParams }) {
  const battle = battleById.get(id)
  if (!battle) return <p className="missing">Unknown battle: {id}</p>
  return <BattleViewInner battle={battle} params={params} />
}

function BattleViewInner({ battle, params }: { battle: Battle; params: BattleParams }) {
  const { t, l } = useT()
  const { mode, phaseIndex, playing, showSupply, showUnits, showTactical, showLabels, setMode, goTo, setPlaying } = useViewer()
  const phases = useMemo(() => resolvePhases(battle, mode), [battle, mode])
  const idx = Math.min(phaseIndex, phases.length - 1)
  const phase = phases[idx]
  // real relief loads asynchronously; the scene waits for it (procedural ground needs nothing)
  // (with traced imagery, also the real river outline)
  const [dem, setDem] = useState<{ name: string; dem: Dem; water: WaterSdf | null } | null>(null)
  useEffect(() => {
    const name = battle.terrain.dem
    if (!name) return
    let live = true
    const water = battle.terrain.imagery ? loadWater(name, battle.meta.mapSize[0] / 2) : Promise.resolve(null)
    Promise.all([loadDem(name), water]).then(([d, w]) => live && setDem({ name, dem: d, water: w }))
    return () => {
      live = false
    }
  }, [battle])
  const height = useMemo(() => {
    if (!battle.terrain.dem) return makeHeightFn(battle)
    if (dem?.name !== battle.terrain.dem) return null
    return makeHeightFn(battle, dem.dem, dem.water)
  }, [battle, dem])
  // the operations map (zones, fronts) is painted into the ground and water textures
  useTacticalOverlay(battle, phase, showTactical, useViewer((st) => st.lang))
  const war = warOfBattle(battle.id)
  const theme = war?.theme ?? 'ink-wash'
  const paper = themes[theme].paper

  // reset when entering a battle (or following a deep link)
  useEffect(() => {
    const st = useViewer.getState()
    if (params.lang) st.setLang(params.lang)
    const m = params.mode && battle.meta.modes.includes(params.mode) ? params.mode : 'history'
    const count = resolvePhases(battle, m).length
    st.setMode(m, Math.min(params.phase ?? 0, count - 1))
    st.setPlaying(false)
  }, [battle, params])

  // autoplay
  useEffect(() => {
    if (!playing) return
    if (idx >= phases.length - 1) {
      setPlaying(false)
      return
    }
    const h = setTimeout(() => goTo(idx + 1), PHASE_SECONDS * 1000)
    return () => clearTimeout(h)
  }, [playing, idx, phases.length, goTo, setPlaying])

  // keyboard: space = play, [ ] or , . = step
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        e.preventDefault()
        setPlaying(!useViewer.getState().playing)
      } else if (e.key === '.' || e.key === ']') goTo(Math.min(phases.length - 1, idx + 1))
      else if (e.key === ',' || e.key === '[') goTo(Math.max(0, idx - 1))
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [idx, phases.length, goTo, setPlaying])

  const compassRose = useRef<HTMLSpanElement>(null)
  const r3d = useFlag3d()
  const compassUrl = r3d?.renderCompass()

  const switchMode = (m: 'history' | 'story') => {
    if (m === mode) return
    const next = resolvePhases(battle, m)
    setMode(m, matchPhaseIndex(phase, next))
  }

  const sun = useRef<THREE.DirectionalLight>(null!)
  return (
    <div className={`battle ${mode} theme-${theme}`} style={themeVars(theme)}>
      <WebGLGuard fallback={<p className="no-webgl">{t('noWebgl')}</p>}>
      <Canvas
        camera={{ fov: 42, near: 0.1, far: 1500, position: [0, 120, 160] }}
        dpr={[1, 1.5]}
        shadows={{ type: THREE.PCFSoftShadowMap }}
        gl={{ toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: battle.terrain.dem ? 0.92 : 0.9, logarithmicDepthBuffer: true }}
      >
        <color attach="background" args={[paper]} />
        {/* aerial perspective: distant hills fade into a warm horizon haze, under a sky gradient */}
        {battle.terrain.dem ? <fogExp2 attach="fog" args={[SKY_HORIZON, 0.0021]} /> : <fog attach="fog" args={['#e6d9bc', 120, 360]} />}
        {battle.terrain.dem && <SkyDome horizon={SKY_HORIZON} zenith={SKY_ZENITH} />}
        <hemisphereLight args={['#fff3dc', '#8a7b5c', battle.terrain.dem ? 0.7 : 1.0]} />
        {/* golden-hour sun (~28° elevation); with a DEM its shadow frustum follows the camera (ShadowFollow) */}
        <directionalLight
          ref={sun}
          position={SUN_POSITION}
          intensity={battle.terrain.dem ? 2.6 : 2.9}
          color={battle.terrain.dem ? '#ffe6c2' : '#fff0d6'}
          castShadow
          shadow-mapSize={battle.terrain.dem ? [2048, 2048] : [4096, 4096]}
          shadow-camera-left={-150}
          shadow-camera-right={150}
          shadow-camera-top={150}
          shadow-camera-bottom={-150}
          shadow-camera-near={10}
          shadow-camera-far={battle.terrain.dem ? 400 : 500}
          shadow-bias={-0.0004}
          shadow-normalBias={battle.terrain.dem ? 0.04 : 0.35}
        />
        {/* a soft sky for reflections on the river (rendered once, no downloaded HDR) */}
        {/* sky lighting: Poly Haven CC0 sunset HDRI (reflections and fill only; the background stays our fog colour) */}
        <Suspense fallback={null}>
          <Environment files={`${import.meta.env.BASE_URL}env/belfast_sunset_puresky_1k.hdr`} environmentIntensity={battle.terrain.dem ? 0.65 : 0.55} />
        </Suspense>
        {height && (
          <>
            <Terrain battle={battle} height={height} />
            <Forest battle={battle} height={height} />
            <Countryside battle={battle} height={height} />
            <Structures battle={battle} height={height} phase={phase} />
            {showUnits && <Units battle={battle} height={height} phase={phase} />}
            {showTactical && <Arrows battle={battle} height={height} phase={phase} />}
            {showLabels && <Counters battle={battle} height={height} phase={phase} earlier={phases.slice(0, idx)} />}
            {showSupply && <Supply battle={battle} height={height} phase={phase} />}
            {import.meta.env.DEV && <DevViews height={height} />}
            <CameraRig phase={phase} height={height} compass={compassRose} minDistance={battle.terrain.dem ? 4 : 8} />
          </>
        )}
        {battle.terrain.dem && <ShadowFollow light={sun} />}
        <PostFX />
      </Canvas>
      </WebGLGuard>

      <button
        className="scene-compass"
        onClick={() => window.dispatchEvent(new Event(NORTH_EVENT))}
        title={t('northUp')}
        aria-label={t('northUp')}
      >
        <span className="scene-compass-rose" ref={compassRose}>
          <span className="scene-compass-disc">
          {compassUrl ? (
            <img src={compassUrl} alt="" />
          ) : (
            <svg viewBox="-30 -30 60 60" aria-hidden>
              <circle r="27" fill="rgba(253,248,234,0.92)" stroke="#4a3a26" strokeWidth="1.2" />
              <path d="M0,-19 L4.5,0 L0,3 L-4.5,0 Z" fill="#a8321f" />
              <path d="M0,19 L4.5,0 L0,-3 L-4.5,0 Z" fill="#4a3a26" />
            </svg>
          )}
          </span>
          <b className="scene-compass-n">N</b>
        </span>
        <span>{t('north')}</span>
      </button>

      <header className="topbar">
        <a className="back" href={war ? href({ kind: 'war', id: war.id }) : href({ kind: 'home' })}>
          ← {war ? l(war.title) : t('backHome')}
        </a>
        <div className="title">
          <h1>{l(battle.meta.title)}</h1>
          <span>
            {l(battle.meta.dates)} · {l(battle.meta.location)}
          </span>
          {battle.draft && <span className="badge draft">{t('draft')}</span>}
        </div>
        <div className="tools">
          <ModeToggle onChange={switchMode} available={battle.meta.modes} />
          <LangToggle />
        </div>
      </header>

      <SidePanel battle={battle} phase={phase} />
      <Legend battle={battle} />
      <LayerPanel battle={battle} />

      <footer className="timeline">
        <div className="transport">
          <button onClick={() => goTo(Math.max(0, idx - 1))} aria-label={t('prev')} disabled={idx === 0}>
            <i className="sym">◀</i>
          </button>
          <button className="play" onClick={() => setPlaying(!playing)}>
            <i className="sym">{playing ? '❚❚' : '▶'}</i> {t(playing ? 'pause' : 'play')}
          </button>
          <button onClick={() => goTo(Math.min(phases.length - 1, idx + 1))} aria-label={t('next')} disabled={idx >= phases.length - 1}>
            <i className="sym">▶</i>
          </button>
        </div>
        <ol className="phases">
          {phases.map((p, i) => (
            <li key={p.id} className={`${i === idx ? 'current' : ''} ${p.mode === 'story' ? 'story' : ''} ${i < idx ? 'past' : ''}`}>
              <button onClick={() => goTo(i)}>
                <span className="dot" />
                <span className="date">{l(p.dateLabel)}</span>
                <span className="name">{l(p.title)}</span>
              </button>
            </li>
          ))}
        </ol>
        <p className="hint">{t('controls')}</p>
      </footer>
    </div>
  )
}

function ConfidenceBadge({ c }: { c: Confidence }) {
  const { t } = useT()
  return <span className={`badge conf-${c}`}>{t(c)}</span>
}

function SidePanel({ battle, phase }: { battle: Battle; phase: Phase }) {
  const setHiUnit = useViewer((st) => st.setHiUnit)
  const { t, l } = useT()
  const panel = useViewer((s) => s.panel)
  const setPanel = useViewer((s) => s.setPanel)
  const open = useViewer((s) => s.panelOpen)
  const setOpen = useViewer((s) => s.setPanelOpen)
  const mode = useViewer((s) => s.mode)
  const units = useMemo(() => new Map([...battle.units, ...battle.storyOnlyUnits].map((u) => [u.id, u])), [battle])
  const factions = useMemo(() => new Map(battle.factions.map((f) => [f.id, f])), [battle])
  const tabs: ('phase' | 'background' | 'people' | 'compare')[] = ['phase', 'background', 'people', ...(battle.story ? (['compare'] as const) : [])]

  return (
    <aside className={`side${open ? '' : ' folded'}`}>
      <nav className="tabs">
        {tabs.map((k) => (
          <button key={k} className={open && panel === k ? 'on' : ''} onClick={() => setPanel(k)}>
            {t(k)}
          </button>
        ))}
        <button className="fold" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="side-body" aria-label={t(open ? 'fold' : 'unfold')} title={t(open ? 'fold' : 'unfold')}>
          <svg viewBox="0 0 12 8" aria-hidden>
            <path d={open ? 'M1 6.5 6 1.5l5 5' : 'M1 1.5l5 5 5-5'} />
          </svg>
        </button>
      </nav>
      <div className="side-body" id="side-body" hidden={!open}>
        {panel === 'phase' && (
          <article>
            <div className="phase-head">
              <span className="date">{l(phase.dateLabel)}</span>
              <ConfidenceBadge c={phase.confidence} />
            </div>
            <h2>{l(phase.title)}</h2>
            <p>{l(phase.desc)}</p>
            {phase.quote && <QuoteBlock q={phase.quote} />}
            {phase.pictures.map((p) => (
              <Figure key={p.file} p={p} />
            ))}
            <h4>{t('units')}</h4>
            <ul className="unit-list">
              {phase.units.map((s) => {
                const u = units.get(s.unit)
                if (!u) return null
                const f = factions.get(u.faction)
                return (
                  <li key={s.unit} onMouseEnter={() => setHiUnit(s.unit)} onMouseLeave={() => setHiUnit(null)}>
                    <span className="swatch" style={{ background: f?.color }} />
                    <span className="u-name">
                      {l(u.name)}
                      {u.commander && <small> · {l(u.commander)}</small>}
                    </span>
                    {u.type !== 'hero' && (
                      <span className="u-str" title={l(u.strength.note)}>
                        {fmtRange(u.strength.min, u.strength.max)} <ConfidenceBadge c={u.strength.confidence} />
                      </span>
                    )}
                    {u.type === 'hero' && <ConfidenceBadge c="fiction" />}
                  </li>
                )
              })}
            </ul>
            {phase.sources.length > 0 && (
              <>
                <h4>{t('sources')}</h4>
                <ul className="sources">
                  {phase.sources.map((s) => (
                    <li key={s.ref}>{s.url ? <a href={s.url}>{s.ref}</a> : s.ref}</li>
                  ))}
                </ul>
              </>
            )}
          </article>
        )}
        {panel === 'background' && (
          <article>
            {battle.background.map((s) => (
              <section key={s.heading.en}>
                <h3>{l(s.heading)}</h3>
                <p>{l(s.body)}</p>
                {s.quote && <QuoteBlock q={s.quote} />}
                {s.picture && <Figure p={s.picture} />}
              </section>
            ))}
          </article>
        )}
        {panel === 'people' && (
          <ul className="people">
            {battle.people
              .filter((p) => mode === 'story' || p.mode !== 'story')
              .map((p) => (
                <li key={p.id}>
                  {p.portrait && <Portrait p={p.portrait} name={l(p.name)} />}
                  <div className="p-text">
                    <div className="p-head">
                      <b>{l(p.name)}</b>
                      <ConfidenceBadge c={p.mode === 'story' ? 'fiction' : 'sourced'} />
                    </div>
                    <small>{l(p.role)}</small>
                    <p>{l(p.bio)}</p>
                  </div>
                </li>
              ))}
          </ul>
        )}
        {panel === 'compare' && battle.story && (
          <article>
            <p className="story-work">
              <b>{t('storyWork')}：</b>
              {l(battle.story.work)}
            </p>
            <table className="compare">
              <thead>
                <tr>
                  <th>{t('inStory')}</th>
                  <th>{t('inHistory')}</th>
                </tr>
              </thead>
              {battle.story.divergences.map((d, i) => (
                <tbody key={i}>
                  <tr>
                    <td>{l(d.story)}</td>
                    <td>{l(d.history)}</td>
                  </tr>
                  {(d.quote || d.picture) && (
                    <tr className="evidence">
                      <td colSpan={2}>
                        {d.quote && <QuoteBlock q={d.quote} />}
                        {d.picture && <Figure p={d.picture} />}
                      </td>
                    </tr>
                  )}
                </tbody>
              ))}
            </table>
          </article>
        )}
      </div>
    </aside>
  )
}

/** Map layers, like a web map's switcher: the ground (terrain / today) and the overlays. */
function LayerPanel({ battle }: { battle: Battle }) {
  const { t } = useT()
  const v = useViewer()
  const bases: BaseMap[] = battle.terrain.imagery ? ['terrain', 'satellite'] : []
  const toggles = [
    ['fronts', v.showTactical, v.toggleTactical],
    ['markers', v.showLabels, v.toggleLabels],
    ['supply', v.showSupply, v.toggleSupply],
    ['troops', v.showUnits, v.toggleUnits],
  ] as const
  return (
    <div className="layers">
      {/* the satellite note sits on the title row, so choosing a layer never moves the buttons */}
      <div className="layers-head">
        <b>{t('layers')}</b>
        {v.baseMap === 'satellite' && <small className="sat-note">{t('satNote')}</small>}
      </div>
      {bases.length > 0 && (
        <div className="layer-bases" role="radiogroup">
          {bases.map((b) => (
            <button key={b} role="radio" aria-checked={v.baseMap === b} className={`base-${b}${v.baseMap === b ? ' on' : ''}`} onClick={() => v.setBaseMap(b)}>
              <span
                className="thumb"
                style={battle.terrain.dem ? { backgroundImage: `url(${import.meta.env.BASE_URL}terrain/${battle.terrain.dem}-thumb-${b}.jpg)` } : undefined}
              />
              {t(b)}
            </button>
          ))}
        </div>
      )}
      <div className="layer-toggles">
        {toggles.map(([k, on, flip]) => (
          <label key={k}>
            <input type="checkbox" checked={on} onChange={flip} /> {t(k)}
          </label>
        ))}
      </div>
    </div>
  )
}

function Legend({ battle }: { battle: Battle }) {
  const { t, l } = useT()
  const tactical = useViewer((s) => s.showTactical)
  return (
    <div className="legend">
      {battle.factions.map((f) => (
        <span key={f.id}>
          <i style={{ background: f.color }} /> {l(f.name)}
        </span>
      ))}
      {tactical && (
        <>
          <span>
            <i className="front" /> {t('front')}
          </span>
          <span>
            <i className="op" /> {t('attack')}
          </span>
        </>
      )}
      <span>
        <i className="line open" /> {t('open')}
      </span>
      <span>
        <i className="line contested" /> {t('contested')}
      </span>
      <span>
        <i className="line cut" /> {t('cut')}
      </span>
    </div>
  )
}

function fmtRange(min: number, max: number) {
  const f = (n: number) => (n >= 10000 ? `${+(n / 10000).toFixed(1)}萬` : n.toLocaleString())
  const fe = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
  const lang = useViewer.getState().lang
  const fmt = lang === 'zh' ? f : fe
  return min === max ? fmt(min) : `${fmt(min)}–${fmt(max)}`
}
