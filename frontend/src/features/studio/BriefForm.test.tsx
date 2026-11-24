import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { BriefForm } from './BriefForm'

describe('BriefForm', () => {
  it('shows a validation error for a short brief and does not submit', async () => {
    const onSubmit = vi.fn()
    render(<BriefForm onSubmit={onSubmit} />)
    const brief = screen.getByLabelText('What do you want to create?')
    await userEvent.clear(brief)
    await userEvent.type(brief, 'too short')
    await userEvent.click(screen.getByRole('button', { name: /Generate content/ }))
    expect(await screen.findByText(/at least 10 characters/)).toBeInTheDocument()
    expect(brief).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits the chosen values', async () => {
    const onSubmit = vi.fn()
    render(<BriefForm onSubmit={onSubmit} />)
    await userEvent.selectOptions(screen.getByLabelText('Content format'), 'carousel_outline')
    await userEvent.selectOptions(screen.getByLabelText('Tone'), 'Educational')
    await userEvent.selectOptions(screen.getByLabelText('Primary goal'), 'Brand awareness')
    await userEvent.click(screen.getByRole('button', { name: /Generate content/ }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      brief: '5 practical tips to make product photography look more professional',
      format: 'carousel_outline',
      platform: 'instagram',
      tone: 'Educational',
      goal: 'Brand awareness',
    })
  })

  it('disables formats outside the MVP', () => {
    render(<BriefForm onSubmit={vi.fn()} />)
    expect(screen.getByRole('option', { name: 'Short-form video script (soon)' })).toBeDisabled()
    expect(screen.getByRole('option', { name: 'Blog article outline (soon)' })).toBeDisabled()
    expect(screen.getByRole('option', { name: 'Carousel outline' })).toBeEnabled()
  })

  it('switches the platform to LinkedIn for a LinkedIn post', async () => {
    const onSubmit = vi.fn()
    render(<BriefForm onSubmit={onSubmit} />)
    await userEvent.selectOptions(screen.getByLabelText('Content format'), 'linkedin_post')
    expect(screen.getByLabelText('Platform')).toHaveValue('linkedin')
    await userEvent.click(screen.getByRole('button', { name: /Generate content/ }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      format: 'linkedin_post',
      platform: 'linkedin',
    })
  })
})
