import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'
import { checkFile, splitList } from './helpers'

describe('BrandStudioPage', () => {
  it('loads the brand profile and guidelines', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    expect(await screen.findByLabelText('Brand / business name')).toHaveValue('Violet Atelier')
    expect(screen.getByLabelText('Primary audience')).toHaveValue('Small business owners')
    expect(screen.getByLabelText('Brand voice')).toHaveValue('Friendly, confident and creative')
    expect(screen.getByLabelText('Words to avoid')).toHaveValue(
      'guaranteed results, best in the world',
    )
    expect(screen.getByText(/Guidelines v3/)).toBeInTheDocument()
  })

  it('saves edits as a new guidelines version', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    const avoid = await screen.findByLabelText('Words to avoid')
    await userEvent.clear(avoid)
    await userEvent.type(avoid, 'guaranteed results,  , cheap ')
    await userEvent.click(screen.getByRole('button', { name: 'Save brand profile' }))
    expect(await screen.findByText(/Guidelines v4/)).toBeInTheDocument()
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

  it("shows not-found for another workspace's brand", async () => {
    signInAsDemo()
    renderRoute('/brands/b_lumen')
    expect(await screen.findByText('Brand not found')).toBeInTheDocument()
  })

  it('lists knowledge files and answers a question with cited sources', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Knowledge' }))
    expect(await screen.findByText('brand-guidelines.pdf')).toBeInTheDocument()
    expect(screen.getByText('CSV ingestion is not enabled yet (Stretch).')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
    const answer = await screen.findByRole('region', { name: 'Answer' })
    expect(answer).toHaveTextContent('Avoid claims like')
    expect(answer).toHaveTextContent('Based on')
    // Raw passages are tucked behind a toggle.
    expect(screen.queryByRole('list', { name: 'Retrieved passages' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Show retrieved passages/ }))
    expect(await screen.findByRole('list', { name: 'Retrieved passages' })).toHaveTextContent(
      'Claims to avoid',
    )
  })

  it('says when the answer is not in the documents', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    await userEvent.click(await screen.findByRole('tab', { name: 'Knowledge' }))
    const input = await screen.findByLabelText('Your question')
    await userEvent.clear(input)
    await userEvent.type(input, 'What is the CEO phone number?')
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findByRole('region', { name: 'Answer' })).toHaveTextContent(
      "I couldn't find that in this brand's documents.",
    )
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
})
