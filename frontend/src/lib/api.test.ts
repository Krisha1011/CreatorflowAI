import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/mocks/server'
import { API_BASE_URL, api, mediaUrl } from './api'

describe('media links', () => {
  it('points signed image paths at the backend, not the frontend server', () => {
    const path = '/api/v1/media/posts/p1/img1?exp=1&sig=abc'
    expect(mediaUrl(path)).toBe(`${API_BASE_URL}${path}`)
    expect(mediaUrl('data:image/png;base64,xx')).toBe('data:image/png;base64,xx')
    expect(mediaUrl('https://cdn.example/x.jpg')).toBe('https://cdn.example/x.jpg')
  })

  it('rewrites every media link in a response, however deep', async () => {
    server.use(
      http.get(`${API_BASE_URL}/api/v1/test-media`, () =>
        HttpResponse.json({
          title: 'Keep /api/v1/media/ text in prose as is? no: only whole links change',
          images: [{ url: '/api/v1/media/posts/p1/i1?exp=1&sig=a' }],
          brand: { logo: { thumb_url: '/api/v1/media/brand-assets/b1/thumb?exp=1&sig=b' } },
        }),
      ),
    )
    const res = await api.get<{
      title: string
      images: { url: string }[]
      brand: { logo: { thumb_url: string } }
    }>('/test-media')
    expect(res.images[0]!.url).toBe(`${API_BASE_URL}/api/v1/media/posts/p1/i1?exp=1&sig=a`)
    expect(res.brand.logo.thumb_url.startsWith(`${API_BASE_URL}/api/v1/media/`)).toBe(true)
    expect(res.title.startsWith('Keep')).toBe(true)
  })
})
