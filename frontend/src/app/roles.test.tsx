import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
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
  it('owner sees every tab', async () => {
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

  it('editor does not see Approvals', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/')
    const links = await navLinks()
    expect(links).toContain('AI Content Studio')
    expect(links).not.toContain('Approvals')
  })

  it('reviewer does not see the studio or agents, and lands on review work', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/')
    const links = await navLinks()
    expect(links).toContain('Approvals')
    expect(links).not.toContain('AI Content Studio')
    expect(links).not.toContain('AI Agents')
    expect(screen.getByRole('link', { name: 'Review drafts ✓' })).toHaveAttribute(
      'href',
      '/approvals',
    )
    expect(await screen.findByRole('region', { name: 'Needs your attention' })).toBeInTheDocument()
  })

  it('a hidden page explains itself instead of breaking', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/studio')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
    expect(screen.getByText(/You're a Reviewer in Violet Atelier/)).toBeInTheDocument()
  })

  it('reviewer reads Brand Studio but cannot change it', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/brands/b_violet')
    expect(await screen.findByText('Read-only')).toBeInTheDocument()
  })

  it('editor reads Brand Studio but cannot change it or upload documents', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/brands/b_violet')
    expect(await screen.findByText('Read-only')).toBeInTheDocument()
    expect(
      await screen.findByText('Only the workspace owner can change the brand profile.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save brand profile' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: 'Knowledge' }))
    expect(
      await screen.findByText(/Only the workspace owner uploads or removes brand documents/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask' })).toBeInTheDocument() // can still ask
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
    expect(canSee('reviewer', 'library')).toBe(true)
  })
})
