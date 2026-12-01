import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  Field,
  Input,
  Note,
  PageHeader,
  ProgressBar,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { PLATFORM_LABEL, formatNumber } from '@/lib/format'
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLE_TONE, can } from '@/lib/permissions'
import {
  useIntegrations,
  useRemoveMember,
  useToggleIntegration,
  useUpdateProfile,
  useUsage,
} from '@/lib/queries'
import { TeamCard } from './TeamCard'

const profileSchema = z.object({ name: z.string().trim().min(1, 'Name is required').max(80) })

function ProfileCard() {
  const { me, reloadMe } = useAuth()
  const update = useUpdateProfile()
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<{ name: string }>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: me?.user.name ?? '' },
  })

  const onSubmit = handleSubmit(async ({ name }) => {
    try {
      await update.mutateAsync({ name: name.trim() })
      await reloadMe()
      reset({ name: name.trim() })
      toast.success('Profile updated')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not update profile')
    }
  })

  return (
    <Card>
      <CardTitle title="Profile" />
      <form onSubmit={onSubmit} noValidate>
        <Field label="Name" error={errors.name?.message}>
          <Input autoComplete="name" {...register('name')} />
        </Field>
        <Field label="Email" hint="Your sign-in email can't be changed here.">
          <Input value={me?.user.email ?? ''} readOnly disabled />
        </Field>
        <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
          Save profile
        </Button>
      </form>
    </Card>
  )
}

function IntegrationsCard() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useIntegrations()
  const toggle = useToggleIntegration()
  const isOwner = ws?.role === 'owner'

  async function onToggle(platform: string, connect: boolean) {
    try {
      await toggle.mutateAsync({ platform, connect })
      toast.success(`${connect ? 'Connected' : 'Disconnected'} (simulated)`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not update the connection')
    }
  }

  return (
    <Card>
      <CardTitle title="Connected accounts" action={<Tag tone="gray">Simulated publishing</Tag>} />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data?.map((a) => (
        <div
          key={a.platform}
          className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0"
        >
          <div className="min-w-0 flex-1">
            <b className="block text-[12px]">{PLATFORM_LABEL[a.platform]}</b>
            <span className="text-[11px] text-muted">
              {a.connected ? (a.handle ?? 'Connected') : 'Not connected'}
            </span>
          </div>
          {a.simulated && <Tag tone="gray">Simulated</Tag>}
          {a.connected ? <Tag tone="green">Connected</Tag> : null}
          <Button
            size="sm"
            variant={a.connected ? 'ghost' : 'light'}
            disabled={!isOwner}
            loading={toggle.isPending && toggle.variables?.platform === a.platform}
            aria-label={`${a.connected ? 'Disconnect' : 'Connect'} ${PLATFORM_LABEL[a.platform]}`}
            onClick={() => onToggle(a.platform, !a.connected)}
          >
            {a.connected ? 'Disconnect' : 'Connect'}
          </Button>
        </div>
      ))}
      <Note>
        {isOwner
          ? 'Publishing is simulated (ADR 0003): no real posts are made and no platform tokens are stored.'
          : 'Only workspace owners can manage connected accounts.'}
      </Note>
    </Card>
  )
}

function UsageCard() {
  const { data, isPending, error, refetch } = useUsage()
  return (
    <Card>
      <CardTitle
        title="API usage"
        action={data && <span className="text-[10px] text-muted">{data.period}</span>}
      />
      {isPending && <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && (
        <>
          <dl className="m-0 grid grid-cols-3 gap-3">
            {[
              ['Generations', formatNumber(data.generations)],
              ['LLM calls', formatNumber(data.llm_calls)],
              ['Tokens', formatNumber(data.tokens)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md bg-bg p-3">
                <dt className="text-[10px] text-muted">{k}</dt>
                <dd className="m-0 text-[16px] font-extrabold">{v}</dd>
              </div>
            ))}
          </dl>
          <ProgressBar
            label="Spend vs monthly budget"
            value={(data.cost_usd / data.budget_usd) * 100}
            valueLabel={`$${data.cost_usd.toFixed(2)} of $${data.budget_usd.toFixed(0)}`}
            className="mt-2"
          />
          <Note>Generation stops when the monthly LLM budget is reached.</Note>
        </>
      )}
    </Card>
  )
}

/** Non-owners: what their role allows, and a way to leave the workspace. */
function YourRoleCard() {
  const { me, reloadMe } = useAuth()
  const ws = useActiveWorkspace()
  const remove = useRemoveMember()
  const navigate = useNavigate()
  const [leaving, setLeaving] = useState(false)
  if (!ws || !me) return null
  return (
    <Card>
      <CardTitle
        title="Your role"
        action={<Tag tone={ROLE_TONE[ws.role]}>{ROLE_LABEL[ws.role]}</Tag>}
      />
      <p className="mt-0 text-[12px]">{ROLE_DESCRIPTION[ws.role]}</p>
      <Note>Only the workspace owner can change roles or invite people.</Note>
      <Button variant="ghost" className="mt-2" onClick={() => setLeaving(true)}>
        Leave {ws.name}
      </Button>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={`Leave ${ws.name}?`}
        description="You lose access right away. The owner can invite you again."
        confirmLabel="Leave workspace"
        destructive
        onConfirm={async () => {
          try {
            await remove.mutateAsync(me.user.id)
            await reloadMe()
            toast.success(`You left ${ws.name}`)
            void navigate('/')
          } catch (e) {
            toast.error(e instanceof ApiError ? e.message : 'Could not leave the workspace')
          }
        }}
      />
    </Card>
  )
}

export function SettingsPage() {
  const ws = useActiveWorkspace()
  const isOwner = can(ws?.role, 'team.manage')
  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        subtitle={
          ws
            ? `${ws.name} · you are ${ws.role === 'reviewer' ? 'a' : 'an'} ${ROLE_LABEL[ws.role].toLowerCase()}`
            : undefined
        }
      />
      <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-2">
        <ProfileCard />
        {isOwner ? (
          <>
            <UsageCard />
            <TeamCard />
            <IntegrationsCard />
          </>
        ) : (
          <YourRoleCard />
        )}
      </div>
    </>
  )
}
