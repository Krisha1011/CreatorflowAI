import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { useAuth } from '@/app/auth'
import { Button, Field, Input } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { AuthCard } from './AuthCard'
import { newPassword } from './password'
import { PasswordChecklist } from './PasswordChecklist'

const schema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(80),
  email: z.email('Enter a valid email'),
  password: newPassword,
  workspace_name: z.string().trim().min(1, 'Name your workspace').max(80),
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
      if (e instanceof ApiError && e.code === 'email_taken') {
        setError('email', { message: e.message })
      } else {
        setFormError(e instanceof ApiError ? e.message : 'Could not create your account.')
      }
    }
  })

  return (
    <AuthCard
      title="Create your account"
      subtitle="Set up a workspace for your brand and start creating."
    >
      <form onSubmit={onSubmit} noValidate>
        <Field label="Your name" error={errors.name?.message}>
          <Input autoComplete="name" {...register('name')} />
        </Field>
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <Input type="password" autoComplete="new-password" {...register('password')} />
        </Field>
        <PasswordChecklist value={typed} />
        <Field
          label="Workspace name"
          hint="Usually your brand or agency"
          error={errors.workspace_name?.message}
        >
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
