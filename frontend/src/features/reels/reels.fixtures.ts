import { http, HttpResponse } from 'msw'
import { API, guarded } from '@/mocks/utils'
import type { Clip, EditList, Reel, ReelPatch } from './types'

/** Test data for the reel editor (a fictional bakery, "Crumb & Co"). */
export function clip(id: string, duration: number, extra: Partial<Clip> = {}): Clip {
  return {
    id,
    name: `${id}.mp4`,
    size: 20_000_000,
    duration,
    fps: 30,
    width: 1080,
    height: 1920,
    hdr: false,
    has_audio: true,
    ready: true,
    thumbs: 4,
    preview_url: `/media/${id}-preview.mp4`,
    thumb_urls: [0, 1, 2, 3].map((i) => `/media/${id}-thumb-${i}.jpg`),
    ...extra,
  }
}

export function editFor(clips: Clip[]): EditList {
  return {
    version: 1,
    segments: clips.map((c, i) => ({
      id: `seg${i + 1}`,
      clip_id: c.id,
      start: 0,
      end: c.duration,
      speed: 1,
    })),
    adjust: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, sharpness: 0 },
    auto_enhance: false,
    look: { name: 'natural', strength: 100 },
    crop: { mode: 'fill', x: 0.5, y: 0.5, zoom: 1 },
    hook: {
      on: true,
      text: '',
      y: 0.2,
      seconds: 3,
      font: 'clean',
      style: 'box',
      color: '#ffffff',
      size: 'm',
      anim: 'fade',
    },
    cutaways: [],
    texts: [],
    subtitles: {
      on: false,
      text: '',
      y: 0.78,
      font: 'clean',
      style: 'box',
      color: '#ffffff',
      size: 's',
      anim: 'none',
      shift: 0,
      lines: [],
    },
    audio: { volume: 100, clean_voice: false, duck: true },
    music: { on: false, start: 0, volume: 40, fade_in: true, fade_out: true },
    voiceovers: [],
    cover_time: null,
  }
}

export function makeReel(extra: Partial<Reel> = {}): Reel {
  const clips = [clip('c1', 6), clip('c2', 4)]
  return {
    id: 'reel1',
    brand_id: 'b_violet',
    content_id: null,
    title: 'Sourdough morning',
    use_documents: true,
    status: 'ready',
    error: null,
    clips,
    edit: editFor(clips),
    ai_status: 'done',
    ai: {
      hooks: ['Watch this crust crackle', 'Our 5am secret', 'Bread worth waking up for'],
      caption: {
        hook: 'Fresh from the oven at Crumb & Co',
        body: 'Every loaf is shaped by hand before sunrise.',
        cta: 'Come by before 10.',
        hashtags: ['#sourdough', '#bakery'],
        alt_text: null,
      },
      best_moments: [{ clip_id: 'c1', start: 1, end: 3, why: 'the crust cracks' }],
      cover: { clip_id: 'c1', time: 2 },
      has_speech: false,
    },
    ai_error: null,
    subs_status: 'idle',
    subs_error: null,
    render_status: 'idle',
    render_progress: 0,
    render_error: null,
    output_url: null,
    cover_url: null,
    duration: null,
    rendered_at: null,
    raw_deleted: false,
    music: null,
    voices: [],
    created_at: '2026-11-24T05:00:00Z',
    updated_at: '2026-11-24T05:00:00Z',
    ...extra,
  }
}

