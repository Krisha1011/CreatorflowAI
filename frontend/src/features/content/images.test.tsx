import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db, mockImages } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

const file = (name: string) => new File(['png-bytes'], name, { type: 'image/png' })

async function openDrawer(title: string) {
  renderRoute('/content')
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(title) }))
  return within(await screen.findByRole('dialog'))
}

describe('Brand Studio → Visual identity (owner)', () => {
  it('uploads the logo and named product photos, and saves the brand look', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Visual identity' }))
    expect(await screen.findByText('No logo yet')).toBeInTheDocument()

    await userEvent.upload(screen.getByLabelText('Logo file'), file('logo.png'))
    expect(await screen.findByRole('img', { name: 'Brand logo' })).toBeInTheDocument()
    expect(db.brandAssets.filter((a) => a.kind === 'logo')).toHaveLength(1)

    const add = screen.getByRole('button', { name: 'Add product' })
    expect(add).toBeDisabled() // needs a name and a photo
    await userEvent.type(screen.getByLabelText('Product name'), 'Brand kit template')
    await userEvent.upload(screen.getByLabelText('Product photo file'), file('kit.png'))
    await userEvent.click(add)
    const list = await screen.findByRole('list', { name: 'Product photos' })
    expect(within(list).getByLabelText('Product name for Brand kit template')).toBeInTheDocument()

    await userEvent.clear(screen.getByLabelText('Social handle'))
    await userEvent.type(screen.getByLabelText('Social handle'), '@violetatelier')
    await userEvent.click(screen.getByRole('button', { name: 'Save brand look' }))
    await waitFor(() =>
      expect(db.brands.find((b) => b.id === 'b_violet')!.visual.handle).toBe('@violetatelier'),
    )
  })
})

describe('Post images and preview', () => {
  it('shows the Instagram preview with the post image and caption', async () => {
    signInAsDemo()
    const drawer = await openDrawer('3 tips for better product photos')
    expect(drawer.getByRole('list', { name: 'Post images' })).toBeInTheDocument()
    expect(drawer.getByText('AI draft')).toBeInTheDocument()
    await userEvent.click(drawer.getByRole('tab', { name: 'Preview' }))
    const preview = drawer.getByRole('region', { name: 'Instagram preview' })
    expect(within(preview).getByRole('img', { name: /./ })).toBeInTheDocument()
    expect(within(preview).getAllByText('violet_atelier').length).toBeGreaterThan(0)
  })

  it('swipes through carousel slides', async () => {
    const c = db.content.find((x) => x.id === 'c7')! // a carousel in the sample data
    c.images = mockImages(c.id, 3)
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    expect(drawer.getByText('Slides (3)')).toBeInTheDocument()
    await userEvent.click(drawer.getByRole('tab', { name: 'Preview' }))
    expect(drawer.getByText('1/3')).toBeInTheDocument()
    await userEvent.click(drawer.getByRole('button', { name: 'Next slide' }))
    expect(drawer.getByText('2/3')).toBeInTheDocument()
    await userEvent.click(drawer.getByRole('button', { name: 'Previous slide' }))
    expect(drawer.getByText('1/3')).toBeInTheDocument()
  })

  it('shows LinkedIn posts in a feed frame', async () => {
    const c = db.content.find((x) => x.platform === 'linkedin')!
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    await userEvent.click(drawer.getByRole('tab', { name: 'Preview' }))
    const preview = drawer.getByRole('region', { name: 'LinkedIn preview' })
    expect(within(preview).getByText('Violet Atelier')).toBeInTheDocument()
  })

  it('regenerates the image', async () => {
    const c = db.content.find((x) => x.id === 'c8')! // a draft
    const first = c.images![0]!.id
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    await userEvent.click(drawer.getByRole('button', { name: 'Regenerate image' }))
    await waitFor(() => expect(c.images![0]!.id).not.toBe(first))
  })

  it('says why a post has no image', async () => {
    const c = db.content.find((x) => x.id === 'c8')!
    c.images = []
    c.image_error = 'Monthly image limit reached (50). The owner can raise it in Settings → Usage.'
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    expect(drawer.getByRole('alert')).toHaveTextContent('Monthly image limit reached (50)')
    expect(drawer.getByRole('button', { name: 'Make image' })).toBeInTheDocument()
  })

  it('reviewers see the images but cannot regenerate them', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    const drawer = await openDrawer('3 tips for better product photos')
    expect(drawer.getByRole('list', { name: 'Post images' })).toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: /Regenerate/ })).not.toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: /Download image/ })).not.toBeInTheDocument()
  })

  it('editors can download the image to post it', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    const drawer = await openDrawer('3 tips for better product photos')
    expect(drawer.getByRole('button', { name: 'Download image' })).toBeInTheDocument()
  })
})

describe('Studio product picker', () => {
  it('sends the chosen product with the brief', async () => {
    db.brandAssets.push({
      id: 'ba_kit',
      brand_id: 'b_violet',
      kind: 'product',
      name: 'Brand kit template',
      mime_type: 'image/png',
      width: 600,
      height: 600,
      size_bytes: 1000,
      created_at: '2026-11-20T00:00:00Z',
      url: '',
      thumb_url: '',
    })
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/studio')
    await userEvent.selectOptions(await screen.findByLabelText('Product'), 'Brand kit template')
    await userEvent.click(screen.getByRole('button', { name: 'Generate content ✦' }))
    await waitFor(() => expect(db.lastBrief?.product_id).toBe('ba_kit'))
  })
})

describe('Settings → Usage', () => {
  it('shows images this month and lets the owner change the limit', async () => {
    signInAsDemo()
    renderRoute('/settings')
    expect(await screen.findByText('Images this month')).toBeInTheDocument()
    const limit = screen.getByLabelText('Monthly image limit')
    await userEvent.clear(limit)
    await userEvent.type(limit, '120')
    await userEvent.click(screen.getByRole('button', { name: 'Save limit' }))
    await waitFor(() => expect(db.imageLimit).toBe(120))
  })
})
