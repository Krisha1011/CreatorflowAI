import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { useAuth } from '@/app/auth'
import { Button, Field, Input, PasswordInput } from '@/components/ui'
import { applyApiError } from '@/lib/formErrors'
import { AuthCard } from './AuthCard'
import { passwordError, newPassword } from './password'
import { PasswordChecklist } from './PasswordChecklist'

const schema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(80),
  email: z.email('Enter a valid email'),
  password: newPassword,
  workspace_name: z.string().trim().min(1, 'Enter your brand or business name').max(80),
})
type Values = z.infer<typeof schema>

export function SignupPage() {
  const { signup } = useAuth()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) })
  const typed = useWatch({ control, name: 'password' }) ?? ''

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null)
    try {
      await signup({
        ...values,
        name: values.name.trim(),
        workspace_name: values.workspace_name.trim(),
      })
    } catch (e) {
      // Server problems with one field (taken or unusable email, weak password) go under it.
      setFormError(
        applyApiError(
          e,
          ['name', 'email', 'password', 'workspace_name'] as const,
          setError,
          'Could not create your account.',
        ),
      )
    }
  })

  return (
    <AuthCard title="Create your account" subtitle="Set up your brand and start creating.">
      <form onSubmit={onSubmit} noValidate>
        <Field label="Your name" error={errors.name?.message}>
          <Input autoComplete="name" {...register('name')} />
        </Field>
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" error={passwordError(errors.password?.message)}>
          <PasswordInput autoComplete="new-password" {...register('password')} />
        </Field>
        <PasswordChecklist value={typed} invalid={!!errors.password} />
        <Field label="Brand or business name" error={errors.workspace_name?.message}>
          <Input autoComplete="organization" {...register('workspace_name')} />
        </Field>
        {formError && (
          <p
            role="alert"
            className="mb-3 rounded-sm bg-red-soft px-3 py-2 text-[12.5px] text-red-ink"
          >
            {formError}
          </p>
        )}
        <Button type="submit" className="mt-1 w-full" loading={isSubmitting}>
          Create account
        </Button>
        <p className="mt-3 mb-0 text-center text-[12.5px] text-muted">
          By creating an account you agree to the{' '}
          <Link to="/terms" className="font-semibold text-primary-ink">
            terms
          </Link>{' '}
          and{' '}
          <Link to="/privacy" className="font-semibold text-primary-ink">
            privacy policy
          </Link>
          .
        </p>
      </form>
      <p className="mt-4 text-center text-[13px] text-muted">
        Already have an account?{' '}
        <Link to="/login" className="font-bold text-primary-ink">
          Sign in
        </Link>
      </p>
    </AuthCard>
  )
}
