import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'
import {
  DAY_MS,
  civilDayFromInput,
  dayLabel,
  inputsToUtcIso,
  moveToDay,
  timeInputOf,
  weekBounds,
  weekLabel,
  weekStartOf,
} from './tz'

const TZ = 'Asia/Kolkata'

describe('tz helpers', () => {
  it('finds the Monday of the IST week, even late Sunday UTC', () => {
    // 2026-11-29 20:00 UTC is Monday 30 Nov 01:30 IST
    expect(new Date(weekStartOf('2026-11-29T20:00:00Z', TZ)).toISOString().slice(0, 10)).toBe(
      '2026-11-30',
    )
    expect(new Date(weekStartOf('2026-11-24T06:00:00Z', TZ)).toISOString().slice(0, 10)).toBe(
      '2026-11-23',
    )
  })

  it('computes UTC bounds of an IST week', () => {
    expect(weekBounds(civilDayFromInput('2026-11-23'), TZ)).toEqual({
      from: '2026-11-22T18:30:00.000Z',
      to: '2026-11-29T18:30:00.000Z',
    })
  })

  it('moves an item to another day keeping its IST time of day', () => {
    const iso = '2026-11-24T13:00:00.000Z' // Tue 24 Nov, 6:30 PM IST
    const moved = moveToDay(iso, civilDayFromInput('2026-11-27'), TZ)
    expect(moved).toBe('2026-11-27T13:00:00.000Z')
    expect(timeInputOf(moved, TZ)).toBe('18:30')
  })

  it('handles an IST time that is on the previous UTC day', () => {
    const iso = '2026-11-24T19:00:00.000Z' // Wed 25 Nov, 00:30 IST
    expect(moveToDay(iso, civilDayFromInput('2026-11-28'), TZ)).toBe('2026-11-27T19:00:00.000Z')
  })

  it('converts form inputs to UTC and labels weeks', () => {
    expect(inputsToUtcIso('2026-11-27', '10:00', TZ)).toBe('2026-11-27T04:30:00.000Z')
    const mon = civilDayFromInput('2026-11-30')
    expect(weekLabel(mon)).toBe('November 30 – December 6, 2026')
    expect(weekLabel(mon - 7 * DAY_MS)).toBe('November 23 – 29, 2026')
    expect(dayLabel(mon)).toBe('MON 30')
  })
})

describe('CalendarPage', () => {
  it('shows the seeded week with its items', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    expect(await screen.findByText('12 items planned')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'November 23 – 29, 2026' })).toBeInTheDocument()
    expect(screen.getByText(/^Studio story/)).toBeInTheDocument()
    expect(screen.getByText(/^Community Q&A/)).toBeInTheDocument()
    const tue = screen.getByRole('listitem', { name: 'TUE 24' })
    expect(within(tue).getByText(/Behind the scenes: Studio day/)).toBeInTheDocument()
  })

  it('navigates to the next week', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    await screen.findByText('12 items planned')
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }))
    expect(
      await screen.findByRole('heading', { name: 'November 30 – December 6, 2026' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('0 items planned')).toBeInTheDocument()
  })

  it('deletes a planned post from its card, after asking', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    await screen.findByText('12 items planned')
    // Published posts stay as the record of what went out.
    expect(screen.queryByRole('button', { name: 'Delete Studio story' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete Short tutorial' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this post?' })
    expect(within(dialog).getByText(/taken off the calendar/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete post' }))
    expect(await screen.findByText('11 items planned')).toBeInTheDocument()
  })

  it('validates and adds a content item', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    await screen.findByText('12 items planned')
    await userEvent.click(screen.getByRole('button', { name: 'Plan a post' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to calendar' }))
    expect(await within(dialog).findByText('Enter a title')).toBeInTheDocument()

    await userEvent.type(within(dialog).getByLabelText('Title'), 'Packing orders reel')
    const date = within(dialog).getByLabelText('Date')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-11-28')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to calendar' }))

    expect(await screen.findByText('13 items planned')).toBeInTheDocument()
    expect(screen.getByText(/Packing orders reel/)).toBeInTheDocument()
    const created = db.content.find((c) => c.title === 'Packing orders reel')!
    expect(created.status).toBe('draft')
    expect(created.scheduled_at).toBe('2026-11-28T04:30:00.000Z')
  })

  it('rejects a time in the past', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    await screen.findByText('12 items planned')
    await userEvent.click(screen.getByRole('button', { name: 'Plan a post' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Title'), 'Too late')
    const date = within(dialog).getByLabelText('Date')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-11-01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to calendar' }))
    expect(await within(dialog).findByText('Pick a time in the future')).toBeInTheDocument()
  })

  it('opens the content drawer when an event is clicked', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    await userEvent.click(await screen.findByRole('button', { name: /^Community Q&A, Instagram/ }))
    const dialog = await screen.findByRole('dialog')
    expect(
      await within(dialog).findByRole('heading', { name: 'Community Q&A' }),
    ).toBeInTheDocument()
  })

  it('moves an item with the accessible Move dialog', async () => {
    signInAsDemo()
    renderRoute('/calendar')
    await userEvent.click(await screen.findByRole('button', { name: 'Move Community Q&A' }))
    const dialog = await screen.findByRole('dialog')
    const date = within(dialog).getByLabelText('New date')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-11-27')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))
    await waitFor(() =>
      expect(db.content.find((c) => c.id === 'c9')!.scheduled_at).toBe('2026-11-27T13:30:00.000Z'),
    )
  })
})
