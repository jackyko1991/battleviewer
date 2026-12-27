import { describe, expect, it } from 'vitest'
import { meetings } from './fleet'

const song = { unit: 0, faction: 'song', state: 'routed', s: 80 }
const navy = { unit: 1, faction: 'mongol', state: 'fighting', s: 53 }

describe('meetings', () => {
  it('sets two enemy fleets at each other, bows on, at the marked objective', () => {
    expect(meetings([song, navy], [71])).toEqual([{ a: 0, b: 1, at: 71, toward: [-1, 1] }])
  })
  it('meets half way without a mark, or when the mark is elsewhere', () => {
    expect(meetings([song, navy], [])[0].at).toBe(66.5)
    expect(meetings([song, navy], [140])[0].at).toBe(66.5)
  })
  it('leaves friends, distant fleets and quiet fleets alone', () => {
    expect(meetings([navy, { ...navy, unit: 2 }], [])).toEqual([])
    expect(meetings([song, { ...navy, s: 200 }], [])).toEqual([])
    expect(meetings([song, { ...navy, state: 'moving' }], [])).toEqual([])
  })
})
