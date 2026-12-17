import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo, typeBrief } from '@/test/utils'

describe('Create: one post', () => {
  it('generates a draft through the agent run and sends it for review', async () => {
    signInAsDemo('ws_violet', 'u_raj') // an editor sends drafts to a reviewer
    renderRoute('/studio')
    await typeBrief()

    const generate = await screen.findByRole('button', { name: /Generate content/ })
    expect(screen.getByRole('main')).toHaveTextContent('Brand: Violet Atelier')
    await userEvent.click(generate)

    const timeline = await screen.findByRole('list', { name: 'Agent progress' })
    expect(
      await within(timeline).findByText('Brand context retrieved · 6 sources'),
    ).toBeInTheDocument()

    const result = await screen.findByRole('region', { name: 'Generated draft' })
    const hook = within(result).getByLabelText('Hook')
    expect((hook as HTMLInputElement).value).toMatch(
      /^Small details, big difference: 5 practical tips/,
    )
    expect(within(result).getByRole('link', { name: 'View agent run' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/agents\/runs\/run_/),
    )
    // Preview card reflects the generated hook.
    expect(screen.getAllByText(/Small details, big difference/).length).toBeGreaterThan(0)

    await userEvent.click(within(result).getByRole('button', { name: 'Send for review' }))
    // The draft leaves the Studio: it says where it went, with no more buttons to press.
    const done = await screen.findByRole('status', { name: 'Generated draft' })
    expect(done).toHaveTextContent('Sent for review')
    expect(within(done).getByRole('link', { name: 'See it in Content' })).toBeInTheDocument()
    expect(db.content[0]!.status).toBe('in_review')
  })

  it('an owner approves the new draft and goes straight to scheduling', async () => {
    signInAsDemo()
    renderRoute('/studio')
    await typeBrief()
    await userEvent.click(await screen.findByRole('button', { name: /Generate content/ }))
    const result = await screen.findByRole('region', { name: 'Generated draft' })
    expect(
      within(result).queryByRole('button', { name: 'Send for review' }),
    ).not.toBeInTheDocument()
    await userEvent.click(within(result).getByRole('button', { name: 'Approve & schedule' }))
    await waitFor(() => expect(db.content[0]!.status).toBe('approved'))
    const drawer = within(await screen.findByRole('dialog'))
    expect(await drawer.findByRole('region', { name: 'Schedule' })).toBeInTheDocument()
  })

  it('saves a manual edit as a new version', async () => {
    signInAsDemo()
    renderRoute('/studio')
    await typeBrief()
    await userEvent.click(await screen.findByRole('button', { name: /Generate content/ }))
    const result = await screen.findByRole('region', { name: 'Generated draft' })
    // Save only shows up once there is something to save.
    expect(within(result).queryByRole('button', { name: 'Save edits' })).not.toBeInTheDocument()
    const cta = within(result).getByLabelText('Call to action')
    await userEvent.clear(cta)
    await userEvent.type(cta, 'Book a studio call this week.')
    await userEvent.click(within(result).getByRole('button', { name: 'Save edits' }))
    expect(await screen.findByText('Saved as a new version')).toBeInTheDocument()
    const versions = db.versions[db.content[0]!.id]!
    expect(versions).toHaveLength(2)
    expect(versions[1]!.edited_by_user).toBe(true)
  })
})
