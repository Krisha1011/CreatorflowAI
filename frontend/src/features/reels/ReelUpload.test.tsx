import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { server } from '@/mocks/server'
import { renderRoute, signInAsDemo } from '@/test/utils'
import { checkFiles } from './ReelUpload'
import { makeReel, reelsApi } from './reels.fixtures'

const video = (name: string, mb = 10) => {
  const f = new File(['x'], name, { type: 'video/mp4' })
  Object.defineProperty(f, 'size', { value: mb * 1024 * 1024 })
  return f
}

describe('checkFiles', () => {
  it('explains in plain words what is wrong', () => {
    expect(checkFiles([video('a.mp4'), video('b.MOV')])).toBeNull()
    expect(checkFiles([video('notes.pdf')])).toMatch(/Pick MP4 or MOV/)
    expect(checkFiles([video('a.mp4', 300), video('b.mp4', 250)])).toMatch(/limit is 500 MB/)
    expect(checkFiles(Array.from({ length: 11 }, (_, i) => video(`${i}.mp4`)))).toMatch(
      /up to 10 clips/,
    )
  })
})

describe('Create: reel upload', () => {
  it('uploads each clip, then opens the editor while the previews are made', async () => {
    const api = reelsApi(makeReel({ clips: [] }))
    server.use(...api.handlers)
    signInAsDemo()
    const { router } = renderRoute('/studio/reel')

    const tabs = await screen.findByRole('navigation', { name: 'AI create' })
    expect(within(tabs).getByRole('link', { name: 'Reel' })).toHaveAttribute('aria-current', 'page')
    expect(within(tabs).getByRole('link', { name: 'Post' })).not.toHaveAttribute('aria-current')
    const input = await screen.findByTestId('reel-file-input')
    await userEvent.upload(input, [video('morning.mp4'), video('oven.mov')])
    const chosen = screen.getByRole('list', { name: 'Chosen videos' })
    expect(within(chosen).getAllByRole('listitem')).toHaveLength(2)

    // On by default; switched off, the AI writes from the brand profile only.
    const docs = screen.getByRole('switch', { name: 'Use my brand documents' })
    expect(docs).toBeChecked()
    await userEvent.click(docs)
    expect(screen.getByText(/Off for this reel/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Upload and edit' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/studio/reel/reel1'))
    expect(api.state.uploads).toEqual(['morning.mp4', 'oven.mov'])
    expect(api.state.created).toEqual([expect.objectContaining({ use_documents: false })])
    expect(await screen.findByText('Getting your videos ready…')).toBeInTheDocument()
  })

  it('refuses a file that is not a video before uploading anything', async () => {
    const api = reelsApi()
    server.use(...api.handlers)
    signInAsDemo()
    renderRoute('/studio/reel')
    await userEvent.upload(
      await screen.findByTestId('reel-file-input'),
      new File(['x'], 'menu.pdf', { type: 'application/pdf' }),
      { applyAccept: false },
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Pick MP4 or MOV videos')
    expect(screen.getByRole('button', { name: 'Upload and edit' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Remove menu.pdf' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(api.state.uploads).toEqual([])
  })

  it('lists reels in progress', async () => {
    server.use(...reelsApi().handlers)
    signInAsDemo()
    renderRoute('/studio/reel')
    const link = await screen.findByRole('link', { name: /Sourdough morning/ })
    expect(link).toHaveAttribute('href', '/studio/reel/reel1')
  })
})
