import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { can, canSee } from '@/lib/permissions'
import { renderRoute, signInAsDemo } from '@/test/utils'

async function navLinks() {
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
  return within(nav)
    .getAllByRole('link')
    .map((a) => a.getAttribute('title'))
}

describe('Role-based workspace', () => {
  it('owner sees every tab except the editor’s Changes requested inbox', async () => {
    signInAsDemo()
    renderRoute('/')
    expect(await navLinks()).toEqual([
      'Overview',
      'Brand Studio',
      'AI Content Studio',
      'Content Library',
      'Content Calendar',
      'Campaign Manager',
      'Approvals',
      'AI Analytics',
      'AI Agents',
      'Settings',
    ])
  })

  it('editor creates and revises, but has no Approvals or Brand Studio', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/')
    const links = await navLinks()
    expect(links).toContain('AI Content Studio')
    expect(links).toContain('Changes requested')
    expect(links).not.toContain('Approvals')
    expect(links).not.toContain('Brand Studio')
  })

  it('reviewer does not see the studio or agents, and lands on review work', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/')
    const links = await navLinks()
    expect(links).toContain('Approvals')
    expect(links).not.toContain('AI Content Studio')
    expect(links).not.toContain('AI Agents')
    expect(links).not.toContain('Changes requested')
    expect(links).not.toContain('Brand Studio')
    expect(links).not.toContain('Campaign Manager')
    expect(links).toContain('Content Library')
    expect(links).toContain('Content Calendar')
    expect(screen.getByRole('link', { name: 'Review drafts ✓' })).toHaveAttribute(
      'href',
      '/approvals',
    )
    expect(await screen.findByRole('region', { name: 'Needs your attention' })).toBeInTheDocument()
  })

  it('an owner following a Changes requested link lands on their drafts', async () => {
    signInAsDemo()
    const { router } = renderRoute('/changes')
    await waitFor(() => expect(router.state.location.pathname).toBe('/content'))
    expect(router.state.location.search).toBe('?tab=draft')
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
    expect(await screen.findByRole('heading', { name: 'Content Calendar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add content/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Move / })).not.toBeInTheDocument()
  })

  it('reviewer sees posts in the Content Library but cannot copy them out', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/content')
    expect(await screen.findByRole('list', { name: 'Posts' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy post' })).not.toBeInTheDocument()
  })

  it('Needs your attention offers Copy & post to editors, not reviewers', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    const editor = renderRoute('/')
    const region = await screen.findByRole('region', { name: 'Needs your attention' })
    expect(await within(region).findByRole('link', { name: 'Copy & post →' })).toBeInTheDocument()
    editor.unmount()

    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/')
    const reviewerRegion = await screen.findByRole('region', { name: 'Needs your attention' })
    expect(
      await within(reviewerRegion).findByRole('link', { name: 'Review now →' }),
    ).toBeInTheDocument()
    expect(
      within(reviewerRegion).queryByRole('link', { name: 'Copy & post →' }),
    ).not.toBeInTheDocument()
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
    expect(canSee('editor', 'changes')).toBe(true)
    expect(canSee('owner', 'changes')).toBe(false)
    expect(canSee('reviewer', 'changes')).toBe(false)
    expect(canSee('reviewer', 'library')).toBe(true)
  })
})
