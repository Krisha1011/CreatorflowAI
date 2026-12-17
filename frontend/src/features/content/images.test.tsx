import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db, mockImages } from '@/mocks/db'
import { renderRoute, signInAsDemo, typeBrief } from '@/test/utils'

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

    await userEvent.upload(
      screen.getByLabelText('Product photo files'),
      file('brand-kit-template.png'),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Add 1 product' }))
    const list = await screen.findByRole('list', { name: 'Product photos' })
    expect(within(list).getByLabelText('Product name for Brand Kit Template')).toBeInTheDocument()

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

  it("regenerates the image with the team's notes", async () => {
    const c = db.content.find((x) => x.id === 'c8')! // a draft
    const first = c.images![0]!.id
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    await userEvent.click(drawer.getByRole('button', { name: 'Regenerate image' }))
    const box = within(await screen.findByRole('dialog', { name: 'Regenerate image' }))
    // "Change this image" is picked first and needs notes.
    expect(box.getByRole('radio', { name: /Change this image/ })).toBeChecked()
    expect(box.getByRole('button', { name: 'Regenerate' })).toBeDisabled()

    await userEvent.type(
      box.getByLabelText('What should change in this image?'),
      'Add marigold flowers',
    )
    await userEvent.click(box.getByRole('button', { name: 'More festive' }))
    expect(box.getByRole('button', { name: 'More festive' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(box.getByLabelText('What should change in this image?')).toHaveValue(
      'Add marigold flowers, make it more festive',
    )
    await userEvent.click(box.getByRole('button', { name: 'Regenerate' }))
    await waitFor(() => expect(c.images![0]!.id).not.toBe(first))
    expect(db.lastImageRequest).toEqual({
      feedback: 'Add marigold flowers, make it more festive',
      mode: 'edit',
    })
    expect(
      await drawer.findByText('Add marigold flowers, make it more festive'),
    ).toBeInTheDocument()
  })

  it('can make a new scene without notes', async () => {
    const c = db.content.find((x) => x.id === 'c8')!
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    await userEvent.click(drawer.getByRole('button', { name: 'Regenerate image' }))
    const box = within(await screen.findByRole('dialog', { name: 'Regenerate image' }))
    await userEvent.click(box.getByRole('radio', { name: /New scene/ }))
    await userEvent.click(box.getByRole('button', { name: 'Regenerate' }))
    await waitFor(() => expect(db.lastImageRequest).toEqual({ mode: 'new' }))
  })

  it('offers only a new scene for images made before Change this image', async () => {
    const c = db.content.find((x) => x.id === 'c8')!
    c.images = c.images!.map((im) => ({ ...im, editable: false }))
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    await userEvent.click(drawer.getByRole('button', { name: 'Regenerate image' }))
    const box = within(await screen.findByRole('dialog', { name: 'Regenerate image' }))
    expect(box.getByRole('radio', { name: /Change this image/ })).toBeDisabled()
    expect(box.getByRole('radio', { name: /^New scene/ })).toBeChecked()
    expect(box.getByText(/Not for images made before this option/)).toBeInTheDocument()
    await userEvent.type(box.getByLabelText('What should change in this image?'), 'add a cake')
    await userEvent.click(box.getByRole('button', { name: 'Regenerate' }))
    await waitFor(() =>
      expect(db.lastImageRequest).toEqual({ feedback: 'add a cake', mode: 'new' }),
    )
  })

  it('brings back an earlier image', async () => {
    const c = db.content.find((x) => x.id === 'c8')!
    const first = c.images![0]!.id
    signInAsDemo()
    const drawer = await openDrawer(c.title)
    await userEvent.click(drawer.getByRole('button', { name: 'Regenerate image' }))
    const box = within(await screen.findByRole('dialog', { name: 'Regenerate image' }))
    await userEvent.click(box.getByRole('radio', { name: /New scene/ }))
    await userEvent.click(box.getByRole('button', { name: 'Regenerate' }))
    await userEvent.click(
      await drawer.findByRole('button', { name: 'Earlier versions of the image' }),
    )
    const earlier = within(
      await screen.findByRole('dialog', { name: 'Earlier versions of the image' }),
    )
    await userEvent.click(earlier.getByRole('button', { name: 'Use this one' }))
    await waitFor(() => expect(c.images![0]!.id).toBe(first))
    expect(c.images![0]!.previous).toHaveLength(1)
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
    expect(drawer.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
  })

  it('editors can download the image to post it', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    const drawer = await openDrawer('3 tips for better product photos')
    await userEvent.click(drawer.getByRole('button', { name: 'More actions' }))
    expect(await screen.findByRole('menuitem', { name: 'Download image' })).toBeInTheDocument()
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
    await typeBrief()
    await userEvent.selectOptions(await screen.findByLabelText('Product'), 'Brand kit template')
    await userEvent.click(screen.getByRole('button', { name: 'Generate content' }))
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
    await userEvent.click(
      within(limit.closest('form')!).getByRole('button', { name: 'Save limit' }),
    )
    await waitFor(() => expect(db.imageLimit).toBe(120))
    // Reels have their own monthly limit, shown the same way.
    expect(screen.getByText('Reels this month')).toBeInTheDocument()
    expect(screen.getByLabelText('Monthly reel limit')).toHaveValue(20)
  })
})

describe('Bulk product photos (owner)', () => {
  it('adds many photos at once, named from their files, after a review', async () => {
    db.brandAssets.push({
      id: 'ba_old',
      brand_id: 'b_violet',
      kind: 'product',
      name: 'Gift Card',
      mime_type: 'image/png',
      width: 600,
      height: 600,
      size_bytes: 1000,
      created_at: '2026-11-20T00:00:00Z',
      url: '',
      thumb_url: '',
    })
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Visual identity' }))
    await userEvent.upload(screen.getByLabelText('Product photo files'), [
      file('blooming-hoop_embroidery-kit.jpg'),
      file('IMG_4821.jpg'),
      file('gift-card.png'),
      file('notes.png'),
    ])
    const review = await screen.findByRole('region', { name: 'Photos to add' })
    const r = within(review)
    expect(r.getByText('4 photos to add')).toBeInTheDocument()
    expect(r.getByLabelText('Name for blooming-hoop_embroidery-kit.jpg')).toHaveValue(
      'Blooming Hoop Embroidery Kit',
    )
    expect(
      r.getByText('This looks like a camera file name: type the product name'),
    ).toBeInTheDocument()
    expect(r.getByText('A product with this name already exists')).toBeInTheDocument()

    // Fix the camera name, drop the duplicate and one more, then upload.
    const camera = r.getByLabelText('Name for IMG_4821.jpg')
    await userEvent.clear(camera)
    expect(r.getByRole('button', { name: 'Add 4 products' })).toBeDisabled() // a name is empty
    await userEvent.type(camera, 'Macrame Wall Hanging Kit')
    await userEvent.click(r.getByRole('button', { name: 'Remove gift-card.png' }))
    await userEvent.click(r.getByRole('button', { name: 'Remove notes.png' }))
    await userEvent.click(r.getByRole('button', { name: 'Add 2 products' }))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Photos to add' })).not.toBeInTheDocument(),
    )
    expect(db.brandAssets.map((a) => a.name)).toEqual(
      expect.arrayContaining(['Blooming Hoop Embroidery Kit', 'Macrame Wall Hanging Kit']),
    )
    expect(await screen.findByText('3 of 300')).toBeInTheDocument()
  })

  it('skips files that are not images', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Visual identity' }))
    await userEvent.upload(
      screen.getByLabelText('Product photo files'),
      [new File(['x'], 'price-list.pdf', { type: 'application/pdf' }), file('kit.png')],
      { applyAccept: false },
    )
    expect(await screen.findByText('1 photo to add')).toBeInTheDocument()
  })

  it('searches a long product list', async () => {
    for (let i = 1; i <= 9; i++) {
      db.brandAssets.push({
        id: `ba_${i}`,
        brand_id: 'b_violet',
        kind: 'product',
        name: i === 9 ? 'Festive Diya Painting Kit' : `Kit number ${i}`,
        mime_type: 'image/png',
        width: 600,
        height: 600,
        size_bytes: 1000,
        created_at: '2026-11-20T00:00:00Z',
        url: '',
        thumb_url: '',
      })
    }
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Visual identity' }))
    await userEvent.type(await screen.findByLabelText('Search products'), 'diya')
    const list = screen.getByRole('list', { name: 'Product photos' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  })
  it('the Studio product picker can be searched', async () => {
    for (let i = 1; i <= 9; i++) {
      db.brandAssets.push({
        id: `ba_${i}`,
        brand_id: 'b_violet',
        kind: 'product',
        name: i === 9 ? 'Festive Diya Painting Kit' : `Kit number ${i}`,
        mime_type: 'image/png',
        width: 600,
        height: 600,
        size_bytes: 1000,
        created_at: '2026-11-20T00:00:00Z',
        url: '',
        thumb_url: '',
      })
    }
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/studio')
    await userEvent.type(await screen.findByLabelText('Search products'), 'diya')
    const picker = screen.getByLabelText('Product')
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Pick from the brief automatically', 'Festive Diya Painting Kit'])
  })
})
