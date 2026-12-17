import { AlertTriangle, Camera, Link2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  Note,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { can } from '@/lib/permissions'
import { useConnectInstagram, useDisconnectInstagram, useIntegrations } from '@/lib/queries'

/** After Meta's login the server sends people back here with ?instagram=… */
function useLoginResult() {
  const [params, setParams] = useSearchParams()
  const shown = useRef(false)
  useEffect(() => {
    const result = params.get('instagram')
    if (!result || shown.current) return
    shown.current = true
    if (result === 'connected') toast.success('Instagram connected')
    else if (result === 'cancelled') toast('Instagram wasn’t connected')
    else toast.error(params.get('reason') || 'Instagram couldn’t be connected')
    const next = new URLSearchParams(params)
    next.delete('instagram')
    next.delete('reason')
    setParams(next, { replace: true })
  }, [params, setParams])
}

/** Starts Meta's login right away, from any page that needs Instagram (no detour via Settings). */
export function ConnectInstagramButton({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const connect = useConnectInstagram()
  return (
    <Button
      size={size === 'sm' ? 'sm' : undefined}
      loading={connect.isPending}
      onClick={async () => {
        try {
          const { url } = await connect.mutateAsync()
          window.location.assign(url)
        } catch (e) {
          toast.error(e instanceof ApiError ? e.message : 'Could not start connecting')
        }
      }}
    >
      <Camera aria-hidden />
      Connect Instagram
    </Button>
  )
}

export function ConnectedAccountsCard() {
  useLoginResult()
  const ws = useActiveWorkspace()
  const owner = can(ws?.role, 'content.post')
  const { data, isPending, error, refetch } = useIntegrations()
  const connect = useConnectInstagram()
  const disconnect = useDisconnectInstagram()
  const [confirm, setConfirm] = useState(false)
  const ig = data?.instagram
  const account = ig?.account
  // Connected, but the saved login stopped working: posting and onboarding can't use it.
  const broken = !!account?.needs_reconnect

  async function start() {
    try {
      const { url } = await connect.mutateAsync()
      window.location.assign(url)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start connecting')
    }
  }

  return (
    <Card>
      <CardTitle title="Connected accounts" icon={<Link2 />} tone="rose" />
      {isPending && <SkeletonCard lines={2} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {ig && (
        <div className="flex flex-wrap items-center gap-3 py-1">
          {account?.picture_url ? (
            <img src={account.picture_url} alt="" className="size-9 rounded-full object-cover" />
          ) : (
            <span className="grid size-9 place-items-center rounded-full bg-primary-soft text-primary-ink">
              <Camera aria-hidden className="size-[18px]" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <b className="block text-[13px]">Instagram</b>
            <span className="text-[12.5px] text-muted">
              {account ? `@${account.username}` : 'Not connected'}
            </span>
          </div>
          {broken && owner ? (
            <Button size="sm" onClick={() => void start()} loading={connect.isPending}>
              Reconnect
            </Button>
          ) : broken ? (
            <Tag tone="amber">Needs reconnecting</Tag>
          ) : account ? (
            owner ? (
              <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
                Disconnect
              </Button>
            ) : (
              <Tag tone="sage">Connected</Tag>
            )
          ) : ig.available && owner ? (
            <Button size="sm" onClick={() => void start()} loading={connect.isPending}>
              Connect Instagram
            </Button>
          ) : null}
        </div>
      )}
      {broken && (
        <p
          role="alert"
          className="mt-2 mb-0 flex items-start gap-2 rounded-[12px] border border-amber-ink/25 bg-amber-soft px-3 py-2 text-[12.5px] text-amber-ink"
        >
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {account?.problem ?? 'The Instagram login stopped working.'}{' '}
            {owner
              ? 'Until you reconnect, posts are not sent and onboarding can’t read your account.'
              : 'Ask the owner to reconnect it.'}
          </span>
        </p>
      )}
      {ig && !broken && (
        <Note>
          {account
            ? 'Scheduled Instagram posts go out by themselves at their time. Other platforms: you get a reminder to post from your phone.'
            : ig.available
              ? owner
                ? 'Connect your Instagram professional (Business or Creator) account and scheduled posts go out by themselves.'
                : 'The owner can connect Instagram so posts go out by themselves.'
              : 'Posts are shared from your phone: at a post’s time you get a reminder, tap Post to Instagram, then I posted it.'}
        </Note>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Disconnect Instagram?"
        description="Scheduled posts won't go out by themselves any more; you'll get a reminder to post them from your phone instead."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          try {
            await disconnect.mutateAsync()
            toast.success('Instagram disconnected')
          } catch (e) {
            toast.error(e instanceof ApiError ? e.message : 'Could not disconnect')
          }
        }}
      />
    </Card>
  )
}
