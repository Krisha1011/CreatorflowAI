import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { can, canSee } from '@/lib/permissions'
import { renderRoute, signInAsDemo } from '@/test/utils'

async function navLinks() {
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
  return within(nav)
    .getAllByRole('link')
    .map((a) => a.querySelector('span')?.textContent) // the label, without a badge
}

describe('Role-based workspace', () => {
  it('owner sees the whole loop in eight places', async () => {
    signInAsDemo()
    renderRoute('/')
    expect(await navLinks()).toEqual([
      'Home',
      'Brand',
      'AI create',
      'Content',
      'Calendar',
      'Competitors',
      'Insights',
      'Settings',
    ])
  })

  it('editor creates and revises, and sees Insights and competitors: no review or brand', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/')
    expect(await navLinks()).toEqual([
      'Home',
      'AI create',
      'Content',
      'Calendar',
      'Competitors',
      'Insights',
      'Settings',
    ])
  })

  it('reviewer gets a To review place and lands on review work', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/')
    expect(await navLinks()).toEqual(['Home', 'To review', 'Content', 'Calendar', 'Settings'])
    expect(screen.getByRole('link', { name: 'Review drafts' })).toHaveAttribute(
      'href',
      '/approvals',
    )
    expect(await screen.findByRole('region', { name: 'To do' })).toBeInTheDocument()
  })

  it('old Changes requested links open Content on that tab', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    const { router } = renderRoute('/changes')
    await waitFor(() => expect(router.state.location.pathname).toBe('/content'))
    expect(router.state.location.search).toBe('?tab=changes')
    expect(await screen.findByRole('tab', { name: /Changes requested/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('an owner following an Approvals link reviews from Content', async () => {
    signInAsDemo()
    const { router } = renderRoute('/approvals')
    await waitFor(() => expect(router.state.location.pathname).toBe('/content'))
    expect(await screen.findByRole('tab', { name: /To review/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('a hidden page explains itself instead of breaking', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/studio')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
    expect(screen.getByText(/You're a Reviewer in Violet Atelier/)).toBeInTheDocument()
  })

  it('reviewer has no Brand Studio or Campaign Manager pages', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/brands/b_violet')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
  })

  it('reviewer sees the schedule but cannot plan it', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/calendar')
    expect(await screen.findByRole('heading', { name: 'Calendar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Plan a post/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Move / })).not.toBeInTheDocument()
  })

  it('reviewer sees posts in the Content Library but cannot copy them out', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/content')
    expect(await screen.findByRole('list', { name: 'Posts' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy post' })).not.toBeInTheDocument()
  })

  it('To do offers Schedule to editors and Review now to reviewers', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    const editor = renderRoute('/')
    const region = await screen.findByRole('region', { name: 'To do' })
    expect(await within(region).findByRole('link', { name: 'Schedule' })).toBeInTheDocument()
    editor.unmount()

    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/')
    const reviewerRegion = await screen.findByRole('region', { name: 'To do' })
    expect(await within(reviewerRegion).findByRole('link', { name: 'Review now' })).toHaveAttribute(
      'href',
      '/approvals',
    )
    expect(within(reviewerRegion).queryByRole('link', { name: 'Schedule' })).not.toBeInTheDocument()
  })

  it('editor typing the Brand Studio address gets an explanation', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/brands/b_violet')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save brand profile' })).not.toBeInTheDocument()
  })

  it('permission table matches the backend rules', () => {
    expect(can('reviewer', 'content.edit')).toBe(true)
    expect(can('reviewer', 'content.submit')).toBe(false)
    expect(can('editor', 'content.review')).toBe(false)
    expect(can('editor', 'brand.edit')).toBe(false) // brand policy is the owner's
    expect(can('owner', 'brand.edit')).toBe(true)
    expect(can('owner', 'team.manage')).toBe(true)
    expect(can(undefined, 'content.edit')).toBe(false)
    expect(canSee('editor', 'approvals')).toBe(false)
    expect(canSee('editor', 'brand')).toBe(false)
    expect(canSee('editor', 'analytics')).toBe(true) // results, without the costs
    expect(can('editor', 'costs.view')).toBe(false)
    expect(canSee('reviewer', 'analytics')).toBe(false)
    expect(canSee('owner', 'agents')).toBe(true)
    expect(canSee('reviewer', 'library')).toBe(true)
  })
})
