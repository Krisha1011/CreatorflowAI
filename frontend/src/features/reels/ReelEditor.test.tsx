import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/mocks/server'
import { renderRoute, signInAsDemo } from '@/test/utils'
import { clip, editFor, makeReel, reelsApi } from './reels.fixtures'
import type { EditList } from './types'

// jsdom has no media playback.
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})

async function openEditor(reel = makeReel()) {
  const api = reelsApi(reel)
  server.use(...api.handlers)
  signInAsDemo()
  renderRoute(`/studio/reel/${reel.id}`)
  const timeline = await screen.findByRole('list', { name: 'Timeline' })
  /** The edit list the server got last (saving waits a moment after each change). */
  const saved = async () => {
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument())
    await waitFor(() => expect(api.state.patches.some((p) => p.edit)).toBe(true))
    return [...api.state.patches].reverse().find((p) => p.edit)!.edit as EditList
  }
  return { api, timeline, saved }
}

/** Opens one of the editing tools in the side bar. */
async function tool(name: 'Clips' | 'Hook' | 'Subtitles' | 'Overlays' | 'Look' | 'Sound' | 'Post') {
  const tab = screen.getByRole('tab', { name: new RegExp(`^${name}`) })
  await userEvent.click(tab)
  expect(tab).toHaveAttribute('aria-selected', 'true')
}

