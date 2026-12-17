import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { typeBrief } from '@/test/utils'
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
    await typeBrief()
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
      use_documents: true,
    })
  })

  it('can leave the brand documents out of one post', async () => {
    const onSubmit = vi.fn()
    render(<BriefForm onSubmit={onSubmit} />)
    await typeBrief()
    const docs = screen.getByRole('switch', { name: 'Use my brand documents' })
    expect(docs).toBeChecked()
    expect(docs).toHaveAccessibleDescription(/reads the files you uploaded/)
    await userEvent.click(docs)
    expect(docs).not.toBeChecked()
    expect(docs).toHaveAccessibleDescription(/written fresh from your brand profile only/)
    await userEvent.click(screen.getByRole('button', { name: /Generate content/ }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ use_documents: false })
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
    await typeBrief()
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

describe('AgentTimeline', () => {
  it('marks the running step failed when the run fails', async () => {
    const { toSteps } = await import('./AgentTimeline')
    const ev = (node: string, status: 'started' | 'completed' | 'failed', message: string) => ({
      run_id: 'r',
      node,
      status,
      message,
      ts: '2026-11-27T00:00:00Z',
    })
    const steps = toSteps([
      ev('brand_intelligence', 'completed', 'Brand context retrieved'),
      ev('content_creation', 'started', 'Drafting the post'),
      ev('end', 'failed', 'LLM API error 503: overloaded'),
    ])
    expect(steps.map((s) => [s.node, s.status])).toEqual([
      ['brand_intelligence', 'completed'],
      ['content_creation', 'failed'],
    ])
    expect(steps[1]!.message).toContain('overloaded')
  })
})
