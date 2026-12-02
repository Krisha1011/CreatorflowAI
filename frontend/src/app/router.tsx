import { Compass } from 'lucide-react'
import { createBrowserRouter, Link, Navigate } from 'react-router'
import { EmptyState, PageHeader } from '@/components/ui'
import { AgentsPage } from '@/features/agents/AgentsPage'
import { RunDetailPage } from '@/features/agents/RunDetailPage'
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage'
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage'
import { CampaignReviewPage } from '@/features/approvals/CampaignReviewPage'
import { InvitePage } from '@/features/auth/InvitePage'
import { LoginPage } from '@/features/auth/LoginPage'
import { ChangesRequestedRoute } from '@/features/changes/ChangesRequestedPage'
import { ContentLibraryPage } from '@/features/library/ContentLibraryPage'
import { SignupPage } from '@/features/auth/SignupPage'
import { BrandStudioPage } from '@/features/brand/BrandStudioPage'
import { CalendarPage } from '@/features/calendar/CalendarPage'
import { CampaignDetailPage } from '@/features/campaigns/CampaignDetailPage'
import { CampaignsPage } from '@/features/campaigns/CampaignsPage'
import { OverviewPage } from '@/features/overview/OverviewPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { StudioPage } from '@/features/studio/StudioPage'
import { useActiveBrand } from '@/lib/queries'
import { AppLayout, PublicOnly } from './layout/AppLayout'
import { RoleGate } from './layout/RoleGate'
import type { RouteHandle } from './layout/TopBar'
import { Arrow } from '@/components/ui/Arrow'

/** /brands → the active brand's studio. */
function BrandsIndex() {
  const { brand, isPending } = useActiveBrand()
  if (isPending) return null
  if (!brand) {
    return (
      <>
        <PageHeader title="Brand Studio" />
        <EmptyState
          title="No brand in this workspace yet"
          description="Brands appear here once created."
        />
      </>
    )
  }
  return <Navigate to={`/brands/${brand.id}`} replace />
}

function NotFound() {
  return (
    <EmptyState
      icon={<Compass />}
      title="Page not found"
      description="That page doesn't exist or you don't have access to it."
      action={
        <Link to="/" className="text-[13px] font-bold text-primary-ink">
          Back to Overview <Arrow />
        </Link>
      }
    />
  )
}

const h = (crumb: string): RouteHandle => ({ crumb })

export const routes = [
  {
    path: '/login',
    element: (
      <PublicOnly>
        <LoginPage />
      </PublicOnly>
    ),
  },
  {
    path: '/signup',
    element: (
      <PublicOnly>
        <SignupPage />
      </PublicOnly>
    ),
  },
  // Works signed in or out: shows the invite, then sign up / log in / accept.
  { path: '/invite/:token', element: <InvitePage /> },
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <OverviewPage />, handle: h('Overview') },
      {
        path: 'brands',
        element: (
          <RoleGate area="brand">
            <BrandsIndex />
          </RoleGate>
        ),
        handle: h('Brand Studio'),
      },
      {
        path: 'brands/:id',
        element: (
          <RoleGate area="brand">
            <BrandStudioPage />
          </RoleGate>
        ),
        handle: h('Brand Studio'),
      },
      {
        path: 'studio',
        element: (
          <RoleGate area="studio">
            <StudioPage />
          </RoleGate>
        ),
        handle: h('AI Content Studio'),
      },
      { path: 'content', element: <ContentLibraryPage />, handle: h('Content Library') },
      {
        path: 'changes',
        element: <ChangesRequestedRoute />,
        handle: h('Changes requested'),
      },
      { path: 'calendar', element: <CalendarPage />, handle: h('Content Calendar') },
      {
        path: 'campaigns',
        element: (
          <RoleGate area="campaigns">
            <CampaignsPage />
          </RoleGate>
        ),
        handle: h('Campaign Manager'),
      },
      {
        path: 'campaigns/:id',
        element: (
          <RoleGate area="campaigns">
            <CampaignDetailPage />
          </RoleGate>
        ),
        handle: h('Campaign'),
      },
      {
        path: 'approvals',
        element: (
          <RoleGate area="approvals">
            <ApprovalsPage />
          </RoleGate>
        ),
        handle: h('Approvals'),
      },
      {
        path: 'approvals/campaigns/:id',
        element: (
          <RoleGate area="approvals">
            <CampaignReviewPage />
          </RoleGate>
        ),
        handle: h('Campaign review'),
      },
      { path: 'analytics', element: <AnalyticsPage />, handle: h('AI Analytics') },
      {
        path: 'agents',
        element: (
          <RoleGate area="agents">
            <AgentsPage />
          </RoleGate>
        ),
        handle: h('Activity logs'),
      },
      {
        // Reviewers open runs from Approvals to approve them, so no role gate here.
        path: 'agents/runs/:id',
        element: <RunDetailPage />,
        handle: h('Agent run'),
      },
      { path: 'settings', element: <SettingsPage />, handle: h('Settings') },
      { path: '*', element: <NotFound />, handle: h('Not found') },
    ],
  },
]

export const createRouter = () => createBrowserRouter(routes)
