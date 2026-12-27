import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import { warOfBattle } from '../content'
import { bannerDataUrl, ensureBannerFont } from '../ui/banner'
import type { BannerSpec } from '../schema/catalog'
import type { HeightFn } from '../engine/terrain'
import { useT } from '../i18n'
import type { Battle, L10n, Phase } from '../schema/battle'
import { useViewer } from '../state/store'

/**
 * The operations map's markers, at a fixed screen size like a strategy game's:
 *  - castle banners for cities and forts (crest medallion on top, the name on a glowing plaque, the garrison's
 *    strength on a plate in the holder's colour; a captured city takes the captor's colour), and
 *  - unit counters for the forces in the field (a NATO-style type symbol on the faction colour,
 *    strength, commander, and the unit's state).
 * Garrisons are shown on their city's banner, not as separate counters.
 */
export function Counters({ battle, height, phase, earlier }: { battle: Battle; height: HeightFn; phase: Phase; earlier: Phase[] }) {
  const { l, lang } = useT()
  const hiUnit = useViewer((s) => s.hiUnit)
  const setHiUnit = useViewer((s) => s.setHiUnit)
  const setPanel = useViewer((s) => s.setPanel)
  const units = useMemo(() => new Map([...battle.units, ...battle.storyOnlyUnits].map((u) => [u.id, u])), [battle])
  const faction = useMemo(() => new Map(battle.factions.map((f) => [f.id, f])), [battle])
  // each side's real banner (wars.json): the Song 宋 war flag, the Mongol nine-tailed tug
  const [fontOk, setFontOk] = useState(false)
  useEffect(() => void ensureBannerFont().then(() => setFontOk(true)), [])
  const flags = useMemo(() => {
    const sides = new Map<string, BannerSpec>((warOfBattle(battle.id)?.sides ?? []).map((sd) => [sd.id, sd.banner]))
    return new Map(battle.factions.map((f) => [f.id, sides.get(f.id)]))
  }, [battle])
  const flagUrl = (fid: string) => {
    const spec = flags.get(fid)
    return spec ? bannerDataUrl(spec) : null
  }
  void fontOk // re-render once the banner font has loaded (the data URLs are keyed by it)
  useDeclutter()
  const wl = battle.terrain.waterLevel
  const y = (x: number, z: number) => Math.max(height(x, z), wl)

  const holds = battle.structures.filter((s) => s.kind === 'city' || s.kind === 'fort' || s.kind === 'camp')
  const inside = (s: (typeof holds)[number], p: [number, number]) =>
    Math.abs(p[0] - s.pos[0]) <= s.size[0] / 2 && Math.abs(p[1] - s.pos[1]) <= s.size[1] / 2
  const garrisoned = new Set<string>()

  const banners = holds.map((s) => {
    const garrisonIn = (p: Phase) => p.units.find((u) => u.formation === 'garrison' && units.get(u.unit)?.faction === s.faction && inside(s, u.pos))
    for (const u of phase.units) if (u.formation === 'garrison' && inside(s, u.pos)) garrisoned.add(u.unit)
    const lost = (u?: Phase['units'][number]) => u?.state === 'destroyed' || u?.state === 'surrendered'
    // a city once taken stays taken, unless its own side has a garrison in it again
    const now = garrisonIn(phase)
    const when = now ? (lost(now) ? phase : undefined) : [...earlier].reverse().find((p) => garrisonIn(p))
    const garrison = now ?? (when && garrisonIn(when))
    const fell = !!when && lost(garrison)
    const captor = fell ? when.units.find((u) => inside(s, u.pos) && units.get(u.unit)?.faction !== s.faction) : undefined
    const holder = captor ? units.get(captor.unit)!.faction : fell ? (battle.factions.find((f) => f.id !== s.faction)?.id ?? battle.factions[0].id) : s.faction ?? battle.factions[0].id
    const gu = garrison && units.get(garrison.unit)
    return {
      s,
      color: faction.get(holder)?.color ?? '#777',
      crest: crestChar(faction.get(holder)?.name),
      tug: flags.get(holder)?.kind === 'tug' ? flagUrl(holder) : null,
      strength: gu && now && !fell ? fmtRange(gu.strength.min, gu.strength.max, lang) : null,
      fell,
      state: garrison?.state,
    }
  })

  return (
    <>
      <RiverNames battle={battle} y={y} />
      {/* gates: a point on the wall; hover shows the gate's name */}
      {holds.flatMap((s) =>
        (s.gates ?? []).map((g, gi) => {
          const gx = s.pos[0] + g.at[0]
          const gz = s.pos[1] + g.at[1]
          return (
            <Html key={`${s.id}-g${gi}`} position={[gx, y(gx, gz) + 1.4, gz]} center zIndexRange={[11, 11]}>
              <span className="gate-pin" tabIndex={0}>
                {g.name && <span className="gate-tip">{l(g.name)}</span>}
              </span>
            </Html>
          )
        }),
      )}
      {banners.map((b) => (
        <Html key={b.s.id} position={[b.s.pos[0], y(b.s.pos[0], b.s.pos[1]) + (b.s.kind === 'city' ? 2.6 : 1.4), b.s.pos[1]]} center zIndexRange={[16, 16]}>
          <div data-prio={b.s.kind === 'city' ? 0 : 1} className={`declutter castle-tag ${b.s.kind === 'camp' ? 'fort' : b.s.kind} ${lang}`} style={{ '--fc': b.color } as React.CSSProperties}>
            <span className="crest">
              <span>{b.tug ? <img src={b.tug} alt="" /> : b.crest}</span>
            </span>
            <span className="cname">{l(b.s.name)}</span>
            {b.strength && (
              <span className="cstr">
                <TroopIcon />
                {b.strength}
              </span>
            )}
            {b.fell && <span className="cstr fell">{b.state === 'surrendered' ? (lang === 'zh' ? '開城' : 'Surrendered') : lang === 'zh' ? '陷落' : 'Fallen'}</span>}
            <span className="cstem" />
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
        const [cx, cz] = snap.formation === 'siege-ring' ? [snap.pos[0], snap.pos[1] + (snap.pos[1] < -3 ? -13 : SIEGE_OFFSET)] : snap.from ?? snap.pos
        return (
          <Html key={snap.unit} position={[cx, y(cx, cz) + 1.6, cz]} center zIndexRange={[18, 18]}>
            <button
              data-prio={2}
              className={`declutter counter${out ? ' out' : ''}${hiUnit === snap.unit ? ' hi' : ''} ${snap.state}`}
              style={{ '--fc': f?.color ?? '#777' } as React.CSSProperties}
              onPointerEnter={() => setHiUnit(snap.unit)}
              onPointerLeave={() => setHiUnit(null)}
              onClick={() => setPanel('phase')}
            >
              <span className="c-body">
                {flagUrl(u.faction) && (
                  <span className={`c-flag ${flags.get(u.faction)?.kind}`}>
                    <img src={flagUrl(u.faction)!} alt="" />
                  </span>
                )}
                <UnitGlyph type={u.type} />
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

/**
 * Keep the map markers from covering each other on screen: a few times a second, measure every
 * marker, keep the most important in place (cities, then forts, then units; nearer first),
 * and lift each later one just clear of those it would overlap (or drop it below, if that is a
 * shorter move). The shift is a CSS `translate`; `--lift` lets a leader line reach back down.
 */
function useDeclutter() {
  const tick = useMemo(() => ({ t: 0, order: [] as HTMLElement[] }), [])
  useFrame((_, dt) => {
    tick.t += dt
    if (tick.t < 0.12) return
    tick.t = 0
    const els = [...document.querySelectorAll<HTMLElement>('.declutter')]
    const items = els.map((el) => {
      const r = el.getBoundingClientRect()
      // where the marker is drawn now, part-way through easing to its place: taking the place it is
      // heading for instead made two overlapping cards chase each other for ever
      const dy = parseFloat(getComputedStyle(el).translate.split(' ')[1] ?? '0') || 0
      return { el, prio: Number(el.dataset.prio ?? 9), x0: r.left, x1: r.right, y0: r.top - dy, y1: r.bottom - dy }
    })
    // nearer markers (lower on screen) keep their place; farther ones give way upwards
    // (the last order stands until one is clearly nearer, or two level cards would swap back and forth)
    const rank = new Map(tick.order.map((el, i) => [el, i]))
    items.sort((a, b) => a.prio - b.prio || (rank.get(a.el) ?? 99) - (rank.get(b.el) ?? 99))
    for (let pass = 0; pass < items.length; pass++)
      for (let i = 1; i < items.length; i++)
        if (items[i].prio === items[i - 1].prio && items[i].y1 > items[i - 1].y1 + 24) [items[i - 1], items[i]] = [items[i], items[i - 1]]
    tick.order = items.map((it) => it.el)
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = []
    const GAP = 3
    const hits = (y0: number, y1: number, it: (typeof items)[number]) =>
      placed.filter((p) => it.x0 < p.x1 + GAP && it.x1 > p.x0 - GAP && y0 < p.y1 + GAP && y1 > p.y0 - GAP)
    for (const it of items) {
      const h = it.y1 - it.y0
      if (h === 0) continue
      const settle = (dir: -1 | 1) => {
        let y0 = it.y0
        for (let k = 0; k < 8; k++) {
          const o = hits(y0, y0 + h, it)
          if (!o.length) return y0 - it.y0
          y0 = dir < 0 ? Math.min(...o.map((p) => p.y0)) - GAP - h : Math.max(...o.map((p) => p.y1)) + GAP
        }
        return y0 - it.y0
      }
      const up = settle(-1)
      const down = it.prio === 0 ? up : settle(1) // a city never drops below its own town
      const was = Number(it.el.dataset.dy ?? 0)
      const dy = Math.abs(down) + (was > 0 ? -16 : was < 0 ? 16 : 0) < Math.abs(up) ? down : up
      placed.push({ x0: it.x0, x1: it.x1, y0: it.y0 + dy, y1: it.y1 + dy })
      if (Math.abs(was - dy) > 1.5 || (dy === 0 && was !== 0)) {
        it.el.dataset.dy = String(dy)
        it.el.style.translate = `0 ${dy}px`
        it.el.style.setProperty('--lift', `${Math.max(0, -dy)}px`)
      }
    }
  })
}

/** A soldier's head and shoulders, for the garrison plate. */
function TroopIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="5" r="3" fill="currentColor" />
      <path d="M2.5 15 C2.5 10.5 5 9 8 9 C11 9 13.5 10.5 13.5 15 Z" fill="currentColor" />
    </svg>
  )
}

const SIEGE_OFFSET = 22 // map units south of the ring's centre (a ring round the northern town has it to the north, off the other town)

/**
 * Unit pictograms in the style of an old campaign map (not NATO frames, which belong to modern wars):
 * a spearman's shield and spear, a horse's head, a trebuchet, a junk under sail, a general's helmet.
 */
function UnitGlyph({ type }: { type: string }) {
  return (
    <svg className="glyph" viewBox="0 0 24 20" aria-hidden>
      {(type === 'infantry' || type === 'garrison') && (
        <g>
          <path d="M5 18.5 L19 1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M19 1.5 L20.6 0.2 L20 2.4 Z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M5 5 H15 V11 C15 15 10 17.5 10 17.5 C10 17.5 5 15 5 11 Z" fill="currentColor" />
          <path d="M10 6.5 V15 M6.6 9.5 H13.4" stroke="var(--glyph-bg, #f4ecd8)" strokeWidth="1.1" />
          {type === 'garrison' && <path d="M1 19.5 H23" stroke="currentColor" strokeWidth="1.4" />}
        </g>
      )}
      {type === 'cavalry' && (
        <path
          d="M5 19 C5 14 6.5 10.5 9 8.5 L8.2 5.4 L6.2 7.4 C5 8.4 3.2 8.6 2.6 7.5 C2.2 6.7 3 5.9 4.2 5.2 L9.4 1.8 C10.3 1 11.6 0.9 12.4 1.6 L12.8 0.4 L14 2.2 C17.6 3.4 20.2 7 20.6 12.2 C20.9 15 20.4 17.4 19.8 19 Z M13.5 3.5 L14.8 1.2 L15.6 3.6 Z"
          fill="currentColor"
        />
      )}
      {type === 'siege' && (
        <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M4 19 L10 8 L16 19 M3 19 H17" />
          <path d="M2.5 13 L21.5 3.5" strokeWidth="1.8" />
          <circle cx="21" cy="6.8" r="1.8" fill="currentColor" />
          <rect x="1" y="11.5" width="3.4" height="3.6" fill="currentColor" stroke="none" />
        </g>
      )}
      {type === 'ship' && (
        <g fill="currentColor">
          <path d="M1.5 13 H22.5 L20 17.5 C16 18.6 8 18.6 4 17.5 Z" />
          <path d="M2 13 L1 10.5 L5 12 Z M22 13 L23 10 L19 12 Z" />
          <path d="M11.2 1 V13" stroke="currentColor" strokeWidth="1.2" />
          <path d="M12 2 C16.5 3 18.5 6 19.2 11.5 L12 11.5 Z" />
          <path d="M13 4.5 H17.4 M13 7 H18.6 M13 9.5 H19" stroke="var(--glyph-bg, #f4ecd8)" strokeWidth="0.8" />
          <path d="M10.3 3.5 C7.5 4.6 6 7.4 5.6 11.5 L10.3 11.5 Z" />
        </g>
      )}
      {type === 'hero' && (
        <g fill="currentColor">
          <path d="M12 1 L13 4.2 C17.4 5 19.6 8.6 19.6 12.6 H4.4 C4.4 8.6 6.6 5 11 4.2 Z" />
          <path d="M2.5 13.6 H21.5 L20 16 H4 Z" />
          <path d="M8 16 L7 19.5 H9.5 L10 16 Z M16 16 L17 19.5 H14.5 L14 16 Z" />
          <path d="M12 0 L12.9 1.6 H11.1 Z" fill="#c43a2a" />
        </g>
      )}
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

/** River names written on the water, like an old map: the main river twice, side rivers once. */
function RiverNames({ battle, y }: { battle: Battle; y: (x: number, z: number) => number }) {
  const { l } = useT()
  const t = battle.terrain
  const along = (path: [number, number][], f: number): [number, number] => {
    const cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]))
    const d = cum[cum.length - 1] * f
    let i = 1
    while (i < cum.length - 1 && cum[i] < d) i++
    const u = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)
    return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * u, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * u]
  }
  const names: { at: [number, number]; text: string; main: boolean }[] = []
  if (t.riverName) for (const f of [0.22, 0.8]) names.push({ at: along(t.river as [number, number][], f), text: l(t.riverName), main: true })
  for (const tr of t.tributaries) if (tr.name) names.push({ at: along(tr.path as [number, number][], 0.45), text: l(tr.name), main: false })
  return (
    <>
      {names.map((n, i) => (
        <Html key={i} position={[n.at[0], y(n.at[0], n.at[1]) + 0.3, n.at[1]]} center zIndexRange={[10, 10]}>
          <span className={`river-name${n.main ? ' main' : ''}`}>{n.text}</span>
        </Html>
      ))}
    </>
  )
}
