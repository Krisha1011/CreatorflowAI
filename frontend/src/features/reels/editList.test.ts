import { describe, expect, it } from 'vitest'
import {
  clock,
  locate,
  move,
  pieceStarts,
  reelLength,
  reelTime,
  remove,
  setSpeed,
  splitAt,
  trim,
} from './editList'
import { combined, cssFilter } from './looks'
import { clip, editFor } from './reels.fixtures'

const base = () => editFor([clip('c1', 6), clip('c2', 4)])

describe('edit list', () => {
  it('works out the reel length and where each piece starts, after speed', () => {
    const e = setSpeed(base(), 'seg1', 2)
    expect(reelLength(e)).toBe(7)
    expect(pieceStarts(e)).toEqual([0, 3])
    expect(locate(e, 4)).toEqual({ index: 1, clipTime: 1 })
    expect(reelTime(e, 'c1', 4)).toBe(2)
    expect(reelTime(e, 'c2', 3)).toBe(6)
  })

  it('splits the piece under the playhead, but not right at an edge', () => {
    const e = splitAt(base(), 2.5)
    expect(e.segments.map((s) => [s.clip_id, s.start, s.end])).toEqual([
      ['c1', 0, 2.5],
      ['c1', 2.5, 6],
      ['c2', 0, 4],
    ])
    expect(new Set(e.segments.map((s) => s.id)).size).toBe(3)
    expect(splitAt(base(), 0.1)).toEqual(base())
  })

  it('trims inside the clip and never below the shortest piece', () => {
    let e = trim(base(), 'seg1', 'start', 1.234, 6)
    expect(e.segments[0]!.start).toBe(1.23)
    e = trim(e, 'seg1', 'end', 99, 6)
    expect(e.segments[0]!.end).toBe(6)
    e = trim(e, 'seg1', 'end', 0, 6)
    expect(e.segments[0]!.end).toBeCloseTo(1.53)
    expect(trim(base(), 'seg2', 'start', -3, 4).segments[1]!.start).toBe(0)
  })

  it('reorders and deletes pieces', () => {
    expect(move(base(), 0, 1).segments.map((s) => s.id)).toEqual(['seg2', 'seg1'])
    expect(move(base(), 0, 0)).toEqual(base())
    expect(remove(base(), 'seg1').segments.map((s) => s.id)).toEqual(['seg2'])
  })

  it('formats times for the timeline', () => {
    expect(clock(65)).toBe('1:05')
    expect(clock(7.5, true)).toBe('0:07.5')
  })
})

describe('looks', () => {
  it('adds the look at its strength on top of the sliders', () => {
    const e = { ...base(), look: { name: 'warm' as const, strength: 50 } }
    expect(combined(e)).toMatchObject({ warmth: 20, saturation: 6 })
    expect(combined({ ...e, adjust: { ...e.adjust, warmth: 95 } }).warmth).toBe(100)
  })

  it('turns the edit into a CSS filter for the live preview', () => {
    expect(cssFilter(base())).toBe('none')
    expect(cssFilter({ ...base(), look: { name: 'bw', strength: 100 } })).toContain('saturate(0)')
    expect(cssFilter({ ...base(), adjust: { ...base().adjust, warmth: 50 } })).toContain('sepia')
  })
})
