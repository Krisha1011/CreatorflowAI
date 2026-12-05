import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '@/app/auth'
import { AmbientBackground, LogoMark } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSidebarClosed } from '@/lib/sidebar'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'

function FullPageSpinner() {
  return (
    <div role="status" aria-label="Loading" className="grid min-h-screen place-items-center">
      <AmbientBackground />
      <div className="relative grid place-items-center gap-4">
        <LogoMark className="size-12 animate-pulse" />
        <span className="size-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    </div>
  )
}

/** Auth guard + app chrome. Anonymous users are sent to /login with a return path. */
export function AppLayout() {
  const { status } = useAuth()
  const location = useLocation()
  const [closed] = useSidebarClosed()

  if (status === 'loading') return <FullPageSpinner />
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }

  return (
    <div className="min-h-screen">
      <AmbientBackground />
      <a
        href="#main"
        className="sr-only z-50 rounded-sm bg-primary px-3 py-2 text-on-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Sidebar />
      <div
        className={cn(
          'relative z-[1] ml-16 transition-[margin] duration-300 ease-out-soft',
          closed ? 'min-[650px]:ml-[96px]' : 'min-[650px]:ml-[239px] min-[950px]:ml-[264px]',
        )}
      >
        <TopBar />
        <main
          id="main"
          className="mx-auto max-w-[1320px] px-4 pt-5 pb-16 min-[650px]:px-6 min-[650px]:pt-7 min-[950px]:px-8"
        >
          <div key={location.pathname} className="animate-rise">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}

/** Wrapper for /login and /signup: signed-in users go to the app. */
export function PublicOnly({
  children,
  home = '/',
}: {
  children: React.ReactNode
  /** Where a signed-in person goes (new sign-ups go to onboarding). */
  home?: string
}) {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'authenticated') {
    const from = (location.state as { from?: string } | null)?.from ?? home
    return <Navigate to={from} replace />
  }
  return <>{children}</>
}
