import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'
import { checkFile, checkImage, looksLikeCameraName, nameFromFile, splitList } from './helpers'

describe('BrandStudioPage', () => {
  it('loads the brand profile and guidelines', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    expect(await screen.findByLabelText('Brand / business name')).toHaveValue('Violet Atelier')
    expect(screen.getByText('Small business owners')).toBeInTheDocument() // a chip
    // Voice and emoji are picked, not typed.
    const voice = screen.getByRole('group', { name: 'Brand voice' })
    expect(
      within(voice).getByRole('radio', { name: 'Friendly, confident and creative' }),
    ).toBeChecked()
    // The optional rules sit folded away, as chips.
    expect(screen.getByText('More rules (optional)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove guaranteed results' })).toBeInTheDocument()
    expect(screen.getByText(/Version 3/)).toBeInTheDocument()
    // Filled in already: auto-fill is one button away, not a card in the way.
    expect(screen.queryByRole('form', { name: 'Fill in automatically' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fill in automatically' })).toBeInTheDocument()
  })

  it('saves edits as a new guidelines version', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByText('More rules (optional)'))
    await userEvent.click(screen.getByRole('button', { name: 'Remove best in the world' }))
    await userEvent.type(screen.getByLabelText('Words to avoid'), 'cheap{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Save brand profile' }))
    expect(await screen.findByText(/Version 4/)).toBeInTheDocument()
    const latest = db.guidelines.filter((g) => g.brand_id === 'b_violet').at(-1)!
    expect(latest.version).toBe(4)
    expect(latest.words_to_avoid).toEqual(['guaranteed results', 'cheap'])
  })

  it('blocks saving an empty brand name', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.clear(await screen.findByLabelText('Brand / business name'))
    await userEvent.click(screen.getByRole('button', { name: 'Save brand profile' }))
    expect(await screen.findByText('Brand name is required')).toBeInTheDocument()
  })

  it('fills in the brand from a website after the owner confirms it', async () => {
    const brand = db.brands.find((b) => b.id === 'b_violet')!
    brand.description = '' // nothing written yet: auto-fill comes first
    signInAsDemo()
    renderRoute('/brands/b_violet')
    const form = await screen.findByRole('form', { name: 'Fill in automatically' })
    const site = within(form).getByLabelText('Website')
    await userEvent.clear(site)
    await userEvent.type(site, 'loopyknots.example')
    await userEvent.click(within(form).getByRole('button', { name: 'Find my brand' }))

    const found = await screen.findByRole('region', { name: 'We found your brand' })
    expect(within(found).getByText('Loopy Knots')).toBeInTheDocument()
    expect(within(found).getByText('2 colours')).toBeInTheDocument()
    // Nothing is saved until confirmed; any line can be left out.
    expect(brand.name).toBe('Violet Atelier')
    await userEvent.click(within(found).getByRole('button', { name: 'Leave out Words to avoid' }))
    await userEvent.click(within(found).getByRole('button', { name: 'Looks right' }))

    await waitFor(() => expect(brand.name).toBe('Loopy Knots'))
    expect(brand.visual.colors).toEqual(['#7a2fb5', '#f5a623'])
    const g = db.guidelines.filter((x) => x.brand_id === 'b_violet').at(-1)!
    expect(g.voice.tone).toBe('Playful and energetic')
    expect(g.words_to_avoid).not.toContain('cheap')
    expect(g.words_to_use).toEqual(expect.arrayContaining(['handmade', 'cosy']))
    await waitFor(() =>
      expect(db.brandAssets.some((a) => a.brand_id === 'b_violet' && a.kind === 'logo')).toBe(true),
    )
    expect(db.lastAutofill).toEqual({
      website: 'loopyknots.example',
      use_instagram: false,
      about: null,
    })
  })

  it('a sentence is enough to start', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('button', { name: 'Fill in automatically' }))
    const form = await screen.findByRole('form', { name: 'Fill in automatically' })
    const find = within(form).getByRole('button', { name: 'Find my brand' })
    await userEvent.clear(within(form).getByLabelText('Website'))
    expect(find).toBeDisabled()
    await userEvent.type(
      within(form).getByLabelText('Or describe it in a sentence or two'),
      'I crochet scarves at home',
    )
    await userEvent.click(find)
    expect(await screen.findByRole('region', { name: 'We found your brand' })).toBeInTheDocument()
    expect(db.lastAutofill?.about).toBe('I crochet scarves at home')
  })

  it("shows not-found for another workspace's brand", async () => {
    signInAsDemo()
    renderRoute('/brands/b_lumen')
    expect(await screen.findByText('Brand not found')).toBeInTheDocument()
  })

  it('lists knowledge files, with no Ask brand memory card', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Knowledge' }))
    expect(await screen.findByText('brand-guidelines.pdf')).toBeInTheDocument()
    expect(screen.getByText('CSV ingestion is not enabled yet (Stretch).')).toBeInTheDocument()
    expect(screen.queryByText('Ask brand memory')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Your question')).not.toBeInTheDocument()
  })

  it('deletes a knowledge file after confirming', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Knowledge' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete customer-faq.txt' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('customer-faq.txt')).not.toBeInTheDocument())
  })
})

describe('brand helpers', () => {
  it('splits comma lists', () => {
    expect(splitList(' a, b ,, c ')).toEqual(['a', 'b', 'c'])
  })

  it('checks file type and size', () => {
    expect(checkFile(new File(['x'], 'notes.md'))).toBeNull()
    expect(checkFile(new File(['x'], 'data.csv'))).toMatch(/PDF, DOCX/)
    const big = new File(['x'], 'big.pdf')
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 })
    expect(checkFile(big)).toMatch(/10 MB/)
  })

  it('names a product from its file name', () => {
    expect(nameFromFile('blooming-hoop_embroidery-kit.jpg')).toBe('Blooming Hoop Embroidery Kit')
    expect(nameFromFile('Diya  KIT--v2.PNG')).toBe('Diya KIT V2')
    expect(looksLikeCameraName('IMG 4821')).toBe(true)
    expect(looksLikeCameraName('DSC0042')).toBe(true)
    expect(looksLikeCameraName('20240312 101500')).toBe(true)
    expect(looksLikeCameraName('Image Kit')).toBe(false)
    expect(looksLikeCameraName('Blooming Hoop Kit')).toBe(false)
  })

  it('accepts only images up to 10 MB', () => {
    expect(checkImage(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBeNull()
    expect(checkImage(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).toMatch(/JPEG/)
  })
})
