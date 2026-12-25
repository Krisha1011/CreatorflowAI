import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { api, ApiError, configureApiSession } from '@/lib/api'
import type { LoginResponse, Me, SignupRequest, WorkspaceSummary } from '@/lib/types'
import { useWorkspaceStore } from './workspace'

const REFRESH_KEY = 'cf-refresh'

function readRefresh(): string | null {
  try {
    return localStorage.getItem(REFRESH_KEY)
  } catch {
    return null
  }
}

function writeRefresh(token: string | null) {
  try {
    if (token) localStorage.setItem(REFRESH_KEY, token)
    else localStorage.removeItem(REFRESH_KEY)
  } catch {
    /* storage unavailable: session lasts for this tab only */
  }
}

/** Waits between refresh retries: about a minute in all, past a rate-limit window. */
const RETRY_WAITS_MS = [1000, 3000, 8000, 20000, 30000]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Rate limit, server error or no connection: worth retrying. 400/401/403 are final. */
function isTransient(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true
  return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500
}

type Status = 'loading' | 'authenticated' | 'anonymous'

interface AuthContextValue {
  status: Status
  me: Me | null
  login: (email: string, password: string) => Promise<void>
  /** Creates an account; with invite_token it joins that workspace instead of making one. */
  signup: (input: SignupRequest) => Promise<void>
  /** Signed-in user accepts an invite link; switches to the joined workspace. */
  acceptInvite: (token: string) => Promise<WorkspaceSummary>
  logout: () => Promise<void>
  /** Deletes the account and the workspaces only it owns, then signs out. */
  deleteAccount: (password: string) => Promise<void>
  reloadMe: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Access token lives in memory only; the refresh token is kept in localStorage
 * for the mock phase (Phase 2/9 moves it to an HttpOnly cookie).
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const accessRef = useRef<string | null>(null)
  const refreshing = useRef<Promise<string | null> | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [me, setMe] = useState<Me | null>(null)

  const signOutLocal = useCallback(() => {
    accessRef.current = null
    writeRefresh(null)
    setMe(null)
    setStatus('anonymous')
    qc.clear()
  }, [qc])

  const refresh = useCallback(async (): Promise<string | null> => {
    // De-duplicate concurrent refreshes (several 401s at once).
    refreshing.current ??= (async () => {
      try {
        for (let attempt = 0; ; attempt++) {
          const token = readRefresh()
          if (!token) return null
          try {
            const res = await api.post<LoginResponse>('/auth/refresh', { refresh_token: token })
            accessRef.current = res.access_token
            writeRefresh(res.refresh_token)
            return res.access_token
          } catch (err) {
            // Only a rejected token ends the session. Rate limits, a dropped connection or
            // a restarting server are passing trouble: wait and try again, keep the token.
            if (!isTransient(err)) {
              signOutLocal()
              return null
            }
            if (attempt >= RETRY_WAITS_MS.length) return null
            await sleep(RETRY_WAITS_MS[attempt])
          }
        }
      } finally {
        refreshing.current = null
      }
    })()
    return refreshing.current
  }, [signOutLocal])

  useEffect(() => {
    configureApiSession({
      getAccessToken: () => accessRef.current,
      getWorkspaceId: () => useWorkspaceStore.getState().workspaceId,
      refresh,
    })
  }, [refresh])

  const loadMe = useCallback(async () => {
    const data = await api.get<Me>('/me')
    const ws = useWorkspaceStore.getState()
    if (!data.workspaces.some((w) => w.id === ws.workspaceId) && data.workspaces[0]) {
      ws.setWorkspace(data.workspaces[0].id)
    }
    setMe(data)
    setStatus('authenticated')
  }, [])

  // Restore a session on first load.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      configureApiSession({
        getAccessToken: () => accessRef.current,
        getWorkspaceId: () => useWorkspaceStore.getState().workspaceId,
        refresh,
      })
      const token = await refresh()
      if (cancelled) return
      if (!token) {
        setStatus('anonymous')
        return
      }
      try {
        await loadMe()
      } catch (err) {
        if (cancelled) return
        if (isTransient(err)) setStatus('anonymous')
        else signOutLocal()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [refresh, loadMe, signOutLocal])

  const accept = useCallback(
    async (res: LoginResponse) => {
      accessRef.current = res.access_token
      writeRefresh(res.refresh_token)
      await loadMe()
    },
    [loadMe],
  )

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      login: async (email, password) =>
        accept(await api.post<LoginResponse>('/auth/login', { email, password })),
      signup: async (input) => accept(await api.post<LoginResponse>('/auth/signup', input)),
      acceptInvite: async (token) => {
        const ws = await api.post<WorkspaceSummary>(`/invitations/${token}/accept`)
        useWorkspaceStore.getState().setWorkspace(ws.id)
        qc.clear()
        await loadMe()
        return ws
      },
      logout: async () => {
        await api.post('/auth/logout', { refresh_token: readRefresh() }).catch(() => undefined)
        useWorkspaceStore.getState().clear()
        signOutLocal()
      },
      deleteAccount: async (password) => {
        await api.post('/me/delete', { password })
        useWorkspaceStore.getState().clear()
        signOutLocal()
      },
      reloadMe: loadMe,
    }),
    [status, me, accept, loadMe, signOutLocal, qc],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

/** The active workspace summary (role, timezone) for the signed-in user. */
export function useActiveWorkspace() {
  const { me } = useAuth()
  const workspaceId = useWorkspaceStore((s) => s.workspaceId)
  return me?.workspaces.find((w) => w.id === workspaceId) ?? me?.workspaces[0] ?? null
}
