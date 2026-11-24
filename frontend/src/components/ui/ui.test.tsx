import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button'
import { Field, Input, Select } from './Field'
import { StatCard } from './StatCard'
import { StatusBadge } from './Tag'

describe('Button', () => {
  it('fires onClick and defaults to type=button', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)
    const btn = screen.getByRole('button', { name: 'Save' })
    expect(btn).toHaveAttribute('type', 'button')
    await userEvent.click(btn)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('is disabled and busy while loading', async () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    )
    const btn = screen.getByRole('button', { name: 'Save' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('Field', () => {
  it('ties the label to the control', () => {
    render(
      <Field label="Brand name">
        <Input defaultValue="Violet Atelier" />
      </Field>,
    )
    expect(screen.getByLabelText('Brand name')).toHaveValue('Violet Atelier')
  })

  it('marks the control invalid and describes it with the error', () => {
    render(
      <Field label="Platform" error="Pick a platform">
        <Select>
          <option>Instagram</option>
        </Select>
      </Field>,
    )
    const select = screen.getByLabelText('Platform')
    expect(select).toHaveAttribute('aria-invalid', 'true')
    expect(select).toHaveAccessibleDescription('Pick a platform')
  })

  it('keeps an explicit id', () => {
    render(
      <Field label="Topic">
        <Input id="topic" />
      </Field>,
    )
    expect(screen.getByLabelText('Topic')).toHaveAttribute('id', 'topic')
  })
})

describe('StatCard', () => {
  it('renders label, value and footer', () => {
    render(<StatCard label="Scheduled posts" value={12} foot="Across 3 channels" trend="neutral" />)
    expect(screen.getByText('Scheduled posts')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('Across 3 channels')).toBeInTheDocument()
  })

  it('hides value and footer while loading', () => {
    render(<StatCard label="Engagement rate" value="6.8%" foot="↑ 1.2%" loading />)
    expect(screen.queryByText('6.8%')).not.toBeInTheDocument()
    expect(screen.queryByText('↑ 1.2%')).not.toBeInTheDocument()
  })
})

describe('StatusBadge', () => {
  it('shows the human label', () => {
    render(<StatusBadge status="in_review" />)
    expect(screen.getByText('In review')).toBeInTheDocument()
  })
})
