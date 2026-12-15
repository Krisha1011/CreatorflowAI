/** Reel editor API shapes (backend: app/modules/reels/schemas.py, app/video/edit.py). */

export type Speed = 0.5 | 1 | 1.5 | 2
export const SPEEDS: Speed[] = [0.5, 1, 1.5, 2]

export type LookName = 'natural' | 'warm' | 'cool' | 'vivid' | 'pastel' | 'bw' | 'film'

export interface Segment {
  id: string
  clip_id: string
  /** Seconds into the clip. */
  start: number
  end: number
  speed: Speed
}

export interface Adjust {
  brightness: number
  contrast: number
  saturation: number
  warmth: number
  sharpness: number
}

export type HookFont =
  'clean' | 'marker' | 'brush' | 'scribble' | 'doodle' | 'comic' | 'bold' | 'tall' | 'script'
export type HookStyle = 'box' | 'pop' | 'outline' | 'shadow' | 'neon' | 'plain'
export type HookAnim = 'none' | 'fade' | 'slide' | 'bounce'
export type HookSize = 's' | 'm' | 'l'

export interface HookSettings {
  on: boolean
  text: string
  /** Centre of the text, 0 (top) to 1 (bottom). */
  y: number
  seconds: number
  font: HookFont
  style: HookStyle
  /** #rrggbb */
  color: string
  size: HookSize
  anim: HookAnim
}

export interface EditList {
  version: 1
  segments: Segment[]
  adjust: Adjust
  auto_enhance: boolean
  look: { name: LookName; strength: number }
  crop: { mode: 'fill' | 'fit'; x: number; y: number; zoom: number }
  hook: HookSettings
  audio: { volume: number; clean_voice: boolean }
  /** Seconds into the finished reel. */
  cover_time: number | null
}

export interface Clip {
  id: string
  name: string
  size: number
  duration: number
  fps: number
  width: number
  height: number
  hdr: boolean
  has_audio: boolean
  ready: boolean
  thumbs: number
  preview_url: string | null
  thumb_urls: string[]
}

export interface Caption {
  hook: string
  body: string
  cta: string
  hashtags: string[]
  alt_text: string | null
}

export interface BestMoment {
  clip_id: string
  start: number
  end: number
  why: string
}

export interface ReelAI {
  hooks: string[]
  caption: Caption
  best_moments: BestMoment[]
  cover: { clip_id: string; time: number } | null
  has_speech: boolean
}

export type RenderStatus = 'idle' | 'queued' | 'rendering' | 'done' | 'failed'

export interface Reel {
  id: string
  brand_id: string
  content_id: string | null
  title: string
  /** Off: the AI writes from the brand profile only, without the uploaded files. */
  use_documents: boolean
  status: 'uploading' | 'preparing' | 'ready' | 'failed'
  error: string | null
  clips: Clip[]
  edit: EditList
  ai_status: 'waiting' | 'running' | 'done' | 'failed' | 'off'
  ai: ReelAI
  ai_error: string | null
  render_status: RenderStatus
  render_progress: number
  render_error: string | null
  output_url: string | null
  cover_url: string | null
  duration: number | null
  rendered_at: string | null
  raw_deleted: boolean
  created_at: string
  updated_at: string
}

export interface ReelPatch {
  title?: string
  use_documents?: boolean
  edit?: EditList
  caption?: Caption
}
