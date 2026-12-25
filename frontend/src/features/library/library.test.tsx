import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { postText } from '@/lib/postText'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('Content', () => {
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    signInAsDemo()
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })
  afterEach(() => vi.restoreAllMocks())

  it('lists every post and filters by status tab', async () => {
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    expect(within(list).getByText('Client spotlight')).toBeInTheDocument()
    expect(within(list).getByText('Our creative process explained')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: /To schedule/ }))
    const ready = screen.getByRole('list', { name: 'Posts' })
    expect(within(ready).getByText('Client spotlight')).toBeInTheDocument() // approved
    expect(within(ready).queryByText('Our creative process explained')).not.toBeInTheDocument() // draft

    // The owner reviews right here.
    await userEvent.click(screen.getByRole('tab', { name: /To review/ }))
    expect(await screen.findByTestId('row-c4')).toHaveTextContent(
      '3 tips for better product photos',
    )
  })

  it('deletes a post from its row, after asking', async () => {
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    // Published posts stay as the record of what went out.
    expect(
      within(list).queryByRole('button', { name: 'Delete Studio story' }),
    ).not.toBeInTheDocument()

    await userEvent.click(within(list).getByRole('button', { name: 'Delete Client spotlight' }))
    let dialog = await screen.findByRole('dialog', { name: 'Delete this post?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(within(list).getByText('Client spotlight')).toBeInTheDocument()

    await userEvent.click(within(list).getByRole('button', { name: 'Delete Client spotlight' }))
    dialog = await screen.findByRole('dialog', { name: 'Delete this post?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete post' }))
    expect(await screen.findByText('Post deleted')).toBeInTheDocument()
    await waitFor(() =>
      expect(within(list).queryByText('Client spotlight')).not.toBeInTheDocument(),
    )
    expect(db.content.some((c) => c.id === 'c11')).toBe(false)
  })

  it('copies a post as ready-to-paste text from the More menu', async () => {
    renderRoute('/content?open=c11')
    const drawer = within(await screen.findByRole('dialog'))
    await drawer.findByRole('heading', { name: 'Client spotlight' })
    await userEvent.click(drawer.getByRole('button', { name: 'More actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Copy post' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
    const text = writeText.mock.calls[0]![0] as string
    expect(text.startsWith('Client spotlight')).toBe(true)
    expect(text).toContain('#CreativeTips #BrandBuilding')
  })

  it('schedules an approved post from the editor', async () => {
    const c11 = db.content.find((c) => c.id === 'c11')!
    c11.campaign_id = null // no campaign date limits for this check
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    await userEvent.click(within(list).getByRole('button', { name: /^Client spotlight/ }))
    const panel = await screen.findByRole('region', { name: 'Schedule' })
    const date = within(panel).getByLabelText('Date')
    await userEvent.clear(date)
    await userEvent.type(date, '2030-01-15')
    await userEvent.click(within(panel).getByRole('button', { name: 'Schedule post' }))
    await waitFor(() => expect(c11.status).toBe('scheduled'))
    expect(c11.scheduled_at!.startsWith('2030-01-15')).toBe(true)
    // Regression: the editor kept working after the calendar update (no crash).
    expect(await screen.findByRole('tab', { name: /Versions/ })).toBeInTheDocument()
  })

  it('opens a post showing where it is and only its next step', async () => {
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    await userEvent.click(within(list).getByRole('button', { name: /^Client spotlight/ }))
    const drawer = within(await screen.findByRole('dialog'))
    const strip = await drawer.findByRole('list', { name: 'Where this post is' })
    expect(within(strip).getByText('Approved').closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    )
    // Approved: the next step is picking a time; posting now is one tap away, not shown.
    expect(drawer.getByRole('region', { name: 'Schedule' })).toBeInTheDocument()
    expect(drawer.queryByRole('region', { name: 'Post to Instagram' })).not.toBeInTheDocument()
    expect(drawer.getByRole('button', { name: 'Post it now instead' })).toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Copy post' })).not.toBeInTheDocument()
  })

  it('lets an owner approve their own draft in one tap, then schedule it', async () => {
    const c = db.content.find((x) => x.status === 'draft' && !x.campaign_id && !x.review_comment)!
    c.validation.errors = []
    renderRoute(`/content?open=${c.id}`)
    const drawer = within(await screen.findByRole('dialog'))
    await userEvent.click(await drawer.findByRole('button', { name: 'Approve & schedule' }))
    await waitFor(() => expect(c.status).toBe('approved'))
    expect(await drawer.findByRole('region', { name: 'Schedule' })).toBeInTheDocument()
  })

  it('solo: no review tabs, and drafts are approved, not sent for review', async () => {
    const ws = db.workspaces.find((w) => w.id === 'ws_violet')!
    ws.members = ws.members.filter((m) => m.role === 'owner')
    const c = db.content.find((x) => x.status === 'draft' && !x.campaign_id && !x.review_comment)!
    renderRoute('/content')
    await screen.findByRole('list', { name: 'Posts' })
    await waitFor(() =>
      expect(screen.queryByRole('tab', { name: /To review/ })).not.toBeInTheDocument(),
    )
    expect(screen.queryByRole('tab', { name: /Changes requested/ })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${c.title}`) }))
    const drawer = within(await screen.findByRole('dialog'))
    const strip = await drawer.findByRole('list', { name: 'Where this post is' })
    expect(within(strip).queryByText('Review')).not.toBeInTheDocument()
    expect(drawer.getByRole('button', { name: 'Approve & schedule' })).toBeInTheDocument()
    await userEvent.click(drawer.getByRole('button', { name: 'More actions' }))
    expect(screen.queryByRole('menuitem', { name: /Send for review/ })).not.toBeInTheDocument()
  })
})

describe('postText', () => {
  const base = {
    hook: 'Hook line',
    body: 'Body text.',
    cta: 'Shop now.',
    hashtags: ['#A', '#B'],
    visual_brief: 'x',
    alt_text: null,
    slides: null,
  }

  it('joins caption parts with blank lines', () => {
    expect(postText(base, 'social_caption')).toBe('Hook line\n\nBody text.\n\nShop now.\n\n#A #B')
  })

  it('appends carousel slides after the caption', () => {
    const text = postText(
      { ...base, slides: [{ heading: 'Tip 1', text: 'Trim the wick', visual_note: 'close-up' }] },
      'carousel_outline',
    )
    expect(text).toContain('Carousel slides')
    expect(text).toContain('Slide 1: Tip 1\nTrim the wick\n(Visual: close-up)')
  })
})
