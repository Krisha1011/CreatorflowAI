import { createBrowserRouter, Link, Navigate } from 'react-router'
import { EmptyState, PageHeader } from '@/components/ui'
import { AgentsPage } from '@/features/agents/AgentsPage'
import { RunDetailPage } from '@/features/agents/RunDetailPage'
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage'
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage'
import { LoginPage } from '@/features/auth/LoginPage'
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
import type { RouteHandle } from './layout/TopBar'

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
      icon="🧭"
      title="Page not found"
      description="That page doesn't exist or you don't have access to it."
      action={
        <Link to="/" className="text-[12px] font-bold text-violet-ink">
          Back to Overview →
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
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <OverviewPage />, handle: h('Overview') },
      { path: 'brands', element: <BrandsIndex />, handle: h('Brand Studio') },
      { path: 'brands/:id', element: <BrandStudioPage />, handle: h('Brand Studio') },
      { path: 'studio', element: <StudioPage />, handle: h('AI Content Studio') },
      { path: 'content', element: <ContentLibraryPage />, handle: h('Content Library') },
      { path: 'calendar', element: <CalendarPage />, handle: h('Content Calendar') },
      { path: 'campaigns', element: <CampaignsPage />, handle: h('Campaign Manager') },
      { path: 'campaigns/:id', element: <CampaignDetailPage />, handle: h('Campaign') },
      { path: 'approvals', element: <ApprovalsPage />, handle: h('Approvals') },
      { path: 'analytics', element: <AnalyticsPage />, handle: h('AI Analytics') },
      { path: 'agents', element: <AgentsPage />, handle: h('AI Agents') },
      { path: 'agents/runs/:id', element: <RunDetailPage />, handle: h('Agent run') },
      { path: 'settings', element: <SettingsPage />, handle: h('Settings') },
      { path: '*', element: <NotFound />, handle: h('Not found') },
    ],
  },
]

export const createRouter = () => createBrowserRouter(routes)
