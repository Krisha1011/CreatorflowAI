import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/mocks/server'
import { API, guarded } from '@/mocks/utils'
import { renderRoute, signInAsDemo } from '@/test/utils'
import { clip, editFor, makeReel } from './reels.fixtures'
import type { AIPlan, AIReelSettings, Reel, ScriptPatch } from './types'

const SETTINGS: AIReelSettings = {
  enabled: true,
  stock_videos: false,
  max_photos: 2,
  monthly_limit: 10,
  used_this_month: 2,
  voices: [
    { id: 'female_clear', label: 'Female, clear' },
    { id: 'male_calm', label: 'Male, calm' },
  ],
  languages: [
    { id: 'en', label: 'English' },
    { id: 'hi', label: 'Hindi' },
  ],
  styles: [
    { id: 'bold', label: 'Bold' },
    { id: 'clean', label: 'Clean' },
  ],
  lengths: [15, 30, 60],
}

function plan(extra: Partial<AIPlan> = {}): AIPlan {
  return {
    prompt: 'Launch reel for our mango pickle',
    link: null,
    photos: [],
    seconds: 30,
    voice: 'female_clear',
    language: 'en',
    style: 'bold',
    script_status: 'ready',
    script_error: null,
    page_title: null,
    page_error: null,
    title: 'Mango pickle launch',
    hook: "Grandma's recipe is back",
    scenes: [
      {
        id: 'sc1',
        say: 'Remember summer at grandma’s?',
        say_roman: '',
        on_screen: '',
        visual: 'a jar on a table',
        search: 'pickle jar',
        product: true,
        source: null,
      },
      {
        id: 'sc2',
        say: 'Order yours today.',
        say_roman: '',
        on_screen: 'Link in bio',
        visual: 'a parcel',
        search: 'parcel',
        product: false,
        source: null,
      },
    ],
    caption: null,
    build_status: 'idle',
    build_step: '',
    build_progress: 0,
    build_error: null,
    cost_usd: 0,
    ...extra,
  }
}

function aiReel(extra: Partial<Reel> = {}): Reel {
  return makeReel({
    id: 'ai1',
    kind: 'ai',
    status: 'draft',
    title: 'Mango pickle launch',
    clips: [],
    ai_status: 'off',
    plan: plan(),
    ...extra,
  })
}

