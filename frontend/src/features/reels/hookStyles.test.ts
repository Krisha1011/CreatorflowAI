import { describe, expect, it } from 'vitest'
import { contrastColor, hookFrames, lineChars, motionAt, wrapHook } from './hookStyles'

describe('hook styles', () => {
  it('wraps lines exactly like the server (Python textwrap)', () => {
    // The expected lines come from textwrap.wrap(text, width)[:3].
    expect(wrapHook('Watch this smooth rope walk across the enclosure', 19)).toEqual([
      'Watch this smooth',
      'rope walk across',
      'the enclosure',
    ])
    expect(wrapHook('ab supercalifragilisticexpialidocious end', 10)).toEqual([
      'ab superca',
      'lifragilis',
      'ticexpiali',
    ])
    expect(wrapHook('word '.repeat(60), 14)).toEqual([
      'word word word',
      'word word word',
      'word word word',
    ])
    expect(wrapHook('Hi', 8)).toEqual(['Hi'])
  })

  it('gives wide fonts and big sizes fewer characters per line', () => {
    expect(lineChars({ font: 'clean', size: 'm' })).toBe(20)
    expect(lineChars({ font: 'tall', size: 'l' })).toBe(17)
    expect(lineChars({ font: 'doodle', size: 's' })).toBe(20)
  })

  it('picks black or white text to read on a colour', () => {
    expect(contrastColor('#ffd60a')).toBe('#111111')
    expect(contrastColor('#111111')).toBe('#ffffff')
  })

  it('moves the hook in and fades it out like the finished reel', () => {
    expect(motionAt('fade', 0, 3).alpha).toBe(0)
    expect(motionAt('fade', 1, 3)).toEqual({ alpha: 1, dy: 0 })
    expect(motionAt('slide', 0, 3).dy).toBe(90)
    expect(motionAt('slide', 0.5, 3).dy).toBe(0)
    expect(motionAt('bounce', 0, 3).dy).toBe(-110)
    expect(motionAt('none', 2.85, 3).alpha).toBeCloseTo(0.5)
    const frames = hookFrames('slide', 3)
    expect(frames[0]).toMatchObject({ offset: 0, opacity: 0 })
    expect(frames.at(-1)).toMatchObject({ offset: 1, opacity: 0 })
  })
})
