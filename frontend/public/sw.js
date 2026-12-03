/*
 * CreatorFlow service worker: shows phone notifications (Web Push) even when the app
 * is closed, and opens the right page when one is tapped. It caches nothing.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'CreatorFlow', {
      body: data.body || '',
      tag: data.tag,
      renotify: Boolean(data.tag),
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      data: { url: data.url || '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(
    (event.notification.data && event.notification.data.url) || '/',
    self.location.origin,
  )
  if (target.origin !== self.location.origin) return // only ever open CreatorFlow itself
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if (new URL(client.url).origin !== target.origin) continue
        try {
          await client.focus()
          if ('navigate' in client) await client.navigate(target.href)
          return
        } catch {
          break // not controlled by this worker yet: open a fresh window instead
        }
      }
      await self.clients.openWindow(target.href)
    })(),
  )
})
