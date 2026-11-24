import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Note,
  PageHeader,
  ProgressBar,
  SkeletonCard,
  Tag,
  toast,
  type TagTone,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { PLATFORM_LABEL, formatDate, formatNumber, initials } from '@/lib/format'
import {
  useIntegrations,
  useMembers,
  useToggleIntegration,
  useUpdateProfile,
  useUsage,
} from '@/lib/queries'
import type { Role } from '@/lib/types'

const ROLE_TONE: Record<Role, TagTone> = {
  owner: 'violet',
  editor: 'teal',
  reviewer: 'orange',
  viewer: 'gray',
}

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
        <Field label="Email" hint="Email changes arrive with real accounts in Phase 2.">
          <Input value={me?.user.email ?? ''} readOnly disabled />
        </Field>
        <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
          Save profile
        </Button>
      </form>
    </Card>
  )
}

function MembersCard() {
  const { data, isPending, error, refetch } = useMembers()
  return (
    <Card>
      <CardTitle
        title="Workspace members"
        action={data && <span className="text-[10px] text-muted">{data.length} people</span>}
      />
      {isPending && <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && <EmptyState title="No members" />}
      {data && data.length > 0 && (
        <ul aria-label="Members" className="m-0 list-none p-0">
          {data.map((m) => (
            <li
              key={m.user.id}
              className="flex items-center gap-3 border-b border-line py-3 last:border-0"
            >
              <span
                aria-hidden
                className="grid size-[34px] shrink-0 place-items-center rounded-full bg-[#f7d9e8] text-[11px] font-extrabold text-[#8e3863]"
              >
                {initials(m.user.name)}
              </span>
              <div className="min-w-0 flex-1">
                <b className="block truncate text-[12px]">{m.user.name}</b>
                <span className="block truncate text-[11px] text-muted">{m.user.email}</span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Tag tone={ROLE_TONE[m.role]}>{m.role}</Tag>
                <span className="text-[10px] text-muted">Joined {formatDate(m.joined_at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Note>Inviting members and changing roles is planned (Stretch).</Note>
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

export function SettingsPage() {
  const ws = useActiveWorkspace()
  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        subtitle={
          ws ? `${ws.name} · you are ${ws.role === 'owner' ? 'an' : 'a'} ${ws.role}` : undefined
        }
      />
      <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-2">
        <ProfileCard />
        <MembersCard />
        <IntegrationsCard />
        <UsageCard />
      </div>
    </>
  )
}
