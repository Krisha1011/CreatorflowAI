import { Gauge, Settings, ShieldCheck, UserRound } from 'lucide-react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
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
import { LegalLinks } from '@/features/legal/LegalPages'
import { ApiError } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLE_TONE, can } from '@/lib/permissions'
import {
  useRemoveMember,
  useSetImageLimit,
  useSetReelLimit,
  useUpdateProfile,
  useUsage,
} from '@/lib/queries'
import { PasswordCard, WorkspaceCard } from './AccountCards'
import { ConnectedAccountsCard } from './ConnectedAccountsCard'
import { DeleteAccountCard } from './DeleteAccountCard'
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
      <CardTitle title="Profile" icon={<UserRound />} />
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

/** Owner: how many images (or reels) the workspace may make per month (0 = none). */
function MonthlyLimit({
  current,
  what,
  max,
  set,
}: {
  current: number
  what: 'image' | 'reel'
  max: number
  set: ReturnType<typeof useSetImageLimit>
}) {
  const [value, setValue] = useState(String(current))
  const n = Number(value)
  const valid = Number.isInteger(n) && n >= 0 && n <= max
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          await set.mutateAsync(n)
          toast.success(`Monthly ${what} limit set to ${n}`)
        } catch (err) {
          toast.error(err instanceof ApiError ? err.message : 'Could not save the limit')
        }
      }}
    >
      <Field label={`Monthly ${what} limit`} className="my-0 w-40">
        <Input
          type="number"
          min={0}
          max={max}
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
  const setImageLimit = useSetImageLimit()
  const setReelLimit = useSetReelLimit()
  return (
    <Card>
      <CardTitle
        title="AI usage"
        icon={<Gauge />}
        tone="sage"
        action={data && <span className="text-[11.5px] text-muted">{data.period}</span>}
      />
      {isPending && <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && (
        <>
          <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Posts made', formatNumber(data.generations)],
              ['AI requests', formatNumber(data.llm_calls)],
              ['Words processed', `~${formatNumber(Math.round(data.tokens * 0.75))}`],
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
          {ws?.role === 'owner' && (
            <MonthlyLimit
              key={data.image_limit}
              current={data.image_limit}
              what="image"
              max={1000}
              set={setImageLimit}
            />
          )}
          <ProgressBar
            label="Reels this month"
            value={data.reel_limit ? (data.reels_made / data.reel_limit) * 100 : 100}
            valueLabel={`${data.reels_made} of ${data.reel_limit}`}
            className="mt-2"
          />
          {ws?.role === 'owner' && (
            <MonthlyLimit
              key={`r${data.reel_limit}`}
              current={data.reel_limit}
              what="reel"
              max={500}
              set={setReelLimit}
            />
          )}
          <Note>
            Real AI calls this month in this workspace. Cost is estimated from the models&apos;
            prices (text per token, about $0.03 per image); the budget is a target, not a hard stop.
            When the image limit is reached, posts are still written, without images. A reel counts
            once, the first time it is made.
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
        icon={<ShieldCheck />}
        tone="sage"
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
  const { hash } = useLocation()
  // Links like /settings#connected (from Competitors, Insights) land on that card.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])
  const isOwner = can(ws?.role, 'team.manage')
  return (
    <>
      <PageHeader
        title="Settings"
        icon={<Settings />}
        subtitle={
          ws
            ? `${ws.name} · you are ${ws.role === 'reviewer' ? 'a' : 'an'} ${ROLE_LABEL[ws.role].toLowerCase()}`
            : undefined
        }
      />
      {/* Columns that pack the cards tightly: no gap under a short card. */}
      <div className="columns-1 gap-3 min-[950px]:columns-2 min-[1500px]:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
        {/* Most-needed first: Instagram unlocks publishing, Competitors and Insights. */}
        {isOwner && (
          <div id="connected" className="scroll-mt-24">
            <ConnectedAccountsCard />
          </div>
        )}
        <ProfileCard />
        {isOwner ? (
          <>
            <WorkspaceCard />
            <TeamCard />
          </>
        ) : (
          <YourRoleCard />
        )}
        <PasswordCard />
        <PhoneNotificationsCard />
        {isOwner && <UsageCard />}
        <div id="delete-account" className="scroll-mt-24">
          <DeleteAccountCard />
        </div>
      </div>
      <LegalLinks className="mt-4" />
    </>
  )
}
