import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '@/app/auth'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'

function FullPageSpinner() {
  return (
    <div role="status" aria-label="Loading" className="grid min-h-screen place-items-center">
      <span className="size-8 animate-spin rounded-full border-3 border-violet border-t-transparent" />
    </div>
  )
}

/** Auth guard + app chrome. Anonymous users are sent to /login with a return path. */
export function AppLayout() {
  const { status } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <FullPageSpinner />
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only z-50 rounded-sm bg-violet px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="ml-[66px] min-[650px]:ml-[215px] min-[950px]:ml-[248px]">
        <TopBar />
        <main
          id="main"
          className="mx-auto max-w-[1360px] px-[13px] pt-5 pb-14 min-[650px]:px-8 min-[650px]:pt-[29px]"
        >
          <div key={location.pathname} className="animate-fade">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}

/** Wrapper for /login and /signup: signed-in users go to the app. */
export function PublicOnly({ children }: { children: React.ReactNode }) {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'authenticated') {
    const from = (location.state as { from?: string } | null)?.from ?? '/'
    return <Navigate to={from} replace />
  }
  return <>{children}</>
}
