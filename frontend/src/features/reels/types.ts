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
  /** How this piece comes in after the one before (none on the first piece). */
  transition?: Transition
}

/**
 * How a piece comes in after the one before. wipe_left: the edge moves to the left, so the
 * new piece shows from the right (as ffmpeg's xfade wipeleft, which makes the finished
 * reel). zoom_in: the piece before zooms into its centre, then dissolves into the new one;
 * zoom_out: the same backwards, the new piece settling from close up. dissolve: the piece
 * before fades into the new one; fade_black: through black; slide_left: the new piece
 * pushes the one before out to the left (xfade's fade, fadeblack and slideleft).
 */
export type Transition =
  | 'none'
  | 'wipe_left'
  | 'wipe_right'
  | 'wipe_up'
  | 'wipe_down'
  | 'zoom_in'
  | 'zoom_out'
  | 'dissolve'
  | 'fade_black'
  | 'slide_left'
  | 'slide_right'
  | 'slide_up'
  | 'slide_down'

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

/** How words over the video look: the hook and the timed text (backend: edit.TextLook). */
export interface TextLook {
  text: string
  /** Centre of the text, 0 (top) to 1 (bottom). */
  y: number
  font: HookFont
  style: HookStyle
  /** #rrggbb */
  color: string
  size: HookSize
  anim: HookAnim
}

export interface HookSettings extends TextLook {
  on: boolean
  seconds: number
}

/** Words shown from `at` (seconds into the reel) for `length` seconds. */
export interface TextItem extends TextLook {
  id: string
  at: number
  length: number
}

/**
 * Another clip shown over the main video from `at` for `length` seconds, from `start`
 * seconds into that clip. Its own sound is left out: the main sound carries on.
 */
export interface Cutaway {
  id: string
  clip_id: string
  start: number
  at: number
  length: number
}

/**
 * One subtitle line: what is said from `start` to `end` seconds into a clip. Kept in clip
 * time, so trims, reordering and speed keep it in step with the voice.
 */
export interface SubLine {
  id: string
  clip_id: string
  start: number
  end: number
  text: string
}

/** The words people say, shown while they say them (backend: edit.Subtitles). */
export interface Subtitles extends TextLook {
  on: boolean
  /** Moves every line earlier (-) or later (+), in seconds (-2..2). */
  shift: number
  lines: SubLine[]
}

/**
 * Background music: the reel's uploaded song (Reel.music), played from `start` seconds
 * into it (looped if the reel is longer), at `volume` %, faded in over the first second
 * and out over the last two (backend: edit.Music).
 */
export interface Music {
  on: boolean
  start: number
  volume: number
  fade_in: boolean
  fade_out: boolean
}

export const MUSIC_FADE_IN = 1
export const MUSIC_FADE_OUT = 2

/** A recorded voice laid over the reel from `at` seconds (backend: edit.Voiceover). */
export interface Voiceover {
  /** The recording's id (Reel.voices). */
  id: string
  at: number
  /** % (100 = as recorded, up to 200). */
  volume: number
}

/** While a voiceover speaks, the clips' sound and the music drop to this. */
export const DUCK_LEVEL = 0.3

/** A recording itself. */
export interface VoiceFile {
  id: string
  name: string
  duration: number
  url: string
}

/** The uploaded song itself. */
export interface MusicFile {
  id: string
  name: string
  duration: number
  url: string
}

export interface EditList {
  version: 1
  segments: Segment[]
  adjust: Adjust
  auto_enhance: boolean
  look: { name: LookName; strength: number }
  crop: { mode: 'fill' | 'fit'; x: number; y: number; zoom: number }
  hook: HookSettings
  cutaways: Cutaway[]
  texts: TextItem[]
  subtitles: Subtitles
  /** duck: lower the clips' sound and the music while a voiceover speaks. */
  audio: { volume: number; clean_voice: boolean; duck: boolean }
  music: Music
  voiceovers: Voiceover[]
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
  /** AI reels: draft (the script), building (scenes and voice), then ready like any reel. */
  status: 'uploading' | 'preparing' | 'ready' | 'failed' | 'draft' | 'building'
  error: string | null
  /** upload: made from the person's own clips; ai: made by the AI reel maker. */
  kind?: 'upload' | 'ai'
  plan?: AIPlan | null
  clips: Clip[]
  edit: EditList
  ai_status: 'waiting' | 'running' | 'done' | 'failed' | 'off'
  ai: ReelAI
  ai_error: string | null
  /** Making subtitles, when the person asks for them. */
  subs_status: 'idle' | 'running' | 'done' | 'failed'
  subs_error: string | null
  render_status: RenderStatus
  render_progress: number
  render_error: string | null
  output_url: string | null
  cover_url: string | null
  duration: number | null
  rendered_at: string | null
  raw_deleted: boolean
  /** The background song, once one is uploaded. */
  music: MusicFile | null
  /** Recorded voiceovers (where each plays: edit.voiceovers). */
  voices: VoiceFile[]
  created_at: string
  updated_at: string
}

export interface ReelPatch {
  title?: string
  use_documents?: boolean
  edit?: EditList
  caption?: Caption
}

/** Where an AI reel scene's picture came from. */
export interface SceneSource {
  kind: 'photo' | 'product' | 'page' | 'stock' | 'ai' | 'card'
  name: string
  page: string | null
}

/** One scene of an AI reel's script (backend: schemas.SceneRead). */
export interface AIScene {
  id: string
  /** What the AI voice says. */
  say: string
  /** Hindi reels: the same words in Roman letters (used for subtitles). */
  say_roman: string
  /** A few words on screen (not on the first scene: the hook shows there). */
  on_screen: string
  /** What the scene shows (for an AI picture). */
  visual: string
  /** Words to find a stock video. */
  search: string
  /** Show the brand's own product photo. */
  product: boolean
  source: SceneSource | null
}

export type AIVoice = 'female_clear' | 'female_light' | 'male_upbeat' | 'male_calm'
export type AILanguage = 'en' | 'hi' | 'hinglish'
export type AIStyle = 'bold' | 'clean' | 'playful'

/** An AI reel: what was asked for, its script and how far making it has got. */
/** A product photo uploaded with an AI reel (url: a small copy). */
export interface AIPhoto {
  id: string
  name: string
  url: string
}

export interface AIPlan {
  prompt: string
  link: string | null
  photos: AIPhoto[]
  seconds: number
  voice: AIVoice
  language: AILanguage
  style: AIStyle
  script_status: 'writing' | 'ready' | 'failed'
  script_error: string | null
  page_title: string | null
  page_error: string | null
  title: string
  hook: string
  scenes: AIScene[]
  caption: Caption | null
  build_status: 'idle' | 'building' | 'done' | 'failed'
  build_step: string
  build_progress: number
  build_error: string | null
  cost_usd: number
}

export interface Choice {
  id: string
  label: string
}

export interface AIReelSettings {
  enabled: boolean
  stock_videos: boolean
  max_photos: number
  monthly_limit: number
  used_this_month: number
  voices: Choice[]
  languages: Choice[]
  styles: Choice[]
  lengths: number[]
}

export interface AIReelCreate {
  brand_id: string
  prompt: string
  link?: string | null
  seconds: number
  voice: AIVoice
  language: AILanguage
  style: AIStyle
  use_documents: boolean
}

export interface SceneIn {
  id?: string | null
  say: string
  say_roman?: string
  on_screen?: string
  visual?: string
  search?: string
  product?: boolean
}

export interface ScriptPatch {
  title?: string
  hook?: string
  scenes?: SceneIn[]
  caption?: Caption
  voice?: AIVoice
  style?: AIStyle
}
