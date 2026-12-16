import type { ContentIdea } from '@/lib/types'

/** What "Create draft" hands the Studio: the brief form's starting values, and the idea to
 * mark used once a post is started from it ('' for a draft that isn't from a saved idea). */
export interface StudioIdea {
  id: string
  title: string
  brief: string
  // Reel ideas go to the reel page instead: the Studio writes photos and carousels.
  format: Exclude<ContentIdea['format'], 'reel'>
  product_id?: string
}

/** `caption`: the words to start from, as the user edited them on the Compare page; `look`:
 * how the picture looks (words on it, stickers, colours), in words. */
export function ideaToStudio(idea: ContentIdea, caption?: string, look?: string): StudioIdea {
  const hook = idea.hook ? `\n\nOpen with something like: “${idea.hook}”` : ''
  const words = caption?.trim() ? `\n\nCaption to start from: “${caption.trim()}”` : ''
  const style = look?.trim() ? `\n\n${look.trim()}` : ''
  return {
    id: idea.id,
    title: idea.title,
    brief: `${idea.title}. ${idea.brief}${hook}${words}${style}`.slice(0, 2000),
    format: idea.format === 'reel' ? 'social_caption' : idea.format,
    ...(idea.product_id ? { product_id: idea.product_id } : {}),
  }
}

/** The idea in a navigation state, if it looks like one. */
export function studioIdea(state: unknown): StudioIdea | null {
  const idea = (state as { idea?: StudioIdea } | null)?.idea
  return idea && typeof idea.id === 'string' && typeof idea.brief === 'string' ? idea : null
}
