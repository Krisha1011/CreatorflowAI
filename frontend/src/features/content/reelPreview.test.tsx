import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('Reel in the post preview', () => {
  it('plays like a reel: no play bar or timeline, tap to pause, a sound button', async () => {
    const c = db.content.find((x) => x.id === 'c4')!
    Object.assign(c, {
      format: 'reel',
      reel: {
        project_id: '00000000-0000-4000-8000-000000000001',
        version: 1,
        duration: 10,
        video_url: '/media/reel.mp4',
        cover_url: '/media/reel.jpg',
      },
    })
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    signInAsDemo()
    renderRoute(`/content?open=${c.id}`)
    const drawer = within(await screen.findByRole('dialog'))
    await userEvent.click(await drawer.findByText('Preview', { selector: 'button' }))
    const video = (await drawer.findByLabelText(c.current.alt_text || c.title)) as HTMLVideoElement

    expect(video.tagName).toBe('VIDEO')
    expect(video).not.toHaveAttribute('controls')
    expect(video.autoplay).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.muted).toBe(true)

    // jsdom videos start paused: a tap plays it.
    await userEvent.click(video)
    expect(play).toHaveBeenCalled()
    await userEvent.click(drawer.getByRole('button', { name: 'Sound on' }))
    expect(video.muted).toBe(false)
    expect(drawer.getByRole('button', { name: 'Sound off' })).toBeInTheDocument()
    pause.mockRestore()
    play.mockRestore()
  })
})
