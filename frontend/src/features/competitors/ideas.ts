import type { ContentIdea } from '@/lib/types'

/** What "Create post" hands the Studio: the brief form's starting values, and the idea to
 * mark used once a post is started from it. */
export interface StudioIdea {
  id: string
  title: string
  brief: string
  format: ContentIdea['format']
  product_id?: string
}

export function ideaToStudio(idea: ContentIdea): StudioIdea {
  const hook = idea.hook ? `\n\nOpen with something like: “${idea.hook}”` : ''
  return {
    id: idea.id,
    title: idea.title,
    brief: `${idea.title}. ${idea.brief}${hook}`.slice(0, 2000),
    format: idea.format,
    ...(idea.product_id ? { product_id: idea.product_id } : {}),
  }
}

/** The idea in a navigation state, if it looks like one. */
export function studioIdea(state: unknown): StudioIdea | null {
  const idea = (state as { idea?: StudioIdea } | null)?.idea
  return idea && typeof idea.id === 'string' && typeof idea.brief === 'string' ? idea : null
}
