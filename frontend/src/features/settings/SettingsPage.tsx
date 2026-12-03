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
  useSetImageLimit,
  useUpdateProfile,
  useUsage,
} from '@/lib/queries'
import { PhoneNotificationsCard } from './PhoneNotificationsCard'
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

/** Real account connections don't exist yet: publishing is simulated (ADR 0003). */
function IntegrationsCard() {
  const { data, isPending, error, refetch } = useIntegrations()
  return (
    <Card>
      <CardTitle title="Connected accounts" action={<Tag tone="gray">Post from your phone</Tag>} />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data?.map((a) => (
        <div
          key={a.platform}
          className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0"
        >
          <div className="min-w-0 flex-1">
            <b className="block text-[13px]">{PLATFORM_LABEL[a.platform]}</b>
            <span className="text-[12.5px] text-muted">
              {a.connected ? (a.handle ?? 'Connected') : 'Not connected'}
            </span>
          </div>
          {a.connected ? (
            <Tag tone="sage">Connected</Tag>
          ) : (
            <Tag tone="gray">Connecting comes later</Tag>
          )}
        </div>
      ))}
      <Note>
        No account is connected yet, so CreatorFlow never posts by itself. When a post&apos;s time
        comes you get a reminder: open the post on your phone, tap Post to Instagram (or another
        app), share it there, then tap I posted it. No account passwords or tokens are stored.
      </Note>
    </Card>
  )
}

/** Owner: how many images the workspace may make per month (0 = no images). */
function ImageLimit({ current }: { current: number }) {
  const set = useSetImageLimit()
  const [value, setValue] = useState(String(current))
  const n = Number(value)
  const valid = Number.isInteger(n) && n >= 0 && n <= 1000
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          await set.mutateAsync(n)
          toast.success(`Monthly image limit set to ${n}`)
        } catch (err) {
          toast.error(err instanceof ApiError ? err.message : 'Could not save the limit')
        }
      }}
    >
      <Field label="Monthly image limit" className="my-0 w-40">
        <Input
          type="number"
          min={0}
          max={1000}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      <Button
        type="submit"
        size="sm"
        variant="light"
        loading={set.isPending}
        disabled={!valid || n === current}
      >
        Save limit
      </Button>
    </form>
  )
}

function UsageCard() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useUsage()
  return (
    <Card>
      <CardTitle
        title="API usage"
        action={data && <span className="text-[11.5px] text-muted">{data.period}</span>}
      />
      {isPending && <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && (
        <>
          <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Generations', formatNumber(data.generations)],
              ['LLM calls', formatNumber(data.llm_calls)],
              ['Tokens', formatNumber(data.tokens)],
              ['Images', formatNumber(data.images_generated)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md bg-bg p-3">
                <dt className="text-[11.5px] text-muted">{k}</dt>
                <dd className="font-display m-0 text-[18px] font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <ProgressBar
            label="Spend vs monthly budget"
            value={(data.cost_usd / data.budget_usd) * 100}
            valueLabel={`$${data.cost_usd.toFixed(2)} of $${data.budget_usd.toFixed(0)}`}
            className="mt-2"
          />
          <ProgressBar
            label="Images this month"
            value={data.image_limit ? (data.images_generated / data.image_limit) * 100 : 100}
            valueLabel={`${data.images_generated} of ${data.image_limit}`}
            className="mt-2"
          />
          {ws?.role === 'owner' && <ImageLimit key={data.image_limit} current={data.image_limit} />}
          <Note>
            Real AI calls this month in this workspace. Cost is estimated from the models&apos;
            prices (text per token, about $0.03 per image); the budget is a target, not a hard stop.
            When the image limit is reached, posts are still written, without images.
          </Note>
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
      <p className="mt-0 text-[13px]">{ROLE_DESCRIPTION[ws.role]}</p>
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
        <PhoneNotificationsCard />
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
