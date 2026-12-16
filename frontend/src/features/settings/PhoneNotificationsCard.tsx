import { BellRing, Share, SquarePlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Card, CardTitle, Note, SkeletonCard, Tag, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { can } from '@/lib/permissions'
import {
  PushPermissionError,
  currentSubscription,
  isIOS,
  permission,
  pushSupport,
  subscribeThisDevice,
  unsubscribeThisDevice,
} from '@/lib/push'
import { usePushStatus, usePushSubscription } from '@/lib/queries'

const devicesText = (n: number) => `${n} device${n === 1 ? '' : 's'}`

/** Lock-screen notifications for posting reminders, on this phone or computer. */
export function PhoneNotificationsCard() {
  const ws = useActiveWorkspace()
  const poster = can(ws?.role, 'content.post')
  const status = usePushStatus()
  const push = usePushSubscription()
  const support = pushSupport()
  // undefined = still checking this device
  const [onHere, setOnHere] = useState<boolean | undefined>(support === 'ok' ? undefined : false)
  const [blocked, setBlocked] = useState(permission() === 'denied')
  const [busy, setBusy] = useState(false)
  const { mutate: resave } = push.subscribe
  const serverKey = status.data?.public_key

  // Already on here: make sure the server still has this device (idempotent).
  useEffect(() => {
    if (support !== 'ok' || !serverKey) return
    let alive = true
    void currentSubscription()
      .then((sub) => {
        if (!alive) return
        setOnHere(!!sub && permission() === 'granted')
        if (sub && permission() === 'granted') resave(sub.toJSON())
      })
      .catch(() => alive && setOnHere(false))
    return () => {
      alive = false
    }
  }, [support, serverKey, resave])

  async function turnOn() {
    if (!serverKey) return
    setBusy(true)
    try {
      const sub = await subscribeThisDevice(serverKey)
      await push.subscribe.mutateAsync(sub)
      setOnHere(true)
      toast.success('Phone notifications are on for this device')
    } catch (e) {
      if (e instanceof PushPermissionError) {
        setBlocked(permission() === 'denied')
        toast.error('Notifications were not allowed')
      } else {
        toast.error(e instanceof ApiError ? e.message : 'Could not turn on notifications here')
      }
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    setBusy(true)
    try {
      const endpoint = await unsubscribeThisDevice()
      if (endpoint) await push.unsubscribe.mutateAsync(endpoint)
      setOnHere(false)
      toast.success('Phone notifications are off for this device')
    } catch {
      toast.error('Could not turn notifications off')
    } finally {
      setBusy(false)
    }
  }

  async function sendTest() {
    try {
      const { sent } = await push.test.mutateAsync()
      if (sent) toast.success(`Test sent to ${devicesText(sent)}`)
      else toast.error('No device got it. Turn notifications off and on again here.')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send a test')
    }
  }

  const devices = status.data?.devices ?? 0
  return (
    <Card role="region" aria-label="Phone notifications">
      <CardTitle
        title="Phone notifications"
        icon={<BellRing />}
        tone="amber"
        action={
          onHere ? (
            <Tag tone="sage">On for this device</Tag>
          ) : devices > 0 ? (
            <Tag tone="gray">On for {devicesText(devices)}</Tag>
          ) : null
        }
      />
      <p className="mt-0 mb-3 text-[13px] text-muted">
        {poster
          ? "Get a lock-screen alert when it's time to post, a morning reminder of the posts due that day, and a ping when something needs your review, even when CreatorFlow is closed."
          : 'Get a lock-screen alert when something needs your review, even when CreatorFlow is closed. Posting reminders go to the workspace owner.'}
      </p>

      {status.isPending ? (
        <SkeletonCard lines={2} className="border-0 p-0 shadow-none" />
      ) : !serverKey || support === 'mocks' ? (
        <Note>
          Phone notifications aren&apos;t set up on this server yet. The workspace owner adds the
          notification keys (VAPID) to the server&apos;s settings.
        </Note>
      ) : support === 'insecure' ? (
        <Note>Open CreatorFlow from its https:// link to turn notifications on.</Note>
      ) : support === 'ios-install' ? (
        <div className="text-[13px]">
          <b className="block">On iPhone, add CreatorFlow to your Home Screen first:</b>
          <ol className="mt-1.5 mb-0 list-decimal space-y-1 pl-5 text-muted">
            <li>
              In Safari, tap Share{' '}
              <Share aria-label="(the share icon)" className="inline size-3.5" />
            </li>
            <li>
              Tap Add to Home Screen{' '}
              <SquarePlus aria-label="(the plus icon)" className="inline size-3.5" />, then Add
            </li>
            <li>Open CreatorFlow from your Home Screen, sign in, and come back to Settings</li>
          </ol>
        </div>
      ) : support === 'unsupported' ? (
        <Note>
          This browser can&apos;t show notifications.
          {isIOS() ? ' Update your iPhone to iOS 16.4 or later.' : ' Try Chrome on your phone.'}
        </Note>
      ) : blocked && !onHere ? (
        <Note>
          Notifications are blocked for CreatorFlow in this browser. Allow them in the site&apos;s
          settings (the icon next to the address, or your phone&apos;s Settings → Notifications),
          then reload this page.
        </Note>
      ) : onHere === undefined ? (
        <SkeletonCard lines={1} className="border-0 p-0 shadow-none" />
      ) : onHere ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void sendTest()} loading={push.test.isPending}>
            Send a test
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void turnOff()} loading={busy}>
            Turn off here
          </Button>
        </div>
      ) : (
        <Button size="sm" onClick={() => void turnOn()} loading={busy}>
          <BellRing aria-hidden className="size-4" />
          Turn on for this device
        </Button>
      )}
    </Card>
  )
}
