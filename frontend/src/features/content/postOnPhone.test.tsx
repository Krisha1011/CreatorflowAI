import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONNECTED, db, mockImages } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

function stubPhone({ canShare }: { canShare: boolean }) {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const share = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  Object.defineProperty(navigator, 'canShare', {
    value: vi.fn(() => canShare),
    configurable: true,
  })
  return { writeText, share }
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
  Reflect.deleteProperty(navigator, 'canShare')
})

async function openPost(id: string) {
  signInAsDemo()
  renderRoute(`/content?open=${id}`)
  const drawer = within(await screen.findByRole('dialog'))
  return within(await drawer.findByRole('region', { name: 'Post to Instagram' }))
}

describe('Post to Instagram from the phone (hand-off)', () => {
  it('copies the caption, opens the share menu with the image, then marks it posted', async () => {
    const c = db.content.find((x) => x.id === 'c12')! // a failed Instagram post
    c.images = mockImages(c.id, 1)
    const { writeText, share } = stubPhone({ canShare: true })
    const panel = await openPost(c.id)

    const button = panel.getByRole('button', { name: 'Post to Instagram' })
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(c.current.hook))
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1))
    const files = (share.mock.calls[0]![0] as { files: File[] }).files
    expect(files).toHaveLength(1)
    expect(files[0]!.name).toMatch(/^Moodboard-Monday-1\.jpg$/)

    // Back from the share menu: CreatorFlow asks whether it went up.
    const ask = await panel.findByRole('status')
    expect(within(ask).getByText('Did it post on Instagram?')).toBeInTheDocument()
    await userEvent.click(within(ask).getByRole('button', { name: 'Yes, mark as posted' }))
    await waitFor(() => expect(c.status).toBe('published'))
    expect(c.published_url).toBeNull()
  })

  it('marks it posted with the post link, checking the link first', async () => {
    const c = db.content.find((x) => x.id === 'c12')!
    c.images = mockImages(c.id, 1)
    stubPhone({ canShare: true })
    const panel = await openPost(c.id)
    await userEvent.click(panel.getByText(/Add the link to the Instagram post/))
    await userEvent.type(panel.getByLabelText(/Link to the Instagram post/), 'instagram.com/p/x')
    await userEvent.click(panel.getByRole('button', { name: 'I posted it' }))
    expect(await panel.findByText(/starting with https:\/\//)).toBeInTheDocument()
    expect(c.status).toBe('failed')

    await userEvent.clear(panel.getByLabelText(/Link to the Instagram post/))
    await userEvent.type(
      panel.getByLabelText(/Link to the Instagram post/),
      'https://www.instagram.com/p/abc/',
    )
    await userEvent.click(panel.getByRole('button', { name: 'I posted it' }))
    await waitFor(() => expect(c.status).toBe('published'))
    expect(c.published_url).toBe('https://www.instagram.com/p/abc/')
  })

  it('explains what to do on a computer that cannot share images', async () => {
    const c = db.content.find((x) => x.id === 'c12')!
    c.images = mockImages(c.id, 1)
    stubPhone({ canShare: false })
    const panel = await openPost(c.id)
    expect(await panel.findByText(/Open this post on your phone/)).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'Post to Instagram' })).not.toBeInTheDocument()
    expect(panel.getByRole('button', { name: 'Copy caption' })).toBeInTheDocument()
  })

  it('is only for owners: editors and reviewers never see it', async () => {
    const c = db.content.find((x) => x.id === 'c12')!
    c.images = mockImages(c.id, 1)
    stubPhone({ canShare: true })
    for (const user of ['u_raj', 'u_ana']) {
      // Raj is an editor here, Ana a reviewer.
      signInAsDemo('ws_violet', user)
      const { unmount } = renderRoute(`/content?open=${c.id}`)
      const drawer = within(await screen.findByRole('dialog'))
      await drawer.findByRole('heading', { name: c.title })
      expect(drawer.queryByRole('region', { name: /^Post to / })).not.toBeInTheDocument()
      unmount()
    }
  })

  it('shows each panel once after a post is approved in the drawer', async () => {
    const c = db.content.find((x) => x.id === 'c4')! // in review, Instagram, no campaign
    c.validation.errors = []
    c.images = mockImages(c.id, 1)
    stubPhone({ canShare: true })
    const errors = vi.spyOn(console, 'error')
    signInAsDemo()
    renderRoute(`/content?open=${c.id}`)
    const drawer = within(await screen.findByRole('dialog'))
    await userEvent.click(await drawer.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(c.status).toBe('approved'))
    // One next step at a time: scheduling, or (one tap away) posting it now.
    expect(await drawer.findAllByRole('region', { name: 'Schedule' })).toHaveLength(1)
    expect(drawer.queryByRole('region', { name: 'Post to Instagram' })).not.toBeInTheDocument()
    await userEvent.click(drawer.getByRole('button', { name: 'Post it now instead' }))
    expect(drawer.getAllByRole('region', { name: 'Post to Instagram' })).toHaveLength(1)
    expect(drawer.queryByRole('region', { name: 'Schedule' })).not.toBeInTheDocument()
    expect(errors.mock.calls.some((args) => String(args[0]).includes('same key'))).toBe(false)
  })

  it('asks for an image first', async () => {
    const c = db.content.find((x) => x.id === 'c12')!
    c.images = []
    stubPhone({ canShare: true })
    const panel = await openPost(c.id)
    expect(panel.getByText(/no image yet/)).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'Post to Instagram' })).not.toBeInTheDocument()
  })

  it('with Instagram connected, posts straight to the account instead', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    const c = db.content.find((x) => x.id === 'c12')! // failed Instagram post
    signInAsDemo()
    renderRoute(`/content?open=${c.id}`)
    const drawer = within(await screen.findByRole('dialog'))
    const panel = within(await drawer.findByRole('region', { name: 'Post to Instagram' }))
    expect(panel.getByText('@violet.studio')).toBeInTheDocument()
    await userEvent.click(panel.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(c.status).toBe('published'))
    expect(await screen.findByText('Posted to @violet.studio')).toBeInTheDocument()
  })
})