describe('Reel editor', () => {
  it('splits a piece at the playhead, reorders and deletes pieces, and saves the edit', async () => {
    const { timeline, saved } = await openEditor()
    const pieces = () => within(timeline).getAllByRole('listitem')
    expect(pieces()).toHaveLength(2)

    // 10 s of reel across the 640 px fallback width: x=159 is about 2.5 s into clip 1.
    fireEvent.click(pieces()[0]!, { clientX: 159 })
    expect(pieces()[0]).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('button', { name: /Split at playhead/ }))
    expect(pieces()).toHaveLength(3)

    let edit = await saved()
    expect(edit.segments.map((s) => [s.clip_id, s.start, s.end])).toEqual([
      ['c1', 0, 2.5],
      ['c1', 2.5, 6],
      ['c2', 0, 4],
    ])

    // The first piece is still picked: move it right, then delete it.
    await userEvent.click(screen.getByRole('button', { name: 'Move right' }))
    edit = await saved()
    expect(edit.segments.map((s) => s.start)).toEqual([2.5, 0, 0])
    await userEvent.click(screen.getByRole('button', { name: /Delete/ }))
    await waitFor(() => expect(pieces()).toHaveLength(2))
    // Wait for the save, so it can't land in the next test's server.
    await waitFor(async () => expect((await saved()).segments).toHaveLength(2))
  })

  it('sets speed, a look and the AI hook from the panels', async () => {
    const { saved } = await openEditor()
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Timeline' })).getAllByRole('listitem')[1]!,
      {
        clientX: 500,
      },
    )

    // Clips is the tool open at the start.
    await userEvent.click(screen.getByRole('button', { name: '2×' }))
    await tool('Look')
    await userEvent.click(screen.getByRole('button', { name: 'Vivid' }))
    await tool('Hook')
    await userEvent.click(screen.getByRole('button', { name: /Our 5am secret/ }))
    // The hook's font, look, colour, size and entry animation.
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Font' })).getByRole('button', { name: /Marker/ }),
    )
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Look' })).getByRole('button', { name: /Neon/ }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Pink' }))
    await userEvent.click(screen.getByRole('button', { name: 'Large' }))
    await userEvent.click(screen.getByRole('button', { name: /Bounce/ }))

    const edit = await saved()
    expect(edit.segments.map((s) => s.speed)).toEqual([1, 2])
    expect(edit.look).toEqual({ name: 'vivid', strength: 100 })
    expect(edit.hook.text).toBe('Our 5am secret')
    expect(edit.hook).toMatchObject({
      font: 'marker',
      style: 'neon',
      color: '#ff4d8d',
      size: 'l',
      anim: 'bounce',
    })
    expect(screen.getByLabelText('Hook text')).toHaveValue('Our 5am secret')
    // Picking a look plays the start again; the hook shows for its first seconds only.
    expect(await screen.findByTestId('hook-overlay')).toBeInTheDocument()
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Timeline' })).getAllByRole('listitem')[1]!,
      { clientX: 500 },
    )
    await waitFor(() => expect(screen.queryByTestId('hook-overlay')).not.toBeInTheDocument())
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Timeline' })).getAllByRole('listitem')[0]!,
      {
        clientX: 10,
      },
    )
    const overlay = await screen.findByTestId('hook-overlay')
    expect(overlay).toHaveTextContent('Our 5am secret')
    expect(overlay.firstElementChild).toHaveStyle({ fontFamily: '"Reel Marker", cursive' })
    // Speed changes the length: 6 s + 4 s at 2× = 8 s.
    expect(screen.getAllByText(/0:08\.0/).length).toBeGreaterThan(0)
  })

  it('adds a cutaway and timed text at the playhead and shows them in the preview', async () => {
    const { saved } = await openEditor()
    // About 2.5 s into the 10 s reel.
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Timeline' })).getAllByRole('listitem')[0]!,
      { clientX: 159 },
    )
    await tool('Overlays')
    await userEvent.click(screen.getByRole('button', { name: /Add cutaway/ }))
    await userEvent.click(screen.getByRole('button', { name: /Add text/ }))
    // The new text is open: change its words and colour.
    const words = screen.getByLabelText('Words')
    await userEvent.clear(words)
    await userEvent.type(words, '03 Sahara Sands')
    const open = screen.getByLabelText('Words').closest('li')!
    await userEvent.click(within(open).getByRole('button', { name: 'Yellow' }))

    const edit = await saved()
    expect(edit.cutaways).toMatchObject([{ clip_id: 'c2', start: 0, at: 2.5, length: 2 }])
    expect(edit.texts).toMatchObject([
      { text: '03 Sahara Sands', at: 2.5, length: 2, y: 0.75, color: '#ffd60a' },
    ])
    // Both sit on their own rows of the timeline.
    expect(
      within(screen.getByRole('list', { name: /^Cutaways:/ })).getByRole('listitem'),
    ).toHaveAccessibleName(/c2\.mp4/)
    expect(
      within(screen.getByRole('list', { name: /^Text:/ })).getByRole('listitem'),
    ).toHaveAccessibleName(/03 Sahara Sands/)
    // At the playhead, the preview shows the cutaway clip and the words.
    expect(screen.getByTestId('cutaway-video')).toHaveAttribute('data-showing')
    expect(screen.getByTestId('timed-text')).toHaveTextContent('03 Sahara Sands')
    // Later in the reel, neither shows.
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Timeline' })).getAllByRole('listitem')[1]!,
      { clientX: 600 },
    )
    await waitFor(() => expect(screen.queryByTestId('timed-text')).not.toBeInTheDocument())
    expect(screen.getByTestId('cutaway-video')).not.toHaveAttribute('data-showing')
  })

  it('sets a wipe or a zoom into the piece picked and shows it in the preview', async () => {
    const { saved } = await openEditor()
    const pieces = () =>
      within(screen.getByRole('list', { name: 'Timeline' })).getAllByRole('listitem')
    // Pick the second piece (Clips is the tool open at the start).
    fireEvent.click(pieces()[1]!, { clientX: 500 })
    await userEvent.click(screen.getByRole('button', { name: 'Wipe left' }))
    expect(screen.getByRole('button', { name: 'Wipe left' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const edit = await saved()
    expect(edit.segments.map((s) => s.transition ?? 'none')).toEqual(['none', 'wipe_left'])
    expect(pieces()[1]).toHaveAccessibleName(/transition: wipe left/)
    // Just after the join the piece before is being wiped away; later it is gone.
    fireEvent.click(pieces()[1]!, { clientX: 390 })
    await waitFor(() =>
      expect(screen.getByTestId('transition-video')).toHaveAttribute(
        'data-transition',
        'wipe_left',
      ),
    )
    fireEvent.click(pieces()[1]!, { clientX: 600 })
    await waitFor(() =>
      expect(screen.getByTestId('transition-video')).not.toHaveAttribute('data-transition'),
    )
    // Zoom out instead: the new piece starts close up.
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect((await saved()).segments[1]!.transition).toBe('zoom_out')
    expect(pieces()[1]).toHaveAccessibleName(/transition: zoom out/)
  })

  it('switches off the brand documents and asks the AI to write the text again', async () => {
    const { api } = await openEditor()
    await tool('Post')
    expect(screen.getByLabelText('First line')).toHaveValue('Fresh from the oven at Crumb & Co')
    const docs = screen.getByRole('switch', { name: 'Use my brand documents' })
    expect(docs).toBeChecked()
    await userEvent.click(docs)
    await userEvent.click(screen.getByRole('button', { name: /Write it again/ }))
    // The switch is saved first, so the AI runs with it off.
    await waitFor(() => expect(api.state.rewrites).toBe(1))
    expect(api.state.patches).toContainEqual(expect.objectContaining({ use_documents: false }))
    expect(api.state.reel.use_documents).toBe(false)
  })

  it('makes subtitles, shows them in the preview and saves a fixed word', async () => {
    const { api, saved } = await openEditor()
    await tool('Subtitles')
    await userEvent.click(screen.getByRole('button', { name: /Make subtitles/ }))
    await waitFor(() => expect(api.state.subtitles).toBe(1))
    expect(await screen.findByText(/The AI is listening/)).toBeInTheDocument()

    // The worker finishes: the lines arrive in the reel's edit.
    const edit = api.state.reel.edit
    api.state.reel = {
      ...api.state.reel,
      subs_status: 'done',
      edit: {
        ...edit,
        subtitles: {
          ...edit.subtitles,
          on: true,
          lines: [
            { id: 'l1', clip_id: 'c1', start: 0, end: 2, text: 'Good morning bakers' },
            { id: 'l2', clip_id: 'c2', start: 1, end: 2, text: 'Look at that crust' },
          ],
        },
      },
    }
    const first = await screen.findByRole(
      'textbox',
      { name: 'Subtitle at 0:00.0' },
      { timeout: 5000 },
    )
    expect(first).toHaveValue('Good morning bakers')
    expect(screen.getByRole('switch', { name: 'Show subtitles' })).toBeChecked()
    // The line playing at the playhead (0 s) is in the preview.
    expect(screen.getByTestId('subtitle-overlay')).toHaveTextContent('Good morning bakers')

    await userEvent.clear(first)
    await userEvent.type(first, 'Good morning, bakers')
    await userEvent.click(screen.getByRole('button', { name: 'Delete "Look at that crust"' }))
    await waitFor(async () =>
      expect((await saved()).subtitles.lines.map((l) => l.text)).toEqual(['Good morning, bakers']),
    )
    expect(screen.getByTestId('subtitle-overlay')).toHaveTextContent('Good morning, bakers')
  })

  it('adds a forgotten clip while editing and puts it at the end of the timeline', async () => {
    const { api, timeline, saved } = await openEditor()
    const pieces = () => within(timeline).getAllByRole('listitem')
    expect(pieces()).toHaveLength(2)
    const file = new File([new Uint8Array(1000)], 'forgot.mp4', { type: 'video/mp4' })
    await userEvent.upload(screen.getByTestId('add-clips-input'), file)
    await waitFor(() => expect(api.state.starts).toBe(1))
    expect(api.state.uploads).toEqual(['forgot.mp4'])
    expect(await screen.findByText(/^Getting forgot\.mp4.* ready…$/)).toBeInTheDocument()

    // The worker made its preview and put it at the end.
    api.state.reel = {
      ...api.state.reel,
      clips: api.state.reel.clips.map((c) => ({ ...c, ready: true })),
      edit: {
        ...api.state.reel.edit,
        segments: [
          ...api.state.reel.edit.segments,
          { id: 'seg-new', clip_id: 'forgot.mp4', start: 0, end: 5, speed: 1 },
        ],
      },
    }
    await waitFor(() => expect(pieces()).toHaveLength(3), { timeout: 5000 })
    await waitFor(async () =>
      expect((await saved()).segments.map((s) => s.clip_id)).toEqual(['c1', 'c2', 'forgot.mp4']),
    )
    expect(screen.queryByText(/ready…/)).not.toBeInTheDocument()
  })

  it('adds a song, plays it with the preview, sets how it plays and removes it', async () => {
    const { api, saved } = await openEditor()
    await tool('Sound')
    const song = new File([new Uint8Array(1000)], 'sunny-day.mp3', { type: 'audio/mpeg' })
    await userEvent.upload(screen.getByTestId('music-input'), song)
    expect(await screen.findByText('sunny-day.mp3')).toBeInTheDocument()
    expect(api.state.songs).toEqual(['sunny-day.mp3'])
    expect(screen.getByRole('switch', { name: 'Play music' })).toBeChecked()
    await waitFor(async () => expect((await saved()).music).toMatchObject({ on: true, start: 0 }))

    fireEvent.change(screen.getByLabelText('Music volume'), { target: { value: '70' } })
    fireEvent.change(screen.getByLabelText('Song starts at'), { target: { value: '12.5' } })
    await userEvent.click(screen.getByRole('switch', { name: 'Fade out' }))
    await waitFor(async () =>
      expect((await saved()).music).toEqual({
        on: true,
        start: 12.5,
        volume: 70,
        fade_in: true,
        fade_out: false,
      }),
    )

    // Playing the preview plays the song from where the reel begins in it.
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    await waitFor(() => expect(screen.getByTestId('music-audio').dataset.src).toMatch(/song1\.mp3/))

    await userEvent.click(screen.getByRole('button', { name: 'Remove the music' }))
    expect(await screen.findByRole('button', { name: /Add a song/ })).toBeInTheDocument()
    await waitFor(async () => expect((await saved()).music.on).toBe(false))
  })

  it('refuses a file that is not a song', async () => {
    const { api } = await openEditor()
    await tool('Sound')
    const file = new File([new Uint8Array(10)], 'notes.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByTestId('music-input'), { target: { files: [file] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick an MP3')
    expect(api.state.songs).toEqual([])
  })

  it('records a voiceover over the playing reel and places it at the playhead', async () => {
    // A fake microphone and recorder (jsdom has neither).
    const stop = vi.fn()
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }),
      },
    })
    class FakeRecorder {
      static isTypeSupported = (t: string) => t === 'audio/webm'
      mimeType = 'audio/webm'
      state = 'inactive'
      ondataavailable: ((e: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) })
        this.onstop?.()
      }
    }
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    try {
      const { api, saved } = await openEditor()
      await tool('Sound')
      await userEvent.click(screen.getByRole('button', { name: /Record from 0:00/ }))
      expect(await screen.findByText(/Recording…/)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /Stop/ }))
      await waitFor(() => expect(api.state.recordings).toEqual(['voiceover-1.webm']))
      expect(stop).toHaveBeenCalled() // the microphone is let go
      const list = await screen.findByRole('list', { name: 'Voiceovers' })
      expect(within(list).getByRole('button', { name: /^Voice 1/ })).toHaveTextContent(
        '0:00.0 – 0:04.0',
      )
      await waitFor(async () =>
        expect((await saved()).voiceovers).toEqual([{ id: 'voice1', at: 0, volume: 100 }]),
      )
      expect(screen.getByTestId('voice-audio-voice1')).toHaveAttribute('src', '/media/voice1.m4a')

      // Louder, and the rest not lowered; then deleted.
      fireEvent.change(screen.getByLabelText('Voice 1 volume'), { target: { value: '150' } })
      await userEvent.click(
        screen.getByRole('switch', { name: 'Lower other sound while speaking' }),
      )
      await waitFor(async () => {
        const edit = await saved()
        expect(edit.voiceovers[0]!.volume).toBe(150)
        expect(edit.audio.duck).toBe(false)
      })
      await userEvent.click(screen.getByRole('button', { name: 'Delete voice 1' }))
      await waitFor(() => expect(screen.queryByRole('list', { name: 'Voiceovers' })).toBeNull())
      expect(api.state.reel.voices).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uploads a voice file at the playhead, and says when recording is not possible', async () => {
    const { api, saved } = await openEditor()
    await tool('Sound')
    // jsdom can't record: it says so.
    await userEvent.click(screen.getByRole('button', { name: /Record from/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent("This browser can't record")
    const file = new File([new Uint8Array(100)], 'my-voice.m4a', { type: 'audio/mp4' })
    await userEvent.upload(screen.getByTestId('voice-input'), file)
    await waitFor(() => expect(api.state.recordings).toEqual(['my-voice.m4a']))
    await waitFor(async () =>
      expect((await saved()).voiceovers).toEqual([{ id: 'voice1', at: 0, volume: 100 }]),
    )
  })

  it('says how many more clips fit', async () => {
    const clips = Array.from({ length: 9 }, (_, i) => clip(`c${i + 1}`, 1))
    await openEditor(makeReel({ clips, edit: editFor(clips) }))
    const files = ['a.mp4', 'b.mp4'].map((n) => new File([new Uint8Array(10)], n))
    await userEvent.upload(screen.getByTestId('add-clips-input'), files)
    expect(await screen.findByRole('alert')).toHaveTextContent('you can add 1 more')
  })

  it('turns on auto-enhance and asks the server to make the reel', async () => {
    const { api } = await openEditor()
    await tool('Look')
    await userEvent.click(screen.getByRole('button', { name: /^Auto-enhance/ }))
    expect(screen.getByRole('button', { name: /^Auto-enhance is on/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: /Create reel/ }))
    await waitFor(() => expect(api.state.renders).toBe(1))
    // Pending changes are saved before the render starts.
    expect(api.state.patches.at(-1)?.edit?.auto_enhance).toBe(true)
    expect(await screen.findByRole('progressbar')).toBeInTheDocument()
  })

  it('shows the finished file once the reel is made', async () => {
    await openEditor(
      makeReel({
        render_status: 'done',
        render_progress: 100,
        output_url: '/media/reel-v1.mp4',
        cover_url: '/media/cover-v1.jpg',
        duration: 10,
      }),
    )
    expect(screen.getByLabelText('Finished reel')).toHaveAttribute('src', '/media/reel-v1.mp4')
    expect(screen.getByRole('link', { name: /Download/ })).toHaveAttribute(
      'href',
      '/media/reel-v1.mp4',
    )
    // Nothing changed since: making it again is pointless.
    expect(screen.getByRole('button', { name: /Create reel again/ })).toBeDisabled()
  })
})
