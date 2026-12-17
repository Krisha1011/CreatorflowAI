import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '@/app/auth'
import { AmbientBackground, LogoMark } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useNarrow, useSidebarClosed } from '@/lib/sidebar'
import { BottomNav } from './BottomNav'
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
  const narrow = useNarrow()
  // A new page starts at its top (links with #section scroll there themselves).
  useEffect(() => {
    if (!location.hash) window.scrollTo(0, 0)
  }, [location.pathname, location.hash])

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
      {narrow && <BottomNav />}
      <div
        className={cn(
          // Phones: no side rail (the tab bar is at the bottom), so the page gets the full width.
          // Padding, not the header's own margin: a top margin collapsed through this box and made
          // every page 12px taller than the window (a scrollbar on short pages).
          'relative z-[1] ml-0 transition-[margin] duration-300 ease-out-soft min-[650px]:pt-3',
          closed ? 'min-[650px]:ml-[96px]' : 'min-[650px]:ml-[224px] min-[950px]:ml-[240px]',
        )}
      >
        <TopBar />
        <main
          id="main"
          className="px-3 pt-3 pb-28 min-[650px]:px-5 min-[650px]:pt-4 min-[650px]:pb-8 min-[950px]:px-6"
        >
          <div key={location.pathname} className="mx-auto max-w-[1680px] animate-rise">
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
