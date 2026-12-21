import { Html } from '@react-three/drei'
import { useMemo } from 'react'
import type { HeightFn } from '../engine/terrain'
import { useT } from '../i18n'
import type { Battle, L10n, Phase } from '../schema/battle'
import { useViewer } from '../state/store'

/**
 * The operations map's markers, at a fixed screen size like a strategy game's:
 *  - castle banners for cities and forts (crest, the name written top to bottom, the garrison's
 *    strength on a plate in the holder's colour; a captured city takes the captor's colour), and
 *  - unit counters for the forces in the field (a NATO-style type symbol on the faction colour,
 *    strength, commander, and the unit's state).
 * Garrisons are shown on their city's banner, not as separate counters.
 */
export function Counters({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase }) {
  const { l, lang } = useT()
  const hiUnit = useViewer((s) => s.hiUnit)
  const setHiUnit = useViewer((s) => s.setHiUnit)
  const setPanel = useViewer((s) => s.setPanel)
  const units = useMemo(() => new Map([...battle.units, ...battle.storyOnlyUnits].map((u) => [u.id, u])), [battle])
  const faction = useMemo(() => new Map(battle.factions.map((f) => [f.id, f])), [battle])
  const wl = battle.terrain.waterLevel
  const y = (x: number, z: number) => Math.max(height(x, z), wl)

  const holds = battle.structures.filter((s) => s.kind === 'city' || s.kind === 'fort')
  const inside = (s: (typeof holds)[number], p: [number, number]) =>
    Math.abs(p[0] - s.pos[0]) <= s.size[0] / 2 && Math.abs(p[1] - s.pos[1]) <= s.size[1] / 2
  const garrisoned = new Set<string>()

  const banners = holds.map((s) => {
    const here = phase.units.filter((u) => inside(s, u.pos))
    const garrison = here.find((u) => units.get(u.unit)?.faction === s.faction && u.formation === 'garrison')
    for (const u of here) if (u.formation === 'garrison') garrisoned.add(u.unit)
    const fell = garrison && (garrison.state === 'destroyed' || garrison.state === 'surrendered')
    const captor = fell ? here.find((u) => units.get(u.unit)?.faction !== s.faction) : undefined
    const holder = captor ? units.get(captor.unit)!.faction : s.faction ?? battle.factions[0].id
    const gu = garrison && units.get(garrison.unit)
    return {
      s,
      color: faction.get(holder)?.color ?? '#777',
      crest: crestChar(faction.get(holder)?.name),
      strength: gu && !fell ? fmtRange(gu.strength.min, gu.strength.max, lang) : null,
      fell: !!fell,
      state: garrison?.state,
    }
  })

  return (
    <>
      {banners.map((b) => (
        <Html key={b.s.id} position={[b.s.pos[0], y(b.s.pos[0], b.s.pos[1]) + (b.s.kind === 'city' ? 2.6 : 1.4), b.s.pos[1]]} center zIndexRange={[16, 0]}>
          <div className={`castle-tag ${b.s.kind} ${lang}`} style={{ '--fc': b.color } as React.CSSProperties}>
            <span className="crest">{b.crest}</span>
            <span className="cname">{l(b.s.name)}</span>
            {b.strength && <span className="cstr">{b.strength}</span>}
            {b.fell && <span className="cstr fell">{b.state === 'surrendered' ? (lang === 'zh' ? '開城' : 'Surrendered') : lang === 'zh' ? '陷落' : 'Fallen'}</span>}
          </div>
        </Html>
      ))}
      {phase.units.map((snap) => {
        if (garrisoned.has(snap.unit)) return null
        const u = units.get(snap.unit)
        if (!u) return null
        const f = faction.get(u.faction)
        const out = snap.state === 'destroyed' || snap.state === 'routed' || snap.state === 'surrendered'
        // a besieging army sits on its ring, not on the town it surrounds (whose banner it would cover)
        const [cx, cz] = snap.formation === 'siege-ring' ? [snap.pos[0], snap.pos[1] + SIEGE_OFFSET] : snap.pos
        return (
          <Html key={snap.unit} position={[cx, y(cx, cz) + 1.6, cz]} center zIndexRange={[18, 0]}>
            <button
              className={`counter${out ? ' out' : ''}${hiUnit === snap.unit ? ' hi' : ''} ${snap.state}`}
              style={{ '--fc': f?.color ?? '#777' } as React.CSSProperties}
              onPointerEnter={() => setHiUnit(snap.unit)}
              onPointerLeave={() => setHiUnit(null)}
              onClick={() => setPanel('phase')}
            >
              <span className="c-body">
                <NatoSymbol type={u.type} />
                <b>{u.type === 'hero' ? l(u.name) : fmtRange(u.strength.min, u.strength.max, lang)}</b>
                {snap.state === 'fighting' && <i className="c-state">⚔</i>}
                {out && <i className="c-state">{snap.state === 'surrendered' ? '🏳' : '✕'}</i>}
              </span>
              <span className="c-name">{u.type === 'hero' ? '' : l(u.commander ?? u.name)}</span>
            </button>
          </Html>
        )
      })}
    </>
  )
}

const SIEGE_OFFSET = 22 // map units south of the ring's centre

/** NATO-style unit symbols (APP-6 frame): infantry ✕, cavalry ╱, artillery ●, a hull for ships, ★ for heroes. */
function NatoSymbol({ type }: { type: string }) {
  return (
    <svg className="nato" viewBox="0 0 24 16" aria-hidden>
      <rect x="0.75" y="0.75" width="22.5" height="14.5" fill="rgba(255,255,255,0.92)" stroke="currentColor" strokeWidth="1.5" />
      {(type === 'infantry' || type === 'garrison') && <path d="M1 1 L23 15 M23 1 L1 15" stroke="currentColor" strokeWidth="1.4" />}
      {type === 'garrison' && <path d="M8 15 V11 H16 V15" fill="none" stroke="currentColor" strokeWidth="1.4" />}
      {type === 'cavalry' && <path d="M1 15 L23 1" stroke="currentColor" strokeWidth="1.4" />}
      {type === 'siege' && <circle cx="12" cy="8" r="3.2" fill="currentColor" />}
      {type === 'ship' && <path d="M4 8 H20 L17 12 H7 Z M12 3 V8" fill="currentColor" stroke="currentColor" strokeWidth="1" />}
      {type === 'hero' && <path d="M12 2.5 L13.6 6.6 L18 6.8 L14.6 9.5 L15.8 13.6 L12 11.2 L8.2 13.6 L9.4 9.5 L6 6.8 L10.4 6.6 Z" fill="currentColor" />}
    </svg>
  )
}

/** The crest character: 南宋 -> 宋, 蒙古／元 -> 蒙 (a leading direction word is skipped). */
function crestChar(name: L10n | undefined) {
  if (!name) return ''
  const zh = name.zh
  return '南北東西'.includes(zh[0]) && zh.length > 1 ? zh[1] : zh[0]
}

export function fmtRange(min: number, max: number, lang: 'zh' | 'en') {
  const zh = (n: number) => (n >= 10000 ? `${+(n / 10000).toFixed(1)}萬` : n.toLocaleString())
  const en = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
  const f = lang === 'zh' ? zh : en
  return min === max ? f(min) : `${f(min)}–${f(max)}`
}
