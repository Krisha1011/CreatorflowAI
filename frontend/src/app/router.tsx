import { Compass } from 'lucide-react'
import { createBrowserRouter, Link, Navigate, useLocation } from 'react-router'
import { EmptyState, PageHeader } from '@/components/ui'
import { AgentsPage } from '@/features/agents/AgentsPage'
import { RunDetailPage } from '@/features/agents/RunDetailPage'
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage'
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage'
import { CampaignReviewPage } from '@/features/approvals/CampaignReviewPage'
import { InvitePage } from '@/features/auth/InvitePage'
import { LoginPage } from '@/features/auth/LoginPage'
import { ForgotPasswordPage, ResetPasswordPage } from '@/features/auth/PasswordResetPages'
import { ContentLibraryPage } from '@/features/library/ContentLibraryPage'
import { SignupPage } from '@/features/auth/SignupPage'
import { BrandStudioPage } from '@/features/brand/BrandStudioPage'
import { CalendarPage } from '@/features/calendar/CalendarPage'
import { CampaignDetailPage } from '@/features/campaigns/CampaignDetailPage'
import { CampaignsPage } from '@/features/campaigns/CampaignsPage'
import { ComparePage } from '@/features/competitors/ComparePage'
import { CompetitorsPage } from '@/features/competitors/CompetitorsPage'
import { DataDeletionPage, PrivacyPage, TermsPage } from '@/features/legal/LegalPages'
import { OnboardingPage } from '@/features/onboarding/OnboardingPage'
import { OverviewPage } from '@/features/overview/OverviewPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { StudioPage } from '@/features/studio/StudioPage'
import { AIReelPage, AIReelStartPage } from '@/features/reels/AIReelPages'
import { ReelEditPage, ReelStartPage } from '@/features/reels/ReelPages'
import { useActiveWorkspace } from '@/app/auth'
import { useActiveBrand } from '@/lib/queries'
import { AppLayout, PublicOnly } from './layout/AppLayout'
import { RoleGate } from './layout/RoleGate'
import type { RouteHandle } from './layout/TopBar'
import { Arrow } from '@/components/ui/Arrow'

/** /brands → the active brand's studio. */
function BrandsIndex() {
  const { brand, isPending } = useActiveBrand()
  const { search } = useLocation()
  if (isPending) return null
  if (!brand) {
    return (
      <>
        <PageHeader title="Brand" />
        <EmptyState
          title="No brand in this workspace yet"
          description="Brands appear here once created."
        />
      </>
    )
  }
  // Keep ?tab=… so links like /brands?tab=knowledge land on the right section.
  return <Navigate to={`/brands/${brand.id}${search}`} replace />
}

/** Reviewers have a page for reviewing; owners review from Content → To review. */
function ApprovalsRoute() {
  const ws = useActiveWorkspace()
  // Wait for the role: owners review inside Content, so don't flash this page first.
  if (!ws) return null
  if (ws.role === 'owner') return <Navigate to="/content?tab=review" replace />
  return (
    <RoleGate area="approvals">
      <ApprovalsPage />
    </RoleGate>
  )
}

function NotFound() {
  return (
    <EmptyState
      icon={<Compass />}
      title="Page not found"
      description="That page doesn't exist or you don't have access to it."
      action={
        <Link to="/" className="text-[13px] font-bold text-primary-ink">
          Back to Home <Arrow />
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
      <PublicOnly home="/onboarding">
        <SignupPage />
      </PublicOnly>
    ),
  },
  {
    path: '/forgot-password',
    element: (
      <PublicOnly>
        <ForgotPasswordPage />
      </PublicOnly>
    ),
  },
  // The link from the reset email; works signed in or out.
  { path: '/reset-password', element: <ResetPasswordPage /> },
  // Works signed in or out: shows the invite, then sign up / log in / accept.
  { path: '/invite/:token', element: <InvitePage /> },
  // Public: anyone (and Meta's app review) can read these without an account.
  { path: '/privacy', element: <PrivacyPage /> },
  { path: '/terms', element: <TermsPage /> },
  { path: '/data-deletion', element: <DataDeletionPage /> },
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <OverviewPage />, handle: h('Home') },
      {
        path: 'onboarding',
        element: (
          <RoleGate area="brand">
            <OnboardingPage />
          </RoleGate>
        ),
        handle: h('Set up'),
      },
      {
        path: 'brands',
        element: (
          <RoleGate area="brand">
            <BrandsIndex />
          </RoleGate>
        ),
        handle: h('Brand'),
      },
      {
        path: 'brands/:id',
        element: (
          <RoleGate area="brand">
            <BrandStudioPage />
          </RoleGate>
        ),
        handle: h('Brand'),
      },
      {
        path: 'studio',
        element: (
          <RoleGate area="studio">
            <StudioPage />
          </RoleGate>
        ),
        handle: h('AI create'),
      },
      {
        path: 'studio/reel',
        element: (
          <RoleGate area="studio">
            <ReelStartPage />
          </RoleGate>
        ),
        handle: h('AI create'),
      },
      {
        path: 'studio/reel/:id',
        element: (
          <RoleGate area="studio">
            <ReelEditPage />
          </RoleGate>
        ),
        handle: h('AI create'),
      },
      {
        path: 'studio/ai-reel',
        element: (
          <RoleGate area="studio">
            <AIReelStartPage />
          </RoleGate>
        ),
        handle: h('AI create'),
      },
      {
        path: 'studio/ai-reel/:id',
        element: (
          <RoleGate area="studio">
            <AIReelPage />
          </RoleGate>
        ),
        handle: h('AI create'),
      },
      { path: 'content', element: <ContentLibraryPage />, handle: h('Content') },
      // Sent-back drafts live in Content now; old links (notifications) still work.
      {
        path: 'changes',
        element: <Navigate to="/content?tab=changes" replace />,
        handle: h('Content'),
      },
      { path: 'calendar', element: <CalendarPage />, handle: h('Calendar') },
      {
        path: 'campaigns',
        element: (
          <RoleGate area="campaigns">
            <CampaignsPage />
          </RoleGate>
        ),
        handle: h('AI create'),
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
        element: <ApprovalsRoute />,
        handle: h('To review'),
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
      {
        path: 'competitors',
        element: (
          <RoleGate area="competitors">
            <CompetitorsPage />
          </RoleGate>
        ),
        handle: h('Competitors'),
      },
      {
        path: 'competitors/compare',
        element: (
          <RoleGate area="competitors">
            <ComparePage />
          </RoleGate>
        ),
        handle: h('Compare'),
      },
      {
        path: 'analytics',
        element: (
          <RoleGate area="analytics">
            <AnalyticsPage />
          </RoleGate>
        ),
        handle: h('Insights'),
      },
      {
        path: 'agents',
        element: (
          <RoleGate area="agents">
            <AgentsPage />
          </RoleGate>
        ),
        handle: h('Insights'),
      },
      {
        // Reviewers and editors open runs from a post or campaign, so no role gate here.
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
