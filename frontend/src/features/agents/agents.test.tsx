import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('AgentsPage', () => {
  it('shows the 6 agent cards and the supervisor', async () => {
    signInAsDemo()
    renderRoute('/agents')
    expect(
      await screen.findByRole('heading', { name: 'CreatorFlow AI Agents' }),
    ).toBeInTheDocument()
    for (const n of ['01', '02', '03', '04', '05', '06']) {
      expect(screen.getByText(`AGENT ${n}`)).toBeInTheDocument()
    }
    expect(screen.getByText('Performance Insights Agent')).toBeInTheDocument()
    expect(screen.getByText('Supervisor (routing node)')).toBeInTheDocument()
  })

  it('lists the seeded runs with their status', async () => {
    signInAsDemo()
    renderRoute('/agents')
    const table = await screen.findByRole('table', { name: 'Agent runs' })
    expect(await screen.findByText('Campaign: New Product Launch')).toBeInTheDocument()
    expect(table.querySelectorAll('a[href^="/agents/runs/"]')).toHaveLength(4)
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument()
  })
})

describe('RunDetailPage', () => {
  it('shows the step timeline with the failed step error', async () => {
    signInAsDemo()
    renderRoute('/agents/runs/run_4')
    expect(
      await screen.findByRole('heading', { name: 'Draft: Moodboard Monday' }),
    ).toBeInTheDocument()
    expect(screen.getByText('tr_run_4')).toBeInTheDocument()
    expect(screen.getByText('Intake / Supervisor')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('LLM timeout')
    expect(screen.getByRole('img', { name: 'Failed' })).toBeInTheDocument()
  })

  it('shows not-found for an unknown run', async () => {
    signInAsDemo()
    renderRoute('/agents/runs/nope')
    expect(await screen.findByText('Run not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to AI Agents →' })).toHaveAttribute(
      'href',
      '/agents',
    )
  })
})
