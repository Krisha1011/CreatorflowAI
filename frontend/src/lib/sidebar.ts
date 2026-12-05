import { useSyncExternalStore } from 'react'

/** Whether the sidebar is closed to icons only. Remembered on this device. */
const KEY = 'cf-sidebar'
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === 'closed'
  } catch {
    return false
  }
}

let closed = typeof window === 'undefined' ? false : read()

export function setSidebarClosed(next: boolean) {
  closed = next
  try {
    if (next) localStorage.setItem(KEY, 'closed')
    else localStorage.removeItem(KEY)
  } catch {
    // Blocked storage: it still applies for this visit.
  }
  listeners.forEach((l) => l())
}

export function useSidebarClosed(): [boolean, (next: boolean) => void] {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => closed,
    () => false,
  )
  return [value, setSidebarClosed]
}

/** Small screens always get the icon rail (there's no room for labels). */
const NARROW = '(max-width: 649px)'

export function useNarrow(): boolean {
  return useSyncExternalStore(
    (l) => {
      const mq = window.matchMedia?.(NARROW)
      mq?.addEventListener?.('change', l)
      return () => mq?.removeEventListener?.('change', l)
    },
    () => !!window.matchMedia?.(NARROW).matches,
    () => false,
  )
}
