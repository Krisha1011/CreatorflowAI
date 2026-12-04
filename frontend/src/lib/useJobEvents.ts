import { useEffect, useState } from 'react'
import { streamEvents } from './api'
import type { JobEvent } from './types'

export interface JobStream {
  events: JobEvent[]
  /** The final `done` event, when the job finished. */
  done: JobEvent | null
  error: Error | null
  running: boolean
}

interface Tracked {
  jobId: string
  generation: number
  events: JobEvent[]
  done: JobEvent | null
  error: Error | null
  finished: boolean
}

const IDLE: JobStream = { events: [], done: null, error: null, running: false }

/**
 * Subscribe to /workflows/runs/{id}/events (Server-Sent Events) for live agent progress.
 * Pass null to stay idle. The stream is aborted on unmount or when jobId changes; bump
 * `generation` to reconnect to the same run (e.g. after a paused run resumes).
 */
export function useJobEvents(jobId: string | null, generation = 0): JobStream {
  const [tracked, setTracked] = useState<Tracked | null>(null)

  useEffect(() => {
    if (!jobId) return
    const ctrl = new AbortController()
    const update = (fn: (t: Tracked) => Tracked) =>
      setTracked((prev) =>
        fn(
          prev?.jobId === jobId && prev.generation === generation
            ? prev
            : { jobId, generation, events: [], done: null, error: null, finished: false },
        ),
      )
    streamEvents(
      `/workflows/runs/${jobId}/events`,
      (e) =>
        update((t) => ({
          ...t,
          events: [...t.events, e],
          done: e.status === 'done' ? e : t.done,
        })),
      ctrl.signal,
    )
      .then(() => update((t) => ({ ...t, finished: true })))
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return
        update((t) => ({
          ...t,
          finished: true,
          error: err instanceof Error ? err : new Error('Stream failed'),
        }))
      })
    return () => ctrl.abort()
  }, [jobId, generation])

  if (!jobId) return IDLE
  if (tracked?.jobId !== jobId) return { ...IDLE, running: true }
  return {
    events: tracked.events,
    done: tracked.done,
    error: tracked.error,
    running: !tracked.finished,
  }
}
