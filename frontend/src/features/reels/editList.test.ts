import { describe, expect, it } from 'vitest'
import { musicAt, voiceSpeaking } from './ReelPreview'
import {
  addCutaway,
  addText,
  clock,
  cutawayAt,
  cutawayWindows,
  locate,
  move,
  pieceStarts,
  placeInsert,
  reelLength,
  reelTime,
  remove,
  removeCutaway,
  removeSubLine,
  removeText,
  setAllTransitions,
  setSpeed,
  setTransition,
  splitAt,
  subtitleAt,
  subtitleWindows,
  trim,
  transitionAt,
  transitionLook,
  transitions,
  updateSubLine,
  updateSubtitles,
  updateText,
  wipeClip,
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

describe('cutaways and timed text', () => {
  it('adds a cutaway at the playhead and finds it there, like the server would', () => {
    const e = addCutaway(base(), clip('c2', 4), 3)!
    expect(e.cutaways).toMatchObject([{ clip_id: 'c2', start: 0, at: 3, length: 2 }])
    expect(cutawayAt(e, 2.9)).toBeNull()
    expect(cutawayAt(e, 4)).toMatchObject({ clipTime: 1 })
    expect(cutawayAt(e, 5)).toBeNull() // shows for [3, 5)
    // Not on top of another one, and not past the end of the 10 s reel.
    expect(addCutaway(e, clip('c2', 4), 4)).toBeNull()
    expect(addCutaway(base(), clip('c2', 4), 9.8)).toBeNull()
    expect(addCutaway(base(), clip('c2', 4), 9)!.cutaways[0]!.length).toBe(1)
  })

  it('never lets cutaways overlap: a later one starts when the earlier one ends', () => {
    const e = {
      ...base(),
      cutaways: [
        { id: 'b', clip_id: 'c2', start: 0, at: 1, length: 2 },
        { id: 'a', clip_id: 'c2', start: 0, at: 0, length: 2 },
      ],
    }
    expect(cutawayWindows(e).map((w) => [w.a, w.b, w.cutaway.id])).toEqual([
      [0, 2, 'a'],
      [2, 3, 'b'],
    ])
    expect(cutawayAt(e, 2.5)).toMatchObject({ cutaway: { id: 'b' }, clipTime: 0.5 })
  })

  it('adds text in the hook look near the bottom, then edits, moves and deletes it', () => {
    const start = { ...base(), hook: { ...base().hook, font: 'marker' as const } }
    let e = addText(start, 4)!
    const t = e.texts[0]!
    expect(t).toMatchObject({ text: 'Your text', at: 4, length: 2, y: 0.75, font: 'marker' })
    e = updateText(e, t.id, { text: '03 Sahara Sands' })
    expect(e.texts[0]!.text).toBe('03 Sahara Sands')
    expect(addText(base(), 9.9)).toBeNull() // no room for 0.3 s
    expect(removeText(e, t.id).texts).toEqual([])
    expect(removeCutaway(addCutaway(base(), clip('c2', 4), 0)!, 'x').cutaways).toHaveLength(1)
  })

  it('keeps a moved or stretched item inside the reel and its clip', () => {
    expect(placeInsert(10, 9, 2)).toEqual({ at: 8, length: 2 })
    expect(placeInsert(10, -1, 0.1)).toEqual({ at: 0, length: 0.3 })
    expect(placeInsert(10, 1, 5, 3)).toEqual({ at: 1, length: 3 })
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

  it('plays a wipe at a join, the piece before going on past its cut', () => {
    const e = setAllTransitions(base(), 'wipe_left')
    expect(e.segments.map((s) => s.transition)).toEqual(['none', 'wipe_left'])
    expect([...transitions(e)]).toEqual([[1, { at: 6, length: 0.5 }]])
    expect(transitionAt(e, 6.25)).toMatchObject({
      kind: 'wipe_left',
      progress: 0.5,
      from: { id: 'seg1' },
      clipTime: 6.25,
    })
    expect(transitionAt(e, 6.6)).toBeNull()
    // The reel keeps its length.
    expect(reelLength(e)).toBe(10)
  })

  it('leaves the wipe out where a cutaway covers the join, and keeps it on a split', () => {
    const e = setTransition(base(), 'seg2', 'wipe_up')
    const covered = addCutaway(e, clip('c2', 4), 5.5)!
    expect(transitions(covered).size).toBe(0)
    const split = splitAt(e, 8)
    expect(split.segments.map((s) => s.transition ?? 'none')).toEqual(['none', 'wipe_up', 'none'])
  })

  it('clips the outgoing picture towards where the edge moves', () => {
    expect(wipeClip('wipe_left', 0.25)).toBe('inset(0 25% 0 0)')
    expect(wipeClip('wipe_right', 0.5)).toBe('inset(0 0 0 50%)')
    expect(wipeClip('wipe_up', 1)).toBe('inset(0 0 100% 0)')
    expect(wipeClip('wipe_down', 0)).toBe('inset(0% 0 0 0)')
  })
  it('zooms as ffmpeg does: zoom in, then dissolve; zoom out is the same backwards', () => {
    // Zoom in: the outgoing picture doubles in size halfway through the first half...
    expect(transitionLook('zoom_in', 0)).toEqual({ opacity: 1, scale: 1, incomingScale: 1 })
    expect(transitionLook('zoom_in', 0.25)).toMatchObject({ opacity: 1, scale: 2 })
    // ...is as close as it gets at the middle, then fades away.
    expect(transitionLook('zoom_in', 0.5)).toMatchObject({ opacity: 1, scale: 50 })
    expect(transitionLook('zoom_in', 0.75).opacity).toBeCloseTo(0.5)
    expect(transitionLook('zoom_in', 1).opacity).toBe(0)
    // Zoom out: the outgoing picture fades over the first half, then the new one settles.
    expect(transitionLook('zoom_out', 0.25)).toMatchObject({ opacity: 0.5, incomingScale: 50 })
    expect(transitionLook('zoom_out', 0.75)).toMatchObject({ opacity: 0, incomingScale: 2 })
    expect(transitionLook('zoom_out', 1)).toMatchObject({ opacity: 0, incomingScale: 1 })
    // Wipes clip instead.
    expect(transitionLook('wipe_left', 0.25)).toEqual({
      clip: 'inset(0 25% 0 0)',
      opacity: 1,
      scale: 1,
      incomingScale: 1,
    })
  })
})

describe('subtitles', () => {
  const line = (id: string, clip_id: string, start: number, end: number, text = id) => ({
    id,
    clip_id,
    start,
    end,
    text,
  })
  // Clip 1 from 2 s to 6 s, then clip 2 at 2x (a 6 s reel), as the server test does.
  const withLines = (lines: ReturnType<typeof line>[], shift = 0) => {
    let e = base()
    e = { ...e, segments: [{ ...e.segments[0]!, start: 2 }, e.segments[1]!] }
    e = setSpeed(e, 'seg2', 2)
    return updateSubtitles(e, { on: true, lines, shift })
  }

  it('places lines where their part of the clip plays, after trims and speed', () => {
    const e = withLines([
      line('cut', 'c1', 0, 1),
      line('first', 'c1', 3, 4),
      line('fast', 'c2', 1, 3),
      line('short', 'c1', 5.5, 9),
    ])
    expect(subtitleWindows(e).map((w) => [w.a, w.b, w.text])).toEqual([
      [1, 2, 'first'],
      [3.5, 4, 'short'],
      [4.5, 5.5, 'fast'],
    ])
    expect(subtitleAt(e, 1.5)?.text).toBe('first')
    expect(subtitleAt(e, 2.5)).toBeNull()
  })

  it('never stacks lines, shifts them all, and shows none when off', () => {
    const e = withLines([line('one', 'c1', 3, 5), line('two', 'c1', 4, 6)])
    expect(subtitleWindows(e).map((w) => [w.a, w.b])).toEqual([
      [1, 2],
      [2, 4],
    ])
    expect(subtitleWindows(withLines([line('one', 'c1', 3, 4)], 0.5))[0]).toMatchObject({
      a: 1.5,
      b: 2.5,
    })
    expect(subtitleWindows(updateSubtitles(e, { on: false }))).toEqual([])
  })

  it('edits and removes a line', () => {
    let e = withLines([line('one', 'c1', 3, 4), line('two', 'c1', 4, 5)])
    e = updateSubLine(e, 'one', 'Namaste')
    e = removeSubLine(e, 'two')
    expect(e.subtitles.lines.map((l) => l.text)).toEqual(['Namaste'])
  })
})

describe('background music in the preview', () => {
  const music = { on: true, start: 30, volume: 50, fade_in: true, fade_out: true }
  it('starts where the reel begins in the song and loops back to its beginning', () => {
    expect(musicAt(music, 95, 20, 0).time).toBe(30)
    expect(musicAt(music, 40, 20, 15).time).toBe(5)
  })
  it('fades in over a second and out over the last two', () => {
    expect(musicAt(music, 95, 20, 0).volume).toBe(0)
    expect(musicAt(music, 95, 20, 0.5).volume).toBeCloseTo(0.25)
    expect(musicAt(music, 95, 20, 10).volume).toBe(0.5)
    expect(musicAt(music, 95, 20, 19).volume).toBeCloseTo(0.25)
    expect(musicAt({ ...music, fade_in: false, fade_out: false }, 95, 20, 0).volume).toBe(0.5)
  })
})

describe('dissolve, fade to black and slides in the preview', () => {
  it('dissolve fades the piece before away', () => {
    expect(transitionLook('dissolve', 0).opacity).toBe(1)
    expect(transitionLook('dissolve', 0.25).opacity).toBe(0.75)
  })
  it('fade to black is dark in the middle and bright at both ends', () => {
    const start = transitionLook('fade_black', 0)
    const mid = transitionLook('fade_black', 0.5)
    const end = transitionLook('fade_black', 1)
    expect([start.brightness, start.opacity]).toEqual([1, 1])
    expect(mid.brightness).toBe(0)
    // The new piece shows at half weight there, and only partly brightened.
    expect((1 - mid.opacity) * mid.incomingBrightness!).toBeLessThan(0.4)
    expect(end.incomingBrightness).toBe(1)
  })
  it('a slide pushes the piece before out as the new one comes in', () => {
    expect(transitionLook('slide_left', 0.4)).toMatchObject({
      shift: '-40% 0',
      incomingShift: '60% 0',
    })
    expect(transitionLook('slide_up', 0.25)).toMatchObject({
      shift: '0 -25%',
      incomingShift: '0 75%',
    })
    expect(transitionLook('slide_right', 1).incomingShift).toBe('-0% 0')
  })
})

describe('voiceovers in the preview', () => {
  it('a voice speaks from its place for its length', () => {
    const edit = { ...editFor([clip('c1', 10)]), voiceovers: [{ id: 'v1', at: 2, volume: 100 }] }
    const voices = [{ id: 'v1', name: 'v.webm', duration: 3, url: '/v1.m4a' }]
    expect([1.9, 2, 4.9, 5].map((t) => voiceSpeaking(edit, voices, t))).toEqual([
      false,
      true,
      true,
      false,
    ])
    expect(voiceSpeaking(edit, [], 3)).toBe(false)
  })
})
