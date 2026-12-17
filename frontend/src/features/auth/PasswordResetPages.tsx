import { zodResolver } from '@hookform/resolvers/zod'
import { MailCheck } from 'lucide-react'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { z } from 'zod'
import { Button, Field, Input, PasswordInput, toast } from '@/components/ui'
import { api } from '@/lib/api'
import { applyApiError } from '@/lib/formErrors'
import { AuthCard } from './AuthCard'
import { passwordError, newPassword } from './password'
import { PasswordChecklist } from './PasswordChecklist'

function FormError({ children }: { children: string | null }) {
  if (!children) return null
  return (
    <p role="alert" className="mb-3 rounded-sm bg-red-soft px-3 py-2 text-[12.5px] text-red-ink">
      {children}
    </p>
  )
}

function BackToSignIn() {
  return (
    <p className="mt-4 text-center text-[13px] text-muted">
      Remembered it?{' '}
      <Link to="/login" className="font-bold text-primary-ink">
        Sign in
      </Link>
    </p>
  )
}

const requestSchema = z.object({ email: z.email('Enter a valid email') })

/** /forgot-password: ask for a reset link. Always says "sent", so it never reveals who has an account. */
export function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ email: string }>({ resolver: zodResolver(requestSchema) })

  const onSubmit = handleSubmit(async ({ email }) => {
    setFormError(null)
    try {
      await api.post('/auth/password-reset/request', { email })
      setSentTo(email)
    } catch (e) {
      setFormError(applyApiError(e, ['email'] as const, setError, 'Could not send the link.'))
    }
  })

  if (sentTo) {
    return (
      <AuthCard title="Check your email" subtitle="We sent a link to reset your password.">
        <div className="flex items-start gap-3 rounded-md bg-sage-soft p-3.5 text-[13px] text-sage-ink">
          <MailCheck aria-hidden className="mt-0.5 size-5 shrink-0" />
          <p className="m-0">
            If <b>{sentTo}</b> has an account, the link is on its way. It works once, for one hour.
            Check your spam folder if you don&apos;t see it.
          </p>
        </div>
        <Button variant="light" className="mt-4 w-full" onClick={() => setSentTo(null)}>
          Use a different email
        </Button>
        <BackToSignIn />
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="Reset your password"
      subtitle="Enter your email and we'll send you a link to choose a new one."
    >
      <form onSubmit={onSubmit} noValidate>
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="email" autoFocus {...register('email')} />
        </Field>
        <FormError>{formError}</FormError>
        <Button type="submit" className="mt-1 w-full" loading={isSubmitting}>
          Send reset link
        </Button>
      </form>
      <BackToSignIn />
    </AuthCard>
  )
}

const resetSchema = z.object({ password: newPassword })

/** /reset-password?token=…: the link from the email. */
export function ResetPasswordPage() {
  const token = useSearchParams()[0].get('token') ?? ''
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ password: string }>({ resolver: zodResolver(resetSchema) })
  const typed = useWatch({ control, name: 'password' }) ?? ''

  const onSubmit = handleSubmit(async ({ password }) => {
    setFormError(null)
    try {
      await api.post('/auth/password-reset/confirm', { token, password })
      toast.success('Password changed. Sign in with your new password.')
      void navigate('/login', { replace: true })
    } catch (e) {
      setFormError(
        applyApiError(e, ['password'] as const, setError, 'Could not change the password.'),
      )
    }
  })

  if (!token) {
    return (
      <AuthCard title="This link is incomplete" subtitle="Open the link from the email again.">
        <Link to="/forgot-password" className="text-[13px] font-bold text-primary-ink">
          Ask for a new link
        </Link>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Choose a new password" subtitle="You'll sign in with it from now on.">
      <form onSubmit={onSubmit} noValidate>
        <Field label="New password" error={passwordError(errors.password?.message)}>
          <PasswordInput autoComplete="new-password" autoFocus {...register('password')} />
        </Field>
        <PasswordChecklist value={typed} invalid={!!errors.password} />
        <FormError>{formError}</FormError>
        {formError && (
          <p className="-mt-1 mb-3 text-[12.5px]">
            <Link to="/forgot-password" className="font-semibold text-primary-ink">
              Ask for a new link
            </Link>
          </p>
        )}
        <Button type="submit" className="mt-1 w-full" loading={isSubmitting}>
          Save new password
        </Button>
      </form>
      <BackToSignIn />
    </AuthCard>
  )
}