function aiApi(start: Reel, settings: AIReelSettings = SETTINGS) {
  const state = {
    reel: start,
    created: [] as Record<string, unknown>[],
    patches: [] as ScriptPatch[],
    builds: 0,
    swaps: [] as string[],
  }
  const handlers = [
    http.get(
      `${API}/ai-reels/settings`,
      guarded(() => HttpResponse.json(settings)),
    ),
    http.get(
      `${API}/ai-reels`,
      guarded(() => HttpResponse.json({ items: [state.reel] })),
    ),
    http.post(
      `${API}/ai-reels`,
      guarded(async ({ request }) => {
        const form = await request.formData()
        // (jsdom's FormData loses file names on the way, so only the count is kept.)
        const photos = form.getAll('photos').length
        state.created.push({ ...JSON.parse(String(form.get('data'))), photos })
        state.reel = { ...state.reel, plan: plan({ script_status: 'writing', scenes: [] }) }
        return HttpResponse.json(state.reel, { status: 201 })
      }),
    ),
    http.get(
      `${API}/reels/:id`,
      guarded(() => HttpResponse.json(state.reel)),
    ),
    http.patch(
      `${API}/ai-reels/:id/script`,
      guarded(async ({ request }) => {
        const body = (await request.json()) as ScriptPatch
        state.patches.push(body)
        state.reel = { ...state.reel, plan: { ...state.reel.plan!, hook: body.hook ?? '' } }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.post(
      `${API}/ai-reels/:id/build`,
      guarded(() => {
        state.builds += 1
        state.reel = {
          ...state.reel,
          status: 'building',
          plan: { ...state.reel.plan!, build_status: 'building', build_step: 'Scene 1 of 2' },
        }
        return HttpResponse.json(state.reel, { status: 202 })
      }),
    ),
    http.post(
      `${API}/ai-reels/:id/scenes/:scene/swap`,
      guarded(({ params }) => {
        state.swaps.push(String(params.scene))
        return HttpResponse.json(state.reel, { status: 202 })
      }),
    ),
  ]
  return { state, handlers }
}

describe('Create: AI reel', () => {
  it('stays off, and says why, until the owner turns it on', async () => {
    server.use(...aiApi(aiReel(), { ...SETTINGS, enabled: false }).handlers)
    signInAsDemo()
    renderRoute('/studio/ai-reel')
    const tabs = await screen.findByRole('navigation', { name: 'AI create' })
    expect(within(tabs).getByRole('link', { name: 'AI reel' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(await screen.findByText(/AI reels are turned off/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write the script' })).toBeDisabled()
  })

  it('starts a reel from a description and opens it', async () => {
    const api = aiApi(aiReel())
    server.use(...api.handlers)
    signInAsDemo()
    const { router } = renderRoute('/studio/ai-reel')
    await userEvent.type(
      await screen.findByLabelText('What should the reel be about?'),
      'Launch reel for our mango pickle',
    )
    const picker = screen.getByLabelText('Product photos (optional)')
    const jar = new File(['a'], 'jar.png', { type: 'image/png' })
    const side = new File(['b'], 'side.jpg', { type: 'image/jpeg' })
    const notes = new File(['c'], 'notes.pdf', { type: 'application/pdf' })
    await userEvent.upload(picker, [jar, notes, side], { applyAccept: false })
    expect(
      await screen.findByText(/notes\.pdf: pick a JPEG, PNG or WebP photo/),
    ).toBeInTheDocument()
    expect(screen.getByAltText('jar.png')).toBeInTheDocument()
    expect(screen.getByAltText('side.jpg')).toBeInTheDocument()
    // At the limit (2 here) there is no Add photo button; removing one brings it back.
    expect(screen.queryByRole('button', { name: 'Add photo' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove side.jpg' }))
    expect(screen.queryByAltText('side.jpg')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Length'), '15')
    await userEvent.selectOptions(screen.getByLabelText('Voice'), 'male_calm')
    expect(screen.getByText('2 of 10 AI reels this month')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Write the script' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/studio/ai-reel/ai1'))
    expect(api.state.created).toEqual([
      expect.objectContaining({
        prompt: 'Launch reel for our mango pickle',
        photos: 1,
        seconds: 15,
        voice: 'male_calm',
      }),
    ])
    expect(await screen.findByText('Writing your script…')).toBeInTheDocument()
  })

  it('lets the person change the script, then makes the reel', async () => {
    const photos = [{ id: 'p1', name: 'jar front', url: '/media/photo-p1' }]
    const api = aiApi(aiReel({ plan: plan({ photos }) }))
    server.use(...api.handlers)
    signInAsDemo()
    renderRoute('/studio/ai-reel/ai1')
    const hook = await screen.findByLabelText('Hook (on screen in the first seconds)')
    expect(screen.getByAltText('jar front')).toHaveAttribute('src', '/media/photo-p1')
    await userEvent.clear(hook)
    await userEvent.type(hook, 'Back by demand')
    const scenes = screen.getByRole('list', { name: 'Scenes' })
    expect(within(scenes).getAllByRole('listitem')).toHaveLength(2)
    // The first scene shows the hook, so it has no words on screen of its own.
    expect(within(scenes).getAllByLabelText('Words on screen')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Make reel' }))
    await waitFor(() => expect(api.state.builds).toBe(1))
    expect(api.state.patches[0]).toEqual(
      expect.objectContaining({
        hook: 'Back by demand',
        scenes: [
          expect.objectContaining({ id: 'sc1', product: true }),
          expect.objectContaining({ id: 'sc2', on_screen: 'Link in bio' }),
        ],
      }),
    )
    expect(await screen.findByText('Making your reel…')).toBeInTheDocument()
  })

  it('shows the made reel with each scene’s picture to swap', async () => {
    const clips = [clip('c1', 3), clip('c2', 3)]
    const made = aiReel({
      status: 'ready',
      clips,
      edit: editFor(clips),
      render_status: 'done',
      output_url: '/api/v1/media/reels/ai1/output-1?sig=x',
      content_id: 'post9',
      plan: plan({
        build_status: 'done',
        cost_usd: 0.07,
        scenes: plan().scenes.map((s, i) => ({
          ...s,
          source:
            i === 0
              ? { kind: 'ai', name: 'AI picture', page: null }
              : { kind: 'card', name: 'Plain card', page: null },
        })),
      }),
    })
    const api = aiApi(made)
    server.use(...api.handlers)
    signInAsDemo()
    renderRoute('/studio/ai-reel/ai1')
    expect(await screen.findByText(/AI spend so far about \$0\.07/)).toBeInTheDocument()
    expect(screen.getByText('AI picture')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Review, schedule or post/ })).toHaveAttribute(
      'href',
      '/content?open=post9',
    )
    expect(screen.getByRole('link', { name: /Open in the Reel editor/ })).toHaveAttribute(
      'href',
      '/studio/reel/ai1',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Swap the picture of scene 2' }))
    await waitFor(() => expect(api.state.swaps).toEqual(['sc2']))
  })
})
