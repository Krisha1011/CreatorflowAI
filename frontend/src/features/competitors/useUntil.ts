import { useEffect, useState } from 'react'

/** The time given, until it has passed; then null (the component re-renders then). */
export function useUntil(at: string | null | undefined) {
  const [passed, setPassed] = useState<string | null>(null)
  useEffect(() => {
    if (!at) return
    const ms = Math.min(new Date(at).getTime() - Date.now(), 2 ** 31 - 1)
    const t = setTimeout(() => setPassed(at), Math.max(ms, 0))
    return () => clearTimeout(t)
  }, [at])
  return at && passed !== at ? at : null
}
