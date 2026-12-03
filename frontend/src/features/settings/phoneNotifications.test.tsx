import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/mocks/server'
import { API } from '@/mocks/utils'
import { renderRoute, signInAsDemo } from '@/test/utils'

// A valid-looking P-256 public key (65 bytes, base64url).
const KEY = 'B' + 'A'.repeat(86)

const defined: [object, string][] = []
function stub(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, configurable: true, writable: true })
  defined.push([target, key])
}

afterEach(() => {
  for (const [target, key] of defined.splice(0)) Reflect.deleteProperty(target, key)
})

/** A phone browser that supports Web Push; returns what the server was sent. */
function stubPhone({ userAgent }: { userAgent?: string } = {}) {
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    options: { applicationServerKey: null },
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'p', auth: 'a' },
    }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  }
  let current: typeof sub | null = null
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async () => (current = sub)),
  }
  const reg = { pushManager }
  stub(window, 'isSecureContext', true)
  stub(window, 'PushManager', function PushManager() {})
  const Notification = { permission: 'default', requestPermission: vi.fn() }
  Notification.requestPermission.mockImplementation(async () => {
    Notification.permission = 'granted'
    return 'granted'
  })
  stub(window, 'Notification', Notification)
  stub(navigator, 'serviceWorker', {
    register: vi.fn().mockResolvedValue(reg),
    ready: Promise.resolve(reg),
    getRegistration: vi.fn(async () => reg),
  })
  if (userAgent) stub(navigator, 'userAgent', userAgent)

  const sent: { subscribe: unknown[]; unsubscribe: unknown[]; test: number } = {
    subscribe: [],
    unsubscribe: [],
    test: 0,
  }
  let devices = 0
  server.use(
    http.get(`${API}/notifications/push`, () => HttpResponse.json({ public_key: KEY, devices })),
    http.post(`${API}/notifications/push/subscribe`, async ({ request }) => {
      sent.subscribe.push(await request.json())
      devices = 1
      return new HttpResponse(null, { status: 204 })
    }),
    http.post(`${API}/notifications/push/unsubscribe`, async ({ request }) => {
      sent.unsubscribe.push(await request.json())
      devices = 0
      return new HttpResponse(null, { status: 204 })
    }),
    http.post(`${API}/notifications/push/test`, () => {
      sent.test += 1
      return HttpResponse.json({ sent: 1 })
    }),
  )
  return { sent, pushManager, Notification }
}

async function card() {
  signInAsDemo()
  renderRoute('/settings')
  return within(await screen.findByRole('region', { name: 'Phone notifications' }))
}

describe('Phone notifications (Settings)', () => {
  it('explains when the server has no notification keys', async () => {
    const c = await card()
    expect(await c.findByText(/aren't set up on this server yet/)).toBeInTheDocument()
    expect(c.queryByRole('button', { name: /Turn on/ })).not.toBeInTheDocument()
  })

  it('turns notifications on for this phone, sends a test, and turns them off', async () => {
    const { sent, pushManager, Notification } = stubPhone()
    const c = await card()
    await userEvent.click(await c.findByRole('button', { name: 'Turn on for this device' }))
    expect(Notification.requestPermission).toHaveBeenCalled()
    expect(pushManager.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true }),
    )
    await waitFor(() =>
      expect(sent.subscribe).toEqual([
        { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } },
      ]),
    )
    expect(await c.findByText('On for this device')).toBeInTheDocument()

    await userEvent.click(c.getByRole('button', { name: 'Send a test' }))
    await waitFor(() => expect(sent.test).toBe(1))
    expect(await screen.findByText('Test sent to 1 device')).toBeInTheDocument()

    await userEvent.click(c.getByRole('button', { name: 'Turn off here' }))
    await waitFor(() =>
      expect(sent.unsubscribe).toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }]),
    )
    expect(await c.findByRole('button', { name: 'Turn on for this device' })).toBeInTheDocument()
  })

  it('tells iPhone users to add CreatorFlow to the Home Screen first', async () => {
    stubPhone({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15',
    })
    const c = await card()
    expect(await c.findByText(/add CreatorFlow to your Home Screen first/)).toBeInTheDocument()
    expect(c.queryByRole('button', { name: /Turn on/ })).not.toBeInTheDocument()
  })
})