/** A tiny in-memory reels API: the requests it got, and the reel as it stands. */
export function reelsApi(start: Reel = makeReel()) {
  const state = {
    reel: start,
    patches: [] as ReelPatch[],
    uploads: [] as string[],
    created: [] as { use_documents?: boolean }[],
    renders: 0,
    rewrites: 0,
    subtitles: 0,
    starts: 0,
    songs: [] as string[],
    recordings: [] as string[],
  }
  const handlers = [
    // The upload uses XMLHttpRequest, which asks first (CORS preflight) in jsdom.
    http.options(
      `${API}/reels/*`,
      ({ request }) =>
        new HttpResponse(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': request.headers.get('Origin') ?? '*',
            'Access-Control-Allow-Methods': 'POST',
            'Access-Control-Allow-Headers':
              request.headers.get('Access-Control-Request-Headers') ?? '*',
            'Access-Control-Allow-Credentials': 'true',
          },
        }),
    ),
    http.get(
      `${API}/reels`,
      guarded(() => HttpResponse.json({ items: [state.reel] })),
    ),
    http.post(
      `${API}/reels`,
      guarded(async ({ request }) => {
        const body = (await request.json()) as { use_documents?: boolean }
        state.created.push(body)
        state.reel = {
          ...state.reel,
          status: 'uploading',
          clips: [],
          use_documents: body.use_documents ?? true,
        }
        return HttpResponse.json(state.reel, { status: 201 })
      }),
    ),
    http.get(
      `${API}/reels/:id`,
      guarded(() => HttpResponse.json(state.reel)),
    ),
    http.post(
      `${API}/reels/:id/clips`,
      guarded(async ({ request }) => {
        const file = (await request.formData()).get('file') as File
        state.uploads.push(file.name)
        // While editing, a new clip waits for its preview (the worker makes it).
        const added = clip(file.name, 5, { ready: state.reel.status !== 'ready' })
        state.reel = { ...state.reel, clips: [...state.reel.clips, added] }
        return HttpResponse.json(state.reel, {
          status: 201,
          headers: {
            'Access-Control-Allow-Origin': request.headers.get('Origin') ?? '*',
            'Access-Control-Allow-Credentials': 'true',
          },
        })
      }),
    ),
    http.post(
      `${API}/reels/:id/music`,
      guarded(async ({ request }) => {
        const file = (await request.formData()).get('file') as File
        state.songs.push(file.name)
        state.reel = {
          ...state.reel,
          music: { id: 'song1', name: file.name, duration: 95, url: '/media/song1.mp3' },
        }
        return HttpResponse.json(state.reel, {
          headers: {
            'Access-Control-Allow-Origin': request.headers.get('Origin') ?? '*',
            'Access-Control-Allow-Credentials': 'true',
          },
        })
      }),
    ),
    http.post(
      `${API}/reels/:id/voices`,
      guarded(async ({ request }) => {
        const file = (await request.formData()).get('file') as File
        state.recordings.push(file.name)
        const id = `voice${state.recordings.length}`
        const voice = { id, name: file.name, duration: 4, url: `/media/${id}.m4a` }
        state.reel = { ...state.reel, voices: [...state.reel.voices, voice] }
        return HttpResponse.json(state.reel, {
          status: 201,
          headers: {
            'Access-Control-Allow-Origin': request.headers.get('Origin') ?? '*',
            'Access-Control-Allow-Credentials': 'true',
          },
        })
      }),
    ),
    http.delete(
      `${API}/reels/:id/voices/:voice`,
      guarded(({ params }) => {
        const gone = String(params.voice)
        state.reel = {
          ...state.reel,
          voices: state.reel.voices.filter((v) => v.id !== gone),
          edit: {
            ...state.reel.edit,
            voiceovers: state.reel.edit.voiceovers.filter((v) => v.id !== gone),
          },
        }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.delete(
      `${API}/reels/:id/music`,
      guarded(() => {
        state.reel = {
          ...state.reel,
          music: null,
          edit: { ...state.reel.edit, music: { ...state.reel.edit.music, on: false } },
        }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.post(
      `${API}/reels/:id/start`,
      guarded(() => {
        state.starts++
        // While editing the reel stays open; the new clips get ready in the background.
        if (state.reel.status !== 'ready') state.reel = { ...state.reel, status: 'preparing' }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.patch(
      `${API}/reels/:id`,
      guarded(async ({ request }) => {
        const body = (await request.json()) as ReelPatch
        state.patches.push(body)
        if (body.edit) state.reel = { ...state.reel, edit: body.edit }
        if (body.use_documents !== undefined) {
          state.reel = { ...state.reel, use_documents: body.use_documents }
        }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.post(
      `${API}/reels/:id/ai`,
      guarded(() => {
        state.rewrites++
        state.reel = { ...state.reel, ai_status: 'waiting' }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.post(
      `${API}/reels/:id/subtitles`,
      guarded(() => {
        state.subtitles++
        state.reel = { ...state.reel, subs_status: 'running', subs_error: null }
        return HttpResponse.json(state.reel)
      }),
    ),
    http.post(
      `${API}/reels/:id/render`,
      guarded(() => {
        state.renders++
        state.reel = { ...state.reel, render_status: 'queued', render_progress: 0 }
        return HttpResponse.json(state.reel)
      }),
    ),
  ]
  return { state, handlers }
}
