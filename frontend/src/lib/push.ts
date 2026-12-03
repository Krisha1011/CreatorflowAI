/**
 * Phone notifications (Web Push) on this device: support checks and the browser's
 * subscription. The server side lives under /notifications/push.
 */

export type PushSupport = 'ok' | 'insecure' | 'ios-install' | 'unsupported' | 'mocks'

const MOCKS = ['true', 'partial'].includes(String(import.meta.env.VITE_USE_MOCKS))

export function isIOS(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

function isInstalled(): boolean {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone
  return standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true
}

/** Can this browser get phone notifications right now, and if not, why not. */
export function pushSupport(): PushSupport {
  // The mock API runs as a service worker too; there can only be one.
  if (MOCKS) return 'mocks'
  if (!window.isSecureContext) return 'insecure'
  // iPhone and iPad: only apps added to the Home Screen can get notifications.
  if (isIOS() && !isInstalled()) return 'ios-install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return 'unsupported'
  return 'ok'
}

export function permission(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported'
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false
  const x = new Uint8Array(a)
  return x.every((v, i) => v === b[i])
}

/** This device's current subscription, if notifications are on here. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

export class PushPermissionError extends Error {}

/**
 * Ask for permission and subscribe this device. Must be called straight from a tap:
 * phones only show the permission prompt for a user action.
 */
export async function subscribeThisDevice(publicKey: string): Promise<PushSubscriptionJSON> {
  const answer = await Notification.requestPermission()
  if (answer !== 'granted') throw new PushPermissionError(answer)
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  const reg = await navigator.serviceWorker.ready
  const key = keyBytes(publicKey)
  let sub = await reg.pushManager.getSubscription()
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe() // the server's keys changed
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  return sub.toJSON()
}

/** Turn notifications off on this device; returns the endpoint that was dropped. */
export async function unsubscribeThisDevice(): Promise<string | null> {
  const sub = await currentSubscription()
  if (!sub) return null
  await sub.unsubscribe()
  return sub.endpoint
}
