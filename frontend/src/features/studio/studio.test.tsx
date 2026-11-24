import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('AI Content Studio', () => {
  it('generates a draft through the agent run and sends it for review', async () => {
    signInAsDemo()
    renderRoute('/studio')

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
    expect(within(result).getByRole('link', { name: 'View agent run →' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/agents\/runs\/run_/),
    )
    // Preview card reflects the generated hook.
    expect(screen.getAllByText(/Small details, big difference/).length).toBeGreaterThan(0)

    await userEvent.click(within(result).getByRole('button', { name: 'Send for review' }))
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Generated draft' })).toHaveTextContent(
        'In review',
      ),
    )
    expect(db.content[0]!.status).toBe('in_review')
  })

  it('saves a manual edit as a new version', async () => {
    signInAsDemo()
    renderRoute('/studio')
    await userEvent.click(await screen.findByRole('button', { name: /Generate content/ }))
    const result = await screen.findByRole('region', { name: 'Generated draft' })
    const save = within(result).getByRole('button', { name: 'Save draft' })
    expect(save).toBeDisabled()
    const cta = within(result).getByLabelText('Call to action')
    await userEvent.clear(cta)
    await userEvent.type(cta, 'Book a studio call this week.')
    await userEvent.click(save)
    expect(await screen.findByText('Saved as a new version')).toBeInTheDocument()
    const versions = db.versions[db.content[0]!.id]!
    expect(versions).toHaveLength(2)
    expect(versions[1]!.edited_by_user).toBe(true)
  })
})
