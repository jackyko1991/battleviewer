import type { Battle, Phase, ViewMode } from '../schema/battle'

/**
 * Build the effective, ordered phase list for one view mode.
 * - history: phases tagged history|both
 * - story:   phases tagged story|both, plus history phases not replaced by a story phase
 *            (so the story still shows the real context around its fictional beats)
 * Interpolation only ever runs between neighbours of this list, so switching
 * mode never blends a history position into a story position.
 */
export function resolvePhases(battle: Battle, mode: ViewMode): Phase[] {
  if (mode === 'history') {
    return battle.phases.filter((p) => p.mode !== 'story').sort(byOrder)
  }
  const replaced = new Set(
    battle.phases.filter((p) => p.mode === 'story' && p.replacesEventId).map((p) => p.replacesEventId!),
  )
  return battle.phases.filter((p) => !replaced.has(p.id)).sort(byOrder)
}

/** When the mode switches, land on the phase closest in story-time to where the viewer was. */
export function matchPhaseIndex(from: Phase | undefined, to: Phase[]): number {
  if (!from || to.length === 0) return 0
  const direct = to.findIndex((p) => p.id === from.id || p.replacesEventId === from.id || from.replacesEventId === p.id)
  if (direct >= 0) return direct
  let best = 0
  for (let i = 0; i < to.length; i++) if (Math.abs(to[i].order - from.order) < Math.abs(to[best].order - from.order)) best = i
  return best
}

const byOrder = (a: Phase, b: Phase) => a.order - b.order
