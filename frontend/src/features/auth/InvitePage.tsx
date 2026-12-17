import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router'
import { z } from 'zod'
import { useAuth } from '@/app/auth'
import { Button, Field, Input, PasswordInput, SkeletonCard, Tag, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { ROLE_DESCRIPTION, ROLE_LABEL } from '@/lib/permissions'
import { useInvitePreview } from '@/lib/queries'
import type { InvitationPreview } from '@/lib/types'
import { AuthCard } from './AuthCard'
import { passwordError, newPassword } from './password'
import { PasswordChecklist } from './PasswordChecklist'
import { Arrow } from '@/components/ui/Arrow'

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(80),
  password: newPassword,
})
type SignupValues = z.infer<typeof signupSchema>

function FormError({ children }: { children: string | null }) {
  if (!children) return null
  return (
    <p role="alert" className="mb-3 rounded-sm bg-red-soft px-3 py-2 text-[12.5px] text-red-ink">
      {children}
    </p>
  )
}

function Summary({ invite }: { invite: InvitationPreview }) {
  return (
    <div className="my-3 rounded-md bg-bg p-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <b>{invite.workspace_name}</b>
        <Tag tone="primary">{ROLE_LABEL[invite.role]}</Tag>
      </div>
      <p className="mt-1.5 mb-0 text-muted">{ROLE_DESCRIPTION[invite.role]}</p>
      <p className="mt-1.5 mb-0 text-[12.5px] text-muted">
        For <b className="text-ink">{invite.email}</b>
        {invite.invited_by_name ? ` · invited by ${invite.invited_by_name}` : ''} · expires{' '}
        {formatDate(invite.expires_at)}
      </p>
    </div>
  )
}

/** New to CreatorFlow: create an account with the invited email and join directly. */
function JoinForm({ token, invite }: { token: string; invite: InvitationPreview }) {
  const { signup } = useAuth()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignupValues>({ resolver: zodResolver(signupSchema) })
  const typed = useWatch({ control, name: 'password' }) ?? ''

  const onSubmit = handleSubmit(async ({ name, password }) => {
    setFormError(null)
    try {
      await signup({ name: name.trim(), email: invite.email, password, invite_token: token })
      toast.success(`Welcome to ${invite.workspace_name}!`)
      void navigate('/', { replace: true })
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Could not create your account.')
    }
  })

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Create your account">
      <Field label="Email" hint="The invitation is for this email">
        <Input type="email" value={invite.email} readOnly disabled />
      </Field>
      <Field label="Your name" error={errors.name?.message}>
        <Input autoComplete="name" {...register('name')} />
      </Field>
      <Field label="Password" error={passwordError(errors.password?.message)}>
        <PasswordInput autoComplete="new-password" {...register('password')} />
      </Field>
      <PasswordChecklist value={typed} invalid={!!errors.password} />
      <FormError>{formError}</FormError>
      <Button type="submit" className="mt-1 w-full" loading={isSubmitting}>
        Create account &amp; join
      </Button>
    </form>
  )
}

const CLOSED: Record<string, string> = {
  accepted: 'This invitation was already used. Sign in to open the workspace.',
  revoked: 'The workspace owner cancelled this invitation.',
  expired: 'This invitation has expired. Ask the workspace owner to resend it.',
}

/**
 * /invite/:token — shows which workspace and role the link is for, then lets the
 * person create an account, sign in, or (already signed in) accept.
 */
export function InvitePage() {
  const { token = '' } = useParams()
  const { status, me, acceptInvite, logout } = useAuth()
  const navigate = useNavigate()
  const preview = useInvitePreview(token)
  const [accepting, setAccepting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const invite = preview.data

  if (preview.isPending || status === 'loading') {
    return (
      <AuthCard title="Team invitation" subtitle="Checking your invitation…">
        <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />
      </AuthCard>
    )
  }

  if (!invite) {
    const notFound = preview.error instanceof ApiError && preview.error.status === 404
    return (
      <AuthCard
        title="Invitation not found"
        subtitle={
          notFound
            ? "This invitation link isn't valid. It may have been replaced by a newer one."
            : 'We could not load this invitation. Try again in a moment.'
        }
      >
        <Link to="/" className="text-[13px] font-bold text-primary-ink">
          Go to CreatorFlow <Arrow />
        </Link>
      </AuthCard>
    )
  }

  const title = `Join ${invite.workspace_name}`
  const subtitle = `${invite.invited_by_name ?? 'The owner'} invited you to collaborate on CreatorFlow AI.`

  if (invite.status !== 'pending') {
    return (
      <AuthCard title={title} subtitle={CLOSED[invite.status] ?? ''}>
        <Summary invite={invite} />
        <Link to="/" className="text-[13px] font-bold text-primary-ink">
          Go to CreatorFlow <Arrow />
        </Link>
      </AuthCard>
    )
  }

  if (status === 'authenticated' && me) {
    const sameEmail = me.user.email.toLowerCase() === invite.email.toLowerCase()
    return (
      <AuthCard title={title} subtitle={subtitle}>
        <Summary invite={invite} />
        {sameEmail ? (
          <>
            <FormError>{formError}</FormError>
            <Button
              className="w-full"
              loading={accepting}
              onClick={async () => {
                setAccepting(true)
                setFormError(null)
                try {
                  const ws = await acceptInvite(token)
                  toast.success(`You joined ${ws.name} as ${ROLE_LABEL[ws.role].toLowerCase()}`)
                  void navigate('/', { replace: true })
                } catch (e) {
                  setFormError(e instanceof ApiError ? e.message : 'Could not accept the invite.')
                  setAccepting(false)
                }
              }}
            >
              Accept invitation
            </Button>
          </>
        ) : (
          <>
            <p className="text-[13px]">
              You&apos;re signed in as <b>{me.user.email}</b>, but this invitation is for{' '}
              <b>{invite.email}</b>.
            </p>
            <Button variant="light" className="w-full" onClick={() => void logout()}>
              Sign out and continue as {invite.email}
            </Button>
          </>
        )}
      </AuthCard>
    )
  }

  return (
    <AuthCard title={title} subtitle={subtitle}>
      <Summary invite={invite} />
      {invite.account_exists ? (
        <>
          <p className="text-[13px]">
            You already have a CreatorFlow account. Sign in as <b>{invite.email}</b> to accept.
          </p>
          <Button
            className="w-full"
            onClick={() => void navigate('/login', { state: { from: `/invite/${token}` } })}
          >
            Sign in to accept
          </Button>
        </>
      ) : (
        <JoinForm token={token} invite={invite} />
      )}
    </AuthCard>
  )
}
